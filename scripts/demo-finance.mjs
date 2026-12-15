import { readFile } from "node:fs/promises";
import { createFinanceBrief, formatFinanceBrief, validateNumericClaims } from "../src/finance-brief.mjs";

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
    const response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        messages: [
          { role: "system", content: "Eres Kort, asistente financiero local. Explica brevemente el cambio solo con estos datos ficticios. No inventes causas, acciones ni cifras. Responde en espa�ol." },
          { role: "user", content: JSON.stringify(brief) }
        ]
      })
    });
    if (!response.ok) throw new Error("Ollama HTTP " + response.status);
    const result = await response.json();
    const draft = result.message?.content || "";
    if (!draft || !validateNumericClaims(draft, brief)) {
      console.log("\nBorrador del modelo bloqueado: contiene cifras ausentes o incompatibles con el resumen verificable.");
      process.exitCode = 2;
    } else {
      console.log("\nBorrador del modelo local (cifras comprobadas; texto pendiente de revisi�n):\n" + draft);
    }
  } catch (error) {
    console.error("\nModelo local no disponible: " + error.message);
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
}

