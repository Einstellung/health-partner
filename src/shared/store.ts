import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const MAX_SNAPSHOTS = 20;

export function dataDir(): string {
  const env = process.env.HEALTH_PARTNER_DIR?.trim();
  return env ? resolve(env) : join(homedir(), ".health-partner");
}

export function cookingDir(root = dataDir()): string {
  return join(root, "cooking");
}

export function versionsDir(root = dataDir()): string {
  return join(cookingDir(root), "versions");
}

export function intakeDir(root = dataDir()): string {
  return join(root, "intake");
}

export function sleepDir(root = dataDir()): string {
  return join(root, "sleep");
}

export function bodyDir(root = dataDir()): string {
  return join(root, "body");
}

export function journalDir(root = dataDir()): string {
  return join(root, "journal");
}

export function dbPath(root = dataDir()): string {
  return join(root, "health.db");
}

/** Save a JSON snapshot before mutating state so `undo` can restore it exactly. */
export async function saveSnapshot(tag: string, payload: unknown, root = dataDir()): Promise<string> {
  const dir = versionsDir(root);
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "");
  const cleanTag = tag.replace(/[^a-z0-9_-]/gi, "-").slice(0, 32) || "snap";
  const file = `${stamp}-${cleanTag}.json`;
  const path = join(dir, file);
  await writeFile(path, JSON.stringify(payload, null, 2) + "\n", "utf8");

  const entries = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  if (entries.length > MAX_SNAPSHOTS) {
    const drop = entries.slice(0, entries.length - MAX_SNAPSHOTS);
    await Promise.all(drop.map((f) => unlink(join(dir, f)).catch(() => undefined)));
  }
  return file;
}

/** Pop and return the newest snapshot payload, or null if none exist. */
export async function popLastSnapshot(root = dataDir()): Promise<{ file: string; payload: unknown } | null> {
  const dir = versionsDir(root);
  let entries: string[];
  try {
    entries = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw err;
  }
  const latest = entries.at(-1);
  if (!latest) return null;
  const path = join(dir, latest);
  const raw = await readFile(path, "utf8");
  const payload = JSON.parse(raw) as unknown;
  await unlink(path);
  return { file: latest, payload };
}
