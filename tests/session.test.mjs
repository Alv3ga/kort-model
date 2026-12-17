import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openSession } from "../src/session.mjs";

test("una sesión nueva se crea en un directorio vacío y se reabre", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "kort-session-"));
  const dir = path.join(parent, "nuevo");
  const session = await openSession(dir);
  await session.add("user", "dato ficticio de sesión");
  await session.close();
  const again = await openSession(dir);
  assert.equal(again.recent()[0].content, "dato ficticio de sesión");
  await again.close();
});
