import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "./durable-file.mjs";
import {
  cleanupPurgeTmpFiles,
  contentContainsAnyNeedle,
  contentContainsNeedle,
  markPurgeJournal,
  readPurgeJournal
} from "./memory-privacy.mjs";
import { isSealed, openText, sealText } from "./seal.mjs";

const FILE = "sesion.json";
const LIMIT = 40;

function turnMatchesPurge(item, memoryId, needles) {
  const content = item.content ?? "";
  const id = String(memoryId ?? "");
  if (id && content.includes(id)) return true;
  return contentContainsAnyNeedle(content, needles);
}

function filterPurgedTurns(messages, memoryId, needles) {
  return messages.filter((item) => !turnMatchesPurge(item, memoryId, needles));
}

export function memorySession() {
  const messages = [];
  return {
    messages,
    recent(limit = 8) {
      return messages.slice(-limit);
    },
    async add(role, content, extra = {}) {
      const turn = { role, content, at: new Date().toISOString() };
      if (Array.isArray(extra.citations) && extra.citations.length) turn.citations = extra.citations;
      messages.push(turn);
    },
    async purgeTurnsForMemory(memoryId, sensitiveText) {
      const needles = Array.isArray(sensitiveText) ? sensitiveText : [sensitiveText];
      const kept = filterPurgedTurns(messages, memoryId, needles);
      messages.length = 0;
      messages.push(...kept);
    }
  };
}

export async function openSession(dir, options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const claim = await acquireWriter(dir, "sesion");
  const file = path.join(dir, FILE);
  const key = options.seal?.key ?? null;
  let messages = [];
  let sealed = Boolean(key);
  try {
    await mkdir(dir, { recursive: true });
    await cleanupPurgeTmpFiles(dir);
    const bytes = await readFile(file);
    const text = isSealed(bytes) ? openText(bytes, key, "sesion") : bytes.toString("utf8");
    sealed = isSealed(bytes);
    const data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error("Sesión no válida");
    messages = data.filter(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string");
  } catch (error) {
    if (error?.code !== "ENOENT") {
      await claim.release();
      throw error;
    }
  }

  async function persistMessages(nextMessages) {
    const persist = options.persist ?? (async (value) => {
      const json = JSON.stringify(value, null, 2) + "\n";
      await writeAtomic(file, sealed ? sealText(json, key, "sesion") : json);
    });
    await persist(nextMessages);
    messages = nextMessages;
  }

  try {
    const journal = await readPurgeJournal(dir, key);
    if (journal && !journal.sessionDone) {
      const recovered = filterPurgedTurns(messages, journal.memoryId, journal.needles).slice(-LIMIT);
      await persistMessages(recovered);
      await markPurgeJournal(dir, { sessionDone: true }, key);
    }
  } catch (error) {
    await claim.release();
    throw error;
  }

  return {
    file,
    async close() {
      await claim.release();
    },
    recent(limit = 8) {
      return messages.slice(-limit);
    },
    add(role, content, extra = {}) {
      return claim.exclusive(async () => {
        const turn = { role, content, at: now() };
        if (Array.isArray(extra.citations) && extra.citations.length) turn.citations = extra.citations;
        const next = messages.concat([turn]).slice(-LIMIT);
        await persistMessages(next);
      });
    },
    /**
     * Tras purga de datos de aplicación: elimina turnos que citan el id o cualquiera
     * de las versiones/valores purgados, incluidos secretos de menos de 4 caracteres.
     */
    purgeTurnsForMemory(memoryId, sensitiveText) {
      const needles = Array.isArray(sensitiveText) ? sensitiveText : [sensitiveText];
      return claim.exclusive(async () => {
        const next = filterPurgedTurns(messages, memoryId, needles).slice(-LIMIT);
        await persistMessages(next);
        await markPurgeJournal(dir, { sessionDone: true }, key);
      });
    },
    contentContainsNeedle
  };
}
