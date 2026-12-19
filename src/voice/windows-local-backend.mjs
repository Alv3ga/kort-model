import { spawn } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveVoiceLocale, whisperLanguageForLocale } from "./languages.mjs";
import { isLoopbackOrLocalPath } from "./privacy.mjs";

function unavailable(kind, reason) {
  const err = new Error(`${kind} local Windows no disponible (fail-closed, sin descarga): ${reason}`);
  err.code = kind === "STT" ? "LOCAL_STT_UNAVAILABLE" : "LOCAL_TTS_UNAVAILABLE";
  return err;
}

async function pathExists(filePath, accessImpl) {
  if (!filePath) return false;
  try {
    await accessImpl(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function assertLocalBinaryPath(filePath, kind) {
  if (!filePath) return;
  if (!isLoopbackOrLocalPath(filePath) || /^https?:\/\//i.test(filePath)) {
    throw unavailable(kind, "la ruta del motor debe ser un archivo local");
  }
}

function defaultSpawn(command, args, options) {
  return spawn(command, args, options);
}

async function collectProcess(child, timeoutMs) {
  const stdout = [];
  const stderr = [];
  child.stdout?.on("data", (chunk) => stdout.push(chunk));
  child.stderr?.on("data", (chunk) => stderr.push(chunk));
  const exit = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill?.("SIGKILL");
      reject(unavailable("STT", `tiempo de espera agotado (${timeoutMs} ms)`));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
  return {
    code: exit,
    stdout: Buffer.concat(stdout.map((c) => Buffer.from(c))).toString("utf8"),
    stderr: Buffer.concat(stderr.map((c) => Buffer.from(c))).toString("utf8")
  };
}

/**
 * Backend STT Windows aislable (whisper.cpp u otro binario local).
 * No descarga modelos, no instala nada y no llama a la red.
 */
export function createWindowsLocalSttAdapter(options = {}) {
  const localeDefault = resolveVoiceLocale(options.locale);
  const binaryPath = options.binaryPath ?? process.env.KORT_WHISPER_CLI ?? "";
  const modelPath = options.modelPath ?? process.env.KORT_WHISPER_MODEL ?? "";
  const spawnImpl = options.spawnImpl ?? defaultSpawn;
  const accessImpl = options.accessImpl ?? access;
  const timeoutMs = options.timeoutMs ?? 60_000;

  assertLocalBinaryPath(binaryPath, "STT");
  assertLocalBinaryPath(modelPath, "STT");

  async function probe() {
    const binaryOk = await pathExists(binaryPath, accessImpl);
    const modelOk = await pathExists(modelPath, accessImpl);
    if (!binaryOk || !modelOk) {
      return {
        available: false,
        localOnly: true,
        engine: options.engine ?? "whisper.cpp",
        reason: !binaryPath || !modelPath
          ? "faltan KORT_WHISPER_CLI y/o KORT_WHISPER_MODEL"
          : "binario o modelo local no encontrado",
        binaryPath: binaryPath || null,
        modelPath: modelPath || null
      };
    }
    return {
      available: true,
      localOnly: true,
      engine: options.engine ?? "whisper.cpp",
      binaryPath,
      modelPath
    };
  }

  return {
    id: "windows-local-stt",
    localOnly: true,
    engine: options.engine ?? "whisper.cpp",
    probe,
    async transcribe(audio, transcribeOpts = {}) {
      const locale = resolveVoiceLocale(transcribeOpts.locale ?? localeDefault);
      const cap = await probe();
      if (!cap.available) throw unavailable("STT", cap.reason);

      const bytes = audio instanceof Uint8Array ? audio : new Uint8Array(audio ?? []);
      const dir = await mkdtemp(path.join(tmpdir(), "kort-voice-stt-"));
      const wavPath = path.join(dir, "utterance.wav");
      try {
        await writeFile(wavPath, bytes);
        const lang = whisperLanguageForLocale(locale);
        const child = spawnImpl(
          binaryPath,
          ["-m", modelPath, "-l", lang, "-f", wavPath, "-nt", "-np"],
          { windowsHide: true }
        );
        const result = await collectProcess(child, timeoutMs);
        if (result.code !== 0) {
          throw unavailable("STT", result.stderr.trim() || `código ${result.code}`);
        }
        return { text: result.stdout.trim(), locale };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  };
}

/**
 * Backend TTS Windows aislable (Piper u otro binario local).
 * Windows SAPI/OneCore se declara como capacidad del SO, pero este adaptador
 * no invoca APIs de nube ni descarga voces.
 */
export function createWindowsLocalTtsAdapter(options = {}) {
  const localeDefault = resolveVoiceLocale(options.locale);
  const binaryPath = options.binaryPath ?? process.env.KORT_PIPER_BIN ?? "";
  const modelPath = options.modelPath ?? process.env.KORT_PIPER_MODEL ?? "";
  const spawnImpl = options.spawnImpl ?? defaultSpawn;
  const accessImpl = options.accessImpl ?? access;
  const timeoutMs = options.timeoutMs ?? 30_000;
  let currentChild = null;

  assertLocalBinaryPath(binaryPath, "TTS");
  assertLocalBinaryPath(modelPath, "TTS");

  async function probe() {
    const binaryOk = await pathExists(binaryPath, accessImpl);
    const modelOk = modelPath ? await pathExists(modelPath, accessImpl) : true;
    if (!binaryOk || !modelOk) {
      return {
        available: false,
        localOnly: true,
        engine: options.engine ?? "piper",
        reason: !binaryPath
          ? "falta KORT_PIPER_BIN"
          : "binario o voz local no encontrada",
        binaryPath: binaryPath || null,
        modelPath: modelPath || null
      };
    }
    return {
      available: true,
      localOnly: true,
      engine: options.engine ?? "piper",
      binaryPath,
      modelPath: modelPath || null
    };
  }

  return {
    id: "windows-local-tts",
    localOnly: true,
    engine: options.engine ?? "piper",
    probe,
    stop() {
      if (currentChild) {
        currentChild.kill?.("SIGKILL");
        currentChild = null;
      }
    },
    async synthesize(text, synthOpts = {}) {
      const locale = resolveVoiceLocale(synthOpts.locale ?? localeDefault);
      if (synthOpts.signal?.aborted) {
        return { audio: new Uint8Array(0), durationMs: 0, interrupted: true, locale };
      }
      const cap = await probe();
      if (!cap.available) throw unavailable("TTS", cap.reason);

      const args = modelPath ? ["--model", modelPath, "--output-raw"] : ["--output-raw"];
      const child = spawnImpl(binaryPath, args, { windowsHide: true });
      currentChild = child;
      const onAbort = () => {
        child.kill?.("SIGKILL");
      };
      synthOpts.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        child.stdin?.end(String(text ?? ""));
        const stdout = [];
        child.stdout?.on("data", (chunk) => stdout.push(chunk));
        const code = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            child.kill?.("SIGKILL");
            reject(unavailable("TTS", `tiempo de espera agotado (${timeoutMs} ms)`));
          }, timeoutMs);
          child.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
          });
          child.on("close", (exitCode) => {
            clearTimeout(timer);
            resolve(exitCode ?? 1);
          });
        });
        if (synthOpts.signal?.aborted) {
          return { audio: new Uint8Array(0), durationMs: 0, interrupted: true, locale };
        }
        if (code !== 0) throw unavailable("TTS", `código ${code}`);
        const audio = Buffer.concat(stdout.map((c) => Buffer.from(c)));
        return {
          audio: new Uint8Array(audio),
          durationMs: Math.min(8000, 40 + String(text ?? "").length * 12),
          interrupted: false,
          locale
        };
      } finally {
        currentChild = null;
        synthOpts.signal?.removeEventListener("abort", onAbort);
      }
    }
  };
}

/**
 * Capacidad declarada de Windows SAPI/OneCore: solo sonda de plataforma.
 * No sintetiza aquí para no acoplar CI a voces del sistema.
 */
export function probeWindowsSpeechPlatform(platform = process.platform) {
  return {
    sapiAvailable: platform === "win32",
    onecoreAvailable: platform === "win32",
    localOnly: true,
    notes:
      platform === "win32"
        ? "SAPI/OneCore pueden existir en el SO; Kort no los invoca hasta una prueba aislada en Acer."
        : "SAPI/OneCore solo aplican en Windows; CI usa el mock determinista."
  };
}
