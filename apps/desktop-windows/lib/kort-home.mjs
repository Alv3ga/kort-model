import os from "node:os";
import path from "node:path";

/** Perfil Kort: `--home` en CLI > `KORT_HOME` > ~/.kort-local. En modo sintético nunca usa el perfil privado. */
export function resolveKortHome(env = process.env) {
  if (env.KORT_HOME) return path.resolve(env.KORT_HOME);
  if (String(env.KORT_DATA_MODE ?? "").trim() === "synthetic") {
    return path.resolve(path.join(os.tmpdir(), "kort-synthetic-home"));
  }
  return path.resolve(path.join(os.homedir(), ".kort-local"));
}

export async function probeKortSalud(baseUrl, fetchImpl = fetch, timeoutMs = 2000) {
  const origin = String(baseUrl ?? "").replace(/\/$/, "");
  if (!origin.startsWith("http://127.0.0.1:")) return false;
  try {
    const response = await fetchImpl(`${origin}/salud`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return false;
    const body = await response.json().catch(() => ({}));
    return body.ok === true;
  } catch {
    return false;
  }
}

export async function waitForKortLoopbackReady({
  baseUrl,
  homeDir,
  maxMs = 45_000,
  fetchImpl = fetch,
  credentialPath,
} = {}) {
  const { access, readFile } = await import("node:fs/promises");
  const credFile = credentialPath ?? path.join(homeDir ?? resolveKortHome(), "credencial.txt");
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const saludOk = await probeKortSalud(baseUrl, fetchImpl, 2500);
    let credOk = false;
    try {
      const token = (await readFile(credFile, "utf8")).trim();
      credOk = /^[a-f0-9]{64}$/.test(token);
    } catch {
      credOk = false;
    }
    if (saludOk && credOk) return { ok: true, salud: true, credential: true };
    await new Promise((r) => setTimeout(r, 250));
  }
  return { ok: false, salud: await probeKortSalud(baseUrl, fetchImpl), credential: false };
}