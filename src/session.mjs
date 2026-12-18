import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "./durable-file.mjs";
import { isSealed, openText, sealText } from "./seal.mjs";

const FILE = "sesion.json";
const LIMIT = 40;

export function memorySession() {
  const messages = [];
  return {
    messages,
    recent(limit = 8) {
      return messages.slice(-limit);
    },
    async add(role, content) {
      messages.push({ role, content, at: new Date().toISOString() });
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
  return {
    file,
    async close() {
      await claim.release();
    },
    recent(limit = 8) {
      return messages.slice(-limit);
    },
    add(role, content) {
      return claim.exclusive(async () => {
        messages.push({ role, content, at: now() });
        messages = messages.slice(-LIMIT);
        const json = JSON.stringify(messages, null, 2) + "\n";
        await writeAtomic(file, sealed ? sealText(json, key, "sesion") : json);
      });
    },
    /**
     * Tras purga de datos de aplicación: elimina turnos de sesión que citan el id o el valor purgado.
     */
    purgeTurnsForMemory(memoryId, sensitiveText) {
      const id = String(memoryId ?? "");
      const needle = String(sensitiveText ?? "");
      return claim.exclusive(async () => {
        messages = messages.filter((item) => {
          const content = item.content ?? "";
          if (id && content.includes(id)) return false;
          if (needle && needle.length >= 4 && content.includes(needle)) return false;
          return true;
        });
        const json = JSON.stringify(messages, null, 2) + "\n";
        await writeAtomic(file, sealed ? sealText(json, key, "sesion") : json);
      });
    },
  };
}
