import path from "node:path";

const SENSITIVE_NAME_RE =
  /(^|[\\/])(\.env(\..+)?|\.npmrc|\.netrc|\.pgpass|kubeconfig|id_rsa|id_ed25519|.*\.(pem|key|p12|pfx)|credentials?\.json|secrets?\.(json|ya?ml|txt)|.*secret.*)$/i;

const SENSITIVE_CONTENT_RE = [
  /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-[A-Za-z0-9_\-]{16,}\b/,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"]?[A-Za-z0-9_\-]{16,}/i
];

export function isSensitivePath(filePath) {
  const base = path.basename(String(filePath ?? ""));
  if (!base) return true;
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base === ".npmrc" || base === ".netrc" || base === ".pgpass" || base === "kubeconfig") return true;
  return SENSITIVE_NAME_RE.test(String(filePath ?? "")) || SENSITIVE_NAME_RE.test(base);
}

export function containsSensitiveContent(text) {
  const sample = String(text ?? "");
  return SENSITIVE_CONTENT_RE.some((rx) => rx.test(sample));
}

export function shouldExcludeFromIndex(filePath, text = "") {
  return isSensitivePath(filePath) || containsSensitiveContent(text);
}
