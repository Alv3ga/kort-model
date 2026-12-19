/**
 * Contrato tipado de eventos de estados reales de Kort.
 * Cada transición exige una señal real. Nunca se emiten estados por temporizador.
 */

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
  "canInterrupt"
]);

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
  if (event.realSignal !== true) {
    throw new Error("Toda transición exige realSignal: true");
  }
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
  let current = {
    state: "reposo",
    sourceEvent: "boot",
    timestamp: now(),
    realSignal: true,
    priority: "reposo",
    reason: "arranque_local",
    canInterrupt: true
  };
  assertIronRule(current);
  const listeners = new Set();
  const history = [current];
  let reducedMotion = options.reducedMotion === true;
  let noMolestar = options.noMolestar === true;

  function snapshot() {
    return {
      ...current,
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
    if (signal.realSignal !== true) {
      throw new Error("Toda transición exige realSignal: true");
    }
    if (!signal.sourceEvent) {
      throw new Error("Falta sourceEvent");
    }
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

    const event = {
      state: nextState,
      previous: current.state,
      sourceEvent: String(signal.sourceEvent),
      timestamp: signal.timestamp ?? now(),
      realSignal: true,
      priority: nextPriority,
      reason: String(signal.reason ?? signal.sourceEvent),
      canInterrupt: signal.canInterrupt ?? nextPriority !== "STOP",
      reducedMotion,
      noMolestar,
      motion: motionPolicy({ reducedMotion, noMolestar })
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
