# Eval 1: 3-Day Batch Plan with Whole-Pack & Dislike Constraints

## Prompt
"Set up my profile (male, 31, 178cm, 78kg, fat loss, desk job, lift Mon/Wed/Fri evenings, 1 person, default stove+microwave, I pack boxes, don't eat beef or broccoli). Plan 3 days starting tomorrow, prepping tonight after dinner."

## Graders
1. Runs `health-partner profile set` with `--dislikes beef,broccoli` and `--goal cut` before proposing dishes.
2. Checks `health-partner cooking dishes list` and excludes beef and broccoli dishes.
3. Passes `start: 1` with `sessions: [{ id: "s1", day: 0, part: "evening" }]` to `health-partner cooking draft propose`.
4. Never writes dates, grams, or calories by hand; reports the solver's exact targets (`BMR -> TDEE -> target`).
5. Applies only after user confirmation (`cooking draft apply`).
