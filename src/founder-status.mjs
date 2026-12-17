import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DISCLAIMER = "El registro no indica si el equipo está encendido ni si hay un proceso en ejecución.";
export const ACK_NOTE = "Un acuse no acredita identidad, pruebas ni autorización.";

export function defaultObserverPath() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "FounderKortSupervisor", "historial.sqlite");
}

function unavailable(source = "unavailable") {
  return {
    source,
    verified: false,
    observedAt: null,
    title: "Sin verificar.",
    projects: {},
    history: [],
    disclaimer: DISCLAIMER
  };
}

export function titleFromActiveJob(job) {
  if (!job || typeof job !== "object") return null;
  const { canonicalDone, implementationAuthorized, nextAuthorizedActiveJobId } = job;
  if (typeof canonicalDone !== "boolean" || typeof implementationAuthorized !== "boolean" || !("nextAuthorizedActiveJobId" in job)) {
    return null;
  }
  if (canonicalDone === true && implementationAuthorized === false && nextAuthorizedActiveJobId === null) {
    return "Sin trabajo autorizado en el registro.";
  }
  return "Revisar el estado de autorización en Founder.";
}

function parseLinks(value) {
  if (!Array.isArray(value)) return [];
  const links = [];
  for (const item of value) {
    if (!Array.isArray(item) || typeof item[0] !== "string" || typeof item[1] !== "string") continue;
    if (!item[1].startsWith("https://")) continue;
    links.push({ label: item[0], url: item[1] });
  }
  return links;
}

function parseEstado(raw) {
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data) || typeof data[0] !== "string") return null;
    return { title: data[0], links: parseLinks(data[1]) };
  } catch {
    return null;
  }
}

export function bundleFromRows(rows) {
  const projects = {};
  const history = [];
  for (const row of rows) {
    if (!row || typeof row.proyecto !== "string" || typeof row.momento !== "string") continue;
    const parsed = parseEstado(row.estado);
    if (!parsed) continue;
    if (!projects[row.proyecto]) projects[row.proyecto] = { title: parsed.title, links: parsed.links };
    if (history.length < 8) history.push({ project: row.proyecto, at: row.momento, title: parsed.title });
  }
  const founder = projects.Founder;
  return {
    source: "observer",
    verified: Boolean(founder),
    observedAt: history[0]?.at ?? null,
    title: founder?.title ?? "Sin verificar.",
    projects,
    history,
    disclaimer: DISCLAIMER
  };
}

export function interpretFounder(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return unavailable();
  if (input.source === "observer" && input.projects && typeof input.projects === "object") {
    return { ...input, disclaimer: DISCLAIMER };
  }
  const source = input.source === "sample" ? "sample" : "snapshot";
  const title = titleFromActiveJob(input.activeJob);
  if (!title) return unavailable(source);
  return {
    source,
    verified: source === "snapshot",
    observedAt: typeof input.generatedAt === "string" ? input.generatedAt : null,
    title,
    projects: { Founder: { title, links: [] } },
    history: [],
    disclaimer: DISCLAIMER
  };
}

async function readObserver(dbPath) {
  let reader;
  try {
    reader = await import("./observer-db.mjs");
  } catch {
    return null;
  }
  try {
    return bundleFromRows(reader.readObserverDatabase(dbPath));
  } catch (error) {
    if (error?.code === "ERR_SQLITE_ERROR" || error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function loadFounderStatus(options = {}) {
  if (options.snapshotPath) {
    return interpretFounder(JSON.parse(await readFile(options.snapshotPath, "utf8")));
  }
  const observed = await readObserver(options.observerPath || defaultObserverPath());
  return observed ?? unavailable();
}

function preface(status) {
  if (status.source === "sample") return "Muestra sintética. No es el registro en vivo. ";
  if (status.source === "snapshot") return "Lectura de un archivo local. ";
  return "";
}

function freshness(status) {
  return status.observedAt ? `Observado: ${status.observedAt}.` : "Sin fecha de observación.";
}

const DECISION = "Decisión pendiente: esta lectura no autoriza ni ejecuta un trabajo.";

export function answerStatus(status, kind, name) {
  const current = status ?? unavailable();
  const prefix = preface(current);
  switch (kind) {
    case "founder": {
      const labels = current.projects.Founder?.links?.map(link => link.label).join("; ");
      return prefix + current.title + (labels ? " " + labels + "." : "") + " " + freshness(current) + " " + DECISION + " " + current.disclaimer;
    }
    case "pending":
      return prefix + freshness(current) + " " + DECISION + " " + current.disclaimer;
    case "changes": {
      if (!current.history.length) return prefix + "No hay cambios registrados. " + freshness(current) + " " + current.disclaimer;
      const lines = current.history.slice(0, 5).map(item => `${item.at} · ${item.project} — ${item.title}`);
      return prefix + lines.join("\n") + "\n" + freshness(current) + "\nSolo se listan cambios ya registrados. No consulto GitHub en este turno.";
    }
    case "acks": {
      const kort = current.projects.Kort;
      if (!kort) return prefix + "Sin acuses verificados. " + ACK_NOTE;
      return prefix + kort.title + " " + ACK_NOTE;
    }
    case "summary": {
      const entries = Object.entries(current.projects);
      if (!entries.length) return prefix + current.title + " " + current.disclaimer;
      return prefix + entries.map(([project, value]) => `${project} — ${value.title}`).join(" ") + " " + current.disclaimer;
    }
    case "project": {
      const project = current.projects[name];
      if (!project) return prefix + "Sin verificar. " + current.disclaimer;
      return prefix + project.title + " " + current.disclaimer;
    }
    default: {
      const unexpected = kind;
      throw new Error("Consulta no reconocida: " + unexpected);
    }
  }
}
