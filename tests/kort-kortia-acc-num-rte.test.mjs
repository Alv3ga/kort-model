import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reply } from "../src/conversation.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { memorySession } from "../src/session.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { startKortiaV2StubServer } from "../src/mission/kortia-v2-stub-server.mjs";
import {
  classifyKortiaEconomicQuery,
  explanationPreservesKortiaFigures,
  parseLocaleAmount,
  runKortiaEconomicTurn
} from "../src/mission/kortia-economic-turn.mjs";
import {
  INSUFFICIENT_BRIDGE_CAPABILITY,
  KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2,
  KORTIA_POSITION_PATH
} from "../src/mission/wealthos-invoice-contract.mjs";

const POSITION_RESULT = {
  engine: "wealthPositionEngine",
  provenance: "real_engine",
  netWorthEur: 4200,
  availableLiquidityEur: 4200
};

test("ACC-NUM-01 parsea importes es-ES y canónicos sin floats", () => {
  const cases = [
    ["4200", "es-ES", "4200"],
    ["4.200", "es-ES", "4200"],
    ["4.200,00", "es-ES", "4200"],
    ["4.200,00 €", "es-ES", "4200"],
    ["4200 EUR", "es-ES", "4200"],
    ["4,200.00", "en-US", "4200"],
    ["579,57", "es-ES", "579.57"],
    ["579.57", "es-ES", "579.57"],
    ["1.250.000,50", "es-ES", "1250000.5"],
    ["-350,25", "es-ES", "-350.25"],
    ["18,5 %", "es-ES", "18.5"]
  ];
  for (const [raw, locale, canonical] of cases) {
    const parsed = parseLocaleAmount(raw, { locale });
    assert.equal(parsed.ok, true, raw);
    assert.equal(parsed.canonical, canonical, raw);
  }
});

test("ACC-NUM-01 4.200 no se normaliza igual en es-ES y en-US", () => {
  assert.equal(parseLocaleAmount("4.200", { locale: "es-ES" }).canonical, "4200");
  assert.equal(parseLocaleAmount("4.200", { locale: "en-US" }).canonical, "4.2");
});

test("ACC-NUM-01 acepta formato locale y rechaza cifras alteradas o ambiguas", () => {
  const base = "engine=wealthPositionEngine provenance=real_engine";
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio 4200 liquidez 4200`, "position", POSITION_RESULT, {
      locale: "es-ES",
      currency: "EUR"
    }),
    true
  );
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio 4.200 liquidez 4.200,00 €`, "position", POSITION_RESULT, {
      locale: "es-ES",
      currency: "EUR"
    }),
    true
  );
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio 4,200.00 liquidez 4,200.00`, "position", POSITION_RESULT, {
      locale: "en-US",
      currency: "USD"
    }),
    true
  );
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio 4.200 liquidez 4.200`, "position", POSITION_RESULT, {
      locale: "en-US",
      currency: "USD"
    }),
    false
  );
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio 4300 liquidez 4200`, "position", POSITION_RESULT, {
      locale: "es-ES"
    }),
    false
  );
  assert.equal(
    explanationPreservesKortiaFigures(
      `${base} patrimonio 1.250.000,50 liquidez 1.250.000,50`,
      "position",
      { ...POSITION_RESULT, netWorthEur: 1250000.5, availableLiquidityEur: 1250000.5 },
      { locale: "es-ES" }
    ),
    true
  );
  assert.equal(
    explanationPreservesKortiaFigures(
      `${base} patrimonio -350,25 liquidez -350,25`,
      "position",
      { ...POSITION_RESULT, netWorthEur: -350.25, availableLiquidityEur: -350.25 },
      { locale: "es-ES" }
    ),
    true
  );
  assert.equal(
    explanationPreservesKortiaFigures(
      "engineUsed=es-irpf-2025-motor provenance=real_engine coverageLevel=fully_supported decision=GO resultado 579,57 cuota 6.679,57",
      "tax",
      {
        engineUsed: "es-irpf-2025-motor",
        provenance: "real_engine",
        coverageLevel: "fully_supported",
        decision: "GO",
        result: { valores: { resultado: 579.57, cuota_liquida_total: 6679.57 } }
      },
      { locale: "es-ES" }
    ),
    true
  );
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio 12.000 liquidez 157.000`, "position", {
      engine: "wealthPositionEngine",
      provenance: "real_engine",
      netWorthEur: 157000,
      availableLiquidityEur: 12000
    }),
    false
  );
  assert.equal(
    explanationPreservesKortiaFigures(`${base} patrimonio $4,200.00 liquidez $4,200.00`, "position", POSITION_RESULT, {
      locale: "en-US",
      currency: "EUR"
    }),
    false
  );
});

