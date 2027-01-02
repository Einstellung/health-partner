#!/usr/bin/env node
import { failOutput, printOutput } from "./shared/format";
import { COOKING_HELP, parseCliArgs, runCookingCommand, runProfileCommand } from "./cooking/cli";
import { PARTNER_AREAS, PARTNER_HELP, runPartnerCommand } from "./partner/cli";

const ROOT_HELP = `health-partner — Deterministic personal health facts, measurement & ledger harness

Usage:
  health-partner [--json] [--dir <dataDir>] <area> <command> ...

${PARTNER_HELP}

Shared & legacy areas:
  profile   Shared personal biometrics, goals, training days, and weight log
  cooking   Legacy meal-prep planner & offline USDA database (frozen; use intake for daily logging)

${COOKING_HELP}`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = parseCliArgs(argv);
  const [area, ...rest] = args.positional;

  if (!area || area === "help" || (args.flags.help && area !== "profile" && area !== "cooking" && !PARTNER_AREAS.has(area))) {
    printOutput(args.json, { help: ROOT_HELP }, ROOT_HELP);
    return;
  }

  if (PARTNER_AREAS.has(area)) {
    await runPartnerCommand(argv);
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

  failOutput(args.json, `Unknown area "${area}". Available: status, review, intake, sleep, body, journal, profile, cooking.`);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
});
