import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { loadNodeSqlite } from "../storage/sqlite-backend.mjs";
import { REDACTED } from "./contract.mjs";
import {
  emptyDirectorHistory,
  emptyFinanceLedger,
  emptyMissionLedger,
  readBytes,
  readJsonStore,
  readTextFile,
  recomputeMonthTotals,
  removeIfExists,
  writeJsonStore,
  writeTextStore
} from "./io.mjs";
import { contentContainsAnyNeedle, uniqueNeedles, valueLeaksNeedles } from "./needles.mjs";
import { discoverExisting, listFilesRecursive, pathExists, resolvePrivacyPaths } from "./paths.mjs";
import { openPersonalEventStore } from "../personal-assistant/events/event-store.mjs";

function scopeNeedles(scope) {
  return uniqueNeedles([
    ...(scope.needles ?? []),
    scope.topic,
    scope.documentPath,
    scope.documentId,
    scope.sessionId
  ]);
}

function matchesDocument(filePath, scope) {
  if (!scope.documentPath && !scope.documentId) return false;
  const hay = String(filePath ?? "");
  if (scope.documentPath && (hay === scope.documentPath || hay.endsWith(scope.documentPath) || hay.includes(scope.documentPath))) {
    return true;
  }
  if (scope.documentId && hay.includes(scope.documentId)) return true;
  return false;
}

function shouldDropText(text, scope) {
  switch (scope.kind) {
    case "total":
    case "session":
      return true;
    case "topic":
    case "document":
      return contentContainsAnyNeedle(text, scopeNeedles(scope)) || matchesDocument(text, scope);
    default: {
      const unexpected = scope.kind;
      throw new Error("Alcance de purga no reconocido: " + unexpected);
    }
  }
}

async function purgeMemorySurface(paths, scope, options) {
  const loaded = await readJsonStore(paths.memory, { key: options.sealKey, label: "memoria" });
  if (!loaded.exists) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  const state = loaded.data;
  if (scope.kind === "total") {
    await writeJsonStore(paths.memory, { version: 1, memories: [], receipts: [] }, {
      key: options.sealKey,
      label: "memoria",
      sealed: loaded.sealed
    });
    return { changed: true };
  }
  const needles = scopeNeedles(scope);
  const memories = (state.memories ?? []).map((item) => {
    const leak =
      valueLeaksNeedles(item.valor ?? item.value, needles) ||
      (item.historial ?? item.history ?? []).some((entry) => valueLeaksNeedles(entry.valor ?? entry.value, needles));
    if (!leak) return item;
    return {
      ...item,
      valor: REDACTED,
      estado: "purga_aplicacion",
      historial: (item.historial ?? []).map((entry) => ({
        ...entry,
        valor: REDACTED,
        cambio: String(entry.cambio ?? "").startsWith("purga_aplicacion")
          ? entry.cambio
          : `purga_aplicacion:${entry.cambio ?? "desconocido"}`
      }))
    };
  });
  const receipts = (state.receipts ?? []).map((item) =>
    valueLeaksNeedles(item, needles) ? { ...item, detalle: REDACTED } : item
  );
  await writeJsonStore(paths.memory, { ...state, memories, receipts }, {
    key: options.sealKey,
    label: "memoria",
    sealed: loaded.sealed
  });
  return { changed: true };
}

async function purgeSessionSurface(paths, scope, options) {
  const loaded = await readJsonStore(paths.session, { key: options.sealKey, label: "sesion" });
  if (!loaded.exists) return { changed: false, skipped: true };
  const messages = Array.isArray(loaded.data) ? loaded.data : [];
  let next;
  switch (scope.kind) {
    case "total":
    case "session":
      next = [];
      break;
    case "topic":
    case "document":
      next = messages.filter((item) => !shouldDropText(item?.content ?? "", scope));
      break;
    default: {
      const unexpected = scope.kind;
      throw new Error("Alcance de purga no reconocido: " + unexpected);
    }
  }
  await writeJsonStore(paths.session, next, {
    key: options.sealKey,
    label: "sesion",
    sealed: loaded.sealed
  });
  return { changed: true, removed: messages.length - next.length };
}

