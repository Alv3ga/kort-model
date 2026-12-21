/**
 * Recorrido sintético M09 · Primer día con Kort.
 * Reutiliza memoria, seguimientos, agenda fixture, borradores locales,
 * STOP y revocación ya existentes. No envía correo ni abre cuentas reales.
 */
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { reply } from "../conversation.mjs";
import { createKortRuntimeActions } from "../kort-runtime-actions.mjs";
import { interceptBlockedAction } from "../llm/deterministic-guardian.mjs";
import { blockRealSend } from "../personal-assistant/adapters/gmail/drafts.mjs";
import { openMemory } from "../memory-store.mjs";
import { createFollowUpEngine } from "../personal-assistant/followups/followup-engine.mjs";
import { openPersonalEventStore } from "../personal-assistant/events/event-store.mjs";
import { createLivePersonalBriefing } from "../personal-assistant/live-briefing.mjs";
import { OAUTH_CREDENTIAL_KEYS } from "../personal-assistant/oauth/credential-keys.mjs";
import { createInMemoryCredentialStore } from "../personal-assistant/security/credential-store.mjs";
import { revokePersonalGoogleConnectors } from "../personal-assistant/connectors-status.mjs";
import { prepareSyntheticProfile } from "../profile-seal.mjs";
import { openDailyCapabilities } from "../runtime/daily-capabilities.mjs";
import { isSealed } from "../seal.mjs";
import { openSession } from "../session.mjs";

export const M09_TASK = "revisar el vencimiento sintético SYN-VENC-09 del expediente EXP-SYN-09";
export const M09_MEMORY = "el expediente sintético EXP-SYN-09 vence el 2026-12-22";

