# Health Partner

Deterministic personal health and cooking harness for AI agents (CLI + Agent Skills).

Health Partner separates **judgment and voice** (handled by your AI assistant such as Muse, Claude Code, or Codex) from **arithmetic, constraints, and persistent state** (handled deterministically on local disk by the CLI).

## Modules

- `profile` — Shared biometrics, training schedule, goals, BMR/TDEE targets, and weight trend log (`~/.health-partner/profile.json`).
- `cooking` — Flexible 1–7 day macro- and pack-aligned batch meal planning with 1–2 prep sessions (twice-a-week recommended default; 1–3 day single-session cycles fully supported), 120+ multi-cuisine seed dishes, US/CN ingredient swap groups, conversational grocery lists, hands-free voice batch-prep scheduler, and an offline USDA FoodData Central nutrition & retention engine (`skills/cooking/`).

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

# 3. Propose and apply a 1–7 day plan with 1–2 prep sessions (MAX_PLAN_DAYS=7, MAX_PREP_SESSIONS=2)
# Recommended default: twice a week (7 days, 2 prep sessions, e.g. Sunday evening + Wednesday/Thursday)
health-partner cooking draft propose --file draft.json   # sessions: [{ id: "s1", ... }, { id: "s2", ... }]
health-partner cooking draft apply
# Or Component Cooking Mode (成分做饭法; --days defaults to 7, accepts 1..7):
# Inventory-first: `component auto` uses home inventory unless `--no-inventory` is passed.
health-partner cooking inventory set 大米 2000
health-partner cooking inventory set 鸡胸肉 500
health-partner cooking inventory show
health-partner cooking component auto --days 7 --sessions 2 --prep-day 0 --prep-part evening --prep-day-2 4 --prep-part-2 morning --top 3 --dry-run --prefer-proteins chicken_thigh,frozen_shrimp
# Shorter 1–3 day single-session cycles remain fully supported:
health-partner cooking component auto --days 3 --only-proteins chicken_thigh,beef_shank_raw,frozen_shrimp --apply
health-partner cooking component propose --file component-draft.json && health-partner cooking component apply

# 4. Conversational shopping, on-hand deductions, carryover & thaw reminders
health-partner cooking shopping show        # single weekly trip; Session 2 meats flagged freeze-on-arrival
health-partner cooking shopping done        # carries freezer leftovers & new pantry items into inventory
health-partner cooking plan set-raw p1 600 --have
health-partner cooking plan tonight         # evening-before thaw reminders for Session 2

# 5. Hands-free voice cooking scheduler
# show|set-steps|start|event|status|done accept [--session <id>] (e.g. s1, s2);
# omit --session to auto-select the next pending session.
health-partner cooking prep show
health-partner cooking prep show --session s2
health-partner cooking prep set-steps --file steps.json --session s1
health-partner cooking prep start
health-partner cooking prep event 1 done
health-partner cooking prep status
health-partner cooking prep done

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
