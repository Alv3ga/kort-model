/**
 * Contrato declarativo de dominios (Skill Packs) para un único núcleo Kort.
 * Aislamiento estricto de memoria: lecturas cross-namespace requieren autorización explícita.
 */

export const DOMAIN_IDS = Object.freeze([
  "personal",
  "kortia",
  "founder",
  "dev",
  "sport",
  "learning",
  "workspace"
]);

export const DEFAULT_DOMAIN = "personal";

const PACKS = {
  personal: {
    id: "personal",
    label: "Personal",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["personal"],
    writeNamespaces: ["personal"],
    allowedTools: new Set(["memory.read", "memory.write", "founder.read"]),
    toneKey: "personal"
  },
  kortia: {
    id: "kortia",
    label: "Kortia",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["kortia"],
    writeNamespaces: ["kortia"],
    allowedTools: new Set(["memory.read", "memory.write", "finance.read", "founder.read"]),
    toneKey: "kortia"
  },
  founder: {
    id: "founder",
    label: "Founder",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["founder"],
    writeNamespaces: ["founder"],
    allowedTools: new Set(["memory.read", "memory.write", "founder.read", "founder.draft"]),
    toneKey: "founder"
  },
  dev: {
    id: "dev",
    label: "Desarrollo",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["dev"],
    writeNamespaces: ["dev"],
    allowedTools: new Set(["memory.read", "memory.write", "tool.invoke.readonly"]),
    toneKey: "dev"
  },
  sport: {
    id: "sport",
    label: "Deporte",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["sport"],
    writeNamespaces: ["sport"],
    allowedTools: new Set(["memory.read", "memory.write"]),
    toneKey: "sport"
  },
  learning: {
    id: "learning",
    label: "Aprendizaje",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["learning"],
    writeNamespaces: ["learning"],
    allowedTools: new Set(["memory.read", "memory.write"]),
    toneKey: "learning"
  },
  workspace: {
    id: "workspace",
    label: "Espacio de trabajo",
    memoryIsolation: "strict",
    defaultLang: "es",
    readNamespaces: ["workspace"],
    writeNamespaces: ["workspace"],
    allowedTools: new Set(["memory.read", "memory.write", "calendar.read", "gmail.read"]),
    toneKey: "workspace"
  }
};

export function assertDomainId(id) {
  if (!DOMAIN_IDS.includes(id)) {
    throw new Error(`Dominio no válido: ${id}`);
  }
  return id;
}

export function getSkillPack(domainId = DEFAULT_DOMAIN) {
  const id = assertDomainId(domainId);
  return PACKS[id];
}

export function listSkillPacks() {
  return DOMAIN_IDS.map((id) => ({ ...PACKS[id], allowedTools: [...PACKS[id].allowedTools] }));
}

/**
 * Comprueba si el dominio activo puede leer recuerdos de `targetNamespace`.
 * @param {string} activeDomain
 * @param {string} targetNamespace
 * @param {{ grants?: string[] }} [opts] grants explícitos: nombres de namespace autorizados en este turno
 */
export function canReadNamespace(activeDomain, targetNamespace, opts = {}) {
  assertDomainId(activeDomain);
  assertDomainId(targetNamespace);
  const pack = getSkillPack(activeDomain);
  if (pack.readNamespaces.includes(targetNamespace)) return true;
  const grants = opts.grants ?? [];
  return grants.includes(targetNamespace);
}

export function canWriteNamespace(activeDomain, targetNamespace, opts = {}) {
  assertDomainId(activeDomain);
  assertDomainId(targetNamespace);
  const pack = getSkillPack(activeDomain);
  if (pack.writeNamespaces.includes(targetNamespace)) return true;
  const grants = opts.grants ?? [];
  return grants.includes(targetNamespace);
}