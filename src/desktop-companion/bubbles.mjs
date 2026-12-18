/** Política de bocadillos no intrusivos (sin assets visuales finales). */

export const BUBBLE_KINDS = Object.freeze(["dialogo", "pensamiento", "aviso", "curiosidad", "documento"]);

export function createBubblePolicy(options = {}) {
  const maxVisible = options.maxVisible ?? 1;
  const defaultDurationMs = options.defaultDurationMs ?? 12_000;
  const compactMaxChars = options.compactMaxChars ?? 120;
  let prefersReducedMotion = Boolean(options.prefersReducedMotion);
  let silentMode = Boolean(options.silentMode);
  let detailExpanded = false;
  /** @type {{ id: string, kind: string, text: string, createdAt: number, durationMs: number }[]} */
  let queue = [];
  let activeId = null;

  return {
    get prefersReducedMotion() {
      return prefersReducedMotion;
    },
    setPrefersReducedMotion(value) {
      prefersReducedMotion = Boolean(value);
      return prefersReducedMotion;
    },
    get silentMode() {
      return silentMode;
    },
    setSilentMode(value) {
      silentMode = Boolean(value);
      return silentMode;
    },
    toggleDetailExpanded() {
      detailExpanded = !detailExpanded;
      return detailExpanded;
    },
    isDetailExpanded() {
      return detailExpanded;
    },
    compactPreview(text) {
      const s = String(text ?? "");
      if (s.length <= compactMaxChars) return { preview: s, truncated: false };
      return { preview: `${s.slice(0, compactMaxChars - 1)}…`, truncated: true };
    },
    enqueue({ id, kind = "dialogo", text, durationMs }) {
      if (!BUBBLE_KINDS.includes(kind)) throw new Error(`Tipo de bocadillo no válido: ${kind}`);
      const entry = {
        id,
        kind,
        text: String(text ?? ""),
        createdAt: Date.now(),
        durationMs: durationMs ?? (prefersReducedMotion ? Math.min(defaultDurationMs, 6000) : defaultDurationMs),
      };
      queue.push(entry);
      this.promote();
      return entry;
    },
    promote() {
      if (activeId && queue.some((b) => b.id === activeId)) return queue.find((b) => b.id === activeId);
      if (queue.length === 0) {
        activeId = null;
        return null;
      }
      const next = queue.find((b) => !activeId || b.id !== activeId) ?? queue[0];
      activeId = next.id;
      return { ...next };
    },
    dismiss(id) {
      queue = queue.filter((b) => b.id !== id);
      if (activeId === id) {
        activeId = null;
        return this.promote();
      }
      return this.active();
    },
    dismissActive() {
      if (!activeId) return null;
      return this.dismiss(activeId);
    },
    active() {
      if (!activeId) return null;
      const found = queue.find((b) => b.id === activeId);
      return found ? { ...found } : null;
    },
    visibleCount() {
      return Math.min(queue.length, maxVisible);
    },
    isExpired(now = Date.now()) {
      const active = this.active();
      if (!active) return false;
      return now - active.createdAt >= active.durationMs;
    },
    animationHint() {
      return prefersReducedMotion
        ? { enter: "instant", exit: "instant", move: "none" }
        : { enter: "fade-slide", exit: "fade", move: "ease-out" };
    },
    clear() {
      queue = [];
      activeId = null;
    },
  };
}