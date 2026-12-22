import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { writeAtomic } from "../durable-file.mjs";
import { analyzeDocumentContent } from "../intelligence/document-intelligence.mjs";
import { detectUntrustedInjection } from "../personal-assistant/live-briefing.mjs";
import { extractUntrustedText } from "../personal-assistant/security/untrusted-data.mjs";
import { createLocalHybridRag } from "../rag/local-rag.mjs";
import { resolveAllowlistedPath } from "../rag/path-security.mjs";
import { extractDocumentText } from "../rag/text-extract.mjs";
import { openText, sealText } from "../seal.mjs";

export const KNOWLEDGE_SOURCE_KINDS = Object.freeze([
  "windows_local_folder",
  "gdrive_local_sync",
  "gdrive_readonly_api",
  "github_repo_readonly",
  "direct_drop"
]);

const KNOWLEDGE_EXTENSIONS = new Set([
  ".txt", ".md", ".pdf", ".docx", ".xlsx", ".csv", ".json", ".mjs", ".js", ".ts", ".py", ".rs"
]);

const SENSITIVE_NAME_PATTERNS = [
  /^\.env(?:\.|$)/i,
  /\.(?:pem|key|p12|pfx|dpapi|kdbx)$/i,
  /^credencial\.txt$/i,
  /^id_(?:rsa|ed25519|ecdsa)/i,
  /(?:^|[-_.])(secret|secrets|credentials?\.json|service[-_]?account.*\.json|private[-_]?key|tokens?\.json|oauth[-_]?secret)/i
];

const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "build", ".factory", "target"]);

export function isSensitiveExcludedPath(filePath) {
  const base = path.basename(filePath);
  return SENSITIVE_NAME_PATTERNS.some((rx) => rx.test(base));
}

/**
 * Lector ZIP minimalista sin dependencias externas para extraer texto de .docx (word/document.xml)
 * y .xlsx (xl/sharedStrings.xml + xl/worksheets/sheet*.xml).
 */
function extractXmlFromZip(buffer, entryPattern) {
  const texts = [];
  let offset = 0;
  while (offset + 30 < buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const compression = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) break;
    if (entryPattern.test(name)) {
      const slice = buffer.subarray(dataStart, dataEnd);
      try {
        const raw = compression === 0 ? slice : compression === 8 ? inflateRawSync(slice) : null;
        if (raw) {
          const stripped = raw
            .toString("utf8")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (stripped) texts.push(stripped);
        }
      } catch {
        // ignore malformed zip entry
      }
    }
    offset = dataEnd;
  }
  return texts.join("\n").trim();
}

export async function extractKnowledgeDocumentText(absolutePath) {
  const ext = path.extname(absolutePath).toLowerCase();
  if (!KNOWLEDGE_EXTENSIONS.has(ext)) {
    throw new Error(`Extensión no soportada en Kort Knowledge: ${ext}`);
  }
  if (ext === ".txt" || ext === ".md" || ext === ".pdf") {
    return extractDocumentText(absolutePath);
  }
  const buf = await readFile(absolutePath);
  if (ext === ".docx") {
    const text = extractXmlFromZip(buf, /^word\/document\.xml$/i);
    return { text: text || "[docx-vacio]", pages: [{ page: 1, section: "docx" }] };
  }
  if (ext === ".xlsx") {
    const text = extractXmlFromZip(buf, /^xl\/(?:sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/i);
    return { text: text || "[xlsx-vacio]", pages: [{ page: 1, section: "xlsx" }] };
  }
  return {
    text: buf.toString("utf8"),
    pages: [{ page: 1, section: ext.slice(1) }]
  };
}

async function walkFolderFiles(dirPath) {
  const out = [];
  const entries = await readdir(dirPath, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.isDirectory()) {
      if (IGNORED_DIRS.has(ent.name)) continue;
      out.push(...(await walkFolderFiles(path.join(dirPath, ent.name))));
    } else if (ent.isFile()) {
      out.push(path.join(dirPath, ent.name));
    }
  }
  return out;
}

