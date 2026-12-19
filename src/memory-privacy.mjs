import { createHash, randomUUID } from "node:crypto";
import { access, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./durable-file.mjs";
import { isSealed, openText, sealText } from "./seal.mjs";

export const MEMORY_PURGE_REDACTED = "[purga-datos-aplicacion]";
export const RULE_PURGE_REDACTED = MEMORY_PURGE_REDACTED;
export const PURGE_JOURNAL_FILE = "purga-memoria.journal";
export const PURGE_REQUEST_REDACTED = "purga el recuerdo [solicitud-redactada]";

/** Contrato explícito de niveles de eliminación. */
export const DELETION_LEVELS = Object.freeze({
  logical: Object.freeze({
    id: "borrado_logico",
    label: "Borrado lógico",
    summary: "Oculta el recuerdo de la lista activa y deja un tombstone. El valor puede permanecer en historial, recibos y turnos."
  }),
  application: Object.freeze({
    id: "purga_datos_aplicacion",
    label: "Purga de datos de la aplicación",
    summary: "Elimina todas las versiones, recibos y turnos controlados por Kort para ese recuerdo. No equivale a destrucción forense."
  }),
  forensic: Object.freeze({
    id: "destruccion_forense",
    label: "Destrucción forense",
    summary: "Borrado a nivel de bloques físicos, SSD, TRIM o sistema operativo. Queda fuera del alcance de Node/OS en esta aplicación."
  })
});

export const FORENSIC_LIMITATION =
  "Esto no borra bloques físicos del SSD ni garantiza destrucción forense a nivel de sistema operativo; ese nivel queda fuera del alcance de Node/OS.";

const journalChains = new Map();

function journalPath(dir) {
  return path.join(dir, PURGE_JOURNAL_FILE);
}

function withJournalLock(dir, work) {
  const key = path.resolve(dir);
  const previous = journalChains.get(key) ?? Promise.resolve();
  const run = previous.then(work, work);
  journalChains.set(key, run.then(() => {}, () => {}));
  return run;
}

export function hashNeedle(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

export function uniqueNeedles(values) {
  const seen = new Set();
  const needles = [];
  for (const value of values) {
    const text = String(value ?? "");
    if (!text || text === MEMORY_PURGE_REDACTED) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    needles.push(text);
  }
  return needles;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Los valores de 4+ caracteres se buscan como subcadena.
 * Los de 1–3 caracteres se buscan como token Unicode para no vaciar turnos ajenos
 * y, aun así, no ignorar secretos cortos.
 */
export function contentContainsNeedle(content, needle) {
  const text = String(content ?? "");
  const value = String(needle ?? "");
  if (!value || !text) return false;
  if (value.length >= 4) return text.includes(value);
  if (text === value) return true;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(value)}(?:$|[^\\p{L}\\p{N}])`, "u");
  return pattern.test(text);
}

export function contentContainsAnyNeedle(content, needles) {
  return uniqueNeedles(needles).some((needle) => contentContainsNeedle(content, needle));
}

export function redactNeedles(text, needles) {
  let output = String(text ?? "");
  const ordered = uniqueNeedles(needles).slice().sort((a, b) => b.length - a.length);
  for (const needle of ordered) {
    if (needle.length >= 4) {
      output = output.split(needle).join(MEMORY_PURGE_REDACTED);
      continue;
    }
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(needle)}(?=$|[^\\p{L}\\p{N}])`, "gu");
    output = output.replace(pattern, `$1${MEMORY_PURGE_REDACTED}`);
  }
  return output;
}

export function collectMemoryNeedles(memory, receipts = []) {
  if (!memory) return [];
  const values = [memory.valor, memory.value];
  for (const entry of memory.historial ?? memory.history ?? []) {
    values.push(entry?.valor ?? entry?.value);
  }
  for (const receipt of receipts) {
    if (receipt?.recuerdoId === memory.id || receipt?.memoryId === memory.id) {
      values.push(receipt.detalle ?? receipt.detail);
    }
  }
  return uniqueNeedles(values);
}

