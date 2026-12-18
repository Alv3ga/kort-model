import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP_PKG = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

/**
 * Resuelve invocación npm/npx segura en win32 (evita EINVAL de npm.cmd con shell:false en Node 20.12+/22+).
 * @param {"npm"|"npx"} tool
 * @param {string[]} args
 * @param {NodeJS.Platform} [platform]
 */
export function resolvePackageManagerInvocation(tool, args, platform = process.platform) {
  if (platform !== "win32") {
    return { command: tool, args: [...args], shell: false };
  }
  const joined = [tool, ...args].join(" ");
  return {
    command: process.env.ComSpec || "cmd.exe",
    args: ["/d", "/s", "/c", joined],
    shell: false,
  };
}

export function resolveElectronBuilderInvocation(builderArgs, platform = process.platform) {
  const args = ["electron-builder", ...builderArgs];
  if (platform !== "win32") {
    return { command: "npx", args, shell: false, cwd: DESKTOP_PKG };
  }
  const joined = ["npx", ...args].join(" ");
  return {
    command: process.env.ComSpec || "cmd.exe",
    args: ["/d", "/s", "/c", joined],
    shell: false,
    cwd: DESKTOP_PKG,
  };
}