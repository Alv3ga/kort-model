import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runLocalImageOcr } from "../intelligence/document-intelligence.mjs";

const execFileAsync = promisify(execFile);

/**
 * Hook OCR enchufable.
 * Prioridad: `gemma3:4b` local bajo demanda (`keep_alive: 0`) → tesseract → degradación explícita.
 * Si el llamador fija `binary`, se respeta el backend clásico (pruebas y entornos sin visión).
 */
export async function runOcrHook(filePath, options = {}) {
  const binary = options.binary ?? process.env.KORT_OCR_BIN ?? "tesseract";
  const execImpl = options.execFile ?? execFileAsync;
  const skipVision =
    options.skipVision === true ||
    options.binary != null ||
    process.env.KORT_OCR_SKIP_GEMMA === "1";

  if (!skipVision) {
    try {
      const vision = await runLocalImageOcr({
        imagePath: filePath,
        model: options.visionModel ?? "gemma3:4b",
        timeoutMs: options.visionTimeoutMs ?? 120000
      });
      const text = String(vision?.rawText ?? "").trim();
      if (vision?.ok && text) {
        return {
          text,
          ocr: {
            available: true,
            binary: "gemma3:4b",
            backend: "gemma3:4b",
            model: vision.model ?? "gemma3:4b",
            keepAlive: 0
          },
          degraded: false
        };
      }
    } catch {
      // Continúa con tesseract o degradación explícita.
    }
  }

  try {
    const { stdout } = await execImpl(binary, [filePath, "stdout"], {
      timeout: options.timeoutMs ?? 15000,
      windowsHide: true,
      maxBuffer: 2_000_000
    });
    return {
      text: String(stdout ?? "").trim(),
      ocr: { available: true, binary },
      degraded: false
    };
  } catch (error) {
    return {
      text: "",
      ocr: {
        available: false,
        binary,
        reason: "OCR no disponible en este entorno"
      },
      degraded: true,
      errorCode: error?.code ?? "OCR_UNAVAILABLE"
    };
  }
}
