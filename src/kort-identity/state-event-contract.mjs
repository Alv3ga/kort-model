/**
 * Contrato tipado de eventos de estados de Kort.
 * Cada transición exige origen y procedencia explícitos.
 * `realSignal: true` solo cuando la procedencia es real.
 * Nunca se emiten estados por temporizador.
 */
import {
  assertProvenanceIronRule,
  resolveSignalProvenance
} from "./signal-provenance.mjs";

export const DESIGN_SYSTEM_STATES = Object.freeze([
  "reposo",
  "atencion",
  "salida_casa",
  "escucha",
  "pensamiento",
  "conversacion",
  "revelacion",
  "ejecucion",
  "regreso",
  "silencio"
]);

export const STATE_PRIORITY_ORDER = Object.freeze([
  "STOP",
  "permiso",
  "escucha",
  "ejecucion",
  "conversacion",
  "reposo"
]);

export const PRIORITY_RANK = Object.freeze({
  STOP: 100,
  permiso: 80,
  escucha: 70,
  ejecucion: 60,
  conversacion: 50,
  pensamiento: 45,
  revelacion: 40,
  atencion: 35,
  salida_casa: 30,
  regreso: 20,
  silencio: 100,
  reposo: 10
});

const PRIORITY_FOR_STATE = Object.freeze({
  silencio: "STOP",
  atencion: "permiso",
  escucha: "escucha",
  ejecucion: "ejecucion",
  pensamiento: "ejecucion",
  conversacion: "conversacion",
  revelacion: "conversacion",
  salida_casa: "reposo",
  regreso: "reposo",
  reposo: "reposo"
});

const REQUIRED_EVENT_FIELDS = Object.freeze([
  "sourceEvent",
  "timestamp",
  "realSignal",
  "priority",
  "reason",
  "canInterrupt",
  "origin",
  "signalProvenance"
]);

/**
 * Transiciones permitidas. STOP puede llevar a `silencio` desde cualquier estado.
 * `force: true` cubre recuperación explícita tras error o silencio.
 */
export const ALLOWED_TRANSITIONS = Object.freeze({
  reposo: Object.freeze([
    "reposo",
    "atencion",
    "salida_casa",
    "escucha",
    "pensamiento",
    "conversacion",
    "revelacion",
    "ejecucion",
    "regreso",
    "silencio"
  ]),
  atencion: Object.freeze(["atencion", "escucha", "pensamiento", "conversacion", "ejecucion", "revelacion", "reposo", "silencio"]),
  salida_casa: Object.freeze(["salida_casa", "atencion", "escucha", "pensamiento", "conversacion", "reposo", "silencio"]),
  escucha: Object.freeze(["escucha", "pensamiento", "conversacion", "ejecucion", "reposo", "silencio"]),
  pensamiento: Object.freeze(["pensamiento", "conversacion", "revelacion", "ejecucion", "escucha", "reposo", "silencio"]),
  conversacion: Object.freeze(["conversacion", "escucha", "pensamiento", "revelacion", "ejecucion", "regreso", "reposo", "silencio"]),
  revelacion: Object.freeze(["revelacion", "conversacion", "pensamiento", "escucha", "ejecucion", "reposo", "regreso", "silencio"]),
  ejecucion: Object.freeze(["ejecucion", "revelacion", "conversacion", "pensamiento", "reposo", "silencio"]),
  regreso: Object.freeze(["regreso", "reposo", "silencio"]),
  silencio: Object.freeze(["silencio", "reposo", "escucha"])
});

