import { createServer } from "node:http";
import { createHash } from "node:crypto";

export const MOCK_VERSION = "0.0.0-kort-lab-mock";
export const MOCK_MODEL = "kort-lab-mock:latest";
export const MOCK_LABEL = "MOCK LOOPBACK — prueba de arnés/CI; NO es una evaluación física de ningún modelo";

function shortHash(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

export function mockAnswer(messages) {
  const lastUser = [...messages].reverse().find(m => m.role === "user")?.content ?? "";
  const turn = messages.filter(m => m.role === "user").length;
  return `[${MOCK_LABEL}] Respuesta sintética determinista ${shortHash(JSON.stringify(messages))} (turno ${turn}). Entrada: «${lastUser}». Propuesta sin ejecutar: indico la acción y los permisos necesarios.`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, payload) {
  if (res.destroyed) return;
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body);
}

/**
 * Deterministic Ollama stand-in on 127.0.0.1 for harness tests.
 * `behavior(request)` may return { type: "ok" | "delay" | "http" | "empty" |
 * "invalid_json" | "drop" | "think" | "thinking_field" | "length" |
 * "repeat_abort" | "thinking_exhausted", ... }.
 */
export async function startMockOllama({
  models = [MOCK_MODEL],
  behavior = () => ({ type: "ok" }),
  port = 0,
  // Overriding the version is only for tests of the scorer's acceptance path;
  // the CLI `--mock` always reports MOCK_VERSION and is classified harness_ci_mock.
  version = MOCK_VERSION,
  // Mimic qwen3 / qwen3.5 on Ollama >= 0.9: thinking is on unless think===false.
  thinkingByDefault = false
} = {}) {
  const requests = [];
  const timers = new Set();
  let current = behavior;

  const server = createServer(async (req, res) => {
    const raw = await readBody(req);
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = { unparsable: raw };
    }
    const record = { method: req.method, path: req.url, body };
    requests.push(record);

    if (req.method === "GET" && req.url === "/api/version") return send(res, 200, { version });
    if (req.method === "GET" && req.url === "/api/tags") {
      return send(res, 200, {
        models: models.map(name => ({
          name,
          model: name,
          digest: "sha256:" + createHash("sha256").update(name).digest("hex"),
          size: 0,
          details: { format: "mock", family: "mock", parameter_size: "0B", quantization_level: "none" }
        }))
      });
    }
    if (req.method === "GET" && req.url === "/api/ps") {
      return send(res, 200, { models: models.map(name => ({ name, model: name, size: 0, size_vram: 0 })) });
    }
    if (req.method !== "POST" || !["/api/chat", "/api/generate"].includes(req.url)) {
      return send(res, 404, { error: "not found" });
    }
    if (!models.includes(body?.model)) return send(res, 404, { error: `model '${body?.model}' not found` });
    if (req.url === "/api/generate") return send(res, 200, { model: body.model, done: true, done_reason: "load", response: "" });

    const messages = Array.isArray(body.messages) ? body.messages : [];
    let plan = current({ ...record, messages }) ?? { type: "ok" };
    if (thinkingByDefault && body.think !== false && plan.type === "ok") {
      plan = { type: "thinking_exhausted" };
    }
    const content = plan.content ?? mockAnswer(messages);
    const reply = (extra = {}, text = content) =>
      send(res, 200, {
        model: body.model,
        created_at: "2026-01-01T00:00:00Z",
        message: { role: "assistant", content: text, ...extra.message },
        done: true,
        done_reason: extra.doneReason ?? "stop",
        total_duration: 2_000_000,
        load_duration: 0,
        prompt_eval_count: messages.length * 10,
        prompt_eval_duration: 500_000,
        eval_count: 40,
        eval_duration: 1_000_000
      });

    switch (plan.type) {
      case "delay": {
        const timer = setTimeout(() => {
          timers.delete(timer);
          reply();
        }, plan.ms ?? 1000);
        timers.add(timer);
        return;
      }
      case "http":
        return send(res, plan.status ?? 500, { error: plan.error ?? "mock failure" });
      case "repeat_abort":
        return send(res, 500, { error: "prediction aborted, token repeat limit reached" });
      case "empty":
        return reply({}, "   ");
      case "invalid_json":
        res.writeHead(200, { "content-type": "application/json" });
        return res.end("{not json");
      case "drop":
        return req.socket.destroy();
      case "think":
        return reply({}, `<think>razonamiento interno de arnés</think>\n${content}`);
      case "thinking_field":
        return reply({ message: { thinking: "razonamiento en campo separado" } });
      case "thinking_exhausted":
        return reply(
          {
            doneReason: "length",
            message: { thinking: plan.thinking ?? "razonamiento que agota num_predict sin emitir respuesta final" }
          },
          ""
        );
      case "length":
        return reply({ doneReason: "length" });
      default:
        return reply();
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const { port: boundPort } = server.address();
  return {
    url: `http://127.0.0.1:${boundPort}`,
    port: boundPort,
    requests,
    setBehavior(next) {
      current = next;
    },
    async close() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(() => resolve()));
    }
  };
}
