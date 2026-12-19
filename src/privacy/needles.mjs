import { REDACTED } from "./contract.mjs";

export function uniqueNeedles(values) {
  const seen = new Set();
  const needles = [];
  for (const value of values ?? []) {
    const text = String(value ?? "").trim();
    if (!text || text === REDACTED) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    needles.push(text);
  }
  return needles;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Valores de 4+ caracteres: subcadena.
 * Valores de 1–3 caracteres: token Unicode, para no vaciar textos ajenos.
 */
export function contentContainsNeedle(content, needle) {
  const text = String(content ?? "");
  const value = String(needle ?? "");
  if (!value || !text) return false;
  if (value.length >= 4) return text.includes(value);
  if (text === value) return true;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(value)}(?:$|[^\\p{L}\\p{N}])`, "u");
  return pattern.test(text);
}

export function contentContainsAnyNeedle(content, needles) {
  return uniqueNeedles(needles).some((needle) => contentContainsNeedle(content, needle));
}

export function redactNeedles(text, needles) {
  let output = String(text ?? "");
  const ordered = uniqueNeedles(needles).slice().sort((a, b) => b.length - a.length);
  for (const needle of ordered) {
    if (needle.length >= 4) {
      output = output.split(needle).join(REDACTED);
      continue;
    }
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(needle)}(?=$|[^\\p{L}\\p{N}])`, "gu");
    output = output.replace(pattern, `$1${REDACTED}`);
  }
  return output;
}

export function valueLeaksNeedles(value, needles) {
  if (value == null) return false;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return contentContainsAnyNeedle(String(value), needles);
  }
  try {
    return contentContainsAnyNeedle(JSON.stringify(value), needles);
  } catch {
    return false;
  }
}
