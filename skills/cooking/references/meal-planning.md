# Meal planning (Health Partner + Culinary Craft)

> Provenance: Fused from [rainbrot/claude-cook](https://github.com/rainbrot/claude-cook) (MIT License, Copyright 2026 Ishaan Sethi) and Health Partner's deterministic batch-cook solver.

Plans people finish, not plans that rot in the fridge. Health Partner combines **culinary remixing** (sauces, textures, fresh finishing components) with **deterministic verification** (targets, whole retail packs, cold-storage windows, and sodium/micronutrient checks).

## 1. Planning modes

- **Structured Batch Plan (`health-partner cooking draft`)**: Flexible **1–7 day** (`MAX_PLAN_DAYS = 7`) dish-library plans with **1–2 batch-prep sessions** (`MAX_PREP_SESSIONS = 2`). **Twice a week (full 7-day week, 2 prep sessions) is the recommended default**, while shorter **1–3 day single-session cycles remain fully supported** whenever the user prefers them (recommend twice-a-week, never hard-force it). Includes automated gram solving, whole-pack waste prevention (`<= 20%` or `< 50g` leftover on perishable packs), USDA FoodKeeper 3-day fridge limits enforced per session window, per-session rice batching, automatic freezer routing for Session 2 raw meats, and voice-scheduled prep timelines (`cooking prep ... [--session <id>]`).
- **Component Cooking Mode (`health-partner cooking component`)**: For **成分做饭法** (4-slot ingredient plates: `protein + staple + veg + dipping sauce`) with the same flexible 1–7 day / 1–2 session model. `cooking component auto` defaults to `--days 7` (accepts `1..7`) and accepts `--sessions 1|2`, `--prep-day N`, `--prep-part morning|afternoon|evening`, `--prep-day-2 N`, and `--prep-part-2 morning|afternoon|evening`; shorter 1–3 day single-session runs stay first-class. Durable proteins, roots, and grains are cooked per session within 3-day fridge limits, while seafood/leafy greens are cooked fresh in 3–5 min at mealtime. Automatically adds healthy oil (`>= 5g`/meal + fat floor) for fat-soluble vitamin absorption and scales dipping-sauce sodium (`<= 2000mg`/day).
- **Freeform / Hybrid / Fridge Plan (`cooking usda analyze` + `references/access.md`)**: For one-off dinner cravings, guests, or clearing random fridge leftovers, verified with `cooking usda day` and `cooking usda shop`.

## 2. Architecture of a great batch-cook cycle

- **Twice a week (recommended default): 7 days, 2 prep sessions**: Split a full week into two short prep sessions (e.g. Sunday evening + Wednesday/Thursday) backed by a **single weekly grocery trip**. Session 1 covers the first half fresh from the fridge; raw meats for Session 2 are automatically flagged for the freezer and surfaced by `health-partner cooking plan tonight` the evening before Session 2 so nothing spoils. Each session cooks only the rice and batch pots for its own 3-day fridge window (`sessions: [{ id: "s1", ... }, { id: "s2", ... }]`), and remixing each meal's `way` (different starch, sauce, or crisp fresh topping) keeps later meals interesting.
- **Shorter 1–3 day single-session cycles stay first-class**: Whenever a user prefers a smaller cadence (travel, busy week, small fridge), plan 1–3 days with 1 prep session (`--days 3 --sessions 1` or a single entry in `sessions`) — no friction, identical checks.
- **Leftovers that improve**: Stews, chili, braises, pulled chicken, beans, and cooked grains belong in batch pots (3-day fridge window).
- **Leftovers that decline**: Fish, shrimp, stir-fries, dressed leafy greens, and crispy finishes are always cooked fresh in 5–15 minutes at mealtime.
- **Cross-use perishables**: Every fresh herb, spinach bag, or tofu block should be consumed across multiple meals within its opened shelf life.

## 3. Verification loop (structured)

1. Check profile & targets (`profile show`).
2. List compatible dishes with rotation badges (`cooking dishes list`).
3. Propose picks (`cooking draft propose --file -`) covering 1–7 days and `sessions: [{ id: "s1", ... }, { id: "s2", ... }]` (or just `s1` for 1–3 day single-session cycles). Let `fillDraft` solve breakfasts, staples, sides, and fruit, enforce per-session fridge windows, and batch rice per session; adjust picks only on explicit rule rejections.
4. Confirm with the user, then apply (`cooking draft apply`).
5. Read out the grouped grocery list (`cooking shopping show`), noting `freeze on arrival` items for Session 2 and deducting anything already at home (`shopping have` or `plan set-raw`).
6. Run `cooking prep show|set-steps|start|event|status|done [--session <id>]` (omitting `--session` auto-selects the next pending session; pass `--session s1` or `--session s2` to target one), and check `cooking plan tonight` for evening-before Session 2 thaw reminders.

## 4. Micronutrient & rotation hygiene

- **Macros are hard floors/targets; micronutrients are a gradient**: When analyzing freeform plans with `cooking usda day`, aim for `>= 90%` DV, treat `70–89%` as acceptable with a brief note, and fix `< 70%` gaps with food swaps (beans/lentils for fiber/folate/iron, salmon/sardines for vitamin D/omega-3/calcium, yogurt/tofu/bok choy for calcium, leafy greens for vitamin K/magnesium, peppers/citrus for vitamin C) rather than pills.
- **Avoid palate fatigue**: Always record user thumbs-up/down (`cooking dishes rate`) and avoid repeating the same protein or cuisine on consecutive cycles.
