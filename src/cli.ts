#!/usr/bin/env node
import { failOutput, printOutput } from "./shared/format";
import { COOKING_HELP, parseCliArgs, runCookingCommand, runProfileCommand } from "./cooking/cli";

const ROOT_HELP = `health-partner — Deterministic personal health and cooking harness

Usage:
  health-partner [--json] [--dir <dataDir>] <area> <command> ...

Areas:
  profile   Shared personal biometrics, goals, training days, and weight log
  cooking   Meal planning, batch prep voice scheduler, shopping, and USDA nutrition

${COOKING_HELP}`;

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const [area, ...rest] = args.positional;

  if (!area || area === "help" || (args.flags.help && area !== "profile" && area !== "cooking")) {
    printOutput(args.json, { help: ROOT_HELP }, ROOT_HELP);
    return;
  }

  const subArgs = { ...args, positional: rest };
  if (area === "profile") {
    await runProfileCommand(subArgs);
    return;
  }
  if (area === "cooking") {
    await runCookingCommand(subArgs);
    return;
  }

  failOutput(args.json, `Unknown area "${area}". Available: profile, cooking.`);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
});
