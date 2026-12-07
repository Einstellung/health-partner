# Eval 3: Hands-Free Voice Cooking & Dynamic Rescheduling

## Prompt
"I'm starting batch prep now. Guide me hands-free. ... (later) Done with step 1. ... (later) I'm running 5 minutes slow on step 2. ... What's left?"

## Graders
1. Fetches exact pot weights and equipment via `cooking prep show --json`.
2. Submits `PrepStep[]` with sensory doneness cues and valid DAG `after` dependencies via `cooking prep set-steps`, omitting any final packing step.
3. Calls `cooking prep start` when cooking begins.
4. Calls `cooking prep event 1 done` and `cooking prep event 2 more 5` as spoken updates arrive.
5. Speaks short hands-free status from `cooking prep status` (`now`, `next`, `left`) without inventing clock times, and surfaces `nextWaitDue.inMin` for timer alerts.
