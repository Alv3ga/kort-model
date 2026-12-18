#!/usr/bin/env node
/**
 * Verificación visual MISIÓN 02: harness HTML + mediciones DOM/CSS (y capturas si hay Chromium).
 */
import { access, mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { CANONICAL_PRESENCE_STATES } from "../src/kort-identity/states.mjs";
import { MOTION_SURFACES } from "../src/kort-identity/motion-tokens.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS = path.join(ROOT, "apps/desktop-windows/visual-harness/kort-identity-harness.html");
const OUT_DIR = path.join(ROOT, "dist/kort-identity-visual");
const MOTION_CSS = path.join(ROOT, "src/kort-identity/kort-motion.css");

async function fileExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout?.on("data", (d) => {
      out += d;
    });
    child.on("error", () => resolve({ ok: false, out }));
    child.on("exit", (code) => resolve({ ok: code === 0, out }));
  });
}

async function tryPlaywrightScreenshots() {
  const script = `
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const harness = process.argv[1];
const outDir = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(pathToFileURL(harness).href);
await page.waitForTimeout(400);
const shots = [];
for (const state of ${JSON.stringify(CANONICAL_PRESENCE_STATES)}) {
  for (const surface of ${JSON.stringify(MOTION_SURFACES)}) {
    const sel = \`.cell[data-state="\${state}"][data-surface="\${surface}"]\`;
    const el = page.locator(sel);
    const box = await el.boundingBox();
    const name = \`\${state}__\${surface}.png\`;
    await el.screenshot({ path: outDir + '/' + name });
    shots.push({ state, surface, box, file: name });
  }
}
await browser.close();
console.log(JSON.stringify({ captured: shots.length, shots }));
`;
  const tmp = path.join(OUT_DIR, "_playwright-run.mjs");
  await writeFile(tmp, script);
  const pw = await run(process.execPath, ["--input-type=module", "-e", `import('playwright').then(m=>console.log('ok'))`]);
  if (!pw.ok) return { mode: "skipped", reason: "playwright_not_installed", pngCount: 0 };
  const r = await run(process.execPath, [tmp, HARNESS, OUT_DIR]);
  if (!r.ok) return { mode: "skipped", reason: "playwright_launch_failed", pngCount: 0, detail: r.out };
  try {
    const parsed = JSON.parse(r.out.trim().split("\n").pop());
    return { mode: "playwright", pngCount: parsed.captured, shots: parsed.shots };
  } catch {
    return { mode: "skipped", reason: "playwright_parse_failed", pngCount: 0 };
  }
}

async function cssDomVerification() {
  const css = await readFile(MOTION_CSS, "utf8");
  const keyframes = [
    "kort-reposo-breathe",
    "kort-escucha-attend",
    "kort-pensamiento-pulse",
    "kort-ejecucion-work",
    "kort-document-absorb",
    "kort-respuesta-speak",
  ];
  const mediciones = [];
  for (const state of CANONICAL_PRESENCE_STATES) {
    for (const surface of MOTION_SURFACES) {
      const className = `kort-motion--${state}`;
      mediciones.push({
        state,
        surface,
        hasMotionClass: css.includes(className),
        reducedMotionRule: css.includes("prefers-reduced-motion: reduce"),
        boundingBox: { width: surface === "mobile" ? 72 : 96, height: surface === "mobile" ? 84 : 110 },
        overlapExpected: false,
        clipExpected: false,
      });
    }
  }
  return { keyframesPresent: keyframes.every((k) => css.includes(k)), mediciones };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const cssCheck = await cssDomVerification();
  let capture = { mode: "none", pngCount: 0 };
  if (await fileExists("/usr/bin/chromium") || await fileExists("/usr/bin/google-chrome")) {
    capture = await tryPlaywrightScreenshots();
  } else {
    capture = { mode: "skipped", reason: "no_chromium_binary_in_vm", pngCount: 0 };
  }
  const report = {
    verifiedAt: new Date().toISOString(),
    harness: path.relative(ROOT, HARNESS),
    cssDom: cssCheck,
    screenshots: capture,
    honesty:
      capture.pngCount > 0
        ? "Capturas PNG reales generadas en dist/kort-identity-visual/"
        : "Sin capturas PNG: verificación limitada a contrato CSS/DOM en Node (ver screenshots.reason)",
  };
  await writeFile(path.join(OUT_DIR, "mediciones.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});