async function purgeRulesSurface(paths, scope, options) {
  const loaded = await readJsonStore(paths.rules, { key: options.sealKey, label: "reglas-procedimentales" });
  if (!loaded.exists) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  if (scope.kind === "total") {
    await writeJsonStore(paths.rules, { version: 1, rules: [], receipts: [] }, {
      key: options.sealKey,
      label: "reglas-procedimentales",
      sealed: loaded.sealed
    });
    return { changed: true };
  }
  const needles = scopeNeedles(scope);
  const rules = (loaded.data.rules ?? []).map((rule) => {
    if (!valueLeaksNeedles(rule, needles)) return rule;
    return {
      ...rule,
      trigger: REDACTED,
      instruction: REDACTED,
      estado: "purga_aplicacion",
      historial: (rule.historial ?? []).map((entry) => ({ ...entry, instruction: REDACTED }))
    };
  });
  const receipts = (loaded.data.receipts ?? []).map((item) =>
    valueLeaksNeedles(item, needles) ? { ...item, detalle: REDACTED } : item
  );
  await writeJsonStore(paths.rules, { ...loaded.data, rules, receipts }, {
    key: options.sealKey,
    label: "reglas-procedimentales",
    sealed: loaded.sealed
  });
  return { changed: true };
}

async function purgeSqliteRag(dbPath, scope) {
  const sqlite = await loadNodeSqlite();
  if (!sqlite || !(await pathExists(dbPath))) return { changed: false, skipped: true };
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    const rows = db.prepare("SELECT id, file_path AS filePath, body FROM rag_chunks").all();
    const dropIds = [];
    for (const row of rows) {
      const drop =
        scope.kind === "total" ||
        (scope.kind === "document" && (matchesDocument(row.filePath, scope) || contentContainsAnyNeedle(row.body, scopeNeedles(scope)))) ||
        (scope.kind === "topic" && contentContainsAnyNeedle(`${row.filePath}\n${row.body}`, scopeNeedles(scope)));
      if (drop) dropIds.push(row.id);
    }
    if (scope.kind === "session") {
      return { changed: false, skipped: true };
    }
    for (const id of dropIds) {
      db.prepare("DELETE FROM rag_fts WHERE chunk_id = ?").run(id);
      db.prepare("DELETE FROM rag_chunks WHERE id = ?").run(id);
      db.prepare("DELETE FROM rag_vectors WHERE chunk_id = ?").run(id);
    }
    if (scope.kind === "total") {
      db.exec("DELETE FROM rag_fts; DELETE FROM rag_chunks; DELETE FROM rag_vectors;");
    }
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      /* journal mode puede no ser WAL */
    }
    db.exec("VACUUM;");
    return { changed: dropIds.length > 0 || scope.kind === "total", removed: dropIds.length };
  } finally {
    db.close();
  }
}

