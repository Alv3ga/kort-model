const DEFAULT_TIMEOUT = 120_000;

function authHeaders(credential) {
  return {
    authorization: `Bearer ${credential}`,
    "content-type": "application/json",
  };
}

export function createKortLoopbackClient({ baseUrl, credential, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT }) {
  if (!baseUrl?.startsWith("http://127.0.0.1:")) {
    throw new Error("El cliente Kort solo acepta loopback 127.0.0.1");
  }
  const origin = baseUrl.replace(/\/$/, "");

  async function request(path, init = {}) {
    const response = await fetchImpl(`${origin}${path}`, {
      ...init,
      headers: {
        ...authHeaders(credential),
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, body };
  }

  return {
    async health() {
      const { ok, body } = await fetchImpl(`${origin}/salud`, {
        signal: AbortSignal.timeout(5000),
      })
        .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
        .catch(() => ({ ok: false, body: { ok: false } }));
      return ok && body.ok === true;
    },
    async deliverObserver(filas) {
      const { ok, status, body } = await request("/observador", {
        method: "POST",
        body: JSON.stringify({ filas }),
      });
      return { ok, status, body };
    },
    async conversar(texto, options = {}) {
      const payload = { texto };
      const lang = options.language ?? options.idioma;
      if (lang) payload.idioma = lang;
      const { ok, status, body } = await request("/conversar", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (!ok) {
        return {
          fallo: true,
          texto: body?.texto ?? "No he podido completar la consulta local.",
          recibo: body?.recibo ?? null,
          modelo: false,
          httpStatus: status,
        };
      }
      return body;
    },
    async getMissions() {
      const { ok, status, body } = await request("/misiones", { method: "GET" });
      if (!ok) return { ok: false, status, active: null, latest: null, missions: [] };
      return { ok: true, ...body };
    },
    async approveMission(missionId = null, approvedBy = "Alberto (Kort Desktop)") {
      const { ok, status, body } = await request("/misiones/aprobar", {
        method: "POST",
        body: JSON.stringify({ missionId, approvedBy }),
      });
      if (!ok) {
        return {
          ok: false,
          httpStatus: status,
          texto: body?.texto ?? "No se pudo autorizar la misión.",
          mision: null,
        };
      }
      return body;
    },
    async applyKortAction(accion, extra = {}) {
      const { ok, status, body } = await request("/accion-kort", {
        method: "POST",
        body: JSON.stringify({ accion, ...extra }),
      });
      return { ok, status, body };
    },
    async getKortState() {
      const { ok, status, body } = await request("/estado-kort", { method: "GET" });
      return { ok, status, body };
    },
    async exportMemory() {
      const { ok, status, body } = await request("/memoria", { method: "GET" });
      return { ok, status, body };
    },
    async recentSession() {
      const { ok, status, body } = await request("/sesion", { method: "GET" });
      return { ok, status, body };
    },
    async searchDocuments(consulta, extra = {}) {
      const { ok, status, body } = await request("/documentos/buscar", {
        method: "POST",
        body: JSON.stringify({ consulta, ...extra }),
      });
      return { ok, status, body };
    },
    async authorizeKnowledgeFolder(payload) {
      const { ok, status, body } = await request("/documentos/autorizar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async assignKnowledgeProject(payload) {
      const { ok, status, body } = await request("/documentos/proyecto", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async analyzeKnowledgeDocument(payload) {
      const { ok, status, body } = await request("/documentos/analizar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async listKnowledgeLibrary() {
      const { ok, status, body } = await request("/documentos/biblioteca", { method: "GET" });
      return { ok, status, body };
    },
    async revokeKnowledgeFolder(payload) {
      const { ok, status, body } = await request("/documentos/revocar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async prepareKnowledgePackage(payload) {
      const { ok, status, body } = await request("/documentos/paquete", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async authorizeKnowledgePackage(payload) {
      const { ok, status, body } = await request("/documentos/paquete/autorizar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async directorStatus() {
      const { ok, status, body } = await request("/director/estado", { method: "GET" });
      return { ok, status, body };
    },
    async prepareFounderDelegation(payload) {
      const { ok, status, body } = await request("/founder/delegacion/preparar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async listFollowUps() {
      const { ok, status, body } = await request("/seguimientos", { method: "GET" });
      return { ok, status, body };
    },
    async pauseFollowUp(payload) {
      const { ok, status, body } = await request("/seguimientos/pausar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async resumeFollowUp(payload) {
      const { ok, status, body } = await request("/seguimientos/reanudar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async deleteFollowUp(payload) {
      const { ok, status, body } = await request("/seguimientos/borrar", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async listSubscriptions() {
      const { ok, status, body } = await request("/suscripciones", { method: "GET" });
      return { ok, status, body };
    },
    async listCapabilities() {
      const { ok, status, body } = await request("/capacidades", { method: "GET" });
      return { ok, status, body };
    },
    async listPersonalConnectors() {
      const { ok, status, body } = await request("/conectores-personales", { method: "GET" });
      return { ok, status, body };
    },
    async revokePersonalConnectors() {
      const { ok, status, body } = await request("/conectores-personales/revocar", {
        method: "POST",
        body: JSON.stringify({}),
      });
      return { ok, status, body };
    },
    async listPersonalEvents() {
      const { ok, status, body } = await request("/eventos-personales", { method: "GET" });
      return { ok, status, body };
    },
    async decidePersonalEvent(payload) {
      const { ok, status, body } = await request("/eventos-personales/decision", {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      return { ok, status, body };
    },
    async cancelMission(missionId = null) {
      const { ok, status, body } = await request("/misiones/cancelar", {
        method: "POST",
        body: JSON.stringify({ missionId }),
      });
      if (!ok) {
        return {
          ok: false,
          httpStatus: status,
          texto: body?.texto ?? "No se pudo cancelar la misión.",
          mision: null,
        };
      }
      return body;
    },
  };
}