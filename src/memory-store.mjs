import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createReceipt, transitionReceipt } from "./receipts.mjs";

const FILE = "memoria.json";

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

async function load(file) {
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    if (!data || data.version !== 1 || !Array.isArray(data.memories) || !Array.isArray(data.receipts)) {
      throw new Error("Archivo de memoria no válido");
    }
    return {
      version: 1,
      memories: data.memories.map(normalizeMemory),
      receipts: data.receipts.map(normalizeReceipt)
    };
  } catch (error) {
    if (error?.code === "ENOENT") return emptyState();
    throw error;
  }
}

function tokens(text) {
  return text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
}

export async function openMemory(dir, options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const nextId = options.nextId ?? (() => randomUUID());
  const file = path.join(dir, FILE);
  await mkdir(dir, { recursive: true });
  let state = await load(file);

  function receipt(accion, estado, recuerdoId, detalle) {
    return createReceipt({ id: nextId(), accion, estado, recuerdoId, detalle, fecha: now() });
  }

  async function commit(next) {
    const persist = options.persist ?? (async (value) => {
      await writeFile(file, JSON.stringify(value, null, 2) + "\n", "utf8");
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

  return {
    file,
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
    async remember(value, origen = "conversacion") {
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
    async correct(id, value) {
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
    async correctMatching(previous, value) {
      const matches = active().filter(item => item.valor.includes(previous));
      if (matches.length !== 1) {
        const detalle = matches.length === 0
          ? "Ningún recuerdo activo contiene ese texto"
          : "Hay varios recuerdos; indica el identificador";
        return { memory: null, receipt: transitionReceipt(receipt("corregir", "solicitada", null, previous), "fallida", { detalle }) };
      }
      return this.correct(matches[0].id, value);
    },
    async forget(id) {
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
        historial: [...current.historial, { version: current.version + 1, valor: current.valor, fecha: pending.fecha, cambio: "borrado" }]
      };
      const confirmed = transitionReceipt(pending, "confirmada", { detalle: current.valor });
      return save(state.memories.map(item => item.id === id ? memory : item), pending, confirmed);
    }
  };
}