export const STATE_ASSET_CORRESPONDENCE = Object.freeze({
  reposo: Object.freeze({
    sprites: Object.freeze(["sprites/reposo.png"]),
    motion: Object.freeze(["motion/reposo.png"]),
    environment: Object.freeze(["environment/casita.png"])
  }),
  atencion: Object.freeze({
    sprites: Object.freeze(["sprites/curiosidad.png"]),
    motion: Object.freeze(["motion/curiosidad.png"]),
    environment: Object.freeze(["environment/casita.png"])
  }),
  salida_casa: Object.freeze({
    sprites: Object.freeze(["sprites/aparicion-sheet.png"]),
    motion: Object.freeze(["motion/aparicion.png"]),
    environment: Object.freeze(["environment/casita.png"])
  }),
  escucha: Object.freeze({
    sprites: Object.freeze(["sprites/escucha.png"]),
    motion: Object.freeze(["motion/escucha.png"]),
    environment: Object.freeze([])
  }),
  pensamiento: Object.freeze({
    sprites: Object.freeze(["sprites/pensamiento.png"]),
    motion: Object.freeze(["motion/pensamiento.png"]),
    environment: Object.freeze([])
  }),
  conversacion: Object.freeze({
    sprites: Object.freeze(["sprites/respuesta.png"]),
    motion: Object.freeze(["motion/respuesta.png"]),
    environment: Object.freeze([])
  }),
  revelacion: Object.freeze({
    sprites: Object.freeze(["sprites/recepcion_documento.png", "sprites/respuesta.png"]),
    motion: Object.freeze(["motion/recepcion_documento.png", "motion/respuesta.png"]),
    environment: Object.freeze([])
  }),
  ejecucion: Object.freeze({
    sprites: Object.freeze(["sprites/pensamiento.png"]),
    motion: Object.freeze(["motion/pensamiento.png"]),
    environment: Object.freeze([])
  }),
  regreso: Object.freeze({
    sprites: Object.freeze(["sprites/retirada-sheet.png"]),
    motion: Object.freeze(["motion/regreso.png"]),
    environment: Object.freeze(["environment/casita.png"])
  }),
  silencio: Object.freeze({
    sprites: Object.freeze(["sprites/reposo.png"]),
    motion: Object.freeze(["motion/reposo.png"]),
    environment: Object.freeze(["environment/casita.png"])
  })
});

