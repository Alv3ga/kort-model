import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "./durable-file.mjs";
import { resolveMemoryReference } from "./memory-reference.mjs";
import { createReceipt, transitionReceipt } from "./receipts.mjs";
import { isSealed, openText, sealText } from "./seal.mjs";

const FILE = "memoria.json";
export const MEMORY_PURGE_REDACTED = "[purga-datos-aplicacion]";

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
  return {
    id: item.id,
    origen: item.origen ?? item.origin,
    fecha: item.fecha ?? item.createdAt,
    fechaActualizacion: item.fechaActualizacion ?? item.updatedAt ?? item.fecha ?? item.createdAt,
    valor: item.valor ?? item.value,
    estado: item.estado ?? item.status,
    version: item.version,
    historial: Array.isArray(item.historial) ? item.historial.map(normalizeHistory) : (item.history ?? []).map(normalizeHistory)
  };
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
    const loaded = await load(file, key);
    state = loaded.state;
    sealed = loaded.sealed;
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

  function active() {
    return state.memories.filter(item => item.estado === "activo");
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
    list() {
      return active().slice().sort((a, b) => b.fechaActualizacion.localeCompare(a.fechaActualizacion));
    },
    exportAll() {
      return structuredClone(state);
    },
    relevant(text, limit = 4) {
      const query = new Set(tokens(text));
      return active()
        .map(item => ({
          item,
          score: tokens(item.valor).reduce((total, word) => total + (query.has(word) ? 1 : 0), 0)
        }))
        .filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score || b.item.fechaActualizacion.localeCompare(a.item.fechaActualizacion))
        .slice(0, limit)
        .map(entry => entry.item);
    },
    remember(value, origen = "conversacion") {
      return guarded(() => this.rememberNow(value, origen));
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
    async rememberNow(value, origen = "conversacion") {
      const text = value.trim();
      const pending = receipt("guardar", "solicitada", null, text);
      if (!text) return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: "Falta el texto del recuerdo" }) };
      const stamp = pending.fecha;
      const memory = {
        id: nextId(),
        origen,
        fecha: stamp,
        fechaActualizacion: stamp,
        valor: text,
        estado: "activo",
        version: 1,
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
    async correctMatchingNow(previous, value) {
      const matches = active().filter(item => item.valor.includes(previous));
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
     * Purga de datos de la aplicación: elimina el contenido del recuerdo en memoria, historial y recibos;
     * no equivale a destrucción forense a nivel de bloques físicos del disco ni del SO.
     */
    async purgeDataNow(id) {
      const current = state.memories.find(item => item.id === id && (item.estado === "activo" || item.estado === "borrado"));
      const pending = receipt("purga_datos_aplicacion", "solicitada", current ? id : null, MEMORY_PURGE_REDACTED);
      if (!current) {
        return { memory: null, receipt: transitionReceipt(pending, "fallida", { detalle: "No existe ese recuerdo" }) };
      }
      const originalValor = current.valor;
      const memory = {
        ...current,
        valor: MEMORY_PURGE_REDACTED,
        estado: "purga_aplicacion",
        fechaActualizacion: pending.fecha,
        version: current.version + 1,
        historial: current.historial.map((entry) => ({
          ...entry,
          valor: MEMORY_PURGE_REDACTED,
          cambio: entry.cambio === "purga_aplicacion" ? entry.cambio : `purga_aplicacion:${entry.cambio}`,
        })),
      };
      const scrubbedReceipts = state.receipts.map((item) => {
        if (item.recuerdoId !== id) return item;
        return {
          ...item,
          detalle: MEMORY_PURGE_REDACTED,
        };
      });
      const confirmed = transitionReceipt(pending, "confirmada", {
        detalle: "purga_datos_aplicacion: contenido eliminado en almacén local; no destrucción forense SSD/OS",
      });
      try {
        await commit({
          ...state,
          memories: state.memories.map((item) => (item.id === id ? memory : item)),
          receipts: [...scrubbedReceipts, confirmed].slice(-100),
        });
      } catch (error) {
        return {
          memory: null,
          receipt: transitionReceipt(pending, "fallida", { detalle: error.message }),
        };
      }
      return { memory, receipt: confirmed, purgedContent: originalValor, purgedMemoryId: id };
    },
  };
}
