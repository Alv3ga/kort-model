import { execFile, spawn } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256Text } from "./artifact-verifier.mjs";
import { PRIVACY_CLASS } from "./provider-inventory.mjs";

const FORBIDDEN_FLAGS = new Set([
  "--force",
  "-f",
  "--yolo",
  "--approve-mcps",
  "--dangerously-bypass-approvals-and-sandbox",
  "--dangerously-bypass-hook-trust"
]);

function assertSafeArgv(argv) {
  for (const arg of argv) {
    if (FORBIDDEN_FLAGS.has(arg)) {
      throw new Error(`BLOQUEO_SEGURIDAD: bandera prohibida en adaptador de agente: ${arg}`);
    }
  }
}

async function resolveCodexSpawnTarget(binary) {
  if (process.platform === "win32" && /\.(cmd|ps1)$/i.test(binary)) {
    const jsEntry = path.join(path.dirname(binary), "node_modules", "@openai", "codex", "bin", "codex.js");
    try {
      await access(jsEntry);
      const nodeCmd = process.versions?.electron ? "node" : process.execPath;
      return { command: nodeCmd, prefixArgs: [jsEntry] };
    } catch {
      // Fall back to original wrapper if JS entrypoint is not adjacent
    }
  }
  return { command: binary, prefixArgs: [] };
}

function runSubprocess({ command, args, cwd, stdinText = "", timeoutMs = 180000 }) {
  assertSafeArgv(args);
  return new Promise((resolve) => {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const isPs1 = process.platform === "win32" && /\.ps1$/i.test(command);
    const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
    const spawnCmd = isPs1 ? "powershell.exe" : isCmd ? "cmd.exe" : command;
    const spawnArgs = isPs1
      ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", command, ...args]
      : isCmd
        ? ["/d", "/s", "/c", command, ...args]
        : args;

    const child = spawn(spawnCmd, spawnArgs, {
      cwd,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });

    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32" && child.pid) {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
      } else {
        child.kill("SIGKILL");
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        timedOut,
        pid: child.pid ?? null,
        spawnError: err.code ?? err.message
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: typeof code === "number" ? code : 1,
        stdout,
        stderr,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        timedOut,
        pid: child.pid ?? null,
        spawnError: null
      });
    });

    if (stdinText) {
      child.stdin.write(stdinText, "utf8");
    }
    child.stdin.end();
  });
}

function parseCodexJsonl(stdout) {
  const events = [];
  let threadId = null;
  let usage = null;
  let lastAgentMessage = null;
  let errorMessage = null;

  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    try {
      const ev = JSON.parse(line);
      events.push(ev);
      if (ev.type === "thread.started" && typeof ev.thread_id === "string") {
        threadId = ev.thread_id;
      }
      if (ev.type === "turn.completed" && ev.usage) {
        usage = ev.usage;
      }
      if (ev.type === "item.completed" && ev.item?.type === "agent_message" && typeof ev.item.text === "string") {
        lastAgentMessage = ev.item.text;
      }
      if (ev.type === "error" || ev.type === "turn.failed") {
        errorMessage = ev.message ?? ev.error?.message ?? JSON.stringify(ev);
      }
    } catch {
      // Ignore non-JSON banner lines cleanly.
    }
  }

  return { events, threadId, usage, lastAgentMessage, errorMessage };
}

/**
 * Real non-interactive Codex CLI adapter (`codex exec --sandbox read-only --json`).
 * Zero mocks: invokes real binary, captures real thread_id ACK and disk artifact SHA-256.
 */
