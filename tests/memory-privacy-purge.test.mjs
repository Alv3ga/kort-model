import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { reply } from "../src/conversation.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openProceduralRules } from "../src/procedural-rules-store.mjs";
import { memorySession, openSession } from "../src/session.mjs";
import { isSealed } from "../src/seal.mjs";
import { PURGE_JOURNAL_FILE, contentContainsNeedle } from "../src/memory-privacy.mjs";

const OLD_SECRET = "secreto-sintetico-version-alfa";
const NEW_SECRET = "secreto-sintetico-version-beta";
const OTHER_SECRET = "recuerdo-ajeno-intacto-gamma";
const SHORT_SECRET = "xy";

async function tempDir(prefix) {
  return mkdtemp(path.join(tmpdir(), prefix));
}

function blobOf(value) {
  return JSON.stringify(value);
}

test("el contrato distingue borrado lógico, purga de aplicación y destrucción forense", async () => {
  const dir = await tempDir("kort-privacy-contract-");
  const memory = await openMemory(dir);
  const session = memorySession();
  const saved = await memory.remember(OTHER_SECRET);
  const forgotten = await reply({
    text: `borra el recuerdo ${saved.memory.id}`,
    memory,
    session
  });
  assert.match(forgotten.text, /Borrado lógico/);
  assert.match(forgotten.text, /tombstone|historial/i);
  assert.doesNotMatch(forgotten.text, /Purga de datos de la aplicación completada/);
  const again = await memory.remember(OLD_SECRET);
  const purged = await reply({
    text: `purga el recuerdo ${again.memory.id}`,
    memory,
    session
  });
  assert.equal(purged.purgeComplete, true);
  assert.match(purged.text, /Purga de datos de la aplicación/);
  assert.match(purged.text, /fuera del alcance de Node\/OS/);
  assert.match(purged.text, /destrucción forense/);
  await memory.close();
});

test("la purga elimina versiones anteriores, recibos y conserva recuerdos ajenos", async () => {
  const dir = await tempDir("kort-privacy-versions-");
  const memory = await openMemory(dir);
  const target = await memory.remember(OLD_SECRET);
  await memory.correct(target.memory.id, NEW_SECRET);
  const other = await memory.remember(OTHER_SECRET);
  const purged = await memory.purgeData(target.memory.id);
  assert.equal(purged.receipt.estado, "confirmada");
  assert.ok(purged.purgedNeedles.includes(OLD_SECRET));
  assert.ok(purged.purgedNeedles.includes(NEW_SECRET));
  const exported = blobOf(memory.exportAll());
  assert.doesNotMatch(exported, new RegExp(OLD_SECRET));
  assert.doesNotMatch(exported, new RegExp(NEW_SECRET));
  assert.match(exported, new RegExp(OTHER_SECRET));
  assert.equal(memory.list()[0].id, other.memory.id);
  await memory.close();
  const again = await openMemory(dir);
  const roundtrip = blobOf(again.exportAll());
  assert.doesNotMatch(roundtrip, new RegExp(OLD_SECRET));
  assert.doesNotMatch(roundtrip, new RegExp(NEW_SECRET));
  assert.match(roundtrip, new RegExp(OTHER_SECRET));
  await again.close();
});

test("valores de menos de 4 caracteres se purgan de memoria y sesión", async () => {
  const dir = await tempDir("kort-privacy-short-");
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  await reply({ text: `recuerda que ${SHORT_SECRET}`, memory, session });
  await reply({ text: "recuerda que valor largo de control", memory, session });
  const target = memory.list().find((item) => item.valor === SHORT_SECRET);
  assert.equal(contentContainsNeedle("recuerda que xy", SHORT_SECRET), true);
  assert.equal(contentContainsNeedle("tabla de control", SHORT_SECRET), false);
  const purged = await reply({
    text: `purga el recuerdo ${target.id}`,
    memory,
    session
  });
  assert.equal(purged.purgeComplete, true);
  assert.doesNotMatch(blobOf(memory.exportAll()), /"xy"/);
  const sessionDump = blobOf(session.recent(40));
  assert.equal(sessionDump.includes(`"content":"${SHORT_SECRET}"`) || sessionDump.includes(`que ${SHORT_SECRET}`), false);
  assert.match(blobOf(memory.exportAll()), /valor largo de control/);
  await memory.close();
  await session.close();
  const memory2 = await openMemory(dir);
  const session2 = await openSession(dir);
  assert.doesNotMatch(blobOf(memory2.exportAll()), /"valor": "xy"/);
  const persisted = await readFile(session2.file, "utf8");
  assert.equal(persisted.includes(`que ${SHORT_SECRET}`), false);
  assert.match(blobOf(memory2.exportAll()), /valor largo de control/);
  await memory2.close();
  await session2.close();
});

