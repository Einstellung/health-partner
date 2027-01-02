# Evidence-Based Training Guidance Reference

> Provenance: Every threshold, loading range, and progression rule below comes strictly from peer-reviewed guidelines cited in [`../data/SOURCE.md`](../data/SOURCE.md). Use this reference alongside live facts from `health-partner status --json` (`body.planningSignals`, `sleep.deltas`, `intake.remaining`). Never invent physiological rules outside this contract.

## 1. Time-Efficient Minimum Effective Dose (MED) Principles

Most people lack time or don't know what to prioritize in a gym. Optimize for **maximum return per minute and recovery cost**:

1. **Prioritize bilateral, multi-joint compound movements through a full range of motion** (Iversen et al., 2021, `PMC8449772`):
   - Minimum full-body spine: **1 leg press/squat pattern** (e.g., squat, leg press, goblet squat), **1 upper-body push** (e.g., bench press, overhead press, machine chest press), **1 upper-body pull** (e.g., pull-up, lat pulldown, row).
   - Add **1 hip hinge** (e.g., Romanian deadlift, deadlift, hip thrust) to balance posterior chain coverage.
   - Single-joint isolation work adds little additional short- or long-term strength/size benefit for general trainees over compounds alone (Iversen et al., 2021) — add isolations only when time budget permits or to address a lagging muscle.
2. **Choose equipment by goal, availability & confidence** (Iversen et al., 2021):
   - Free weights (barbells) allow the heaviest bilateral loads and time efficiency; machines are equally effective for strength/hypertrophy and allow safer failure/heavy work without a spotter (ideal for novices).
3. **Weekly volume drives adaptation more than split frequency** (Iversen et al., 2021; Pelland et al., 2026, `PMID:41343037`):
   - **Floor (minimum effective dose)**: **≥ 4 working sets per muscle group per week** (Iversen et al., 2021).
   - **Graded dose-response with diminishing returns** (Schoenfeld et al., 2017, `PMID:27433992`; Pelland et al., 2026):
     - `< 5 sets/wk`: ~5% hypertrophy baseline gain
     - `5–9 sets/wk`: ~7%
     - `10+ sets/wk`: ~10% (further sets yield smaller marginal returns and higher fatigue; strength plateaus earlier than hypertrophy).
   - **Time-pressed / maintenance**: Even 1–2 short sessions per week or single-set resistance sessions (`1 set × 6–12 reps @ 70–85% 1RM`, 2–3×/wk) meaningfully build or maintain strength compared with doing nothing (Iversen et al., 2021; `PMC11127831`).
4. **Core movement patterns tracked in `body.planningSignals.weeklyPatternCoverage`**:
   - `squat` · `hinge` · `horizontal_push` · `vertical_push` · `horizontal_pull` · `vertical_pull` · `cardio`
   - When the user asks *"what should I train today?"*, pick the patterns with the lowest `sets7d` and longest `daysSinceLastHit` that fit their `trainingProfile.equipment`, `sessionMinutes`, and `constraints`.

## 2. Loading, Rep Ranges, Proximity to Failure (RIR/RPE) & Rest

| Goal | Rep Range / Load | Proximity to Failure (Helms et al., 2016; Robinson et al., 2024) | Inter-set Rest (Iversen et al., 2021; ACSM 2009) |
|---|---|---|---|
| **General / Time-Efficient (Default)** | **6–12 RM** (or **6–15 RM**; `15–40` reps only if pushed near failure) | Main compounds: **RPE 6–8 (2–4 RIR)** to preserve quality and recovery; accessories: **RPE 8–9 (1–2 RIR)**. | Untrained: **1–2 min** · Trained: **≥ 2 min** |
| **Hypertrophy Emphasis** | Primarily **6–12 RM** (time-efficient vs 3RM; similar growth across <20 RM when volume matched) | **RPE 8–9 (1–2 RIR)**; Robinson et al. (2024) found hypertrophy increases closer to failure. Reserve RPE 10 (0 RIR) for final set of low-risk/isolation moves only. | **≥ 2 min** on compounds (avoid cutting rest so short that volume collapses) |
| **Maximal Strength Emphasis** | **1–6 RM (80–100% 1RM)** | Submaximal **1–2 RIR** avoids overreaching; strength gains are similar across a wider RIR range than hypertrophy (Robinson et al., 2024). | **3–5 min** |
| **Muscular Endurance** | **12–25+ RM** | **RPE 9–10 (0–1 RIR)** | **< 2 min** (30–60 s typical) |

