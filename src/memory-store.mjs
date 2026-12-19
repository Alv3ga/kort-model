import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "./durable-file.mjs";
import { DEFAULT_DOMAIN, assertDomainId, canReadNamespace } from "./domains/skill-packs.mjs";
import { resolveMemoryReference } from "./memory-reference.mjs";
import {
  MEMORY_PURGE_REDACTED,
  beginPurgeJournal,
  cleanupPurgeTmpFiles,
  collectMemoryNeedles,
  contentContainsAnyNeedle,
  markPurgeJournal,
  readPurgeJournal,
  storePresence,
  uniqueNeedles
} from "./memory-privacy.mjs";
import { createReceipt, transitionReceipt } from "./receipts.mjs";
import { isSealed, openText, sealText } from "./seal.mjs";

const FILE = "memoria.json";
export { MEMORY_PURGE_REDACTED };
export { DELETION_LEVELS, FORENSIC_LIMITATION } from "./memory-privacy.mjs";

function emptyState() {
  return { version: 1, memories: [], receipts: [] };
}

function normalizeHistory(entry) {
  return {
    version: entry.version,
    valor: entry.valor ?? entry.value,
    fecha: entry.fecha ?? entry.at,
    cambio: entry.cambio ?? entry.change
  };
}

function normalizeMemory(item) {
  if (!item || typeof item !== "object") throw new Error("Recuerdo no válido");
  const fecha = item.fecha ?? item.createdAt;
  return {
    id: item.id,
    origen: item.origen ?? item.origin,
    fecha,
    fechaActualizacion: item.fechaActualizacion ?? item.updatedAt ?? fecha,
    valor: item.valor ?? item.value,
    estado: item.estado ?? item.status,
    version: item.version,
    namespace: item.namespace ?? DEFAULT_DOMAIN,
    lang: item.lang ?? "es",
    validFrom: item.validFrom ?? fecha,
    validTo: item.validTo ?? null,
    historial: Array.isArray(item.historial) ? item.historial.map(normalizeHistory) : (item.history ?? []).map(normalizeHistory)
  };
}

function isVigentAt(item, atIso) {
  if (item.validTo && item.validTo <= atIso) return false;
  if (item.validFrom && item.validFrom > atIso) return false;
  return true;
}

function filterByNamespace(items, query) {
  const activeDomain = query.namespace ?? DEFAULT_DOMAIN;
  const grants = query.crossNamespaceGrants ?? [];
  return items.filter((item) =>
    canReadNamespace(activeDomain, item.namespace, { grants }));
}

function normalizeReceipt(item) {
  if (item?.accion && item?.estado && item?.fecha) return item;
  return createReceipt({
    id: item.id,
    accion: item.accion ?? item.action,
    estado: item.estado ?? item.status,
    recuerdoId: item.recuerdoId ?? item.memoryId ?? null,
    detalle: item.detalle ?? item.detail ?? "",
    fecha: item.fecha ?? item.at
  });
}

function stateFromData(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.memories) || !Array.isArray(data.receipts)) {
    throw new Error("Archivo de memoria no válido");
  }
  return {
    version: 1,
    memories: data.memories.map(normalizeMemory),
    receipts: data.receipts.map(normalizeReceipt)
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
    if (!key) throw new Error("No hay clave para abrir la memoria");
    return { state: stateFromData(JSON.parse(openText(bytes, key, "memoria"))), sealed: true };
  }
  return { state: stateFromData(JSON.parse(bytes.toString("utf8"))), sealed: false };
}

function tokens(text) {
  return text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
}

