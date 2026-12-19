import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

// Windows PowerShell 5.1 writes UTF-16LE with BOM on `>` and UTF-8 with BOM on
// `Out-File -Encoding utf8`; both must load as the same JSON as a plain UTF-8 file.
export function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString("utf8");
  }
  return buffer.toString("utf8");
}

export function normalizeNewlines(text) {
  return text.replace(/\r\n?/g, "\n");
}

export async function readText(file) {
  return normalizeNewlines(decodeText(await readFile(file)));
}

export async function readJson(file) {
  const text = await readText(file);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`JSON no válido en ${path.basename(String(file))}: ${error.message}`);
  }
}

export function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
}

export function stableHash(value) {
  return sha256(canonicalJson(value));
}

export function formatJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

export async function writeJsonExclusive(file, value) {
  try {
    await writeFile(file, formatJson(value), { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`No se sobrescribe ${path.basename(file)}: ya existe. Usa otro nombre para conservar la ejecución anterior.`);
    }
    throw error;
  }
}

export async function writeTextExclusive(file, text) {
  try {
    await writeFile(file, text, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`No se sobrescribe ${path.basename(file)}: ya existe.`);
    }
    throw error;
  }
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

// Model tags such as `qwen2.5:7b` or `hf.co/org/model:Q4_K_M` are not valid
// Windows file names, so every path segment derived from them goes through here.
export function safePathSegment(name, fallback = "modelo") {
  let segment = String(name ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .replace(/^[. ]+/g, "");
  if (!segment) segment = fallback;
  if (WINDOWS_RESERVED.test(segment.split(".")[0])) segment = "_" + segment;
  return segment.slice(0, 80);
}

export function utcStamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

export async function createUniqueDir(parent, base) {
  await mkdir(parent, { recursive: true });
  const safeBase = safePathSegment(base, "ejecucion");
  for (let attempt = 1; attempt <= 1000; attempt++) {
    const name = attempt === 1 ? safeBase : `${safeBase}-${attempt}`;
    const dir = path.join(parent, name);
    try {
      await mkdir(dir);
      return { dir, name };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  throw new Error("No se pudo crear un directorio de ejecución único");
}

export function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
