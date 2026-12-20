import { timingSafeEqual } from "node:crypto";
import http from "node:http";

export function presentTurn(result) {
  return {
    texto: result.text,
    recibo: result.receipt,
    modelo: result.modelUsed,
    fallo: result.failed,
    ...(result.mission ? { mision: result.mission } : {}),
    ...(result.director ? { director: result.director } : {}),
    ...(result.kortia ? { kortia: result.kortia } : {}),
    ...(result.receiptSha256 ? { reciboFacturaSha256: result.receiptSha256 } : {}),
    ...(result.gmail ? { gmail: result.gmail } : {}),
    ...(result.calendar ? { calendar: result.calendar } : {}),
    ...(result.rag ? { rag: result.rag } : {}),
    ...(Array.isArray(result.citations) && result.citations.length ? { citations: result.citations } : {}),
    ...(result.jobs ? { trabajos: result.jobs } : {}),
    ...(result.latency ? { latencia: result.latency } : {})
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

export function startConversationServer({
  host = "127.0.0.1",
  port = 8794,
  credential,
  handle,
  heartbeatIntervalMs = 15_000
} = {}) {
  if (host !== "127.0.0.1") throw new Error("El servidor de conversación solo escucha en 127.0.0.1");
  if (!/^[a-f0-9]{64}$/.test(credential ?? "")) throw new Error("Falta la credencial local");
  let chain = Promise.resolve();
  let conversarCount = 0;
  const exclusive = (work) => {
    const run = chain.then(work, work);
    chain = run.then(() => {}, () => {});
    return run;
  };
  const heartbeatMs = Number.isFinite(heartbeatIntervalMs) && heartbeatIntervalMs > 0
    ? heartbeatIntervalMs
    : 15_000;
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
      if (request.method === "GET" && url.pathname === "/capacidades") {
        if (!handle.listCapabilities) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listCapabilities()));
      }
      if (request.method === "GET" && url.pathname === "/estado-kort") {
        if (!handle.getKortState) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.getKortState()));
      }
      if (request.method === "POST" && url.pathname === "/accion-kort") {
        if (!handle.applyKortAction) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        if (!payload || typeof payload.accion !== "string" || !payload.accion.trim()) {
          return send(400, denied("Falta la accion."));
        }
        try {
          const accion = payload.accion.trim();
          const run = () => handle.applyKortAction(payload);
          // STOP/silencio no esperan detrás de /conversar ni de otras acciones en cola.
          const result = (accion === "stop" || accion === "silencio")
            ? await run()
            : await exclusive(run);
          return send(200, result);
        } catch (error) {
          const status = error.status || 400;
          return send(status, {
            ...denied(error.message || "Acción no válida."),
            ...(error.code ? { codigo: error.code } : {})
          });
        }
      }
      if (request.method === "GET" && url.pathname === "/eventos-estado") {
        if (!handle.subscribeKortState) return send(404, denied("Ruta no disponible."));
        response.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "keep-alive",
          "x-content-type-options": "nosniff"
        });
        let closed = false;
        let heartbeat = null;
        let unsubscribe = () => {};
        const writeRaw = (chunk) => {
          if (closed || response.writableEnded) return;
          try {
            response.write(chunk);
          } catch {
            cleanup();
          }
        };
        const writeEvent = (event) => {
          const payload = {
            ...event,
            emittedAt: new Date().toISOString()
          };
          writeRaw(`event: estado\ndata: ${JSON.stringify(payload)}\n\n`);
        };
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          if (typeof unsubscribe === "function") unsubscribe();
        };
        if (handle.getKortState) {
          writeEvent(await handle.getKortState());
        }
        unsubscribe = handle.subscribeKortState(writeEvent);
        heartbeat = setInterval(() => {
          writeRaw(`: ping ${new Date().toISOString()}\n\n`);
        }, heartbeatMs);
        if (typeof heartbeat.unref === "function") heartbeat.unref();
        request.on("close", cleanup);
        request.on("error", cleanup);
        response.on("close", cleanup);
        response.on("error", cleanup);
        return;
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
      if (request.method === "GET" && url.pathname === "/correo") {
        if (!handle.readGmail) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.readGmail()));
      }
      if (request.method === "GET" && url.pathname === "/agenda") {
        if (!handle.readCalendar) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.readCalendar()));
      }
      if (request.method === "GET" && url.pathname === "/trabajos") {
        if (!handle.listJobs) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listJobs()));
      }
      if (request.method === "POST" && url.pathname === "/documentos/buscar") {
        if (!handle.searchDocuments) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        if (!payload || typeof payload.consulta !== "string" || !payload.consulta.trim()) {
          return send(400, denied("Falta la consulta."));
        }
        return send(200, await exclusive(() => handle.searchDocuments(payload.consulta, payload)));
      }
      if (request.method === "POST" && url.pathname === "/documentos/autorizar") {
        if (!handle.authorizeKnowledgeFolder) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.authorizeKnowledgeFolder(payload)));
      }
      if (request.method === "POST" && url.pathname === "/documentos/proyecto") {
        if (!handle.assignKnowledgeProject) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.assignKnowledgeProject(payload)));
      }
      if (request.method === "POST" && url.pathname === "/documentos/analizar") {
        if (!handle.analyzeKnowledgeDocument) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 65536);
        return send(200, await exclusive(() => handle.analyzeKnowledgeDocument(payload)));
      }
      if (request.method === "GET" && url.pathname === "/documentos/biblioteca") {
        if (!handle.listKnowledgeLibrary) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listKnowledgeLibrary()));
      }
      if (request.method === "POST" && url.pathname === "/documentos/revocar") {
        if (!handle.revokeKnowledgeFolder) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.revokeKnowledgeFolder(payload)));
      }
      if (request.method === "POST" && url.pathname === "/documentos/paquete") {
        if (!handle.prepareKnowledgePackage) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.prepareKnowledgePackage(payload)));
      }
      if (request.method === "POST" && url.pathname === "/documentos/paquete/autorizar") {
        if (!handle.authorizeKnowledgePackage) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.authorizeKnowledgePackage({ ...payload, authorized: true })));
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
      if (request.method === "GET" && url.pathname === "/conectores-personales") {
        if (!handle.listPersonalConnectors) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listPersonalConnectors()));
      }
      if (request.method === "POST" && url.pathname === "/conectores-personales/revocar") {
        if (!handle.revokePersonalConnectors) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        await readBody(request, 1024);
        return send(200, await exclusive(() => handle.revokePersonalConnectors()));
      }
      if (request.method === "GET" && url.pathname === "/eventos-personales") {
        if (!handle.listPersonalEvents) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listPersonalEvents()));
      }
      if (request.method === "POST" && url.pathname === "/eventos-personales/decision") {
        if (!handle.decidePersonalEvent) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.decidePersonalEvent(payload)));
      }
      if (request.method === "GET" && url.pathname === "/director/estado") {
        if (!handle.directorStatus) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.directorStatus()));
      }
      if (request.method === "POST" && url.pathname === "/founder/delegacion/preparar") {
        if (!handle.prepareFounderDelegation) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.prepareFounderDelegation(payload)));
      }
      if (request.method === "GET" && url.pathname === "/seguimientos") {
        if (!handle.listFollowUps) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listFollowUps()));
      }
      if (request.method === "POST" && url.pathname === "/seguimientos/pausar") {
        if (!handle.pauseFollowUp) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.pauseFollowUp(payload)));
      }
      if (request.method === "POST" && url.pathname === "/seguimientos/reanudar") {
        if (!handle.resumeFollowUp) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.resumeFollowUp(payload)));
      }
      if (request.method === "POST" && url.pathname === "/seguimientos/borrar") {
        if (!handle.deleteFollowUp) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 8192);
        return send(200, await exclusive(() => handle.deleteFollowUp(payload)));
      }
      if (request.method === "GET" && url.pathname === "/suscripciones") {
        if (!handle.listSubscriptions) return send(404, denied("Ruta no disponible."));
        return send(200, await exclusive(() => handle.listSubscriptions()));
      }
      if (request.method === "POST" && url.pathname === "/kortia/factura/preview") {
        if (!handle.previewKortiaInvoice) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 65536);
        return send(200, await exclusive(() => handle.previewKortiaInvoice(payload)));
      }
      if (request.method === "POST" && url.pathname === "/kortia/factura") {
        if (!handle.incorporateKortiaInvoice) return send(404, denied("Ruta no disponible."));
        if (!jsonContent(request.headers["content-type"])) return send(415, denied("El contenido debe ser JSON."));
        const payload = await readBody(request, 65536);
        return send(200, await exclusive(() => handle.incorporateKortiaInvoice(payload)));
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
        const coldStart = conversarCount === 0;
        conversarCount += 1;
        const started = Date.now();
        const result = await exclusive(() => handle.turn(payload.texto, turnOptions));
        const totalMs = Date.now() - started;
        const latency = {
          coldStart: result?.latency?.coldStart ?? coldStart,
          memoryMs: Number(result?.latency?.memoryMs ?? 0),
          contextMs: Number(result?.latency?.contextMs ?? 0),
          modelMs: Number(result?.latency?.modelMs ?? 0),
          totalMs: Number(result?.latency?.totalMs ?? totalMs)
        };
        return send(200, presentTurn({ ...result, latency }));
      }
      return send(404, denied("Ruta no disponible."));
    } catch (error) {
      if (!response.headersSent) {
        const status = error.status || 500;
        send(status, {
          ...denied(error.status ? error.message : "No he podido completar la consulta local."),
          ...(error.code ? { codigo: error.code } : {})
        });
      }
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
