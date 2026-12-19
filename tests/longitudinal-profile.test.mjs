import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MEMORY_PURGE_REDACTED } from "../src/memory-store.mjs";
import { isSealed } from "../src/seal.mjs";
import {
  INSUFFICIENT_PREFIX,
  LONGITUDINAL_PURGE_REDACTED,
  extractClaims,
  openLongitudinalProfile
} from "../src/longitudinal/index.mjs";

async function openProfile(options = {}) {
  const dir = options.dir ?? (await mkdtemp(path.join(tmpdir(), "kort-longitudinal-")));
  let tick = 0;
  const stamps = options.stamps ?? null;
  const profile = await openLongitudinalProfile(dir, {
    now: () => {
      if (stamps) return stamps[Math.min(tick++, stamps.length - 1)];
      const n = String(tick++).padStart(2, "0");
      return `2026-01-01T12:00:${n}.000Z`;
    },
    nextId: (() => {
      let n = 0;
      return () => `lng-${String(++n).padStart(4, "0")}`;
    })(),
    seal: options.seal
  });
  return { dir, profile };
}

async function seedLife(profile) {
  const conversation = await profile.startConversation({
    id: "conv-vida-01",
    at: "2024-03-10T09:00:00.000Z",
    title: "perfil sintético"
  });
  const turns = [
    ["2024-03-10T09:00:00.000Z", "msg-01", "Trabajo en Norte Labs como analista. Vivo de alquiler en Sevilla."],
    ["2024-09-02T18:00:00.000Z", "msg-02", "Creo que podría cambiar de ciudad el año que viene."],
    ["2025-01-15T10:00:00.000Z", "msg-03", "He cambiado de trabajo: ahora trabajo en Atlas Software."],
    ["2025-02-01T11:00:00.000Z", "msg-04", "Me he mudado a Madrid."],
    ["2025-06-20T12:00:00.000Z", "msg-05", "He comprado un piso en Madrid."],
    ["2025-11-03T08:30:00.000Z", "msg-06", "Ha nacido mi hija Luna."],
    [
      "2026-01-12T16:00:00.000Z",
      "msg-07",
      "Mis ingresos han subido y ahora tributo con rendimientos del trabajo más altos. Tengo la obligación de presentar la declaración anual. Mi objetivo es mantener un fondo de emergencia."
    ]
  ];
  const results = [];
  for (const [at, messageId, content] of turns) {
    results.push(
      await profile.ingestTurn({
        conversationId: conversation.id,
        messageId,
        role: "user",
        content,
        at
      })
    );
  }
  return { conversation, results };
}

test("el extractor distingue hecho, hipótesis e inferencia conversacional", () => {
  const facts = extractClaims("Trabajo en Norte Labs como analista. Vivo de alquiler en Sevilla.");
  assert.ok(facts.some((item) => item.kind === "fact" && item.subject === "empleo.empleador"));
  assert.ok(facts.some((item) => item.subject === "residencia.ciudad" && item.value === "Sevilla"));
  const hypo = extractClaims("Creo que podría cambiar de ciudad el año que viene.");
  assert.equal(hypo[0].kind, "hypothesis");
  assert.ok(hypo[0].confidence < 0.5);
});

test("construye perfil dinámico por conversación y conserva memoria previa", async () => {
  const { profile } = await openProfile();
  const { conversation } = await seedLife(profile);
  const stored = profile.listConversations();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, conversation.id);
  assert.equal(stored[0].messages.length, 7);
  const current = profile.currentProfile("2026-02-01T00:00:00.000Z");
  assert.ok(current.some((item) => item.subject === "empleo.empleador" && /Atlas Software/i.test(item.value)));
  assert.ok(current.some((item) => item.subject === "residencia.ciudad" && item.value === "Madrid"));
  assert.ok(current.some((item) => item.kind === "hypothesis" && item.topic === "residencia"));
  assert.ok(current.every((item) => item.observedAt && typeof item.confidence === "number"));
  await profile.close();
});

