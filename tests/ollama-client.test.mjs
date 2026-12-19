import test from "node:test";
import assert from "node:assert/strict";
import { assertLoopback, ollamaChat } from "../src/ollama-client.mjs";

test("rechaza cualquier destino que no sea el loopback de Ollama", () => {
  assert.equal(assertLoopback("http://127.0.0.1:11434"), "http://127.0.0.1:11434");
  assert.throws(() => assertLoopback("http://localhost:11434"), /127\.0\.0\.1/);
  assert.throws(() => assertLoopback("https://api.openai.com/v1"), /127\.0\.0\.1/);
  assert.throws(() => assertLoopback("http://127.0.0.1:11435"), /127\.0\.0\.1/);
});

test("pide el chat local sin razonamiento y devuelve solo el texto", async () => {
  let body;
  let url;
  const text = await ollamaChat({
    model: "qwen3.5:4b",
    messages: [{ role: "user", content: "hola" }],
    fetchImpl: async (target, options) => {
      url = target;
      body = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({ message: { content: "  hola  " } })
      };
    }
  });
  assert.equal(url, "http://127.0.0.1:11434/api/chat");
  assert.equal(body.model, "qwen3.5:4b");
  assert.equal(body.think, false);
  assert.equal(body.keep_alive, "5m");
  assert.equal(body.stream, false);
  assert.equal(text, "hola");
});
