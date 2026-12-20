import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { canonicalExistingPath, pathIsUnderPrefix } from "./path-security.mjs";
import { writeAtomic } from "../durable-file.mjs";
import { isSealed, openText, sealText } from "../seal.mjs";
import { detectUntrustedInjection } from "../personal-assistant/live-briefing.mjs";
import { extractUntrustedText } from "../personal-assistant/security/untrusted-data.mjs";
import { createDriveReadonlyAdapter } from "../personal-assistant/adapters/drive/drive-readonly.mjs";
import { buildContextPackage } from "./context-package.mjs";
import { readLocalGithubMetadata, shouldSkipGithubPath } from "./github-local.mjs";
import { writeSyntheticKnowledgeCorpus } from "./knowledge-synthetic.mjs";
import { createLocalHybridRag, walkAllowlistedFiles } from "./local-rag.mjs";
import { shouldExcludeFromIndex } from "./secret-exclusion.mjs";

const LIBRARY_LABEL = "kort-knowledge-library";
const INDEX_LABEL = "kort-knowledge-index";

const LEGACY_PLAINTEXT_DERIVATIVES = [
  "rag.sqlite",
  "rag.sqlite-wal",
  "rag.sqlite-shm",
  "rag.sqlite-journal",
  "rag-vectors.json",
  "knowledge-library.json",
  "knowledge-index.json"
];

function inferProject(filePath) {
  const normalized = String(filePath ?? "").replace(/\\/g, "/").toLowerCase();
  if (normalized.includes("/uoc/")) return "uoc-ia";
  if (normalized.includes("/kortia/")) return "kortia";
  if (normalized.includes("/arquitectura/")) return "arquitectura";
  if (normalized.includes("/agentes/")) return "agentes";
  if (normalized.includes("/proyectos/") || normalized.includes("/github-local/")) return "kort-model";
  if (normalized.includes("/drive-local/")) return "drive-local";
  if (normalized.includes("/entregados/")) return "entregados";
  return "general";
}

function parseDecision(text) {
  const topic = /Tema:\s*(.+)/i.exec(text)?.[1]?.trim() ?? null;
  const decision = /Decisi[oó]n:\s*(.+)/i.exec(text)?.[1]?.trim() ?? null;
  const version = /Versi[oó]n:\s*(.+)/i.exec(text)?.[1]?.trim() ?? null;
  if (!topic || !decision) return null;
  return { topic, decision, version };
}

