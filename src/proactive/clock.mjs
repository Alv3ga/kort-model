/**
 * Reloj inyectable para el motor de proactividad.
 * Los tests usan un reloj sintético controlado; el runtime usa Date.now.
 */

export function createInjectableClock(initialMs = Date.now()) {
  let current = Number(initialMs);
  if (!Number.isFinite(current)) {
    throw new Error("Reloj inicial inválido (fail-closed)");
  }

  return {
    now() {
      return current;
    },
    set(ms) {
      const next = Number(ms);
      if (!Number.isFinite(next)) throw new Error("Instante de reloj inválido (fail-closed)");
      current = next;
      return current;
    },
    advance(deltaMs) {
      const delta = Number(deltaMs);
      if (!Number.isFinite(delta)) throw new Error("Avance de reloj inválido (fail-closed)");
      current += delta;
      return current;
    },
    iso() {
      return new Date(current).toISOString();
    }
  };
}

export function resolveNowFn(now) {
  if (typeof now === "function") return now;
  if (now && typeof now.now === "function") return () => now.now();
  return () => Date.now();
}
