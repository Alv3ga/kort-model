/**
 * Procedencia de señales de estado. `realSignal: true` solo es válido
 * cuando la procedencia es `real` y el origen no es mock, fixture,
 * simulación ni modo sintético.
 */

export const SIGNAL_PROVENANCE = Object.freeze([
  "real",
  "simulado",
  "reproducido",
  "no_disponible",
  "bloqueado",
  "pendiente_autorizacion"
]);

const NON_REAL_ORIGIN =
  /\b(?:mock|fixture|simulad[oa]|synthetic|sintetico|sintético|timer|reproducid[oa])\b/i;

export function isSignalProvenance(value) {
  return SIGNAL_PROVENANCE.includes(value);
}

export function originLooksNonReal(origin) {
  return NON_REAL_ORIGIN.test(String(origin ?? ""));
}

export function resolveSignalProvenance(signal = {}, defaults = {}) {
  const origin = String(signal.origin ?? defaults.origin ?? signal.sourceEvent ?? "").trim();
  let provenance = signal.signalProvenance ?? defaults.signalProvenance ?? null;

  if (signal.mock === true || signal.fixture === true || signal.simulation === true || signal.synthetic === true) {
    provenance = provenance && provenance !== "real" ? provenance : "simulado";
  }
  if (originLooksNonReal(origin) && provenance === "real") {
    provenance = "simulado";
  }
  if (!isSignalProvenance(provenance)) {
    if (signal.realSignal === true && !originLooksNonReal(origin)) provenance = "real";
    else if (signal.realSignal === false) provenance = defaults.signalProvenance ?? "simulado";
  }
  if (!isSignalProvenance(provenance)) {
    throw new Error("Falta signalProvenance u origin explícito de la señal");
  }
  if (!origin) {
    throw new Error("Falta origin explícito de la señal");
  }

  const realSignal = provenance === "real" && !originLooksNonReal(origin);
  if (signal.realSignal === true && realSignal !== true) {
    throw new Error("Ningún mock, fixture o simulación puede emitir realSignal: true");
  }
  return {
    origin,
    signalProvenance: provenance,
    realSignal
  };
}

export function assertProvenanceIronRule(event) {
  if (!event || typeof event !== "object") {
    throw new Error("Evento de estado ausente");
  }
  if (!isSignalProvenance(event.signalProvenance)) {
    throw new Error("Falta signalProvenance en la transición de estado");
  }
  if (!event.origin) {
    throw new Error("Falta origin en la transición de estado");
  }
  const expectedReal = event.signalProvenance === "real" && !originLooksNonReal(event.origin);
  if (event.realSignal !== expectedReal) {
    throw new Error("realSignal no coincide con la procedencia de la señal");
  }
  if (event.realSignal === true && originLooksNonReal(event.origin)) {
    throw new Error("Ningún mock, fixture o simulación puede emitir realSignal: true");
  }
  return true;
}
