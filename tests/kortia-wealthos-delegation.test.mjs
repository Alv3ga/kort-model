import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WEALTHOS_UNAVAILABLE } from "../src/mission/wealthos-invoice-contract.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { stubCanonicalInvoiceImpact, STUB_ENGINE_VERSION } from "../src/mission/wealthos-stub-server.mjs";
import { toWealthOsInvoiceRequest, DEFAULT_WEALTHOS_INVOICE_PATH } from "../src/mission/wealthos-invoice-contract.mjs";
import { validateInvoiceInput } from "../src/mission/invoice-input.mjs";
import { createKortiaBridgeWithWealthOsStub } from "./helpers/wealthos-bridge-fixture.mjs";

test("sin KORT_WEALTHOS_URL: incorporateInvoice fail-closed WEALTHOS_UNAVAILABLE", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kortia-wo-off-"));
  const bridge = await createKortiaFinanceBridge({ dataDir: dir, wealthOsUrl: "" });
  const invoice = validateInvoiceInput({
    baseImposableCents: 10_000,
    date: "2026-12-01",
    documentSourceId: "off-1"
  });
  await assert.rejects(() => bridge.incorporateInvoice(invoice), (err) => {
    assert.equal(err.code, WEALTHOS_UNAVAILABLE);
    return true;
  });
});

test("delegación WealthOs: impacto vía stub, engineVersion + persistencia tras reinicio", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kortia-wo-deleg-"));
  const invoice = {
    baseImposableCents: 100_000,
    vatRateBps: 2100,
    irpfRetentionBps: 1500,
    category: "software",
    deductible: true,
    date: "2026-12-10",
    currency: "EUR",
    documentSourceId: "factura-sintetica-001",
    documentOrigin: "test_fixture"
  };
  const request = toWealthOsInvoiceRequest(validateInvoiceInput(invoice));
  assert.equal(request.invoice.invoiceId, "factura-sintetica-001");
  assert.equal(request.invoice.grossAmount, 1210);
  assert.equal(request.invoice.vatRate, 0.21);
  assert.equal(request.invoice.isSyntheticFixture, true);
  assert.equal(request.profileId, "kortia_lucia_synth_fixture_v1");
  assert.equal(request.profile, undefined);
  const expected = stubCanonicalInvoiceImpact(request.invoice, {
    operation: "register",
    registration: "created"
  });
  assert.equal(expected.deltas.liquidityMonthly, -1210);
  assert.ok(Array.isArray(expected.trace) && expected.trace.length >= 1);

  const { bridge: bridge1, stub } = await createKortiaBridgeWithWealthOsStub({
    dataDir: dir
  });
  assert.match(bridge1.wealthOsPreviewEndpoint, new RegExp(`${DEFAULT_WEALTHOS_INVOICE_PATH}$`));
  assert.match(bridge1.wealthOsRegisterEndpoint, /\/api\/kort\/invoice-register$/);
  const preview = await bridge1.previewInvoice(invoice);
  assert.equal(preview.operation, "compute");
  assert.equal(preview.persisted, null);
  assert.equal((await bridge1.listEntries()).length, 0);

  const incorporated = await bridge1.incorporateInvoice(invoice);
  assert.equal(incorporated.engineVersion, STUB_ENGINE_VERSION);
  assert.equal(incorporated.kortiaPayload.sourceId, expected.sourceId);
  assert.equal(incorporated.kortiaPayload.delegatedFrom, "wealthos");
  assert.equal(incorporated.registration, "created");
  assert.match(incorporated.receipt.receiptSha256, /^[a-f0-9]{64}$/);
  assert.equal(incorporated.impact.liquidity.immediateNetCashDeltaCents, -121_000);
  assert.deepEqual(incorporated.impact.deltas, expected.deltas);

  const replay = await bridge1.incorporateInvoice(invoice);
  assert.equal(replay.registration, "idempotent_replay");
  assert.equal(replay.receipt.receiptSha256, incorporated.receipt.receiptSha256);
  assert.equal((await bridge1.listEntries()).length, 1);

  await stub.close();

  const bridge2 = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: null
  });
  const entries = await bridge2.listEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].engineVersion, STUB_ENGINE_VERSION);
  assert.equal(entries[0].receiptSha256, incorporated.receipt.receiptSha256);
  const month = await bridge2.getMonthTotals("2026-12");
  assert.equal(month.netCashDeltaCents, -121_000);
});