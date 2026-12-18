/** @typedef {import('../types.mjs').OperatingMode} OperatingMode */

const MODE_TO_DESKTOP = {
  focus: { channel: "kort-desktop", urgency: "low", batch: true },
  rest: { channel: "kort-desktop", urgency: "silent", batch: true },
  available: { channel: "kort-desktop", urgency: "normal", batch: false }
};

/**
 * Contrato de emisión hacia bocadillos de Kort Desktop.
 */
export function formatDesktopNotification(alert, mode = "available") {
  const routing = MODE_TO_DESKTOP[mode] ?? MODE_TO_DESKTOP.available;
  return {
    type: "kort.personal.alert",
    version: 1,
    routing,
    mode,
    alert,
    display: {
      title: alert.kind === "calendar_conflict" ? "Conflicto de agenda" : "Asistente personal",
      body: alert.summary,
      progressive: Boolean(alert.progressive)
    },
    requiresAck: alert.priority === "urgent"
  };
}

export function filterNotificationsForMode(notifications, mode) {
  if (mode === "rest") {
    return notifications.filter(n => n.alert?.priority === "urgent");
  }
  if (mode === "focus") {
    return notifications.filter(n => ["high", "urgent"].includes(n.alert?.priority));
  }
  return notifications;
}