/**
 * Kort Knowledge — Biblioteca personal y documental (reutiliza `createLocalHybridRag` + SQLite FTS5).
 * - Acceso de solo lectura por defecto y permisos independientes por carpeta.
 * - Catálogo local cifrado (sealText/openText cuando se suministra `seal`).
 * - Exclusión automática de secretos/credenciales.
 * - Indexación incremental, versiones, detección de contradicciones y revocación inmediata.
 * - Paquetes de contexto acotados por agente con puerta de autorización para transferencias externas.
 */
export async function openKortKnowledgeLibrary({
  homeDir,
  seal = null,
  now = () => Date.now(),
  ocrRunner = null
} = {}) {
  if (!homeDir) throw new Error("Se requiere homeDir para Kort Knowledge");
  const knowledgeDir = path.join(homeDir, "knowledge");
  const sealKey = seal?.key ?? seal ?? null;
  const catalogFile = path.join(knowledgeDir, sealKey ? "knowledge-catalog.sealed" : "knowledge-catalog.json");
  const dbPath = path.join(knowledgeDir, "knowledge-rag.sqlite");

  let catalog = {
    version: 1,
    folders: {},
    documents: {},
    contradictions: [],
    revokedFolders: [],
    lastSyncAt: null
  };

  async function loadCatalog() {
    try {
      const raw = sealKey ? await readFile(catalogFile) : await readFile(catalogFile, "utf8");
      const jsonText = sealKey ? openText(raw, sealKey, "knowledge-catalog") : raw;
      const parsed = JSON.parse(jsonText);
      if (parsed && parsed.version === 1) {
        catalog = {
          version: 1,
          folders: parsed.folders ?? {},
          documents: parsed.documents ?? {},
          contradictions: parsed.contradictions ?? [],
          revokedFolders: parsed.revokedFolders ?? [],
          lastSyncAt: parsed.lastSyncAt ?? null
        };
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  async function saveCatalog() {
    await mkdir(knowledgeDir, { recursive: true });
    const serialized = `${JSON.stringify(catalog, null, 2)}\n`;
    const payload = sealKey ? sealText(serialized, sealKey, "knowledge-catalog") : serialized;
    await writeAtomic(catalogFile, payload);
  }

  await loadCatalog();

  function activeRoots() {
    return Object.values(catalog.folders)
      .filter((f) => f.status === "authorized")
      .map((f) => f.rootPath);
  }

  const rag = await createLocalHybridRag({
    authorizedRoots: activeRoots(),
    dbPath,
    ollama: { enabled: false }
  });

  function refreshContradictions() {
    const byProjectDocBase = new Map();
    const found = [];
    for (const doc of Object.values(catalog.documents)) {
      if (doc.status !== "indexed") continue;
      // Agrupa por proyecto + prefijo de tema (p. ej. "decision-arquitectura-v1" vs "decision-arquitectura-v2")
      const stem = path
        .basename(doc.filePath, path.extname(doc.filePath))
        .replace(/[-_]?v\d+$/i, "")
        .toLowerCase();
      const key = `${doc.projectId}|${stem}`;
      const list = byProjectDocBase.get(key) ?? [];
      list.push(doc);
      byProjectDocBase.set(key, list);
    }
    for (const [key, list] of byProjectDocBase.entries()) {
      if (list.length > 1) {
        const sorted = list.slice().sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0));
        const hashes = new Set(sorted.map((d) => d.sha256));
        if (hashes.size > 1) {
          found.push({
            topicKey: key,
            latestPath: sorted[0].filePath,
            olderPaths: sorted.slice(1).map((d) => d.filePath),
            versionCount: sorted.length,
            note: "Múltiples versiones o documentos divergentes sobre el mismo tema; priorizar la versión más reciente verificada."
          });
        }
      }
    }
    catalog.contradictions = found;
  }

  return {
    catalogFile,
    encryptedCatalog: Boolean(seal),
    ragBackend: rag.backend,

    async authorizeFolder({
      folderId,
      rootPath,
      sourceKind = "windows_local_folder",
      projectId = "general",
      namespace = "personal",
      sensitivity = "private_local"
    }) {
      if (!folderId || !rootPath) throw new Error("Se requiere folderId y rootPath");
      if (!KNOWLEDGE_SOURCE_KINDS.includes(sourceKind)) {
        throw new Error(`Tipo de fuente no soportado: ${sourceKind}`);
      }
      const absRoot = path.resolve(rootPath);
      const st = await stat(absRoot);
      if (!st.isDirectory()) throw new Error("rootPath debe ser un directorio existente");
      catalog.folders[folderId] = {
        folderId,
        rootPath: absRoot,
        sourceKind,
        projectId,
        namespace,
        sensitivity,
        accessMode: "readonly",
        status: "authorized",
        authorizedAt: new Date(now()).toISOString()
      };
      if (!rag.authorizedRoots.includes(absRoot)) {
        rag.authorizedRoots.push(absRoot);
      }
      await saveCatalog();
      return structuredClone(catalog.folders[folderId]);
    },

    async syncAuthorizedFolders() {
      const summary = {
        indexedNew: 0,
        reindexedModified: 0,
        unchangedSkipped: 0,
        excludedSensitive: 0,
        removedMissing: 0,
        injectionFlagged: 0
      };
      const seenPaths = new Set();

      for (const folder of Object.values(catalog.folders)) {
        if (folder.status !== "authorized") continue;
        const files = await walkFolderFiles(folder.rootPath);
        for (const rawFile of files) {
          if (isSensitiveExcludedPath(rawFile)) {
            summary.excludedSensitive += 1;
            continue;
          }
          const ext = path.extname(rawFile).toLowerCase();
          if (!KNOWLEDGE_EXTENSIONS.has(ext) && !(ocrRunner && [".png", ".jpg", ".jpeg"].includes(ext))) {
            continue;
          }
          const { absolute } = await resolveAllowlistedPath(rawFile, [folder.rootPath]);
          seenPaths.add(absolute);

          const st = await stat(absolute);
          const buf = await readFile(absolute);
          const sha256 = createHash("sha256").update(buf).digest("hex");
          const prev = catalog.documents[absolute];

          if (prev && prev.status === "indexed" && prev.sha256 === sha256) {
            summary.unchangedSkipped += 1;
            continue;
          }

          let extractedText = "";
          let pages = [{ page: 1, section: ext.slice(1) }];
          if (ocrRunner && [".png", ".jpg", ".jpeg"].includes(ext)) {
            const ocrRes = await ocrRunner(absolute);
            extractedText = ocrRes.rawText ?? "";
            pages = [{ page: 1, section: "ocr" }];
          } else {
            const extRes = await extractKnowledgeDocumentText(absolute);
            extractedText = extRes.text;
            pages = extRes.pages;
          }

          const analysis = analyzeDocumentContent({ text: extractedText, filename: path.basename(absolute) });
          if (analysis.injectionDetected) summary.injectionFlagged += 1;

          const ingestRes = await rag.ingestExtractedText(absolute, extractedText, folder.namespace, { pages });
          const nextVersion = prev ? (prev.version ?? 1) + 1 : 1;

          catalog.documents[absolute] = {
            filePath: absolute,
            folderId: folder.folderId,
            projectId: folder.projectId,
            namespace: folder.namespace,
            sensitivity: folder.sensitivity,
            sourceKind: folder.sourceKind,
            docType: analysis.docType,
            sha256,
            mtimeMs: st.mtimeMs,
            version: nextVersion,
            chunks: ingestRes.ingested,
            injectionDetected: analysis.injectionDetected,
            status: "indexed",
            indexedAt: new Date(now()).toISOString()
          };
          if (prev) summary.reindexedModified += 1;
          else summary.indexedNew += 1;
        }
      }

      // Eliminar del índice archivos que desaparecieron de carpetas autorizadas
      for (const [docPath, doc] of Object.entries(catalog.documents)) {
        if (doc.status === "indexed" && !seenPaths.has(docPath)) {
          await rag.removeDocument(docPath);
          doc.status = "removed_missing";
          summary.removedMissing += 1;
        }
      }

      refreshContradictions();
      catalog.lastSyncAt = new Date(now()).toISOString();
      await saveCatalog();
      return summary;
    },

    /** Revocación inmediata: elimina del índice SQLite FTS5 y del catálogo todos los documentos de la carpeta */
    async revokeFolder(folderId) {
      const folder = catalog.folders[folderId];
      if (!folder) throw new Error(`Carpeta no encontrada: ${folderId}`);
      folder.status = "revoked";
      folder.revokedAt = new Date(now()).toISOString();
      const idx = rag.authorizedRoots.indexOf(folder.rootPath);
      if (idx >= 0) rag.authorizedRoots.splice(idx, 1);

      let removedDocs = 0;
      for (const doc of Object.values(catalog.documents)) {
        if (doc.folderId === folderId && doc.status === "indexed") {
          await rag.removeDocument(doc.filePath);
          doc.status = "revoked";
          removedDocs += 1;
        }
      }
      catalog.revokedFolders.push({ folderId, revokedAt: folder.revokedAt, removedDocs });
      refreshContradictions();
      await saveCatalog();
      return { ok: true, folderId, removedDocs };
    },

    async search(query, { namespace = "personal", projectId = null, limit = 6 } = {}) {
      const res = await rag.search(query, { namespace, limit: limit * 2 });
      const enriched = [];
      for (const cit of res.citations) {
        const meta = catalog.documents[cit.file];
        if (!meta || meta.status !== "indexed") continue;
        if (projectId && meta.projectId !== projectId) continue;
        const plain = extractUntrustedText(cit.excerpt);
        enriched.push({
          ...cit,
          projectId: meta.projectId,
          folderId: meta.folderId,
          sensitivity: meta.sensitivity,
          docType: meta.docType,
          version: meta.version,
          mtimeMs: meta.mtimeMs,
          injectionFlagged: meta.injectionDetected || detectUntrustedInjection(plain)
        });
        if (enriched.length >= limit) break;
      }
      return {
        mode: res.mode,
        hits: enriched.length,
        citations: enriched,
        contradictions: catalog.contradictions.filter((c) => !projectId || c.topicKey.startsWith(`${projectId}|`)),
        receipt: res.receipt
      };
    },

    /**
     * Construye un paquete de contexto acotado para ChatGPT, Grok Build, Antigravity, Cursor o Founder.
     * - Nunca comparte la biblioteca completa (solo fragmentos mínimos relevantes).
     * - Exige autorización explícita antes de transferir fragmentos privados a proveedores externos.
     */
    async buildAgentContextPack({
      query,
      targetAgent,
      namespace = "personal",
      projectId = null,
      maxFragments = 3,
      externalTransferAuthorized = false
    }) {
      const found = await this.search(query, { namespace, projectId, limit: maxFragments });
      const isExternal = targetAgent !== "kort_local";
      const hasPrivateFragments = found.citations.some((c) => c.sensitivity !== "public_authorized");

      if (isExternal && hasPrivateFragments && externalTransferAuthorized !== true) {
        return {
          decision: "AUTHORIZATION_REQUIRED_FOR_EXTERNAL_TRANSFER",
          targetAgent,
          shared: false,
          fragmentCount: found.citations.length,
          requestedFiles: [...new Set(found.citations.map((c) => path.basename(c.file)))],
          reason:
            "Contiene fragmentos de carpetas privadas/personales; se requiere autorización explícita del usuario antes de transferir contexto a un proveedor externo."
        };
      }

      return {
        decision: "CONTEXT_PACK_READY",
        targetAgent,
        shared: true,
        minimalScopeOnly: true,
        fragmentCount: found.citations.length,
        fragments: found.citations.map((c) => ({
          file: path.basename(c.file),
          projectId: c.projectId,
          version: c.version,
          section: c.section,
          injectionFlagged: c.injectionFlagged,
          excerpt: c.excerpt
        })),
        contradictions: found.contradictions,
        receiptSha256: found.receipt.sha256
      };
    },

    /** Contrato de vista para el apartado «Documentos» dentro del Espacio de Kort (Grok Build) */
    getDocumentsSpaceSnapshot() {
      const docs = Object.values(catalog.documents);
      const indexed = docs.filter((d) => d.status === "indexed");
      const projects = [...new Set(indexed.map((d) => d.projectId))];
      return {
        spaceSection: "documentos",
        encryptedCatalog: Boolean(seal),
        ragBackend: rag.backend,
        lastSyncAt: catalog.lastSyncAt,
        folders: Object.values(catalog.folders).map((f) => ({
          folderId: f.folderId,
          sourceKind: f.sourceKind,
          projectId: f.projectId,
          accessMode: f.accessMode,
          status: f.status
        })),
        projects,
        indexedCount: indexed.length,
        revokedCount: docs.filter((d) => d.status === "revoked").length,
        contradictions: catalog.contradictions
      };
    },

    close() {
      rag.close();
    }
  };
}
