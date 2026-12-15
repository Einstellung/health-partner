# Meal planning (Health Partner + Culinary Craft)

> Provenance: Fused from [rainbrot/claude-cook](https://github.com/rainbrot/claude-cook) (MIT License, Copyright 2026 Ishaan Sethi) and Health Partner's deterministic batch-cook solver.

Plans people finish, not plans that rot in the fridge. Health Partner combines **culinary remixing** (sauces, textures, fresh finishing components) with **deterministic verification** (targets, whole retail packs, cold-storage windows, and sodium/micronutrient checks).

## 1. Planning modes

- **Structured Batch Plan (`health-partner cooking draft`)**: Default for 1–3 day dish-library plans with automated gram solving, whole-pack waste prevention (`<= 20%` or `< 50g` leftover on perishable packs), USDA FoodKeeper 3-day fridge limits for cooked batches, and voice-scheduled prep timelines.
- **Component Cooking Mode (`health-partner cooking component`)**: For **成分做饭法** (4-slot ingredient plates: `protein + staple + veg + dipping sauce`) with semi-batch prep (cook durable proteins, roots, and grains once for 1–3 days in fridge containers; cook seafood/leafy greens fresh in 3–5 min at mealtime). Automatically adds healthy oil (`>= 5g`/meal + fat floor) for fat-soluble vitamin absorption and scales dipping-sauce sodium (`<= 2000mg`/day).
- **Freeform / Hybrid / Fridge Plan (`cooking usda analyze` + `references/access.md`)**: For one-off dinner cravings, guests, or clearing random fridge leftovers, verified with `cooking usda day` and `cooking usda shop`.

## 2. Architecture of a great batch-cook cycle

- **One prep session, 1–3 days**: Cook 1–2 versatile batch proteins (`batches`) + optional pot of rice/grains, then remix each meal's `way` (different starch, sauce, or crisp fresh topping) so Day 3 dinner does not feel like Day 1 leftovers.
- **Leftovers that improve**: Stews, chili, braises, pulled chicken, beans, and cooked grains belong in batch pots (3-day fridge window).
- **Leftovers that decline**: Fish, shrimp, stir-fries, dressed leafy greens, and crispy finishes are always cooked fresh in 5–15 minutes at mealtime.
- **Cross-use perishables**: Every fresh herb, spinach bag, or tofu block should be consumed across multiple meals within its opened shelf life.

## 3. Verification loop (structured)

1. Check profile & targets (`profile show`).
2. List compatible dishes with rotation badges (`cooking dishes list`).
3. Propose picks (`cooking draft propose --file -`). Let `fillDraft` solve breakfasts, staples, sides, and fruit; adjust picks only on explicit rule rejections.
4. Confirm with the user, then apply (`cooking draft apply`).
5. Read out the grouped grocery list (`cooking shopping show`), deducting anything already at home (`shopping have` or `plan set-raw`).

## 4. Micronutrient & rotation hygiene

- **Macros are hard floors/targets; micronutrients are a gradient**: When analyzing freeform plans with `cooking usda day`, aim for `>= 90%` DV, treat `70–89%` as acceptable with a brief note, and fix `< 70%` gaps with food swaps (beans/lentils for fiber/folate/iron, salmon/sardines for vitamin D/omega-3/calcium, yogurt/tofu/bok choy for calcium, leafy greens for vitamin K/magnesium, peppers/citrus for vitamin C) rather than pills.
- **Avoid palate fatigue**: Always record user thumbs-up/down (`cooking dishes rate`) and avoid repeating the same protein or cuisine on consecutive cycles.
