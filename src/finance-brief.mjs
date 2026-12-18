// Public, read-only contract for synthetic finance snapshots. Amounts are integer cents.
import { financeGlossary, resolveLanguage, t } from "./i18n/index.mjs";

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

function uniqueSources(items) {
  return [...new Set(items.map(item => item.source))];
}

function buildSnapshotFacts(prefix, snapshot) {
  const assetsCents = sum(snapshot.assets);
  const liabilitiesCents = sum(snapshot.liabilities);
  const netWorthCents = assetsCents - liabilitiesCents;
  const allItems = [...snapshot.assets, ...snapshot.liabilities];
  return [
    {
      id: prefix + ":total:assets",
      kind: "total",
      label: "Activos",
      amountCents: assetsCents,
      asOf: snapshot.asOf,
      previousAsOf: null,
      sources: uniqueSources(snapshot.assets)
    },
    {
      id: prefix + ":total:liabilities",
      kind: "total",
      label: "Pasivos",
      amountCents: liabilitiesCents,
      asOf: snapshot.asOf,
      previousAsOf: null,
      sources: uniqueSources(snapshot.liabilities)
    },
    {
      id: prefix + ":total:netWorth",
      kind: "total",
      label: "Patrimonio neto",
      amountCents: netWorthCents,
      asOf: snapshot.asOf,
      previousAsOf: null,
      sources: uniqueSources(allItems)
    },
    ...snapshot.assets.map(item => ({
      id: prefix + ":item:" + item.id,
      kind: "asset",
      label: item.label,
      amountCents: item.amountCents,
      asOf: snapshot.asOf,
      previousAsOf: null,
      sources: [item.source]
    })),
    ...snapshot.liabilities.map(item => ({
      id: prefix + ":item:" + item.id,
      kind: "liability",
      label: item.label,
      amountCents: item.amountCents,
      asOf: snapshot.asOf,
      previousAsOf: null,
      sources: [item.source]
    }))
  ];
}

export function createFinanceBrief({ current, previous = null }) {
  checkSnapshot(current);
  if (previous) checkSnapshot(previous);
  const assetsCents = sum(current.assets);
  const liabilitiesCents = sum(current.liabilities);
  const netWorthCents = assetsCents - liabilitiesCents;
  const previousNetCents = previous ? sum(previous.assets) - sum(previous.liabilities) : null;
  const changeCents = previous ? netWorthCents - previousNetCents : null;
  const currentItems = [...current.assets, ...current.liabilities];
  const previousItems = previous ? [...previous.assets, ...previous.liabilities] : [];
  const facts = [...buildSnapshotFacts("current", current)];
  if (previous) {
    facts.push({
      id: "change:netWorth",
      kind: "change",
      label: "Variación del patrimonio neto",
      amountCents: changeCents,
      asOf: current.asOf,
      previousAsOf: previous.asOf,
      sources: uniqueSources([...previousItems, ...currentItems])
    });
    facts.push(...buildSnapshotFacts("previous", previous));
  }
  return {
    asOf: current.asOf,
    currency: current.currency,
    assetsCents,
    liabilitiesCents,
    netWorthCents,
    changeCents,
    previousAsOf: previous?.asOf || null,
    sources: currentItems.map(({ id, label, amountCents, source }) =>
      ({ id, label, amountCents, source })),
    facts
  };
}

function formatEuro(cents, locale = "es-ES") {
  return new Intl.NumberFormat(locale, {
    style: "currency", currency: "EUR"
  }).format(cents / 100);
}

