import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadNodeSqlite } from "../storage/sqlite-backend.mjs";
import { createMemoryBm25Index } from "./bm25-memory.mjs";
import { indexPathKey, pathIsUnderPrefix } from "./path-security.mjs";

const FTS_DDL = `
CREATE TABLE IF NOT EXISTS rag_chunks (
  id TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  file_path TEXT NOT NULL,
  lang TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 1,
  section TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS rag_fts USING fts5(
  body,
  namespace UNINDEXED,
  file_path UNINDEXED,
  lang UNINDEXED,
  chunk_id UNINDEXED,
  page UNINDEXED,
  section UNINDEXED,
  tokenize='unicode61'
);
CREATE TABLE IF NOT EXISTS rag_vectors (
  chunk_id TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  file_path TEXT NOT NULL,
  lang TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 1,
  section TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  vector_json TEXT NOT NULL
);
`;

/** FTS: conserva letras Unicode (fr/nl) y dígitos; elimina solo puntuación. */
export function sanitizeFtsQuery(q) {
  return String(q)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/[^\p{L}\p{N}]+/gu, ""))
    .filter((w) => w.length > 1)
    .join(" ");
}

const FTS_STOPWORDS = new Set([
  "que", "qué", "cual", "cuál", "cuando", "cuándo", "cuanto", "cuánto", "cuantos", "cuántos",
  "como", "cómo", "donde", "dónde", "quien", "quién", "el", "la", "los", "las", "un", "una",
  "de", "del", "en", "por", "para", "con", "sin", "es", "son", "esta", "está", "este", "mi",
  "mis", "me", "se", "su", "al", "lo", "le", "the", "what", "when", "how", "is", "are", "of", "to", "in", "for"
]);

function buildFtsOrFallbackQuery(q) {
  const tokens = sanitizeFtsQuery(q)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !FTS_STOPWORDS.has(w.toLowerCase()));
  if (tokens.length < 2) return null;
  return [...new Set(tokens)].join(" OR ");
}

async function loadVectorsJson(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const data = JSON.parse(raw);
    if (!Array.isArray(data.vectors)) return [];
    return data.vectors;
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function saveVectorsJson(filePath, rows) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify({ version: 1, vectors: rows }, null, 2) + "\n", "utf8");
}