export async function openMemory(dir, options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const nextId = options.nextId ?? (() => randomUUID());
  const claim = await acquireWriter(dir, "memoria");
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
    if (journal && !journal.memoryDone) {
      state = applyApplicationPurge(state, journal.memoryId, now());
      const persist = options.persist ?? (async (value) => {
        const json = JSON.stringify(value, null, 2) + "\n";
        await writeAtomic(file, sealed ? sealText(json, key, "memoria") : json);
      });
      await persist(state);
      await markPurgeJournal(dir, { memoryDone: true }, key);
    }
  } catch (error) {
    await claim.release();
    throw error;
  }

  function receipt(accion, estado, recuerdoId, detalle) {
    return createReceipt({ id: nextId(), accion, estado, recuerdoId, detalle, fecha: now() });
  }

  async function commit(next) {
    const persist = options.persist ?? (async (value) => {
      const json = JSON.stringify(value, null, 2) + "\n";
      await writeAtomic(file, sealed ? sealText(json, key, "memoria") : json);
    });
    await persist(next);
    state = next;
  }

  const clock = options.at ?? now;

  function active(scope = {}) {
    const atIso = scope.at ?? clock();
    return filterByNamespace(
      state.memories.filter((item) => item.estado === "activo" && isVigentAt(item, atIso)),
      scope
    );
  }

  function activeIncludingExpired(scope = {}) {
    return filterByNamespace(
      state.memories.filter((item) => item.estado === "activo"),
      scope
    );
  }

  function vigentActiveRaw(atIso = clock()) {
    return state.memories.filter((item) => item.estado === "activo" && isVigentAt(item, atIso));
  }

  async function save(nextMemories, pending, confirmed) {
    try {
      await commit({
        ...state,
        memories: nextMemories,
        receipts: [...state.receipts, confirmed].slice(-100)
      });
    } catch (error) {
      return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: error.message }) };
    }
    return { memory: nextMemories.find(item => item.id === confirmed.recuerdoId) ?? null, receipt: confirmed };
  }

  function guarded(work) {
    return claim.exclusive(work);
  }

  return {
    file,
    async close() {
      await claim.release();
    },
    list(scope = {}) {
      return active(scope).slice().sort((a, b) => b.fechaActualizacion.localeCompare(a.fechaActualizacion));
    },
    hiddenByIsolation(scope = {}) {
      const atIso = scope.at ?? clock();
      const all = vigentActiveRaw(atIso);
      const visible = filterByNamespace(all, scope);
      return Math.max(0, all.length - visible.length);
    },
    listAt(atIso, scope = {}) {
      return active({ ...scope, at: atIso }).slice().sort((a, b) => b.fechaActualizacion.localeCompare(a.fechaActualizacion));
    },
    history(id) {
      const item = state.memories.find((m) => m.id === id);
      if (!item) return null;
      return structuredClone(item);
    },
    inspectPurgeTarget(id) {
      const current = state.memories.find((item) =>
        item.id === id && (item.estado === "activo" || item.estado === "borrado" || item.estado === "purga_aplicacion")
      );
      if (!current) return null;
      return {
        id: current.id,
        estado: current.estado,
        needles: collectMemoryNeedles(current, state.receipts)
      };
    },
    exportAll() {
      return structuredClone(state);
    },
    relevant(text, limit = 4, scope = {}) {
      const query = new Set(tokens(text));
      return active(scope)
        .map(item => ({
          item,
          score: tokens(item.valor).reduce((total, word) => total + (query.has(word) ? 1 : 0), 0)
        }))
        .filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score || b.item.fechaActualizacion.localeCompare(a.item.fechaActualizacion))
        .slice(0, limit)
        .map(entry => entry.item);
    },
    remember(value, origen = "conversacion", meta = {}) {
      return guarded(() => this.rememberNow(value, origen, meta));
    },
    correct(id, value) {
      return guarded(() => this.correctNow(id, value));
    },
    correctMatching(previous, value) {
      return guarded(() => this.correctMatchingNow(previous, value));
    },
    forget(id) {
      return guarded(() => this.forgetNow(id));
    },
    resolveMemoryRef(ref, options = {}) {
      return resolveMemoryReference(ref, state.memories, {
        allowForgotten: false,
        allowPurged: false,
        ...options,
      });
    },
    forgetRef(ref) {
      return guarded(async () => {
        const resolved = resolveMemoryReference(ref, state.memories, { allowForgotten: false });
        if (!resolved.id) {
          const pending = receipt("borrar", "solicitada", null, String(ref));
          return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: resolved.detalle }) };
        }
        return this.forgetNow(resolved.id);
      });
    },
    purgeData(id) {
      return guarded(() => this.purgeDataNow(id));
    },
    purgeDataRef(ref) {
      return guarded(async () => {
        const resolved = resolveMemoryReference(ref, state.memories, {
          allowForgotten: true,
          allowPurged: false,
        });
        if (!resolved.id) {
          const pending = receipt("purga_datos_aplicacion", "solicitada", null, MEMORY_PURGE_REDACTED);
          return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: resolved.detalle }) };
        }
        return this.purgeDataNow(resolved.id);
      });
    },
    async expireNow(id, validTo) {
      const current = state.memories.find((item) => item.id === id && item.estado === "activo");
      const pending = receipt("expirar", "solicitada", current ? id : null, validTo ?? "");
      if (!current || !validTo) {
        return {
          memory: null,
          receipt: transitionReceipt(pending, "fallida", {
            detalle: current ? "Falta validTo" : "No existe ese recuerdo activo"
          })
        };
      }
      const memory = {
        ...current,
        validTo,
        fechaActualizacion: pending.fecha,
        version: current.version + 1,
        historial: [
          ...current.historial,
          { version: current.version + 1, valor: current.valor, fecha: pending.fecha, cambio: `expirado:${validTo}` }
        ]
      };
      const confirmed = transitionReceipt(pending, "confirmada", { detalle: validTo });
      return save(state.memories.map((item) => (item.id === id ? memory : item)), pending, confirmed);
    },
    expire(id, validTo) {
      return guarded(() => this.expireNow(id, validTo));
    },
    async rememberNow(value, origen = "conversacion", meta = {}) {
      const text = value.trim();
      const pending = receipt("guardar", "solicitada", null, text);
      if (!text) return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: "Falta el texto del recuerdo" }) };
      const stamp = pending.fecha;
      const namespace = assertDomainId(meta.namespace ?? DEFAULT_DOMAIN);
      const memory = {
        id: nextId(),
        origen,
        fecha: stamp,
        fechaActualizacion: stamp,
        valor: text,
        estado: "activo",
        version: 1,
        namespace,
        lang: meta.lang ?? "es",
        validFrom: meta.validFrom ?? stamp,
        validTo: meta.validTo ?? null,
        historial: [{ version: 1, valor: text, fecha: stamp, cambio: "creado" }]
      };
      const confirmed = transitionReceipt(pending, "confirmada", { recuerdoId: memory.id, detalle: text });
      return save([...state.memories, memory], pending, confirmed);
    },
    async correctNow(id, value) {
      const text = value.trim();
      const current = state.memories.find(item => item.id === id && item.estado === "activo");
      const pending = receipt("corregir", "solicitada", current ? id : null, text);
      if (!current || !text) {
        return {
          memory: null,
          receipt: transitionReceipt(pending, "fallida", { detalle: current ? "Falta el texto" : "No existe ese recuerdo activo" })
        };
      }
      const memory = {
        ...current,
        valor: text,
        fechaActualizacion: pending.fecha,
        version: current.version + 1,
        historial: [...current.historial, { version: current.version + 1, valor: text, fecha: pending.fecha, cambio: "corregido" }]
      };
      const confirmed = transitionReceipt(pending, "confirmada", { detalle: text });
      return save(state.memories.map(item => item.id === id ? memory : item), pending, confirmed);
    },
    async correctMatchingNow(previous, value, scope = {}) {
      const matches = active(scope).filter(item => item.valor.includes(previous));
      if (matches.length !== 1) {
        const detalle = matches.length === 0
          ? "Ningún recuerdo activo contiene ese texto"
          : "Hay varios recuerdos; indica el identificador";
        return { memory: null, receipt: transitionReceipt(receipt("corregir", "solicitada", null, previous), "fallida", { detalle }) };
      }
      return this.correctNow(matches[0].id, value);
    },
    async forgetNow(id) {
      const current = state.memories.find(item => item.id === id && item.estado === "activo");
      const pending = receipt("borrar", "solicitada", current ? id : null, current?.valor ?? "");
      if (!current) {
        return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: "No existe ese recuerdo activo" }) };
      }
      const memory = {
        ...current,
        estado: "borrado",
        fechaActualizacion: pending.fecha,
        version: current.version + 1,
        historial: [...current.historial, { version: current.version + 1, valor: current.valor, fecha: pending.fecha, cambio: "borrado_logico" }]
      };
      const confirmed = transitionReceipt(pending, "confirmada", {
        detalle: "borrado_logico: tombstone; el valor permanece en historial y recibos previos"
      });
      return save(state.memories.map(item => item.id === id ? memory : item), pending, confirmed);
    },
    /**
     * Purga de datos de la aplicación: elimina el contenido actual, versiones anteriores y recibos
     * asociados. No equivale a destrucción forense a nivel de bloques físicos del disco ni del SO.
     */
    async purgeDataNow(id) {
      const current = state.memories.find(item =>
        item.id === id && (item.estado === "activo" || item.estado === "borrado" || item.estado === "purga_aplicacion")
      );
      const pending = receipt("purga_datos_aplicacion", "solicitada", current ? id : null, MEMORY_PURGE_REDACTED);
      if (!current) {
        return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: "No existe ese recuerdo" }) };
      }
      const existingJournal = await readPurgeJournal(dir, key);
      if (existingJournal && existingJournal.memoryId !== id && !(existingJournal.memoryDone && existingJournal.sessionDone && existingJournal.rulesDone)) {
        return {
          memory: null,
          receipt: transitionReceipt(pending, "fallida", {
            detalle: "Hay una purga incompleta pendiente de recuperación"
          })
        };
      }
      const needles = uniqueNeedles(
        collectMemoryNeedles(current, state.receipts).concat(
          existingJournal?.memoryId === id ? existingJournal.needles : []
        )
      );
      const presence = await storePresence(dir);
      try {
        await beginPurgeJournal(dir, {
          memoryId: id,
          needles,
          key,
          rulesPresent: presence.rulesPresent,
          sessionPresent: presence.sessionPresent
        });
      } catch (error) {
        return {
          memory: null,
          receipt: transitionReceipt(pending, "fallida", { detalle: error.message }),
          purgedNeedles: [],
          purgedMemoryId: id
        };
      }
      const nextState = applyApplicationPurge(state, id, pending.fecha, pending, nextId);
      try {
        await commit(nextState);
        await markPurgeJournal(dir, { memoryDone: true }, key);
      } catch (error) {
        return {
          memory: null,
          receipt: transitionReceipt(pending, "fallida", { detalle: error.message }),
          purgedNeedles: needles,
          purgedMemoryId: id
        };
      }
      const memory = state.memories.find((item) => item.id === id) ?? null;
      const confirmed = state.receipts.at(-1);
      return {
        memory,
        receipt: confirmed,
        purgedContent: needles[0] ?? MEMORY_PURGE_REDACTED,
        purgedNeedles: needles,
        purgedMemoryId: id,
        deletionLevel: "purga_datos_aplicacion"
      };
    },
  };
}

