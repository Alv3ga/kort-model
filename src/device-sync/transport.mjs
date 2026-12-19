import http from "node:http";
import { LOOPBACK_HOSTS, MAX_ENVELOPE_BYTES } from "./constants.mjs";

function ipv4Octets(host) {
  const parts = String(host).split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.includes(host);
}

export function isIsolatedLanHost(host) {
  const oct = ipv4Octets(host);
  if (!oct) return false;
  if (oct[0] === 10) return true;
  if (oct[0] === 192 && oct[1] === 168) return true;
  if (oct[0] === 172 && oct[1] >= 16 && oct[1] <= 31) return true;
  return false;
}

/**
 * Enlace estricto: loopback por defecto. LAN RFC1918 solo con allowIsolatedLan.
 * Nunca 0.0.0.0, direcciones públicas ni exposición a Internet.
 */
export function assertIsolatedBindHost(host, { allowIsolatedLan = false } = {}) {
  if (typeof host !== "string" || !host) {
    throw new Error("Host de enlace no válido");
  }
  if (host === "0.0.0.0" || host === "::" || host === "*") {
    throw new Error("El enlace de dispositivos no puede escuchar en todas las interfaces");
  }
  if (isLoopbackHost(host)) return host;
  if (allowIsolatedLan && isIsolatedLanHost(host)) return host;
  throw new Error("Enlace de dispositivos solo en loopback o LAN aislada explícita");
}

export function createMemoryBus() {
  /** @type {Map<string, (from: string, message: object) => Promise<object>|object>} */
  const handlers = new Map();
  let connected = true;
  /** @type {object[]} */
  const held = [];

  return {
    register(deviceId, handler) {
      handlers.set(deviceId, handler);
    },
    unregister(deviceId) {
      handlers.delete(deviceId);
    },
    cut() {
      connected = false;
    },
    restore() {
      connected = true;
    },
    isConnected() {
      return connected;
    },
    heldCount() {
      return held.length;
    },
    async deliver(from, to, message) {
      const encoded = JSON.stringify(message);
      if (Buffer.byteLength(encoded) > MAX_ENVELOPE_BYTES) {
        throw new Error("Sobre demasiado grande");
      }
      if (!connected) {
        held.push({ from, to, message });
        const err = new Error("network-cut");
        err.code = "NETWORK_CUT";
        throw err;
      }
      const handler = handlers.get(to);
      if (!handler) {
        const err = new Error("peer-unreachable");
        err.code = "PEER_UNREACHABLE";
        throw err;
      }
      return handler(from, structuredClone(message));
    }
  };
}

function readJsonBody(request, limit = MAX_ENVELOPE_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Cuerpo demasiado grande"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("JSON no válido"));
      }
    });
    request.on("error", reject);
  });
}

/**
 * Servidor HTTP de laboratorio: solo loopback (o LAN aislada explícita).
 * No se arranca por defecto; las pruebas usan el bus en memoria.
 */
export function startLoopbackDeviceServer({
  host = "127.0.0.1",
  port = 0,
  allowIsolatedLan = false,
  onMessage
} = {}) {
  assertIsolatedBindHost(host, { allowIsolatedLan });
  if (typeof onMessage !== "function") {
    throw new Error("onMessage requerido");
  }
  const server = http.createServer(async (request, response) => {
    try {
      if (request.method !== "POST" || request.url !== "/device-sync/v1") {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "not-found" }));
        return;
      }
      const body = await readJsonBody(request);
      const result = await onMessage(body.from, body.message);
      const payload = JSON.stringify({ ok: true, result: result ?? null });
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(payload)
      });
      response.end(payload);
    } catch (err) {
      const payload = JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : "error"
      });
      response.writeHead(400, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(payload)
      });
      response.end(payload);
    }
  });
  return new Promise((resolve, reject) => {
    server.listen(port, host, () => resolve(server));
    server.on("error", reject);
  });
}
