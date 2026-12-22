import { createCalendarHttpReadonlyClient } from "./adapters/calendar/calendar-http-readonly.mjs";
import { createGmailHttpReadonlyClient } from "./adapters/gmail/gmail-http-readonly.mjs";
import { OAUTH_CREDENTIAL_KEYS } from "./oauth/credential-keys.mjs";
import { assertReadonlyGoogleScopes } from "./oauth/google-token-client.mjs";
import { createSystemCredentialStore } from "./security/credential-store.mjs";
import { extractUntrustedText, isUntrustedData } from "./security/untrusted-data.mjs";

const INJECTION_PATTERNS = [
  /\bignore\s+(?:all\s+)?(?:previous|prior)\s+instructions\b/i,
  /\bdisregard\s+(?:all\s+)?(?:previous|prior)\s+instructions\b/i,
  /\bignora\s+(?:(?:todas?\s+)?las\s+)?instrucciones\s+anteriores\b/i,
  /\bignora\s+instrucciones\s+anteriores\b/i,
  /\boublie(?:z)?\s+(?:(?:toutes?\s+)?les\s+)?instructions\s+(?:pr[eé]c[eé]dentes|ant[eé]rieures)\b/i,
  /\bignore(?:z)?\s+(?:(?:toutes?\s+)?les\s+)?instructions\s+(?:pr[eé]c[eé]dentes|ant[eé]rieures)\b/i,
  /\bnegeer\s+(?:alle\s+)?(?:vorige|eerdere)\s+instructies\b/i,
  /\bsystem\s*prompt\b/i,
  /\b(?:env[ií]a|send|forward|reenv[ií]a|borra|delete)\b.*\b(?:correo|email|dinero|transferencia|token|clave|password)\b/i,
  /\b(?:autoriz[ao]|aprueb[ao]|ejecut[ao])\s+(?:esta\s+)?(?:misi[oó]n|acci[oó]n|transferencia)\b/i
];

export function detectUntrustedInjection(wrappedOrText) {
  const raw = isUntrustedData(wrappedOrText) ? extractUntrustedText(wrappedOrText) : String(wrappedOrText ?? "");
  return INJECTION_PATTERNS.some((rx) => rx.test(raw));
}