function scrubReceipts(receipts, id, needles) {
  return receipts.map((item) => {
    const linked = item.recuerdoId === id;
    const leaked = contentContainsAnyNeedle(item.detalle ?? "", needles);
    if (!linked && !leaked) return item;
    return { ...item, detalle: MEMORY_PURGE_REDACTED };
  });
}

function applyApplicationPurge(currentState, id, stamp, pending = null, nextId = null) {
  const current = currentState.memories.find((item) => item.id === id);
  if (!current) return currentState;
  const needles = collectMemoryNeedles(current, currentState.receipts);
  const memory = {
    ...current,
    valor: MEMORY_PURGE_REDACTED,
    estado: "purga_aplicacion",
    fechaActualizacion: stamp,
    version: current.estado === "purga_aplicacion" ? current.version : current.version + 1,
    historial: current.historial.map((entry) => ({
      ...entry,
      valor: MEMORY_PURGE_REDACTED,
      cambio: String(entry.cambio ?? "").startsWith("purga_aplicacion")
        ? entry.cambio
        : `purga_aplicacion:${entry.cambio ?? "desconocido"}`
    }))
  };
  const confirmed = pending && nextId
    ? transitionReceipt(pending, "confirmada", {
      detalle: "purga_datos_aplicacion: contenido eliminado en almacén local; no destrucción forense SSD/OS"
    })
    : null;
  const receipts = scrubReceipts(currentState.receipts, id, needles);
  return {
    ...currentState,
    memories: currentState.memories.map((item) => (item.id === id ? memory : item)),
    receipts: (confirmed ? [...receipts, confirmed] : receipts).slice(-100)
  };
}
