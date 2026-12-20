export const CONTEXT_DESTINATIONS = Object.freeze([
  "chatgpt",
  "grok-build",
  "antigravity",
  "cursor",
  "founder"
]);

const EXTERNAL_DESTINATIONS = new Set(["chatgpt", "grok-build", "antigravity", "cursor"]);

export function isExternalDestination(destination) {
  return EXTERNAL_DESTINATIONS.has(String(destination ?? "").toLowerCase());
}

/**
 * Paquete mínimo por tarea. Nunca incluye la biblioteca completa.
 * Destinos externos quedan bloqueados hasta autorización humana explícita.
 */
export function buildContextPackage({
  destination,
  task,
  citations = [],
  authorized = false,
  maxFragments = 4
} = {}) {
  const dest = String(destination ?? "").toLowerCase();
  if (!CONTEXT_DESTINATIONS.includes(dest)) {
    throw new Error("Destino de paquete no reconocido");
  }
  const fragments = citations.slice(0, maxFragments).map((cite) => ({
    file: cite.file,
    page: cite.page ?? 1,
    modifiedAt: cite.modifiedAt ?? null,
    project: cite.project ?? null,
    excerpt: typeof cite.excerpt === "string" ? cite.excerpt : cite.excerpt?.content ?? ""
  }));
  const requiresAuthorization = isExternalDestination(dest);
  const allowed = !requiresAuthorization || authorized === true;
  return {
    destination: dest,
    task: String(task ?? "").slice(0, 240),
    fragments: allowed ? fragments : [],
    citationCount: fragments.length,
    fullLibraryShared: false,
    requiresAuthorization,
    authorized: allowed,
    blockedReason: allowed ? null : "Transferencia externa bloqueada hasta autorización explícita.",
    preparedAt: new Date().toISOString()
  };
}
