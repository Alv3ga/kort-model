import { createHash } from "node:crypto";
import { resolveSignalProvenance } from "../../../kort-identity/signal-provenance.mjs";
import { evaluateProactivityDecision } from "../../../intelligence/proactivity-gate.mjs";

export const SME_FUND_2027_URL = "https://www.euipo.europa.eu/en/sme-corner/sme-fund";

export const SME_FUND_SYNTHETIC_FIXTURE = Object.freeze({
  sourceUrl: SME_FUND_2027_URL,
  title: "SME Fund",
  yearMentioned: "2027",
  pageText:
    "SME Fund. Public information page of the European Union Intellectual Property Office. " +
    "The page describes the SME Fund programme. Application windows and eligibility depend on the official call. " +
    "This fixture is a synthetic snapshot for CI and does not represent a live check."
});

function stripTags(html) {
  return String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractConfirmed(pageText, sourceUrl) {
  const text = String(pageText ?? "");
  const confirmed = [];
  if (/sme fund/i.test(text)) {
    confirmed.push("La página pública menciona el programa SME Fund.");
  }
  if (/\b2027\b/.test(text)) {
    confirmed.push("El texto público menciona el año 2027.");
  } else if (/\b2026\b/.test(text)) {
    confirmed.push("El texto público menciona el año 2026.");
  }
  if (/euipo|european union intellectual property office/i.test(text)) {
    confirmed.push("La fuente pública es la EUIPO.");
  }
  confirmed.push(`URL consultada: ${sourceUrl}`);
  return confirmed;
}

function fingerprint(snapshot) {
  return createHash("sha256")
    .update(JSON.stringify({ confirmed: snapshot.confirmado, sourceUrl: snapshot.sourceUrl }))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Observador público de solo lectura del SME Fund.
 * Nunca envía formularios, datos personales ni pagos.
 * Nunca asume elegibilidad ni disponibilidad de marca.
 */
export function createSmeFundObserver(options = {}) {
  const mode = options.mode === "live" ? "live" : "synthetic";
  const nowFn = options.now ?? (() => Date.now());
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const fixture = options.fixture ?? SME_FUND_SYNTHETIC_FIXTURE;
  const getStore = options.getEventStore ?? null;
  let lastFingerprint = options.lastFingerprint ?? null;

  async function readPublicSnapshot() {
    const checkedAt = new Date(nowFn()).toISOString();
    if (mode !== "live") {
      const provenance = resolveSignalProvenance({
        origin: "sme_fund_synthetic_fixture",
        signalProvenance: "simulado",
        synthetic: true,
        realSignal: false
      });
      return {
        sourceUrl: fixture.sourceUrl ?? SME_FUND_2027_URL,
        checkedAt,
        pageText: fixture.pageText,
        title: fixture.title,
        ...provenance,
        dataMode: "synthetic_fixture"
      };
    }
    if (typeof fetchImpl !== "function") {
      const provenance = resolveSignalProvenance({
        origin: "sme_fund_live_readonly",
        signalProvenance: "no_disponible",
        realSignal: false
      });
      return {
        sourceUrl: SME_FUND_2027_URL,
        checkedAt,
        pageText: "",
        title: "SME Fund",
        ...provenance,
        dataMode: "unavailable",
        reason: "fetch no disponible"
      };
    }
    const response = await fetchImpl(SME_FUND_2027_URL, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "text/html,application/xhtml+xml" }
    });
    if (!response?.ok) {
      const provenance = resolveSignalProvenance({
        origin: "sme_fund_live_readonly",
        signalProvenance: "no_disponible",
        realSignal: false
      });
      return {
        sourceUrl: SME_FUND_2027_URL,
        checkedAt,
        pageText: "",
        title: "SME Fund",
        ...provenance,
        dataMode: "unavailable",
        reason: `HTTP ${response?.status ?? "sin respuesta"}`
      };
    }
    const html = await response.text();
    const provenance = resolveSignalProvenance({
      origin: "sme_fund_live_readonly",
      signalProvenance: "real",
      realSignal: true
    });
    return {
      sourceUrl: SME_FUND_2027_URL,
      checkedAt,
      pageText: stripTags(html),
      title: "SME Fund",
      ...provenance,
      dataMode: "live_readonly"
    };
  }

  function buildReport(raw, audience = "kort") {
    const confirmado = extractConfirmed(raw.pageText, raw.sourceUrl);
    const interpretacion = [
      "Kort puede seguir la página pública y avisarte solo si el texto confirmado cambia.",
      "Cualquier lectura de plazos o requisitos es una interpretación y debe contrastarse en la fuente oficial."
    ];
    const incertidumbre = [
      "No se puede afirmar elegibilidad de una pyme concreta.",
      "No se puede afirmar disponibilidad de una marca.",
      "No se ha enviado ningún formulario, dato personal ni pago."
    ];
    const snapshot = {
      sourceUrl: raw.sourceUrl,
      checkedAt: raw.checkedAt,
      realSignal: raw.realSignal === true,
      signalProvenance: raw.signalProvenance,
      dataMode: raw.dataMode,
      confirmado,
      interpretacion,
      incertidumbre,
      audience
    };
    snapshot.fingerprint = fingerprint(snapshot);
    return snapshot;
  }

  function formatText(report, extra = {}) {
    const audienceLine =
      report.audience === "kortia"
        ? "Lectura para Kortia: solo hechos públicos; ningún cálculo financiero."
        : report.audience === "founder"
          ? "Lectura para Founder: solo observación; ninguna ejecución."
          : "Lectura para Kort: observación pública de solo lectura.";
    return [
      audienceLine,
      `Fuente: ${report.sourceUrl}`,
      `Comprobado: ${report.checkedAt}`,
      `Señal real: ${report.realSignal ? "sí" : "no"} (${report.signalProvenance}).`,
      "Confirmado:",
      ...report.confirmado.map((line) => `- ${line}`),
      "Interpretación:",
      ...report.interpretacion.map((line) => `- ${line}`),
      "Incertidumbre:",
      ...report.incertidumbre.map((line) => `- ${line}`),
      extra.changed
        ? "Hay un cambio respecto a la última comprobación."
        : "No hay cambios materiales respecto a la última comprobación; no duplico el aviso.",
      "Próximo paso: si quieres, creo un seguimiento persistente para volver a mirar la página oficial. No presentaré ninguna solicitud."
    ].join("\n");
  }

  return {
    kind: "sme_fund",
    mode,
    sourceUrl: SME_FUND_2027_URL,
    async observe({ audience = "kort", silentMode = false } = {}) {
      const raw = await readPublicSnapshot();
      const report = buildReport(raw, audience);
      const changed = lastFingerprint !== null && lastFingerprint !== report.fingerprint;
      const firstSeen = lastFingerprint === null;
      lastFingerprint = report.fingerprint;

      let eventRecord = null;
      if (typeof getStore === "function") {
        const store = await getStore();
        eventRecord = await store.recordOrDedup({
          origin: "sme_fund",
          type: "public_observer",
          date: "sme-fund-2027",
          context: "sme-fund-2027",
          summary: "Observación pública SME Fund",
          proposal: report.confirmado.join(" "),
          dedupKey: "sme-fund-2027:public",
          provenance: [
            {
              sourceUrl: report.sourceUrl,
              checkedAt: report.checkedAt,
              realSignal: report.realSignal,
              signalProvenance: report.signalProvenance
            }
          ],
          dataMode: report.dataMode
        });
      }

      const decision = evaluateProactivityDecision({
        urgency: "low",
        relevance: changed || firstSeen ? 0.8 : 0.4,
        confidence: report.confirmado.length ? 0.85 : 0.4,
        userFocusMode: silentMode ? "dnd" : "available",
        alreadyNotified: Boolean(eventRecord?.repeatedAlertSuppressed),
        materialChange: changed,
        actionable: true
      });

      return {
        ok: true,
        ...report,
        changed,
        firstSeen,
        eventRecord,
        proactivity: decision,
        submittedForm: false,
        sentPersonalData: false,
        paymentAttempted: false,
        eligibilityAssumed: false,
        trademarkAvailabilityAssumed: false,
        text: formatText(report, { changed: changed || firstSeen })
      };
    }
  };
}
