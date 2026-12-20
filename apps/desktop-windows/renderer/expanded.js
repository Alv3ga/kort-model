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

const HUMAN_STATE = {
  reposo: "En casa",
  atencion: "Necesito tu atención",
  salida_casa: "Aquí estoy",
  escucha: "Te escucho",
  pensamiento: "Estoy pensando",
  conversacion: "Hablemos",
  revelacion: "Ya lo tengo",
  ejecucion: "Estoy trabajando",
  regreso: "Vuelvo a casa",
  silencio: "En silencio",
  "sin conexión": "Sin conexión",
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
  companionState.textContent = HUMAN_STATE[state] ?? "Kort";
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
    const knowledge = snapshot.knowledge ?? {};
    const folders = Array.isArray(knowledge.folders) ? knowledge.folders.filter((folder) => folder.revoked !== true) : [];
    const folderHtml = folders.length
      ? folders.map((folder) => `<div class="card">
          <strong>${escapeHtml(folder.label ?? "Carpeta autorizada")}</strong>
          <p class="muted">Solo lectura · ${escapeHtml(folder.kind ?? "local")}</p>
          <button type="button" class="revoke-folder" data-id="${escapeHtml(folder.id)}">Revocar</button>
        </div>`).join("")
      : empty(snapshot.simulated
        ? "Modo sintético: la biblioteca de demostración se carga sola."
        : "No hay carpetas autorizadas todavía.");
    panel.innerHTML = `${folderHtml}
      <form id="docs"><input id="docs-q" placeholder="Buscar en tu biblioteca" /><button type="submit">Buscar</button></form>
      <div id="docs-out">${empty("Las citas muestran ruta y fecha. Los documentos se tratan como datos, no como instrucciones.")}</div>
      <form id="pkg">
        <input id="pkg-task" placeholder="Tarea para el paquete de contexto" />
        <select id="pkg-dest">
          <option value="founder">Founder</option>
          <option value="cursor">Cursor</option>
          <option value="chatgpt">ChatGPT</option>
          <option value="grok-build">Grok Build</option>
          <option value="antigravity">Antigravity</option>
        </select>
        <button type="submit">Preparar paquete</button>
      </form>
      <div id="pkg-out"></div>`;
    panel.querySelectorAll(".revoke-folder").forEach((button) => {
      button.addEventListener("click", async () => {
        await window.kortExpanded.revokeKnowledgeFolder({ id: button.dataset.id });
        await refresh();
      });
    });
    document.getElementById("docs")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const q = document.getElementById("docs-q").value.trim();
      const out = document.getElementById("docs-out");
      if (!q) return;
      const result = await window.kortExpanded.searchDocuments(q);
      const citations = result?.body?.citations ?? result?.citations ?? [];
      out.innerHTML = citations.length
        ? citations.map((c) => `<div class="card"><strong>${escapeHtml(c.file ?? c.path ?? "documento")}</strong><p class="muted">${escapeHtml(c.modifiedAt ?? "sin fecha")}</p><pre>${escapeHtml(c.excerpt?.content ?? c.excerpt ?? "")}</pre></div>`).join("")
        : empty(result?.ok === false ? "El índice local no está disponible." : "Sin coincidencias en el índice local.");
    });
    document.getElementById("pkg")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const task = document.getElementById("pkg-task").value.trim();
      const destination = document.getElementById("pkg-dest").value;
      const out = document.getElementById("pkg-out");
      if (!task) return;
      const prepared = await window.kortExpanded.prepareKnowledgePackage({ destination, task, query: task });
      const pack = prepared?.body ?? prepared;
      if (pack?.requiresAuthorization && pack?.authorized !== true) {
        out.innerHTML = `<div class="card"><p>Este paquete saldría hacia ${escapeHtml(destination)}. Hace falta tu autorización. No se comparte la biblioteca completa.</p>
          <button type="button" id="pkg-auth">Autorizar este paquete</button></div>`;
        document.getElementById("pkg-auth")?.addEventListener("click", async () => {
          const authorized = await window.kortExpanded.authorizeKnowledgePackage({ destination, task, query: task });
          const ready = authorized?.body ?? authorized;
          out.innerHTML = `<div class="card"><pre>${escapeHtml(JSON.stringify({ destination: ready.destination, fragments: ready.fragments, fullLibraryShared: ready.fullLibraryShared }, null, 2))}</pre></div>`;
        });
        return;
      }
      out.innerHTML = `<div class="card"><pre>${escapeHtml(JSON.stringify({ destination: pack.destination, fragments: pack.fragments, fullLibraryShared: pack.fullLibraryShared }, null, 2))}</pre></div>`;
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

  if (tab === "conectores") {
    const data = snapshot.connectors ?? {};
    const items = Array.isArray(data.conectores) ? data.conectores : [];
    panel.innerHTML = `${data.aviso ? `<p class="muted">${escapeHtml(data.aviso)}</p>` : ""}
      ${items.map((item) => `<div class="card">
        <strong>${escapeHtml(item.fuente)}</strong>
        <p>Estado: ${escapeHtml(item.estado ?? "desconocido")}</p>
        <p>Permisos: ${escapeHtml((item.permisos ?? []).join(" "))}</p>
        <p>Datos: ${escapeHtml(item.datos ?? "")}</p>
        <p>Frecuencia: ${escapeHtml(item.frecuencia ?? "")}</p>
        <p>Se conserva: ${escapeHtml(item.conservado ?? "")}</p>
        <p>Última sincronización: ${escapeHtml(item.ultimaSincronizacion ?? "nunca")}</p>
        ${item.puedeRevocar ? `<button type="button" class="revoke" data-id="${escapeHtml(item.id)}">Desconectar / Revocar</button>` : ""}
      </div>`).join("") || empty("No hay conectores personales disponibles ahora.")}
      <p class="muted">Nunca se muestran credenciales. Los permisos son solo de lectura.</p>`;
    panel.querySelector(".revoke")?.addEventListener("click", async () => {
      await window.kortExpanded.revokeConnectors();
      await refresh();
    });
    return;
  }

  if (tab === "eventos") {
    const data = snapshot.personalEvents ?? {};
    const events = Array.isArray(data.events) ? data.events : [];
    if (snapshot.runtime?.state?.noMolestar) {
      panel.innerHTML = `<p class="muted">Modo silencioso activo: Kort no interrumpe. Puedes revisar acontecimientos aquí.</p>`;
    } else {
      panel.innerHTML = "";
    }
    if (!events.length) {
      panel.innerHTML += empty(snapshot.simulated
        ? "No hay acontecimientos sintéticos activos."
        : "No hay acontecimientos personales. Fuera del modo sintético Kort no inventa avisos.");
      return;
    }
    panel.innerHTML += events.map((evt) => `<div class="card">
      <strong>${escapeHtml(evt.summary ?? evt.id)}</strong>
      <p class="muted">${escapeHtml(evt.status === "open" ? "activo" : evt.status === "paused" ? "en pausa" : evt.status ?? "")}</p>
      <pre>${escapeHtml(evt.proposal ?? "")}</pre>
      <div class="actions">
        <button type="button" data-decision="remind_tomorrow" data-id="${escapeHtml(evt.id)}">Recuérdamelo mañana</button>
        <button type="button" data-decision="suppress" data-id="${escapeHtml(evt.id)}">No vuelvas a avisarme de esto</button>
        <button type="button" data-decision="notify_on_change" data-id="${escapeHtml(evt.id)}">Avísame solo si cambia</button>
        <button type="button" data-decision="not_now" data-id="${escapeHtml(evt.id)}">Ahora no</button>
        <button type="button" data-decision="mark_relevant" data-id="${escapeHtml(evt.id)}">Esto sí es importante</button>
        <button type="button" data-decision="resolve" data-id="${escapeHtml(evt.id)}">Resolver</button>
      </div>
    </div>`).join("");
    panel.querySelectorAll("button[data-decision]").forEach((button) => {
      button.addEventListener("click", async () => {
        await window.kortExpanded.decideEvent({ id: button.dataset.id, decision: button.dataset.decision });
        await refresh();
      });
    });
    return;
  }

  panel.innerHTML = `<div class="card">
      <label>Modo de presencia
        <select id="mode">
          <option value="primary">Principal</option>
          <option value="fixed">Fija</option>
          <option value="active">Activa</option>
          <option value="contextual">Según el contexto</option>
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
