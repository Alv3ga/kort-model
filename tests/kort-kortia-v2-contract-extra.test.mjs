import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { reply } from "../src/conversation.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { memorySession } from "../src/session.mjs";
import { createWealthOsFinanceClient } from "../src/mission/wealthos-finance-client.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { startKortiaV2StubServer } from "../src/mission/kortia-v2-stub-server.mjs";
import { startWealthOsStubServer } from "../src/mission/wealthos-stub-server.mjs";
import {
  KORTIA_NO_GO,
  KORTIA_UNAVAILABLE_FAIL_CLOSED,
  validateCashflowMonthlyPayload,
  validateCreatorEvaluatePayload,
  validateDocumentProposePayload,
  validateEventsPayload,
  validatePositionCurrentPayload,
  validateScenarioSimulatePayload,
  validateTaxPreviewPayload
} from "../src/mission/wealthos-invoice-contract.mjs";
import { classifyKortiaEconomicQuery } from "../src/mission/kortia-economic-turn.mjs";

const POSITION = {
  bankAccounts: [{ id: "a1", initialBalance: 12000, currency: "EUR" }],
  transactions: [],
  realEstateAssets: [{ id: "p1", name: "Piso", currentMarketValue: 220000, mortgageBalance: 100000 }],
  debts: [{ balance: 100000, currency: "EUR", assetId: "p1" }],
  investmentAssets: [{ currentValue: 25000 }]
};

async function withStub(fn) {
  const stub = await startKortiaV2StubServer();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: stub.baseUrl,
    credential: stub.token,
    allowDefaultLoopback: false
  });
  try {
    await fn({ stub, client });
  } finally {
    await stub.close();
  }
}

test("clasifica patrimonio hacia position-current", () => {
  assert.equal(classifyKortiaEconomicQuery("¿Cuál es mi patrimonio?"), "position");
});

test("clasifica flujo mensual hacia cashflow", () => {
  assert.equal(classifyKortiaEconomicQuery("flujo mensual de diciembre"), "cashflow");
});

test("clasifica estimación fiscal hacia tax-preview", () => {
  assert.equal(classifyKortiaEconomicQuery("estimación fiscal IRPF"), "tax");
});

test("clasifica actividad profesional hacia creator-evaluate", () => {
  assert.equal(classifyKortiaEconomicQuery("actividad profesional de creador"), "creator");
});

test("clasifica simulación hacia scenario-simulate", () => {
  assert.equal(classifyKortiaEconomicQuery("simulación de escenario"), "scenario");
});

test("clasifica propuesta documental", () => {
  assert.equal(classifyKortiaEconomicQuery("prepara una propuesta documental"), "document");
});

test("clasifica eventos y obligaciones", () => {
  assert.equal(classifyKortiaEconomicQuery("lista mis obligaciones y eventos"), "events");
});

test("un saludo no se clasifica como consulta Kortia", () => {
  assert.equal(classifyKortiaEconomicQuery("hola, ¿qué tal?"), null);
});

test("position-current sin cuentas usa el fixture sintético y no inventa otra cifra", async () => {
  await withStub(async ({ client }) => {
    const result = await client.positionCurrent({});
    assert.equal(result.provenance, "synthetic_fixture");
    assert.equal(result.netWorthEur, 4200);
    assert.equal(result.availableLiquidityEur, 4200);
  });
});

test("las peticiones v2 envían Bearer y no envían Origin", async () => {
  await withStub(async ({ stub }) => {
    const seen = [];
    const client = createWealthOsFinanceClient({
      wealthOsUrl: stub.baseUrl,
      credential: stub.token,
      allowDefaultLoopback: false,
      fetchImpl: async (url, init = {}) => {
        seen.push(init.headers ?? {});
        return fetch(url, init);
      }
    });
    await client.positionCurrent(POSITION);
    assert.equal(seen[0].authorization, `Bearer ${stub.token}`);
    assert.equal(seen[0].origin, undefined);
    assert.equal(seen[0].Origin, undefined);
  });
});

test("el stub rechaza Origin de navegador con 403", async () => {
  await withStub(async ({ stub }) => {
    const response = await fetch(`${stub.baseUrl}/api/kort/position-current`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${stub.token}`,
        "content-type": "application/json",
        origin: "http://localhost:5178"
      },
      body: "{}"
    });
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.equal(body.error, "browser_origin_rejected");
  });
});

test("health v2 no exige Bearer", async () => {
  await withStub(async ({ stub }) => {
    const response = await fetch(`${stub.baseUrl}/api/kort/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.contractV2, "kortia-economic-bridge/v2");
  });
});

