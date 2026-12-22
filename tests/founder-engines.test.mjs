import test from "node:test";
import assert from "node:assert/strict";
import { createDirectorTurn, startFounderDirectorServer, PROTOCOL } from "../src/founder-director.mjs";
import { observeFounderEngines } from "../src/founder-engines.mjs";
import { EXPERIMENTAL_QLORA_ENGINE_ID } from "../src/master/dynamic-engine-registry.mjs";
import { listOllamaTags } from "../src/ollama-client.mjs";

const credential = "a".repeat(64);
const input = { protocol: PROTOCOL, text: "Revisa mis prioridades", context: "Proyecto sintético", history: [] };
const fake = {
  kind: "ollama",
  model: "qwen3.5:4b",
  endpoint: "http://127.0.0.1:11434",
  async complete() { return "Propongo revisar la evidencia."; }
};

function tagsFetch(models) {
  return async (url, options) => {
    assert.equal(url, "http://127.0.0.1:11434/api/tags");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    return {
      ok: true,
      json: async () => ({ models })
    };
  };
}

async function withDirector(options, run) {
  const server = await startFounderDirectorServer({ credential, port: 0, provider: fake, ...options });
  const url = "http://127.0.0.1:" + server.address().port;
  const headers = { authorization: "Bearer " + credential, "content-type": "application/json" };
  try {
    await run({ url, headers, server });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("detecta modelos instalados reales y cruza el registro RTX 5060", async () => {
  const observation = await observeFounderEngines({
    now: () => new Date("2026-12-22T11:00:00.000Z"),
    fetchImpl: tagsFetch([
      {
        name: "qwen3.5:4b",
        size: 3300000000,
        modified_at: "2026-12-20T10:00:00.000Z",
        digest: "sha256:daily"
      },
      {
        name: "llama3.2-vision:latest",
        size: 7800000000,
        modified_at: "2026-12-18T10:00:00.000Z",
        digest: "sha256:vision"
      },
      {
        name: EXPERIMENTAL_QLORA_ENGINE_ID,
        size: 3400000000,
        modified_at: "2026-12-19T10:00:00.000Z",
        digest: "sha256:qlora"
      }
    ])
  });

  assert.equal(observation.ollama_status, "AVAILABLE");
  assert.equal(observation.observed_at, "2026-12-22T11:00:00.000Z");
  assert.equal(observation.active_engine, "qwen3.5:4b");
  assert.equal(observation.vram_ceiling_gb, 7.5);
  assert.equal(observation.installed_models.length, 3);
  assert.equal(observation.quarantine.engine_id, EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.equal(observation.quarantine.status, "experimental");
  assert.equal(observation.quarantine.promotion_eligible, false);
  assert.equal(observation.quarantine.verdict, "NO-GO");
  assert.equal(observation.quarantine.production_traffic, false);

  const daily = observation.engines.find((engine) => engine.engine_id === "qwen3.5:4b");
  assert.equal(daily.installed, true);
  assert.equal(daily.installed_size_bytes, 3300000000);
  assert.equal(daily.installed_modified_at, "2026-12-20T10:00:00.000Z");
  assert.equal(daily.rtx_5060_compatible, true);

  const vision = observation.engines.find((engine) => engine.engine_id === "llama3.2-vision:latest");
  assert.equal(vision.installed, true);
  assert.equal(vision.rtx_5060_compatible, false);

  const qlora = observation.engines.find((engine) => engine.engine_id === EXPERIMENTAL_QLORA_ENGINE_ID);
  assert.equal(qlora.installed, true);
  assert.equal(qlora.status, "experimental");
  assert.equal(qlora.promotion_eligible, false);
  assert.notEqual(observation.active_engine, EXPERIMENTAL_QLORA_ENGINE_ID);
});

test("Ollama caído falla cerrado sin inventar modelos", async () => {
  const observation = await observeFounderEngines({
    fetchImpl: async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
    }
  });
  assert.equal(observation.ollama_status, "UNAVAILABLE");
  assert.deepEqual(observation.installed_models, []);
  assert.equal(observation.active_engine, null);
  assert.equal(observation.engines.every((engine) => engine.installed === false), true);
  assert.equal(observation.engines.every((engine) => engine.installed_size_bytes === null), true);
});

test("respuesta Ollama inválida también falla cerrado", async () => {
  await assert.rejects(
    () => listOllamaTags({
      fetchImpl: async () => ({ ok: true, json: async () => ({ unexpected: true }) })
    }),
    /lista de modelos/
  );
  const observation = await observeFounderEngines({
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) })
  });
  assert.equal(observation.ollama_status, "UNAVAILABLE");
  assert.deepEqual(observation.installed_models, []);
});

