# Health Partner

Deterministic personal health **facts, measurement, ledgers, and guardrails** harness for AI agents (CLI + Agent Skills).

Following the Bitter Lesson, **Partner v1** keeps deterministic code thin and factual while letting the outer AI agent (e.g. Muse, Codex, Claude Code) handle judgment, food/delivery choices, and low-friction coaching:

- `health-partner` CLI owns **truth**: exact food/nutrition verification, eating-mode-agnostic intake logs, wake-date-keyed sleep facts & robust 28-day baselines, body/DEXA hard judges, append-only decision-adherence-outcome trajectories, and proactive deduplication/cooldown guardrails.
- The outer agent reads `health-partner status --json`, verifies meal proposals with `intake check --json`, logs real behavior, and speaks concise human conclusions instead of number dumps.

## Modules (Partner v1)

- `status` — One-call factual snapshot for agents (targets, sleep deltas vs 28d baseline, today/7d intake balance, perishability-ranked inventory, last 48h context tags, favorites, guardrails).
- `review` — Objective multi-day / quarterly review aggregator (`--days 7|90`) covering sleep/RHR/HRV shifts, intake precision/mode mix, DEXA/waist/weight progress, and adherence rates.
- `intake` — Eating-mode-agnostic verifier & ledger (`assembly` / `onepot` / `cook` / `delivery` / `out` / `skip`) reusing the built-in food table & label overrides, plus personal favorites pool (`~/.health-partner/intake/`).
- `sleep` — Wake-date-indexed sleep facts & robust median/MAD 28-day baseline math (`~/.health-partner/sleep/nights.json`).
- `body` — Append-only workouts, subjective check-ins, and slow hard judges like DEXA SMM/body-fat, tape, labs, and scale (`~/.health-partner/body/events.jsonl`; weight syncs with `profile.json`).
- `journal` — Append-only decision/intervention → adherence → outcome trajectory ledger plus deterministic slot dedup, daily proactive cap (`<= 3`), and anomaly-ask cooldown (`<= 2/wk`, `>= 48h`) (`~/.health-partner/journal/`).
- `profile` — Shared biometrics, training schedule, goals, BMR/TDEE targets, and weight trend log (`~/.health-partner/profile.json`).
- `cooking` — **Frozen legacy module** (tagged `legacy-cooking-solver-20270101`), preserved for backward compatibility and offline USDA queries (`cooking usda ...`).

## Installation (Linux / macOS / Cloud VM)

Requires **Node.js 20+** (or **Bun**). Zero external npm runtime dependencies. (Legacy `cooking usda` commands additionally use Python 3.8+ stdlib only.)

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

## Quick Start (Partner v1)

```bash
# 1. Profile
health-partner profile set --sex m --age 30 --height 172 --weight 65 --goal gain --work sedentary --training-days 1,2,3,4,5 --training-time morning

# 2. Ingest sleep night (keyed by WAKE date YYYY-MM-DD)
health-partner sleep ingest --date 2027-01-01 --duration 336 --bedtime 01:30 --waketime 07:06 --hr 55 --hrv 55.7 --debt 72 --tags late_night,alcohol

# 3. Verify a meal or delivery option before recommending
health-partner intake check --items "chicken_breast:250,rice_cooked:250,frozen_broccoli:150" --json

# 4. Log real intake (eating-mode agnostic)
health-partner intake log --slot lunch --mode delivery --precision estimated --name "grilled fish + rice" --kcal 980 --protein 48 --fat 32 --carbs 110 --sodium 1550 --tags out,alcohol
health-partner intake log --slot dinner --mode onepot --precision measured --items "chicken_breast:250,rice_cooked:250,frozen_broccoli:150" --deduct-inventory

# 5. Log workout / check-in / DEXA or tape measurements
health-partner body workout --summary "upper body bench 70kg" --rpe 8 --tags heavy
health-partner body measure --source dexa --smm 31.2 --bf 14.5 --waist 77

# 6. Read unified status snapshot & guardrails before coaching
health-partner status --json

# 7. Record decision trajectory & outcome
health-partner journal record --trigger morning_brief --action "Lighter session today, keep protein full"
health-partner journal outcome <refId> --adherence followed

# 8. Weekly or 90-day objective review
health-partner review --days 7 --json
health-partner review --days 90 --json
```

Pass `--json` to any command for structured JSON output.

## Agent Skill Integration

Point your agent (Muse, Codex, Claude Code) to [`skills/partner/SKILL.md`](./skills/partner/SKILL.md) for the Partner v1 operating contract. The legacy cooking skill remains at [`skills/cooking/SKILL.md`](./skills/cooking/SKILL.md).

## Development

```bash
bun run typecheck
bun run build
bun test
```

## License

MIT + NO CLAUDE License (`MITNC-1.0` / `LicenseRef-MITNC-1.0`) — see [LICENSE](./LICENSE). Third-party components remain under their original licenses; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