test("ACC-NUM-01 la conversación acepta 4.200 es-ES y no dispara fallback", async () => {
  const memory = await openMemory(await mkdtemp(path.join(tmpdir(), "kort-acc-num-")));
  const stub = await startKortiaV2StubServer();
  const bridge = await createKortiaFinanceBridge({
    dataDir: await mkdtemp(path.join(tmpdir(), "kort-acc-num-bridge-")),
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token
  });
  try {
    const result = await reply({
      text: "¿Cuál es mi patrimonio y mi liquidez disponible?",
      memory,
      session: memorySession(),
      kortiaFinance: bridge,
      locale: "es-ES",
      currency: "EUR",
      chat: async () =>
        "engine=computeCurrentFinancialPosition+computeCurrentCash provenance=synthetic_fixture patrimonio 4.200 € y liquidez 4.200,00 €."
    });
    assert.equal(result.modelUsed, true);
    assert.match(result.text, /4\.200/);
    assert.doesNotMatch(result.text, /netWorthEur=/);
    assert.equal(result.kortia.netWorthEur, 4200);
  } finally {
    await stub.close();
    await memory.close();
  }
});

test("ACC-RTE-01 rentabilidad de viviendas no se finge como position-current", async () => {
  assert.equal(classifyKortiaEconomicQuery("¿Qué rentabilidad tienen mis viviendas?"), "capability_gap");
  assert.equal(classifyKortiaEconomicQuery("¿Cuál es mi patrimonio?"), "position");
  const stub = await startKortiaV2StubServer();
  const memory = await openMemory(await mkdtemp(path.join(tmpdir(), "kort-acc-rte-")));
  const bridge = await createKortiaFinanceBridge({
    dataDir: await mkdtemp(path.join(tmpdir(), "kort-acc-rte-bridge-")),
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token
  });
  let chatCalled = false;
  try {
    const outcome = await runKortiaEconomicTurn({
      text: "¿Qué rentabilidad tienen mis viviendas?",
      kortiaFinance: bridge,
      chat: async () => {
        chatCalled = true;
        return "La rentabilidad es 7,4 %.";
      }
    });
    assert.equal(outcome.failed, true);
    assert.equal(outcome.code, KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2);
    assert.equal(outcome.limitation, INSUFFICIENT_BRIDGE_CAPABILITY);
    assert.match(outcome.text, /patrimonio/);
    assert.match(outcome.text, /flujo mensual/);
    assert.doesNotMatch(outcome.text, /7,4/);
    assert.equal(chatCalled, false);
    assert.equal(stub.calls.some((call) => call.path === KORTIA_POSITION_PATH), false);

    const conversation = await reply({
      text: "¿Qué rentabilidad tienen mis viviendas?",
      memory,
      session: memorySession(),
      kortiaFinance: bridge,
      chat: async () => {
        chatCalled = true;
        return "La rentabilidad neta es 7,4 %.";
      }
    });
    assert.equal(conversation.failed, true);
    assert.match(conversation.text, /KORTIA_CAPABILITY_NOT_EXPOSED_IN_V2/);
    assert.equal(chatCalled, false);
  } finally {
    await stub.close();
    await memory.close();
  }
});

test("ACC-RTE-01 comparativa multi-mes no se resuelve con un solo cashflow", () => {
  assert.equal(classifyKortiaEconomicQuery("Compara mi economía de los últimos 6 meses"), "capability_gap");
  assert.equal(classifyKortiaEconomicQuery("¿Cómo ha cambiado mi economía?"), "cashflow");
});
