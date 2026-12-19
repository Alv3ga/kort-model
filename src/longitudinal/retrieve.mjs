import { DEFAULT_RETRIEVAL_BUDGET } from "./constants.mjs";

function tokens(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[\p{L}\p{N}]{3,}/gu) ?? [];
}

function kindWeight(kind) {
  if (kind === "fact") return 3;
  if (kind === "inference") return 2;
  if (kind === "hypothesis") return 1;
  return 0;
}

function formatLine(entry) {
  const until = entry.validTo ? ` hasta ${entry.validTo}` : "";
  return `[${entry.kind}|${entry.topic}|c=${entry.confidence.toFixed(2)}] ${entry.subject}=${entry.value} (${entry.observedAt}${until})`;
}

/**
 * Recuperación selectiva con presupuesto de contexto.
 * Prioriza hechos vigentes, luego inferencias e hipótesis, sin saturar la ventana.
 */
export function retrieveWithBudget(entries, query, budget = {}) {
  const maxChars = budget.maxChars ?? DEFAULT_RETRIEVAL_BUDGET.maxChars;
  const maxItems = budget.maxItems ?? DEFAULT_RETRIEVAL_BUDGET.maxItems;
  const queryTokens = new Set(tokens(query));
  const scored = entries
    .map((entry) => {
      const haystack = tokens(`${entry.topic} ${entry.subject} ${entry.value} ${entry.kind}`);
      const overlap = haystack.reduce((total, word) => total + (queryTokens.has(word) ? 1 : 0), 0);
      const topicHit = queryTokens.has(String(entry.topic)) ? 2 : 0;
      const recency = Date.parse(entry.observedAt) || 0;
      const score = overlap * 4 + topicHit + kindWeight(entry.kind) + entry.confidence + recency / 1e15;
      return { entry, score, overlap };
    })
    .filter((item) => (queryTokens.size === 0 ? true : item.overlap > 0 || item.score >= 3))
    .sort((a, b) => b.score - a.score || b.entry.observedAt.localeCompare(a.entry.observedAt));

  const selected = [];
  const lines = [];
  let usedChars = 0;
  for (const item of scored) {
    if (selected.length >= maxItems) break;
    const line = formatLine(item.entry);
    if (usedChars + line.length > maxChars && selected.length > 0) break;
    if (line.length > maxChars && selected.length === 0) {
      selected.push(item.entry);
      lines.push(line.slice(0, maxChars));
      usedChars = maxChars;
      break;
    }
    selected.push(item.entry);
    lines.push(line);
    usedChars += line.length + 1;
  }

  return {
    entries: selected,
    text: lines.join("\n"),
    usedChars,
    omitted: Math.max(0, scored.length - selected.length),
    budget: { maxChars, maxItems }
  };
}

export function tokenizeQuery(text) {
  return tokens(text);
}
