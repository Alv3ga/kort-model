import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPrivacyCoordinator, readPrivacyJournal } from "../src/privacy/index.mjs";
import { isSealed } from "../src/seal.mjs";

const ORIGINAL = "synthetic-purge-journal-original-v1";
const OTHER = "synthetic-purge-journal-unrelated-v1";

for (const encrypted of [false, true]) {
  test(`unverified journal survives a new request and restart (encrypted=${encrypted})`, async (t) => {
    const home = await mkdtemp(path.join(tmpdir(), "kort-purge-retention-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const cache = path.join(home, "cache");
    await mkdir(cache);
    const lateFile = path.join(cache, "late-copy.txt");
    const otherFile = path.join(cache, "unrelated.txt");
    const journalFile = path.join(home, "privacy-purge.journal");
    await writeFile(otherFile, OTHER);
    const sealKey = encrypted ? randomBytes(32) : null;

    // Model a late local write after that surface was already marked done.
    const first = await createPrivacyCoordinator({
      home, sealKey, autoRecover: false,
      hooks: { async afterSurface(id) {
        if (id === "caches") await writeFile(lateFile, ORIGINAL);
      } }
    });
    const result = await first.purge({ kind: "topic", topic: ORIGINAL });
    assert.equal(result.purgeComplete, false);
    assert.ok(result.leaks.some((entry) => entry.file === lateFile));
    const prior = await readPrivacyJournal(home, sealKey);
    assert.ok(prior);
    assert.ok(Object.values(prior.surfaces).every((status) => status === "done"));
    assert.ok(prior.needles.includes(ORIGINAL));
    const before = await readFile(journalFile);
    assert.equal(isSealed(before), encrypted);
    if (encrypted) assert.equal(before.includes(Buffer.from(ORIGINAL)), false);

    // Reopen the coordinator. Auto-recovery still cannot verify the late copy.
    const restarted = await createPrivacyCoordinator({ home, sealKey, autoRecover: true });
    const blocked = await restarted.purge({ kind: "topic", topic: OTHER });
    assert.equal(blocked.purgeComplete, false);
    assert.equal(blocked.failed, true);
    assert.equal((await readPrivacyJournal(home, sealKey)).opId, prior.opId);
    assert.deepEqual(await readFile(journalFile), before);
    assert.equal(await readFile(otherFile, "utf8"), OTHER);
    assert.equal(await readFile(lateFile, "utf8"), ORIGINAL);

    // Resolve the residual deliberately, not by pretending it was purged.
    await rm(lateFile);
    const recovered = await restarted.recover();
    assert.equal(recovered.purgeComplete, true);
    assert.equal(recovered.opId, prior.opId);
    await assert.rejects(readFile(journalFile), { code: "ENOENT" });
    assert.equal(await readFile(otherFile, "utf8"), OTHER);

    const next = await restarted.purge({ kind: "topic", topic: OTHER });
    assert.equal(next.purgeComplete, true);
    await assert.rejects(readFile(otherFile), { code: "ENOENT" });
  });
}