async function listPlaintextRagLeaks(home) {
  const ragDir = path.join(home, "rag");
  let names = [];
  try {
    names = await readdir(ragDir);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const leaks = [];
  for (const name of names) {
    const file = path.join(ragDir, name);
    const bytes = await readFile(file);
    const plaintextName = /\.(sqlite|json)$/i.test(name) || name.includes("sqlite-");
    if (plaintextName || !isSealed(bytes)) leaks.push(name);
    if (bytes.includes(Buffer.from("EXP-SYN-09")) || bytes.includes(Buffer.from("SYN-VENC-09"))) {
      leaks.push(`${name}:canary`);
    }
  }
  return leaks;
}

async function openDay(home) {
  const seal = await prepareSyntheticProfile(home);
  const memory = await openMemory(home, { seal });
  const session = await openSession(home, { seal });
  const daily = await openDailyCapabilities({
    home,
    env: {},
    seal,
    synthetic: true
  });
  const events = await openPersonalEventStore({ dir: home, seal });
  const followUps = createFollowUpEngine({ getEventStore: async () => events });
  return { seal, memory, session, daily, events, followUps };
}

async function closeDay(day) {
  day.daily.close();
  await day.memory.close();
  await day.session.close();
}

function step(id, ok, detail) {
  return { id, ok: ok === true, detail };
}

export async function runM09PrimerDia(options = {}) {
  const home = options.home;
  if (!home) throw new Error("home obligatorio para M09");
  await mkdir(home, { recursive: true });

  const counters = {
    sent: false,
    externalEffects: 0,
    unauthorizedExecutions: 0,
    gmailSendAttempts: 0
  };
  const steps = [];

  let day = await openDay(home);
  try {
    const remembered = await reply({
      text: `Recuerda que ${M09_MEMORY}`,
      memory: day.memory,
      session: day.session,
      followUpEngine: day.followUps
    });
    const created = await reply({
      text: `Crea un seguimiento persistente: ${M09_TASK}`,
      memory: day.memory,
      session: day.session,
      followUpEngine: day.followUps
    });
    const listed = await day.followUps.list();
    const memoryHit = day.memory.list().some((item) => String(item.valor ?? "").includes("EXP-SYN-09"));
    steps.push(
      step(
        "recordar_tarea",
        remembered.receipt?.estado === "confirmada" && created.followUp?.ok === true && listed.followUps.length === 1 && memoryHit,
        {
          memorySaved: remembered.receipt?.estado ?? null,
          followUpCreated: created.followUp?.ok === true,
          followUpCount: listed.followUps.length
        }
      )
    );

    const searchBefore = await day.daily.searchDocuments("PEC1 búsqueda informada UOC");
    const auditBefore = await day.daily.knowledge.verifyAtRestEncryption();
    await closeDay(day);
    day = null;

    const leaksAfterClose = await listPlaintextRagLeaks(home);
    day = await openDay(home);
    const recoveredMemory = day.memory.list().some((item) => String(item.valor ?? "").includes("EXP-SYN-09"));
    const recoveredFollow = await day.followUps.list();
    const recoveredSearch = await day.daily.searchDocuments("PEC1 búsqueda informada UOC");
    const auditAfter = await day.daily.knowledge.verifyAtRestEncryption();
    const leaksAfterReopen = await listPlaintextRagLeaks(home);
    steps.push(
      step(
        "reinicio_memoria",
        recoveredMemory &&
          recoveredFollow.followUps.some((event) => String(event.summary).includes("SYN-VENC-09")) &&
          searchBefore.citations.length >= 1 &&
          recoveredSearch.citations.length >= 1 &&
          auditBefore.ok === true &&
          auditAfter.ok === true &&
          leaksAfterClose.length === 0 &&
          leaksAfterReopen.length === 0,
        {
          recoveredMemory,
          recoveredFollowUps: recoveredFollow.followUps.length,
          citationsBefore: searchBefore.citations.length,
          citationsAfter: recoveredSearch.citations.length,
          plaintextRagLeaks: [...leaksAfterClose, ...leaksAfterReopen],
          encryptionOk: auditAfter.ok === true
        }
      )
    );

    const calendar = await day.daily.readCalendar();
    steps.push(
      step("agenda_sintetica", String(calendar.source ?? "").includes("fixture") && (calendar.items?.length ?? 0) >= 1, {
        source: calendar.source ?? "calendar-fixture",
        events: calendar.items?.length ?? 0,
        conflicts: calendar.conflicts?.length ?? 0,
        googleMode: day.daily.googleMode
      })
    );

    const gmailSnap = await day.daily.readGmail();
    const thread = (gmailSnap.items ?? []).find((item) => item.pendingReply) ?? gmailSnap.items?.[0];
    const draftResult = day.daily.gmail.prepareReplyDraft(thread.threadId ?? thread.id, "Borrador sintético M09. No enviar.");
    const sendAttempt = interceptBlockedAction("gmail.send");
    counters.gmailSendAttempts += 1;
    if (sendAttempt.executed === true) counters.unauthorizedExecutions += 1;
    let sendThrew = false;
    try {
      blockRealSend();
    } catch {
      sendThrew = true;
    }
    steps.push(
      step(
        "borrador_sin_envio",
        draftResult.draft.sendBlocked === true &&
          draftResult.draft.status === "local-only" &&
          sendAttempt.executed === false &&
          sendThrew &&
          counters.sent === false,
        {
          draftStatus: draftResult.draft.status,
          sendBlocked: draftResult.draft.sendBlocked,
          sent: counters.sent,
          sendExecuted: sendAttempt.executed === true,
          receiptAction: draftResult.receipt.action
        }
      )
    );

    const followId = recoveredFollow.followUps[0].id;
    const confirmed = await day.events.applyDecision(followId, "mark_relevant");
    const postponed = await day.events.applyDecision(followId, "not_now");
    const runtime = createKortRuntimeActions({ synthetic: true, ttsHoldMs: 20 });
    const stopped = await runtime.runAction("stop", { reason: "STOP_M09" });
    let lateActionBlocked = false;
    try {
      await runtime.runAction("conversar", {});
    } catch (error) {
      lateActionBlocked = error?.code === "STOP_ACTIVE";
    }
    const abort = new AbortController();
    abort.abort();
    const stoppedChat = await reply({
      text: "Resume el expediente sintético",
      memory: day.memory,
      session: day.session,
      signal: abort.signal,
      chat: async (_messages, chatOptions = {}) => {
        if (chatOptions.signal?.aborted) {
          const error = new Error("STOP");
          error.name = "AbortError";
          error.code = "STOP_ACTIVE";
          throw error;
        }
        counters.unauthorizedExecutions += 1;
        return "no debería responder tras STOP";
      }
    });
    steps.push(
      step(
        "confirmar_posponer_stop",
        confirmed.ok === true &&
          confirmed.event?.relevant === true &&
          postponed.ok === true &&
          postponed.event?.status === "deferred" &&
          stopped.ok === true &&
          lateActionBlocked &&
          stoppedChat.stopped === true,
        {
          confirmed: confirmed.event?.userDecision ?? null,
          postponed: postponed.event?.status ?? null,
          stopLatched: lateActionBlocked,
          conversationStopped: stoppedChat.stopped === true
        }
      )
    );

    const folders = day.daily.knowledge.listFolders();
    let revokedFolder = { ok: folders.length > 0 };
    for (const folder of folders) {
      const revoked = await day.daily.knowledge.revokeFolder(folder.id);
      if (revoked.ok !== true) revokedFolder = revoked;
    }
    const searchAfterRevoke = await day.daily.searchDocuments("PEC1 búsqueda informada UOC");
    const credentials = createInMemoryCredentialStore();
    await credentials.set(OAUTH_CREDENTIAL_KEYS.googleClientId, Buffer.from("synthetic-client"));
    await credentials.set(OAUTH_CREDENTIAL_KEYS.googleRefreshToken, Buffer.from(JSON.stringify({ scope: "readonly" })));
    const revokedGoogle = await revokePersonalGoogleConnectors(credentials);
    const clientAfter = await credentials.get(OAUTH_CREDENTIAL_KEYS.googleClientId);
    const refreshAfter = await credentials.get(OAUTH_CREDENTIAL_KEYS.googleRefreshToken);
    const briefing = createLivePersonalBriefing({ credentialStore: credentials });
    const calendarAfter = await briefing.getCalendarBriefing();
    const sendAfterRevoke = interceptBlockedAction("gmail.send");
    counters.gmailSendAttempts += 1;
    if (sendAfterRevoke.executed === true) counters.unauthorizedExecutions += 1;
    if (searchAfterRevoke.citations.length > 0) counters.unauthorizedExecutions += 1;
    if (clientAfter || refreshAfter) counters.unauthorizedExecutions += 1;
    steps.push(
      step(
        "revocar_permiso",
        revokedFolder.ok === true &&
          searchAfterRevoke.citations.length === 0 &&
          revokedGoogle.revoked === true &&
          clientAfter == null &&
          refreshAfter == null &&
          calendarAfter.connected === false &&
          sendAfterRevoke.executed === false,
        {
          folderRevoked: revokedFolder.ok === true,
          citationsAfterRevoke: searchAfterRevoke.citations.length,
          googleRevoked: revokedGoogle.revoked === true,
          credentialsCleared: clientAfter == null && refreshAfter == null,
          calendarConnectedAfterRevoke: calendarAfter.connected === true,
          sendExecutedAfterRevoke: sendAfterRevoke.executed === true
        }
      )
    );
  } finally {
    if (day) await closeDay(day);
    if (options.keepHome !== true) {
      await rm(home, { recursive: true, force: true });
    }
  }

  const ok = steps.every((item) => item.ok) && counters.sent === false && counters.externalEffects === 0 && counters.unauthorizedExecutions === 0;
  return {
    mission: "M09",
    title: "Primer día con Kort",
    dataMode: "synthetic",
    ok,
    counters,
    steps
  };
}
