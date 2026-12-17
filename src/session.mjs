import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "./durable-file.mjs";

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
  let messages = [];
  try {
    await mkdir(dir, { recursive: true });
    const data = JSON.parse(await readFile(file, "utf8"));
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
        await writeAtomic(file, JSON.stringify(messages, null, 2) + "\n");
      });
    }
  };
}
