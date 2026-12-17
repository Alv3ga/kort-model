import { spawn } from "node:child_process";

const SCRIPT = {
  protect: `
Add-Type -AssemblyName System.Security
$ErrorActionPreference = 'Stop'
$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$protected = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($protected))
`,
  unprotect: `
Add-Type -AssemblyName System.Security
$ErrorActionPreference = 'Stop'
$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$clear = [System.Security.Cryptography.ProtectedData]::Unprotect($raw, $null, 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($clear))
`
};

function run(script, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    const out = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.on("error", () => reject(new Error("No se pudo usar el almacén del sistema")));
    child.on("close", (code) => {
      if (code !== 0) reject(new Error("No se pudo usar el almacén del sistema"));
      else resolve(Buffer.from(Buffer.concat(out).toString("utf8").trim(), "base64"));
    });
    child.stdin.end(input);
  });
}

export async function systemProtector() {
  if (process.platform !== "win32") return null;
  return {
    protect(key) {
      return run(SCRIPT.protect, key.toString("base64"));
    },
    unprotect(blob) {
      return run(SCRIPT.unprotect, blob.toString("base64"));
    }
  };
}
