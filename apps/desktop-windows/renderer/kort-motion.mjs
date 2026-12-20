/** Capa visual del compañero. Sin herramientas, permisos, lecturas de fichero,
 * llamadas a modelo, transiciones nuevas, escrituras ni acciones. */
export const MOTIONS = Object.freeze({
  reposo: { file: "reposo", frames: 8, interval: 300, loop: true },
  aparicion: { file: "aparicion", frames: 56, interval: 30, loop: false },
  curiosidad: { file: "curiosidad", frames: 8, interval: 130, loop: true },
  escucha: { file: "escucha", frames: 4, interval: 420, loop: true },
  pensamiento: { file: "pensamiento", frames: 6, interval: 270, loop: true },
  respuesta: { file: "respuesta", frames: 8, interval: 150, loop: true },
  recepcion_documento: { file: "recepcion_documento", frames: 7, interval: 135, loop: false },
  regreso: { file: "regreso", frames: 56, interval: 26, loop: false },
});

/** V28 no trae hoja `ejecucion`; se aliasa a pensamiento, nunca a reposo.
 * Nombres de capacidad (acompañamiento, aviso, resultados, regreso a casa)
 * apuntan a hojas ya existentes; no introducen assets ni identidad nueva. */
export const MOTION_ALIASES = Object.freeze({
  atencion: "curiosidad",
  salida_casa: "aparicion",
  revelacion: "recepcion_documento",
  silencio: "reposo",
  ejecucion: "pensamiento",
  conversacion: "respuesta",
  notificacion: "respuesta",
  retirada: "regreso",
  acompanamiento: "respuesta",
  aviso: "respuesta",
  resultados: "respuesta",
  regreso_casa: "regreso",
});

export function motionState(state) {
  if (Object.hasOwn(MOTIONS, state)) return state;
  if (Object.hasOwn(MOTION_ALIASES, state)) return MOTION_ALIASES[state];
  return "reposo";
}

export function frameAt(spec, elapsed, reduced = false) {
  if (reduced) return spec.loop ? 0 : spec.frames - 1;
  const i = Math.floor(Math.max(0, elapsed) / spec.interval);
  return spec.loop ? i % spec.frames : Math.min(i, spec.frames - 1);
}

export function motionAssetUrl(name) {
  const file = String(name ?? "").replace(/[^a-z0-9_]/gi, "");
  if (typeof window !== "undefined" && window.kortDesktop) return "kort-asset://motion/" + file + ".png";
  return new URL("../assets/kort-original/motion/" + file + ".png", import.meta.url).href;
}


/** Pure projection for live or explicit preview. Never invent live state on disconnection. */
export function projectMotion(view, live = true) {
  const snapshot = view?.runtimeMotion;
  if (live) {
    if (!snapshot?.state) return { state: null, connected: false, reduced: true };
    const s = snapshot.state;
    return {
      state: s.state,
      connected: snapshot.connection === "connected",
      reduced: Boolean(view.config?.reducedMotion || s.reducedMotion || s.noMolestar ||
        s.motion?.reducedMotion || s.motion?.noMolestar || s.motion?.animate === false || s.state === "silencio"),
    };
  }
  return { state: view?.state ?? "reposo", connected: true, reduced: Boolean(view?.config?.reducedMotion) };
}

export function attachKortMotion({ app, avatar, img, tag }) {
  const preferences = matchMedia("(prefers-reduced-motion: reduce)");
  // Canvas crops the frame exactly, rather than translating a multi-thousand pixel IMG
  // which can conflict with the legacy CSS transform. Keep the existing avatar hit area.
  const canvas = document.createElement("canvas");
  canvas.width = 96; canvas.height = 110; canvas.className = "kort-motion-canvas";
  canvas.setAttribute("aria-hidden", "true");
  img.insertAdjacentElement("afterend", canvas);
  const ctx = canvas.getContext("2d");
  let serial = 0, raf = 0, key = null, lastView = null, lastFrame = 0;
  let previousState = null, drawn = false;
  const sheets = new Map();
  function load(spec) {
    if (!sheets.has(spec.file)) {
      const promise = new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => image.naturalWidth === 96 * spec.frames && image.naturalHeight === 110
          ? resolve(image) : reject(new Error("Invalid original sheet dimensions"));
        image.onerror = reject; image.src = motionAssetUrl(spec.file);
      });
      sheets.set(spec.file, promise);
      promise.catch(() => sheets.delete(spec.file));
    }
    return sheets.get(spec.file);
  }
  function keepOriginalVisible() {
    avatar.classList.add("original-active"); app.classList.add("kort-original-render");
    img.classList.add("hidden"); tag.textContent = "";
  }
  function apply(view) {
    lastView = view;
    const projected = projectMotion(view, Boolean(window.kortDesktop));
    keepOriginalVisible();
    const effectiveReduced = projected.reduced || preferences.matches;
    const canon = projected.state;
    const next = motionState(canon ?? "reposo");
    const nextKey = [canon, projected.connected, effectiveReduced].join("|");
    if (key === nextKey) return;
    key = nextKey; const token = ++serial; cancelAnimationFrame(raf);
    const changed = canon !== previousState;
    previousState = canon;
    app.classList.toggle("kort-motion-static", effectiveReduced || !projected.connected);
    // On a dropped stream hold the last frame. No state fallback or synthetic event.
    if (!projected.connected && drawn) return;
    const spec = MOTIONS[next];
    load(spec).then(image => {
      if (token !== serial) return;
      const start = performance.now();
      const initial = changed ? 0 : lastFrame;
      function draw(now) {
        if (token !== serial) return;
        const index = !projected.connected ? 0 : effectiveReduced
          ? frameAt(spec, 0, true)
          : frameAt(spec, now - start + initial * spec.interval);
        ctx.clearRect(0, 0, 96, 110);
        ctx.drawImage(image, index * 96, 0, 96, 110, 0, 0, 96, 110);
        lastFrame = index; drawn = true;
        if (projected.connected && !effectiveReduced && (spec.loop || index < spec.frames - 1)) {
          raf = requestAnimationFrame(draw);
        }
      }
      draw(start);
      avatar.removeAttribute("data-motion-error");
    }).catch(() => {
      if (token !== serial) return;
      avatar.setAttribute("data-motion-error", "true");
      // Preserve last good frame; do not pretend another state was emitted.
      tag.textContent = "Activo no disponible";
    });
  }
  function preferenceChanged() { key = null; if (lastView) apply(lastView); }
  preferences.addEventListener("change", preferenceChanged);
  for (const spec of Object.values(MOTIONS)) load(spec).catch(() => {});
  return {
    apply,
    dispose() {
      serial++; cancelAnimationFrame(raf); key = null; lastView = null;
      preferences.removeEventListener("change", preferenceChanged); canvas.remove();
    },
  };
}
