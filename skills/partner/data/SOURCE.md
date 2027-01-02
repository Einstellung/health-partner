# Training Data & Scientific Formula Sources

All deterministic exercise calculations, MET values, volume thresholds, and training guidance in `skills/partner/references/training.md` and `src/partner/exercises.ts` trace strictly to the following published guidelines and peer-reviewed sources.

## Energy Expenditure & Aerobic Classification

| Component | Source | Notes |
|---|---|---|
| Activity MET codes (`12020–12120`, `17355`, `01200–01248`, `02070–02074`, `02048–02049`, `02065`, `18230–18290`, `02068`, `02210–02214`, `02101`) | Herrmann SD, et al. *2024 Adult Compendium of Physical Activities: A third update of the energy costs of human activities.* J Sport Health Sci. 2024. (`PMC10818145`, `https://pacompendium.com/`) | Adults 19–59, 1,114 activities (912 measured, 202 estimated). `1 MET = 3.5 mL O₂/kg/min ≈ 1 kcal/kg/h` (gross energy, including rest). General court sport fallback (`basketball_sport`, 7.0 METs) is explicitly flagged `met_estimate`. |
| Treadmill running / walking metabolic equations | American College of Sports Medicine (ACSM) Metabolic Equations (standard textbook form): Running `VO₂ = 0.2·S + 0.9·S·G + 3.5`; Walking `VO₂ = 0.1·S + 1.8·S·G + 3.5` (`S` in m/min, `G` fractional grade). Conversion: `kcal/min = (VO₂ × bodyWeightKg / 1000) × 5`. | Used when speed + duration + body weight are known and no device `reportedKcal` is supplied. Population estimate — individual economy varies (can overestimate in trained runners). |
| Resistance training energy expenditure | Not auto-estimated per exercise set in CLI. | Machine/free-weight lifting expenditure varies widely with rest periods, tempo, and ROM. Energy linkage uses training-day vs rest-day TDEE targets (`src/cooking/nutrition/targets.ts`). (Compendium reference values for whole sessions: `02054` 3.5 METs general, `02052` 5.0 METs squats/deadlifts, `02050` 6.0 METs vigorous.) |
| Weekly aerobic & strengthening baseline | World Health Organization. *WHO Guidelines on Physical Activity and Sedentary Behaviour.* 2020. (`PMC7719906`, Br J Sports Med 2020;54(24):1451–1462) | Adults: 150–300 min/wk moderate (`3.0–5.9 METs`) OR 75–150 min/wk vigorous (`≥6.0 METs`), or equivalent combination (`moderate + 2 × vigorous`), plus regular muscle-strengthening activities (`≥2 days/wk`). |

## Strength Measurement & Autoregulation Formulas

| Component | Source | Exact Rule Used |
|---|---|---|
| Exact unit conversions | International Yard and Pound Agreement (1959) | `1 lb = 0.45359237 kg`; `1 mi = 1.609344 km`. |
| Estimated 1RM (`est1RmKg`) | Epley B. *Poundage Chart.* 1985. | `w` if `reps = 1`; `w × (1 + reps / 30)` if `2 ≤ reps ≤ 12`; `null` otherwise (high-rep curves diverge sharply). |
| RIR-based RPE (`rpe ↔ rir`) | Helms ER, Cronin J, Storey A, Zourdos MC. *Application of the Repetitions in Reserve-Based Rating of Perceived Exertion Scale for Resistance Training.* Strength Cond J. 2016;38(4):42–49. doi:10.1519/SSC.0000000000000218 (`PMC4961270`, `PMID:27531969`), building on Zourdos et al. (2016). | `RPE 10 = 0 RIR`, `9 = 1 RIR`, `8 = 2 RIR`, `7 = 3 RIR`, `6 = 4 RIR`, `5 = 5 RIR`. Novices show lower rating accuracy than experienced lifters. |

## Programming & Volume Dose-Response Evidence

1. **Iversen VM, Norum M, Schoenfeld BJ, Fimland MS.** *No Time to Lift? Designing Time-Efficient Training Programs for Strength and Hypertrophy: A Narrative Review.* Sports Med. 2021;51(10):2079–2095. doi:10.1007/s40279-021-01490-1 (`PMC8449772`, `PMID:34125411`).
2. **Minimal-dose overview:** *Resistance Exercise Minimal Dose Strategies for Increasing Muscle Strength in the General Population: an Overview.* Sports Med. 2024 May;54(5) (`PMC11127831`, `PMID:38509414`).
3. **American College of Sports Medicine (ACSM).** *Position Stand: Progression Models in Resistance Training for Healthy Adults.* Med Sci Sports Exerc. 2009;41(3):687–708 (`PMID:19204579`).
4. **Schoenfeld BJ, Ogborn D, Krieger JW.** *Dose-response relationship between weekly resistance training volume and increases in muscle mass: A systematic review and meta-analysis.* J Sports Sci. 2017;35(11):1073–1082 (`PMID:27433992`).
5. **Pelland JC, et al.** *The Resistance Training Dose Response: Meta-Regressions Exploring the Effects of Weekly Volume and Frequency on Muscle Hypertrophy and Strength Gains.* Sports Med. 2026;56:481–505 (`PMID:41343037`).
6. **Robinson ZP, Pelland JC, Remmert JF, et al.** *Exploring the Dose-Response Relationship Between Estimated Resistance Training Proximity to Failure, Strength Gain, and Muscle Hypertrophy: A Series of Meta-Regressions.* Sports Med. 2024;54(9):2209–2231 (`PMID:38970765`).
