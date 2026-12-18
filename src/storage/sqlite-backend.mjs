/**
 * Carga opcional de node:sqlite (Node 22+ / experimental).
 * En CI Node 20 se usa fallback JSON con BM25 en memoria (misma semántica de tests).
 */

/** @returns {Promise<{ DatabaseSync: typeof import('node:sqlite').DatabaseSync } | null>} */
export async function loadNodeSqlite() {
  try {
    const mod = await import("node:sqlite");
    if (mod?.DatabaseSync) return { DatabaseSync: mod.DatabaseSync };
  } catch {
    /* fallback */
  }
  return null;
}

export async function isNodeSqliteAvailable() {
  return (await loadNodeSqlite()) !== null;
}