test("speak no reintroduce la petición sensible de purga ni el secreto citado", async () => {
  const dir = await tempDir("kort-privacy-speak-");
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  await reply({ text: `recuerda que ${OLD_SECRET}`, memory, session });
  const purged = await reply({
    text: `purga el recuerdo «${OLD_SECRET}»`,
    memory,
    session
  });
  assert.equal(purged.purgeComplete, true);
  const dump = blobOf({
    memory: memory.exportAll(),
    session: session.recent(40),
    file: await readFile(session.file, "utf8")
  });
  assert.doesNotMatch(dump, new RegExp(OLD_SECRET));
  assert.match(dump, /purga el recuerdo/);
  await memory.close();
  await session.close();
});

test("si falla la limpieza de sesión no hay confirmación global de purga", async () => {
  const dir = await tempDir("kort-privacy-session-fail-");
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  await reply({ text: `recuerda que ${OLD_SECRET}`, memory, session });
  const target = memory.list()[0];
  session.purgeTurnsForMemory = async () => {
    throw new Error("sesión bloqueada");
  };
  const purged = await reply({
    text: `purga el recuerdo ${target.id}`,
    memory,
    session
  });
  assert.equal(purged.purgeComplete, false);
  assert.equal(purged.failed, true);
  assert.match(purged.text, /No confirmo la purga global/);
  assert.doesNotMatch(purged.text, /Purga de datos de la aplicación completada/);
  await memory.close();
  await session.close();
});

test("un fallo de escritura de memoria no confirma la purga y no pierde el recuerdo ajeno", async () => {
  const dir = await tempDir("kort-privacy-write-fail-");
  let failPurge = false;
  const memory = await openMemory(dir, {
    persist: async (value) => {
      if (failPurge && blobOf(value).includes("purga_aplicacion")) {
        throw new Error("disco lleno");
      }
      await writeFile(path.join(dir, "memoria.json"), JSON.stringify(value, null, 2) + "\n");
    }
  });
  const target = await memory.remember(OLD_SECRET);
  await memory.remember(OTHER_SECRET);
  failPurge = true;
  const purged = await memory.purgeData(target.memory.id);
  assert.equal(purged.receipt.estado, "fallida");
  assert.match(blobOf(memory.exportAll()), new RegExp(OLD_SECRET));
  assert.match(blobOf(memory.exportAll()), new RegExp(OTHER_SECRET));
  await memory.close();
});

test("la recuperación tras interrupción termina la purga sin reabrir secretos", async () => {
  const dir = await tempDir("kort-privacy-recover-");
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const saved = await memory.remember(OLD_SECRET);
  await memory.correct(saved.memory.id, NEW_SECRET);
  await memory.remember(OTHER_SECRET);
  await session.add("user", `recuerda que ${OLD_SECRET}`);
  await session.add("assistant", `lista ${NEW_SECRET}`);
  await session.add("user", `recuerda que ${OTHER_SECRET}`);
  await memory.close();
  await session.close();

  const memory2 = await openMemory(dir, {
    persist: async (value) => {
      await writeFile(path.join(dir, "memoria.json"), JSON.stringify(value, null, 2) + "\n");
      if (blobOf(value).includes("purga_aplicacion")) {
        throw new Error("corte tras persistir memoria");
      }
    }
  });
  const interrupted = await memory2.purgeData(saved.memory.id);
  assert.equal(interrupted.receipt.estado, "fallida");
  await memory2.close();

  const journalFile = path.join(dir, PURGE_JOURNAL_FILE);
  const journalRaw = await readFile(journalFile, "utf8");
  assert.match(journalRaw, new RegExp(OLD_SECRET));

  const memory3 = await openMemory(dir);
  const session3 = await openSession(dir);
  const exported = blobOf(memory3.exportAll());
  assert.doesNotMatch(exported, new RegExp(OLD_SECRET));
  assert.doesNotMatch(exported, new RegExp(NEW_SECRET));
  assert.match(exported, new RegExp(OTHER_SECRET));
  const sessionDump = await readFile(session3.file, "utf8");
  assert.doesNotMatch(sessionDump, new RegExp(OLD_SECRET));
  assert.doesNotMatch(sessionDump, new RegExp(NEW_SECRET));
  assert.match(sessionDump, new RegExp(OTHER_SECRET));
  await assert.rejects(readFile(journalFile, "utf8"), { code: "ENOENT" });
  await memory3.close();
  await session3.close();
});

