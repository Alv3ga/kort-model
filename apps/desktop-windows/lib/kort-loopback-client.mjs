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
  };
}