test("autodescubrimiento lee wealthos-kortia-bridge.json", async () => {
  const stub = await startKortiaV2StubServer();
  const dir = await mkdtemp(path.join(tmpdir(), "kortia-disco-"));
  const discoveryPath = path.join(dir, "wealthos-kortia-bridge.json");
  const port = Number(new URL(stub.baseUrl).port);
  await writeFile(discoveryPath, JSON.stringify({ host: "127.0.0.1", port, token: stub.token, pid: 1 }));
  try {
    const client = createWealthOsFinanceClient({
      discoveryPath,
      allowDefaultLoopback: false,
      env: { KORT_WEALTHOS_DISCOVERY: discoveryPath }
    });
    const result = await client.positionCurrent(POSITION);
    assert.equal(result.netWorthEur, 157000);
  } finally {
    await stub.close();
  }
});

test("timeout v2 es fail-closed", async () => {
  const server = createServer(() => {});
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: `http://127.0.0.1:${port}`,
    credential: "t",
    allowDefaultLoopback: false,
    timeoutMs: 80
  });
  try {
    await assert.rejects(() => client.positionCurrent({}), (error) => error.code === KORTIA_UNAVAILABLE_FAIL_CLOSED);
  } finally {
    server.close();
  }
});

test("5xx de Kortia es fail-closed", async () => {
  const server = createServer((req, res) => {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "wealthos_storage_failed" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: `http://127.0.0.1:${port}`,
    credential: "t",
    allowDefaultLoopback: false
  });
  try {
    await assert.rejects(() => client.cashflowMonthly({ period: "2026-12" }), (error) => {
      assert.equal(error.code, KORTIA_UNAVAILABLE_FAIL_CLOSED);
      assert.equal(error.httpStatus, 500);
      return true;
    });
  } finally {
    server.close();
  }
});

test("403 de simulación remota queda fail-closed", async () => {
  const server = createServer((req, res) => {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "simulation_cannot_mutate_reality" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: `http://127.0.0.1:${port}`,
    credential: "t",
    allowDefaultLoopback: false
  });
  try {
    await assert.rejects(() => client.scenarioSimulate({}), (error) => error.httpStatus === 403);
  } finally {
    server.close();
  }
});

test("validador de posición rechaza un envelope sin cifras", () => {
  assert.throws(() => validatePositionCurrentPayload({ contract: "kortia-economic-bridge/v2" }), /v2|engine|netWorth/);
});

test("validador de cashflow rechaza un period distinto", () => {
  assert.throws(
    () =>
      validateCashflowMonthlyPayload(
        {
          contract: "kortia-economic-bridge/v2",
          operation: "cashflow_monthly",
          persisted: null,
          usesLlm: false,
          engine: "buildMonthlyFinancialTruth",
          provenance: "real_engine",
          period: "2026-11",
          income: { observed: 1 },
          transfersExcluded: { observed: 0 },
          monthlyNetCashFlow: { observed: 1 }
        },
        "2026-12"
      ),
    /period/
  );
});

test("validador fiscal trata unsupported como NO_GO", () => {
  assert.throws(
    () =>
      validateTaxPreviewPayload({
        contract: "kortia-economic-bridge/v2",
        operation: "tax_preview",
        persisted: null,
        usesLlm: false,
        coverageLevel: "unsupported",
        decision: "NO_GO",
        result: null
      }),
    (error) => error.code === KORTIA_NO_GO
  );
});

test("validador profesional rechaza incomplete", () => {
  assert.throws(
    () =>
      validateCreatorEvaluatePayload({
        contract: "kortia-economic-bridge/v2",
        operation: "creator_evaluate",
        persisted: null,
        usesLlm: false,
        incomplete: true,
        missingData: []
      }),
    (error) => error.code === KORTIA_NO_GO
  );
});

test("validador de simulación rechaza mutatedRealState", () => {
  assert.throws(
    () =>
      validateScenarioSimulatePayload({
        contract: "kortia-economic-bridge/v2",
        operation: "scenario_simulate",
        persisted: null,
        usesLlm: false,
        mutatedRealState: true,
        engine: "crossEngineOrchestrator",
        state: { status: "completo", figures: [] }
      }),
    /mutar/
  );
});

test("validador de eventos exige count coherente", () => {
  assert.throws(
    () =>
      validateEventsPayload({
        contract: "kortia-economic-bridge/v2",
        operation: "events",
        persisted: null,
        usesLlm: false,
        asOfDate: "2026-12-20",
        count: 2,
        events: []
      }),
    /count/
  );
});

test("validador documental exige PENDING_CONFIRMATION", () => {
  assert.throws(
    () =>
      validateDocumentProposePayload({
        contract: "kortia-economic-bridge/v2",
        operation: "document_propose",
        persisted: null,
        usesLlm: false,
        confirmed: true,
        requiresUserAuthority: true,
        permissionsGranted: [],
        trustLevel: "untrusted_data",
        proposal: { status: "CONFIRMED" }
      }),
    /confirmar|PENDING_CONFIRMATION/
  );
});

test("v1 invoice-impact sigue operativo junto al cliente v2", async () => {
  const stub = await startWealthOsStubServer();
  try {
    const client = createWealthOsFinanceClient({ wealthOsUrl: stub.baseUrl, credential: stub.token });
    const preview = await client.previewInvoiceImpact({
      baseImposableCents: 100_000,
      vatRateBps: 2100,
      date: "2026-12-10",
      documentSourceId: "SYNTH-2026-0042",
      documentOrigin: "test_fixture"
    });
    assert.equal(preview.operation, "compute");
    assert.equal(preview.persisted, null);
  } finally {
    await stub.close();
  }
});

