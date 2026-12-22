import { timingSafeEqual } from "node:crypto";
import http from "node:http";

export function presentTurn(result) {
  return {
    texto: result.text,
    recibo: result.receipt,
    modelo: result.modelUsed,
    fallo: result.failed,
    ...(result.mission ? { mision: result.mission } : {})
  };
}

function denied(texto) {
  return { fallo: true, texto, recibo: null, modelo: false };
}

function authorized(header, credential) {
  const expected = Buffer.from(`Bearer ${credential}`);
  const actual = Buffer.from(String(header ?? ""));
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function jsonContent(header) {
  return String(header ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error("Mensaje demasiado largo.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    const error = new Error("JSON no válido.");
    error.status = 400;
    throw error;
  }
}

export function startConversationServer({ host = "127.0.0.1", port = 8794, credential, handle, scope = "personal" }) {
  if (!["personal", "founder-director"].includes(scope)) throw new Error("Ámbito no permitido");
  if (scope === "founder-director" && typeof handle?.founderTurn !== "function") throw new Error("Falta el canal Director");
  if (scope === "founder-director" && typeof handle?.founderHealth !== "function") throw new Error("Falta el health Director");
  if (scope === "founder-director" && typeof handle?.founderEngines !== "function") throw new Error("Falta el registro de motores");
  if (host !== "127.0.0.1") throw new Error("El servidor de conversación solo escucha en 127.0.0.1");
  if (!/^[a-f0-9]{64}$/.test(credential ?? "")) throw new Error("Falta la credencial local");
  let chain = Promise.resolve();
  const exclusive = (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => {}, () => {});
    return run;
  };
  const server = http.createServer(async (request, response) => {
    const send = (status, body) => {
      const data = Buffer.from(JSON.stringify(body));
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "content-length": String(data.length),
        "x-content-type-options": "nosniff"
      });
      response.end(data);
    };
    try {
      const address = server.address();
      const listenPort = typeof address === "object" && address ? address.port : port;
      const expectedHost = `127.0.0.1:${listenPort}`;
      if (request.headers.host !== expectedHost) return send(403, denied("Origen no permitido."));
      const origin = request.headers.origin;
      if (origin !== undefined && origin !== `http://${expectedHost}`) return send(403, denied("Origen no permitido."));
      const url = new URL(request.url ?? "/", `http://${expectedHost}`);
      if (request.method === "GET" && url.pathname === "/salud") return send(200, { ok: true });
      if (request.method !== "GET" && request.method !== "POST") return send(405, denied("Método no permitido."));
      if (!authorized(request.headers.authorization, credential)) return send(401, denied("No autorizado."));
      if (scope === "founder-director") {
        if (request.method === "GET" && url.pathname === "/founder/health") {
          return send(200, await exclusive(() => handle.founderHealth()));
        }
        if (request.method === "GET" && url.pathname === "/founder/engines") {
          return send(200, await exclusive(() => handle.founderEngines()));
        }
        if (request.method === "POST" && url.pathname === "/founder/turn") {
          if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
          const payload = await readBody(request, 32768);
          const result = await exclusive(() => handle.founderTurn(payload));
          return send(200, result);
        }
        return send(404, denied("Ruta no disponible en el ámbito Director."));
      }
      if (request.method === "GET" && url.pathname === "/memoria") {
        return send(200, await exclusive(() => handle.exportMemory()));
      }
      if (request.method === "GET" && url.pathname === "/sesion") {
        if (!handle.recentSession) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.recentSession()));
      }
      if (request.method === "POST" && url.pathname === "/observador") {
        if (!handle.acceptObserver) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 65536);
        try {
          return send(200, await exclusive(() => handle.acceptObserver(payload?.filas)));
        } catch {
          return send(400, denied("Lectura no válida."));
        }
      }
      if (request.method === "GET" && url.pathname === "/misiones") {
        if (!handle.listMissions) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listMissions()));
      }
      if (request.method === "POST" && url.pathname === "/misiones/aprobar") {
        if (!handle.approveMission) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.approveMission(payload)));
      }
      if (request.method === "POST" && url.pathname === "/misiones/cancelar") {
        if (!handle.cancelMission) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.cancelMission(payload)));
      }
      if (request.method === "POST" && url.pathname === "/conversar") {
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 8000) return send(413, denied("Mensaje demasiado largo."));
          chunks.push(chunk);
        }
        let payload;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        } catch {
          return send(400, denied("JSON no válido."));
        }
        if (!payload || typeof payload.texto !== "string" || !payload.texto.trim()) {
          return send(400, denied("Falta el texto."));
        }
        const turnOptions = {
          language: payload.idioma ?? payload.language,
          locale: payload.locale,
          idioma: payload.idioma
        };
        return send(200, presentTurn(await exclusive(() => handle.turn(payload.texto, turnOptions))));
      }
      return send(404, denied("Ruta no disponible."));
    } catch (error) {
      if (!response.headersSent) send(error.status || 500, denied(error.status ? error.message : "No he podido completar la consulta local."));
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
