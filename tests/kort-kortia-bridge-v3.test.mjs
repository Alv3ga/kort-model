import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { startKortiaV2StubServer } from "../src/mission/kortia-v2-stub-server.mjs";
import { createWealthOsFinanceClient } from "../src/mission/wealthos-finance-client.mjs";
import {
  classifyKortiaEconomicQuery,
  detectUnsupportedKortiaCapability,
  runKortiaEconomicTurn
} from "../src/mission/kortia-economic-turn.mjs";
import {
  KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2,
  KORTIA_LIQUIDITY_BREAKDOWN_PATH,
  KORTIA_PATRIMONY_EVOLUTION_PATH,
  KORTIA_POSITION_PATH,
  KORTIA_REAL_ESTATE_DOSSIER_PATH,
  KORTIA_REAL_ESTATE_SCENARIOS_PATH,
  KORTIA_REAL_ESTATE_SUMMARY_PATH,
  validateProvenancedFigureV3
} from "../src/mission/wealthos-invoice-contract.mjs";

test("ProvenancedFigureV3 exige procedencia y UNKNOWN distinto de cero", () => {
  const ok = validateProvenancedFigureV3({
    fieldId: "netYield",
    value: 0.03,
    formatted: "0.03",
    source: "PropertyProfitabilityService",
    date: "2026-12-20",
    currency: "EUR",
    scope: "property",
    evidence: "DERIVED",
    validationStatus: "verified_engine"
  });
  assert.equal(ok.value, 0.03);
  assert.throws(
    () =>
      validateProvenancedFigureV3({
        fieldId: "unknownRent",
        value: 0,
        formatted: "0",
        source: "PropertyProfitabilityService",
        date: "2026-12-20",
        currency: "EUR",
        scope: "property",
        evidence: "UNKNOWN",
        validationStatus: "insufficient_data"
      }),
    /null/
  );
});

test("Bridge V3 responde las 5 rutas y V2 degrada con 404 honesto", async () => {
  const v2 = await startKortiaV2StubServer();
  const v3 = await startKortiaV2StubServer({ v3: true });
  const v2Client = createWealthOsFinanceClient({
    wealthOsUrl: v2.baseUrl,
    credential: v2.token
  });
  const v3Client = createWealthOsFinanceClient({
    wealthOsUrl: v3.baseUrl,
    credential: v3.token
  });
  try {
    await assert.rejects(() => v2Client.realEstateSummary({}), (error) => error.code === KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2);
    await assert.rejects(() => v2Client.patrimonyEvolution({}), (error) => error.code === KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2);

    const summary = await v3Client.realEstateSummary({});
    const scenarios = await v3Client.realEstateScenarios({});
    const dossier = await v3Client.realEstateDossier({});
    const evolution = await v3Client.patrimonyEvolution({});
    const liquidity = await v3Client.liquidityBreakdown({});
    assert.equal(summary.operation, "real_estate_summary");
    assert.equal(scenarios.mutatedRealState, false);
    assert.equal(dossier.figures[0].source, "kortia-v3-stub");
    assert.equal(evolution.figures[0].validationStatus, "synthetic_fixture");
    assert.equal(liquidity.figures[1].scope, "minor_protected");
    const unknown = summary.figures.find((figure) => figure.fieldId === "unknownRent");
    assert.equal(unknown.value, null);
    assert.equal(unknown.formatted, "—");
    assert.equal(v3.calls.some((call) => call.path === KORTIA_REAL_ESTATE_SUMMARY_PATH), true);
    assert.equal(v3.calls.some((call) => call.path === KORTIA_REAL_ESTATE_SCENARIOS_PATH), true);
    assert.equal(v3.calls.some((call) => call.path === KORTIA_REAL_ESTATE_DOSSIER_PATH), true);
    assert.equal(v3.calls.some((call) => call.path === KORTIA_PATRIMONY_EVOLUTION_PATH), true);
    assert.equal(v3.calls.some((call) => call.path === KORTIA_LIQUIDITY_BREAKDOWN_PATH), true);
  } finally {
    await v2.close();
    await v3.close();
  }
});

test("rentabilidad e histórico usan V3 si health lo anuncia y siguen fail-closed en V2", async () => {
  assert.equal(classifyKortiaEconomicQuery("¿Qué rentabilidad tienen mis viviendas?"), "capability_gap");
  assert.equal(
    classifyKortiaEconomicQuery("¿Qué rentabilidad tienen mis viviendas?", { bridgeV3: true }),
    "real_estate_summary"
  );
  assert.equal(detectUnsupportedKortiaCapability("Compara mi economía de los últimos 6 meses")?.id, "multi_month_history");
  assert.equal(
    detectUnsupportedKortiaCapability("Compara mi economía de los últimos 6 meses", { bridgeV3: true }),
    null
  );

  const v2 = await startKortiaV2StubServer();
  const v3 = await startKortiaV2StubServer({ v3: true });
  const v2Bridge = await createKortiaFinanceBridge({
    dataDir: await mkdtemp(path.join(tmpdir(), "kort-v3-fallback-")),
    wealthOsUrl: v2.baseUrl,
    wealthOsCredential: v2.token
  });
  const v3Bridge = await createKortiaFinanceBridge({
    dataDir: await mkdtemp(path.join(tmpdir(), "kort-v3-live-")),
    wealthOsUrl: v3.baseUrl,
    wealthOsCredential: v3.token
  });
  try {
    const fallback = await runKortiaEconomicTurn({
      text: "¿Qué rentabilidad tienen mis viviendas?",
      kortiaFinance: v2Bridge,
      kortiaExplain: "structured"
    });
    assert.equal(fallback.failed, true);
    assert.equal(fallback.code, KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2);
    assert.equal(v2.calls.some((call) => call.path === KORTIA_POSITION_PATH), false);
    assert.equal(v2.calls.some((call) => call.path === KORTIA_REAL_ESTATE_SUMMARY_PATH), false);

    const live = await runKortiaEconomicTurn({
      text: "¿Qué rentabilidad tienen mis viviendas?",
      kortiaFinance: v3Bridge,
      kortiaExplain: "structured"
    });
    assert.equal(live.failed, false);
    assert.equal(live.route, "real_estate_summary");
    assert.match(live.text, /grossYield=0.052/);
    assert.equal(v3.calls.some((call) => call.path === KORTIA_REAL_ESTATE_SUMMARY_PATH), true);
    assert.equal(v3.calls.some((call) => call.path === KORTIA_POSITION_PATH), false);

    const history = await runKortiaEconomicTurn({
      text: "Compara mi economía de los últimos 6 meses",
      kortiaFinance: v3Bridge,
      kortiaExplain: "structured"
    });
    assert.equal(history.failed, false);
    assert.equal(history.route, "patrimony_evolution");
    assert.match(history.text, /patrimonyTotal=4200/);
  } finally {
    await v2.close();
    await v3.close();
  }
});
