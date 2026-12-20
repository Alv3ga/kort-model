import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Hook OCR enchufable. Si el binario no existe, degrada de forma explícita.
 */
export async function runOcrHook(filePath, options = {}) {
  const binary = options.binary ?? process.env.KORT_OCR_BIN ?? "tesseract";
  const execImpl = options.execFile ?? execFileAsync;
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
