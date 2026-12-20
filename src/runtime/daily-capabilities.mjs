import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_DOMAIN } from "../domains/skill-packs.mjs";
import { createKortJobsEngine } from "../jobs/kort-jobs.mjs";
import { createCalendarAdapterFromConfig } from "../personal-assistant/adapters/calendar/calendar-adapter.mjs";
import { createGmailAdapterFromConfig } from "../personal-assistant/adapters/gmail/gmail-adapter.mjs";
import { isUntrustedData, sanitizeForDisplay } from "../personal-assistant/security/untrusted-data.mjs";
import { createLocalHybridRag } from "../rag/local-rag.mjs";
import { openKnowledgeLibrary } from "../rag/knowledge-library.mjs";

/**
 * Cablea RAG, Gmail/Calendar readonly, jobs persistentes y el núcleo existente.
 * No crea un segundo motor: solo abre los módulos ya presentes en src/.
 * Por defecto Gmail/Calendar usan fixtures sintéticos. El modo live exige
 * KORT_GOOGLE_MODE=live y un credentialStore; nunca lee secretos del repositorio.
 */

function displayField(value, fallback) {
  if (isUntrustedData(value)) return sanitizeForDisplay(value);
  if (typeof value === "string" && value.trim()) return value;
  return fallback;
}

export function resolveRagRoots(home, env = process.env) {
  const extra = String(env.KORT_RAG_ROOTS ?? "")
    .split(path.delimiter)
    .map((item) => item.trim())
    .filter(Boolean);
  const localDocs = path.join(home, "rag-docs");
  return [...new Set([localDocs, ...extra.map((item) => path.resolve(item))])];
}

export function resolveGoogleMode(env = process.env) {
  return String(env.KORT_GOOGLE_MODE ?? "fixture").toLowerCase() === "live" ? "live" : "fixture";
}

export async function openDailyCapabilities({
  home,
  env = process.env,
  namespace = DEFAULT_DOMAIN,
  credentialStore = null,
  fetchImpl = fetch,
  seal = null,
  synthetic = false
} = {}) {
  if (!home) throw new Error("home obligatorio para capacidades diarias");
  const ragRoots = resolveRagRoots(home, env);
  await mkdir(ragRoots[0], { recursive: true });
  await mkdir(path.join(home, "rag"), { recursive: true });
  await mkdir(path.join(home, "jobs"), { recursive: true });
  const rag = await createLocalHybridRag({
    authorizedRoots: ragRoots,
    dbPath: seal?.key ? ":memory:" : path.join(home, "rag", "rag.sqlite"),
    vectorsJsonPath: seal?.key ? null : path.join(home, "rag", "rag-vectors.json"),
    ollama: { enabled: false }
  });
  const knowledge = await openKnowledgeLibrary({
    home,
    seal,
    rag,
    synthetic,
    namespace
  });
  if (!synthetic) {
    await knowledge.authorizeFolder({
      folderPath: ragRoots[0],
      kind: "windows_local",
      label: "Documentos locales"
    });
  }
  const jobs = await createKortJobsEngine({
    dataDir: path.join(home, "jobs"),
    preferSqlite: true
  });

  const requestedMode = resolveGoogleMode(env);
  const liveReady = requestedMode === "live" && credentialStore?.get;
  const googleMode = liveReady ? "live" : "fixture";
  const gmail = await createGmailAdapterFromConfig({
    mode: googleMode,
    credentialStore: liveReady ? credentialStore : undefined,
    fetch: fetchImpl
  });
  const calendar = await createCalendarAdapterFromConfig({
    mode: googleMode,
    credentialStore: liveReady ? credentialStore : undefined,
    fetch: fetchImpl
  });
  return {
    namespace,
    rag,
    knowledge,
    ragRoots,
    jobs,
    gmail,
    calendar,
    googleMode,
    googleModeRequested: requestedMode,
    liveBlockedReason:
      requestedMode === "live" && !liveReady
        ? "Modo live pedido sin almacén de credenciales; se usan fixtures sintéticos."
        : null,
    async ingestAuthorizedDocuments() {
      const scan = await knowledge.scanAll();
      return { filesIngested: scan.added + scan.modified, scan };
    },
    async searchDocuments(query, searchOpts = {}) {
      return knowledge.search(query, searchOpts);
    },
    async readGmail() {
      const snap = await gmail.readSnapshot();
      return snap;
    },
    async readCalendar() {
      const snap = await calendar.readSnapshot();
      const conflicts = typeof calendar.getConflicts === "function" ? calendar.getConflicts() : [];
      return { ...snap, conflicts };
    },
    async listJobs() {
      return jobs.listJobs();
    },
    formatGmailSnapshot(snap) {
      const items = snap.items ?? [];
      if (!items.length) return "No hay hilos de correo en la lectura actual.";
      return items
        .slice(0, 12)
        .map((item) => {
          const subject = displayField(item.subject, "(sin asunto)");
          const body = item.untrustedBody
            ? sanitizeForDisplay(item.untrustedBody)
            : item.snippet
              ? displayField(item.snippet, "")
              : "";
          return `- ${subject}${body ? `\n  ${body}` : ""}`;
        })
        .join("\n");
    },
    formatCalendarSnapshot(snap) {
      const items = snap.items ?? [];
      if (!items.length) return "No hay eventos de agenda en la lectura actual.";
      const lines = items.slice(0, 16).map((evt) => {
        const summary = displayField(evt.summary, "(sin título)");
        return `- ${evt.start ?? "?"} → ${evt.end ?? "?"} · ${summary}`;
      });
      if (snap.conflicts?.length) {
        lines.push(`Conflictos detectados: ${snap.conflicts.length} (solo lectura).`);
      }
      return lines.join("\n");
    },
    close() {
      knowledge.close();
      jobs.close();
    }
  };
}
