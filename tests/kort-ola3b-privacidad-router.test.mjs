import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { openAiCoordinator, buildDefaultMultiAgentInventory } from "../src/intelligence/ai-coordinator.mjs";
import {
  getModelSpec,
  probeKortiaLoopback,
  selectModelForTask
} from "../src/intelligence/model-registry.mjs";
import { createRoutedOllamaProvider } from "../src/model-provider.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { createPrivacyCoordinator } from "../src/privacy/coordinator.mjs";
import { createHybridFtsIndex } from "../src/rag/fts-index.mjs";
import { openKnowledgeLibrary } from "../src/rag/knowledge-library.mjs";
import { createLocalHybridRag } from "../src/rag/local-rag.mjs";
import { shouldExcludeFromIndex } from "../src/rag/secret-exclusion.mjs";
import { isSealed } from "../src/seal.mjs";
import { ensureExclusiveResident } from "../src/llm/local-model-router.mjs";
import { SENSITIVITY } from "../src/mission/provider-router.mjs";

const FOUR = ["qwen3.5:4b", "qwen3.5:9b", "ministral-3:8b", "gemma3:4b"];

test("[Ola3B P0] vectorsJsonPath null no escribe *-vectors.json y el snapshot cifra chunks+vectores", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ola3b-fts-"));
  try {
    const vectorsPath = path.join(dir, "rag-vectors.json");
    const index = await createHybridFtsIndex({
      dbPath: ":memory:",
      vectorsJsonPath: null
    });
    await index.ingestChunk({
      id: "c1",
      namespace: "personal",
      filePath: path.join(dir, "nota.md"),
      lang: "es",
      page: 1,
      section: "chunk-0",
      body: "fragmento canario OLA3B_VECTOR"
    });
    await index.persistVector("c1", {
      namespace: "personal",
      filePath: path.join(dir, "nota.md"),
      lang: "es",
      page: 1,
      section: "chunk-0",
      body: "fragmento canario OLA3B_VECTOR"
    }, [0.1, 0.2, 0.3]);
    await assert.rejects(readFile(vectorsPath), { code: "ENOENT" });
    const listed = index.listDocs?.() ?? index.exportChunks();
    assert.equal(listed.length, 1);
    index.close();

    const rag = await createLocalHybridRag({
      authorizedRoots: [dir],
      dbPath: ":memory:",
      vectorsJsonPath: null,
      ollama: { enabled: false }
    });
    await writeFile(path.join(dir, "doc.md"), "Texto indexable OLA3B_SNAPSHOT con fecha", "utf8");
    await rag.ingestFile(path.join(dir, "doc.md"), "personal");
    const snap = rag.exportSnapshot();
    assert.equal(snap.version, 2);
    assert.ok(snap.chunks.length >= 1);
    assert.ok(snap.chunks[0].modifiedAt);
    rag.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[Ola3B P0] biblioteca única sella snapshot, purga legados y verifyAtRestEncryption deja 0 fugas", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-ola3b-lib-"));
  try {
    const docs = path.join(home, "docs");
    await mkdir(docs, { recursive: true });
    await mkdir(path.join(home, "rag"), { recursive: true });
    await writeFile(path.join(docs, "informe.md"), "CANARIO_PRIVACIDAD_OLA3B motores locales", "utf8");
    await writeFile(path.join(home, "rag", "rag.sqlite"), "LEGACY_PLAINTEXT_SQLITE", "utf8");
    await writeFile(path.join(home, "rag", "rag-vectors.json"), '{"vectors":[{"body":"CANARIO_PRIVACIDAD_OLA3B"}]}', "utf8");
    await writeFile(path.join(home, "rag", "knowledge-index.json"), '{"version":1,"chunks":[]}', "utf8");
    await writeFile(path.join(home, "rag", "knowledge-library.json"), '{"version":1,"folders":[],"files":{}}', "utf8");

    const seal = await prepareSyntheticProfile(home);
    const lib = await openKnowledgeLibrary({ home, seal, synthetic: false });
    await lib.authorizeFolder({ folderPath: docs, kind: "windows_local", label: "Docs" });
    await lib.scanAll();

    const audit = await lib.verifyAtRestEncryption();
    assert.equal(audit.ok, true);
    assert.deepEqual(audit.plaintextDerivativesFound, []);
    const names = await readdir(path.join(home, "rag"));
    assert.equal(names.some((name) => /\.(sqlite|json)$/i.test(name) || name.includes("sqlite-")), false);
    for (const name of names) {
      const buf = await readFile(path.join(home, "rag", name));
      assert.equal(isSealed(buf), true, name);
      assert.equal(buf.includes(Buffer.from("CANARIO_PRIVACIDAD_OLA3B")), false);
      assert.equal(buf.includes(Buffer.from("LEGACY_PLAINTEXT_SQLITE")), false);
    }

    const hits = await lib.search("motores locales");
    assert.ok(hits.citations.length >= 1);
    lib.close();

    const reopened = await openKnowledgeLibrary({ home, seal, synthetic: false });
    const after = await reopened.search("motores locales");
    assert.ok(after.citations.length >= 1);
    const folder = reopened.listFolders()[0];
    const revoked = await reopened.revokeFolder(folder.id);
    assert.equal(revoked.ok, true);
    const gone = await reopened.search("motores locales");
    assert.equal(gone.citations.length, 0);
    const audit2 = await reopened.verifyAtRestEncryption();
    assert.equal(audit2.ok, true);
    reopened.close();

    await assert.rejects(
      () => openKnowledgeLibrary({
        home,
        seal,
        rag: { dbPath: path.join(home, "rag", "rag.sqlite"), authorizedRoots: [], close() {} }
      }),
      /fail-closed|disco/
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("[Ola3B P0] la purga global de privacidad borra sellados y legados RAG", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "kort-ola3b-purge-"));
  try {
    const docs = path.join(home, "docs");
    await mkdir(docs, { recursive: true });
    await writeFile(path.join(docs, "privado.md"), "SECRETO_PURGA_OLA3B_TOTAL", "utf8");
    const seal = await prepareSyntheticProfile(home);
    const lib = await openKnowledgeLibrary({ home, seal });
    await lib.authorizeFolder({ folderPath: docs });
    await lib.scanAll();
    lib.close();
    await rm(docs, { recursive: true, force: true });
    await writeFile(path.join(home, "rag", "rag-vectors.json"), '{"vectors":[{"body":"SECRETO_PURGA_OLA3B_TOTAL"}]}', "utf8");

    const coordinator = await createPrivacyCoordinator({ home, seal, autoRecover: false });
    const inventory = await coordinator.inventory();
    const ragSurface = inventory.local.find((item) => item.id === "rag_index");
    assert.ok(ragSurface.extraPaths.some((item) => String(item).includes("knowledge-index.sealed")));
    const result = await coordinator.purge({ kind: "total" });
    assert.equal(result.purgeComplete, true);
    const leftover = await readdir(path.join(home, "rag")).catch(() => []);
    assert.equal(leftover.includes("knowledge-index.sealed"), false);
    assert.equal(leftover.includes("knowledge-library.sealed"), false);
    assert.equal(leftover.includes("rag-vectors.json"), false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("[Ola3B Data Foundry] excluye tokens nuevos y nombres de credenciales; dedup normaliza tildes", async () => {
  assert.equal(shouldExcludeFromIndex("nota.md", "token ghp_abcdefghijklmnopqrstuvwxyz12"), true);
  assert.equal(shouldExcludeFromIndex("nota.md", "github_pat_abcdefghijklmnopqrstuvwxyz12"), true);
  assert.equal(shouldExcludeFromIndex("nota.md", "clave sk-abcdefghijklmnopqrstuvwxyz"), true);
  assert.equal(shouldExcludeFromIndex("nota.md", "AIzaSyA-abcdefghijklmnopqrstuv"), true);
  assert.equal(
    shouldExcludeFromIndex("nota.md", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123xyzXYZ"),
    true
  );
  assert.equal(shouldExcludeFromIndex(".npmrc", "ok"), true);
  assert.equal(shouldExcludeFromIndex(".netrc", "ok"), true);
  assert.equal(shouldExcludeFromIndex(".pgpass", "ok"), true);
  assert.equal(shouldExcludeFromIndex("kubeconfig", "ok"), true);

  const dir = await mkdtemp(path.join(tmpdir(), "kort-ola3b-coord-"));
  try {
    const seal = await prepareSyntheticProfile(dir);
    const coord = await openAiCoordinator({ dir, seal });
    const inv = buildDefaultMultiAgentInventory({ ollamaAvailable: true });
    const first = await coord.planAndRoute(inv, {
      objective: "Revisar documentación, fiscal!",
      scope: "ámbito-uoc",
      sensitivity: SENSITIVITY.PERSONAL,
      requiredCapabilities: ["rag"]
    });
    const second = await coord.planAndRoute(inv, {
      objective: "revisar documentacion fiscal",
      scope: "ambito uoc",
      sensitivity: SENSITIVITY.PERSONAL,
      requiredCapabilities: ["rag"]
    });
    assert.equal(first.decision, "EXECUTE_LOCALLY");
    assert.equal(second.decision, "DEDUP_BLOCKED");
    const ledger = await readFile(coord.filePath);
    assert.equal(isSealed(ledger), true);
    assert.equal(ledger.includes(Buffer.from("documentacion")), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[Ola3B P1] selecciona los 4 modelos, degrada a 4b y nunca sustituye el diario", () => {
  assert.equal(getModelSpec("qwen3.5:4b")?.status, "approved");
  assert.equal(getModelSpec("qwen3.5:9b")?.status, "approved");
  assert.equal(getModelSpec("qwen3.5:9b")?.role, "complex_on_demand");
  assert.equal(getModelSpec("ministral-3:8b")?.role, "european_alternative");
  assert.equal(getModelSpec("gemma3:4b")?.vision, true);

  const daily = selectModelForTask({ text: "Hola, resume mi tarde", installedModels: FOUR });
  assert.equal(daily.model, "qwen3.5:4b");

  const complex = selectModelForTask({
    text: "Refactoriza este código y haz un análisis documental profundo",
    taskType: "coding",
    installedModels: FOUR
  });
  assert.equal(complex.model, "qwen3.5:9b");
  assert.equal(complex.requireUnloadPrevious, true);

  const degraded = selectModelForTask({
    text: "Refactoriza este código y haz un análisis documental profundo",
    taskType: "coding",
    installedModels: ["qwen3.5:4b"]
  });
  assert.equal(degraded.model, "qwen3.5:4b");

  const eu = selectModelForTask({
    text: "Usa la alternativa europea para este informe",
    installedModels: FOUR
  });
  assert.equal(eu.model, "ministral-3:8b");

  const vision = selectModelForTask({
    text: "Haz OCR de este documento escaneado",
    installedModels: FOUR
  });
  assert.equal(vision.model, "gemma3:4b");

  const fiscal = selectModelForTask({
    text: "¿Cuánto IRPF me ahorro si amortizo 10.000 euros de hipoteca?",
    installedModels: FOUR
  });
  assert.equal(fiscal.tier, 0);
  assert.equal(fiscal.deterministicEngine, "kortia_wealthos");
  assert.equal(fiscal.kortiaEndpoint, "http://127.0.0.1:4319");
});

test("[Ola3B P1] exclusividad VRAM, STOP con AbortSignal y memoria intacta al cambiar de modelo", async () => {
  const unloaded = [];
  const exclusive = await ensureExclusiveResident({
    target: "qwen3.5:9b",
    resident: ["qwen3.5:4b"],
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      unloaded.push({ model: body.model, keep_alive: body.keep_alive });
      return { ok: true };
    }
  });
  assert.deepEqual(exclusive.unloaded, ["qwen3.5:4b"]);
  assert.equal(unloaded[0].keep_alive, 0);

  const calls = [];
  const provider = createRoutedOllamaProvider({
    installed: FOUR,
    fetchImpl: async (url, init = {}) => {
      const href = String(url);
      if (href.endsWith("/api/generate")) {
        const body = JSON.parse(init.body);
        calls.push({ unload: body.model, keep_alive: body.keep_alive });
        return { ok: true, json: async () => ({}) };
      }
      if (href.endsWith("/api/chat")) {
        if (init.signal?.aborted) {
          const error = new Error("aborted");
          error.name = "AbortError";
          throw error;
        }
        const body = JSON.parse(init.body);
        calls.push({ chat: body.model, keep_alive: body.keep_alive });
        return { ok: true, json: async () => ({ message: { content: `ok:${body.model}` } }) };
      }
      if (href.includes("4319")) {
        return { ok: false };
      }
      throw new Error(`inesperado ${href}`);
    }
  });

  const first = await provider.complete([{ role: "user", content: "Hola, resume mi tarde" }]);
  assert.match(first, /qwen3.5:4b/);
  const second = await provider.complete([{ role: "user", content: "Refactoriza este código y haz un análisis documental profundo" }]);
  assert.match(second, /qwen3.5:9b/);
  assert.ok(calls.some((item) => item.unload === "qwen3.5:4b" && item.keep_alive === 0));

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => provider.complete([{ role: "user", content: "Hola" }], { signal: controller.signal }),
    /STOP|abort/i
  );

  const recovered = await provider.complete([{ role: "user", content: "Hola otra vez" }]);
  assert.match(recovered, /qwen3.5:4b/);

  await assert.rejects(
    () => provider.complete([{ role: "user", content: "¿Cuánto IVA tiene esta factura de 100 euros?" }]),
    /Kortia|fail-closed|4319/
  );
  const kortia = await probeKortiaLoopback({
    fetchImpl: async () => ({ ok: false })
  });
  assert.equal(kortia.available, false);

  const dir = await mkdtemp(path.join(tmpdir(), "kort-ola3b-mem-"));
  try {
    const seal = await prepareSyntheticProfile(dir);
    const memory = await openMemory(dir, { seal });
    await memory.rememberNow("prefiero el modelo diario 4b", "conversacion");
    await memory.close();
    const reopened = await openMemory(dir, { seal });
    assert.equal(reopened.list().some((item) => /modelo diario 4b/.test(item.valor)), true);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
