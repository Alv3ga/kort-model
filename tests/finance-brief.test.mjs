import test from "node:test";
import assert from "node:assert/strict";
import { createFinanceBrief, validateNumericClaims } from "../src/finance-brief.mjs";

const entry = (id, amountCents, source = "demo:" + id) => ({ id, label: id, amountCents, source });
const snapshot = (assets, liabilities) => ({ asOf: "2026-12-15", currency: "EUR", assets, liabilities });

test("computes assets, liabilities and change in integer cents", () => {
  const current = snapshot([entry("cash", 12000)], [entry("debt", 2000)]);
  const previous = snapshot([entry("cash", 10000)], [entry("debt", 3000)]);
  const brief = createFinanceBrief({ current, previous });
  assert.equal(brief.netWorthCents, 10000);
  assert.equal(brief.changeCents, 3000);
  assert.deepEqual(brief.sources.map(s => s.source), ["demo:cash", "demo:debt"]);
});

test("rejects amounts without reliable source and duplicate identifiers", () => {
  assert.throws(() => createFinanceBrief({ current: snapshot([entry("x", 1, "")], []) }));
  assert.throws(() => createFinanceBrief({ current: snapshot([entry("x", 1)], [entry("x", 2)]) }));
  assert.throws(() => createFinanceBrief({ current: snapshot([entry("x", 1.5)], []) }));
});

test("works without history and rejects unsafe total", () => {
  assert.equal(createFinanceBrief({ current: snapshot([], []) }).changeCents, null);
  assert.throws(() => createFinanceBrief({ current: snapshot([
    entry("a", Number.MAX_SAFE_INTEGER), entry("b", 1)
  ], []) }));
});

test("hides a draft that changes a verified financial amount", () => {
  const brief = createFinanceBrief({ current: snapshot([entry("cash", 1250000)], [entry("debt", 100000)]) });
  assert.equal(validateNumericClaims("Efectivo: 12.500 ?; deuda: 1.000 ?", brief), true);
  assert.equal(validateNumericClaims("Efectivo: 1.250 ?; deuda: 1.000 ?", brief), false);
  assert.equal(validateNumericClaims("El 15/12/2026 subi� 999 ?", brief), false);
});

