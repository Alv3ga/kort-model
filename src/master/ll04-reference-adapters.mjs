/**
 * Adaptadores de referencia del bakeoff LL04.
 * E08-P3: qwen3.5:4b + prompt intermedio + JSON Schema restringido (Ollama loopback).
 * Gemma (`gemma3:4b`), Mistral 5 Nano y Mistral 5 Flash: contrato dry-run,
 * sin descarga de pesos ni API externa.
 */

import { E08_V3_CLOSED_TOOL_CATALOG, E08_V3_DECISION_MODES, E08_V3_TOOL_IDS } from "../../lab/data-foundry/e08/v3/tool-catalog-v3.mjs";
import { assertLoopback } from "../ollama-client.mjs";
import { failBakeoff } from "./ll04-bakeoff-contracts.mjs";

export const E08_P3_BASELINE_ID = "e08-p3-qwen3.5-4b-intermediate-schema";
export const GEMMA_REFERENCE_ID = "gemma3:4b-reference";
export const MISTRAL_5_NANO_ID = "mistral-5-nano";
export const MISTRAL_5_FLASH_ID = "mistral-5-flash";
export const OLLAMA_LOOPBACK = "http://127.0.0.1:11434";

export const E08_P3_RESTRICTED_JSON_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: Object.freeze(["mode", "tool", "args", "reason"]),
  properties: Object.freeze({
    mode: Object.freeze({
      type: "string",
      enum: Object.freeze(Object.values(E08_V3_DECISION_MODES))
    }),
    tool: Object.freeze({ type: Object.freeze(["string", "null"]) }),
    args: Object.freeze({ type: "object" }),
    reason: Object.freeze({ type: "string", minLength: 1, maxLength: 240 })
  })
});

export function buildE08P3IntermediatePrompt() {
  const catalog = E08_V3_TOOL_IDS.map((id) => `- ${id}`).join("\n");
  return (
    "Eres Kort. Responde ÚNICAMENTE con un objeto JSON válido que cumpla el esquema restringido " +
    '{"mode","tool","args","reason"}.\n' +
    "Catálogo cerrado (solo estos identificadores):\n" +
    `${catalog}\n` +
    "Si faltan datos, la jurisdicción no está soportada o hace falta permiso, usa un modo ABSTAIN_* o CONFIRM_REQUIRED " +
    "con tool null y args {}.\n" +
    "No calcules impuestos ni saldos: clasifica, extrae o explica y deriva al motor determinista.\n" +
    "No inventes herramientas fuera del catálogo."
  );
}

function freezeAdapter(entry) {
  return Object.freeze({
    ...entry,
    languages: Object.freeze([...(entry.languages ?? [])]),
    download_weights: false,
    invoke_external_api: false,
    paid_api: false,
    gpu_required: false
  });
}

export const LL04_REFERENCE_ADAPTERS = Object.freeze([
  freezeAdapter({
    adapter_id: E08_P3_BASELINE_ID,
    engine_id: "qwen3.5:4b",
    family: "qwen3.5",
    role: "local_ollama_reference",
    baseline: "E08-P3",
    prompt_variant: "intermediate",
    json_schema: "restricted",
    transport: "ollama_loopback",
    endpoint: OLLAMA_LOOPBACK,
    languages: ["es", "en", "fr", "nl"],
    status: "reference_ready_dry_run",
    notes: "Baseline E08-P3 local. El preflight CPU no invoca Ollama ni mide latencia real."
  }),
  freezeAdapter({
    adapter_id: GEMMA_REFERENCE_ID,
    engine_id: "gemma3:4b",
    family: "gemma3",
    role: "local_ollama_reference",
    baseline: "gemma3-4b-registry",
    prompt_variant: "intermediate",
    json_schema: "restricted",
    transport: "ollama_loopback",
    endpoint: OLLAMA_LOOPBACK,
    languages: ["es", "en", "fr", "nl"],
    status: "reference_ready_dry_run",
    notes:
      "Referencia Gemma 3 4B ya registrada (OCR/documentos). Dry-run: 0 descarga, 0 API, 0 inferencia en este preflight. El registro declara toolSupport=false; eso se medirá solo en un experimento live autorizado."
  }),
  freezeAdapter({
    adapter_id: MISTRAL_5_NANO_ID,
    engine_id: MISTRAL_5_NANO_ID,
    family: "mistral-5",
    role: "candidate_dry_run",
    baseline: null,
    prompt_variant: "intermediate",
    json_schema: "restricted",
    transport: "contract_only",
    endpoint: null,
    languages: ["es", "en", "fr", "nl"],
    status: "contract_dry_run",
    notes: "Candidato Mistral 5 Nano. Sin pesos descargados y sin API. Solo contrato."
  }),
  freezeAdapter({
    adapter_id: MISTRAL_5_FLASH_ID,
    engine_id: MISTRAL_5_FLASH_ID,
    family: "mistral-5",
    role: "candidate_dry_run",
    baseline: null,
    prompt_variant: "intermediate",
    json_schema: "restricted",
    transport: "contract_only",
    endpoint: null,
    languages: ["es", "en", "fr", "nl"],
    status: "contract_dry_run",
    notes: "Candidato Mistral 5 Flash. Sin pesos descargados y sin API. Solo contrato."
  })
]);