export function deletionContractText(level) {
  switch (level) {
    case "logical":
      return `${DELETION_LEVELS.logical.label}: ${DELETION_LEVELS.logical.summary} No es purga de datos de la aplicación ni destrucción forense.`;
    case "application":
      return `${DELETION_LEVELS.application.label}: ${DELETION_LEVELS.application.summary} ${FORENSIC_LIMITATION}`;
    case "forensic":
      return `${DELETION_LEVELS.forensic.label}: ${DELETION_LEVELS.forensic.summary}`;
    default: {
      const unexpected = level;
      throw new Error("Nivel de eliminación no reconocido: " + unexpected);
    }
  }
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

async function readJournalFile(dir, key) {
  const file = journalPath(dir);
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const text = isSealed(bytes) ? openText(bytes, key, "purga-memoria") : bytes.toString("utf8");
  const data = JSON.parse(text);
  if (!data || data.version !== 1 || typeof data.memoryId !== "string" || !Array.isArray(data.needles)) {
    throw new Error("Diario de purga no válido");
  }
  return data;
}

async function writeJournalFile(dir, journal, key) {
  const json = JSON.stringify(journal) + "\n";
  const payload = key ? sealText(json, key, "purga-memoria") : json;
  await writeAtomic(journalPath(dir), payload);
}

export async function readPurgeJournal(dir, key = null) {
  return withJournalLock(dir, () => readJournalFile(dir, key));
}

export async function writePurgeJournal(dir, journal, key = null) {
  return withJournalLock(dir, () => writeJournalFile(dir, journal, key));
}

export async function clearPurgeJournal(dir) {
  return withJournalLock(dir, async () => {
    const file = journalPath(dir);
    if (!(await fileExists(file))) return;
    await writeAtomic(file, `${"0".repeat(64)}\n`);
    await rm(file, { force: true });
  });
}

export async function beginPurgeJournal(dir, { memoryId, needles, key = null, rulesPresent = false, sessionPresent = true }) {
  const journal = {
    version: 1,
    opId: randomUUID(),
    memoryId,
    needles: uniqueNeedles(needles),
    needleHashes: uniqueNeedles(needles).map(hashNeedle),
    memoryDone: false,
    sessionDone: !sessionPresent,
    rulesDone: !rulesPresent,
    startedAt: new Date().toISOString()
  };
  await writePurgeJournal(dir, journal, key);
  return journal;
}

export async function markPurgeJournal(dir, patch, key = null) {
  return withJournalLock(dir, async () => {
    const current = await readJournalFile(dir, key);
    if (!current) return null;
    const next = { ...current, ...patch };
    if (next.memoryDone && next.sessionDone && next.rulesDone) {
      const file = journalPath(dir);
      await writeAtomic(file, `${"0".repeat(64)}\n`);
      await rm(file, { force: true });
      return null;
    }
    await writeJournalFile(dir, next, key);
    return next;
  });
}

export async function cleanupPurgeTmpFiles(dir) {
  let names = [];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  const stale = names.filter((name) =>
    /^(memoria\.json|sesion\.json|reglas-procedimentales\.json|purga-memoria\.journal)\..+\.tmp$/.test(name)
  );
  await Promise.all(stale.map((name) => rm(path.join(dir, name), { force: true })));
}

export async function storePresence(dir) {
  return {
    sessionPresent: await fileExists(path.join(dir, "sesion.json")),
    rulesPresent: await fileExists(path.join(dir, "reglas-procedimentales.json"))
  };
}

export function journalIsComplete(journal) {
  return Boolean(journal?.memoryDone && journal?.sessionDone && journal?.rulesDone);
}

/** Quita secretos de cualquier traza o mensaje de error. Nunca se registran needles en claro. */
export function redactSecretsForTrace(text, needles = []) {
  return redactNeedles(String(text ?? ""), needles);
}
