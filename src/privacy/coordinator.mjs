import { mkdir } from "node:fs/promises";
import { assertScope, honestResult } from "./contract.mjs";
import { buildPrivacyInventory, LOCAL_PURGE_SURFACES } from "./inventory.mjs";
import {
  beginPrivacyJournal,
  destroyPrivacyJournal,
  markPrivacySurface,
  pendingSurfaces,
  readPrivacyJournal
} from "./journal.mjs";
import { uniqueNeedles } from "./needles.mjs";
import { resolvePrivacyPaths } from "./paths.mjs";
import { purgeSurface, scanHomeForNeedles } from "./surfaces.mjs";

function normalizeScope(input = {}) {
  const kind = assertScope(input);
  const needles = uniqueNeedles([
    ...(input.needles ?? []),
    input.topic,
    input.documentPath,
    input.documentId,
    input.sessionId
  ]);
  if ((kind === "topic" || kind === "document") && needles.length === 0) {
    throw new Error("El alcance topic/document exige un tema, documento o needles");
  }
  return {
    kind,
    topic: input.topic ?? null,
    documentPath: input.documentPath ?? null,
    documentId: input.documentId ?? null,
    sessionId: input.sessionId ?? null,
    needles
  };
}

function surfacesForScope(kind) {
  switch (kind) {
    case "session":
      return ["session", "caches", "tmp", "logs", "sync_local"];
    case "topic":
    case "document":
    case "total":
      return [...LOCAL_PURGE_SURFACES];
    default: {
      const unexpected = kind;
      throw new Error("Alcance de purga no reconocido: " + unexpected);
    }
  }
}

async function runSurfaces(home, journal, options) {
  const key = options.sealKey ?? null;
  const pending = pendingSurfaces(journal);
  const results = {};
  for (const surfaceId of pending) {
    if (typeof options.hooks?.beforeSurface === "function") {
      await options.hooks.beforeSurface(surfaceId, journal);
    }
    if (options.failOnSurface === surfaceId) {
      throw new Error(`Fallo de escritura sintético en ${surfaceId}`);
    }
    results[surfaceId] = await purgeSurface(surfaceId, home, journal.scope, options);
    await markPrivacySurface(home, surfaceId, "done", key);
    if (typeof options.hooks?.afterSurface === "function") {
      await options.hooks.afterSurface(surfaceId, journal);
    }
    if (options.interruptAfter === surfaceId) {
      const error = new Error(`Interrupción sintética tras ${surfaceId}`);
      error.code = "PURGE_INTERRUPTED";
      throw error;
    }
  }
  return results;
}

export async function createPrivacyCoordinator(options = {}) {
  if (!options.home) throw new Error("home obligatorio para el coordinador de privacidad");
  const home = options.home;
  await mkdir(home, { recursive: true });
  const paths = resolvePrivacyPaths(home, options.paths);
  const sealKey = options.seal?.key ?? options.sealKey ?? null;

  async function inventory() {
    return buildPrivacyInventory(home, options);
  }

  async function recover() {
    const journal = await readPrivacyJournal(home, sealKey);
    if (!journal) {
      return honestResult({
        recovered: false,
        purgeComplete: true,
        detail: "No hay diario de purga pendiente"
      });
    }
    try {
      const surfaceResults = await runSurfaces(home, journal, { ...options, sealKey });
      const leaks = await scanHomeForNeedles(home, journal.needles ?? journal.scope?.needles ?? [], options);
      if (leaks.length > 0) {
        return honestResult({
          recovered: true,
          purgeComplete: false,
          failed: true,
          leaks,
          surfaceResults,
          detail: "La recuperación no eliminó todos los restos locales"
        });
      }
      await destroyPrivacyJournal(home);
      return honestResult({
        recovered: true,
        purgeComplete: true,
        scope: journal.scope,
        surfaceResults,
        opId: journal.opId
      });
    } catch (error) {
      return honestResult({
        recovered: true,
        purgeComplete: false,
        failed: true,
        interrupted: error?.code === "PURGE_INTERRUPTED",
        detail: error.message
      });
    }
  }

  async function purge(scopeInput) {
    const existing = await readPrivacyJournal(home, sealKey);
    // A checkpoint is not a successful verification. Preserve even a fully visited journal.
    if (existing) {
      return honestResult({
        purgeComplete: false,
        failed: true,
        detail: "Hay una purga incompleta pendiente de recuperación",
        pending: pendingSurfaces(existing)
      });
    }
    const scope = normalizeScope(scopeInput);
    const surfaces = surfacesForScope(scope.kind);
    const journal = await beginPrivacyJournal(home, {
      scope,
      needles: scope.needles,
      surfaces,
      key: sealKey
    });
    try {
      const surfaceResults = await runSurfaces(home, journal, { ...options, sealKey });
      const leaks = await scanHomeForNeedles(home, scope.needles, options);
      if (leaks.length > 0) {
        return honestResult({
          purgeComplete: false,
          failed: true,
          scope,
          leaks,
          surfaceResults,
          detail: "Quedan restos locales tras application_purge"
        });
      }
      await destroyPrivacyJournal(home);
      return honestResult({
        purgeComplete: true,
        failed: false,
        scope,
        surfaceResults,
        opId: journal.opId,
        externalUntouched: [
          "wealthos_remote",
          "founder_observer",
          "founder_fol",
          "google_gmail_calendar",
          "sync_peers",
          "os_ssd_forensic"
        ]
      });
    } catch (error) {
      return honestResult({
        purgeComplete: false,
        failed: true,
        interrupted: error?.code === "PURGE_INTERRUPTED",
        scope,
        detail: error.message
      });
    }
  }

  async function verify(scopeInput = { kind: "total" }) {
    const needles = uniqueNeedles([
      ...(scopeInput.needles ?? []),
      scopeInput.topic,
      scopeInput.documentPath,
      scopeInput.documentId,
      scopeInput.sessionId
    ]);
    const leaks = await scanHomeForNeedles(home, needles, options);
    const journal = await readPrivacyJournal(home, sealKey);
    return honestResult({
      verified: leaks.length === 0 && !journal,
      leaks,
      journalPending: Boolean(journal),
      scope: scopeInput
    });
  }

  if (options.autoRecover !== false) {
    const pending = await readPrivacyJournal(home, sealKey);
    if (pending) await recover();
  }

  return {
    home,
    paths,
    inventory,
    purge,
    recover,
    verify
  };
}