async function purgeVectorsJson(file, scope) {
  if (!(await pathExists(file))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  const loaded = await readJsonStore(file);
  const rows = Array.isArray(loaded.data?.vectors) ? loaded.data.vectors : [];
  const kept =
    scope.kind === "total"
      ? []
      : rows.filter((row) => {
          const blob = `${row.filePath ?? ""}\n${row.body ?? ""}`;
          if (scope.kind === "document" && matchesDocument(row.filePath, scope)) return false;
          return !contentContainsAnyNeedle(blob, scopeNeedles(scope));
        });
  await writeJsonStore(file, { version: 1, vectors: kept });
  return { changed: true, removed: rows.length - kept.length };
}

async function purgeKnowledgeFile(file, scope, { key = null, label = null } = {}) {
  if (!(await pathExists(file))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  if (scope.kind === "total") {
    await removeIfExists(file);
    return { changed: true, removed: 1 };
  }
  const loaded = await readJsonStore(file, { key, label });
  const data = loaded.data ?? {};
  if (scope.kind === "document" || scope.kind === "topic") {
    const needles = scopeNeedles(scope);
    if (data.files && typeof data.files === "object") {
      for (const filePath of Object.keys(data.files)) {
        if (matchesDocument(filePath, scope) || contentContainsAnyNeedle(filePath, needles)) {
          delete data.files[filePath];
        }
      }
    }
    if (Array.isArray(data.chunks)) {
      data.chunks = data.chunks.filter((chunk) => {
        const blob = `${chunk.filePath ?? ""}\n${chunk.body ?? ""}`;
        if (scope.kind === "document" && matchesDocument(chunk.filePath, scope)) return false;
        return !contentContainsAnyNeedle(blob, needles);
      });
    }
    if (Array.isArray(data.vectors)) {
      data.vectors = data.vectors.filter((row) => {
        const filePath = row.meta?.filePath ?? row.filePath ?? "";
        const blob = `${filePath}\n${row.meta?.body ?? row.body ?? ""}`;
        if (scope.kind === "document" && matchesDocument(filePath, scope)) return false;
        return !contentContainsAnyNeedle(blob, needles);
      });
    }
    await writeJsonStore(file, data, { key, label, sealed: Boolean(loaded.sealed && key) });
    return { changed: true };
  }
  return { changed: false, skipped: true };
}

async function purgeRagIndex(paths, scope, options = {}) {
  const found = await discoverExisting(paths);
  const sqliteResult = found.ragSqlite ? await purgeSqliteRag(found.ragSqlite, scope) : { skipped: true };
  const vectorsResult = found.ragVectors ? await purgeVectorsJson(found.ragVectors, scope) : { skipped: true };
  const key = options.sealKey ?? options.seal?.key ?? null;
  const knowledgeResults = [];
  const knowledgeFiles = [
    [found.knowledgeLibrarySealed ?? paths.knowledgeLibrarySealed, "kort-knowledge-library"],
    [found.knowledgeIndexSealed ?? paths.knowledgeIndexSealed, "kort-knowledge-index"],
    [found.knowledgeLibraryJson ?? paths.knowledgeLibraryJson, null],
    [found.knowledgeIndexJson ?? paths.knowledgeIndexJson, null]
  ];
  for (const [file, label] of knowledgeFiles) {
    knowledgeResults.push(await purgeKnowledgeFile(file, scope, { key: label ? key : null, label }));
  }
  if (scope.kind === "total") {
    await removeIfExists(`${found.ragSqlite ?? paths.ragSqlite}-wal`);
    await removeIfExists(`${found.ragSqlite ?? paths.ragSqlite}-shm`);
    await removeIfExists(paths.ragSqliteJournal);
    await removeIfExists(found.ragSqlite ?? paths.ragSqlite);
    await removeIfExists(found.ragVectors ?? paths.ragVectors);
    await removeIfExists(paths.ragVectorsAlt);
    await removeIfExists(paths.knowledgeLibrarySealed);
    await removeIfExists(paths.knowledgeIndexSealed);
    await removeIfExists(paths.knowledgeLibraryJson);
    await removeIfExists(paths.knowledgeIndexJson);
  }
  return { sqliteResult, vectorsResult, knowledgeResults };
}

async function purgeDerivedDocs(paths, scope) {
  if (scope.kind === "session") return { changed: false, skipped: true };
  if (!(await pathExists(paths.ragDocs))) return { changed: false, skipped: true };
  const files = await listFilesRecursive(paths.ragDocs);
  let removed = 0;
  for (const file of files) {
    let drop = scope.kind === "total" || matchesDocument(file, scope);
    if (!drop && (scope.kind === "topic" || scope.kind === "document")) {
      const raw = await readTextFile(file);
      drop = contentContainsAnyNeedle(raw ?? "", scopeNeedles(scope));
    }
    if (drop) {
      await rm(file, { force: true });
      removed += 1;
    }
  }
  return { changed: removed > 0, removed };
}

async function purgeJobsJson(file, scope) {
  if (!(await pathExists(file))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  const loaded = await readJsonStore(file);
  const jobs = loaded.data?.jobs ?? {};
  const receipts = Array.isArray(loaded.data?.receipts) ? loaded.data.receipts : [];
  if (scope.kind === "total") {
    await writeJsonStore(file, { jobs: {}, receipts: [] });
    return { changed: true };
  }
  const needles = scopeNeedles(scope);
  const keptJobs = {};
  const dropped = new Set();
  for (const [id, job] of Object.entries(jobs)) {
    if (valueLeaksNeedles(job, needles) || matchesDocument(JSON.stringify(job), scope)) dropped.add(id);
    else keptJobs[id] = job;
  }
  const keptReceipts = receipts.filter((rec) => !dropped.has(rec.jobId) && !valueLeaksNeedles(rec, needles));
  await writeJsonStore(file, { jobs: keptJobs, receipts: keptReceipts });
  return { changed: true, removed: dropped.size };
}

async function purgeJobsSqlite(file, scope) {
  const sqlite = await loadNodeSqlite();
  if (!sqlite || !(await pathExists(file))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  const db = new sqlite.DatabaseSync(file);
  try {
    if (scope.kind === "total") {
      db.exec("DELETE FROM kort_job_receipts; DELETE FROM kort_jobs;");
    } else {
      const rows = db.prepare("SELECT id, name, payload, checkpoint FROM kort_jobs").all();
      const needles = scopeNeedles(scope);
      for (const row of rows) {
        const blob = `${row.name}\n${row.payload}\n${row.checkpoint}`;
        if (contentContainsAnyNeedle(blob, needles) || matchesDocument(blob, scope)) {
          db.prepare("DELETE FROM kort_job_receipts WHERE job_id = ?").run(row.id);
          db.prepare("DELETE FROM kort_jobs WHERE id = ?").run(row.id);
        }
      }
      const receipts = db.prepare("SELECT id, detail FROM kort_job_receipts").all();
      for (const rec of receipts) {
        if (contentContainsAnyNeedle(rec.detail ?? "", needles)) {
          db.prepare("DELETE FROM kort_job_receipts WHERE id = ?").run(rec.id);
        }
      }
    }
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      /* ignore */
    }
    db.exec("VACUUM;");
    return { changed: true };
  } finally {
    db.close();
  }
}

async function purgeJobs(paths, scope) {
  const found = await discoverExisting(paths);
  const jsonResult = found.jobsJson ? await purgeJobsJson(found.jobsJson, scope) : { skipped: true };
  const sqliteResult = found.jobsSqlite ? await purgeJobsSqlite(found.jobsSqlite, scope) : { skipped: true };
  return { jsonResult, sqliteResult };
}

async function purgeFinanceLedger(paths, scope) {
  if (!(await pathExists(paths.financeLedger))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  if (scope.kind === "total") {
    await writeJsonStore(paths.financeLedger, emptyFinanceLedger());
    return { changed: true };
  }
  const loaded = await readJsonStore(paths.financeLedger);
  const needles = scopeNeedles(scope);
  const entries = (loaded.data.entries ?? []).filter((entry) => {
    if (scope.kind === "document" && (entry.sourceId === scope.documentId || entry.receipt?.invoiceId === scope.documentId)) {
      return false;
    }
    return !valueLeaksNeedles(entry, needles);
  });
  await writeJsonStore(paths.financeLedger, {
    schema: loaded.data.schema ?? "kortia-finance-ledger-v1",
    entries,
    monthTotals: recomputeMonthTotals(entries)
  });
  return { changed: true };
}

async function purgeMissionLedger(paths, scope) {
  if (!(await pathExists(paths.missionLedger))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  if (scope.kind === "total") {
    await writeJsonStore(paths.missionLedger, emptyMissionLedger());
    return { changed: true };
  }
  const loaded = await readJsonStore(paths.missionLedger);
  const needles = scopeNeedles(scope);
  const missions = {};
  const byIdempotencyKey = {};
  for (const [id, record] of Object.entries(loaded.data.missions ?? {})) {
    if (valueLeaksNeedles(record, needles) || matchesDocument(JSON.stringify(record), scope)) continue;
    missions[id] = record;
    const key = record?.contract?.idempotencyKey;
    if (key) byIdempotencyKey[key] = id;
  }
  await writeJsonStore(paths.missionLedger, {
    schema: loaded.data.schema ?? "kort-mission-ledger-v1",
    missions,
    byIdempotencyKey
  });
  return { changed: true };
}

async function purgeDirectorHistory(paths, scope) {
  if (!(await pathExists(paths.directorHistory))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  if (scope.kind === "total") {
    await writeJsonStore(paths.directorHistory, emptyDirectorHistory());
    return { changed: true };
  }
  const loaded = await readJsonStore(paths.directorHistory);
  const needles = scopeNeedles(scope);
  await writeJsonStore(paths.directorHistory, {
    schema: loaded.data.schema ?? "kort-director-history-v1",
    lessons: (loaded.data.lessons ?? []).filter((item) => !valueLeaksNeedles(item, needles)),
    decisions: (loaded.data.decisions ?? []).filter((item) => !valueLeaksNeedles(item, needles))
  });
  return { changed: true };
}

async function purgePersonalEvents(paths, scope, options) {
  if (!(await pathExists(paths.personalEvents))) return { changed: false, skipped: true };
  if (scope.kind === "session") return { changed: false, skipped: true };
  const key = options.sealKey ?? options.seal?.key ?? null;
  const store = await openPersonalEventStore({
    dir: paths.home,
    key,
    sealed: Boolean(key)
  });
  if (scope.kind === "total") {
    await store.wipeAll();
    return { changed: true };
  }
  return store.purgeNeedles(scopeNeedles(scope));
}

async function purgeTree(dir, scope, { wipeAll = false } = {}) {
  if (!(await pathExists(dir))) return { changed: false, skipped: true };
  const files = await listFilesRecursive(dir);
  let removed = 0;
  for (const file of files) {
    let drop = wipeAll || scope.kind === "total" || (scope.kind === "session" && /sesion|session/i.test(file));
    if (!drop && scope.kind !== "session") {
      const bytes = await readBytes(file);
      const text = bytes ? bytes.toString("utf8") : "";
      drop = contentContainsAnyNeedle(text, scopeNeedles(scope)) || matchesDocument(file, scope);
    }
    if (drop) {
      await rm(file, { force: true });
      removed += 1;
    }
  }
  return { changed: removed > 0, removed };
}

async function purgeTmp(paths, scope) {
  const files = await listFilesRecursive(paths.home);
  let removed = 0;
  for (const file of files) {
    const base = path.basename(file);
    const isTmp = base.endsWith(".tmp") || file.startsWith(paths.tmpDir + path.sep);
    if (!isTmp) continue;
    let drop = scope.kind === "total" || scope.kind === "session";
    if (!drop) {
      const bytes = await readBytes(file);
      drop = contentContainsAnyNeedle(bytes ? bytes.toString("utf8") : "", scopeNeedles(scope));
    }
    if (drop) {
      await rm(file, { force: true });
      removed += 1;
    }
  }
  if (scope.kind === "total" && (await pathExists(paths.tmpDir))) {
    await rm(paths.tmpDir, { recursive: true, force: true });
    await mkdir(paths.tmpDir, { recursive: true });
  }
  return { changed: removed > 0, removed };
}

async function purgeSyncLocal(paths, scope) {
  if (!(await pathExists(paths.syncStore))) return { changed: false, skipped: true };
  if (scope.kind === "total" || scope.kind === "session") {
    await writeTextStore(paths.syncStore, JSON.stringify({ records: [], purged: true }));
    return { changed: true };
  }
  const raw = await readTextFile(paths.syncStore);
  if (contentContainsAnyNeedle(raw ?? "", scopeNeedles(scope))) {
    await writeTextStore(
      paths.syncStore,
      JSON.stringify({ records: [], purged: true, note: REDACTED })
    );
    return { changed: true };
  }
  return { changed: false };
}

export async function purgeSurface(surfaceId, home, scope, options = {}) {
  const paths = resolvePrivacyPaths(home, options.paths);
  switch (surfaceId) {
    case "memory":
      return purgeMemorySurface(paths, scope, options);
    case "session":
      return purgeSessionSurface(paths, scope, options);
    case "rules":
      return purgeRulesSurface(paths, scope, options);
    case "rag_index":
      return purgeRagIndex(paths, scope, options);
    case "derived_docs":
      return purgeDerivedDocs(paths, scope);
    case "jobs":
      return purgeJobs(paths, scope);
    case "finance_ledger":
      return purgeFinanceLedger(paths, scope);
    case "missions_local":
      return purgeMissionLedger(paths, scope);
    case "director_history":
      return purgeDirectorHistory(paths, scope);
    case "caches":
      return purgeTree(paths.cacheDir, scope, { wipeAll: scope.kind === "total" });
    case "exports":
      return purgeTree(paths.exportsDir, scope, { wipeAll: scope.kind === "total" });
    case "tmp":
      return purgeTmp(paths, scope);
    case "logs":
      return purgeTree(paths.logsDir, scope, { wipeAll: scope.kind === "total" || scope.kind === "session" });
    case "sync_local":
      return purgeSyncLocal(paths, scope);
    case "personal_events":
      return purgePersonalEvents(paths, scope, options);
    default: {
      const unexpected = surfaceId;
      throw new Error("Superficie de purga no reconocida: " + unexpected);
    }
  }
}

export async function scanHomeForNeedles(home, needles, options = {}) {
  const paths = resolvePrivacyPaths(home, options.paths);
  const files = await listFilesRecursive(paths.home);
  const leaks = [];
  const wanted = uniqueNeedles(needles);
  if (wanted.length === 0) return leaks;
  for (const file of files) {
    if (file === paths.journal) continue;
    const base = path.basename(file);
    if (base.endsWith(".lock") || base.startsWith(".")) continue;
    const bytes = await readBytes(file);
    if (!bytes) continue;
    const text = bytes.toString("utf8");
    for (const needle of wanted) {
      if (needle.length >= 4 ? text.includes(needle) : contentContainsAnyNeedle(text, [needle])) {
        leaks.push({ file, needle });
      }
    }
  }
  return leaks;
}

export async function listHomeTmpFiles(home) {
  const files = await listFilesRecursive(home);
  return files.filter((file) => file.endsWith(".tmp"));
}
