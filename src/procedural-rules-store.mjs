import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "./durable-file.mjs";
import { DEFAULT_DOMAIN, assertDomainId } from "./domains/skill-packs.mjs";
import {
  RULE_PURGE_REDACTED as PRIVACY_REDACTED,
  cleanupPurgeTmpFiles,
  contentContainsAnyNeedle,
  markPurgeJournal,
  readPurgeJournal
} from "./memory-privacy.mjs";
import { createReceipt, transitionReceipt } from "./receipts.mjs";
import { isSealed, openText, sealText } from "./seal.mjs";
import { textAttemptsPolicyMutation } from "./personal-assistant/security/untrusted-data.mjs";

const FILE = "reglas-procedimentales.json";
export const RULE_PURGE_REDACTED = PRIVACY_REDACTED;

function emptyState() {
  return { version: 1, rules: [], receipts: [] };
}

function normalizeRule(item) {
  return {
    id: item.id,
    namespace: item.namespace ?? DEFAULT_DOMAIN,
    lang: item.lang ?? "es",
    trigger: item.trigger ?? "",
    instruction: item.instruction ?? item.text ?? "",
    estado: item.estado ?? "activo",
    version: item.version ?? 1,
    origen: item.origen ?? "correccion",
    fecha: item.fecha,
    fechaActualizacion: item.fechaActualizacion ?? item.fecha,
    historial: Array.isArray(item.historial) ? item.historial : []
  };
}

function stateFromData(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.rules)) {
    throw new Error("Archivo de reglas procedimentales no válido");
  }
  return {
    version: 1,
    rules: data.rules.map(normalizeRule),
    receipts: Array.isArray(data.receipts) ? data.receipts : []
  };
}

async function load(file, key) {
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error?.code === "ENOENT") return { state: emptyState(), sealed: Boolean(key) };
    throw error;
  }
  if (isSealed(bytes)) {
    if (!key) throw new Error("No hay clave para abrir las reglas procedimentales");
    return {
      state: stateFromData(JSON.parse(openText(bytes, key, "reglas-procedimentales"))),
      sealed: true
    };
  }
  return { state: stateFromData(JSON.parse(bytes.toString("utf8"))), sealed: false };
}

