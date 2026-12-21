import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemory } from "../src/memory-store.mjs";
import { systemProtector } from "../src/os-key.mjs";
import { prepareProfile } from "../src/profile-seal.mjs";
import { openSession } from "../src/session.mjs";
import { isSealed } from "../src/seal.mjs";

function protector() {
  return {
    async protect(key) {
      return Buffer.concat([Buffer.from("test"), key]);
    },
    async unprotect(blob) {
      if (!blob.subarray(0, 4).equals(Buffer.from("test"))) throw new Error("clave");
      return Buffer.from(blob.subarray(4));
    }
  };
}

async function directory() {
  return mkdtemp(path.join(tmpdir(), "kort-seal-"));
}

test("un perfil nuevo se reabre cifrado y una clave distinta no borra el archivo", async () => {
  const dir = await directory();
  const seal = await prepareProfile(dir, protector());
  const memory = await openMemory(dir, { seal });
  const session = await openSession(dir, { seal });
  await memory.remember("dato ficticio cifrado");
  await session.add("user", "frase ficticia de sesión");
  await memory.close();
  await session.close();
  const memoryFile = path.join(dir, "memoria.json");
  const before = await readFile(memoryFile);
  assert.equal(isSealed(before), true);
  assert.equal((await readFile(memoryFile, "utf8")).includes("dato ficticio cifrado"), false);
  const again = await prepareProfile(dir, protector());
  const reopened = await openMemory(dir, { seal: again });
  const messages = await openSession(dir, { seal: again });
  assert.equal(reopened.list()[0].valor, "dato ficticio cifrado");
  assert.equal(messages.recent()[0].content, "frase ficticia de sesión");
  await reopened.close();
  await messages.close();
  await assert.rejects(openMemory(dir, { seal: { key: randomBytes(32) } }), /archivo cifrado/);
  assert.deepEqual(await readFile(memoryFile), before);
});

test("un perfil en texto claro no se migra ni se borra", async () => {
  const dir = await directory();
  const file = path.join(dir, "memoria.json");
  await writeFile(file, JSON.stringify({ version: 1, memories: [], receipts: [] }) + "\n");
  const seal = await prepareProfile(dir, protector());
  assert.equal(seal.key, null);
  const memory = await openMemory(dir, { seal: { key: randomBytes(32) } });
  await memory.remember("dato ficticio sin migrar");
  await memory.close();
  const text = await readFile(file, "utf8");
  assert.equal(text.trim().startsWith("{"), true);
  assert.equal(text.includes("dato ficticio sin migrar"), true);
});

test("sin almacén seguro no se crea un perfil en texto claro", async () => {
  const dir = await directory();
  await assert.rejects(prepareProfile(dir, null), /No se crea un perfil en texto claro/);
  await assert.rejects(access(path.join(dir, "memoria.json")), { code: "ENOENT" });
  await assert.rejects(access(path.join(dir, "clave.dpapi")), { code: "ENOENT" });
  const plain = path.join(dir, "memoria.json");
  const original = JSON.stringify({ version: 1, memories: [], receipts: [] }) + "\n";
  await writeFile(plain, original);
  const seal = await prepareProfile(dir, null);
  assert.equal(seal.key, null);
  assert.equal(await readFile(plain, "utf8"), original);
});

test("Windows envuelve la clave con el almacén del sistema", async () => {
  const store = await systemProtector();
  if (process.platform !== "win32") {
    assert.equal(store, null);
    return;
  }
  assert.ok(store);
  const dir = await directory();
  const seal = await prepareProfile(dir, store);
  const memory = await openMemory(dir, { seal });
  await memory.remember("dato ficticio del sistema");
  await memory.close();
  const file = path.join(dir, "memoria.json");
  const before = await readFile(file);
  const again = await prepareProfile(dir, store);
  const reopened = await openMemory(dir, { seal: again });
  assert.equal(reopened.list()[0].valor, "dato ficticio del sistema");
  await reopened.close();
  await writeFile(path.join(dir, "clave.dpapi"), await store.protect(randomBytes(32)));
  await assert.rejects(prepareProfile(dir, store).then(next => openMemory(dir, { seal: next })), /archivo cifrado/);
  assert.deepEqual(await readFile(file), before);
});