test("un cambio laboral y una mudanza cierran vigencia sin borrar el pasado", async () => {
  const { profile } = await openProfile();
  await seedLife(profile);
  const job = profile.validity("empleo.empleador");
  assert.equal(job.sufficient, true);
  assert.match(job.text, /Antes: Norte Labs/);
  assert.match(job.text, /hasta 2025-01-15/);
  assert.match(job.text, /Ahora: Atlas Software/);
  const city = profile.validity("residencia.ciudad");
  assert.match(city.text, /Antes: Sevilla/);
  assert.match(city.text, /Ahora: Madrid/);
  const history = profile.history("empleo.empleador");
  assert.equal(history[0].value.includes("Norte Labs"), true);
  assert.equal(history[0].estado, "superseded");
  assert.equal(history.at(-1).estado, "activo");
  await profile.close();
});

test("relaciona acontecimientos separados: trabajo, mudanza, vivienda, nacimiento y economía", async () => {
  const { profile } = await openProfile();
  await seedLife(profile);
  const types = profile.events().map((item) => item.type);
  for (const expected of [
    "cambio_laboral",
    "mudanza",
    "adquisicion_vivienda",
    "nacimiento",
    "cambio_economico",
    "obligacion",
    "objetivo"
  ]) {
    assert.ok(types.includes(expected), `falta acontecimiento ${expected}`);
  }
  const relations = profile.relations();
  assert.ok(relations.some((item) => item.note.includes("cambio laboral precede a la mudanza")));
  assert.ok(relations.some((item) => item.note.includes("mudanza precede a la adquisición")));
  const current = profile.currentProfile("2026-02-01T00:00:00.000Z");
  assert.ok(current.some((item) => item.kind === "inference" && item.subject === "relacion.trabajo_residencia"));
  assert.ok(current.some((item) => item.kind === "inference" && item.subject === "relacion.familia_obligacion"));
  assert.ok(current.some((item) => item.kind === "fact" && item.subject === "familia.descendencia"));
  assert.ok(current.some((item) => item.subject === "vivienda.regimen" && /propiedad/i.test(item.value)));
  await profile.close();
});

test("detecta contradicción sin actualizar en silencio el hecho vigente", async () => {
  const { profile } = await openProfile();
  const { conversation } = await seedLife(profile);
  const clash = await profile.ingestTurn({
    conversationId: conversation.id,
    messageId: "msg-08",
    role: "user",
    content: "Sigo trabajando en Norte Labs.",
    at: "2026-02-02T09:00:00.000Z"
  });
  assert.equal(clash.contradictions.length, 1);
  assert.equal(clash.contradictions[0].subject, "empleo.empleador");
  assert.match(clash.contradictions[0].previousValue, /Atlas Software/);
  assert.match(clash.contradictions[0].incomingValue, /Norte Labs/);
  const current = profile.currentProfile("2026-02-03T00:00:00.000Z");
  assert.ok(current.some((item) => item.subject === "empleo.empleador" && /Atlas Software/i.test(item.value)));
  assert.equal(profile.contradictions().length, 1);
  await profile.close();
});

test("la recuperación selectiva respeta el presupuesto de contexto", async () => {
  const { profile } = await openProfile();
  await seedLife(profile);
  const tight = profile.retrieve("Madrid trabajo vivienda familia ingresos", { maxItems: 3, maxChars: 280 });
  assert.ok(tight.entries.length <= 3);
  assert.ok(tight.usedChars <= 280);
  assert.ok(tight.omitted >= 1);
  assert.ok(tight.entries.every((item) => item.kind === "fact" || item.kind === "inference" || item.kind === "hypothesis"));
  const wide = profile.retrieve("Madrid", { maxItems: 8, maxChars: 1200 });
  assert.ok(wide.entries.length >= tight.entries.length);
  await profile.close();
});

test("explica la procedencia con conversación, fecha y mensaje fuente", async () => {
  const { profile } = await openProfile();
  await seedLife(profile);
  const birth = profile.currentProfile("2026-02-01T00:00:00.000Z").find((item) => item.subject === "familia.descendencia");
  const explained = profile.explain(birth.id);
  assert.equal(explained.sufficient, true);
  assert.equal(explained.conversationId, "conv-vida-01");
  assert.equal(explained.messageId, "msg-06");
  assert.equal(explained.at, "2025-11-03T08:30:00.000Z");
  assert.match(explained.text, /conversación conv-vida-01/);
  assert.match(explained.text, /mensaje msg-06/);
  assert.match(explained.excerpt, /Ha nacido mi hija Luna/);
  await profile.close();
});

