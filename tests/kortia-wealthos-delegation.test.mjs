import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WEALTHOS_UNAVAILABLE } from "../src/mission/wealthos-invoice-contract.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { stubComputeInvoiceImpact } from "../src/mission/wealthos-stub-server.mjs";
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
  const expected = stubComputeInvoiceImpact(validateInvoiceInput(invoice), { marginalIrpfBps: 3700 });
  assert.equal(expected.taxes.vatSupportedCents, 21_000);

  const { bridge: bridge1, stub } = await createKortiaBridgeWithWealthOsStub({
    dataDir: dir,
    marginalIrpfBps: 3700
  });
  const incorporated = await bridge1.incorporateInvoice(invoice);
  assert.equal(incorporated.engineVersion, "wealthos-stub-tax-core-v1");
  assert.equal(incorporated.kortiaPayload.sourceId, "factura-sintetica-001");
  assert.equal(incorporated.kortiaPayload.delegatedFrom, "wealthos");
  assert.match(incorporated.receipt.receiptSha256, /^[a-f0-9]{64}$/);
  assert.equal(incorporated.impact.taxes.vatSupportedCents, expected.taxes.vatSupportedCents);
  assert.equal(incorporated.impact.liquidity.netPaidCents, expected.liquidity.netPaidCents);

  await stub.close();

  const bridge2 = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: null
  });
  const entries = await bridge2.listEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].engineVersion, "wealthos-stub-tax-core-v1");
  assert.equal(entries[0].receiptSha256, incorporated.receipt.receiptSha256);
  const month = await bridge2.getMonthTotals("2026-12");
  assert.equal(month.netCashDeltaCents, expected.liquidity.immediateNetCashDeltaCents);
});