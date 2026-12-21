# Health Partner

Deterministic personal health and cooking harness for AI agents (CLI + Agent Skills).

Health Partner separates **judgment and voice** (handled by your AI assistant such as Muse, Claude Code, or Codex) from **arithmetic, constraints, and persistent state** (handled deterministically on local disk by the CLI).

## Modules

- `profile` — Shared biometrics, training schedule, goals, BMR/TDEE targets, and weight trend log (`~/.health-partner/profile.json`).
- `cooking` — 1–3 day macro- and pack-aligned batch meal planning, 120+ multi-cuisine seed dishes, US/CN ingredient swap groups, conversational grocery lists, hands-free voice batch-prep scheduler, and an offline USDA FoodData Central nutrition & retention engine (`skills/cooking/`).

## Installation (Linux / macOS / Cloud VM)

Requires **Node.js 20+** (or **Bun**) and **Python 3.8+** (standard library only, for `cooking usda` commands). Zero external npm or pip runtime dependencies.

```bash
git clone <repo-url> health-partner
cd health-partner
bun install
bun run build          # builds standalone dist/cli.mjs
npm link               # optional: exposes `health-partner` and `hp` globally
```

Set `HEALTH_PARTNER_DIR` to customize where state files are stored (defaults to `~/.health-partner`):

```bash
export HEALTH_PARTNER_DIR="$HOME/.health-partner"
```

## Quick Start

```bash
# 1. Set your profile and targets
health-partner profile set --sex m --age 30 --height 178 --weight 75 --goal cut --work sedentary --training-days 1,3,5 --training-time evening --people 1 --boxes true --burners 2

# 2. Browse kitchen-compatible dishes
health-partner cooking dishes list --role main

# 3. Propose and apply a 1–3 day batch plan (or auto-generate Component Cooking Mode)
health-partner cooking draft propose --file draft.json
health-partner cooking draft apply
# Or Component Cooking Mode (成分做饭法):
health-partner cooking component auto --days 3 --top 3 --dry-run --prefer-proteins chicken_thigh,frozen_shrimp
health-partner cooking component auto --days 3 --only-proteins chicken_thigh,beef_shank_raw,frozen_shrimp --apply
health-partner cooking component propose --file component-draft.json && health-partner cooking component apply

# 4. Conversational shopping & on-hand deductions
health-partner cooking shopping show
health-partner cooking plan set-raw p1 600 --have

# 5. Hands-free voice cooking scheduler
health-partner cooking prep show
health-partner cooking prep set-steps --file steps.json
health-partner cooking prep start
health-partner cooking prep event 1 done
health-partner cooking prep status

# 6. Offline USDA nutrition & cooking-yield analysis
health-partner cooking usda search "chicken thigh"
health-partner cooking usda analyze --file recipe.txt
```

Pass `--json` to any command for structured JSON output.

## Agent Skill Integration

Point your agent (Muse, Claude Code, Codex) to `skills/cooking/SKILL.md`. The skill uses progressive disclosure: the agent loads `SKILL.md` first and reads `skills/cooking/references/*.md` only for the active task (flavor design, kitchen science, mid-cook rescue, fridge improvisation, baking, or meal planning).

## Development

```bash
bun run typecheck
bun test
bun run build
```

## License

MIT + NO CLAUDE License (`MITNC-1.0` / `LicenseRef-MITNC-1.0`) — see [LICENSE](./LICENSE). Third-party components remain under their original licenses; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
