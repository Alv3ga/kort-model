import { createHash } from "node:crypto";
import { READ_ONLY_ALLOWLIST, normalizeActionName, isReadOnlyAllowlisted } from "./personal-assistant/security/action-receipt.mjs";

/**
 * Registro declarativo de herramientas (contrato compatible con MCP).
 * Fail-closed: solo herramientas en READ_ONLY_ALLOWLIST o registro explícito local.
 */

const registry = new Map();

function schemaTypeOk(schema, value) {
  if (!schema || schema.type === undefined) return true;
  const t = schema.type;
  if (t === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    const props = schema.properties ?? {};
    const required = schema.required ?? [];
    for (const key of required) {
      if (!(key in value)) return false;
      if (!schemaTypeOk(props[key], value[key])) return false;
    }
    for (const [key, sub] of Object.entries(props)) {
      if (key in value && !schemaTypeOk(sub, value[key])) return false;
    }
    return true;
  }
  if (t === "array") {
    if (!Array.isArray(value)) return false;
    return value.every((item) => schemaTypeOk(schema.items ?? {}, item));
  }
  if (t === "string") return typeof value === "string";
  if (t === "number") return typeof value === "number" && Number.isFinite(value);
  if (t === "integer") return Number.isInteger(value);
  if (t === "boolean") return typeof value === "boolean";
  return true;
}

export function validateJsonSchema(schema, value) {
  if (!schema || typeof schema !== "object") throw new Error("Esquema JSON inválido");
  if (!schemaTypeOk(schema, value)) throw new Error("Argumentos no cumplen el esquema");
  return true;
}

export function registerTool(definition) {
  const name = normalizeActionName(definition.name);
  registry.set(name, {
    name,
    description: definition.description ?? "",
    inputSchema: definition.inputSchema ?? { type: "object", properties: {} },
    readOnly: definition.readOnly !== false,
    handler: definition.handler ?? null
  });
  return name;
}

export function listRegisteredTools() {
  return [...registry.values()].map(({ name, description, inputSchema, readOnly }) => ({
    name,
    description,
    inputSchema,
    readOnly
  }));
}

export function toolCallReceipt(toolName, args) {
  const name = normalizeActionName(toolName);
  const payload = { tool: name, args };
  const sha256 = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return { ...payload, sha256, at: new Date().toISOString() };
}

/**
 * Invoca herramienta con puerta fail-closed.
 */
export async function invokeRegisteredTool(toolName, args = {}, options = {}) {
  const name = normalizeActionName(toolName);
  const entry = registry.get(name);
  if (!entry) {
    throw new Error(`Herramienta no registrada (fail-closed): ${name}`);
  }
  validateJsonSchema(entry.inputSchema, args);
  const allowExternal = options.allowReadOnlyAllowlist !== false;
  const inAllowlist = isReadOnlyAllowlisted(name);
  const localOnly = name.startsWith("memory.") || name.startsWith("founder.") || name.startsWith("finance.");
  if (!inAllowlist && !localOnly) {
    throw new Error(`Herramienta bloqueada por política fail-closed: ${name}`);
  }
  if (inAllowlist && !allowExternal) {
    throw new Error(`Herramienta no autorizada en este contexto: ${name}`);
  }
  const receipt = toolCallReceipt(name, args);
  if (!entry.handler) {
    return { ok: true, receipt, result: { stub: true, tool: name } };
  }
  const result = await entry.handler(args, options);
  return { ok: true, receipt, result };
}

export function seedDefaultTools() {
  for (const action of READ_ONLY_ALLOWLIST) {
    registerTool({
      name: action,
      description: `Herramienta allowlist: ${action}`,
      inputSchema: { type: "object", properties: {} },
      readOnly: true
    });
  }
  registerTool({
    name: "memory.read",
    description: "Lee recuerdos del dominio activo",
    inputSchema: { type: "object", properties: { limit: { type: "integer" } } },
    readOnly: true
  });
  registerTool({
    name: "memory.write",
    description: "Escribe recuerdos en el dominio activo",
    inputSchema: {
      type: "object",
      required: ["value"],
      properties: { value: { type: "string" } }
    },
    readOnly: false
  });
}

seedDefaultTools();