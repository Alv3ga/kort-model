import { readFile } from "node:fs/promises";
import { writeAtomic } from "../durable-file.mjs";

export const PROACTIVE_STORE_VERSION = 1;

export function emptyProactiveState() {
  return {
    version: PROACTIVE_STORE_VERSION,
    interventionMode: "suggest",
    operatingMode: "available",
    quietHours: null,
    preferences: null,
    attention: null,
    dedup: null,
    reminders: [],
    commitments: [],
    tasks: [],
    projects: [],
    news: [],
    agendaEvents: [],
    observations: [],
    suggestions: [],
    executed: [],
    deferred: [],
    emittedKeys: [],
    lastTickAt: null,
    lastDailyAgendaDay: null,
    lastPeriodicReviewAt: null,
    lastProjectFollowUpAt: null,
    lastNewsDigestDay: null
  };
}

export async function createProactiveStore(options = {}) {
  const filePath = options.filePath ?? null;
  let memory = options.initial ? structuredClone(options.initial) : emptyProactiveState();

  if (filePath) {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        memory = { ...emptyProactiveState(), ...parsed };
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  return {
    filePath,
    read() {
      return structuredClone(memory);
    },
    async write(next) {
      memory = { ...emptyProactiveState(), ...structuredClone(next), version: PROACTIVE_STORE_VERSION };
      if (filePath) {
        await writeAtomic(filePath, `${JSON.stringify(memory, null, 2)}\n`);
      }
      return this.read();
    }
  };
}
