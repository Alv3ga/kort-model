/**
 * Capturas PNG de preview.html (ejecución manual / VM con Playwright).
 * node tests/capture-preview-states.mjs
 */
import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PREVIEW_PATH = "/renderer/preview.html";
const PREVIEW_PORT = Number(process.env.KORT_PREVIEW_PORT ?? 9876);
const PREVIEW_BASE = process.env.KORT_PREVIEW_BASE ?? `http://127.0.0.1:${PREVIEW_PORT}`;
const PREVIEW_URL = `${PREVIEW_BASE}${PREVIEW_PATH}`;
const OUT_DIR = path.join(REPO, "apps/desktop-windows/assets/preview-captures");

const SHOTS = [
  { name: "reposo", state: "reposo", alert: "discreto" },
  { name: "escucha", state: "escucha", alert: "discreto" },
  { name: "pensamiento", state: "pensamiento", alert: "discreto" },
  { name: "conversacion", state: "conversacion", alert: "discreto" },
  { name: "notificacion-discreto", state: "notificacion", alert: "discreto" },
  { name: "notificacion-aviso", state: "notificacion", alert: "aviso" },
  { name: "notificacion-requiere_atencion", state: "notificacion", alert: "requiere_atencion" },
  { name: "aparicion", state: "aparicion", alert: "discreto", appearance: 0.45 },
  { name: "regreso", state: "regreso", alert: "discreto" },
  { name: "mision-pendiente", scenario: "mision-pendiente" },
  { name: "mision-en-curso", scenario: "mision-en-curso" },
  { name: "texto-largo", scenario: "texto-largo" },
  { name: "reduced-motion", state: "reposo", reduced: true },
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });
await page.waitForSelector("#state-buttons button", { timeout: 15_000 });

for (const shot of SHOTS) {
  if (shot.reduced) {
    await page.locator("#reduce-motion-toggle").check();
  } else {
    await page.locator("#reduce-motion-toggle").setChecked(false);
  }
  if (shot.state) {
    await page.getByRole("button", { name: shot.state, exact: true }).click();
  }
  if (shot.alert) {
    await page.getByRole("button", { name: shot.alert, exact: true }).click();
  }
  if (typeof shot.appearance === "number") {
    await page.locator("#appearance-range").evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, shot.appearance);
  }
  if (shot.scenario === "mision-pendiente") {
    await page.getByRole("button", { name: "Misión pendiente" }).click();
  } else if (shot.scenario === "mision-en-curso") {
    await page.getByRole("button", { name: "Misión en curso" }).click();
  } else if (shot.scenario === "texto-largo") {
    await page.getByRole("button", { name: "Texto largo + Más" }).click();
  }
  const stage = page.locator(".stage");
  await stage.screenshot({ path: path.join(OUT_DIR, `${shot.name}.png`) });
}

await browser.close();
console.log(`Capturas en ${OUT_DIR}`);