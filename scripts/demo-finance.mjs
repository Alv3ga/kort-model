import { readFile } from "node:fs/promises";
import { createFinanceBrief, formatFinanceBrief, resolveFinanceSummary } from "../src/finance-brief.mjs";

const args = process.argv.slice(2);
const modelIndex = args.indexOf("--model");
if (modelIndex !== -1 && (!args[modelIndex + 1] || args[modelIndex + 1].startsWith("--"))) {
  throw new Error("Use --model MODEL_NAME");
}
const model = modelIndex === -1 ? null : args[modelIndex + 1];
const fixture = JSON.parse(await readFile(new URL("../data/demo/finance-synthetic.json", import.meta.url), "utf8"));
const brief = createFinanceBrief(fixture);
console.log(formatFinanceBrief(brief));

if (model) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const factCatalog = brief.facts
      .filter(({ id }) => id !== "current:total:netWorth" && id !== "change:netWorth")
      .map(({ id, label, asOf, previousAsOf }) => ({
        id,
        label,
        asOf,
        ...(previousAsOf ? { previousAsOf } : {})
      }));
    const response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: {
          type: "object",
          properties: {
            selectedFacts: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  asOf: { type: "string" }
                },
                required: ["id", "asOf"]
              }
            }
          },
          required: ["selectedFacts"]
        },
        messages: [
          {
            role: "system",
            content: "Eres Kort, asistente financiero local. El patrimonio neto actual y la variación ya están garantizados por código. Selecciona entre 1 y 3 hechos adicionales del catálogo para aportar contexto con datos ficticios. Devuelve solo JSON con selectedFacts: [{ id, asOf }] usando exactamente los valores del catálogo."
          },
          { role: "user", content: JSON.stringify({ facts: factCatalog }) }
        ]
      })
    });
    if (!response.ok) throw new Error("Ollama HTTP " + response.status);
    const result = await response.json();
    const draft = result.message?.content || "";
    const resolved = resolveFinanceSummary(draft, brief);
    if (!resolved.usedSelection) {
      console.log("\nSelección del modelo bloqueada (" + resolved.reason + "). Se conserva el resumen actual:\n" + resolved.text);
      process.exitCode = 2;
    } else {
      console.log("\nResumen renderizado desde referencias verificadas:\n" + resolved.text);
    }
  } catch (error) {
    console.error("\nModelo local no disponible: " + error.message);
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
}