test("v1 invoice-register sigue idempotente en el stub", async () => {
  const stub = await startWealthOsStubServer();
  try {
    const client = createWealthOsFinanceClient({ wealthOsUrl: stub.baseUrl, credential: stub.token });
    const invoice = {
      baseImposableCents: 100_000,
      vatRateBps: 2100,
      date: "2026-12-10",
      documentSourceId: "SYNTH-2026-0099",
      documentOrigin: "test_fixture"
    };
    const created = await client.registerInvoice(invoice);
    const replay = await client.registerInvoice(invoice);
    assert.equal(created.registration, "created");
    assert.equal(replay.registration, "idempotent_replay");
  } finally {
    await stub.close();
  }
});

test("conversación de eventos conserva count y asOfDate", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v2-events-"));
  const memory = await openMemory(dir);
  const stub = await startKortiaV2StubServer();
  const bridge = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token
  });
  try {
    const result = await reply({
      text: "Lista mis obligaciones y eventos a 2026-12-20",
      memory,
      session: memorySession(),
      kortiaFinance: bridge,
      kortiaPayload: { asOfDate: "2026-12-20" },
      kortiaExplain: "structured"
    });
    assert.match(result.text, /asOfDate=2026-12-20/);
    assert.match(result.text, /count=1/);
  } finally {
    await stub.close();
    await memory.close();
  }
});

test("conversación sin periodo de flujo no inventa el mes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-v2-noperiod-"));
  const memory = await openMemory(dir);
  const stub = await startKortiaV2StubServer();
  const bridge = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token
  });
  try {
    const result = await reply({
      text: "Muéstrame el flujo mensual",
      memory,
      session: memorySession(),
      kortiaFinance: bridge,
      kortiaExplain: "structured"
    });
    assert.equal(result.failed, true);
    assert.match(result.text, /KORTIA_NO_GO/);
    assert.equal(stub.calls.some((call) => call.path === "/api/kort/cashflow-monthly"), false);
  } finally {
    await stub.close();
    await memory.close();
  }
});

test("cancel sin operación en vuelo devuelve cancelled 0", async () => {
  await withStub(async ({ client }) => {
    const result = await client.cancel();
    assert.equal(result.ok, true);
    assert.equal(result.cancelled, 0);
  });
});

test("tras revoke el health sigue público y las rutas autenticadas no", async () => {
  await withStub(async ({ client, stub }) => {
    await client.revoke();
    const health = await fetch(`${stub.baseUrl}/api/kort/health`);
    const body = await health.json();
    assert.equal(body.revoked, true);
    await assert.rejects(() => client.events({ asOfDate: "2026-12-20" }), (error) => error.httpStatus === 401);
  });
});

test("cliente rechaza una URL que no es loopback", async () => {
  const client = createWealthOsFinanceClient({ wealthOsUrl: "http://example.com:4319", credential: "t" });
  await assert.rejects(() => client.positionCurrent({}), /loopback|fail-closed/);
});

test("JSON inválido de Kortia no se acepta como patrimonio", async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("no-json");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: `http://127.0.0.1:${port}`,
    credential: "t",
    allowDefaultLoopback: false
  });
  try {
    await assert.rejects(() => client.positionCurrent({}), (error) => error.code === KORTIA_UNAVAILABLE_FAIL_CLOSED);
  } finally {
    server.close();
  }
});

test("respuesta v2 que persiste se rechaza", async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        contract: "kortia-economic-bridge/v2",
        operation: "position_current",
        persisted: { table: "x" },
        usesLlm: false,
        engine: "computeCurrentFinancialPosition+computeCurrentCash",
        provenance: "real_engine",
        netWorthEur: 1,
        availableLiquidityEur: 1,
        liquidityEqualsNetWorth: false
      })
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: `http://127.0.0.1:${port}`,
    credential: "t",
    allowDefaultLoopback: false
  });
  try {
    await assert.rejects(() => client.positionCurrent({}), (error) => error.code === KORTIA_UNAVAILABLE_FAIL_CLOSED);
  } finally {
    server.close();
  }
});

test("respuesta v2 con usesLlm true se rechaza", async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        contract: "kortia-economic-bridge/v2",
        operation: "position_current",
        persisted: null,
        usesLlm: true,
        engine: "x",
        provenance: "real_engine",
        netWorthEur: 1,
        availableLiquidityEur: 1,
        liquidityEqualsNetWorth: false
      })
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const client = createWealthOsFinanceClient({
    wealthOsUrl: `http://127.0.0.1:${port}`,
    credential: "t",
    allowDefaultLoopback: false
  });
  try {
    await assert.rejects(() => client.positionCurrent({}), (error) => error.code === KORTIA_UNAVAILABLE_FAIL_CLOSED);
  } finally {
    server.close();
  }
});
