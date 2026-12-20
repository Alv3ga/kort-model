import { access, readdir, stat } from "node:fs/promises";
import path from "node:path";

export async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export function resolvePrivacyPaths(home, overrides = {}) {
  const root = path.resolve(home);
  return {
    home: root,
    memory: overrides.memory ?? path.join(root, "memoria.json"),
    session: overrides.session ?? path.join(root, "sesion.json"),
    rules: overrides.rules ?? path.join(root, "reglas-procedimentales.json"),
    ragDir: overrides.ragDir ?? path.join(root, "rag"),
    ragSqlite: overrides.ragSqlite ?? path.join(root, "rag", "rag.sqlite"),
    ragSqliteAlt: path.join(root, "rag.sqlite"),
    ragVectors: overrides.ragVectors ?? path.join(root, "rag", "rag-vectors.json"),
    ragVectorsAlt: path.join(root, "rag-vectors.json"),
    ragSqliteWal: path.join(root, "rag", "rag.sqlite-wal"),
    ragSqliteShm: path.join(root, "rag", "rag.sqlite-shm"),
    ragSqliteJournal: path.join(root, "rag", "rag.sqlite-journal"),
    knowledgeLibrarySealed: path.join(root, "rag", "knowledge-library.sealed"),
    knowledgeIndexSealed: path.join(root, "rag", "knowledge-index.sealed"),
    knowledgeLibraryJson: path.join(root, "rag", "knowledge-library.json"),
    knowledgeIndexJson: path.join(root, "rag", "knowledge-index.json"),
    ragDocs: overrides.ragDocs ?? path.join(root, "rag-docs"),
    jobsDir: overrides.jobsDir ?? path.join(root, "jobs"),
    jobsSqlite: overrides.jobsSqlite ?? path.join(root, "jobs", "kort-jobs.sqlite"),
    jobsJson: overrides.jobsJson ?? path.join(root, "jobs", "kort-jobs.json"),
    jobsJsonAlt: path.join(root, "kort-jobs.json"),
    financeLedger: overrides.financeLedger ?? path.join(root, "kortia-finance-ledger.json"),
    missionLedger: overrides.missionLedger ?? path.join(root, "mission-ledger.json"),
    directorHistory: overrides.directorHistory ?? path.join(root, "director-history.json"),
    cacheDir: overrides.cacheDir ?? path.join(root, "cache"),
    exportsDir: overrides.exportsDir ?? path.join(root, "exports"),
    tmpDir: overrides.tmpDir ?? path.join(root, "tmp"),
    logsDir: overrides.logsDir ?? path.join(root, "logs"),
    syncStore: overrides.syncStore ?? path.join(root, "sync-store.json"),
    personalEvents: overrides.personalEvents ?? path.join(root, "personal-events.json"),
    journal: path.join(root, "privacy-purge.journal"),
    memoryJournal: path.join(root, "purga-memoria.journal")
  };
}

export async function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (candidate && (await pathExists(candidate))) return candidate;
  }
  return candidates.find(Boolean) ?? null;
}

export async function listFilesRecursive(root, { maxDepth = 8 } = {}) {
  const out = [];
  async function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  if (await pathExists(root)) {
    const info = await stat(root);
    if (info.isDirectory()) await walk(root, 0);
    else if (info.isFile()) out.push(root);
  }
  return out;
}

export async function discoverExisting(paths) {
  return {
    ragSqlite: await firstExisting([paths.ragSqlite, paths.ragSqliteAlt]),
    ragVectors: await firstExisting([paths.ragVectors, paths.ragVectorsAlt]),
    knowledgeLibrarySealed: (await pathExists(paths.knowledgeLibrarySealed)) ? paths.knowledgeLibrarySealed : null,
    knowledgeIndexSealed: (await pathExists(paths.knowledgeIndexSealed)) ? paths.knowledgeIndexSealed : null,
    knowledgeLibraryJson: (await pathExists(paths.knowledgeLibraryJson)) ? paths.knowledgeLibraryJson : null,
    knowledgeIndexJson: (await pathExists(paths.knowledgeIndexJson)) ? paths.knowledgeIndexJson : null,
    jobsSqlite: (await pathExists(paths.jobsSqlite)) ? paths.jobsSqlite : null,
    jobsJson: await firstExisting([paths.jobsJson, paths.jobsJsonAlt])
  };
}