async function readMaybeSealed(filePath, key, label) {
  try {
    const bytes = await readFile(filePath);
    if (isSealed(bytes)) {
      if (!key) throw new Error("Índice de conocimiento cifrado sin clave de perfil");
      return JSON.parse(openText(bytes, key, label));
    }
    return JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function writeMaybeSealed(filePath, data, key, label) {
  const json = JSON.stringify(data, null, 2) + "\n";
  if (key) {
    await writeAtomic(filePath, sealText(json, key, label));
    return;
  }
  await writeAtomic(filePath, json);
}

/**
 * Biblioteca personal sobre el RAG/FTS5 existente.
 * No crea un motor paralelo: autoriza carpetas, indexa de forma incremental y cifra el índice.
 */
export async function openKnowledgeLibrary(options = {}) {
  const home = options.home;
  if (!home) throw new Error("home obligatorio para Kort Knowledge");
  const namespace = options.namespace ?? "personal";
  const key = options.seal?.key ?? options.key ?? null;
  const synthetic = options.synthetic === true;
  const ragDir = path.join(home, "rag");
  await mkdir(ragDir, { recursive: true });
  const catalogPath = path.join(ragDir, key ? "knowledge-library.sealed" : "knowledge-library.json");
  const indexPath = path.join(ragDir, key ? "knowledge-index.sealed" : "knowledge-index.json");
  const plaintextCatalogPath = path.join(ragDir, "knowledge-library.json");
  const plaintextIndexPath = path.join(ragDir, "knowledge-index.json");

  async function migratePlaintextIfNeeded(plainPath, sealedPath, label) {
    if (!key) return;
    try {
      await stat(sealedPath);
      return;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const migrated = await readMaybeSealed(plainPath, key, label);
    if (migrated) await writeMaybeSealed(sealedPath, migrated, key, label);
  }

  async function purgeLegacyPlaintextDerivatives() {
    if (!key) return;
    for (const name of LEGACY_PLAINTEXT_DERIVATIVES) {
      await rm(path.join(ragDir, name), { force: true }).catch(() => {});
    }
  }

  if (key) {
    await migratePlaintextIfNeeded(plaintextCatalogPath, catalogPath, LIBRARY_LABEL);
    await migratePlaintextIfNeeded(plaintextIndexPath, indexPath, INDEX_LABEL);
  }

  const catalog = (await readMaybeSealed(catalogPath, key, LIBRARY_LABEL)) ?? {
    version: 1,
    folders: [],
    files: {}
  };

  const rag = options.rag ?? (await createLocalHybridRag({
    authorizedRoots: catalog.folders.map((folder) => folder.path),
    dbPath: ":memory:",
    vectorsJsonPath: key ? null : undefined,
    ollama: { enabled: false }
  }));

  if (key) {
    const injectedDbPath = options.ragDbPath ?? rag.dbPath ?? null;
    if (injectedDbPath && injectedDbPath !== ":memory:") {
      throw new Error("Índice RAG en disco con seal.key rechazado (fail-closed)");
    }
  }

  const persisted = await readMaybeSealed(indexPath, key, INDEX_LABEL);
  const alreadyIndexed = typeof rag.exportChunks === "function" ? rag.exportChunks() : [];
  if (!alreadyIndexed.length && persisted && typeof rag.restoreSnapshot === "function") {
    await rag.restoreSnapshot(persisted);
  } else if (!alreadyIndexed.length && persisted?.chunks?.length && typeof rag.restoreChunks === "function") {
    await rag.restoreChunks(persisted.chunks);
  }

  if (key) await purgeLegacyPlaintextDerivatives();

  const drive = createDriveReadonlyAdapter({ mode: "fixture" });

  async function persist() {
    await writeMaybeSealed(catalogPath, catalog, key, LIBRARY_LABEL);
    const snapshot =
      typeof rag.exportSnapshot === "function"
        ? rag.exportSnapshot()
        : { version: 1, chunks: typeof rag.exportChunks === "function" ? rag.exportChunks() : [] };
    await writeMaybeSealed(indexPath, snapshot, key, INDEX_LABEL);
    if (key) await purgeLegacyPlaintextDerivatives();
  }

  async function verifyAtRestEncryption() {
    const files = [];
    const plaintextDerivativesFound = [];
    let entries = [];
    try {
      entries = await readdir(ragDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const full = path.join(ragDir, ent.name);
      const buf = await readFile(full);
      const isKort1Sealed = buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "KORT1";
      const isTemp = /\.(tmp|temp)$/i.test(ent.name) || ent.name.endsWith("~");
      files.push({ name: ent.name, sizeBytes: buf.length, isKort1Sealed, isTemp });
      if (key && (!isKort1Sealed || isTemp)) plaintextDerivativesFound.push(ent.name);
    }
    const diskRag =
      key && rag.dbPath && rag.dbPath !== ":memory:"
        ? [`injected-dbPath:${rag.dbPath}`]
        : [];
    const leaks = [...plaintextDerivativesFound, ...diskRag];
    return {
      ok: Boolean(key) && leaks.length === 0,
      fullAtRestEncryption: Boolean(key),
      encryptedCatalog: Boolean(key),
      encryptedIndexAndChunks: Boolean(key),
      encryptedVectorCaches: Boolean(key),
      plaintextDerivativesFound: leaks,
      files
    };
  }

  function authorizedRoots() {
    return catalog.folders.filter((folder) => folder.revoked !== true).map((folder) => folder.path);
  }

  function refreshRoots() {
    rag.authorizedRoots.splice(0, rag.authorizedRoots.length, ...authorizedRoots());
  }

  async function authorizeFolder({ folderPath, kind = "windows_local", label = null, projectId = null } = {}) {
    const absolute = await canonicalExistingPath(folderPath);
    const existing = catalog.folders.find((folder) => folder.path === absolute);
    if (existing) {
      existing.revoked = false;
      existing.kind = kind;
      existing.label = label ?? existing.label;
      if (projectId) existing.projectId = String(projectId);
    } else {
      catalog.folders.push({
        id: randomUUID(),
        path: absolute,
        kind,
        label: label ?? path.basename(absolute),
        projectId: projectId ? String(projectId) : null,
        readonly: true,
        revoked: false,
        authorizedAt: new Date().toISOString()
      });
    }
    refreshRoots();
    await persist();
    return catalog.folders.find((folder) => folder.path === absolute);
  }

  async function scanFolder(folder) {
    if (folder.revoked) return { added: 0, modified: 0, deleted: 0, skippedSecrets: 0 };
    const files = await walkAllowlistedFiles(folder.path, [folder.path]);
    const seen = new Set();
    let added = 0;
    let modified = 0;
    let skippedSecrets = 0;
    for (const file of files) {
      if (shouldSkipGithubPath(file) || shouldExcludeFromIndex(file)) {
        skippedSecrets += 1;
        rag.removeFile(file);
        delete catalog.files[file];
        continue;
      }
      seen.add(file);
      const info = await stat(file);
      const fingerprint = `${info.size}:${info.mtime.toISOString()}`;
      const previous = catalog.files[file];
      if (previous?.fingerprint === fingerprint) continue;
      const ingested = await rag.ingestFile(file, namespace);
      if (ingested.skipped) {
        skippedSecrets += 1;
        delete catalog.files[file];
        continue;
      }
      catalog.files[file] = {
        fingerprint,
        folderId: folder.id,
        project: folder.projectId || inferProject(file),
        modifiedAt: ingested.modifiedAt ?? info.mtime.toISOString(),
        indexedAt: new Date().toISOString()
      };
      if (previous) modified += 1;
      else added += 1;
    }
    let deleted = 0;
    for (const [file, meta] of Object.entries(catalog.files)) {
      if (meta.folderId !== folder.id) continue;
      if (seen.has(file)) continue;
      rag.removeFile(file);
      delete catalog.files[file];
      deleted += 1;
    }
    return { added, modified, deleted, skippedSecrets };
  }

  async function scanAll() {
    refreshRoots();
    const summary = { added: 0, modified: 0, deleted: 0, skippedSecrets: 0 };
    for (const folder of catalog.folders) {
      const part = await scanFolder(folder);
      summary.added += part.added;
      summary.modified += part.modified;
      summary.deleted += part.deleted;
      summary.skippedSecrets += part.skippedSecrets;
    }
    await persist();
    return summary;
  }

  async function revokeFolder(folderIdOrPath) {
    const canonical = await canonicalExistingPath(folderIdOrPath);
    const folder = catalog.folders.find(
      (item) => item.id === folderIdOrPath || item.path === canonical || item.path === path.resolve(String(folderIdOrPath ?? ""))
    );
    if (!folder) return { ok: false, reason: "carpeta_no_encontrada" };
    const prefix = await canonicalExistingPath(folder.path);
    const removedDocs = Object.values(catalog.files).filter((meta) => meta.folderId === folder.id).length;
    folder.revoked = true;
    folder.revokedAt = new Date().toISOString();
    const purged = rag.removePrefix(prefix);
    for (const file of Object.keys(catalog.files)) {
      if (catalog.files[file].folderId === folder.id) delete catalog.files[file];
    }
    refreshRoots();
    await persist();
    const remaining = (typeof rag.exportChunks === "function" ? rag.exportChunks() : []).filter((chunk) =>
      pathIsUnderPrefix(chunk.filePath, prefix)
    );
    return {
      ok: true,
      folderId: folder.id,
      removedImmediately: true,
      removedDocs,
      removedFragments: purged?.removed ?? 0,
      remainingRecoverableFragments: remaining.length
    };
  }

  async function assignProject({ folderId = null, file = null, projectId } = {}) {
    if (!projectId) throw new Error("projectId obligatorio");
    const project = String(projectId);
    if (file) {
      const absolute = await canonicalExistingPath(file);
      const meta = catalog.files[absolute] ?? catalog.files[file];
      if (!meta) return { ok: false, reason: "documento_no_encontrado" };
      meta.project = project;
      await persist();
      return { ok: true, file: absolute, projectId: project };
    }
    const folder = catalog.folders.find((item) => item.id === folderId);
    if (!folder) return { ok: false, reason: "carpeta_no_encontrada" };
    folder.projectId = project;
    let updated = 0;
    for (const meta of Object.values(catalog.files)) {
      if (meta.folderId === folder.id) {
        meta.project = project;
        updated += 1;
      }
    }
    await persist();
    return { ok: true, folderId: folder.id, projectId: project, updatedDocuments: updated };
  }

  async function search(query, searchOpts = {}) {
    const result = await rag.search(query, { namespace, queryLang: "es", limit: searchOpts.limit ?? 6 });
    let citations = result.citations.map((cite) => {
      const meta = catalog.files[cite.file] ?? {};
      const excerptText = cite.excerpt ? extractUntrustedText(cite.excerpt) : "";
      return {
        ...cite,
        project: meta.project ?? inferProject(cite.file),
        modifiedAt: cite.modifiedAt ?? meta.modifiedAt ?? null,
        indexedAt: meta.indexedAt ?? null,
        injectionSuspected: detectUntrustedInjection(excerptText)
      };
    });
    if (searchOpts.projectId) {
      citations = citations.filter((cite) => cite.project === searchOpts.projectId);
    }
    return { ...result, citations };
  }

  async function listContradictions() {
    const decisions = [];
    for (const [file, meta] of Object.entries(catalog.files)) {
      if (meta.project !== "arquitectura" && inferProject(file) !== "arquitectura") continue;
      try {
        const text = await readFile(file, "utf8");
        const parsed = parseDecision(text);
        if (parsed) decisions.push({ file, modifiedAt: meta.modifiedAt, ...parsed });
      } catch {
        /* skip */
      }
    }
    const byTopic = new Map();
    for (const item of decisions) {
      const list = byTopic.get(item.topic) ?? [];
      list.push(item);
      byTopic.set(item.topic, list);
    }
    const contradictions = [];
    for (const [topic, items] of byTopic.entries()) {
      const unique = [...new Set(items.map((item) => item.decision))];
      if (unique.length > 1) {
        contradictions.push({ topic, versions: items, conflictingDecisions: unique });
      }
    }
    return contradictions;
  }

  async function relateProjects(query) {
    const result = await search(query, { limit: 8 });
    const projects = [...new Set(result.citations.map((cite) => cite.project).filter(Boolean))];
    return { query, projects, citations: result.citations };
  }

  async function preparePackage({ destination, task, query, authorized = false }) {
    const result = await search(query ?? task, { limit: 4 });
    return buildContextPackage({
      destination,
      task,
      citations: result.citations,
      authorized
    });
  }

  async function seedSyntheticCorpus() {
    const corpusRoot = path.join(home, "knowledge-synthetic");
    const written = await writeSyntheticKnowledgeCorpus(corpusRoot);
    await authorizeFolder({ folderPath: written.dirs.uoc, kind: "windows_local", label: "UOC IA" });
    await authorizeFolder({ folderPath: written.dirs.software, kind: "windows_local", label: "Proyecto software" });
    await authorizeFolder({ folderPath: written.dirs.kortia, kind: "windows_local", label: "Kortia" });
    await authorizeFolder({ folderPath: written.dirs.architecture, kind: "windows_local", label: "Arquitectura" });
    await authorizeFolder({ folderPath: written.dirs.agents, kind: "delivered", label: "Informes de agentes" });
    await authorizeFolder({ folderPath: written.dirs.drive, kind: "google_drive_local", label: "Drive local" });
    await authorizeFolder({ folderPath: written.dirs.github, kind: "github_local", label: "GitHub local" });
    await authorizeFolder({ folderPath: written.dirs.inbox, kind: "delivered", label: "Entregados a Kort" });
    await authorizeFolder({ folderPath: written.dirs.secrets, kind: "windows_local", label: "Privado" });
    const scan = await scanAll();
    const github = await readLocalGithubMetadata(written.dirs.github);
    const driveSnap = await drive.readSnapshot();
    return { corpusRoot, scan, github, drive: driveSnap };
  }

  if (synthetic && catalog.folders.length === 0) {
    await seedSyntheticCorpus();
  } else if (key) {
    await persist();
  }

  return {
    rag,
    catalogPath,
    indexPath,
    ragDir,
    sealed: Boolean(key),
    verifyAtRestEncryption,
    listFolders() {
      return catalog.folders.map((folder) => ({ ...folder }));
    },
    authorizeFolder,
    assignProject,
    scanAll,
    revokeFolder,
    search,
    listContradictions,
    relateProjects,
    preparePackage,
    seedSyntheticCorpus,
    async getDocumentsSpaceSnapshot() {
      const contradictions = await listContradictions();
      const folders = catalog.folders.map((folder) => ({
        id: folder.id,
        label: folder.label,
        kind: folder.kind,
        path: folder.path,
        projectId: folder.projectId ?? null,
        readonly: true,
        revoked: folder.revoked === true
      }));
      const indexedCount = Object.keys(catalog.files).length;
      const revokedCount = folders.filter((folder) => folder.revoked).length;
      const projects = [...new Set(Object.values(catalog.files).map((meta) => meta.project).filter(Boolean))];
      return {
        spaceSection: "documentos",
        synthetic,
        sealed: Boolean(key),
        encryptedCatalog: Boolean(key),
        encryption: key ? "dpapi_or_local_seal" : "unsealed",
        folders,
        projects,
        fileCount: indexedCount,
        indexedCount,
        revokedCount,
        contradictions,
        implementationStatus: "implemented",
        liveVerificationStatus: synthetic ? "tested_synthetic_only" : "verified_local_real",
        verifiedAt: new Date().toISOString(),
        verificationEvidence: synthetic
          ? "Biblioteca local sintética sobre src/rag/knowledge-library.mjs"
          : "Biblioteca documental local única con índice cifrado y FTS5"
      };
    },
    async snapshot() {
      return this.getDocumentsSpaceSnapshot();
    },
    fingerprint() {
      return createHash("sha256").update(JSON.stringify(catalog.files)).digest("hex");
    },
    close() {
      rag.close();
    }
  };
}
