import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const owners = new Map();

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

async function processStartedAt(pid) {
  if (process.platform === "win32") {
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile",
      "-Command",
      `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`
    ], { timeout: 8000, windowsHide: true });
    const value = Date.parse(stdout.trim());
    return Number.isNaN(value) ? null : value;
  }
  const stat = await readFile(`/proc/${pid}/stat`, "utf8");
  const end = stat.lastIndexOf(")");
  const ticks = Number(stat.slice(end + 2).trim().split(/\s+/)[19]);
  const uptime = Number((await readFile("/proc/uptime", "utf8")).split(" ")[0]);
  if (!Number.isFinite(ticks) || !Number.isFinite(uptime)) return null;
  return Date.now() - uptime * 1000 + ticks * 10;
}

async function ownerStillLive(current) {
  if (!current || !pidAlive(current.pid)) return false;
  try {
    const started = await processStartedAt(current.pid);
    if (started === null || !Number.isInteger(current.at)) return true;
    return started <= current.at + 2000;
  } catch {
    return true;
  }
}

async function readLock(file) {
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    if (!data || typeof data.token !== "string" || !Number.isInteger(data.pid)) return null;
    return data;
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    return null;
  }
}

async function acquireFileLock(dir, role) {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `.${role}.lock`);
  const token = `${process.pid}.${randomBytes(8).toString("hex")}`;
  const payload = JSON.stringify({ pid: process.pid, token, at: Date.now() });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    let handle;
    try {
      handle = await open(file, "wx", 0o600);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const current = await readLock(file);
      if (current === undefined) continue;
      if (await ownerStillLive(current)) throw new Error("Ya hay un escritor en este directorio");
      const aside = `${file}.${randomBytes(4).toString("hex")}.viejo`;
      try {
        await rename(file, aside);
      } catch (renameError) {
        if (renameError?.code === "ENOENT") continue;
        throw new Error("Ya hay un escritor en este directorio");
      }
      await rm(aside, { force: true });
      continue;
    }
    try {
      await handle.writeFile(payload);
      await handle.sync();
    } catch (error) {
      await rm(file, { force: true });
      throw error;
    } finally {
      await handle.close();
    }
    return {
      async release() {
        const current = await readLock(file);
        if (!current || current.token !== token) return;
        await rm(file, { force: true });
      }
    };
  }
  throw new Error("Ya hay un escritor en este directorio");
}

export async function acquireWriter(dir, role) {
  const key = `${path.resolve(dir)}\0${role}`;
  if (owners.has(key)) throw new Error("Ya hay un escritor en este directorio");
  let chain = Promise.resolve();
  let fileLock = null;
  const claim = {
    exclusive(work) {
      const run = chain.then(work, work);
      chain = run.then(() => {}, () => {});
      return run;
    },
    async release() {
      owners.delete(key);
      if (fileLock) await fileLock.release();
    }
  };
  owners.set(key, claim);
  try {
    fileLock = await acquireFileLock(dir, role);
  } catch (error) {
    owners.delete(key);
    throw error;
  }
  return claim;
}

export async function writeAtomic(file, contents) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  let handle;
  try {
    handle = await open(temporary, "w", 0o600);
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    if (handle) await handle.close();
  }
  try {
    await rename(temporary, file);
    if (process.platform !== "win32") {
      const directory = path.dirname(file);
      const dirHandle = await open(directory, "r");
      try {
        await dirHandle.sync();
      } finally {
        await dirHandle.close();
      }
    }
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
