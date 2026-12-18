import { mkdir } from "node:fs/promises";
import path from "node:path";
import { loadNodeSqlite } from "../storage/sqlite-backend.mjs";
import { createMemoryBm25Index } from "./bm25-memory.mjs";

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
`;

export async function createHybridFtsIndex(options = {}) {
  const dbPath = options.dbPath ?? ":memory:";
  const sqlite = await loadNodeSqlite();
  const memory = createMemoryBm25Index();

  if (!sqlite) {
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
        return memory.searchBm25(query, opts).map(r => ({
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
      const rows = namespace
        ? db
            .prepare(
              `SELECT rag_fts.chunk_id AS chunkId, rag_fts.namespace, rag_fts.file_path AS filePath,
                rag_fts.lang, rag_fts.page, rag_fts.section, rag_fts.body,
                bm25(rag_fts) AS bm25Score
               FROM rag_fts WHERE rag_fts MATCH ? AND namespace = ?
               ORDER BY bm25Score LIMIT ?`
            )
            .all(sanitizeFtsQuery(query), namespace, limit)
        : db
            .prepare(
              `SELECT rag_fts.chunk_id AS chunkId, rag_fts.namespace, rag_fts.file_path AS filePath,
                rag_fts.lang, rag_fts.page, rag_fts.section, rag_fts.body,
                bm25(rag_fts) AS bm25Score
               FROM rag_fts WHERE rag_fts MATCH ?
               ORDER BY bm25Score LIMIT ?`
            )
            .all(sanitizeFtsQuery(query), limit);
      return rows.map(r => ({ ...r, bm25Score: Number(r.bm25Score) }));
    },
    close() {
      db.close();
    }
  };
}

function sanitizeFtsQuery(q) {
  return String(q)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.replace(/[^a-z0-9áéíóúüñ]+/gi, ""))
    .filter(w => w.length > 1)
    .join(" ");
}