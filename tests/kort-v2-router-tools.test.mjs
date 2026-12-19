import test from "node:test";
import assert from "node:assert/strict";
import { routeToTier, pickModelForTier } from "../src/model-router.mjs";
import { stripThinkingBlocks, ollamaChat } from "../src/ollama-client.mjs";
import {
  invokeRegisteredTool,
  registerTool,
  validateJsonSchema
} from "../src/tool-registry.mjs";

test("enrutamiento tier 0 para recuerda y tier 2 para consultas complejas", () => {
  assert.equal(routeToTier("recuerda mis llaves").tier, 0);
  assert.equal(routeToTier("analiza la arquitectura modular de Kort").tier, 2);
  assert.equal(pickModelForTier(1), "qwen3.5:4b");
  assert.equal(pickModelForTier(2), "qwen3.5:4b");
});

test("normaliza bloques redacted_thinking", () => {
  const raw = "<think>secreto</think>\nRespuesta visible";
  assert.equal(stripThinkingBlocks(raw), "Respuesta visible");
});

test("tool registry valida esquema y bloquea herramientas no allowlist", async () => {
  assert.throws(() => validateJsonSchema({ type: "object", required: ["x"], properties: { x: { type: "string" } } }, {}));
  registerTool({
    name: "custom.blocked.mutation",
    inputSchema: { type: "object", properties: {} },
    readOnly: false
  });
  await assert.rejects(
    () => invokeRegisteredTool("custom.blocked.mutation", {}),
    /fail-closed/
  );
  const ok = await invokeRegisteredTool("gmail.read", {});
  assert.equal(ok.receipt.sha256.length, 64);
});

test("streaming opcional con mock loopback", async () => {
  const chunks = [
    '{"message":{"content":"Hola"},"done":false}\n',
    '{"message":{"content":" mundo"},"done":true}\n'
  ];
  let i = 0;
  const fetchImpl = async () => ({
    ok: true,
    body: {
      getReader() {
        return {
          async read() {
            if (i >= chunks.length) return { done: true, value: undefined };
            const value = new TextEncoder().encode(chunks[i++]);
            return { done: false, value };
          }
        };
      }
    }
  });
  const text = await ollamaChat({
    model: "qwen3.5:4b",
    messages: [{ role: "user", content: "hola" }],
    stream: true,
    fetchImpl
  });
  assert.equal(text, "Hola mundo");
});