import http from "node:http";

export function presentTurn(result) {
  return {
    texto: result.text,
    recibo: result.receipt,
    modelo: result.modelUsed,
    fallo: result.failed
  };
}

export function startConversationServer({ host = "127.0.0.1", port = 8794, handle }) {
  if (host !== "127.0.0.1") throw new Error("El servidor de conversación solo escucha en 127.0.0.1");
  const server = http.createServer(async (request, response) => {
    const send = (status, body) => {
      const data = Buffer.from(JSON.stringify(body));
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "content-length": String(data.length)
      });
      response.end(data);
    };
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/salud") return send(200, { ok: true });
      if (request.method === "GET" && url.pathname === "/memoria") return send(200, await handle.exportMemory());
      if (request.method === "POST" && url.pathname === "/conversar") {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 8000) return send(413, { fallo: true, texto: "Mensaje demasiado largo.", recibo: null, modelo: false });
          chunks.push(chunk);
        }
        let payload;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        } catch {
          return send(400, { fallo: true, texto: "JSON no válido.", recibo: null, modelo: false });
        }
        if (!payload || typeof payload.texto !== "string" || !payload.texto.trim()) {
          return send(400, { fallo: true, texto: "Falta el texto.", recibo: null, modelo: false });
        }
        return send(200, presentTurn(await handle.turn(payload.texto)));
      }
      return send(404, { fallo: true, texto: "Ruta no disponible.", recibo: null, modelo: false });
    } catch (error) {
      if (!response.headersSent) {
        send(500, { fallo: true, texto: "No he podido completar la consulta local.", recibo: null, modelo: false, detalle: error.message });
      }
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
