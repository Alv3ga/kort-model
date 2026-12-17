import { openMemory } from "../src/memory-store.mjs";

const dir = process.argv[2];
const memory = await openMemory(dir);
const saved = await memory.remember("dato ficticio de bloqueo");
process.send({ ok: saved.receipt.estado === "confirmada" });
process.on("message", async (message) => {
  if (message !== "close") return;
  await memory.close();
  process.exit(0);
});
setInterval(() => {}, 1000);
