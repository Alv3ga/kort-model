import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { createLocalHybridRag } from "../src/rag/local-rag.mjs";
import { createKortJobsEngine } from "../src/jobs/kort-jobs.mjs";
import {
  DELETION_LEVEL,
  createPrivacyCoordinator,
  readPrivacyJournal
} from "../src/privacy/index.mjs";

const TOPIC = "secreto-sintetico-tema-alfa";
const OTHER = "contenido-sintetico-ajeno-beta";
const DOC_NAME = "nota-sintetica-gamma.md";
const SESSION_MARK = "turno-sintetico-sesion-delta";

async function tempHome(prefix) {
  return mkdtemp(path.join(tmpdir(), prefix));
}

async function seedHome(home) {
  const docs = path.join(home, "rag-docs");
  await mkdir(docs, { recursive: true });
  await mkdir(path.join(home, "rag"), { recursive: true });
  await mkdir(path.join(home, "jobs"), { recursive: true });
  await mkdir(path.join(home, "cache"), { recursive: true });
  await mkdir(path.join(home, "exports"), { recursive: true });
  await mkdir(path.join(home, "tmp"), { recursive: true });
  await mkdir(path.join(home, "logs"), { recursive: true });

  const memory = await openMemory(home);
  await memory.remember(TOPIC);
  await memory.remember(OTHER);
  await memory.close();

  const session = await openSession(home);
  await session.add("user", `recuerda que ${TOPIC}`);
  await session.add("assistant", SESSION_MARK);
  await session.add("user", `recuerda que ${OTHER}`);
  await session.close();

  const docPath = path.join(docs, DOC_NAME);
  await writeFile(docPath, `Documento derivado con ${TOPIC}\n`, "utf8");
  await writeFile(path.join(docs, "nota-ajena.md"), `Documento ajeno con ${OTHER}\n`, "utf8");

  const rag = await createLocalHybridRag({
    authorizedRoots: [docs],
    dbPath: path.join(home, "rag", "rag.sqlite"),
    vectorsJsonPath: path.join(home, "rag", "rag-vectors.json")
  });
  await rag.ingestFile(docPath, "personal");
  await rag.ingestFile(path.join(docs, "nota-ajena.md"), "personal");
  rag.close();

  // Node 20 CI no tiene node:sqlite ni embeddings persistidos: el fallback JSON
  // debe existir para que la purga de documento sea verificable en disco.
  await writeFile(
    path.join(home, "rag", "rag-vectors.json"),
    JSON.stringify(
      {
        version: 1,
        vectors: [
          {
            chunkId: "syn-topic",
            namespace: "personal",
            filePath: docPath,
            lang: "es",
            page: 1,
            section: "chunk-0",
            body: `Documento derivado con ${TOPIC}`,
            vector: [0.1, 0.2]
          },
          {
            chunkId: "syn-other",
            namespace: "personal",
            filePath: path.join(docs, "nota-ajena.md"),
            lang: "es",
            page: 1,
            section: "chunk-0",
            body: `Documento ajeno con ${OTHER}`,
            vector: [0.3, 0.4]
          }
        ]
      },
      null,
      2
    ) + "\n"
  );

  const jobs = await createKortJobsEngine({
    dataDir: path.join(home, "jobs"),
    preferSqlite: true
  });
  await jobs.createJob("trabajo-tema", { note: TOPIC });
  await jobs.createJob("trabajo-ajeno", { note: OTHER });
  jobs.close();

  await writeFile(
    path.join(home, "kortia-finance-ledger.json"),
    JSON.stringify(
      {
        schema: "kortia-finance-ledger-v1",
        entries: [
          {
            sourceId: "factura-sintetica-1",
            monthKey: "2026-12",
            impact: {
              monthKey: "2026-12",
              expenses: { deductibleExpenseCents: 100, nonDeductibleExpenseCents: 0 },
              taxes: { vatSupportedCents: 21, estimatedIrpfImpactCents: 0 },
              liquidity: { immediateNetCashDeltaCents: -100 }
            },
            receipt: { invoiceId: "INV-SYN-1", explanation: `copia local ${TOPIC}` }
          },
          {
            sourceId: "factura-sintetica-2",
            monthKey: "2026-12",
            impact: {
              monthKey: "2026-12",
              expenses: { deductibleExpenseCents: 50, nonDeductibleExpenseCents: 0 },
              taxes: { vatSupportedCents: 10, estimatedIrpfImpactCents: 0 },
              liquidity: { immediateNetCashDeltaCents: -50 }
            },
            receipt: { invoiceId: "INV-SYN-2", explanation: `copia local ${OTHER}` }
          }
        ],
        monthTotals: {
          "2026-12": {
            deductibleExpenseCents: 150,
            nonDeductibleExpenseCents: 0,
            vatSupportedCents: 31,
            netCashDeltaCents: -150,
            estimatedIrpfImpactCents: 0
          }
        }
      },
      null,
      2
    ) + "\n"
  );

  await writeFile(
    path.join(home, "mission-ledger.json"),
    JSON.stringify(
      {
        schema: "kort-mission-ledger-v1",
        missions: {
          "msn-tema": { contract: { missionId: "msn-tema", title: TOPIC, idempotencyKey: "k-tema" } },
          "msn-ajena": { contract: { missionId: "msn-ajena", title: OTHER, idempotencyKey: "k-ajena" } }
        },
        byIdempotencyKey: { "k-tema": "msn-tema", "k-ajena": "msn-ajena" }
      },
      null,
      2
    ) + "\n"
  );

  await writeFile(
    path.join(home, "director-history.json"),
    JSON.stringify(
      {
        schema: "kort-director-history-v1",
        lessons: [{ note: TOPIC }, { note: OTHER }],
        decisions: []
      },
      null,
      2
    ) + "\n"
  );

  await writeFile(path.join(home, "cache", "rag-cache.json"), JSON.stringify({ excerpt: TOPIC }), "utf8");
  await writeFile(path.join(home, "exports", "memoria-export.json"), JSON.stringify({ valor: TOPIC }), "utf8");
  await writeFile(path.join(home, "tmp", "scratch.tmp"), TOPIC, "utf8");
  await writeFile(path.join(home, "logs", "kort-local.log"), `evento ${TOPIC}\n`, "utf8");
  await writeFile(path.join(home, "sync-store.json"), JSON.stringify({ records: [{ payload: TOPIC }] }), "utf8");
  await writeFile(path.join(home, "memoria.json.1.tmp"), TOPIC, "utf8");

  return { docPath };
}