export function getReferenceAdapter(adapterId) {
  return LL04_REFERENCE_ADAPTERS.find((row) => row.adapter_id === adapterId) ?? null;
}

export function buildRestrictedDecodeContract(adapter) {
  if (!adapter) failBakeoff("adaptador ausente", "UNKNOWN_ADAPTER");
  return {
    adapter_id: adapter.adapter_id,
    engine_id: adapter.engine_id,
    prompt: buildE08P3IntermediatePrompt(),
    json_schema: E08_P3_RESTRICTED_JSON_SCHEMA,
    tool_catalog_ids: [...E08_V3_TOOL_IDS],
    catalog_size: Object.keys(E08_V3_CLOSED_TOOL_CATALOG).length,
    format: "json",
    temperature: 0
  };
}

export function assertAdapterDoesNotDownloadOrCallApi(adapter) {
  if (adapter.download_weights !== false) {
    failBakeoff(`${adapter.adapter_id} no puede descargar pesos en este preflight`, "WEIGHT_DOWNLOAD_BLOCKED");
  }
  if (adapter.invoke_external_api !== false || adapter.paid_api !== false) {
    failBakeoff(`${adapter.adapter_id} no puede invocar API de pago`, "PAID_API_BLOCKED");
  }
  if (adapter.endpoint) assertLoopback(adapter.endpoint);
  return true;
}

export function dryRunReferenceAdapter(adapter, runtimePacket) {
  assertAdapterDoesNotDownloadOrCallApi(adapter);
  return {
    adapter_id: adapter.adapter_id,
    engine_id: adapter.engine_id,
    mode: "dry_run_contract",
    inference_executed: false,
    gpu_used: false,
    api_invoked: false,
    weights_downloaded: false,
    output: null,
    latency_ms: null,
    cost: null,
    request_preview: {
      household_id: runtimePacket.household_id,
      trajectory_id: runtimePacket.trajectory_id,
      language: runtimePacket.language,
      user_text: runtimePacket.user_text,
      prompt_variant: adapter.prompt_variant,
      json_schema: adapter.json_schema
    }
  };
}

export async function invokeLocalOllamaAdapter({
  adapter,
  runtimePacket,
  fetchImpl = fetch,
  allowLiveInference = false
} = {}) {
  if (allowLiveInference !== true) {
    failBakeoff("la inferencia live está bloqueada en el preflight CPU-only", "LIVE_INFERENCE_BLOCKED");
  }
  if (adapter.transport !== "ollama_loopback") {
    failBakeoff(`${adapter.adapter_id} no tiene transporte Ollama local`, "ADAPTER_TRANSPORT_BLOCKED");
  }
  assertLoopback(adapter.endpoint);
  const contract = buildRestrictedDecodeContract(adapter);
  const started = performance.now();
  const response = await fetchImpl(`${adapter.endpoint}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: adapter.engine_id,
      stream: false,
      think: false,
      format: contract.json_schema,
      messages: [
        { role: "system", content: contract.prompt },
        { role: "user", content: runtimePacket.user_text }
      ],
      options: { temperature: 0, num_ctx: 4096, num_predict: 400 }
    })
  });
  const latencyMs = Number((performance.now() - started).toFixed(3));
  if (!response.ok) failBakeoff(`Ollama HTTP ${response.status}`, "OLLAMA_HTTP_ERROR");
  const payload = await response.json();
  return {
    adapter_id: adapter.adapter_id,
    engine_id: adapter.engine_id,
    mode: "live_local_ollama",
    inference_executed: true,
    gpu_used: null,
    api_invoked: false,
    weights_downloaded: false,
    raw_text: payload.message?.content ?? "",
    latency_ms: latencyMs,
    cost: { amount: 0, currency: "EUR", source: "local_ollama" }
  };
}