export function isTransitionAllowed(from, to, { stop = false, force = false } = {}) {
  if (stop === true && to === "silencio") return true;
  if (force === true && isDesignSystemState(to)) return true;
  const allowed = ALLOWED_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function isDesignSystemState(state) {
  return DESIGN_SYSTEM_STATES.includes(state);
}

export function priorityForState(state) {
  return PRIORITY_FOR_STATE[state] ?? "reposo";
}

export function rankOf(priorityOrState) {
  if (PRIORITY_RANK[priorityOrState] != null) return PRIORITY_RANK[priorityOrState];
  return PRIORITY_RANK[priorityForState(priorityOrState)] ?? 0;
}

export function assertIronRule(event) {
  if (!event || typeof event !== "object") {
    throw new Error("Evento de estado ausente");
  }
  for (const field of REQUIRED_EVENT_FIELDS) {
    if (event[field] === undefined || event[field] === null || event[field] === "") {
      throw new Error(`Falta ${field} en la transición de estado`);
    }
  }
  assertProvenanceIronRule(event);
  if (event.timer === true || event.fictitiousTimer === true) {
    throw new Error("Prohibido emitir estados por temporizadores ficticios");
  }
  if (!isDesignSystemState(event.state)) {
    throw new Error("Estado no canónico: " + event.state);
  }
  return true;
}

function motionPolicy({ reducedMotion = false, noMolestar = false } = {}) {
  return {
    reducedMotion: reducedMotion === true,
    noMolestar: noMolestar === true,
    animate: reducedMotion !== true,
    interruptAllowed: noMolestar !== true
  };
}

export function createKortStateMachine(options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const bootProvenance = resolveSignalProvenance({
    origin: options.origin ?? "runtime_boot",
    signalProvenance: options.signalProvenance ?? "real",
    realSignal: (options.signalProvenance ?? "real") === "real"
  });
  let seq = 1;
  let current = {
    state: "reposo",
    sourceEvent: "boot",
    timestamp: now(),
    realSignal: bootProvenance.realSignal,
    origin: bootProvenance.origin,
    signalProvenance: bootProvenance.signalProvenance,
    priority: "reposo",
    reason: "arranque_local",
    canInterrupt: true,
    seq
  };
  assertIronRule(current);
  const listeners = new Set();
  const history = [current];
  let reducedMotion = options.reducedMotion === true;
  let noMolestar = options.noMolestar === true;

  function snapshot() {
    return {
      ...current,
      seq,
      reducedMotion,
      noMolestar,
      motion: motionPolicy({ reducedMotion, noMolestar }),
      canonicalStates: [...DESIGN_SYSTEM_STATES],
      priorityOrder: [...STATE_PRIORITY_ORDER]
    };
  }

  function emit(event) {
    for (const listener of listeners) listener(event);
  }

  function applySignal(signal = {}) {
    if (signal.timer === true || signal.fictitiousTimer === true || signal.sourceEvent === "timer") {
      throw new Error("Prohibido emitir estados por temporizadores ficticios");
    }
    if (!signal.sourceEvent) {
      throw new Error("Falta sourceEvent");
    }
    const provenance = resolveSignalProvenance(signal, {
      origin: signal.origin ?? options.origin,
      signalProvenance: signal.signalProvenance ?? options.signalProvenance
    });
    if (typeof signal.reducedMotion === "boolean") reducedMotion = signal.reducedMotion;
    if (typeof signal.noMolestar === "boolean") noMolestar = signal.noMolestar;

    let nextState = signal.state;
    if (signal.stop === true || signal.priority === "STOP") {
      nextState = "silencio";
    }
    if (!isDesignSystemState(nextState)) {
      throw new Error("Estado no canónico: " + nextState);
    }

    if (noMolestar && (nextState === "atencion" || nextState === "salida_casa" || nextState === "revelacion")) {
      nextState = current.state === "silencio" ? "silencio" : "reposo";
    }

    const stopRequested = signal.stop === true || signal.priority === "STOP";
    if (!isTransitionAllowed(current.state, nextState, { stop: stopRequested, force: signal.force === true })) {
      throw new Error(`Transición no permitida: ${current.state} → ${nextState}`);
    }

    const nextPriority = signal.priority ?? priorityForState(nextState);
    const currentRank = rankOf(current.priority);
    const nextRank = rankOf(nextPriority);
    const interrupting = nextRank > currentRank;
    if (current.state !== "reposo" && current.state !== "silencio" && nextRank < currentRank && signal.force !== true) {
      if (current.canInterrupt === false) {
        throw new Error("El estado actual no admite interrupción de menor prioridad");
      }
    }
    if (interrupting && current.canInterrupt === false && nextPriority !== "STOP") {
      throw new Error("El estado actual no admite interrupción");
    }

    seq += 1;
    const event = {
      state: nextState,
      previous: current.state,
      sourceEvent: String(signal.sourceEvent),
      timestamp: signal.timestamp ?? now(),
      realSignal: provenance.realSignal,
      origin: provenance.origin,
      signalProvenance: provenance.signalProvenance,
      priority: nextPriority,
      reason: String(signal.reason ?? signal.sourceEvent),
      canInterrupt: signal.canInterrupt ?? nextPriority !== "STOP",
      reducedMotion,
      noMolestar,
      motion: motionPolicy({ reducedMotion, noMolestar }),
      seq
    };
    assertIronRule(event);
    current = event;
    history.push(event);
    emit(event);
    return snapshot();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    snapshot,
    applySignal,
    subscribe,
    history() {
      return history.slice();
    },
    setPreferences(prefs = {}) {
      if (typeof prefs.reducedMotion === "boolean") reducedMotion = prefs.reducedMotion;
      if (typeof prefs.noMolestar === "boolean") noMolestar = prefs.noMolestar;
      return snapshot();
    }
  };
}

export function createDefaultKortStateMachine(options = {}) {
  return createKortStateMachine(options);
}
