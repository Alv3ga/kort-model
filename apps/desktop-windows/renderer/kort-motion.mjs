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

export function attachKortMotion({ app, avatar, img, tag }) {
  const preferences = matchMedia("(prefers-reduced-motion: reduce)");
  const local = (name) => motionAssetUrl(name);
  let state = null;
  let ready = false;
  let serial = 0;
  let raf = 0;
  let start = 0;

  function keepOriginalVisible() {
    avatar.classList.add("original-active");
    app.classList.add("kort-original-render");
    img.classList.remove("hidden");
    tag.textContent = "ORIGINAL · REVISIÓN";
  }

  function holdLastOriginalFrame() {
    ready = Boolean(img.naturalWidth);
    cancelAnimationFrame(raf);
    keepOriginalVisible();
  }

  function applyReady() {
    keepOriginalVisible();
  }

  function apply(view) {
    const next = motionState(view.state);
    if (next === state && ready) {
      applyReady();
      return;
    }
    state = next;
    const spec = MOTIONS[state];
    const token = ++serial;
    cancelAnimationFrame(raf);

    function draw(now) {
      if (token !== serial || !ready) return;
      const index = frameAt(spec, now - start, preferences.matches);
      img.style.transform = "translateX(" + -index * 96 + "px)";
      if (!preferences.matches && (spec.loop || index < spec.frames - 1)) raf = requestAnimationFrame(draw);
    }

    img.onload = () => {
      if (token !== serial) return;
      if (img.naturalWidth !== 96 * spec.frames || img.naturalHeight !== 110) {
        holdLastOriginalFrame();
        return;
      }
      ready = true;
      img.style.width = 96 * spec.frames + "px";
      img.style.height = "110px";
      start = performance.now();
      draw(start);
      applyReady();
    };
    img.onerror = () => {
      if (token !== serial) return;
      if (spec.file !== "reposo") {
        img.src = local("reposo");
        return;
      }
      holdLastOriginalFrame();
    };
    keepOriginalVisible();
    img.src = local(spec.file);
  }

  return {
    apply,
    dispose() {
      serial++;
      state = null;
      holdLastOriginalFrame();
      img.onload = img.onerror = null;
    },
  };
}
