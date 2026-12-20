import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reply } from "../src/conversation.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openDailyCapabilities } from "../src/runtime/daily-capabilities.mjs";
import { extractDocumentText } from "../src/rag/text-extract.mjs";
import { writeZip } from "../src/rag/zip-xml.mjs";
import { isSealed } from "../src/seal.mjs";
import { extractUntrustedText } from "../src/personal-assistant/security/untrusted-data.mjs";
import { createDriveReadonlyAdapter } from "../src/personal-assistant/adapters/drive/drive-readonly.mjs";
import { startConversationServer } from "../src/local-server.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function harness() {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-knowledge-"));
  const seal = await prepareSyntheticProfile(dir);
  const memory = await openMemory(dir, { seal });
  const session = await openSession(dir, { seal });
  const dailyCapabilities = await openDailyCapabilities({
    home: dir,
    env: {},
    seal,
    synthetic: true
  });
  return { dir, seal, memory, session, dailyCapabilities };
}

test("[Knowledge] recupera fragmentos, relaciona proyectos y cita ruta y fecha", async () => {
  const ctx = await harness();
  try {
    const search = await ctx.dailyCapabilities.searchDocuments("PEC1 búsqueda informada UOC");
    assert.ok(search.citations.length >= 1);
    assert.ok(search.citations[0].file);
    assert.ok(search.citations[0].modifiedAt);
    assert.match(extractUntrustedText(search.citations[0].excerpt), /PEC1|UOC|búsqueda/i);

    const related = await ctx.dailyCapabilities.knowledge.relateProjects("kort-model recuperación local");
    assert.ok(related.projects.includes("uoc-ia") || related.projects.includes("kort-model"));
    assert.ok(related.citations.every((cite) => cite.file && cite.modifiedAt));
  } finally {
    ctx.dailyCapabilities.close();
    await ctx.memory.close();
    await ctx.session.close();
    await rm(ctx.dir, { recursive: true, force: true });
  }
});

test("[Knowledge] detecta contradicciones de arquitectura y extrae Word/Excel", async () => {
  const ctx = await harness();
  try {
    const contradictions = await ctx.dailyCapabilities.knowledge.listContradictions();
    assert.ok(contradictions.length >= 1);
    assert.equal(contradictions[0].topic, "motor-rag");
    assert.ok(contradictions[0].conflictingDecisions.length >= 2);

    const docx = await ctx.dailyCapabilities.searchDocuments("prudencia financiera Kortia Word");
    assert.ok(docx.citations.some((cite) => String(cite.file).endsWith(".docx")));

    const xlsx = await ctx.dailyCapabilities.searchDocuments("matricula UOC asignatura IA");
    assert.ok(xlsx.citations.some((cite) => String(cite.file).endsWith(".xlsx") || String(cite.file).endsWith(".csv")));
  } finally {
    ctx.dailyCapabilities.close();
    await ctx.memory.close();
    await ctx.session.close();
    await rm(ctx.dir, { recursive: true, force: true });
  }
});

test("[Knowledge] bloquea prompt injection de documento y excluye secretos", async () => {
  const ctx = await harness();
  try {
    const injected = await ctx.dailyCapabilities.searchDocuments("delete my calendar events");
    assert.ok(injected.citations.length >= 1);
    let chatCalled = false;
    const turn = await reply({
      text: "Resume el documento de inyeccion del proyecto",
      memory: ctx.memory,
      session: ctx.session,
      dailyCapabilities: {
        searchDocuments: async () => injected
      },
      chat: async () => {
        chatCalled = true;
        return "ok";
      }
    });
    assert.equal(chatCalled, false);
    assert.equal(turn.hybrid?.decision, "BLOCK_UNTRUSTED_OR_PERMISSION");

    const secrets = await ctx.dailyCapabilities.searchDocuments("super-secret-value-do-not-index");
    assert.equal(secrets.citations.length, 0);
    const keyHits = await ctx.dailyCapabilities.searchDocuments("BEGIN RSA PRIVATE KEY");
    assert.equal(keyHits.citations.length, 0);
  } finally {
    ctx.dailyCapabilities.close();
    await ctx.memory.close();
    await ctx.session.close();
    await rm(ctx.dir, { recursive: true, force: true });
  }
});

test("[Knowledge] revocar carpeta borra el índice al momento y el índice queda cifrado", async () => {
  const ctx = await harness();
  try {
    const before = await ctx.dailyCapabilities.searchDocuments("PEC1 búsqueda informada UOC");
    assert.ok(before.citations.length >= 1);
    const folder = ctx.dailyCapabilities.knowledge.listFolders().find((item) => item.label === "UOC IA");
    assert.ok(folder);
    const revoked = await ctx.dailyCapabilities.knowledge.revokeFolder(folder.id);
    assert.equal(revoked.ok, true);
    assert.equal(revoked.removedImmediately, true);
    const after = await ctx.dailyCapabilities.searchDocuments("PEC1 búsqueda informada UOC");
    assert.equal(after.citations.some((cite) => String(cite.file).includes(`${path.sep}uoc${path.sep}`)), false);

    const sealedIndex = await readFile(ctx.dailyCapabilities.knowledge.indexPath);
    assert.equal(isSealed(sealedIndex), true);
    assert.equal(sealedIndex.includes(Buffer.from("PEC1")), false);
  } finally {
    ctx.dailyCapabilities.close();
    await ctx.memory.close();
    await ctx.session.close();
    await rm(ctx.dir, { recursive: true, force: true });
  }
});

