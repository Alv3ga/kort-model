import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { canReadNamespace, getSkillPack } from "../src/domains/skill-packs.mjs";
import { createKortContext, FOUNDER_UNVERIFIED } from "../src/kort-context.mjs";
import { openMemory } from "../src/memory-store.mjs";
import { openSession } from "../src/session.mjs";

test("skill pack declara siete dominios con aislamiento estricto", () => {
  const ids = ["personal", "kortia", "founder", "dev", "sport", "learning", "workspace"];
  for (const id of ids) {
    assert.equal(getSkillPack(id).memoryIsolation, "strict");
  }
  assert.equal(canReadNamespace("personal", "dev"), false);
  assert.equal(canReadNamespace("personal", "dev", { grants: ["dev"] }), true);
});

test("memoria en dev no aparece en personal sin autorización", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-ns-"));
  const memory = await openMemory(dir);
  const session = await openSession(dir);
  await memory.remember("secreto dev", "conversacion", { namespace: "dev" });
  const personal = createKortContext({
    memory,
    session,
    founder: FOUNDER_UNVERIFIED,
    namespace: "personal"
  });
  const listed = await personal.turn("enséñame lo que has guardado");
  assert.match(listed.text, /otro dominio|No hay recuerdos/i);
  const granted = createKortContext({
    memory,
    session,
    founder: FOUNDER_UNVERIFIED,
    namespace: "personal",
    crossNamespaceGrants: ["dev"]
  });
  const withGrant = await granted.turn("enséñame lo que has guardado");
  assert.match(withGrant.text, /secreto dev/);
  await memory.close();
  await session.close();
});