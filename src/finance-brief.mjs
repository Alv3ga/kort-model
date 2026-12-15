// Public, read-only contract for synthetic finance snapshots. Amounts are integer cents.
function checkSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || snapshot.currency !== "EUR" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.asOf || "")) {
    throw new Error("Snapshot requires asOf (YYYY-MM-DD) and currency EUR");
  }
  const ids = new Set();
  for (const kind of ["assets", "liabilities"]) {
    if (!Array.isArray(snapshot[kind])) throw new Error(kind + " must be an array");
    for (const item of snapshot[kind]) {
      if (!item || !item.id || !item.label || !item.source ||
          !Number.isSafeInteger(item.amountCents) || item.amountCents < 0 ||
          ids.has(item.id)) throw new Error("Invalid or duplicate " + kind + " entry");
      ids.add(item.id);
    }
  }
}

function sum(items) {
  return items.reduce((total, item) => {
    const next = total + item.amountCents;
    if (!Number.isSafeInteger(next)) throw new Error("Amount exceeds safe integer range");
    return next;
  }, 0);
}

export function createFinanceBrief({ current, previous = null }) {
  checkSnapshot(current);
  if (previous) checkSnapshot(previous);
  const assetsCents = sum(current.assets);
  const liabilitiesCents = sum(current.liabilities);
  const netWorthCents = assetsCents - liabilitiesCents;
  const previousNetCents = previous ? sum(previous.assets) - sum(previous.liabilities) : null;
  return {
    asOf: current.asOf,
    currency: current.currency,
    assetsCents,
    liabilitiesCents,
    netWorthCents,
    changeCents: previous ? netWorthCents - previousNetCents : null,
    previousAsOf: previous?.asOf || null,
    sources: [...current.assets, ...current.liabilities].map(({ id, label, amountCents, source }) =>
      ({ id, label, amountCents, source }))
  };
}

export function formatFinanceBrief(brief) {
  const euro = cents => new Intl.NumberFormat("es-ES", {
    style: "currency", currency: "EUR"
  }).format(cents / 100);
  const lines = [
    "Resumen verificable · " + brief.asOf,
    "Activos: " + euro(brief.assetsCents),
    "Pasivos: " + euro(brief.liabilitiesCents),
    "Patrimonio neto: " + euro(brief.netWorthCents)
  ];
  if (brief.changeCents !== null) {
    lines.push("Variación desde " + brief.previousAsOf + ": " + euro(brief.changeCents));
  }
  lines.push("Origen de las cifras:");
  for (const item of brief.sources) lines.push("- " + item.label + ": " + euro(item.amountCents) + " [" + item.source + "]");
  return lines.join("\n");
}

// Conservative gate: a draft with an unrecognised numeric claim is hidden.
export function validateNumericClaims(draft, brief) {
  const allowed = new Set([
    brief.assetsCents, brief.liabilitiesCents, brief.netWorthCents,
    brief.changeCents, ...brief.sources.map(item => item.amountCents)
  ].filter(value => value !== null));
  const withoutDates = draft.replace(/\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/g, "");
  const tokens = withoutDates.match(/\d[\d.,]*/g) || [];
  return tokens.every(token => {
    const normalised = token.replace(/\./g, "").replace(",", ".");
    const cents = Math.round(Number(normalised) * 100);
    return Number.isSafeInteger(cents) && allowed.has(cents);
  });
}

