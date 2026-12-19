import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isExternalMutationAction, isReadOnlyAllowlisted, normalizeActionName } from "../personal-assistant/security/action-receipt.mjs";
import { loadNodeSqlite } from "../storage/sqlite-backend.mjs";

export const JOB_STATES = new Set([
  "queued",
  "running",
  "waiting_human",
  "paused",
  "completed",
  "failed"
]);

const JOB_DDL = `
CREATE TABLE IF NOT EXISTS kort_jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  payload TEXT NOT NULL,
  checkpoint TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kort_job_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  detail TEXT NOT NULL
);
`;

function receiptHash(body) {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

async function createJsonJobStore(dbPath) {
  await mkdir(path.dirname(dbPath), { recursive: true });
  async function load() {
    try {
      const raw = await readFile(dbPath, "utf8");
      return JSON.parse(raw);
    } catch (error) {
      if (error?.code === "ENOENT") return { jobs: {}, receipts: [] };
      throw error;
    }
  }
  async function save(data) {
    await writeFile(dbPath, JSON.stringify(data, null, 2), "utf8");
  }
  return { load, save, backend: "json-fallback" };
}

export async function createKortJobsEngine(options = {}) {
  const sqlite = await loadNodeSqlite();
  const dataPath = options.dbPath ?? path.join(options.dataDir ?? ".", "kort-jobs.json");
  let db = null;
  let jsonStore = null;
  let backend = "json-fallback";

  if (sqlite && options.dbPath?.endsWith(".sqlite")) {
    await mkdir(path.dirname(options.dbPath), { recursive: true });
    db = new sqlite.DatabaseSync(options.dbPath);
    db.exec(JOB_DDL);
    backend = "sqlite";
  } else if (sqlite && options.preferSqlite) {
    const p = options.dbPath ?? path.join(options.dataDir ?? ".", "kort-jobs.sqlite");
    await mkdir(path.dirname(p), { recursive: true });
    db = new sqlite.DatabaseSync(p);
    db.exec(JOB_DDL);
    backend = "sqlite";
  } else {
    jsonStore = await createJsonJobStore(dataPath);
  }

  function transitionReceipt(jobId, fromState, toState, detail) {
    const body = { jobId, fromState, toState, detail, at: new Date().toISOString() };
    return { ...body, sha256: receiptHash(body) };
  }

  async function persistJob(job) {
    job.updated_at = new Date().toISOString();
    if (db) {
      db.prepare(
        "INSERT OR REPLACE INTO kort_jobs(id, name, state, payload, checkpoint, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).run(job.id, job.name, job.state, JSON.stringify(job.payload), JSON.stringify(job.checkpoint), job.updated_at);
    } else {
      const data = await jsonStore.load();
      data.jobs[job.id] = job;
      await jsonStore.save(data);
    }
  }

  async function appendReceipt(rec) {
    if (db) {
      db.prepare(
        "INSERT INTO kort_job_receipts(job_id, from_state, to_state, sha256, created_at, detail) VALUES (?, ?, ?, ?, ?, ?)"
      ).run(rec.jobId, rec.fromState ?? null, rec.toState, rec.sha256, rec.at, JSON.stringify(rec.detail ?? {}));
    } else {
      const data = await jsonStore.load();
      data.receipts.push(rec);
      await jsonStore.save(data);
    }
  }

  async function listJobs() {
    if (db) {
      const rows = db.prepare("SELECT * FROM kort_jobs ORDER BY updated_at DESC").all();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        state: row.state,
        payload: JSON.parse(row.payload),
        checkpoint: JSON.parse(row.checkpoint),
        updated_at: row.updated_at
      }));
    }
    const data = await jsonStore.load();
    return Object.values(data.jobs).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  async function getJob(id) {
    if (db) {
      const row = db.prepare("SELECT * FROM kort_jobs WHERE id = ?").get(id);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        state: row.state,
        payload: JSON.parse(row.payload),
        checkpoint: JSON.parse(row.checkpoint),
        updated_at: row.updated_at
      };
    }
    const data = await jsonStore.load();
    return data.jobs[id] ?? null;
  }

  async function createJob(name, payload = {}) {
    const job = {
      id: randomUUID(),
      name,
      state: "queued",
      payload,
      checkpoint: { completedSteps: [] },
      updated_at: new Date().toISOString()
    };
    await persistJob(job);
    const rec = transitionReceipt(job.id, null, "queued", { name });
    await appendReceipt({ ...rec, fromState: null, toState: "queued" });
    return job;
  }

  function assertStepAllowed(step) {
    const action = normalizeActionName(step?.action ?? "");
    if (!action) throw new Error("Paso sin acción (fail-closed)");
    if (isExternalMutationAction(action) || !isReadOnlyAllowlisted(action)) {
      return { needsHuman: true, action };
    }
    return { needsHuman: false, action };
  }

  async function runStep(jobId, step) {
    let job = await getJob(jobId);
    if (!job) throw new Error("Job no encontrado");
    if (job.state === "waiting_human") {
      throw new Error("Job detenido en waiting_human (fail-closed)");
    }
    if (job.state === "completed" || job.state === "failed") {
      return job;
    }
    const stepId = step.id ?? step.action;
    if (job.checkpoint.completedSteps.includes(stepId)) {
      return job;
    }
    const gate = assertStepAllowed(step);
    if (gate.needsHuman) {
      const from = job.state;
      job.state = "waiting_human";
      job.checkpoint.pendingAction = gate.action;
      await persistJob(job);
      const rec = transitionReceipt(job.id, from, "waiting_human", { pendingAction: gate.action });
      await appendReceipt({ ...rec, fromState: from, toState: "waiting_human" });
      return job;
    }
    const prior = job.state;
    job.state = "running";
    job.checkpoint.completedSteps.push(stepId);
    job.checkpoint.lastStep = stepId;
    await persistJob(job);
    const rec = transitionReceipt(job.id, prior, "running", { stepId });
    await appendReceipt({ ...rec, fromState: prior, toState: "running" });
    return job;
  }

  async function resume(jobId, options = {}) {
    const job = await getJob(jobId);
    if (!job) throw new Error("Job no encontrado");
    if (job.state !== "waiting_human" && job.state !== "paused") return job;
    const from = job.state;
    if (from === "waiting_human") {
      const humanAuthAt = options.humanAuthAt;
      if (!humanAuthAt || typeof humanAuthAt !== "string") {
        throw new Error("humanAuthAt obligatorio para reanudar desde waiting_human (fail-closed)");
      }
      const approvalBody = {
        jobId,
        pendingAction: job.checkpoint.pendingAction ?? null,
        humanAuthAt,
        at: new Date().toISOString()
      };
      const humanReceipt = {
        jobId,
        fromState: from,
        toState: "running",
        ...approvalBody,
        sha256: receiptHash(approvalBody)
      };
      await appendReceipt({
        ...humanReceipt,
        fromState: from,
        toState: "running",
        at: humanReceipt.at,
        detail: { humanApproval: true, humanAuthAt }
      });
    }
    job.state = "running";
    delete job.checkpoint.pendingAction;
    await persistJob(job);
    if (from === "paused") {
      const rec = transitionReceipt(job.id, from, "running", { resumed: "paused" });
      await appendReceipt({ ...rec, fromState: from, toState: "running" });
    }
    return job;
  }

  async function complete(jobId) {
    const job = await getJob(jobId);
    if (!job) throw new Error("Job no encontrado");
    if (job.state === "waiting_human") {
      throw new Error("No se puede completar en waiting_human sin humano");
    }
    const from = job.state;
    job.state = "completed";
    await persistJob(job);
    const rec = transitionReceipt(job.id, from, "completed", {});
    await appendReceipt({ ...rec, fromState: from, toState: "completed" });
    return job;
  }

  async function reload() {
    return { backend };
  }

  return {
    backend,
    createJob,
    getJob,
    listJobs,
    runStep,
    resume,
    complete,
    reload,
    close() {
      db?.close();
    }
  };
}