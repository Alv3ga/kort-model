import { POWERSHELL_UIA_SCRIPT, buildNativeUiaReadTreeScript } from "./uia-reader.mjs";
import {
  SYNTHETIC_WINDOW_PS,
  buildNativeUiaInvokeScript,
  buildNativeUiaReadValueScript,
  buildNativeUiaSetValueScript,
} from "./native-uia-actor.mjs";

/** Variables automáticas de solo lectura en Windows PowerShell. */
export const POWERSHELL_RESERVED_VARIABLES = Object.freeze([
  "pid",
  "host",
  "input",
  "args",
  "home",
  "matches",
]);

export function listDesktopGuidePowerShellScripts() {
  return [
    { id: "uia-reader", script: POWERSHELL_UIA_SCRIPT },
    {
      id: "uia-reader-target-window",
      script: buildNativeUiaReadTreeScript({ targetWindowTitle: "Kort prueba sintética" }),
    },
    { id: "uia-read-value", script: buildNativeUiaReadValueScript("kort-synth-input") },
    { id: "uia-set-value", script: buildNativeUiaSetValueScript("kort-synth-input", "sintetico-ok") },
    { id: "uia-invoke", script: buildNativeUiaInvokeScript("kort-synth-apply") },
    { id: "synthetic-window", script: SYNTHETIC_WINDOW_PS },
  ];
}

function reservedNamePattern() {
  return POWERSHELL_RESERVED_VARIABLES.join("|");
}

/**
 * Detecta parámetros o asignaciones que pisan variables automáticas de PowerShell.
 * PowerShell no distingue mayúsculas: `$PID` y `$pid` son la misma variable.
 */
export function findReservedPowerShellBindings(script) {
  const text = String(script ?? "");
  const names = reservedNamePattern();
  const hits = [];
  const paramRe = new RegExp(
    String.raw`(?:function\s+[^\s(]+\s*\(|param\s*\(|\[(?:int|string|object|switch)\]\s*)\$(${names})\b`,
    "gi",
  );
  const assignRe = new RegExp(String.raw`(^|[^\w])\$(${names})\s*=`, "gim");
  for (const match of text.matchAll(paramRe)) {
    hits.push({ kind: "parameter", name: match[1].toLowerCase(), snippet: match[0] });
  }
  for (const match of text.matchAll(assignRe)) {
    hits.push({ kind: "assignment", name: match[2].toLowerCase(), snippet: match[0].trim() });
  }
  return hits;
}
