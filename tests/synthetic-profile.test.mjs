import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMemory } from "../src/memory-store.mjs";
import { prepareSyntheticProfile } from "../src/profile-seal.mjs";
import { isSealed } from "../src/seal.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const phrase = "dato ficticio del modo sintético";

async function directory() {
  return mkdtemp(path.join(tmpdir(), "kort-sintetico-"));
}

function runKort(args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ["scripts/kort.mjs", ...args], { cwd: root });
    let stderr = "";
    child.stderr.on("data", chunk => {
      stderr += chunk;
    });
    child.on("close", status => resolve({ status, stderr }));
  });
}

test("el modo sintético reabre, rechaza otra clave y recupera un bloqueo", async () => {
  const dir = await directory();
  const seal = await prepareSyntheticProfile(dir);
  const memory = await openMemory(dir, { seal });
  await memory.remember(phrase);
  await assert.rejects(openMemory(dir, { seal }), /escritor/);
  await memory.close();
  const file = path.join(dir, "memoria.json");
  const before = await readFile(file);
  assert.equal(isSealed(before), true);
  assert.equal(before.toString("utf8").includes(phrase), false);
  assert.equal(await readFile(path.join(dir, "clave.sintetica")).then(bytes => bytes.subarray(0, 4).toString()), "SYN1");
  await assert.rejects(readFile(path.join(dir, "clave.dpapi")), { code: "ENOENT" });
  const reopened = await openMemory(dir, { seal: await prepareSyntheticProfile(dir) });
  assert.equal(reopened.list()[0].valor, phrase);
  await reopened.close();
  await assert.rejects(openMemory(dir, { seal: { key: randomBytes(32) } }), /archivo cifrado/);
  assert.deepEqual(await readFile(file), before);
  await writeFile(path.join(dir, ".memoria.lock"), JSON.stringify({ pid: 2147483646, token: "viejo", at: Date.now() }));
  const recovered = await openMemory(dir, { seal: await prepareSyntheticProfile(dir) });
  assert.equal(recovered.list()[0].valor, phrase);
  await recovered.close();
});

test("el modo sintético no usa el perfil privado ni un perfil en texto claro", async () => {
  const refused = await runKort(["--sintetico", "--no-model", "--say", "estado de Founder"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--home distinto del perfil privado/);
  const dir = await directory();
  await writeFile(path.join(dir, "memoria.json"), "{}\n");
  await assert.rejects(prepareSyntheticProfile(dir), /texto claro/);
  const occupied = await directory();
  await writeFile(path.join(occupied, "clave.dpapi"), Buffer.from("no-es-la-clave"));
  await assert.rejects(prepareSyntheticProfile(occupied), /clave del sistema/);
});
