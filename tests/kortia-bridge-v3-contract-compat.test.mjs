import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createWealthOsFinanceClient } from "../src/mission/wealthos-finance-client.mjs";
import {
  KORTIA_V3_BRIDGE_CONTRACT_ID,
  validateRealEstateSummaryPayload,
  validateRealEstateScenariosPayload,
  validateRealEstateDossierPayload,
  validatePatrimonyEvolutionPayload,
  validateLiquidityBreakdownPayload
} from "../src/mission/wealthos-invoice-contract.mjs";

function fig(fieldId, value, formatted, source, scope, unit = "money", evidence = "DERIVED", validationStatus = "verified_engine") {
  return { fieldId, value, formatted, source, date: "2026-12-20", currency: "EUR", unit, scope, evidence, validationStatus };
}

test("Bridge V3 contrato versionado: 5/5 rutas productor WealthOs pasan assertV3Envelope sin relajarlo y sin duplicados", () => {
  const schema = JSON.parse(fs.readFileSync(path.resolve("docs/contratos/kortia-economic-bridge-v3.schema.json"), "utf8"));
  assert.equal(schema.contractVersion, KORTIA_V3_BRIDGE_CONTRACT_ID);

  const payloads = [
    {
      validate: validateRealEstateSummaryPayload,
      body: {
        contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
        operation: "real_estate_summary",
        operationKind: "query",
        persisted: null,
        usesLlm: false,
        mutatedRealState: false,
        asOf: "2026-12-20",
        year: 2026,
        consolidatedIncome: fig("consolidated.income", 13200, "13.200,00 €", "RealEstateConsolidatedService", "property"),
        properties: [],
        vacantCount: 0,
        occupiedCount: 1,
        figures: [fig("consolidated.income", 13200, "13.200,00 €", "RealEstateConsolidatedService", "property")]
      }
    },
    {
      validate: validateRealEstateScenariosPayload,
      body: {
        contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
        operation: "real_estate_scenarios",
        operationKind: "simulate",
        persisted: null,
        usesLlm: false,
        mutatedRealState: false,
        status: "ok",
        kind: "sale",
        netProceeds: fig("scenario.netProceeds", 210000, "210.000,00 €", "transmissionNetProceeds", "property"),
        figures: [fig("scenario.netProceeds", 210000, "210.000,00 €", "transmissionNetProceeds", "property")]
      }
    },
    {
      validate: validateRealEstateDossierPayload,
      body: {
        contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
        operation: "real_estate_dossier",
        operationKind: "query",
        persisted: null,
        usesLlm: false,
        mutatedRealState: false,
        status: "ok",
        propertyId: "re-1",
        completenessScore: 85,
        missingFields: [],
        alerts: [],
        documents: [],
        figures: [
          fig("dossier.re-1.completenessScore", 85, "85 %", "PropertyCompletenessService", "property", "ratio"),
          fig("dossier.re-1.documentsCount", 1, "1 EUR", "realEstateBridgeV3", "property", "count", "OBSERVED")
        ]
      }
    },
    {
      validate: validatePatrimonyEvolutionPayload,
      body: {
        contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
        operation: "patrimony_evolution",
        operationKind: "query",
        persisted: null,
        usesLlm: false,
        mutatedRealState: false,
        asOf: "2026-12-20",
        currentNetWorth: fig("patrimony.currentNetWorth", 42000, "42.000,00 €", "computeCurrentPosition", "consolidated_household"),
        figures: [fig("patrimony.currentNetWorth", 42000, "42.000,00 €", "computeCurrentPosition", "consolidated_household")]
      }
    },
    {
      validate: validateLiquidityBreakdownPayload,
      body: {
        contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
        operation: "liquidity_breakdown",
        operationKind: "query",
        persisted: null,
        usesLlm: false,
        mutatedRealState: false,
        asOf: "2026-12-20",
        adultAvailable: fig("adultAvailable", 13500, "13.500,00 €", "liquidityBreakdown", "consolidated_household"),
        minorProtectedLiquidity: fig("minorProtectedLiquidity", 1900, "1.900,00 €", "computeCurrentCash", "minor_protected"),
        figures: [
          fig("adultAvailable", 13500, "13.500,00 €", "liquidityBreakdown", "consolidated_household"),
          fig("minorProtectedLiquidity", 1900, "1.900,00 €", "computeCurrentCash", "minor_protected")
        ]
      }
    }
  ];

  for (const item of payloads) {
    const checked = item.validate(item.body);
    assert.equal(checked.persisted, null);
    assert.equal(checked.usesLlm, false);
    assert.equal(checked.mutatedRealState, false);
    const ids = checked.figures.map((f) => f.fieldId);
    assert.equal(new Set(ids).size, ids.length, "No puede haber fieldId duplicados en figures[]");
  }

  // assertV3Envelope sigue siendo estricto: rechaza falta de figures[] y mutatedRealState != false
  assert.throws(
    () => validateRealEstateSummaryPayload({ contract: KORTIA_V3_BRIDGE_CONTRACT_ID, operation: "real_estate_summary", persisted: null, usesLlm: false }),
    /figures\[\]/
  );
  assert.throws(
    () => validateRealEstateScenariosPayload({
      contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
      operation: "real_estate_scenarios",
      persisted: null,
      usesLlm: false,
      mutatedRealState: true,
      figures: [fig("s.1", 10, "10,00 €", "e", "property")]
    }),
    /mutar/
  );
});

test("Bridge V3 cliente real: exige 401 sin token / token inválido / token revocado", async () => {
  let revoked = false;
  const validToken = "kort-v3-compat-token";
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (req.url === "/api/kort/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, appConnected: true, contractV3: KORTIA_V3_BRIDGE_CONTRACT_ID, revoked }));
      return;
    }
    if (auth !== "Bearer " + validToken) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (revoked) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "token_revoked" }));
      return;
    }
    if (req.url === "/api/kort/revoke") {
      revoked = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, revoked: true }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      contract: KORTIA_V3_BRIDGE_CONTRACT_ID,
      operation: "liquidity_breakdown",
      persisted: null,
      usesLlm: false,
      mutatedRealState: false,
      figures: [fig("adultAvailable", 13500, "13.500,00 €", "liquidityBreakdown", "consolidated_household")]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = "http://127.0.0.1:" + port;
  try {
    const noToken = createWealthOsFinanceClient({ baseUrl, token: "" });
    await assert.rejects(() => noToken.liquidityBreakdown({}), (e) => e.httpStatus === 401);
    const badToken = createWealthOsFinanceClient({ baseUrl, token: "wrong-token" });
    await assert.rejects(() => badToken.liquidityBreakdown({}), (e) => e.httpStatus === 401);
    const okClient = createWealthOsFinanceClient({ baseUrl, token: validToken });
    const ok = await okClient.liquidityBreakdown({});
    assert.equal(ok.figures[0].fieldId, "adultAvailable");
    await okClient.revoke();
    await assert.rejects(() => okClient.liquidityBreakdown({}), (e) => e.httpStatus === 401);
  } finally {
    server.close();
  }
});
