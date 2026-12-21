import { mkdir, readFile, writeFile } from "node:fs/promises";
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
  body TEXT NOT NULL,
  profile_id TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  paragraph INTEGER NOT NULL DEFAULT 1,
  quote_hash TEXT NOT NULL DEFAULT '',
  revoked INTEGER NOT NULL DEFAULT 0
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

async function loadChunksJson(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const data = JSON.parse(raw);
    if (!Array.isArray(data.chunks)) return [];
    return data.chunks;
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function saveChunksJson(filePath, rows) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify({ version: 1, chunks: rows }, null, 2) + "\n", "utf8");
}

function chunkMetaFromRecord(chunk) {
  return {
    namespace: chunk.namespace,
    filePath: chunk.filePath,
    lang: chunk.lang,
    page: chunk.page ?? 1,
    section: chunk.section ?? "",
    body: chunk.body,
    profileId: chunk.profileId ?? chunk.namespace,
    version: chunk.version ?? 1,
    paragraph: chunk.paragraph ?? 1,
    quoteHash: chunk.quoteHash ?? "",
    revoked: Boolean(chunk.revoked)
  };
}

export async function createHybridFtsIndex(options = {}) {
  const dbPath = options.dbPath ?? ":memory:";
  const vectorsJsonPath =
    options.vectorsJsonPath === undefined
      ? dbPath !== ":memory:"
        ? `${dbPath.replace(/\.sqlite$/i, "")}-vectors.json`
        : null
      : options.vectorsJsonPath;
  const sqlite = await loadNodeSqlite();
  const memory = createMemoryBm25Index();

  if (!sqlite) {
    const chunksJsonPath =
      dbPath !== ":memory:" ? `${String(dbPath).replace(/\.sqlite$/i, "")}-chunks.json` : null;
    let vectorRows = [];
    let chunkRows = [];
    if (vectorsJsonPath) {
      vectorRows = await loadVectorsJson(vectorsJsonPath);
    }
    if (chunksJsonPath) {
      chunkRows = await loadChunksJson(chunksJsonPath);
    }
    for (const chunk of chunkRows) {
      if (chunk.revoked) continue;
      memory.addDoc({
        id: chunk.id,
        namespace: chunk.namespace,
        file: chunk.filePath,
        lang: chunk.lang,
        page: chunk.page ?? 1,
        section: chunk.section ?? "",
        text: chunk.body
      });
    }
    return {
      backend: "memory-bm25",
      async ingestChunk(chunk) {
        const record = {
          id: chunk.id,
          namespace: chunk.namespace,
          filePath: chunk.filePath,
          lang: chunk.lang,
          page: chunk.page ?? 1,
          section: chunk.section ?? "",
          body: chunk.body,
          profileId: chunk.profileId ?? chunk.namespace ?? "",
          version: chunk.version ?? 1,
          paragraph: chunk.paragraph ?? 1,
          quoteHash: chunk.quoteHash ?? "",
          revoked: Boolean(chunk.revoked)
        };
        chunkRows = chunkRows.filter((row) => row.id !== record.id);
        chunkRows.push(record);
        if (chunksJsonPath) await saveChunksJson(chunksJsonPath, chunkRows);
        if (!record.revoked) {
          memory.addDoc({
            id: record.id,
            namespace: record.namespace,
            file: record.filePath,
            lang: record.lang,
            page: record.page,
            section: record.section,
            text: record.body
          });
        }
      },
      searchBm25(query, opts = {}) {
        const byId = new Map(chunkRows.map((row) => [row.id, row]));
        return memory.searchBm25(query, opts).map((r) => {
          const persisted = byId.get(r.id);
          return {
            chunkId: r.id,
            namespace: r.doc.namespace,
            filePath: r.doc.file,
            lang: r.doc.lang,
            page: r.doc.page,
            section: r.doc.section,
            body: r.doc.text,
            profileId: persisted?.profileId ?? r.doc.namespace,
            version: persisted?.version ?? 1,
            paragraph: persisted?.paragraph ?? 1,
            quoteHash: persisted?.quoteHash ?? "",
            revoked: Boolean(persisted?.revoked),
            bm25Score: r.score
          };
        });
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
          profileId: meta.profileId ?? meta.namespace,
          version: meta.version ?? 1,
          paragraph: meta.paragraph ?? 1,
          quoteHash: meta.quoteHash ?? "",
          revoked: Boolean(meta.revoked),
          vector
        });
        if (vectorsJsonPath) await saveVectorsJson(vectorsJsonPath, vectorRows);
      },
      async loadPersistedVectors() {
        return vectorRows.map((row) => ({
          chunkId: row.chunkId,
          meta: chunkMetaFromRecord(row),
          vector: row.vector
        }));
      },
      async deleteByFilePath(filePath) {
        vectorRows = vectorRows.filter((row) => row.filePath !== filePath);
        chunkRows = chunkRows.filter((row) => row.filePath !== filePath);
        if (vectorsJsonPath) await saveVectorsJson(vectorsJsonPath, vectorRows);
        if (chunksJsonPath) await saveChunksJson(chunksJsonPath, chunkRows);
        if (typeof memory.deleteByFilePath === "function") memory.deleteByFilePath(filePath);
      },
      async markRevokedByFilePath(filePath, { profileId = null, version = null } = {}) {
        chunkRows = chunkRows.map((row) => {
          if (row.filePath !== filePath) return row;
          if (profileId && row.profileId !== profileId) return row;
          if (version != null && Number(row.version ?? 1) !== Number(version)) return row;
          return { ...row, revoked: true };
        });
        if (chunksJsonPath) await saveChunksJson(chunksJsonPath, chunkRows);
        if (typeof memory.deleteByFilePath === "function") memory.deleteByFilePath(filePath);
      },
      async loadPersistedChunks() {
        return chunkRows.map((row) => ({
          chunkId: row.id,
          meta: chunkMetaFromRecord(row)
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
  const chunkCols = db.prepare("PRAGMA table_info(rag_chunks)").all().map((c) => c.name);
  for (const [name, ddl] of [
    ["profile_id", "ALTER TABLE rag_chunks ADD COLUMN profile_id TEXT NOT NULL DEFAULT ''"],
    ["version", "ALTER TABLE rag_chunks ADD COLUMN version INTEGER NOT NULL DEFAULT 1"],
    ["paragraph", "ALTER TABLE rag_chunks ADD COLUMN paragraph INTEGER NOT NULL DEFAULT 1"],
    ["quote_hash", "ALTER TABLE rag_chunks ADD COLUMN quote_hash TEXT NOT NULL DEFAULT ''"],
    ["revoked", "ALTER TABLE rag_chunks ADD COLUMN revoked INTEGER NOT NULL DEFAULT 0"]
  ]) {
    if (!chunkCols.includes(name)) db.exec(ddl);
  }

  return {
    backend: "sqlite-fts5",
    db,
    async ingestChunk(chunk) {
      const insert = db.prepare(
        "INSERT OR REPLACE INTO rag_chunks(id, namespace, file_path, lang, page, section, body, profile_id, version, paragraph, quote_hash, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      insert.run(
        chunk.id,
        chunk.namespace,
        chunk.filePath,
        chunk.lang,
        chunk.page ?? 1,
        chunk.section ?? "",
        chunk.body,
        chunk.profileId ?? chunk.namespace ?? "",
        chunk.version ?? 1,
        chunk.paragraph ?? 1,
        chunk.quoteHash ?? "",
        chunk.revoked ? 1 : 0
      );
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
    async deleteByFilePath(filePath) {
      db.prepare("DELETE FROM rag_fts WHERE file_path = ?").run(filePath);
      db.prepare("DELETE FROM rag_chunks WHERE file_path = ?").run(filePath);
      db.prepare("DELETE FROM rag_vectors WHERE file_path = ?").run(filePath);
    },
    async markRevokedByFilePath(filePath, { profileId = null, version = null } = {}) {
      if (profileId && version != null) {
        db.prepare("UPDATE rag_chunks SET revoked = 1 WHERE file_path = ? AND profile_id = ? AND version = ?").run(filePath, profileId, version);
      } else {
        db.prepare("UPDATE rag_chunks SET revoked = 1 WHERE file_path = ?").run(filePath);
      }
      db.prepare("DELETE FROM rag_fts WHERE file_path = ?").run(filePath);
    },
    async loadPersistedChunks() {
      return db.prepare(
        `SELECT id AS chunkId, namespace, file_path AS filePath, lang, page, section, body,
                profile_id AS profileId, version, paragraph, quote_hash AS quoteHash, revoked
         FROM rag_chunks`
      ).all().map((row) => ({
        chunkId: row.chunkId,
        meta: {
          namespace: row.namespace,
          filePath: row.filePath,
          lang: row.lang,
          page: row.page,
          section: row.section,
          body: row.body,
          profileId: row.profileId || row.namespace,
          version: row.version ?? 1,
          paragraph: row.paragraph ?? 1,
          quoteHash: row.quoteHash ?? "",
          revoked: Boolean(row.revoked)
        }
      }));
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
    close() {
      db.close();
    }
  };
}