test("la purga cifrada no deja secretos en claro y sobrevive al reinicio", async () => {
  const dir = await tempDir("kort-privacy-seal-");
  const seal = { key: randomBytes(32) };
  const memory = await openMemory(dir, { seal });
  const session = await openSession(dir, { seal });
  await reply({ text: `recuerda que ${OLD_SECRET}`, memory, session });
  const target = memory.list()[0];
  await reply({ text: `corrige el recuerdo ${target.id} a ${NEW_SECRET}`, memory, session });
  const purged = await reply({
    text: `purga el recuerdo ${target.id}`,
    memory,
    session
  });
  assert.equal(purged.purgeComplete, true);
  await memory.close();
  await session.close();
  const memoryBytes = await readFile(path.join(dir, "memoria.json"));
  const sessionBytes = await readFile(path.join(dir, "sesion.json"));
  assert.equal(isSealed(memoryBytes), true);
  assert.equal(isSealed(sessionBytes), true);
  assert.equal(memoryBytes.toString("utf8").includes(OLD_SECRET), false);
  assert.equal(memoryBytes.toString("utf8").includes(NEW_SECRET), false);
  assert.equal(sessionBytes.toString("utf8").includes(OLD_SECRET), false);
  const memory2 = await openMemory(dir, { seal });
  const session2 = await openSession(dir, { seal });
  assert.doesNotMatch(blobOf(memory2.exportAll()), new RegExp(OLD_SECRET));
  assert.doesNotMatch(blobOf(memory2.exportAll()), new RegExp(NEW_SECRET));
  assert.doesNotMatch(blobOf(session2.recent(40)), new RegExp(OLD_SECRET));
  await memory2.close();
  await session2.close();
});

test("purgas y altas concurrentes conservan el recuerdo ajeno", async () => {
  const dir = await tempDir("kort-privacy-concurrent-");
  const memory = await openMemory(dir);
  const target = await memory.remember(OLD_SECRET);
  const [purged, other] = await Promise.all([
    memory.purgeData(target.memory.id),
    memory.remember(OTHER_SECRET)
  ]);
  assert.equal(purged.receipt.estado, "confirmada");
  assert.equal(other.receipt.estado, "confirmada");
  const exported = blobOf(memory.exportAll());
  assert.doesNotMatch(exported, new RegExp(OLD_SECRET));
  assert.match(exported, new RegExp(OTHER_SECRET));
  await memory.close();
  const again = await openMemory(dir);
  assert.equal(again.list().length, 1);
  assert.equal(again.list()[0].valor, OTHER_SECRET);
  await again.close();
});

test("un reintento tras fallo de sesión completa la purga pendiente", async () => {
  const dir = await tempDir("kort-privacy-retry-");
  const memory = await openMemory(dir);
  let failSession = false;
  const session = await openSession(dir, {
    persist: async (value) => {
      if (failSession) throw new Error("sesión no escribible");
      await writeFile(path.join(dir, "sesion.json"), JSON.stringify(value, null, 2) + "\n");
    }
  });
  await reply({ text: `recuerda que ${OLD_SECRET}`, memory, session });
  const target = memory.list()[0];
  failSession = true;
  const first = await reply({
    text: `purga el recuerdo ${target.id}`,
    memory,
    session
  });
  assert.equal(first.purgeComplete, false);
  failSession = false;
  await memory.close();
  await session.close();
  const memory2 = await openMemory(dir);
  const session2 = await openSession(dir);
  assert.doesNotMatch(blobOf(memory2.exportAll()), new RegExp(OLD_SECRET));
  assert.doesNotMatch(await readFile(session2.file, "utf8"), new RegExp(OLD_SECRET));
  await memory2.close();
  await session2.close();
});

test("las reglas procedimentales que copian el secreto se limpian como almacén secundario", async () => {
  const dir = await tempDir("kort-privacy-rules-");
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  const rules = await openProceduralRules(dir);
  await reply({ text: `recuerda que ${OLD_SECRET}`, memory, session, proceduralRules: rules });
  await rules.learnFromCorrection({
    namespace: "personal",
    trigger: "cuando hable del secreto",
    instruction: `repite ${OLD_SECRET}`
  });
  await rules.learnFromCorrection({
    namespace: "personal",
    trigger: "saludo neutro",
    instruction: "responde con buenos días"
  });
  const target = memory.list()[0];
  const purged = await reply({
    text: `purga el recuerdo ${target.id}`,
    memory,
    session,
    proceduralRules: rules
  });
  assert.equal(purged.purgeComplete, true);
  const exported = blobOf(rules.exportAll());
  assert.doesNotMatch(exported, new RegExp(OLD_SECRET));
  assert.match(exported, /buenos días/);
  await memory.close();
  await session.close();
  await rules.close();
});
