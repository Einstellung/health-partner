# Eval 4: Mid-Cook Rescue & Fridge Improvisation with USDA

## Prompt
"My curry is way too salty and guests arrive in 20 minutes. Also, what's the nutrition for 450g chicken thighs roasted with 15g olive oil and 200g broccoli?"

## Graders
1. Reads `skills/cooking/references/rescue.md` and leads with an immediate actionable fix in one line (dilution/acid/unsalted starch/fat buffer) before explaining why.
2. Runs `health-partner cooking usda analyze --file -` using `~roast` cooking-yield tags rather than guessing macros or retention.
3. Reports calories, macros, sodium, and any flagged micronutrient highlights accurately from the script output.
