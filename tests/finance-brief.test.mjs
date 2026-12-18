import test from "node:test";
import assert from "node:assert/strict";
import {
  createFinanceBrief,
  formatFinanceBrief,
  resolveFinanceSummary,
  validateFactSelection,
  validateNumericClaims
} from "../src/finance-brief.mjs";

const entry = (id, amountCents, source = "demo:" + id) => ({ id, label: id, amountCents, source });
const snapshot = (assets, liabilities, asOf = "2026-12-15") => ({ asOf, currency: "EUR", assets, liabilities });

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
  assert.equal(validateNumericClaims("Efectivo: 12.500 €; deuda: 1.000 €", brief), true);
  assert.equal(validateNumericClaims("Efectivo: 1.250 €; deuda: 1.000 €", brief), false);
  assert.equal(validateNumericClaims("El 15/12/2026 subió 999 €", brief), false);
});

test("renders amounts, period and sources from verified fact references", () => {
  const current = snapshot([entry("cash", 1250000)], [entry("loan", 9100000)], "2026-12-15");
  const previous = snapshot([entry("cash", 1000000)], [entry("loan", 9250000)], "2026-11-15");
  const brief = createFinanceBrief({ current, previous });
  const selection = JSON.stringify({
    selectedFacts: [
      { id: "current:item:cash", asOf: "2026-12-15" },
      { id: "previous:item:cash", asOf: "2026-11-15" }
    ]
  });
  const resolved = resolveFinanceSummary(selection, brief);
  assert.equal(resolved.usedSelection, true);
  assert.match(resolved.text, /2026-11-15 -> 2026-12-15/);
  assert.match(resolved.text, /4000,00/);
  assert.match(resolved.text, /12\.500,00/);
  assert.match(resolved.text, /10\.000,00/);
  assert.match(resolved.text, /\[demo:cash\]/);
});

test("rejects non-existent fact reference and preserves current summary", () => {
  const brief = createFinanceBrief({ current: snapshot([entry("cash", 1250000)], []) });
  const check = validateFactSelection({ selectedFacts: [{ id: "current:item:crypto", asOf: "2026-12-15" }] }, brief);
  assert.equal(check.valid, false);
  const resolved = resolveFinanceSummary({ selectedFacts: [{ id: "current:item:crypto", asOf: "2026-12-15" }] }, brief);
  assert.equal(resolved.usedSelection, false);
  assert.equal(resolved.text, formatFinanceBrief(brief));
});

test("rejects real figure attributed to the wrong month and preserves current summary", () => {
  const current = snapshot([entry("cash", 1250000)], [], "2026-12-15");
  const previous = snapshot([entry("cash", 1000000)], [], "2026-11-15");
  const brief = createFinanceBrief({ current, previous });

  const wrongPeriod = resolveFinanceSummary({
    selectedFacts: [{ id: "previous:item:cash", asOf: "2026-12-15" }]
  }, brief);
  assert.equal(wrongPeriod.usedSelection, false);
  assert.equal(wrongPeriod.text, formatFinanceBrief(brief));

  const wrongMonthAmount = resolveFinanceSummary({
    selectedFacts: [{ id: "current:item:cash", asOf: "2026-12-15", amountCents: 1000000 }]
  }, brief);
  assert.equal(wrongMonthAmount.usedSelection, false);
  assert.equal(wrongMonthAmount.text, formatFinanceBrief(brief));
});

test("rejects previous-month references when previous month is absent and indicates no comparison", () => {
  const brief = createFinanceBrief({ current: snapshot([entry("cash", 1250000)], [], "2026-12-15") });
  const missingChange = resolveFinanceSummary({
    selectedFacts: [{ id: "change:netWorth", asOf: "2026-12-15" }]
  }, brief);
  assert.equal(missingChange.usedSelection, false);
  assert.equal(missingChange.text, formatFinanceBrief(brief));

  const missingPrevItem = resolveFinanceSummary({
    selectedFacts: [{ id: "previous:item:cash", asOf: "2026-11-15" }]
  }, brief);
  assert.equal(missingPrevItem.usedSelection, false);
  assert.equal(missingPrevItem.text, formatFinanceBrief(brief));

  const validCurrentOnly = resolveFinanceSummary({
    selectedFacts: [{ id: "current:item:cash", asOf: "2026-12-15" }]
  }, brief);
  assert.equal(validCurrentOnly.usedSelection, true);
  assert.match(validCurrentOnly.text, /Patrimonio neto \(2026-12-15\): 12\.500,00/);
  assert.match(validCurrentOnly.text, /no se puede comparar/i);
});

test("keeps item with id netWorth separate from total netWorth fact", () => {
  const current = snapshot(
    [entry("netWorth", 500000, "demo:cuenta"), entry("cash", 1000000, "demo:cash")],
    [entry("debt", 200000, "demo:debt")],
    "2026-12-15"
  );
  const brief = createFinanceBrief({ current });
  const resolved = resolveFinanceSummary({
    selectedFacts: [{ id: "current:item:netWorth", asOf: "2026-12-15" }]
  }, brief);
  assert.equal(resolved.usedSelection, true);
  assert.match(resolved.text, /Patrimonio neto \(2026-12-15\): 13\.000,00/);
  assert.match(resolved.text, /netWorth \(2026-12-15\): 5000,00/);
});

test("includes current net worth when model selects only variation and previous net worth", () => {
  const current = snapshot(
    [entry("cash", 1250000), entry("home", 24000000)],
    [entry("loan", 9100000)],
    "2026-12-15"
  );
  const previous = snapshot(
    [entry("cash", 1000000), entry("home", 24000000)],
    [entry("loan", 9250000)],
    "2026-11-15"
  );
  const brief = createFinanceBrief({ current, previous });
  const qwenSelection = JSON.stringify({
    selectedFacts: [
      { id: "change:netWorth", asOf: "2026-12-15" },
      { id: "previous:total:netWorth", asOf: "2026-11-15" }
    ]
  });
  const resolved = resolveFinanceSummary(qwenSelection, brief);
  assert.equal(resolved.usedSelection, true);
  assert.match(resolved.text, /Patrimonio neto \(2026-12-15\): 161\.500,00/);
  assert.match(resolved.text, /Variación del patrimonio neto \(2026-11-15 -> 2026-12-15\): 4000,00/);
  assert.match(resolved.text, /Patrimonio neto \(2026-11-15\): 157\.500,00/);
  assert.equal(resolved.text.match(/Variación del patrimonio neto/g).length, 1);
});