export async function createHybridFtsIndex(options = {}) {
  const dbPath = options.dbPath ?? ":memory:";
  const vectorsJsonPath =
    options.vectorsJsonPath === null
      ? null
      : options.vectorsJsonPath ??
        (dbPath !== ":memory:" ? `${dbPath.replace(/\.sqlite$/i, "")}-vectors.json` : null);
  const sqlite = await loadNodeSqlite();
  const memory = createMemoryBm25Index();

  if (!sqlite) {
    let vectorRows = [];
    if (vectorsJsonPath) {
      vectorRows = await loadVectorsJson(vectorsJsonPath);
    }
    return {
      backend: "memory-bm25",
      async ingestChunk(chunk) {
        memory.addDoc({
          id: chunk.id,
          namespace: chunk.namespace,
          file: chunk.filePath,
          lang: chunk.lang,
          page: chunk.page ?? 1,
          section: chunk.section ?? "",
          text: chunk.body
        });
      },
      searchBm25(query, opts = {}) {
        return memory.searchBm25(query, opts).map((r) => ({
          chunkId: r.id,
          namespace: r.doc.namespace,
          filePath: r.doc.file,
          lang: r.doc.lang,
          page: r.doc.page,
          section: r.doc.section,
          body: r.doc.text,
          bm25Score: r.score
        }));
      },
      async persistVector(chunkId, meta, vector) {
        vectorRows = vectorRows.filter((row) => row.chunkId !== chunkId);
        vectorRows.push({
          chunkId,
          namespace: meta.namespace,
          filePath: meta.filePath,
          lang: meta.lang,
          page: meta.page,
          section: meta.section,
          body: meta.body,
          vector
        });
        if (vectorsJsonPath) await saveVectorsJson(vectorsJsonPath, vectorRows);
      },
      async loadPersistedVectors() {
        return vectorRows.map((row) => ({
          chunkId: row.chunkId,
          meta: {
            namespace: row.namespace,
            filePath: row.filePath,
            lang: row.lang,
            page: row.page,
            section: row.section,
            body: row.body
          },
          vector: row.vector
        }));
      },
      listDocs() {
        return this.exportChunks();
      },
      exportChunks() {
        return memory.listDocs().map((doc) => ({
          id: doc.id,
          namespace: doc.namespace,
          filePath: doc.file,
          lang: doc.lang,
          page: doc.page,
          section: doc.section,
          body: doc.text
        }));
      },
      async exportVectors() {
        return this.loadPersistedVectors();
      },
      async restoreVectors(rows = []) {
        vectorRows = [];
        for (const row of rows) {
          await this.persistVector(row.chunkId, row.meta ?? row, row.vector);
        }
      },
      removeByFile(filePath) {
        const removed = memory.removeByFile(filePath);
        vectorRows = vectorRows.filter((row) => indexPathKey(row.filePath) !== indexPathKey(filePath));
        return removed;
      },
      async deleteByFilePath(filePath) {
        const removed = this.removeByFile(filePath);
        if (vectorsJsonPath) await saveVectorsJson(vectorsJsonPath, vectorRows);
        return removed;
      },
      removeByPrefix(prefix) {
        const removed = memory.removeByPrefix(prefix);
        vectorRows = vectorRows.filter((row) => !pathIsUnderPrefix(row.filePath, prefix));
        return removed;
      },
      close() {}
    };
  }

  if (dbPath !== ":memory:") {
    await mkdir(path.dirname(dbPath), { recursive: true });
  }
  const db = new sqlite.DatabaseSync(dbPath);
  db.exec(FTS_DDL);

  return {
    backend: "sqlite-fts5",
    db,
    async ingestChunk(chunk) {
      const insert = db.prepare(
        "INSERT OR REPLACE INTO rag_chunks(id, namespace, file_path, lang, page, section, body) VALUES (?, ?, ?, ?, ?, ?, ?)"
      );
      insert.run(chunk.id, chunk.namespace, chunk.filePath, chunk.lang, chunk.page ?? 1, chunk.section ?? "", chunk.body);
      db.prepare("DELETE FROM rag_fts WHERE chunk_id = ?").run(chunk.id);
      db.prepare(
        "INSERT INTO rag_fts(body, namespace, file_path, lang, chunk_id, page, section) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).run(chunk.body, chunk.namespace, chunk.filePath, chunk.lang, chunk.id, chunk.page ?? 1, chunk.section ?? "");
      memory.addDoc({
        id: chunk.id,
        namespace: chunk.namespace,
        file: chunk.filePath,
        lang: chunk.lang,
        page: chunk.page ?? 1,
        section: chunk.section ?? "",
        text: chunk.body
      });
    },
    searchBm25(query, { namespace, limit = 10 } = {}) {
      const runMatch = (ftsExpr) => {
        if (!ftsExpr) return [];
        return namespace
          ? db
              .prepare(
                `SELECT rag_fts.chunk_id AS chunkId, rag_fts.namespace, rag_fts.file_path AS filePath,
                  rag_fts.lang, rag_fts.page, rag_fts.section, rag_fts.body,
                  bm25(rag_fts) AS bm25Score
                 FROM rag_fts WHERE rag_fts MATCH ? AND namespace = ?
                 ORDER BY bm25Score LIMIT ?`
              )
              .all(ftsExpr, namespace, limit)
          : db
              .prepare(
                `SELECT rag_fts.chunk_id AS chunkId, rag_fts.namespace, rag_fts.file_path AS filePath,
                  rag_fts.lang, rag_fts.page, rag_fts.section, rag_fts.body,
                  bm25(rag_fts) AS bm25Score
                 FROM rag_fts WHERE rag_fts MATCH ?
                 ORDER BY bm25Score LIMIT ?`
              )
              .all(ftsExpr, limit);
      };
      let rows = runMatch(sanitizeFtsQuery(query));
      if (rows.length === 0) {
        const orQuery = buildFtsOrFallbackQuery(query);
        if (orQuery) rows = runMatch(orQuery);
      }
      return rows.map((r) => ({ ...r, bm25Score: Number(r.bm25Score) }));
    },
    async persistVector(chunkId, meta, vector) {
      db.prepare(
        `INSERT OR REPLACE INTO rag_vectors(chunk_id, namespace, file_path, lang, page, section, body, vector_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        chunkId,
        meta.namespace,
        meta.filePath,
        meta.lang,
        meta.page ?? 1,
        meta.section ?? "",
        meta.body,
        JSON.stringify(vector)
      );
    },
    async loadPersistedVectors() {
      const rows = db.prepare("SELECT chunk_id AS chunkId, namespace, file_path AS filePath, lang, page, section, body, vector_json FROM rag_vectors").all();
      return rows.map((row) => ({
        chunkId: row.chunkId,
        meta: {
          namespace: row.namespace,
          filePath: row.filePath,
          lang: row.lang,
          page: row.page,
          section: row.section,
          body: row.body
        },
        vector: JSON.parse(row.vector_json)
      }));
    },
    listDocs() {
      return this.exportChunks();
    },
    exportChunks() {
      return db.prepare("SELECT id, namespace, file_path AS filePath, lang, page, section, body FROM rag_chunks").all();
    },
    async exportVectors() {
      return this.loadPersistedVectors();
    },
    async restoreVectors(rows = []) {
      db.exec("DELETE FROM rag_vectors;");
      for (const row of rows) {
        await this.persistVector(row.chunkId, row.meta ?? row, row.vector);
      }
    },
    removeByFile(filePath) {
      const key = indexPathKey(filePath);
      const ids = db
        .prepare("SELECT id, file_path AS filePath FROM rag_chunks")
        .all()
        .filter((row) => indexPathKey(row.filePath) === key)
        .map((row) => row.id);
      for (const id of ids) {
        db.prepare("DELETE FROM rag_fts WHERE chunk_id = ?").run(id);
        db.prepare("DELETE FROM rag_chunks WHERE id = ?").run(id);
        db.prepare("DELETE FROM rag_vectors WHERE chunk_id = ?").run(id);
      }
      memory.removeByFile(filePath);
      return ids.length;
    },
    async deleteByFilePath(filePath) {
      return this.removeByFile(filePath);
    },
    removeByPrefix(prefix) {
      const rows = db.prepare("SELECT id, file_path AS filePath FROM rag_chunks").all();
      let removed = 0;
      for (const row of rows) {
        if (pathIsUnderPrefix(row.filePath, prefix)) {
          db.prepare("DELETE FROM rag_fts WHERE chunk_id = ?").run(row.id);
          db.prepare("DELETE FROM rag_chunks WHERE id = ?").run(row.id);
          db.prepare("DELETE FROM rag_vectors WHERE chunk_id = ?").run(row.id);
          removed += 1;
        }
      }
      memory.removeByPrefix(prefix);
      return removed;
    },
    close() {
      db.close();
    }
  };
}