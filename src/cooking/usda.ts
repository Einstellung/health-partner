import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function findScriptPath(): string {
  const selfPath = (() => {
    const raw = fileURLToPath(import.meta.url);
    try {
      return realpathSync(raw);
    } catch {
      return raw;
    }
  })();
  const here = dirname(selfPath);
  const candidates = [
    resolve(here, "../../skills/cooking/scripts/nutrition.py"),
    resolve(here, "../skills/cooking/scripts/nutrition.py"),
    join(process.cwd(), "skills/cooking/scripts/nutrition.py"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(`USDA nutrition script not found (checked ${candidates.join(", ")})`);
}

export interface UsdaResult {
  ok: boolean;
  output: string;
  error?: string;
}

export function runUsdaCommand(args: readonly string[], stdinText?: string): UsdaResult {
  let scriptPath: string;
  try {
    scriptPath = findScriptPath();
  } catch (err) {
    return { ok: false, output: "", error: err instanceof Error ? err.message : String(err) };
  }
  try {
    const out = execFileSync("python3", [scriptPath, ...args], {
      input: stdinText,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, output: out.trimEnd() };
  } catch (err) {
    const e = err as { status?: number; stderr?: string; stdout?: string; message?: string };
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        ok: false,
        output: "",
        error: "python3 is not installed on this machine; USDA offline database commands require Python 3.8+.",
      };
    }
    const detail = (e.stderr || e.stdout || e.message || "USDA script failed").trim();
    return { ok: false, output: "", error: detail };
  }
}