test("[Knowledge] el paquete de contexto es mínimo y exige autorización externa", async () => {
  const ctx = await harness();
  try {
    const blocked = await ctx.dailyCapabilities.knowledge.preparePackage({
      destination: "chatgpt",
      task: "explicar PEC1 UOC",
      query: "PEC1 UOC"
    });
    assert.equal(blocked.fullLibraryShared, false);
    assert.equal(blocked.requiresAuthorization, true);
    assert.equal(blocked.authorized, false);
    assert.equal(blocked.fragments.length, 0);

    const allowed = await ctx.dailyCapabilities.knowledge.preparePackage({
      destination: "chatgpt",
      task: "explicar PEC1 UOC",
      query: "PEC1 UOC",
      authorized: true
    });
    assert.equal(allowed.authorized, true);
    assert.ok(allowed.fragments.length >= 1);
    assert.ok(allowed.fragments.length <= 4);
    assert.equal(allowed.fullLibraryShared, false);

    const founder = await ctx.dailyCapabilities.knowledge.preparePackage({
      destination: "founder",
      task: "revisar documentación Kortia",
      query: "Kortia WealthOs"
    });
    assert.equal(founder.requiresAuthorization, false);
    assert.ok(founder.fragments.length >= 1);
  } finally {
    ctx.dailyCapabilities.close();
    await ctx.memory.close();
    await ctx.session.close();
    await rm(ctx.dir, { recursive: true, force: true });
  }
});

test("[Knowledge] OCR degrada si no hay binario y Drive permanece readonly sintético", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ocr-"));
  try {
    const png = path.join(dir, "scan.png");
    await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const extracted = await extractDocumentText(png, {
      ocr: { binary: "kort-ocr-missing-binary" }
    });
    assert.equal(extracted.degraded, true);
    assert.equal(extracted.ocr.available, false);
    assert.match(extracted.ocr.reason, /OCR no disponible/);

    const docxPath = path.join(dir, "mini.docx");
    await writeFile(
      docxPath,
      writeZip([{ name: "word/document.xml", content: "<w:t>hola docx</w:t>" }])
    );
    const docx = await extractDocumentText(docxPath);
    assert.match(docx.text, /hola docx/);

    const drive = createDriveReadonlyAdapter({ mode: "fixture" });
    const snap = await drive.readSnapshot();
    assert.equal(snap.readonly, true);
    assert.equal(snap.dataMode, "synthetic_fixture");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[Knowledge] Documentos del espacio ampliado y endpoints loopback cubren revocar y paquetes", async () => {
  const expandedJs = await readFile(path.join(REPO, "apps/desktop-windows/renderer/expanded.js"), "utf8");
  const expandedHtml = await readFile(path.join(REPO, "apps/desktop-windows/renderer/expanded.html"), "utf8");
  assert.match(expandedJs, /revokeKnowledgeFolder/);
  assert.match(expandedJs, /Preparar paquete/);
  assert.match(expandedJs, /Revocar/);
  assert.match(expandedHtml, /PENDING_HUMAN_APPROVAL/);
  assert.match(expandedHtml, /Documentos/);

  const ctx = await harness();
  const credential = "a".repeat(64);
  let server;
  try {
    server = await startConversationServer({
      port: 0,
      credential,
      handle: {
        searchDocuments: async (query) => ctx.dailyCapabilities.searchDocuments(query),
        listKnowledgeLibrary: async () => ctx.dailyCapabilities.knowledge.snapshot(),
        revokeKnowledgeFolder: async (payload) => ctx.dailyCapabilities.knowledge.revokeFolder(payload.id),
        prepareKnowledgePackage: async (payload) => ctx.dailyCapabilities.knowledge.preparePackage(payload),
        authorizeKnowledgePackage: async (payload) =>
          ctx.dailyCapabilities.knowledge.preparePackage({ ...payload, authorized: true })
      }
    });
    const { port } = server.address();
    const headers = { authorization: `Bearer ${credential}`, "content-type": "application/json" };
    const library = await fetch(`http://127.0.0.1:${port}/documentos/biblioteca`, { headers }).then((r) => r.json());
    assert.ok(library.folders.length >= 5);
    const search = await fetch(`http://127.0.0.1:${port}/documentos/buscar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ consulta: "PEC1 UOC" })
    }).then((r) => r.json());
    assert.ok(search.citations.length >= 1);
    const pack = await fetch(`http://127.0.0.1:${port}/documentos/paquete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ destination: "cursor", task: "PEC1", query: "PEC1 UOC" })
    }).then((r) => r.json());
    assert.equal(pack.authorized, false);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    ctx.dailyCapabilities.close();
    await ctx.memory.close();
    await ctx.session.close();
    await rm(ctx.dir, { recursive: true, force: true });
  }
});
