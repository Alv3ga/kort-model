import { createHash, randomUUID } from "node:crypto";
import { access, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../durable-file.mjs";
import { isSealed, openText, sealText } from "../seal.mjs";
import { DELETION_LEVEL } from "./contract.mjs";

export const PRIVACY_JOURNAL_FILE = "privacy-purge.journal";
export const JOURNAL_SEAL_LABEL = "privacy-purge";

const journalChains = new Map();

function journalPath(home) {
  return path.join(home, PRIVACY_JOURNAL_FILE);
}

function withJournalLock(home, work) {
  const key = path.resolve(home);
  const previous = journalChains.get(key) ?? Promise.resolve();
  const run = previous.then(work, work);
  journalChains.set(key, run.then(() => {}, () => {}));
  return run;
}

async function fileExists(file) {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export function hashNeedle(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

async function readJournalFile(home, key) {
  const file = journalPath(home);
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const text = isSealed(bytes) ? openText(bytes, key, JOURNAL_SEAL_LABEL) : bytes.toString("utf8");
  const data = JSON.parse(text);
  if (!data || data.version !== 1 || typeof data.opId !== "string" || !data.scope) {
    throw new Error("Diario de purga integral no válido");
  }
  if (data.deletionLevel !== DELETION_LEVEL) {
    throw new Error("Diario de purga sin etiqueta application_purge");
  }
  return data;
}

async function writeJournalFile(home, journal, key) {
  const json = JSON.stringify(journal) + "\n";
  const payload = key ? sealText(json, key, JOURNAL_SEAL_LABEL) : json;
  await writeAtomic(journalPath(home), payload);
}

export async function readPrivacyJournal(home, key = null) {
  return withJournalLock(home, () => readJournalFile(home, key));
}

export async function writePrivacyJournal(home, journal, key = null) {
  return withJournalLock(home, () => writeJournalFile(home, journal, key));
}

export async function destroyPrivacyJournal(home) {
  return withJournalLock(home, async () => {
    const file = journalPath(home);
    if (!(await fileExists(file))) return;
    await writeAtomic(file, `${"0".repeat(64)}\n`);
    await rm(file, { force: true });
  });
}

export async function beginPrivacyJournal(home, { scope, needles, surfaces, key = null }) {
  const journal = {
    version: 1,
    opId: randomUUID(),
    deletionLevel: DELETION_LEVEL,
    forensicDestruction: false,
    scope,
    needles: [...needles],
    needleHashes: needles.map(hashNeedle),
    surfaces: Object.fromEntries(surfaces.map((id) => [id, "pending"])),
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await writePrivacyJournal(home, journal, key);
  return journal;
}

export async function markPrivacySurface(home, surfaceId, status, key = null) {
  return withJournalLock(home, async () => {
    const current = await readJournalFile(home, key);
    if (!current) return null;
    const next = {
      ...current,
      surfaces: { ...current.surfaces, [surfaceId]: status },
      updatedAt: new Date().toISOString()
    };
    await writeJournalFile(home, next, key);
    return next;
  });
}

export function pendingSurfaces(journal) {
  if (!journal?.surfaces) return [];
  return Object.entries(journal.surfaces)
    .filter(([, status]) => status !== "done")
    .map(([id]) => id);
}

export function journalIsComplete(journal) {
  return Boolean(journal) && pendingSurfaces(journal).length === 0;
}
