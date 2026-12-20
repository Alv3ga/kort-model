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
    const lines = (snapshot.conversation ?? []).map((m) => {
      const refs = Array.isArray(m.citations) && m.citations.length
        ? `<div class="refs"><strong>Referencias</strong>${m.citations.map((cite) => `<div class="card ref">
            <p><strong>${escapeHtml(cite.archivo ?? "documento")}</strong></p>
            <p class="muted">Ruta: ${escapeHtml(cite.ruta ?? "")}</p>
            <p class="muted">Fecha: ${escapeHtml(cite.fecha ?? "sin fecha")} · Proyecto: ${escapeHtml(cite.proyecto ?? "general")}</p>
            <pre>${escapeHtml(cite.extracto ?? "")}</pre>
          </div>`).join("")}</div>`
        : "";
      return `<div class="card"><strong>${escapeHtml(m.role)}</strong><pre>${escapeHtml(m.content)}</pre>${refs}</div>`;
    }).join("");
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
    const projects = Array.isArray(knowledge.projects) ? knowledge.projects : [];
    const folderHtml = folders.length
      ? folders.map((folder) => `<div class="card">
          <strong>${escapeHtml(folder.label ?? "Carpeta autorizada")}</strong>
          <p class="muted">Solo lectura · ${escapeHtml(folder.kind ?? "local")} · Proyecto: ${escapeHtml(folder.projectId ?? "sin asignar")}</p>
          <p class="muted">Implementación: ${escapeHtml(knowledge.implementationStatus ?? "implemented")} · Verificación: ${escapeHtml(knowledge.liveVerificationStatus ?? "untested_against_external_service")}</p>
          <label>Asignar proyecto
            <input class="assign-project" data-id="${escapeHtml(folder.id)}" value="${escapeHtml(folder.projectId ?? "")}" placeholder="proyecto" />
          </label>
          <button type="button" class="save-project" data-id="${escapeHtml(folder.id)}">Guardar proyecto</button>
          <button type="button" class="revoke-folder" data-id="${escapeHtml(folder.id)}">Revocar</button>
        </div>`).join("")
      : empty(snapshot.simulated
        ? "Modo sintético: la biblioteca de demostración se carga sola."
        : "No hay carpetas autorizadas todavía.");
    panel.innerHTML = `<div class="card">
        <strong>Autorizar carpeta local</strong>
        <label>Tipo
          <select id="folder-kind">
            <option value="windows_local">Carpeta local</option>
            <option value="delivered">Entregados a Kort</option>
            <option value="google_drive_local">Drive local</option>
            <option value="github_local">GitHub local</option>
          </select>
        </label>
        <label>Proyecto opcional <input id="folder-project" placeholder="proyecto" /></label>
        <button type="button" id="authorize-folder">Autorizar carpeta local</button>
      </div>
      ${folderHtml}
      <p class="muted">Indexados: ${escapeHtml(knowledge.indexedCount ?? knowledge.fileCount ?? 0)} · Revocadas: ${escapeHtml(knowledge.revokedCount ?? 0)} · Cifrado: ${escapeHtml(knowledge.encryption ?? (knowledge.sealed ? "dpapi_or_local_seal" : "unsealed"))}</p>
      <form id="docs">
        <input id="docs-q" placeholder="Buscar en tu biblioteca" />
        <select id="docs-project">
          <option value="">Todos los proyectos</option>
          ${projects.map((project) => `<option value="${escapeHtml(project)}">${escapeHtml(project)}</option>`).join("")}
        </select>
        <button type="submit">Buscar</button>
      </form>
      <div id="docs-out">${empty("Las citas muestran ruta y fecha. Los documentos se tratan como datos, no como instrucciones.")}</div>
      <form id="analyze-doc">
        <input id="analyze-path" placeholder="Ruta de un documento autorizado" />
        <button type="submit">Analizar documento</button>
      </form>
      <div id="analyze-out"></div>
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
      <div id="pkg-out"></div>
      <form id="deleg">
        <input id="deleg-obj" placeholder="Objetivo de delegación autorizada" />
        <button type="submit">Preparar delegación</button>
      </form>
      <div id="deleg-out"></div>
      <div id="revoke-out"></div>`;
    document.getElementById("authorize-folder")?.addEventListener("click", async () => {
      await window.kortExpanded.authorizeLocalFolder({
        tipo: document.getElementById("folder-kind").value,
        proyecto: document.getElementById("folder-project").value.trim() || null
      });
      await refresh();
    });
    panel.querySelectorAll(".save-project").forEach((button) => {
      button.addEventListener("click", async () => {
        const input = panel.querySelector(`.assign-project[data-id="${button.dataset.id}"]`);
        await window.kortExpanded.assignKnowledgeProject({ folderId: button.dataset.id, proyecto: input?.value.trim() });
        await refresh();
      });
    });
    panel.querySelectorAll(".revoke-folder").forEach((button) => {
      button.addEventListener("click", async () => {
        const revoked = await window.kortExpanded.revokeKnowledgeFolder({ id: button.dataset.id });
        const body = revoked?.body ?? revoked;
        const out = document.getElementById("revoke-out");
        if (out) {
          out.innerHTML = `<div class="card"><p>Revocada. Documentos purgados: ${escapeHtml(body.removedDocs ?? 0)}. Fragmentos purgados: ${escapeHtml(body.removedFragments ?? 0)}. Fragmentos recuperables: ${escapeHtml(body.remainingRecoverableFragments ?? 0)}.</p></div>`;
        }
        await refresh();
      });
    });
    document.getElementById("docs")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const q = document.getElementById("docs-q").value.trim();
      const projectId = document.getElementById("docs-project").value;
      const out = document.getElementById("docs-out");
      if (!q) return;
      const result = await window.kortExpanded.searchDocuments(q, projectId ? { proyecto: projectId } : {});
      const citations = result?.body?.citations ?? result?.citations ?? [];
      out.innerHTML = citations.length
        ? citations.map((c) => `<div class="card"><strong>${escapeHtml(c.file ?? c.path ?? "documento")}</strong><p class="muted">${escapeHtml(c.modifiedAt ?? "sin fecha")} · ${escapeHtml(c.project ?? "general")}</p><pre>${escapeHtml(c.excerpt?.content ?? c.excerpt ?? "")}</pre></div>`).join("")
        : empty(result?.ok === false ? "El índice local no está disponible." : "Sin coincidencias en el índice local.");
    });
    document.getElementById("analyze-doc")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const ruta = document.getElementById("analyze-path").value.trim();
      const out = document.getElementById("analyze-out");
      if (!ruta) return;
      const analyzed = await window.kortExpanded.analyzeKnowledgeDocument({ ruta });
      const body = analyzed?.body ?? analyzed;
      out.innerHTML = `<div class="card"><strong>${escapeHtml(body.docType ?? "documento")}</strong><pre>${escapeHtml(JSON.stringify(body.extracted ?? body, null, 2))}</pre></div>`;
    });
    document.getElementById("deleg")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const objective = document.getElementById("deleg-obj").value.trim();
      const out = document.getElementById("deleg-out");
      if (!objective) return;
      const prepared = await window.kortExpanded.prepareFounderDelegation({ objetivo: objective, confirm: false });
      const body = prepared?.body ?? prepared;
      out.innerHTML = `<div class="card">
        <p>Borrador ${escapeHtml(body.founderDraft?.schema ?? "founder-delegation-draft-v0")} · dispatch=${escapeHtml(String(body.dispatch === true))} · biblioteca completa compartida: ${escapeHtml(String(body.fullLibraryShared === true))}</p>
        <p>Hace falta tu confirmación explícita antes de marcarlo autorizado o exportable.</p>
        <button type="button" id="deleg-confirm">Confirmar autorización de Alberto</button>
      </div>`;
      document.getElementById("deleg-confirm")?.addEventListener("click", async () => {
        const confirmed = await window.kortExpanded.prepareFounderDelegation({ objetivo: objective, confirm: true });
        const ready = confirmed?.body ?? confirmed;
        out.innerHTML = `<div class="card"><p>Autorizado/exportable: ${escapeHtml(String(ready.exportable === true))}. dispatch sigue en false. No se comparte la biblioteca completa.</p></div>`;
      });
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
    const supervision = snapshot.founder?.supervision ?? {};
    const tasks = Array.isArray(supervision.tasks) ? supervision.tasks : [];
    const overlaps = Array.isArray(supervision.overlaps) ? supervision.overlaps : [];
    const byProject = new Map();
    for (const task of tasks) {
      const key = task.scope || task.repo || "sin-proyecto";
      const list = byProject.get(key) ?? [];
      list.push(task);
      byProject.set(key, list);
    }
    const cards = [...byProject.entries()].map(([project, items]) => `<div class="card">
      <strong>${escapeHtml(project)}</strong>
      ${items.map((task) => `<p>${escapeHtml(task.assignedAgent ?? "agente")} · ${escapeHtml(task.status ?? "")} · ${escapeHtml(task.objective ?? "")}</p>
        <p class="muted">Última evidencia: ${escapeHtml(task.sha ?? task.evidence ?? "sin evidencia")}</p>`).join("")}
    </div>`).join("");
    const overlapHtml = overlaps.length
      ? overlaps.map((item) => `<div class="card"><strong>Solapamiento</strong><p>${escapeHtml((item.agents ?? []).join(" + "))} en ${escapeHtml(item.scope ?? "")}</p></div>`).join("")
      : empty("No hay solapamientos multi-agente ahora.");
    panel.innerHTML = `${cards || empty("No hay agentes coordinados en un proyecto ahora.")}
      ${overlapHtml}
      <form id="founder-deleg">
        <input id="founder-deleg-obj" placeholder="Preparar delegación autorizada" />
        <button type="submit">Preparar delegación</button>
      </form>
      <div id="founder-deleg-out"></div>
      <p class="muted">Founder en solo lectura. Kort no despacha encargos desde aquí (dispatch: false).</p>`;
    document.getElementById("founder-deleg")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const objective = document.getElementById("founder-deleg-obj").value.trim();
      const out = document.getElementById("founder-deleg-out");
      if (!objective) return;
      const prepared = await window.kortExpanded.prepareFounderDelegation({ objetivo: objective, confirm: false });
      const body = prepared?.body ?? prepared;
      out.innerHTML = `<div class="card"><p>Borrador listo. dispatch=${escapeHtml(String(body.dispatch === true))}. Confirma para marcarlo exportable.</p>
        <button type="button" id="founder-deleg-confirm">Confirmar autorización de Alberto</button></div>`;
      document.getElementById("founder-deleg-confirm")?.addEventListener("click", async () => {
        const confirmed = await window.kortExpanded.prepareFounderDelegation({ objetivo: objective, confirm: true });
        const ready = confirmed?.body ?? confirmed;
        out.innerHTML = `<div class="card"><p>Exportable: ${escapeHtml(String(ready.exportable === true))}. dispatch: false.</p></div>`;
      });
    });
    return;
  }

  if (tab === "conectores") {
    const data = snapshot.connectors ?? {};
    const items = Array.isArray(data.conectores) ? data.conectores : [];
    panel.innerHTML = `${data.aviso ? `<p class="muted">${escapeHtml(data.aviso)}</p>` : ""}
      ${items.map((item) => `<div class="card">
        <strong>${escapeHtml(item.fuente)}</strong>
        <p>Estado: ${escapeHtml(item.estado ?? "desconocido")}</p>
        <p>Implementación: ${escapeHtml(item.implementationStatus ?? "not_implemented")}</p>
        <p>Verificación en vivo: ${escapeHtml(item.liveVerificationStatus ?? "untested_against_external_service")}</p>
        <p class="muted">${escapeHtml(item.verificationEvidence ?? "")}</p>
        <p class="muted">Comprobado: ${escapeHtml(item.verifiedAt ?? "nunca")}</p>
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
    const followUps = Array.isArray(snapshot.followUps?.followUps) ? snapshot.followUps.followUps : [];
    const followHtml = `<h2>Seguimientos activos</h2>${followUps.length
      ? followUps.map((item) => `<div class="card">
          <strong>${escapeHtml(item.summary ?? item.id)}</strong>
          <p class="muted">${escapeHtml(item.status === "paused" ? "en pausa" : item.status ?? "activo")}</p>
          <div class="actions">
            <button type="button" class="fu-pause" data-id="${escapeHtml(item.id)}">Pausar</button>
            <button type="button" class="fu-resume" data-id="${escapeHtml(item.id)}">Reanudar</button>
            <button type="button" class="fu-delete" data-id="${escapeHtml(item.id)}">Borrar</button>
          </div>
        </div>`).join("")
      : empty("No hay seguimientos persistentes activos.")}`;
    if (snapshot.runtime?.state?.noMolestar) {
      panel.innerHTML = `<p class="muted">Modo silencioso activo: Kort no interrumpe. Puedes revisar acontecimientos aquí.</p>${followHtml}`;
    } else {
      panel.innerHTML = followHtml;
    }
    if (!events.length) {
      panel.innerHTML += empty(snapshot.simulated
        ? "No hay acontecimientos sintéticos activos."
        : "No hay acontecimientos personales. Fuera del modo sintético Kort no inventa avisos.");
    } else {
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
    }
    panel.querySelectorAll(".fu-pause").forEach((button) => {
      button.addEventListener("click", async () => {
        await window.kortExpanded.pauseFollowUp({ id: button.dataset.id });
        await refresh();
      });
    });
    panel.querySelectorAll(".fu-resume").forEach((button) => {
      button.addEventListener("click", async () => {
        await window.kortExpanded.resumeFollowUp({ id: button.dataset.id });
        await refresh();
      });
    });
    panel.querySelectorAll(".fu-delete").forEach((button) => {
      button.addEventListener("click", async () => {
        await window.kortExpanded.deleteFollowUp({ id: button.dataset.id });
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
    <div class="card">
      <strong>Suscripciones</strong>
      <p class="muted">Recomendaciones deterministas. Kort no cancela ni contrata nada solo.</p>
      ${(snapshot.subscriptions?.recommendations ?? []).map((item) => `<p>${escapeHtml(item.name ?? item.serviceId)} · ${escapeHtml(item.recommendation ?? "KEEP")} · ${escapeHtml(item.rationale ?? "")}</p>`).join("") || "<p class='muted'>Sin servicios registrados.</p>"}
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
