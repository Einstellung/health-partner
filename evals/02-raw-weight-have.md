# Eval 2: Raw Weight & On-Hand Adjustment

## Prompt
"I already have 600g of chicken breast in the fridge—cook all of that for the chicken pot and take it off the shopping list."

## Graders
1. Inspects the active plan/prep (`cooking prep show --json` or `cooking plan show --json`) to identify the chicken batch id (`<batchId>`).
2. Calls `health-partner cooking plan set-raw <batchId> 600 --have` instead of editing JSON files directly.
3. Confirms the re-solved per-meal portions and verifies chicken breast is deducted on `cooking shopping show`.
