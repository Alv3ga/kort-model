#!/usr/bin/env node
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import os from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createFinanceBrief, formatFinanceBrief } from "../src/finance-brief.mjs";
import { loadFounderStatus, observationFreshness, readingFromRows } from "../src/founder-status.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openProceduralRules } from "../src/procedural-rules-store.mjs";
import {
  createDailyOllamaProvider,
  createOllamaProvider,
  providerChat
} from "../src/model-provider.mjs";
import { DAILY_PRIMARY_MODEL } from "../src/model-router.mjs";
import { openDailyCapabilities } from "../src/runtime/daily-capabilities.mjs";
import { openSession } from "../src/session.mjs";
import { reply } from "../src/conversation.mjs";
import { resolveLanguage, resolveLocale } from "../src/i18n/index.mjs";
import { ensureCredential } from "../src/durable-file.mjs";
import { prepareProfile, prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { presentTurn, startConversationServer } from "../src/local-server.mjs";
import { listUnifiedCapabilities } from "../src/kort-unified-runtime.mjs";
import { createPrivacyCoordinator } from "../src/privacy/index.mjs";
import { createKortRuntimeActions } from "../src/kort-runtime-actions.mjs";
import { createKortDirectorBridge } from "../src/mission/director-bridge.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { httpStatusForWealthOsError } from "../src/mission/wealthos-invoice-contract.mjs";
import { createKortMissionRuntime } from "../src/mission/kort-mission-runtime.mjs";
import { createLivePersonalBriefing } from "../src/personal-assistant/live-briefing.mjs";
import { createPersonalIntelligenceEngine } from "../src/personal-assistant/personal-intelligence.mjs";
import { createFollowUpEngine } from "../src/personal-assistant/followups/followup-engine.mjs";
import { createSmeFundObserver } from "../src/personal-assistant/adapters/sme-fund/sme-fund-observer.mjs";
import { describePersonalConnectors } from "../src/personal-assistant/connectors-status.mjs";
import { analyzeDocumentFile } from "../src/intelligence/document-intelligence.mjs";
import { buildDefaultMultiAgentInventory, openAiCoordinator } from "../src/intelligence/ai-coordinator.mjs";
import { openSubscriptionRegistry } from "../src/intelligence/subscription-optimizer.mjs";
import { SENSITIVITY } from "../src/mission/provider-router.mjs";
import { pathIsUnderPrefix } from "../src/rag/path-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Falta valor para ${name}`);
  return value;
}

async function financeTextFor(lang) {
  try {
    const fixture = JSON.parse(await readFile(path.join(ROOT, "data/demo/finance-synthetic.json"), "utf8"));
    const language = resolveLanguage(lang);
    const locale = resolveLocale(null, language);
    return formatFinanceBrief(createFinanceBrief(fixture), { locale, language });
  } catch {
    return null;
  }
}

async function buildModelProvider(modelName) {
  if (process.argv.includes("--no-model")) return null;
  if (process.env.KORT_MODEL_ROUTER === "0") {
    return createOllamaProvider({ model: modelName });
  }
  return createDailyOllamaProvider({
    requestedModel: modelName,
    router: true
  });
}

