import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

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
  const file = path.join(dir, FILE);
  let messages = [];
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(data)) throw new Error("Sesión no válida");
    messages = data.filter(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return {
    file,
    recent(limit = 8) {
      return messages.slice(-limit);
    },
    async add(role, content) {
      messages.push({ role, content, at: now() });
      messages = messages.slice(-LIMIT);
      await writeFile(file, JSON.stringify(messages, null, 2) + "\n", "utf8");
    }
  };
}
