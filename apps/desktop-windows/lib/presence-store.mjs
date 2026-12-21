import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveKortHome } from "./kort-home.mjs";
import { DEFAULT_PRESENCE, normalizePresenceMode } from "./presence-policy.mjs";

export function presenceSettingsPath(env = process.env) {
  return path.join(resolveKortHome(env), "presence-settings.json");
}

export function createPresenceStore({
  env = process.env,
  readFileImpl = readFile,
  writeAtomic = null,
} = {}) {
  const filePath = presenceSettingsPath(env);

  async function load() {
    try {
      const raw = JSON.parse(await readFileImpl(filePath, "utf8"));
      if (!raw || typeof raw !== "object") return { ...DEFAULT_PRESENCE };
      return {
        ...DEFAULT_PRESENCE,
        ...raw,
        mode: normalizePresenceMode(raw.mode),
        allowActiveMonitor: raw.allowActiveMonitor === true,
      };
    } catch {
      return { ...DEFAULT_PRESENCE };
    }
  }

  async function save(partial) {
    const current = await load();
    const next = {
      ...current,
      ...partial,
      mode: normalizePresenceMode(partial?.mode ?? current.mode),
      updatedAt: new Date().toISOString(),
    };
    await mkdir(path.dirname(filePath), { recursive: true });
    const payload = `${JSON.stringify(next, null, 2)}\n`;
    if (typeof writeAtomic === "function") {
      await writeAtomic(filePath, payload);
    } else {
      await writeFile(filePath, payload, "utf8");
    }
    return next;
  }

  return { load, save, filePath };
}
