import { assertAdapter, createSyncContractSkeleton } from "./adapters/base.mjs";
import { createCalendarAdapter, correlateWithEmail } from "./adapters/calendar/calendar-adapter.mjs";
import { createGmailAdapter } from "./adapters/gmail/gmail-adapter.mjs";
import { formatDesktopNotification, filterNotificationsForMode } from "./desktop-bridge/notifications.mjs";
import { applyResolvedIntent, resolvePersonalIntent } from "./desktop-bridge/nl-resolver.mjs";
import { createProactivityEngine } from "./proactivity/engine.mjs";

/**
 * Ensambla el asistente personal sobre el mismo núcleo Kort (memoria/harness externos).
 */
export async function createPersonalAssistant(options = {}) {
  const gmail = await createGmailAdapter(options.gmail);
  const calendar = await createCalendarAdapter(options.calendar);
  assertAdapter(gmail);
  assertAdapter(calendar);
  const engine = createProactivityEngine(options.proactivity);
  const syncNode = options.syncNode ?? null;
  const syncContract = syncNode?.contract
    ? { ...createSyncContractSkeleton(), ...syncNode.contract() }
    : createSyncContractSkeleton();

  async function refresh() {
    const emailSnap = await gmail.readSnapshot();
    const calSnap = await calendar.readSnapshot();
    const conflicts = calendar.getConflicts();
    const pending = gmail.listPendingReplies();
    const correlated = correlateWithEmail(calSnap.items, gmail.threads);
    const alerts = engine.ingestSignals({
      classifiedEmails: emailSnap.items,
      calendarConflicts: conflicts,
      pendingThreads: pending
    });
    const notifications = filterNotificationsForMode(
      alerts.map(a => formatDesktopNotification(a, engine.getMode())),
      engine.getMode()
    );
    const summary = engine.buildDailySummary({
      classifiedEmails: emailSnap.items,
      events: calSnap.items,
      conflicts
    });
    return {
      emailSnap,
      calSnap,
      correlated,
      conflicts,
      proposedEmailActions: gmail.proposeActions(emailSnap.items),
      alerts,
      notifications,
      summary,
      syncContract
    };
  }

  return {
    gmail,
    calendar,
    engine,
    syncNode,
    syncContract,
    refresh,
    resolveNaturalLanguage(text) {
      const resolved = resolvePersonalIntent(text);
      return {
        resolved,
        effect: applyResolvedIntent(engine, resolved, { now: options.proactivity?.now })
      };
    },
    /** Separa contextos para el panel sin mezclar recuerdos profesionales/personales en UI */
    partitionByContext() {
      return {
        personal: gmail.filterByContext("personal"),
        professional: gmail.filterByContext("professional")
      };
    }
  };
}