test("si falta información lo reconoce y no inventa", async () => {
  const { profile } = await openProfile();
  await seedLife(profile);
  const missing = profile.consult({ text: "grupo sanguíneo y alergias" });
  assert.equal(missing.sufficient, false);
  assert.equal(missing.invented, false);
  assert.match(missing.text, new RegExp(INSUFFICIENT_PREFIX));
  assert.equal(missing.entries.length, 0);
  const unknown = profile.explain("lng-9999");
  assert.equal(unknown.sufficient, false);
  await profile.close();
});

test("consulta, corrige y borra entradas individuales o por tema", async () => {
  const { profile } = await openProfile();
  await seedLife(profile);
  const job = profile.consult({ text: "Atlas Software" });
  assert.equal(job.sufficient, true);
  const empleo = job.entries.find((item) => item.subject === "empleo.empleador");
  const corrected = await profile.correct(empleo.id, "Atlas Software Iberia");
  assert.equal(corrected.receipt.estado, "confirmada");
  assert.equal(corrected.entry.value, "Atlas Software Iberia");
  assert.equal(corrected.entry.historial.at(-1).cambio, "corregido");
  const after = profile.consult({ id: empleo.id });
  assert.match(after.text, /Atlas Software Iberia/);

  const forgotten = await profile.forget(empleo.id);
  assert.equal(forgotten.receipt.estado, "confirmada");
  assert.equal(profile.consult({ id: empleo.id }).sufficient, false);
  assert.equal(profile.history("empleo.empleador").some((item) => item.estado === "borrado"), true);

  const topic = await profile.forgetTopic("objetivos");
  assert.equal(topic.receipt.estado, "confirmada");
  assert.equal(profile.consult({ topic: "objetivos" }).sufficient, false);
  await profile.close();
});

test("la purga por entrada o tema no deja restos exportables", async () => {
  const { dir, profile } = await openProfile();
  await seedLife(profile);
  const child = profile.currentProfile("2026-02-01T00:00:00.000Z").find((item) => item.subject === "familia.descendencia");
  const purged = await profile.purgeData(child.id);
  assert.equal(purged.receipt.accion, "purga_datos_aplicacion");
  assert.equal(LONGITUDINAL_PURGE_REDACTED, MEMORY_PURGE_REDACTED);
  assert.doesNotMatch(JSON.stringify(profile.exportAll()), /hija Luna/);
  await profile.purgeTopic("economia");
  const exported = JSON.stringify(profile.exportAll());
  assert.doesNotMatch(exported, /ingresos han subido/);
  assert.doesNotMatch(exported, /declaración anual/);
  await profile.close();
  const again = await openLongitudinalProfile(dir);
  assert.doesNotMatch(JSON.stringify(again.exportAll()), /hija Luna/);
  await again.close();
});

test("reabre el perfil cifrado y rechaza otra clave", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-longitudinal-seal-"));
  const key = randomBytes(32);
  const profile = await openLongitudinalProfile(dir, { seal: { key } });
  const conversation = await profile.startConversation({ id: "conv-seal", title: "sello" });
  await profile.ingestTurn({
    conversationId: conversation.id,
    messageId: "msg-s1",
    role: "user",
    content: "Trabajo en Norte Labs como analista.",
    at: "2026-03-01T10:00:00.000Z"
  });
  await profile.close();
  const raw = await readFile(path.join(dir, "perfil-longitudinal.json"));
  assert.equal(isSealed(raw), true);
  assert.equal(raw.toString("utf8").includes("Norte Labs"), false);
  const reopened = await openLongitudinalProfile(dir, { seal: { key } });
  assert.ok(reopened.currentProfile().some((item) => /Norte Labs/.test(item.value)));
  await reopened.close();
  await assert.rejects(openLongitudinalProfile(dir, { seal: { key: randomBytes(32) } }), /archivo cifrado/);
});
