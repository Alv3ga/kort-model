import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const owners = new Map();

export function claimWriter(dir, role) {
  const key = `${path.resolve(dir)}\0${role}`;
  if (owners.has(key)) throw new Error("Ya hay un escritor en este directorio");
  let chain = Promise.resolve();
  const claim = {
    exclusive(work) {
      const run = chain.then(work, work);
      chain = run.then(() => {}, () => {});
      return run;
    },
    release() {
      owners.delete(key);
    }
  };
  owners.set(key, claim);
  return claim;
}

export async function writeAtomic(file, contents) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, contents, { mode: 0o600 });
  try {
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function ensureCredential(dir) {
  const file = path.join(dir, "credencial.txt");
  try {
    const current = (await readFile(file, "utf8")).trim();
    if (/^[a-f0-9]{64}$/.test(current)) return current;
    throw new Error("La credencial local no es válida");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const created = randomBytes(32).toString("hex");
  await writeAtomic(file, `${created}\n`);
  return created;
}