- **Novice RIR note** (Helms et al., 2016, `PMC4961270`): Novices underestimate effort at near-max loads compared with experienced lifters. Track RIR alongside objective load/reps to build awareness rather than autoregulating solely off novice RPE.
- **Time-saving techniques** (Iversen et al., 2021): Agonist/antagonist **supersets** (e.g., bench press paired with row, lat pulldown paired with shoulder press) roughly halve session duration while preserving volume and strength. Drop sets / rest-pause save time primarily for single-joint/machine hypertrophy; avoid drop sets on heavy free-weight squats/deadlifts for safety.
- **Warm-up & stretching** (Iversen et al., 2021): Restrict warm-ups to **exercise-specific ramp-up sets** (e.g., 1–2 lighter sets of the first movement). Do not mandate long static stretching unless flexibility itself is a goal.

## 3. Day-0 Cold-Start Calibration (Zero Prior Data)

When `body.planningSignals.recentExercises` has no history for a lift, **never guess an arbitrary heavy working weight**:
1. Check `body.trainingProfile` (ask once for equipment, typical `sessionMinutes`, experience level, and joint/injury constraints if empty).
2. Instruct the user to ramp up with 2–3 light-to-moderate warm-up sets until finding a weight they can lift for **8–12 clean, controlled repetitions with ~2–3 reps left in reserve (RPE 7–8)**.
3. Perform **2–3 working sets** per selected compound (`3–4` exercises total fits comfortably inside 30–45 min).
4. Record the raw weights/reps/RPE once after the session with `health-partner body workout --file -`. From session 2 onward, anchor every prescription to actual logged data.

## 4. Progressive Overload (ACSM 2009 Position Stand)

- **Double progression / 2–10% rule** (ACSM 2009, `PMID:19204579`): When the user completes all prescribed sets at the top of the rep range (or **1–2 reps above target**) with controlled form and target RIR, increase load by **2–10%** next session (e.g., smaller jumps for upper-body/isolation, larger jumps for lower-body compounds).
- If the gym's next dumbbell jump exceeds ~10%, stay at the current weight and add 1–2 reps per set or 1 extra set before jumping.
- Use `body.planningSignals.recentExercises[].trend` (`progressing` / `flat` / `declining`) and `body trends --exercise <name>` to verify progression objectively instead of guessing.

## 5. Aerobic Baseline (WHO 2020)

- Target **150–300 min/week moderate-intensity** aerobic activity (`3.0–5.9 METs`) OR **75–150 min/week vigorous-intensity** (`≥6.0 METs`), or an equivalent combination (`moderate + 2 × vigorous`), plus **≥ 2 days/week** of muscle-strengthening activity (`WHO 2020`, `PMC7719906`).
- Check `body.rolling7d.whoAerobic7d` (`moderateMin`, `vigorousMin`, `equivalentModerateMin`, `strengthDays`).
- Reduce prolonged sedentary time across the day; short vigorous bouts or brisk walking still count.

## 6. Sleep, Soreness & Energy Linkage (Auto-Regulation)

Read `sleep.deltas` (vs 28-day robust baseline), `body.latestCheckin` (`energy`, `soreness`), and `intake.remaining` together:
- **Good recovery** (normal/high HRV, low sleep debt, low soreness): normal progression or full planned volume.
- **Impaired recovery** (meaningful sleep debt, depressed HRV / elevated HR vs baseline, high soreness ≥ 4/5): **protect intensity (load on the bar), trim set volume (e.g., 1–2 sets instead of 3–4) or swap to a simpler/machine variant**, and keep protein on target rather than skipping all movement or forcing failure.
- Check `review`'s `sleepRecoveryAlignment` (`afterTrainingDay` vs `afterRestDay`) to explain HRV shifts with real facts rather than guessing.

## 7. Safety Boundaries

- **Sharp or joint pain ≠ normal muscle effort**: advise stopping the aggravating movement immediately, swapping to a pain-free variation/range, and consulting a physical therapist or physician if persistent.
- **Dizziness, chest pain, unusual shortness of breath, or persistent resting HR / respiratory-rate anomalies**: stop exercising and recommend medical evaluation.
- Never diagnose injuries or prescribe rehabilitation protocols.
- For **under-18 users**, refer to qualified coaches/clinicians rather than automated hypertrophy/calorie targets.