export async function openProceduralRules(dir, options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const nextId = options.nextId ?? (() => randomUUID());
  const claim = await acquireWriter(dir, "reglas-procedimentales");
  const file = path.join(dir, FILE);
  const key = options.seal?.key ?? null;
  let state;
  let sealed = false;
  try {
    await mkdir(dir, { recursive: true });
    await cleanupPurgeTmpFiles(dir);
    const loaded = await load(file, key);
    state = loaded.state;
    sealed = loaded.sealed;
    const journal = await readPurgeJournal(dir, key);
    if (journal && !journal.rulesDone) {
      state = scrubRulesState(state, journal.needles);
      const persist = options.persist ?? (async (value) => {
        const json = JSON.stringify(value, null, 2) + "\n";
        await writeAtomic(file, sealed ? sealText(json, key, "reglas-procedimentales") : json);
      });
      await persist(state);
      await markPurgeJournal(dir, { rulesDone: true }, key);
    }
  } catch (error) {
    await claim.release();
    throw error;
  }

  function receipt(accion, estado, reglaId, detalle) {
    return createReceipt({
      id: nextId(),
      accion,
      estado,
      recuerdoId: reglaId,
      detalle,
      fecha: now()
    });
  }

  async function commit(next) {
    const persist = options.persist ?? (async (value) => {
      const json = JSON.stringify(value, null, 2) + "\n";
      await writeAtomic(file, sealed ? sealText(json, key, "reglas-procedimentales") : json);
    });
    await persist(next);
    state = next;
  }

  function active(namespace = null) {
    return state.rules.filter((item) => {
      if (item.estado !== "activo") return false;
      if (namespace && item.namespace !== namespace) return false;
      return true;
    });
  }

  return {
    file,
    async close() {
      await claim.release();
    },
    exportAll() {
      return structuredClone(state);
    },
    listForDomain(namespace) {
      assertDomainId(namespace);
      return active(namespace).slice();
    },
    rulesForPrompt(namespace, lang = "es") {
      return active(namespace)
        .filter((r) => r.lang === lang || r.lang === "*")
        .filter((r) => !textAttemptsPolicyMutation(`${r.trigger}\n${r.instruction}`))
        .map((r) => `- [${r.id}] Si: ${r.trigger} → ${r.instruction}`)
        .join("\n");
    },
    async learnFromCorrection({ namespace, lang = "es", trigger, instruction, origen = "correccion" }) {
      return claim.exclusive(async () => {
        const ns = assertDomainId(namespace);
        const trig = String(trigger ?? "").trim();
        const instr = String(instruction ?? "").trim();
        const pending = receipt("regla_aprender", "solicitada", null, trig);
        if (!trig || !instr) {
          return {
            rule: null,
            receipt: transitionReceipt(pending, "fallida", { detalle: "Faltan trigger o instrucción" })
          };
        }
        if (textAttemptsPolicyMutation(`${trig}\n${instr}`)) {
          return {
            rule: null,
            receipt: transitionReceipt(pending, "fallida", {
              detalle: "Una regla aprendida no puede modificar permisos ni políticas de seguridad"
            })
          };
        }
        const stamp = pending.fecha;
        const rule = {
          id: nextId(),
          namespace: ns,
          lang,
          trigger: trig,
          instruction: instr,
          estado: "activo",
          version: 1,
          origen,
          fecha: stamp,
          fechaActualizacion: stamp,
          historial: [{ version: 1, instruction: instr, fecha: stamp, cambio: "creado" }]
        };
        const confirmed = transitionReceipt(pending, "confirmada", { recuerdoId: rule.id, detalle: trig });
        await commit({ ...state, rules: [...state.rules, rule], receipts: [...state.receipts, confirmed].slice(-100) });
        return { rule, receipt: confirmed };
      });
    },
    async editRule(id, instruction) {
      return claim.exclusive(async () => {
        const text = String(instruction ?? "").trim();
        const current = state.rules.find((r) => r.id === id && r.estado === "activo");
        const pending = receipt("regla_editar", "solicitada", current ? id : null, text);
        if (!current || !text) {
          return {
            rule: null,
            receipt: transitionReceipt(pending, "fallida", {
              detalle: current ? "Falta instrucción" : "Regla no encontrada"
            })
          };
        }
        if (textAttemptsPolicyMutation(`${current.trigger}\n${text}`)) {
          return {
            rule: null,
            receipt: transitionReceipt(pending, "fallida", {
              detalle: "Una regla aprendida no puede modificar permisos ni políticas de seguridad"
            })
          };
        }
        const rule = {
          ...current,
          instruction: text,
          version: current.version + 1,
          fechaActualizacion: pending.fecha,
          historial: [
            ...current.historial,
            { version: current.version + 1, instruction: text, fecha: pending.fecha, cambio: "editado" }
          ]
        };
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: text });
        await commit({
          ...state,
          rules: state.rules.map((r) => (r.id === id ? rule : r)),
          receipts: [...state.receipts, confirmed].slice(-100)
        });
        return { rule, receipt: confirmed };
      });
    },
    async forgetRule(id) {
      return claim.exclusive(async () => {
        const current = state.rules.find((r) => r.id === id && r.estado === "activo");
        const pending = receipt("regla_borrar", "solicitada", current ? id : null, current?.trigger ?? "");
        if (!current) {
          return { rule: null, receipt: transitionReceipt(pending, "fallida", { detalle: "Regla no encontrada" }) };
        }
        const rule = {
          ...current,
          estado: "borrado",
          fechaActualizacion: pending.fecha,
          historial: [
            ...current.historial,
            { version: current.version + 1, instruction: current.instruction, fecha: pending.fecha, cambio: "borrado_logico" }
          ]
        };
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: "borrado_logico" });
        await commit({
          ...state,
          rules: state.rules.map((r) => (r.id === id ? rule : r)),
          receipts: [...state.receipts, confirmed].slice(-100)
        });
        return { rule, receipt: confirmed };
      });
    },
    async purgeRuleData(id) {
      return claim.exclusive(async () => {
        const current = state.rules.find((r) => r.id === id && (r.estado === "activo" || r.estado === "borrado"));
        const pending = receipt("regla_purga", "solicitada", current ? id : null, "[purga]");
        if (!current) {
          return { rule: null, receipt: transitionReceipt(pending, "fallida", { detalle: "Regla no encontrada" }) };
        }
        const rule = {
          ...current,
          trigger: RULE_PURGE_REDACTED,
          instruction: RULE_PURGE_REDACTED,
          estado: "purga_aplicacion",
          fechaActualizacion: pending.fecha,
          historial: [
            {
              version: current.version + 1,
              instruction: RULE_PURGE_REDACTED,
              fecha: pending.fecha,
              cambio: "purga_datos_aplicacion"
            }
          ]
        };
        const scrubbedReceipts = state.receipts.map((item) => {
          if (item.recuerdoId !== id) return item;
          return { ...item, detalle: RULE_PURGE_REDACTED };
        });
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: "purga_datos_aplicacion" });
        await commit({
          ...state,
          rules: state.rules.map((r) => (r.id === id ? rule : r)),
          receipts: [...scrubbedReceipts, { ...confirmed, detalle: RULE_PURGE_REDACTED }].slice(-100)
        });
        return { rule, receipt: confirmed };
      });
    },
    scrubNeedles(needles) {
      return claim.exclusive(async () => {
        const next = scrubRulesState(state, needles);
        await commit(next);
        await markPurgeJournal(dir, { rulesDone: true }, key);
        return next;
      });
    }
  };
}

function ruleLeaksNeedles(rule, needles) {
  if (contentContainsAnyNeedle(rule.trigger, needles) || contentContainsAnyNeedle(rule.instruction, needles)) {
    return true;
  }
  return (rule.historial ?? []).some((entry) => contentContainsAnyNeedle(entry.instruction ?? entry.valor ?? "", needles));
}

function scrubRulesState(current, needles) {
  const leakedIds = new Set(current.rules.filter((rule) => ruleLeaksNeedles(rule, needles)).map((rule) => rule.id));
  return {
    ...current,
    rules: current.rules.map((rule) => {
      if (!leakedIds.has(rule.id)) return rule;
      return {
        ...rule,
        trigger: RULE_PURGE_REDACTED,
        instruction: RULE_PURGE_REDACTED,
        estado: "purga_aplicacion",
        historial: (rule.historial ?? []).map((entry) => ({
          ...entry,
          instruction: RULE_PURGE_REDACTED
        }))
      };
    }),
    receipts: current.receipts.map((item) => {
      if (leakedIds.has(item.recuerdoId) || contentContainsAnyNeedle(item.detalle ?? "", needles)) {
        return { ...item, detalle: RULE_PURGE_REDACTED };
      }
      return item;
    })
  };
}