export function formatFinanceBrief(brief, options = {}) {
  const locale = options.locale ?? "es-ES";
  const lang = options.language ?? resolveLanguage(locale.split("-")[0]);
  const gloss = financeGlossary(locale);
  if (gloss.abstain && options.requireGlossary) {
    return gloss.message;
  }
  const labels = gloss.abstain
    ? { assets: "Activos", liabilities: "Pasivos", netWorth: "Patrimonio neto" }
    : { assets: gloss.assets, liabilities: gloss.liabilities, netWorth: gloss.netWorth };
  const headerVerifiable = t("finance.header.verifiable", lang);
  const headerChange = t("finance.header.changeFrom", lang);
  const headerSources = t("finance.header.sources", lang);
  const lines = [
    `${headerVerifiable} · ${brief.asOf}`,
    `${labels.assets}: ` + formatEuro(brief.assetsCents, locale),
    `${labels.liabilities}: ` + formatEuro(brief.liabilitiesCents, locale),
    `${labels.netWorth}: ` + formatEuro(brief.netWorthCents, locale)
  ];
  if (brief.changeCents !== null) {
    lines.push(`${headerChange} ${brief.previousAsOf}: ` + formatEuro(brief.changeCents, locale));
  }
  lines.push(`${headerSources}:`);
  for (const item of brief.sources) {
    lines.push("- " + item.label + ": " + formatEuro(item.amountCents, locale) + " [" + item.source + "]");
  }
  return lines.join("\n");
}

function parseSelection(selection) {
  let parsed = selection;
  if (typeof parsed === "string") {
    const trimmed = parsed.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object" && Array.isArray(parsed.selectedFacts)) {
    return parsed.selectedFacts;
  }
  return null;
}

export function validateFactSelection(selection, brief) {
  const refs = parseSelection(selection);
  if (!refs || refs.length === 0) {
    return { valid: false, reason: "selección vacía o formato JSON inválido", facts: [] };
  }
  const factMap = new Map((brief.facts || []).map(fact => [fact.id, fact]));
  const seen = new Set();
  const selected = [];
  for (const ref of refs) {
    const isObject = ref && typeof ref === "object" && !Array.isArray(ref);
    const id = typeof ref === "string" ? ref : isObject ? ref.id : null;
    if (typeof id !== "string" || !id || seen.has(id)) {
      return { valid: false, reason: "referencia duplicada o sin identificador", facts: [] };
    }
    const fact = factMap.get(id);
    if (!fact) {
      return { valid: false, reason: "referencia inexistente: " + id, facts: [] };
    }
    if (isObject) {
      if (ref.asOf !== undefined && ref.asOf !== fact.asOf) {
        return { valid: false, reason: "periodo incompatible para " + id, facts: [] };
      }
      if (ref.previousAsOf !== undefined && ref.previousAsOf !== fact.previousAsOf) {
        return { valid: false, reason: "periodo anterior incompatible para " + id, facts: [] };
      }
      if (ref.amountCents !== undefined && ref.amountCents !== fact.amountCents) {
        return { valid: false, reason: "importe incompatible para " + id, facts: [] };
      }
    }
    seen.add(id);
    selected.push(fact);
  }
  return { valid: true, reason: null, facts: selected };
}

function buildGuaranteedFacts(brief) {
  const factMap = new Map((brief.facts || []).map(fact => [fact.id, fact]));
  const guaranteed = [];
  const currentNetWorth = factMap.get("current:total:netWorth");
  if (currentNetWorth) guaranteed.push(currentNetWorth);
  if (brief.previousAsOf !== null) {
    const change = factMap.get("change:netWorth");
    if (change) guaranteed.push(change);
  }
  return guaranteed;
}

export function renderSelectedFacts(facts, brief) {
  const guaranteed = buildGuaranteedFacts(brief);
  const included = new Set(guaranteed.map(fact => fact.id));
  const combined = [...guaranteed, ...facts.filter(fact => !included.has(fact.id))];
  const lines = ["Resumen verificable (consulta patrimonial) · " + brief.asOf];
  for (const fact of combined) {
    const period = fact.previousAsOf ? `${fact.previousAsOf} -> ${fact.asOf}` : fact.asOf;
    lines.push(`- ${fact.label} (${period}): ${formatEuro(fact.amountCents)} [${fact.sources.join(", ")}]`);
  }
  if (brief.previousAsOf === null) {
    lines.push("- Comparación: sin mes anterior; no se puede comparar.");
  }
  return lines.join("\n");
}

export function resolveFinanceSummary(selection, brief) {
  const check = validateFactSelection(selection, brief);
  if (!check.valid) {
    return { usedSelection: false, reason: check.reason, text: formatFinanceBrief(brief) };
  }
  return {
    usedSelection: true,
    reason: null,
    text: renderSelectedFacts(check.facts, brief),
    facts: check.facts
  };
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

