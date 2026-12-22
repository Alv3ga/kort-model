export const MIN_MEMORY_ID_PREFIX_LENGTH = 8;

const QUOTED_REF = /^[«"'](.+)[»"']$/u;

export function parseQuotedMemoryRef(token) {
  const trimmed = String(token ?? "").trim();
  const quoted = trimmed.match(QUOTED_REF);
  return quoted ? quoted[1].trim() : null;
}

function activeMemories(memories, { includeForgotten = false, includePurged = false } = {}) {
  return memories.filter((item) => {
    if (item.estado === "activo") return true;
    if (includeForgotten && item.estado === "borrado") return true;
    if (includePurged && item.estado === "purga_aplicacion") return true;
    return false;
  });
}

/**
 * Resuelve referencia de borrado/purga: UUID completo, prefijo único de id (≥8) o texto único entre comillas.
 * @returns {{ id: string } | { id: null, detalle: string }}
 */
export function resolveMemoryReference(ref, memories, options = {}) {
  const raw = String(ref ?? "").trim();
  if (!raw) {
    return { id: null, detalle: "Falta el identificador o texto del recuerdo" };
  }

  const quoted = parseQuotedMemoryRef(raw);
  if (quoted) {
    const pool = activeMemories(memories, {
      includeForgotten: options.allowForgotten,
      includePurged: options.allowPurged,
    });
    const matches = pool.filter((item) => item.valor.includes(quoted));
    if (matches.length === 0) {
      return { id: null, detalle: "Ningún recuerdo activo contiene ese texto" };
    }
    if (matches.length > 1) {
      return { id: null, detalle: "Hay varios recuerdos; indica el identificador" };
    }
    return { id: matches[0].id };
  }

  const exact = memories.find((item) => item.id === raw);
  if (exact) {
    const allowed =
      exact.estado === "activo"
      || (options.allowForgotten && exact.estado === "borrado")
      || (options.allowPurged && exact.estado === "purga_aplicacion");
    if (!allowed) {
      return { id: null, detalle: "No existe ese recuerdo en el estado esperado" };
    }
    return { id: exact.id };
  }

  if (raw.length < MIN_MEMORY_ID_PREFIX_LENGTH) {
    return {
      id: null,
      detalle: `El prefijo de identificador debe tener al menos ${MIN_MEMORY_ID_PREFIX_LENGTH} caracteres`,
    };
  }

  const prefixMatches = activeMemories(memories, {
    includeForgotten: options.allowForgotten,
    includePurged: false,
  }).filter((item) => item.id.startsWith(raw));

  if (prefixMatches.length === 0) {
    return { id: null, detalle: "No existe ese recuerdo activo" };
  }
  if (prefixMatches.length > 1) {
    return { id: null, detalle: "Prefijo de identificador ambiguo; indica más caracteres o el id completo" };
  }
  return { id: prefixMatches[0].id };
}