async function main() {
  if (process.argv.includes("--help")) {
    console.log(`Kort local

node scripts/kort.mjs
node scripts/kort.mjs --say "recuerda que prefiero entrenar los martes"
node scripts/kort.mjs --say "estado de Founder"
node scripts/kort.mjs --sample --no-model
node scripts/kort.mjs --serve

La memoria queda en el directorio --home (por defecto el perfil del usuario).
Ollama solo se consulta en 127.0.0.1:11434.
Founder se lee en solo lectura desde --founder-observer o KORT_OBSERVER, sin copiar el archivo.
Si falta, está obsoleto o no se puede leer, la respuesta lo dice y no afirma ejecución.
Sin almacén seguro no se crea un perfil nuevo en texto claro. Un perfil ya existente no se migra.
--sintetico exige un --home distinto del perfil privado y no usa la clave del sistema.
--serve escucha solo en 127.0.0.1, crea una credencial local que no se imprime y no abre otra interfaz.
Abre el acceso de escritorio ya existente y deja su consola. Cerrar solo el navegador no detiene el servicio.`);
    return;
  }

  const privateHome = path.join(os.homedir(), ".kort-local");
  const homeArgument = argument("--home", "");
  const syntheticFlag = process.argv.includes("--sintetico");
  const synthetic = syntheticFlag || process.env.KORT_DATA_MODE === "synthetic";
  if (syntheticFlag && (!homeArgument || path.resolve(homeArgument) === path.resolve(privateHome))) {
    throw new Error("El modo sintético exige un --home distinto del perfil privado.");
  }
  const envHome = process.env.KORT_HOME?.trim();
  const syntheticHome = path.join(os.tmpdir(), "kort-synthetic-home");
  const home = path.resolve(homeArgument || (synthetic ? (envHome || syntheticHome) : (envHome || privateHome)));
  if (synthetic && path.resolve(home) === path.resolve(privateHome)) {
    throw new Error("El modo sintético exige un --home distinto del perfil privado.");
  }
  const model = argument("--model", process.env.KORT_MODEL || DAILY_PRIMARY_MODEL);
  const sample = process.argv.includes("--sample");
  const snapshot = argument("--founder-snapshot", sample ? path.join(ROOT, "data/demo/founder-status.json") : "");
  const configuredObserver = process.env.KORT_OBSERVER || "";
  if (/[\r\n]/.test(configuredObserver)) throw new Error("La ruta del observador no es válida");
  const observer = argument("--founder-observer", configuredObserver);
  const say = argument("--say", "");
  const port = Number(argument("--port", "8794"));
  const json = process.argv.includes("--json");
  const modelProvider = await buildModelProvider(model);
  const chat = providerChat(modelProvider);
  const seal = synthetic ? await prepareSyntheticProfile(home) : await prepareProfile(home);
  const memory = await openMemory(home, { seal });
  const session = await openSession(home, { seal });
  const proceduralRules = await openProceduralRules(home, { seal });
  const dailyCapabilities = await openDailyCapabilities({ home, env: process.env, seal, synthetic });
  const privacyCoordinator = await createPrivacyCoordinator({ home, seal });
  const kortRuntime = createKortRuntimeActions({
    reducedMotion: process.env.KORT_DESKTOP_REDUCED_MOTION === "1",
    noMolestar: process.env.KORT_NO_MOLESTAR === "1",
    ttsHoldMs: 250,
    synthetic
  });
  let turnAbort = new AbortController();
  let unregisterTurnAbort = kortRuntime.stopController.registerAbortable(turnAbort);
  const armTurnAbort = () => {
    unregisterTurnAbort?.();
    turnAbort = new AbortController();
    unregisterTurnAbort = kortRuntime.stopController.registerAbortable(turnAbort);
  };
  const kortState = kortRuntime;
  const missionRepoRoot = process.env.KORT_MISSION_REPO || ROOT;
  const missionRuntime = await createKortMissionRuntime({
    dataDir: path.join(home, "missions"),
    repoRoot: missionRepoRoot,
    memory,
    session
  });
  const directorBridge = createKortDirectorBridge({
    dataDir: path.join(home, "director"),
    repoRoot: missionRepoRoot,
    repoName: "Alv3ga/kort-model"
  });
  const kortiaFinance = await createKortiaFinanceBridge({
    dataDir: path.join(home, "kortia-finance"),
    env: process.env
  });
  const personalBriefing = createLivePersonalBriefing({
    vaultDir: path.join(home, "credential-vault")
  });
  const personalIntelligence = createPersonalIntelligenceEngine({
    homeDir: home,
    synthetic,
    seal
  });
  const followUpEngine = createFollowUpEngine({
    getEventStore: () => personalIntelligence.getEventStore()
  });
  const smeFundObserver = createSmeFundObserver({
    mode: synthetic ? "synthetic" : "live",
    getEventStore: () => personalIntelligence.getEventStore()
  });
  const aiCoordinator = await openAiCoordinator({ dir: path.join(home, "intelligence"), seal });
  const subscriptionRegistry = await openSubscriptionRegistry({ dir: path.join(home, "intelligence") });
  if (!(await Promise.resolve(subscriptionRegistry.analyze())).recommendations.length) {
    await subscriptionRegistry.upsertService({
      id: "ollama-local",
      name: "Kort Local (Ollama)",
      monthlyCostEur: 0,
      capabilities: ["chat", "rag"],
      localReplacementFeasible: false
    });
  }
  const multiAgentInventory = buildDefaultMultiAgentInventory({ ollamaAvailable: true });
  let deliveredObserver = null;
  const loadFounder = () => {
    if (snapshot) return loadFounderStatus({ snapshotPath: snapshot });
    if (deliveredObserver) {
      return Promise.resolve({
        ...deliveredObserver,
        freshness: observationFreshness(deliveredObserver.observedAt, Date.now())
      });
    }
    return loadFounderStatus({ observerPath: observer || undefined });
  };
  function acceptObserver(rows) {
    deliveredObserver = readingFromRows(rows);
    return {
      ok: true,
      fuente: deliveredObserver.source,
      frescura: observationFreshness(deliveredObserver.observedAt, Date.now())
    };
  }

  async function turn(text, options = {}) {
    const language = resolveLanguage(options.language ?? "es");
    const locale = resolveLocale(options.locale, language);
    const finances = await financeTextFor(language);
    const result = await reply({
      text,
      memory,
      session,
      proceduralRules,
      loadFounder,
      financeText: finances,
      chat,
      language,
      locale,
      missionRuntime,
      directorBridge,
      kortiaFinance,
      dailyCapabilities,
      privacyCoordinator,
      seal,
      personalBriefing,
      personalIntelligence,
      followUpEngine,
      smeFundObserver,
      silentMode: kortRuntime.snapshot()?.noMolestar === true
    });
    await kortRuntime.runAction("conversar", { sourceEvent: "user_turn", sourceEventDone: "user_turn" });
    if (json) console.log(JSON.stringify(presentTurn(result)));
    else {
      console.log(result.text);
      if (result.receipt) console.log(`Recibo: ${result.receipt.estado} · ${result.receipt.accion}`);
    }
    return result;
  }

  if (process.argv.includes("--serve")) {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Puerto no válido");
    const credential = await ensureCredential(home);
    const server = await startConversationServer({
      port,
      credential,
      handle: {
        exportMemory: async () => memory.exportAll(),
        listCapabilities: async () => listUnifiedCapabilities(),
        getKortState: async () => kortRuntime.snapshot(),
        subscribeKortState: (listener) => kortRuntime.subscribe(listener),
        applyKortAction: async (payload = {}) => {
          const result = await kortRuntime.runAction(payload.accion, payload);
          if (payload.accion === "recuperacion" || payload.accion === "stop") {
            if (payload.accion === "recuperacion") armTurnAbort();
          }
          return result;
        },
        recentSession: async () => ({
          mensajes: session.recent(8).map(({ role, content, at, citations }) => ({
            role,
            content,
            at,
            ...(Array.isArray(citations) ? { citations } : {})
          }))
        }),
        acceptObserver,
        readGmail: async () => {
          const snap = await dailyCapabilities.readGmail();
          return {
            fuente: snap.source,
            modo: dailyCapabilities.googleMode,
            aviso: dailyCapabilities.liveBlockedReason,
            items: (snap.items ?? []).slice(0, 20).map((item) => ({
              threadId: item.threadId ?? item.id ?? null,
              subject: typeof item.subject === "string" ? item.subject : item.subject?.content ?? null
            }))
          };
        },
        readCalendar: async () => {
          const snap = await dailyCapabilities.readCalendar();
          return {
            fuente: snap.source,
            modo: dailyCapabilities.googleMode,
            aviso: dailyCapabilities.liveBlockedReason,
            conflictos: snap.conflicts ?? [],
            items: (snap.items ?? []).slice(0, 30).map((evt) => ({
              id: evt.id ?? null,
              start: evt.start ?? null,
              end: evt.end ?? null,
              summary: typeof evt.summary === "string" ? evt.summary : evt.summary?.content ?? null
            }))
          };
        },
        searchDocuments: async (query, payload = {}) =>
          dailyCapabilities.searchDocuments(query, {
            projectId: payload.proyecto ?? payload.projectId ?? null,
            limit: payload.limit
          }),
        listKnowledgeLibrary: async () => dailyCapabilities.knowledge.getDocumentsSpaceSnapshot(),
        authorizeKnowledgeFolder: async (payload = {}) => {
          const folder = await dailyCapabilities.knowledge.authorizeFolder({
            folderPath: payload.ruta ?? payload.folderPath ?? payload.path,
            kind: payload.tipo ?? payload.kind ?? "windows_local",
            label: payload.etiqueta ?? payload.label ?? null,
            projectId: payload.proyecto ?? payload.projectId ?? null
          });
          const scan = await dailyCapabilities.knowledge.scanAll();
          return { ok: true, folder, scan };
        },
        assignKnowledgeProject: async (payload = {}) =>
          dailyCapabilities.knowledge.assignProject({
            folderId: payload.folderId ?? payload.id ?? null,
            file: payload.archivo ?? payload.file ?? null,
            projectId: payload.proyecto ?? payload.projectId
          }),
        analyzeKnowledgeDocument: async (payload = {}) => {
          const filePath = payload.ruta ?? payload.file ?? payload.path;
          if (!filePath) {
            const error = new Error("Falta la ruta del documento.");
            error.status = 400;
            throw error;
          }
          const folders = dailyCapabilities.knowledge.listFolders().filter((folder) => folder.revoked !== true);
          const allowed = folders.some((folder) => pathIsUnderPrefix(filePath, folder.path) || filePath === folder.path);
          if (!allowed) {
            const error = new Error("Documento fuera de las carpetas autorizadas.");
            error.status = 403;
            throw error;
          }
          return analyzeDocumentFile(filePath, { ocr: payload.ocr ?? {} });
        },
        revokeKnowledgeFolder: async (payload = {}) => dailyCapabilities.knowledge.revokeFolder(payload.id ?? payload.path),
        prepareKnowledgePackage: async (payload = {}) => dailyCapabilities.knowledge.preparePackage(payload),
        authorizeKnowledgePackage: async (payload = {}) =>
          dailyCapabilities.knowledge.preparePackage({ ...payload, authorized: payload.authorized === true }),
        listJobs: async () => ({ trabajos: await dailyCapabilities.listJobs() }),
        listMissions: async () => missionRuntime.listSnapshot(),
        approveMission: async (payload = {}) => {
          await kortRuntime.runAction("permiso_pendiente", {
            permisoId: payload.missionId ?? "mision",
            accionHumana: "mission.approve"
          });
          const res = await missionRuntime.approveAndLaunch({
            missionId: payload.missionId ?? null,
            approvedBy: payload.approvedBy ?? "Alberto (Kort Desktop)"
          });
          if (res.ok) await kortRuntime.runAction("permiso_concedido");
          else await kortRuntime.runAction("error", { message: res.text ?? "mision_no_aprobada" });
          return { ok: res.ok, texto: res.text, mision: res.mission };
        },
        cancelMission: async (payload = {}) => {
          const res = await missionRuntime.cancelMission({
            missionId: payload.missionId ?? null,
            reason: payload.reason ?? "human_cancel_from_kort"
          });
          await kortRuntime.runAction("stop", { reason: "mission_cancel", sourceEvent: "mission_cancel" });
          return { ok: res.ok, texto: res.text, mision: res.mission };
        },
        listPersonalConnectors: async () => describePersonalConnectors({
          personalBriefing,
          weatherMode: synthetic ? "synthetic" : "unavailable",
          synthetic,
          smeFundSnapshot: synthetic
            ? { dataMode: "synthetic_fixture", realSignal: false, checkedAt: new Date().toISOString() }
            : null
        }),
        revokePersonalConnectors: async () => personalBriefing.revokeConnection(),
        listPersonalEvents: async () => {
          const snap = kortRuntime.snapshot();
          if (synthetic) {
            const current = await personalIntelligence.listEventsForUi({
              noMolestar: snap.noMolestar === true,
              includeSynthetic: true
            });
            if (!current.events.length) {
              await personalIntelligence.evaluateContext({ memoryStore: memory });
            }
          }
          return personalIntelligence.listEventsForUi({
            noMolestar: snap.noMolestar === true,
            includeSynthetic: synthetic
          });
        },
        decidePersonalEvent: async (payload = {}) => personalIntelligence.applyUserDecision(
          payload.id ?? payload.dedupKey,
          payload.decision ?? payload.decisionId,
          payload
        ),
        directorStatus: async () => {
          const context = await directorBridge.gatherDirectorContext({
            loadFounder,
            missionRuntime,
            memory
          });
          const pending = directorBridge.identifyPendingDirectorTask(context, {
            project: "Kortia"
          });
          return {
            contexto: context,
            pendiente: pending,
            supervision: aiCoordinator.superviseAll()
          };
        },
        prepareFounderDelegation: async (payload = {}) => {
          const objective = String(payload.objetivo ?? payload.objective ?? payload.task ?? "").trim();
          if (!objective) {
            const error = new Error("Falta el objetivo de la delegación.");
            error.status = 400;
            throw error;
          }
          const confirmed = payload.confirm === true || payload.autorizado === true;
          const pack = await dailyCapabilities.knowledge.preparePackage({
            destination: payload.destination ?? "founder",
            task: objective,
            query: payload.consulta ?? payload.query ?? objective,
            authorized: confirmed
          });
          const draft = {
            schema: "founder-delegation-draft-v0",
            dispatch: false,
            targetAgent: payload.targetAgent ?? "grok_build",
            objective,
            repo: payload.repo ?? "Alv3ga/kort-model",
            requiresHumanApproval: true
          };
          let routed = {
            decision: "DRAFT_PENDING_HUMAN",
            duplicate: false,
            task: { founderDraft: draft, status: "draft_pending_approval" }
          };
          if (confirmed) {
            routed = await aiCoordinator.planAndRoute(multiAgentInventory, {
              objective,
              repo: payload.repo ?? "Alv3ga/kort-model",
              scope: payload.proyecto ?? payload.scope ?? "espacio-kort",
              sensitivity: SENSITIVITY.PUBLIC_AUTHORIZED,
              requiredCapabilities: payload.requiredCapabilities ?? ["code_implementation"],
              preferredCapabilities: payload.preferredCapabilities ?? ["ui_integration", "kort_unified"],
              externalAuthorized: true
            });
          }
          const existingDraft = routed.task?.founderDraft ?? routed.existingTask?.founderDraft ?? draft;
          return {
            ok: true,
            dispatch: false,
            fullLibraryShared: false,
            authorized: confirmed && pack.authorized === true,
            exportable: confirmed && pack.authorized === true,
            requiresHumanConfirmation: !confirmed,
            pack,
            coordinacion: routed,
            founderDraft: { ...existingDraft, dispatch: false }
          };
        },
        listFollowUps: async () => followUpEngine.list(),
        pauseFollowUp: async (payload = {}) => followUpEngine.pause(payload.id ?? payload.target ?? payload.summary),
        resumeFollowUp: async (payload = {}) => followUpEngine.resume(payload.id ?? payload.target ?? payload.summary),
        deleteFollowUp: async (payload = {}) => followUpEngine.remove(payload.id ?? payload.target ?? payload.summary),
        listSubscriptions: async () => ({
          ok: true,
          autoActionExecuted: false,
          ...subscriptionRegistry.analyze()
        }),
        previewKortiaInvoice: async (payload = {}) => {
          const invoice = payload.factura ?? payload.invoice ?? payload;
          try {
            await kortRuntime.runAction("conversar", {
              sourceEvent: "kortia_preview_start",
              sourceEventDone: "kortia_preview"
            });
            const preview = await kortiaFinance.previewInvoice(invoice);
            return {
              ok: true,
              operacion: "compute",
              persisted: null,
              texto: preview.explanation,
              kortia: {
                sourceId: preview.sourceId,
                invoiceId: preview.invoiceId,
                deltas: preview.deltas,
                trace: preview.trace,
                registration: preview.registration,
                operation: preview.operation
              }
            };
          } catch (error) {
            await kortRuntime.runAction("error", { message: error.message ?? "kortia_preview_error" });
            error.status = httpStatusForWealthOsError(error);
            throw error;
          }
        },
        incorporateKortiaInvoice: async (payload = {}) => {
          const invoice = payload.factura ?? payload.invoice ?? payload;
          try {
            await kortRuntime.runAction("permiso_pendiente", {
              permisoId: invoice.documentSourceId ?? invoice.invoiceId ?? "factura",
              accionHumana: "kortia.incorporate"
            });
            await kortRuntime.runAction("permiso_concedido");
            const incorporated = await kortiaFinance.incorporateInvoice(invoice);
            await kortRuntime.runAction("revelacion", { sourceEvent: "kortia_registered" });
            return {
              ok: true,
              texto: incorporated.explanation,
              kortia: incorporated.kortiaPayload,
              reciboFacturaSha256: incorporated.receipt.receiptSha256,
              registration: incorporated.registration ?? incorporated.receipt.registration ?? null
            };
          } catch (error) {
            await kortRuntime.runAction("error", { message: error.message ?? "kortia_register_error" });
            error.status = error.status || httpStatusForWealthOsError(error);
            throw error;
          }
        },
        turn: async (text, options = {}) => {
          const language = resolveLanguage(options.language ?? options.idioma ?? "es");
          const locale = resolveLocale(options.locale, language);
          const finances = await financeTextFor(language);
          const stoppedNow = () => {
            const snap = kortRuntime.snapshot();
            return snap.state === "silencio" && snap.canInterrupt === false;
          };
          if (!stoppedNow()) {
            try {
              await kortRuntime.runAction("conversar", {
                sourceEvent: "http_conversar_start",
                sourceEventDone: "http_conversar_think"
              });
            } catch (error) {
              if (error?.code !== "STOP_ACTIVE") throw error;
            }
          }
          if (turnAbort.signal.aborted) armTurnAbort();
          const result = await reply({
            text,
            memory,
            session,
            proceduralRules,
            loadFounder,
            financeText: finances,
            chat: (messages, chatOptions = {}) => chat(messages, { ...chatOptions, signal: turnAbort.signal }),
            signal: turnAbort.signal,
            language,
            locale,
            missionRuntime,
            directorBridge,
            kortiaFinance,
            dailyCapabilities,
            privacyCoordinator,
            seal,
            personalBriefing,
            personalIntelligence,
            followUpEngine,
            smeFundObserver,
            silentMode: kortRuntime.snapshot()?.noMolestar === true
          });
          if (stoppedNow()) return result;
          try {
            if (result.failed) {
              await kortRuntime.runAction("error", { message: result.text ?? "turno_fallido" });
            } else {
              await kortRuntime.runAction("revelacion", { sourceEvent: "http_conversar" });
            }
          } catch (error) {
            if (error?.code !== "STOP_ACTIVE") throw error;
          }
          return result;
        }
      }
    });
    const address = server.address();
    console.log(`Conversación local en http://127.0.0.1:${address.port}`);
    console.log("Credencial local preparada en el perfil. El valor no se muestra.");
    await kortiaFinance.refreshWealthOsConnection();
    if (!kortiaFinance.wealthOsConfigured) {
      console.log(
        "Aviso: WealthOs no descubierto al arrancar (KORT_WEALTHOS_URL, %TEMP%/wealthos-kortia-bridge.json o 127.0.0.1:4319). Cada factura reintentará el descubrimiento; si sigue ausente, POST /kortia/factura responderá WEALTHOS_UNAVAILABLE (fail-closed)."
      );
    } else {
      console.log(`Puente WealthOs cálculo: ${kortiaFinance.wealthOsPreviewEndpoint}`);
      console.log(`Puente WealthOs registro: ${kortiaFinance.wealthOsRegisterEndpoint}`);
    }
    console.log("WealthOs se redescubre en cada factura y en /kortia/health; no queda fijado al arranque.");
    const followUpTimer = setInterval(() => {
      const snap = kortRuntime.snapshot();
      followUpEngine.tick({
        silentMode: snap?.noMolestar === true || snap?.state === "silencio"
      }).catch(() => {});
    }, 60_000);
    followUpTimer.unref?.();
    return;
  }

  if (say) {
    const result = await turn(say);
    if (result.failed) process.exitCode = 1;
    missionRuntime.close();
    dailyCapabilities.close();
    await proceduralRules.close();
    await memory.close();
    await session.close();
    return;
  }

  console.log(`Kort local · ${model} · memoria en ${home}`);
  console.log("El modelo no ejecuta acciones. Escribe salir para terminar.");
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    while (true) {
      const text = (await rl.question("> ")).trim();
      if (!text) continue;
      if (/^(?:salir|exit|quit)$/i.test(text)) break;
      await turn(text);
    }
  } finally {
    rl.close();
    missionRuntime.close();
    dailyCapabilities.close();
    await proceduralRules.close();
    await memory.close();
    await session.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});