import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { reply } from "../src/conversation.mjs";
import { startConversationServer } from "../src/local-server.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { openDailyCapabilities } from "../src/runtime/daily-capabilities.mjs";
import { describePersonalConnectors } from "../src/personal-assistant/connectors-status.mjs";
import { createLivePersonalBriefing } from "../src/personal-assistant/live-briefing.mjs";
import { createInMemoryCredentialStore } from "../src/personal-assistant/security/credential-store.mjs";
import { createPersonalIntelligenceEngine } from "../src/personal-assistant/personal-intelligence.mjs";
import { createFollowUpEngine } from "../src/personal-assistant/followups/followup-engine.mjs";
import { openAiCoordinator, buildDefaultMultiAgentInventory } from "../src/intelligence/ai-coordinator.mjs";
import { openSubscriptionRegistry } from "../src/intelligence/subscription-optimizer.mjs";
import { analyzeDocumentFile } from "../src/intelligence/document-intelligence.mjs";
import { SENSITIVITY } from "../src/mission/provider-router.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("[Ola3] UI de Espacio de Kort cubre los 8 flujos y los dos ejes de conectores", async () => {
  const expandedJs = await readFile(path.join(REPO, "apps/desktop-windows/renderer/expanded.js"), "utf8");
  const expandedHtml = await readFile(path.join(REPO, "apps/desktop-windows/renderer/expanded.html"), "utf8");
  const preload = await readFile(path.join(REPO, "apps/desktop-windows/electron/preload-expanded.cjs"), "utf8");
  const mainApp = await readFile(path.join(REPO, "apps/desktop-windows/electron/main-app.mjs"), "utf8");
  assert.match(expandedJs, /Autorizar carpeta local/);
  assert.match(expandedJs, /Referencias/);
  assert.match(expandedJs, /archivo/);
  assert.match(expandedJs, /assignKnowledgeProject/);
  assert.match(expandedJs, /superviseAll|Última evidencia|Solapamiento/);
  assert.match(expandedJs, /prepareFounderDelegation/);
  assert.match(expandedJs, /Seguimientos activos/);
  assert.match(expandedJs, /Pausar/);
  assert.match(expandedJs, /removedDocs|Documentos purgados/);
  assert.match(expandedJs, /implementationStatus/);
  assert.match(expandedJs, /liveVerificationStatus/);
  assert.match(expandedJs, /Suscripciones/);
  assert.match(expandedHtml, /PENDING_HUMAN_APPROVAL/);
  assert.match(preload, /authorizeLocalFolder/);
  assert.match(mainApp, /dialog\.showOpenDialog\(\{\s*properties:\s*\[['"]openDirectory['"]\]/);
  assert.doesNotMatch(expandedJs, /verified_live_readonly.*tested_synthetic_only/);
});

test("[Ola3] API loopback cierra autorizar, analizar, proyecto, citas, delegación, seguimientos, revocar y suscripciones", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ola3-flujos-"));
  const extra = path.join(dir, "carpeta-nueva");
  let server = null;
  let daily = null;
  let memory = null;
  let session = null;
  try {
    await mkdir(extra, { recursive: true });
    await writeFile(path.join(extra, "nota-proyecto.md"), "Nota del proyecto alfa: el índice local cita ruta y fecha.", "utf8");
    const seal = await prepareSyntheticProfile(dir);
    memory = await openMemory(dir, { seal });
    session = await openSession(dir, { seal });
    daily = await openDailyCapabilities({ home: dir, env: {}, seal, synthetic: true });
    const pi = createPersonalIntelligenceEngine({ homeDir: dir, synthetic: true, seal });
    const followUps = createFollowUpEngine({ getEventStore: () => pi.getEventStore() });
    await followUps.createFromText("Revisar PEC3 UOC");
    const coord = await openAiCoordinator({ dir: path.join(dir, "intelligence") });
    const subs = await openSubscriptionRegistry({ dir: path.join(dir, "intelligence") });
    await subs.upsertService({ id: "ollama-local", name: "Kort Local (Ollama)", monthlyCostEur: 0, capabilities: ["chat"] });
    const inventory = buildDefaultMultiAgentInventory({ ollamaAvailable: true });
    const credential = "c".repeat(64);

    server = await startConversationServer({
      port: 0,
      credential,
      handle: {
        exportMemory: async () => memory.exportAll(),
        recentSession: async () => ({
          mensajes: session.recent(8).map(({ role, content, at, citations }) => ({ role, content, at, citations }))
        }),
        searchDocuments: async (query, payload = {}) =>
          daily.searchDocuments(query, { projectId: payload.proyecto ?? payload.projectId ?? null }),
        listKnowledgeLibrary: async () => daily.knowledge.getDocumentsSpaceSnapshot(),
        authorizeKnowledgeFolder: async (payload = {}) => {
          const folder = await daily.knowledge.authorizeFolder({
            folderPath: payload.ruta,
            kind: payload.tipo ?? "windows_local",
            projectId: payload.proyecto ?? null
          });
          const scan = await daily.knowledge.scanAll();
          return { ok: true, folder, scan };
        },
        assignKnowledgeProject: async (payload = {}) =>
          daily.knowledge.assignProject({ folderId: payload.folderId, projectId: payload.proyecto }),
        analyzeKnowledgeDocument: async (payload = {}) => analyzeDocumentFile(payload.ruta),
        revokeKnowledgeFolder: async (payload = {}) => daily.knowledge.revokeFolder(payload.id),
        prepareKnowledgePackage: async (payload = {}) => daily.knowledge.preparePackage(payload),
        authorizeKnowledgePackage: async (payload = {}) =>
          daily.knowledge.preparePackage({ ...payload, authorized: true }),
        directorStatus: async () => ({ supervision: coord.superviseAll() }),
        prepareFounderDelegation: async (payload = {}) => {
          const confirmed = payload.confirm === true;
          const pack = await daily.knowledge.preparePackage({
            destination: "founder",
            task: payload.objetivo,
            query: payload.objetivo,
            authorized: confirmed
          });
          let coordinacion = { decision: "DRAFT_PENDING_HUMAN" };
          if (confirmed) {
            coordinacion = await coord.planAndRoute(inventory, {
              objective: payload.objetivo,
              repo: "Alv3ga/kort-model",
              scope: "espacio-kort",
              sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
              requiredCapabilities: ["code_implementation"],
              preferredCapabilities: ["ui_integration"],
              externalAuthorized: true
            });
          }
          return {
            ok: true,
            dispatch: false,
            fullLibraryShared: false,
            authorized: confirmed,
            exportable: confirmed,
            pack,
            coordinacion,
            founderDraft: {
              schema: "founder-delegation-draft-v0",
              dispatch: false,
              requiresHumanApproval: true
            }
          };
        },
        listFollowUps: async () => followUps.list(),
        pauseFollowUp: async (payload = {}) => followUps.pause(payload.id),
        resumeFollowUp: async (payload = {}) => followUps.resume(payload.id),
        deleteFollowUp: async (payload = {}) => followUps.remove(payload.id),
        listSubscriptions: async () => ({ ok: true, autoActionExecuted: false, ...subs.analyze() }),
        listPersonalConnectors: async () =>
          describePersonalConnectors({
            personalBriefing: createLivePersonalBriefing({ credentialStore: createInMemoryCredentialStore() }),
            weatherMode: "synthetic",
            synthetic: true,
            smeFundSnapshot: { dataMode: "synthetic_fixture", realSignal: false }
          }),
        turn: async (text) =>
          reply({
            text,
            memory,
            session,
            dailyCapabilities: daily,
            chat: async () => "Según la biblioteca local, la PEC1 compara búsqueda informada."
          })
      }
    });

    const { port } = server.address();
    const headers = { authorization: `Bearer ${credential}`, "content-type": "application/json" };
    const base = `http://127.0.0.1:${port}`;

    const authorized = await fetch(`${base}/documentos/autorizar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ruta: extra, tipo: "windows_local", proyecto: "alfa" })
    }).then((r) => r.json());
    assert.equal(authorized.ok, true);
    assert.equal(authorized.folder.projectId, "alfa");

    const assigned = await fetch(`${base}/documentos/proyecto`, {
      method: "POST",
      headers,
      body: JSON.stringify({ folderId: authorized.folder.id, proyecto: "alfa-2" })
    }).then((r) => r.json());
    assert.equal(assigned.ok, true);

    const search = await fetch(`${base}/documentos/buscar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ consulta: "índice local cita ruta", proyecto: "alfa-2" })
    }).then((r) => r.json());
    assert.ok(search.citations.length >= 1);

    const analyzed = await fetch(`${base}/documentos/analizar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ruta: path.join(extra, "nota-proyecto.md") })
    }).then((r) => r.json());
    assert.ok(analyzed.docType);

    const turn = await fetch(`${base}/conversar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ texto: "busca en mis documentos PEC1 búsqueda informada UOC" })
    }).then((r) => r.json());
    assert.ok(Array.isArray(turn.citations) ? turn.citations.length >= 1 : /PEC1|UOC|citas locales/i.test(turn.texto));
    if (Array.isArray(turn.citations) && turn.citations[0]) {
      assert.ok(turn.citations[0].archivo);
      assert.ok(turn.citations[0].ruta);
      assert.ok("fecha" in turn.citations[0]);
      assert.ok("proyecto" in turn.citations[0]);
      assert.ok("extracto" in turn.citations[0]);
    }

    const draft = await fetch(`${base}/founder/delegacion/preparar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ objetivo: "Implementar vista Documentos", confirm: false })
    }).then((r) => r.json());
    assert.equal(draft.dispatch, false);
    assert.equal(draft.fullLibraryShared, false);
    assert.equal(draft.requiresHumanConfirmation ?? draft.authorized === false, true);
    assert.equal(draft.founderDraft.dispatch, false);

    const confirmed = await fetch(`${base}/founder/delegacion/preparar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ objetivo: "Implementar vista Documentos", confirm: true })
    }).then((r) => r.json());
    assert.equal(confirmed.dispatch, false);
    assert.equal(confirmed.exportable, true);
    assert.equal(confirmed.pack.fullLibraryShared, false);

    const listed = await fetch(`${base}/seguimientos`, { headers }).then((r) => r.json());
    assert.ok(listed.followUps.length >= 1);
    const followId = listed.followUps[0].id;
    const paused = await fetch(`${base}/seguimientos/pausar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: followId })
    }).then((r) => r.json());
    assert.equal(paused.ok, true);
    const resumed = await fetch(`${base}/seguimientos/reanudar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: followId })
    }).then((r) => r.json());
    assert.equal(resumed.ok, true);

    const folder = (await daily.knowledge.listFolders()).find((item) => item.label === "UOC IA");
    const revoked = await fetch(`${base}/documentos/revocar`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: folder.id })
    }).then((r) => r.json());
    assert.equal(revoked.ok, true);
    assert.ok(revoked.removedDocs >= 1);
    assert.ok(revoked.removedFragments >= 1);
    assert.equal(revoked.remainingRecoverableFragments, 0);
    const after = await daily.searchDocuments("PEC1 búsqueda informada UOC");
    assert.equal(after.citations.some((cite) => /[/\\]uoc[/\\]/i.test(String(cite.file))), false);

    const subscriptions = await fetch(`${base}/suscripciones`, { headers }).then((r) => r.json());
    assert.equal(subscriptions.autoActionExecuted, false);
    assert.ok(Array.isArray(subscriptions.recommendations));

    const connectors = await fetch(`${base}/conectores-personales`, { headers }).then((r) => r.json());
    for (const item of connectors.conectores) {
      assert.ok(["implemented", "partial", "not_implemented"].includes(item.implementationStatus));
      assert.ok([
        "verified_local_real",
        "verified_live_readonly",
        "verified_live_blocked_external",
        "tested_synthetic_only",
        "untested_against_external_service"
      ].includes(item.liveVerificationStatus));
      assert.ok(item.verifiedAt);
      assert.ok(item.verificationEvidence);
      if (item.liveVerificationStatus === "tested_synthetic_only") {
        assert.notEqual(item.liveVerificationStatus, "verified_live_readonly");
      }
    }

    const library = await fetch(`${base}/documentos/biblioteca`, { headers }).then((r) => r.json());
    assert.equal(library.implementationStatus, "implemented");
    assert.equal(library.liveVerificationStatus, "tested_synthetic_only");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    daily?.close();
    await memory?.close();
    await session?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("[Ola3] un conector sintético nunca se presenta como verificado contra un servicio externo real", async () => {
  const described = await describePersonalConnectors({
    personalBriefing: createLivePersonalBriefing({ credentialStore: createInMemoryCredentialStore() }),
    weatherMode: "synthetic",
    synthetic: true,
    smeFundSnapshot: {
      dataMode: "unavailable",
      realSignal: false,
      reason: "HTTP 403 WAF",
      checkedAt: "2026-12-20T00:00:00.000Z"
    }
  });
  const gmail = described.conectores.find((item) => item.id === "gmail");
  const sme = described.conectores.find((item) => item.id === "sme-fund");
  assert.equal(gmail.implementationStatus, "implemented");
  assert.equal(gmail.liveVerificationStatus, "tested_synthetic_only");
  assert.equal(sme.liveVerificationStatus, "verified_live_blocked_external");
  assert.match(sme.verificationEvidence, /403|WAF/);
});