export function createCodexCliAdapter(options = {}) {
  const binary = options.binary ?? "C:\\Users\\Alberto\\AppData\\Roaming\\npm\\codex.ps1";
  const model = options.model ?? null;
  const reasoningEffort = options.reasoningEffort ?? null;
  const timeoutMs = options.timeoutMs ?? 180000;

  return {
    providerId: "codex-cli",
    privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
    executionMode: "real",
    async dispatch({ repoRoot, prompt, artifactPath }) {
      await mkdir(path.dirname(artifactPath), { recursive: true });
      const args = [
        "exec",
        "--sandbox",
        "read-only",
        "--json",
        "--ephemeral",
        "--color",
        "never",
        "-C",
        repoRoot,
        "-o",
        artifactPath
      ];
      if (model) {
        args.push("-m", model);
      }
      if (reasoningEffort) {
        args.push("-c", `model_reasoning_effort="${reasoningEffort}"`);
      }
      args.push("-");

      const target = await resolveCodexSpawnTarget(binary);
      const run = await runSubprocess({
        command: target.command,
        args: [...target.prefixArgs, ...args],
        cwd: repoRoot,
        stdinText: prompt,
        timeoutMs
      });

      const parsed = parseCodexJsonl(run.stdout);
      const ackReceived = Boolean(parsed.threadId);
      const ack = {
        received: ackReceived,
        providerId: "codex-cli",
        ackId: parsed.threadId ?? null,
        receivedAt: ackReceived ? run.startedAt : null,
        finishedAt: run.finishedAt,
        durationMs: run.durationMs,
        exitCode: run.exitCode,
        pid: run.pid,
        transport: "codex-exec-jsonl",
        rawEventCount: parsed.events.length,
        stdoutSha256: sha256Text(run.stdout)
      };

      let artifact = null;
      try {
        const content = await readFile(artifactPath, "utf8");
        if (content.trim().length > 0) {
          artifact = {
            path: artifactPath,
            sha256: sha256Text(content),
            bytes: Buffer.byteLength(content, "utf8"),
            content
          };
        }
      } catch {
        // If Codex did not write -o file, check if lastAgentMessage existed — still do NOT fabricate file unless written
        artifact = null;
      }

      if (run.timedOut) {
        return {
          executionMode: "real",
          ack,
          artifact,
          cost: { incrementalCostEur: 0, tokenUsage: parsed.usage },
          error: { code: "ADAPTER_TIMEOUT", message: `Codex CLI timeout tras ${timeoutMs}ms`, retryable: true }
        };
      }

      if (run.spawnError) {
        return {
          executionMode: "real",
          ack,
          artifact: null,
          cost: { incrementalCostEur: 0, tokenUsage: null },
          error: { code: "ADAPTER_UNAVAILABLE", message: `No se pudo lanzar Codex CLI: ${run.spawnError}`, retryable: false }
        };
      }

      if (run.exitCode !== 0 || parsed.errorMessage) {
        const combined = `${parsed.errorMessage ?? ""} ${run.stderr}`.trim();
        const quotaExhausted = /rate limit|quota|insufficient_quota|429/i.test(combined);
        const authError = /login|unauthenticated|401|access is denied|acceso denegado/i.test(combined);
        return {
          executionMode: "real",
          ack,
          artifact,
          cost: { incrementalCostEur: 0, tokenUsage: parsed.usage },
          error: {
            code: quotaExhausted ? "PROVIDER_QUOTA_EXHAUSTED" : authError ? "PROVIDER_AUTH_BLOCKED" : "ADAPTER_EXIT_NONZERO",
            message: combined.slice(0, 600) || `Codex CLI exitCode=${run.exitCode}`,
            retryable: !quotaExhausted && !authError && !ackReceived
          }
        };
      }

      return {
        executionMode: "real",
        ack,
        artifact,
        cost: { incrementalCostEur: 0, tokenUsage: parsed.usage },
        error: null
      };
    }
  };
}

async function resolveCursorAgentSpawnTarget(binary) {
  if (process.platform === "win32" && /\.cmd$/i.test(binary)) {
    const ps1Entry = path.join(path.dirname(binary), "cursor-agent.ps1");
    try {
      await access(ps1Entry);
      return ps1Entry;
    } catch {
      // Fall back to agent.cmd
    }
  }
  return binary;
}

/**
 * Real Cursor Agent CLI / Grok Build adapter (aligned with founder_real_agent_bridge/cursor_cli.py).
 */
export function createCursorAgentAdapter(options = {}) {
  const binary =
    options.binary ??
    path.join(process.env.LOCALAPPDATA || "", "cursor-agent", "agent.cmd");
  const timeoutMs = options.timeoutMs ?? 180000;

  return {
    providerId: "cursor-agent",
    privacyClass: PRIVACY_CLASS.EXTERNAL_AUTHORIZED,
    executionMode: "real",
    async dispatch({ repoRoot, prompt, artifactPath }) {
      await mkdir(path.dirname(artifactPath), { recursive: true });
      const singleLinePrompt = String(prompt ?? "")
        .replace(/\r?\n+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const args = [
        "-p",
        "--output-format",
        "json",
        "--trust",
        "--mode",
        "ask",
        "--workspace",
        repoRoot,
        singleLinePrompt
      ];

      const command = await resolveCursorAgentSpawnTarget(binary);
      const run = await runSubprocess({
        command,
        args,
        cwd: repoRoot,
        timeoutMs
      });

      let parsed = null;
      const lines = run.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (lines[i].startsWith("{") && lines[i].endsWith("}")) {
          try {
            parsed = JSON.parse(lines[i]);
            break;
          } catch {
            // keep scanning
          }
        }
      }

      const ackId =
        parsed?.session_id ??
        parsed?.request_id ??
        parsed?.chatId ??
        parsed?.id ??
        null;
      const ack = {
        received: Boolean(ackId),
        providerId: "cursor-agent",
        ackId,
        receivedAt: ackId ? run.startedAt : null,
        finishedAt: run.finishedAt,
        durationMs: run.durationMs,
        exitCode: run.exitCode,
        pid: run.pid,
        transport: "cursor-agent-json",
        rawEventCount: parsed ? 1 : 0,
        stdoutSha256: sha256Text(run.stdout)
      };

      const textResult =
        typeof parsed?.result === "string"
          ? parsed.result
          : typeof parsed?.text === "string"
            ? parsed.text
            : typeof parsed?.message === "string"
              ? parsed.message
              : null;
      let artifact = null;
      if (run.exitCode === 0 && textResult && textResult.trim()) {
        await writeFile(artifactPath, textResult, "utf8");
        artifact = {
          path: artifactPath,
          sha256: sha256Text(textResult),
          bytes: Buffer.byteLength(textResult, "utf8"),
          content: textResult
        };
      }

      const combinedErr = `${run.stderr} ${parsed?.error ?? ""}`.trim();
      const quotaExhausted = /rate limit|quota|usage limit|429/i.test(combinedErr);

      return {
        executionMode: "real",
        ack,
        artifact,
        cost: { incrementalCostEur: 0, tokenUsage: parsed?.usage ?? null },
        error: run.timedOut
          ? {
              code: "ADAPTER_TIMEOUT",
              message: `Cursor Agent CLI timeout tras ${timeoutMs}ms`,
              retryable: true
            }
          : run.exitCode === 0 && parsed?.is_error !== true
            ? null
            : {
                code: quotaExhausted ? "PROVIDER_QUOTA_EXHAUSTED" : "CURSOR_AGENT_ERROR",
                message: (combinedErr || run.stdout || `exitCode=${run.exitCode}`).slice(0, 600),
                retryable: false
              }
      };
    }
  };
}

