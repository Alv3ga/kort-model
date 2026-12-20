import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Lectura local de metadatos GitHub/Git. Solo lectura; no clona ni empuja.
 */
export async function readLocalGithubMetadata(repoPath) {
  const root = path.resolve(repoPath);
  const info = await stat(root);
  if (!info.isDirectory()) {
    throw new Error("El repositorio local no es una carpeta");
  }
  let head = null;
  try {
    head = (await readFile(path.join(root, ".git", "HEAD"), "utf8")).trim();
  } catch {
    head = null;
  }
  let readme = null;
  for (const name of ["README.md", "readme.md", "README.txt"]) {
    try {
      readme = (await readFile(path.join(root, name), "utf8")).slice(0, 400);
      break;
    } catch {
      /* next */
    }
  }
  return {
    kind: "github_local",
    root,
    readonly: true,
    head,
    readmePreview: readme,
    remoteHint: "metadatos locales; sin red"
  };
}

export function shouldSkipGithubPath(filePath) {
  const normalized = String(filePath ?? "").replace(/\\/g, "/");
  return (
    normalized.includes("/.git/") ||
    normalized.endsWith("/.git") ||
    normalized.includes("/node_modules/") ||
    normalized.includes("/.ssh/")
  );
}
