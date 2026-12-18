import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createActionReceipt } from "../../security/action-receipt.mjs";

const DEFAULT_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../data/personal-assistant/calendar-fixtures.json"
);

function parseInstant(iso) {
  return new Date(iso).getTime();
}

export function detectConflicts(events) {
  const sorted = [...events].sort((a, b) => parseInstant(a.start) - parseInstant(b.start));
  const conflicts = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      const aStart = parseInstant(a.start);
      const aEnd = parseInstant(a.end);
      const bStart = parseInstant(b.start);
      const bEnd = parseInstant(b.end);
      if (bStart >= aEnd) break;
      if (aStart < bEnd && bStart < aEnd) {
        conflicts.push({ eventA: a.id, eventB: b.id, overlapMinutes: Math.round((Math.min(aEnd, bEnd) - Math.max(aStart, bStart)) / 60000) });
      }
    }
  }
  return conflicts;
}

export function findAvailability(events, windowStart, windowEnd, minMinutes = 30) {
  const start = parseInstant(windowStart);
  const end = parseInstant(windowEnd);
  const busy = events
    .map(e => ({ start: parseInstant(e.start), end: parseInstant(e.end) }))
  .sort((a, b) => a.start - b.start);
  const slots = [];
  let cursor = start;
  for (const block of busy) {
    if (block.start > cursor && block.start - cursor >= minMinutes * 60000) {
      slots.push({ start: new Date(cursor).toISOString(), end: new Date(block.start).toISOString() });
    }
    cursor = Math.max(cursor, block.end);
  }
  if (end > cursor && end - cursor >= minMinutes * 60000) {
    slots.push({ start: new Date(cursor).toISOString(), end: new Date(end).toISOString() });
  }
  return slots;
}

export function correlateWithEmail(events, emailThreads) {
  const byThread = new Map(emailThreads.map(t => [t.id, t]));
  return events.map(evt => ({
    ...evt,
    linkedThread: evt.emailThreadId ? byThread.get(evt.emailThreadId) ?? null : null,
    projectTag: evt.projectTag ?? null
  }));
}

export async function createCalendarAdapter(options = {}) {
  const fixturePath = options.fixturePath ?? DEFAULT_FIXTURE;
  const raw = JSON.parse(await readFile(fixturePath, "utf8"));

  const adapter = {
    kind: "calendar",
    events: raw.events,
    timezone: raw.timezone,

    async readSnapshot() {
      return {
        source: "calendar-fixture",
        fetchedAt: new Date().toISOString(),
        items: raw.events
      };
    },

    filterByContext(context = "all") {
      if (context === "all") return raw.events;
      return raw.events.filter(e => e.context === context);
    },

    getConflicts() {
      return detectConflicts(raw.events);
    },

    getAvailability(windowStart, windowEnd, minMinutes) {
      return findAvailability(raw.events, windowStart, windowEnd, minMinutes);
    },

    proposeEvent(proposal) {
      const receipt = createActionReceipt({
        action: "calendar.insert",
        payload: { proposal },
        status: "proposed"
      });
      return { proposal: { ...proposal, id: randomUUID(), status: "local-proposal-only" }, receipt };
    },

    proposeWorkBlock({ summary, start, end, emailThreadId = null }) {
      return adapter.proposeEvent({
        summary,
        start,
        end,
        context: "professional",
        emailThreadId,
        kind: "work_block"
      });
    }
  };

  return adapter;
}

/**
 * @param {object} options
 * @param {'fixture'|'live'} [options.mode]
 */
export async function createCalendarAdapterFromConfig(options = {}) {
  if (options.mode === "live") {
    const { createCalendarHttpReadonlyClient } = await import("./calendar-http-readonly.mjs");
    const http = createCalendarHttpReadonlyClient(options);
    return {
      kind: "calendar",
      mode: "live",
      events: [],
      timezone: "UTC",
      async readSnapshot() {
        return http.listUpcomingEvents(options.list ?? {});
      },
      filterByContext() {
        return [];
      },
      getConflicts() {
        return [];
      },
      getAvailability() {
        return [];
      },
      proposeEvent(proposal) {
        return adapterProposeLocalOnly(proposal);
      },
      proposeWorkBlock(block) {
        return adapterProposeLocalOnly({ ...block, kind: "work_block", context: "professional" });
      }
    };
  }
  return createCalendarAdapter(options);
}

function adapterProposeLocalOnly(proposal) {
  const receipt = createActionReceipt({
    action: "calendar.insert",
    payload: { proposal },
    status: "proposed"
  });
  return { proposal: { ...proposal, id: randomUUID(), status: "local-proposal-only" }, receipt };
}