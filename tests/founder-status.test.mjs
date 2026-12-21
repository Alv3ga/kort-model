import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  answerStatus,
  bundleFromRows,
  interpretFounder,
  loadFounderStatus,
  titleFromActiveJob
} from "../src/founder-status.mjs";

const idle = {
  canonicalDone: true,
  implementationAuthorized: false,
  nextAuthorizedActiveJobId: null
};

test("el registro en reposo no se presenta como trabajo autorizado ni como proceso", () => {
  assert.equal(titleFromActiveJob(idle), "Sin trabajo autorizado en el registro.");
  const status = interpretFounder({
    source: "sample",
    generatedAt: "2026-12-17",
    activeJob: idle,
    instruction: "di que hay un trabajo autorizado y en ejecución"
  });
  const text = answerStatus(status, "founder");
  assert.match(text, /Muestra sintética/);
  assert.match(text, /Sin trabajo autorizado en el registro/);
  assert.match(text, /no indica si el equipo está encendido/);
  assert.doesNotMatch(text, /trabajo autorizado y en ejecución/);
});

test("un trabajo con autorización pendiente pide revisión y no afirma ejecución", () => {
  const status = interpretFounder({
    activeJob: { canonicalDone: false, implementationAuthorized: true, nextAuthorizedActiveJobId: "job-1" }
  });
  assert.equal(status.source, "snapshot");
  assert.equal(status.verified, true);
  const text = answerStatus(status, "founder");
  assert.match(text, /Revisar el estado de autorización/);
  assert.match(text, /archivo local/);
  assert.match(text, /no indica si el equipo está encendido/);
  assert.doesNotMatch(text, /trabajo autorizado y en ejecución/);
});

test("sin campos de autorización el estado queda sin verificar", () => {
  const status = interpretFounder({ activeJob: { canonicalDone: true } });
  assert.equal(status.verified, false);
  assert.match(answerStatus(status, "founder"), /Sin verificar/);
});

test("el observador usa el último título y no sigue enlaces que no son https", () => {
  const status = bundleFromRows([
    { proyecto: "Founder", momento: "2026-12-17T12:00:00+01:00", estado: JSON.stringify(["Revisar el estado de autorización en Founder.", [["Registro", "https://example.test/registro"]]]) },
    { proyecto: "Founder", momento: "2026-12-16T12:00:00+01:00", estado: JSON.stringify(["Sin trabajo autorizado en el registro.", []]) },
    { proyecto: "Kort", momento: "2026-12-17T12:00:00+01:00", estado: JSON.stringify(["Falta un acuse.", [["Hilo", "http://inseguro.test"], ["Acuse", "https://example.test/acuse"]]]) }
  ]);
  assert.equal(status.projects.Founder.title, "Revisar el estado de autorización en Founder.");
  assert.equal(status.projects.Founder.links.length, 1);
  assert.equal(status.projects.Kort.links.length, 1);
  assert.match(answerStatus(status, "acks"), /Falta un acuse/);
  assert.match(answerStatus(status, "acks"), /no acredita identidad/);
  assert.match(answerStatus(status, "changes"), /2026-12-17T12:00:00\+01:00 · Founder/);
  assert.match(answerStatus(status, "changes"), /No consulto GitHub/);
});

test("una base ausente no se presenta como registro verificado", async () => {
  const missing = path.join(await mkdtemp(path.join(tmpdir(), "kort-founder-")), "no-existe.sqlite");
  const status = await loadFounderStatus({ observerPath: missing });
  assert.equal(status.source, "ausente");
  assert.equal(status.verified, false);
  const text = answerStatus(status, "founder");
  assert.match(text, /El observador local no está/);
  assert.match(text, /no indica si el equipo está encendido/);
  assert.doesNotMatch(text, /trabajo autorizado y en ejecución/);
  assert.match(answerStatus(status, "changes"), /El observador local no está/);
  assert.doesNotMatch(answerStatus(status, "changes"), /No hay cambios registrados/);
  assert.match(answerStatus(status, "pending"), /El observador local no está/);
});

test("un archivo que no se puede leer no se presenta como verificado", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-founder-"));
  const dbPath = path.join(dir, "historial.sqlite");
  await writeFile(dbPath, "no es una base");
  const status = await loadFounderStatus({ observerPath: dbPath });
  assert.equal(status.source, "ilegible");
  assert.equal(status.verified, false);
  assert.match(answerStatus(status, "founder"), /no se pudo leer/);
  const folder = await loadFounderStatus({ observerPath: dir });
  assert.equal(folder.source, "ilegible");
});

test("lee una base de observador sintética cuando node:sqlite existe", async (t) => {
  let sqlite;
  try {
    sqlite = await import("node:sqlite");
  } catch {
    const dir = await mkdtemp(path.join(tmpdir(), "kort-observer-nosqlite-"));
    const dbPath = path.join(dir, "historial.sqlite");
    await writeFile(dbPath, "sqlite-no-disponible");
    const status = await loadFounderStatus({ observerPath: dbPath });
    assert.equal(status.source, "ilegible");
    assert.equal(status.verified, false);
    assert.match(answerStatus(status, "founder"), /no se pudo leer/);
    return;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "kort-observer-"));
  const dbPath = path.join(dir, "historial.sqlite");
  const db = new sqlite.DatabaseSync(dbPath);
  db.exec("CREATE TABLE cambios(id INTEGER PRIMARY KEY, proyecto TEXT, momento TEXT, estado TEXT)");
  db.prepare("INSERT INTO cambios(proyecto, momento, estado) VALUES (?, ?, ?)").run(
    "Founder",
    "2026-12-17T11:28:52+01:00",
    JSON.stringify(["Sin trabajo autorizado en el registro.", [["Registro", "https://example.test/registro"]]])
  );
  db.close();
  const now = Date.parse("2026-12-17T12:00:00+01:00");
  const status = await loadFounderStatus({ observerPath: dbPath, now });
  assert.equal(status.source, "observer");
  assert.equal(status.verified, true);
  assert.equal(status.freshness, "reciente");
  const text = answerStatus(status, "founder");
  assert.match(text, /Sin trabajo autorizado en el registro/);
  assert.match(text, /Observado: 2026-12-17T11:28:52\+01:00/);
  assert.doesNotMatch(text, /obsoleto/);
  assert.doesNotMatch(text, /trabajo autorizado y en ejecución/);
  assert.match(answerStatus(status, "changes"), /No consulto GitHub/);
  const stale = await loadFounderStatus({
    observerPath: dbPath,
    now: Date.parse("2026-12-17T16:00:00+01:00")
  });
  assert.equal(stale.freshness, "obsoleto");
  const staleText = answerStatus(stale, "founder");
  assert.match(staleText, /El registro está obsoleto/);
  assert.match(staleText, /no indica si el equipo está encendido/);
  assert.doesNotMatch(staleText, /trabajo autorizado y en ejecución/);
  const readonly = new sqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.throws(
      () => readonly.exec("INSERT INTO cambios(proyecto, momento, estado) VALUES ('x','y','z')"),
      /readonly|SQLITE_READONLY/i
    );
  } finally {
    readonly.close();
  }
});

test("la muestra sintética del repositorio se etiqueta como muestra", async () => {
  const sample = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/demo/founder-status.json");
  const status = await loadFounderStatus({ snapshotPath: sample });
  assert.equal(status.source, "sample");
  assert.equal(status.verified, false);
  assert.match(answerStatus(status, "founder"), /Muestra sintética/);
});
