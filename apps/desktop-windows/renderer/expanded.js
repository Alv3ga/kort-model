const panel = document.getElementById("panel");
const companionState = document.getElementById("companion-state");
const companionArt = document.getElementById("companion-art");
let snapshot = null;
let tab = "conversacion";

const MOTION = {
  reposo: "reposo",
  atencion: "curiosidad",
  salida_casa: "aparicion",
  escucha: "escucha",
  pensamiento: "pensamiento",
  conversacion: "respuesta",
  revelacion: "recepcion_documento",
  ejecucion: "pensamiento",
  regreso: "regreso",
  silencio: "reposo",
};

function empty(text) {
  return `<p class="muted">${text}</p>`;
}

function render() {
  if (!snapshot) {
    panel.innerHTML = empty("Cargando el runtime local…");
    return;
  }
  const state = snapshot.runtime?.state?.state ?? "sin conexión";
  companionState.textContent = state;
  const sheet = MOTION[state] ?? "reposo";
  companionArt.src = `../assets/kort-original/motion/${sheet}.png`;

  if (tab === "conversacion") {
    const lines = (snapshot.conversation ?? []).map((m) => `<div class="card"><strong>${m.role}</strong><pre>${escapeHtml(m.content)}</pre></div>`).join("");
    panel.innerHTML = `${lines || empty("No hay turnos recientes en la sesión local.")}
      <form id="talk"><input id="talk-input" maxlength="500" placeholder="Continuar la conversación" /><button type="submit">Enviar</button></form>`;
    document.getElementById("talk")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.getElementById("talk-input");
      const text = input.value.trim();
      if (!text) return;
      await window.kortExpanded.sendMessage(text);
      await refresh();
    });
    return;
  }

  if (tab === "memoria") {
    const items = snapshot.memory ?? [];
    panel.innerHTML = items.length
      ? items.map((item) => `<div class="card"><strong>${escapeHtml(item.id ?? "recuerdo")}</strong><pre>${escapeHtml(item.valor ?? "")}</pre></div>`).join("")
      : empty("La memoria local no tiene recuerdos exportables ahora.");
    return;
  }

  if (tab === "documentos") {
    panel.innerHTML = `<form id="docs"><input id="docs-q" placeholder="Buscar en el índice local" /><button type="submit">Buscar</button></form><div id="docs-out">${empty("La búsqueda usa solo el índice local del runtime.")}</div>`;
    document.getElementById("docs")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const q = document.getElementById("docs-q").value.trim();
      const out = document.getElementById("docs-out");
      if (!q) return;
      const result = await window.kortExpanded.searchDocuments(q);
      const citations = result?.body?.citations ?? result?.citations ?? [];
      out.innerHTML = citations.length
        ? citations.map((c) => `<div class="card"><pre>${escapeHtml(c.excerpt ?? c.path ?? JSON.stringify(c))}</pre></div>`).join("")
        : empty(result?.ok === false ? "El índice local no está disponible." : "Sin coincidencias en el índice local.");
    });
    return;
  }

  if (tab === "kortia") {
    const kortia = snapshot.capabilities?.subsystems?.find?.((s) => /kortia|wealth/i.test(s.id ?? s.name ?? "")) ?? snapshot.capabilities?.kortia ?? null;
    panel.innerHTML = `<div class="card"><pre>${escapeHtml(JSON.stringify(kortia ?? snapshot.capabilities ?? { disponible: false }, null, 2))}</pre></div>
      <p class="muted">Estado económico leído del runtime local. No se inventan saldos.</p>`;
    return;
  }

  if (tab === "founder") {
    panel.innerHTML = `<div class="card"><pre>${escapeHtml(JSON.stringify(snapshot.founder ?? { disponible: false }, null, 2))}</pre></div>
      <p class="muted">Founder en solo lectura. Kort no ejecuta acciones de Founder desde aquí.</p>`;
    return;
  }

  panel.innerHTML = `<div class="card">
      <label>Modo de presencia
        <select id="mode">
          <option value="primary">primary</option>
          <option value="fixed">fixed</option>
          <option value="active">active</option>
          <option value="contextual">contextual</option>
        </select>
      </label>
    </div>
    <div class="card">
      <label>Idioma
        <select id="lang">
          <option value="es">es</option>
          <option value="en">en</option>
          <option value="fr">fr</option>
          <option value="nl">nl</option>
        </select>
      </label>
    </div>
    <p class="muted">Voz local PTT permanece en la superficie compacta. Identidad visual: ${escapeHtml(snapshot.visualIdentityStatus)}.</p>`;
  const mode = document.getElementById("mode");
  const lang = document.getElementById("lang");
  mode.value = snapshot.presence?.mode ?? "primary";
  lang.value = snapshot.language ?? "es";
  mode.addEventListener("change", async () => {
    await window.kortExpanded.setPresenceMode(mode.value);
    await refresh();
  });
  lang.addEventListener("change", async () => {
    await window.kortExpanded.setLanguage(lang.value);
    await refresh();
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

async function refresh() {
  snapshot = await window.kortExpanded.getSnapshot();
  render();
}

document.getElementById("tabs").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-tab]");
  if (!button) return;
  tab = button.dataset.tab;
  for (const el of document.querySelectorAll("#tabs button")) el.classList.toggle("active", el === button);
  render();
});
document.getElementById("close-expanded").addEventListener("click", () => window.kortExpanded.close());

refresh();
setInterval(refresh, 4000);