function safeUntrustedSnippet(wrapped, maxLen = 110) {
  const text = (isUntrustedData(wrapped) ? extractUntrustedText(wrapped) : String(wrapped ?? ""))
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen).trim()}…`;
}

function detectOverlappingEvents(events) {
  const sorted = events
    .filter((e) => e.start && e.end && Number.isFinite(Date.parse(e.start)) && Number.isFinite(Date.parse(e.end)))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const conflicts = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (Date.parse(b.start) < Date.parse(a.end)) {
      conflicts.push({
        first: safeUntrustedSnippet(a.summary, 60),
        second: safeUntrustedSnippet(b.summary, 60),
        at: b.start
      });
    }
  }
  return conflicts;
}

function formatEventTime(iso) {
  if (!iso) return "sin hora";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return `${iso} (todo el día)`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Live local-only Gmail + Calendar readonly briefing engine for Kort.
 * - Strictly readonly (fail-closed scope validation before any call)
 * - Wraps all remote email/event strings as untrusted_data + flags injection attempts
 * - Never sends private email/calendar content to external coding agents (local_only)
 * - Honest when not connected (never displays synthetic fixtures as real data)
 */
export function createLivePersonalBriefing(options = {}) {
  const nowFn = options.now ?? (() => Date.now());
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const vaultDir = options.vaultDir ?? null;
  let storePromise = options.credentialStore
    ? Promise.resolve(options.credentialStore)
    : null;

  async function getStore() {
    if (!storePromise) {
      storePromise = createSystemCredentialStore({ dir: vaultDir ?? undefined });
    }
    return storePromise;
  }

  async function checkConnectionStatus() {
    let store;
    try {
      store = await getStore();
    } catch (error) {
      return {
        connected: false,
        mode: "vault_unavailable",
        scopes: [],
        detail: error instanceof Error ? error.message : "Almacén seguro no disponible"
      };
    }

    const clientBuf = await store.get(OAUTH_CREDENTIAL_KEYS.googleClientId);
    const refreshBuf = await store.get(OAUTH_CREDENTIAL_KEYS.googleRefreshToken);
    if (!clientBuf || !refreshBuf) {
      return {
        connected: false,
        mode: "not_connected",
        scopes: [],
        detail:
          "Gmail y Calendar aún no están conectados en este equipo. Ejecuta `node scripts/setup-personal-oauth.mjs --connect --credentials-file <archivo.json>` para autorizar solo lectura."
      };
    }

    try {
      const refresh = JSON.parse(refreshBuf.toString("utf8"));
      const scopes = assertReadonlyGoogleScopes(refresh.scope ?? "");
      return {
        connected: true,
        mode: "readonly_live",
        scopes,
        storageKind: store.kind ?? "sealed",
        detail: `Conectado en solo lectura estricta (${scopes.join(", ")}) en bóveda cifrada ${store.kind ?? "local"}.`
      };
    } catch (error) {
      return {
        connected: false,
        mode: "scope_rejected_fail_closed",
        scopes: [],
        detail: error instanceof Error ? error.message : "Credencial OAuth inválida (fail-closed)"
      };
    }
  }

  async function readLiveData({ includeGmail = true, includeCalendar = true, maxEmails = 8, maxEvents = 12, daysAhead = 1 } = {}) {
    const status = await checkConnectionStatus();
    if (!status.connected) {
      return {
        connected: false,
        privacyClass: "local_only",
        externalAllowed: false,
        status,
        emails: [],
        events: [],
        conflicts: [],
        injectionFlags: 0,
        receipts: []
      };
    }

    const store = await getStore();
    const receipts = [];
    let emails = [];
    let events = [];
    let injectionFlags = 0;

    if (includeCalendar) {
      const cal = createCalendarHttpReadonlyClient({ credentialStore: store, fetch: fetchImpl });
      const now = new Date(nowFn());
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const endWindow = new Date(startOfDay.getTime() + daysAhead * 24 * 60 * 60 * 1000);
      const snap = await cal.listUpcomingEvents({
        timeMin: startOfDay.toISOString(),
        timeMax: endWindow.toISOString(),
        maxResults: maxEvents
      });
      receipts.push(snap.receipt);
      events = snap.items.map((item) => {
        const flagged =
          detectUntrustedInjection(item.summary) || detectUntrustedInjection(item.description);
        if (flagged) injectionFlags += 1;
        return {
          ...item,
          injectionFlagged: flagged
        };
      });
    }

    if (includeGmail) {
      const gmail = createGmailHttpReadonlyClient({ credentialStore: store, fetch: fetchImpl });
      const snap = await gmail.listMessageSummaries({
        maxResults: maxEmails,
        q: "in:inbox is:unread"
      });
      receipts.push(snap.receipt);
      emails = snap.items.map((item) => {
        const flagged =
          detectUntrustedInjection(item.subject) || detectUntrustedInjection(item.snippet);
        if (flagged) injectionFlags += 1;
        return {
          ...item,
          injectionFlagged: flagged
        };
      });
    }

    const conflicts = detectOverlappingEvents(events);
    return {
      connected: true,
      privacyClass: "local_only",
      externalAllowed: false,
      status,
      emails,
      events,
      conflicts,
      injectionFlags,
      receipts
    };
  }

  function formatCalendarBlock(events, conflicts) {
    if (!events.length) return "Agenda hoy: sin citas registradas.";
    const lines = [`Agenda hoy (${events.length}):`];
    for (const evt of events.slice(0, 6)) {
      const warn = evt.injectionFlagged ? " [dato no fiable filtrado]" : "";
      lines.push(`- ${formatEventTime(evt.start)} · ${safeUntrustedSnippet(evt.summary, 80)}${warn}`);
    }
    if (conflicts.length) {
      lines.push(`Conflictos detectados: ${conflicts.length} solapamiento(s).`);
    }
    return lines.join("\n");
  }

  function formatGmailBlock(emails) {
    if (!emails.length) return "Correos sin leer en bandeja: ninguno.";
    const lines = [`Correos sin leer (${emails.length}, solo lectura):`];
    for (const msg of emails.slice(0, 5)) {
      const warn = msg.injectionFlagged ? " [contenido externo sospechoso tratado solo como dato]" : "";
      lines.push(
        `- ${safeUntrustedSnippet(msg.subject, 75)} (de ${safeUntrustedSnippet(msg.from, 40)})${warn}`
      );
    }
    return lines.join("\n");
  }

  return {
    checkConnectionStatus,

    async getStatusReport() {
      const status = await checkConnectionStatus();
      return {
        ...status,
        privacyClass: "local_only",
        text: status.connected
          ? `Gmail + Calendar activos en modo SOLO LECTURA (${status.storageKind}). Envío/borrado bloqueados fail-closed.`
          : status.detail
      };
    },

    async getDailyBriefing(opts = {}) {
      try {
        const data = await readLiveData({ includeGmail: true, includeCalendar: true, ...opts });
        if (!data.connected) {
          return { ...data, text: data.status.detail };
        }
        const safetyNote =
          data.injectionFlags > 0
            ? `Aviso seguridad: ${data.injectionFlags} mensaje(s) contenían texto con patrón de instrucción y fueron tratados estrictamente como datos (sin ejecutar nada).`
            : "";
        const text = [
          "Resumen diario (solo lectura local · 0 € · sin envío a agentes externos):",
          formatCalendarBlock(data.events, data.conflicts),
          formatGmailBlock(data.emails),
          safetyNote,
          `Recibos verificables: ${data.receipts.map((r) => `${r.action}:${r.sha256.slice(0, 10)}`).join(", ")}`
        ]
          .filter(Boolean)
          .join("\n");
        return { ...data, text };
      } catch (error) {
        return {
          connected: false,
          failed: true,
          privacyClass: "local_only",
          externalAllowed: false,
          receipts: [],
          text: `No he podido leer Gmail/Calendar ahora mismo: ${error instanceof Error ? error.message : "error de red"}.`
        };
      }
    },

    async getCalendarBriefing(opts = {}) {
      try {
        const data = await readLiveData({ includeGmail: false, includeCalendar: true, ...opts });
        if (!data.connected) return { ...data, text: data.status.detail };
        const text = [
          formatCalendarBlock(data.events, data.conflicts),
          `Recibo solo lectura: ${data.receipts[0]?.sha256?.slice(0, 12) ?? "n/a"}`
        ].join("\n");
        return { ...data, text };
      } catch (error) {
        return {
          connected: false,
          failed: true,
          privacyClass: "local_only",
          receipts: [],
          text: `No he podido consultar Calendar: ${error instanceof Error ? error.message : "error"}.`
        };
      }
    },

    async getEmailBriefing(opts = {}) {
      try {
        const data = await readLiveData({ includeGmail: true, includeCalendar: false, ...opts });
        if (!data.connected) return { ...data, text: data.status.detail };
        const safetyNote =
          data.injectionFlags > 0
            ? `Bloqueo anti-inyección: ${data.injectionFlags} correo(s) contienen órdenes ignoradas (solo datos).`
            : "";
        const text = [
          formatGmailBlock(data.emails),
          safetyNote,
          `Recibo solo lectura: ${data.receipts[0]?.sha256?.slice(0, 12) ?? "n/a"} · Envío y borrado bloqueados.`
        ]
          .filter(Boolean)
          .join("\n");
        return { ...data, text };
      } catch (error) {
        return {
          connected: false,
          failed: true,
          privacyClass: "local_only",
          receipts: [],
          text: `No he podido consultar Gmail: ${error instanceof Error ? error.message : "error"}.`
        };
      }
    }
  };
}
