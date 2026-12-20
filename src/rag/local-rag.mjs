import { createHash, randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { assertDomainId } from "../domains/skill-packs.mjs";
import { wrapUntrustedData } from "../personal-assistant/security/untrusted-data.mjs";
import { createOllamaEmbeddingClient, cosineSimilarity, reciprocalRankFusion } from "./embeddings-ollama.mjs";
import { createHybridFtsIndex } from "./fts-index.mjs";
import { assertSafeExtension, indexPathKey, pathIsUnderPrefix, resolveAllowlistedPath } from "./path-security.mjs";
import { shouldExcludeFromIndex } from "./secret-exclusion.mjs";
import { detectDocumentLang, extractDocumentText, isOcrImagePath } from "./text-extract.mjs";

const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 200;

function chunkText(text) {
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    const end = Math.min(text.length, i + CHUNK_SIZE);
    chunks.push(text.slice(i, end));
    i += CHUNK_SIZE - CHUNK_OVERLAP;
    if (i <= 0 || end >= text.length) break;
  }
  if (chunks.length === 0 && text) chunks.push(text);
  return chunks;
}

/**
 * RAG híbrido local: FTS5/BM25 + embeddings Ollama opcionales, aislamiento por namespace.
 */
export async function createLocalHybridRag(options = {}) {
  const authorizedRoots = options.authorizedRoots ?? [];
  const index = await createHybridFtsIndex({
    dbPath: options.dbPath,
    vectorsJsonPath: options.vectorsJsonPath
  });
  const embedder = createOllamaEmbeddingClient(options.ollama ?? {});
  /** @type {Map<string, number[]>} */
  const vectors = new Map();
  /** @type {Map<string, { namespace: string, filePath: string, lang: string, page: number, section: string, body: string }>} */
  const chunkMeta = new Map();

  for (const row of await index.loadPersistedVectors()) {
    chunkMeta.set(row.chunkId, row.meta);
    vectors.set(row.chunkId, row.vector);
  }

  async function ingestExtractedText(absolutePath, text, namespace, ingestOpts = {}) {
    assertDomainId(namespace);
    if (shouldExcludeFromIndex(absolutePath, text)) {
      return { ingested: 0, skipped: true, reason: "secreto_excluido", file: absolutePath };
    }
    await index.deleteByFilePath?.(absolutePath);
    index.removeByFile?.(absolutePath);
    for (const [chunkId, meta] of [...chunkMeta.entries()]) {
      if (indexPathKey(meta.filePath) === indexPathKey(absolutePath)) {
        chunkMeta.delete(chunkId);
        vectors.delete(chunkId);
      }
    }
    const lang = ingestOpts.lang ?? detectDocumentLang(text);
    const pages = ingestOpts.pages ?? [{ page: 1, section: ingestOpts.section ?? "doc" }];
    let modifiedAt = ingestOpts.modifiedAt ?? null;
    if (!modifiedAt) {
      try {
        modifiedAt = (await stat(absolutePath)).mtime.toISOString();
      } catch {
        modifiedAt = new Date().toISOString();
      }
    }
    const parts = chunkText(text);
    const ingested = [];
    for (let i = 0; i < parts.length; i++) {
      const id = randomUUID();
      const page = pages[0]?.page ?? 1;
      const section = pages[0]?.section ?? `chunk-${i}`;
      const meta = {
        namespace,
        filePath: absolutePath,
        lang,
        page,
        section,
        body: parts[i],
        modifiedAt,
        degraded: ingestOpts.degraded === true,
        ocr: ingestOpts.ocr ?? null
      };
      await index.ingestChunk({
        id,
        namespace,
        filePath: absolutePath,
        lang,
        page,
        section,
        body: parts[i]
      });
      chunkMeta.set(id, meta);
      const vec = await embedder.embed(parts[i]);
      if (vec) {
        vectors.set(id, vec);
        await index.persistVector(id, meta, vec);
      }
      ingested.push({ id, lang, file: absolutePath, page, section });
    }
    const receiptPayload = { action: "rag.ingest", file: absolutePath, namespace, chunks: ingested.length };
    const sha256 = createHash("sha256").update(JSON.stringify(receiptPayload)).digest("hex");
    return {
      ingested: ingested.length,
      modifiedAt,
      degraded: ingestOpts.degraded === true,
      ocr: ingestOpts.ocr ?? null,
      receipt: { ...receiptPayload, sha256 }
    };
  }

  async function ingestFile(userPath, namespace, ingestOpts = {}) {
    assertDomainId(namespace);
    const { absolute } = await resolveAllowlistedPath(userPath, authorizedRoots);
    if (!isOcrImagePath(absolute)) assertSafeExtension(absolute);
    if (shouldExcludeFromIndex(absolute)) {
      return { ingested: 0, skipped: true, reason: "secreto_excluido", file: absolute };
    }
    index.removeByFile?.(absolute);
    for (const [chunkId, meta] of [...chunkMeta.entries()]) {
      if (indexPathKey(meta.filePath) === indexPathKey(absolute)) {
        chunkMeta.delete(chunkId);
        vectors.delete(chunkId);
      }
    }
    const extracted = await extractDocumentText(absolute, ingestOpts);
    return ingestExtractedText(absolute, extracted.text, namespace, {
      ...ingestOpts,
      pages: extracted.pages,
      degraded: extracted.degraded === true,
      ocr: extracted.ocr ?? null
    });
  }

  async function ingestAllowlistedDirectory(dirPath, namespace) {
    const { absolute, root } = await resolveAllowlistedPath(dirPath, authorizedRoots);
    const st = await stat(absolute);
    if (!st.isDirectory()) throw new Error("Se esperaba directorio en allowlist");
    const entries = await readdir(absolute, { withFileTypes: true });
    let total = 0;
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const full = path.join(absolute, ent.name);
      try {
        assertSafeExtension(full);
        const r = await ingestFile(full, namespace);
        total += r.ingested;
      } catch {
        /* skip unsupported */
      }
    }
    return { root, filesIngested: total };
  }

  async function search(query, { namespace, queryLang = "es", limit = 8 } = {}) {
    assertDomainId(namespace);
    const bm25Hits = index.searchBm25(query, { namespace, limit: limit * 2 });
    let semanticHits = [];
    const qVec = await embedder.embed(query);
    if (qVec) {
      semanticHits = [...vectors.entries()]
        .map(([chunkId, vec]) => {
          const meta = chunkMeta.get(chunkId);
          if (!meta || meta.namespace !== namespace) return null;
          const semanticScore = cosineSimilarity(qVec, vec);
          if (semanticScore <= 0.05) return null;
          return {
            chunkId,
            namespace: meta.namespace,
            filePath: meta.filePath,
            lang: meta.lang,
            page: meta.page,
            section: meta.section,
            body: meta.body,
            semanticScore
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.semanticScore - a.semanticScore)
        .slice(0, limit * 2);
    }
    const fused =
      qVec && semanticHits.length
        ? reciprocalRankFusion([bm25Hits, semanticHits])
        : bm25Hits.map((h) => ({ ...h, fusionScore: Math.abs(h.bm25Score ?? 0) }));
    const mode = qVec ? "hybrid" : "bm25-only";
    const citations = fused.slice(0, limit).map((hit) => {
      const excerpt = String(hit.body ?? "").slice(0, 320);
      return {
        file: hit.filePath,
        page: hit.page,
        section: hit.section,
        lang: hit.lang,
        namespace: hit.namespace,
        queryLang,
        hybridMode: mode,
        modifiedAt: hit.modifiedAt ?? chunkMeta.get(hit.chunkId)?.modifiedAt ?? null,
        excerpt: wrapUntrustedData(`rag:${hit.filePath}`, excerpt)
      };
    });
    const receiptPayload = { action: "rag.search", namespace, query, mode, hits: citations.length };
    const sha256 = createHash("sha256").update(JSON.stringify(receiptPayload)).digest("hex");
    return { mode, citations, receipt: { ...receiptPayload, sha256 } };
  }

  function removeFile(filePath) {
    const removed = index.removeByFile?.(filePath) ?? 0;
    for (const [chunkId, meta] of [...chunkMeta.entries()]) {
      if (indexPathKey(meta.filePath) === indexPathKey(filePath)) {
        chunkMeta.delete(chunkId);
        vectors.delete(chunkId);
      }
    }
    return { removed };
  }

  async function removeDocument(filePath) {
    await index.deleteByFilePath?.(filePath);
    return removeFile(filePath);
  }

  function removePrefix(prefix) {
    const removed = index.removeByPrefix?.(prefix) ?? 0;
    for (const [chunkId, meta] of [...chunkMeta.entries()]) {
      if (pathIsUnderPrefix(meta.filePath, prefix)) {
        chunkMeta.delete(chunkId);
        vectors.delete(chunkId);
      }
    }
    return { removed };
  }

  function exportChunks() {
    return (index.exportChunks?.() ?? []).map((chunk) => ({
      ...chunk,
      modifiedAt: chunkMeta.get(chunk.id)?.modifiedAt ?? null
    }));
  }

  async function restoreChunks(chunks = []) {
    for (const chunk of chunks) {
      await index.ingestChunk(chunk);
      chunkMeta.set(chunk.id, {
        namespace: chunk.namespace,
        filePath: chunk.filePath,
        lang: chunk.lang,
        page: chunk.page,
        section: chunk.section,
        body: chunk.body,
        modifiedAt: chunk.modifiedAt ?? null
      });
    }
  }

  function exportSnapshot() {
    const chunks = exportChunks();
    const vectorEntries = [];
    for (const [chunkId, vector] of vectors.entries()) {
      const meta = chunkMeta.get(chunkId);
      if (meta) vectorEntries.push({ chunkId, meta, vector });
    }
    return {
      version: 2,
      chunks,
      vectors: vectorEntries
    };
  }

  async function restoreSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return { restoredChunks: 0, restoredVectors: 0 };
    const chunks = Array.isArray(snapshot.chunks) ? snapshot.chunks : [];
    await restoreChunks(chunks);
    const vectorEntries = Array.isArray(snapshot.vectors) ? snapshot.vectors : [];
    for (const entry of vectorEntries) {
      if (!entry?.chunkId || !Array.isArray(entry.vector)) continue;
      const meta = entry.meta ?? chunkMeta.get(entry.chunkId);
      if (!meta) continue;
      chunkMeta.set(entry.chunkId, {
        ...meta,
        modifiedAt: meta.modifiedAt ?? chunkMeta.get(entry.chunkId)?.modifiedAt ?? null
      });
      vectors.set(entry.chunkId, entry.vector);
      await index.persistVector(entry.chunkId, meta, entry.vector);
    }
    return { restoredChunks: chunks.length, restoredVectors: vectorEntries.length };
  }

  return {
    backend: index.backend,
    dbPath: options.dbPath ?? ":memory:",
    vectorsJsonPath: options.vectorsJsonPath === null ? null : options.vectorsJsonPath ?? null,
    authorizedRoots,
    ingestFile,
    ingestExtractedText,
    ingestAllowlistedDirectory,
    search,
    removeFile,
    removeDocument,
    deleteByFilePath: removeDocument,
    listDocs: exportChunks,
    removePrefix,
    exportChunks,
    restoreChunks,
    exportSnapshot,
    restoreSnapshot,
    get persistedVectorCount() {
      return vectors.size;
    },
    close() {
      index.close();
    }
  };
}

export async function walkAllowlistedFiles(rootDir, authorizedRoots) {
  const { absolute } = await resolveAllowlistedPath(rootDir, authorizedRoots);
  const out = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) {
        try {
          if (!isOcrImagePath(p)) assertSafeExtension(p);
          if (shouldExcludeFromIndex(p)) continue;
          const resolved = await resolveAllowlistedPath(p, authorizedRoots);
          out.push(resolved.absolute);
        } catch {
          /* skip */
        }
      }
    }
  }
  await walk(absolute);
  return out;
}