/**
 * Real local Ollama loopback adapter (127.0.0.1:11434 only, 0 EUR, local-only privacy).
 */
export function createOllamaLocalAdapter(options = {}) {
  const endpoint = options.endpoint ?? "http://127.0.0.1:11434/api/generate";
  const parsedUrl = new URL(endpoint);
  if (parsedUrl.hostname !== "127.0.0.1" && parsedUrl.hostname !== "localhost") {
    throw new Error("Ollama local adapter solo admite loopback 127.0.0.1");
  }
  const model = options.model ?? "qwen3.5:4b";
  const timeoutMs = options.timeoutMs ?? 120000;

  return {
    providerId: "ollama-local",
    privacyClass: PRIVACY_CLASS.LOCAL_ONLY,
    executionMode: "real",
    async dispatch({ prompt, artifactPath }) {
      await mkdir(path.dirname(artifactPath), { recursive: true });
      const startedAt = new Date().toISOString();
      const t0 = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model, prompt, stream: false }),
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!res.ok) {
          return {
            executionMode: "real",
            ack: {
              received: false,
              providerId: "ollama-local",
              ackId: null,
              receivedAt: null,
              finishedAt: new Date().toISOString(),
              durationMs: Date.now() - t0,
              exitCode: res.status,
              transport: "ollama-http-loopback",
              rawEventCount: 0
            },
            artifact: null,
            cost: { incrementalCostEur: 0, tokenUsage: null },
            error: { code: "OLLAMA_HTTP_ERROR", message: `HTTP ${res.status}`, retryable: res.status >= 500 }
          };
        }
        const data = await res.json();
        const text = String(data.response ?? "").trim();
        const ackId = `ollama-${model}-${Date.parse(data.created_at ?? startedAt)}`;
        let artifact = null;
        if (text) {
          await writeFile(artifactPath, text, "utf8");
          artifact = {
            path: artifactPath,
            sha256: sha256Text(text),
            bytes: Buffer.byteLength(text, "utf8"),
            content: text
          };
        }
        return {
          executionMode: "real",
          ack: {
            received: true,
            providerId: "ollama-local",
            ackId,
            receivedAt: startedAt,
            finishedAt: new Date().toISOString(),
            durationMs: Date.now() - t0,
            exitCode: 0,
            transport: "ollama-http-loopback",
            rawEventCount: 1
          },
          artifact,
          cost: {
            incrementalCostEur: 0,
            tokenUsage: {
              prompt_eval_count: data.prompt_eval_count ?? null,
              eval_count: data.eval_count ?? null
            }
          },
          error: null
        };
      } catch (err) {
        clearTimeout(timer);
        return {
          executionMode: "real",
          ack: {
            received: false,
            providerId: "ollama-local",
            ackId: null,
            receivedAt: null,
            finishedAt: new Date().toISOString(),
            durationMs: Date.now() - t0,
            exitCode: 1,
            transport: "ollama-http-loopback",
            rawEventCount: 0
          },
          artifact: null,
          cost: { incrementalCostEur: 0, tokenUsage: null },
          error: { code: "OLLAMA_UNAVAILABLE", message: String(err.message ?? err), retryable: true }
        };
      }
    }
  };
}