async function readIfPresent(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function ragPersistenceDump(home) {
  const candidates = [
    path.join(home, "rag", "rag.sqlite"),
    path.join(home, "rag", "rag-vectors.json"),
    path.join(home, "rag.sqlite"),
    path.join(home, "rag-vectors.json")
  ];
  const parts = [];
  for (const file of candidates) {
    const bytes = await readIfPresent(file);
    if (bytes) parts.push(bytes);
  }
  return parts.map((item) => item.toString("utf8")).join("\n");
}

async function homeDump(home) {
  const files = [
    "memoria.json",
    "sesion.json",
    "kortia-finance-ledger.json",
    "mission-ledger.json",
    "director-history.json",
    "sync-store.json",
    path.join("cache", "rag-cache.json"),
    path.join("exports", "memoria-export.json"),
    path.join("logs", "kort-local.log"),
    path.join("rag", "rag.sqlite"),
    path.join("rag", "rag-vectors.json"),
    path.join("jobs", "kort-jobs.sqlite"),
    path.join("jobs", "kort-jobs.json"),
    path.join("rag-docs", DOC_NAME),
    path.join("rag-docs", "nota-ajena.md")
  ];
  const parts = [];
  for (const rel of files) {
    const bytes = await readIfPresent(path.join(home, rel));
    if (bytes) parts.push(bytes);
  }
  return parts.map((item) => item.toString("utf8")).join("\n");
}

test("el inventario distingue superficies locales de sistemas externos", async () => {
  const home = await tempHome("kort-priv-inv-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({ home, autoRecover: false });
  const inventory = await coordinator.inventory();
  assert.equal(inventory.deletionLevel, DELETION_LEVEL);
  assert.equal(inventory.forensicDestruction, false);
  const localIds = inventory.local.map((item) => item.id);
  for (const id of ["rag_index", "derived_docs", "jobs", "finance_ledger", "missions_local", "caches", "exports", "logs"]) {
    assert.ok(localIds.includes(id), id);
    const surface = inventory.local.find((item) => item.id === id);
    assert.equal(surface.kortCanPurge, true);
    assert.equal(surface.locus, "local_kort");
  }
  const externalIds = inventory.external.map((item) => item.id);
  for (const id of ["wealthos_remote", "founder_observer", "sync_peers", "os_ssd_forensic"]) {
    assert.ok(externalIds.includes(id), id);
    const surface = inventory.external.find((item) => item.id === id);
    assert.equal(surface.kortCanPurge, false);
    assert.equal(surface.locus, "external");
  }
  assert.match(inventory.honesty, /application_purge/);
  assert.doesNotMatch(JSON.stringify(inventory), /destrucción forense completada/i);
});

test("la purga por tema elimina el secreto en RAG, jobs, ledger, cachés y exportaciones", async () => {
  const home = await tempHome("kort-priv-topic-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({ home, autoRecover: false });
  const result = await coordinator.purge({ kind: "topic", topic: TOPIC });
  assert.equal(result.purgeComplete, true);
  assert.equal(result.deletionLevel, "application_purge");
  assert.equal(result.forensicDestruction, false);
  const dump = await homeDump(home);
  assert.equal(dump.includes(TOPIC), false);
  assert.equal(dump.includes(OTHER), true);
  const verified = await coordinator.verify({ kind: "topic", needles: [TOPIC] });
  assert.equal(verified.verified, true);
});

test("la purga por documento retira el derivado y conserva el documento ajeno", async () => {
  const home = await tempHome("kort-priv-doc-");
  const { docPath } = await seedHome(home);
  const coordinator = await createPrivacyCoordinator({ home, autoRecover: false });
  const result = await coordinator.purge({
    kind: "document",
    documentPath: docPath,
    documentId: DOC_NAME,
    needles: [TOPIC]
  });
  assert.equal(result.purgeComplete, true);
  await assert.rejects(readFile(docPath, "utf8"), { code: "ENOENT" });
  const otherDoc = await readFile(path.join(home, "rag-docs", "nota-ajena.md"), "utf8");
  assert.match(otherDoc, new RegExp(OTHER));
  const ragDump = await ragPersistenceDump(home);
  assert.equal(ragDump.includes(TOPIC), false);
  assert.equal(ragDump.includes(OTHER), true);
});

test("la purga de sesión vacía turnos y no afirma destrucción forense", async () => {
  const home = await tempHome("kort-priv-ses-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({ home, autoRecover: false });
  const result = await coordinator.purge({ kind: "session", sessionId: SESSION_MARK, needles: [SESSION_MARK] });
  assert.equal(result.purgeComplete, true);
  assert.equal(result.deletionLevel, "application_purge");
  const session = JSON.parse(await readFile(path.join(home, "sesion.json"), "utf8"));
  assert.deepEqual(session, []);
  const memory = await readFile(path.join(home, "memoria.json"), "utf8");
  assert.match(memory, new RegExp(OTHER));
  assert.match(result.honesty, /no es destrucción forense/i);
});

test("la purga total vacía las superficies locales controladas por Kort", async () => {
  const home = await tempHome("kort-priv-total-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({ home, autoRecover: false });
  const result = await coordinator.purge({ kind: "total", needles: [TOPIC, OTHER, SESSION_MARK] });
  assert.equal(result.purgeComplete, true);
  const dump = await homeDump(home);
  assert.equal(dump.includes(TOPIC), false);
  assert.equal(dump.includes(OTHER), false);
  const ledger = JSON.parse(await readFile(path.join(home, "kortia-finance-ledger.json"), "utf8"));
  assert.deepEqual(ledger.entries, []);
});

test("un fallo de escritura no confirma la purga y deja diario recuperable", async () => {
  const home = await tempHome("kort-priv-fail-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({
    home,
    autoRecover: false,
    failOnSurface: "jobs"
  });
  const result = await coordinator.purge({ kind: "topic", topic: TOPIC });
  assert.equal(result.purgeComplete, false);
  assert.equal(result.failed, true);
  assert.equal(result.deletionLevel, "application_purge");
  const journal = await readPrivacyJournal(home);
  assert.ok(journal);
  assert.equal(journal.deletionLevel, "application_purge");
  const recovered = await createPrivacyCoordinator({ home, autoRecover: false });
  const resume = await recovered.recover();
  assert.equal(resume.purgeComplete, true);
  const dump = await homeDump(home);
  assert.equal(dump.includes(TOPIC), false);
  assert.equal(dump.includes(OTHER), true);
});

test("la recuperación tras interrupción y reinicio termina application_purge", async () => {
  const home = await tempHome("kort-priv-int-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({
    home,
    autoRecover: false,
    interruptAfter: "rag_index"
  });
  const interrupted = await coordinator.purge({ kind: "topic", topic: TOPIC });
  assert.equal(interrupted.purgeComplete, false);
  assert.equal(interrupted.interrupted, true);
  const journal = await readPrivacyJournal(home);
  assert.ok(journal);
  assert.equal(journal.surfaces.memory, "done");
  assert.equal(journal.surfaces.rag_index, "done");
  assert.equal(journal.surfaces.jobs, "pending");

  const restarted = await createPrivacyCoordinator({ home, autoRecover: true });
  const verified = await restarted.verify({ kind: "topic", needles: [TOPIC] });
  assert.equal(verified.verified, true);
  const dump = await homeDump(home);
  assert.equal(dump.includes(TOPIC), false);
  assert.equal(dump.includes(OTHER), true);
  await assert.rejects(readFile(path.join(home, "privacy-purge.journal"), "utf8"), { code: "ENOENT" });
});

test("el resultado nunca afirma destrucción de WealthOs, Founder ni SSD", async () => {
  const home = await tempHome("kort-priv-hon-");
  await seedHome(home);
  const coordinator = await createPrivacyCoordinator({ home, autoRecover: false });
  const result = await coordinator.purge({ kind: "topic", topic: TOPIC });
  const blob = JSON.stringify(result);
  assert.equal(result.deletionLevel, "application_purge");
  assert.equal(result.forensicDestruction, false);
  assert.ok(result.externalUntouched.includes("wealthos_remote"));
  assert.ok(result.externalUntouched.includes("founder_fol"));
  assert.ok(result.externalUntouched.includes("os_ssd_forensic"));
  assert.doesNotMatch(blob, /destrucción forense completada/i);
  assert.doesNotMatch(blob, /SSD wipe/i);
});