test("GET /founder/engines y health autenticados exponen observación real", async () => {
  await withDirector({
    fetchImpl: tagsFetch([{
      name: "qwen3.5:4b",
      size: 111,
      modified_at: "2026-12-21T00:00:00.000Z",
      digest: "sha256:ok"
    }])
  }, async ({ url, headers }) => {
    assert.equal((await fetch(url + "/founder/engines")).status, 401);
    assert.equal((await fetch(url + "/founder/health")).status, 401);
    assert.equal((await fetch(url + "/founder/engines", {
      headers: { ...headers, origin: "https://other.invalid" }
    })).status, 403);
    assert.equal((await fetch(url + "/founder/health", {
      headers: { ...headers, origin: "https://other.invalid" }
    })).status, 403);

    const enginesRes = await fetch(url + "/founder/engines", { headers });
    assert.equal(enginesRes.status, 200);
    const engines = await enginesRes.json();
    assert.equal(engines.ok, true);
    assert.equal(engines.protocol, PROTOCOL);
    assert.equal(engines.scope, "founder-director");
    assert.equal(engines.ollama_status, "AVAILABLE");
    assert.equal(engines.active_engine, "qwen3.5:4b");
    assert.equal(typeof engines.observed_at, "string");
    assert.equal(engines.observed_at.endsWith("Z"), true);
    assert.equal(engines.installed_models[0].name, "qwen3.5:4b");
    assert.equal(engines.quarantine.verdict, "NO-GO");

    const healthRes = await fetch(url + "/founder/health", { headers });
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.protocol, PROTOCOL);
    assert.equal(health.scope, "founder-director");
    assert.equal(health.ollama_status, "AVAILABLE");
    assert.equal(health.active_engine, "qwen3.5:4b");
    assert.equal(health.installed_count, 1);
    assert.equal(health.quarantine.status, "experimental");
    assert.equal(Object.hasOwn(health, "engines"), false);
  });
});

test("HTTP con Ollama unreachable no inventa instalados y conserva el turno", async () => {
  await withDirector({
    fetchImpl: async () => {
      throw new Error("unreachable");
    }
  }, async ({ url, headers }) => {
    const engines = await (await fetch(url + "/founder/engines", { headers })).json();
    assert.equal(engines.ollama_status, "UNAVAILABLE");
    assert.deepEqual(engines.installed_models, []);
    assert.equal(engines.active_engine, null);

    const health = await (await fetch(url + "/founder/health", { headers })).json();
    assert.equal(health.ollama_status, "UNAVAILABLE");
    assert.equal(health.installed_count, 0);
    assert.equal(health.active_engine, null);

    assert.equal((await fetch(url + "/memoria", { headers })).status, 404);
    assert.equal((await fetch(url + "/sesion", { headers })).status, 404);
    assert.equal((await fetch(url + "/conversar", {
      method: "POST",
      headers,
      body: JSON.stringify({ texto: "recuerda" })
    })).status, 404);

    const turn = await fetch(url + "/founder/turn", {
      method: "POST",
      headers,
      body: JSON.stringify(input)
    });
    assert.equal(turn.status, 200);
    assert.deepEqual(await turn.json(), {
      ok: true,
      protocol: PROTOCOL,
      source: "KORT_LOCAL",
      model: "qwen3.5:4b",
      reply: "Propongo revisar la evidencia.",
      authoritative: false
    });
  });
});

test("el canal Director sigue rechazando proveedor experimental", () => {
  assert.throws(() => createDirectorTurn({ provider: { ...fake, model: EXPERIMENTAL_QLORA_ENGINE_ID } }));
});
