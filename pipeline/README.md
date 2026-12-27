# pipeline

Python, standard library plus numpy. Reads the state agency's public export
and produces everything the observatory shows.

```
python3 -m aguas fetch              # download the public exports that are missing
python3 -m aguas build              # data contract -> bundle + proof records, in ../data/real
python3 -m aguas build --synthetic  # the same from the made-up fixture, in ../data/synthetic
python3 -m unittest discover -s tests
```

Run from this folder. The agency's data and everything derived from it stay in
`../data/`, which Git ignores; see `docs/observatorio/DESIGN.md` for why.
`fixtures/synthetic/` is invented data in the layout of the source, so tests
and CI need neither the network nor the real exports. `snapshots/` holds the
SHA-256 of each source file as downloaded on a given day.

## The audit, the forecasts and the scoreboard

```
python3 -m aguas weather            # daily rain per grid cell from Open-Meteo, cached in ../data/raw/weather
python3 -m aguas audit              # leads, backtest, forecasts, scoreboard, findings -> ../data/real
python3 -m aguas audit --synthetic  # the same from the fixture and its invented rain -> ../data/synthetic
```

`fetch` and `build` use the standard library only. `weather` does too. `audit`
needs **numpy** (it is imported only by that command).

| Option of `audit` | Meaning |
|---|---|
| `--raw DIR`, `--out DIR`, `--weather DIR` | Where to read the exports and the rain cache, and where to write. |
| `--issued YYYY-MM-DDTHH:MMZ` | The issue time of the forecasts, in UTC. Default: now. The same inputs and the same issue time give the same bytes in every file. |
| `--boot N` | Resamples for the intervals (default 1000). |
| `--seal` | Also keep this run's forecasts in the append-only store `sealed/forecasts/`. A sealed batch is never replaced. |
| `--refreeze` | Rewrite `experiment_frozen.json`. Only before the first sealed forecast. |
| `--previous FILE` | An earlier `records/sample.jsonl`, to report what the source changed in rows it had already published. |

`weather` asks for one daily series per grid cell and product, not per point:
the points round to a handful of cells. A range that is on disk is never asked
for again, and a later run asks only for the days after the last value. The
request carries a generic user agent and nothing that identifies the project.
Two products are kept: `era5` (0.25° cells, one method for every year, the last
few days empty) and `best` (finer cells, the source's own mix of models). The
audit uses `era5` for its headline and reports both. `fixtures/synthetic/weather/`
holds invented rain in the same layout, written by
`fixtures/make_synthetic_weather.py`.

## The public page of what has been measured

```
python3 -m aguas evals              # rewrite ../docs/evals/README.md and results.json
python3 -m aguas evals --check      # write nothing; fail when the page is behind the code
```

`evals` runs the audit on the fixture in a temporary folder, reads the
reviewer's calibration summary (`../data/calibration/calibration.json`) and
reads the run in `../data/real`. From that last folder two things are copied.
Fingerprints: SHA-256 hashes, dates, how many forecasts were sealed and
scored, and yes-or-no flags. And three results, published as preliminary: the
margin of the pre-registered model over the strongest simple rule, the two
answers of the rain experiment, and how many findings the reviewer left in
each state. No recall level, no name of the rule that does best, no count of
samples, no sentence and nothing by place: `check_real` refuses a key or a
value outside that list. A block whose source is not on the
machine is kept as it is on the page, so the command is safe to run from a
clone that has no data. The tests run the same check as `--check`, which means
a change to the audit or the models has to come with a regenerated page. After
a run on the real export, run `evals` and commit `docs/evals`.

### What `audit` writes

```
<out>/audit/report.json              the audit leads, for the site
<out>/audit/report.md                the same for a person to read
<out>/audit/scoreboard.json          the backtest (development data) and the sealed forecasts scored so far
<out>/audit/findings.json            a JSON array of findings: docs/observatorio/FINDINGS.md
<out>/audit/experiment_frozen.json   strata, alert threshold and model specification, fixed once
<out>/audit/model.json               the coefficients behind this run's forecasts
<out>/records/forecast.jsonl         this run's forecast records
<out>/sealed/forecasts/<issued>.jsonl  only with --seal
```

### Numbers

No file holds a float. Everywhere:

| Form | Meaning |
|---|---|
| `{"k": 3, "n": 10}` | A rate, always with its count. `n` may be 0. |
| `*_bp` | Basis points: a difference between two rates or an interval bound. `diff_bp`, `lo_bp`, `hi_bp` travel together; the bounds are the 2.5th and 97.5th percentiles of a bootstrap. In `development`, `diff_bp` is the mean over the resamples, each matched at its own official alert count; in `report.json` and in `sealed` it is the difference on the data itself. |
| `*_pm` | Per mille: a probability or a threshold. |
| `brier_micro` | Brier score in millionths. |
| `auc_bp` | AUC times 10,000. |
| `ge_500bp`, `le_0` | The share of resamples in which a difference was five points or more, or zero or less, as `{k, n}`. |
| `null` | The quantity could not be computed (for example an interval with too few days). |

Dates are `YYYY-MM-DD` in local time (America/Sao_Paulo). Issue times are UTC to the minute.

### `report.json`

| Key | Content |
|---|---|
| `schema`, `synthetic`, `generated_at` | Version 1; `true` for the fixture; the issue time. |
| `standing` | One sentence: these are leads computed by code, not findings. Show it with anything taken from this file. |
| `preregistration` | `{path, sha256}` of `experiment/PREREGISTRATION.md` as it was when the report was written. |
| `experiment_frozen` | `{sha256, frozen_at, data_through, threshold_pm, strata: {clean, intermittent, chronic}}` (points per stratum). |
| `weather` | `{available, products: [{product, cells, first, last}], credit}`. Show `credit` wherever rain is used. |
| `rain_experiment` | The same object as `development.rain_experiment` in the scoreboard, described below. |
| `samples`, `usable`, `points`, `first_day`, `data_through`, `sampling_days` | Size of the record. |
| `points_listed`, `points_by_location_class` | Counts of points by the agency's list (`main`, `complementar`) and by kind of place (`praia`, `foz`, `lagoa`, `estrutura`). |
| `limits` | `{sample: 800, latest: 2000}`. |
| `calendar` | `{weekday: [Mon..Sun], mon_to_wed, weekend, between_7_and_12, no_time, by_month: [Jan..Dec]}`: when the agency samples. |
| `rule` | Reproduction of the published status by the five-sample rule: `gt800` and `ge800` are the two readings of the limit (`k` statuses reproduced of `n`); `mismatch` counts the two kinds of disagreement in and out of season; `unfit_with_own_sample_within_limit` (and `..._test_years`); `span_days.{season, off_season}` = `{n, median, p90, max, over_35_days, over_90_days}`, the days covered by the five samples behind a status; `rule_pt`, `window`, `first_index`. |
| `panel` | The city on a fixed panel: `points`, `panel_rule`, `record_years`; `periods` (two entries: `{label, years, fixed, fixed_ge800, all, all_ge800, points_all}`); `diff.{fixed, fixed_ge800, all}` = `{diff_bp, lo_bp, hi_bp, days_a, days_b}`, resampling sampling days; `direction` (`up`, `down` or `flat`: flat when the interval includes zero); `era_split` (`eraN_first_half`, `eraN_second_half`, `eraN_diff`); `by_year` (`{year, all, fixed, points}`); `by_era`; `points_first_seen`. |
| `panel_points` | Ids of the panel's points. |
| `point_changes` | One entry per point with enough samples in both periods: `{point, panel, a, b, a_ge800, b_ge800, diff_bp, lo_bp, hi_bp, direction, screen}`. `screen` marks the leads. |
| `after_fit_status` | The next sample after a status of "própria": `whole_record` and `test_years.{all, clean, intermittent, chronic}`, each `{gt800, gt2000}`. |
| `status_catch` | Per stratum and for `all`: `{samples, exceedances, exceedance_rate, alerts, caught, precision}`. `caught` is the share of exceedances that fell under an unfit status. |
| `strata_rule` | `{fixed_on, clean_below_bp, chronic_from_bp}`. |
| `rain_notes` | The sampler's rain note: `whole_record` (`{note, gt800, gt2000, days}` per note) and `test_years_by_stratum.<stratum>` (`{note, gt800, days, lo_bp, hi_bp}`, bounds of the rate itself, resampling days). |
| `eras`, `method_shifts`, `censoring` | The three laboratory eras as the values show them, the twelve months before and after each dated change (each side states the days it covers, because a recent date has less than twelve months after it), and the count of censored values by kind. |
| `source_revision` | `{compared: false, why}` or `{compared: true, previous_through, current_through, previous_rows, current_rows, changed, removed, added_in_past, changed_count, changed_status, examples}`. |
| `bootstrap` | `{unit: "sampling day", resamples, seed}` for every interval in this file outside `rain_experiment`. |
| `forecasts` | `{issued, records, points, targets: [first, last], model_sha256, sealed_this_run, alerts}`. |
| `findings` | `{count, by_type, requires_human}`. |

### `scoreboard.json`

Top level: `schema`, `synthetic`, `generated_at`, `data_through`,
`preregistration_sha256`, and two sections that must never be merged on a page:
`development` and `sealed`.

**`development`** is the backtest. `sealed` is `false` and `label_pt` says so:
the test years were seen while the model was designed.

| Key | Content |
|---|---|
| `available` | `false` (with `reason`) when the record has no samples on one side of the split. Then nothing else is present. |
| `target`, `train_years`, `test_years`, `n_train`, `n_test`, `prior_rate_pm`, `rain_products` | What was fitted on what. |
| `exceedances`, `official_alerts` | Samples above 800 and samples taken under an unfit status, of the test samples. |
| `matched_at`, `ties` | Every predictor is given the official status's number of alerts; ties at the cut count as their expected share. |
| `bootstrap` | `{unit: "sampling week", resamples, seed}`. |
| `predictors` | One row each: `{id, name_pt, kind, available_in_advance, alerts, recall, precision}`, plus `brier_micro`, `auc_bp`, `within_point_auc_bp`, `within_point_auc_points` where the predictor is a probability, plus `vs` for models: the recall margin over `official_status`, `rate_frozen`, `rate_updated`, `rate_ewma` and `strongest_baseline`, each `{diff_bp, lo_bp, hi_bp, ge_500bp, le_0}`. `kind` is `rule`, `rate` or `model`. `available_in_advance: false` marks the predictors that read the sampler's same-day notes or the day's own rain: a ceiling, not something a forecast can use. |
| `strongest_baseline` | The id of the simple rule with the highest recall. |
| `strata` | `clean`, `intermittent`, `chronic`: `{n, exceedances, official_alerts, share_of_test_samples, share_of_test_exceedances, predictors, global_cut, within_point_auc_bp}`. `predictors` is matched at the stratum's own official alerts; `global_cut` shows where one city-wide cut puts its alerts. |
| `rain_advice` | The agency's advice as a rule (unfit status, or moderate or heavy rain noted): `{rule_pt, available_in_advance: false, alerts, recall, precision, at_same_alerts, clean}`. It raises more alerts than the status, so it is not in the matched table. |
| `fixed_threshold` | Thresholds fixed on the training years, applied to the test years: `{official_alert_share_train, predictors: [{id, threshold_pm, alerts, recall, precision}]}`. |
| `brier_skill` | `[{id, stratum, vs_rate_updated_bp, vs_rate_frozen_bp}]`. |
| `calibration` | `{id, bins: [{predicted_pm, observed}]}`, ten equal-count bins. |
| `seasons` | Whole bathing seasons inside the test years: `{season, n, exceedances, alerts, recall: {<id>: {k, n}}, logit_advance_margin_bp, logit_notes_margin_bp}`. |
| `eight_week_windows` | How often eight consecutive weeks alone would mislead: `{windows, min_samples, pairs: {<a - b>: {mean_bp, min_bp, max_bp, ge_500bp, le_0}}}`. |
| `target_2000` | The same comparison for samples above 2,000. |
| `rain_experiment` | `{primary_product, matched_alerts, answer, answer_sameday, answer_advance, text_pt, products}`. `answer` is `yes`, `no`, `partly` or `not_run`: does reanalysis rain recover what the sampler's note adds? `products.<name>` holds `recall` for the four models compared and the differences `note_gain`, `reanalysis_sameday_gain`, `reanalysis_advance_gain`, `note_minus_reanalysis_sameday`, `note_minus_reanalysis_advance`, `reanalysis_on_top_of_notes`. `text_pt` is the answer as a sentence with its intervals. |
| `pairs` | Every bootstrapped difference, by stratum (`all`, `clean`, `intermittent`), keyed `"<a> - <b>"`. |

**`sealed`** scores forecasts kept with `--seal` whose official result has been
published since. `sealed` is `true`. Nothing is ever scored here unless the
nightly run passes `--seal`. The command has no switch for the anchor yet: the
scoring function takes `anchored`, and the caller that knows the proof log's
state must pass it.

The backtest is not handed to the reviewer as a finding: `forecast_scored` is
written only for a sealed set that has been scored.

| Key | Content |
|---|---|
| `label_pt` | The sentence to show with this section. |
| `forecasts`, `batches`, `issued` | Records in the store, issue times in it, and the latest five. |
| `point_days`, `scored` | Point-days with a forecast that counts, and those whose result is published. The forecast that counts is the latest one issued before the day began in local time. |
| `frozen_sha256` | The frozen values the forecasts were made under. |
| `gate` | `{counts, why}`. `counts` stays `false` until the proof log's enumerable anchor is on; forecasts before that are shown and do not count. |
| `all`, `season`, `primary`, `strata` | Blocks over every scored forecast, those from November to March, the primary set, and each stratum. A block is `{scored: 0}` or `{scored, exceedances, official_alerts, first_target, last_target, predictors, model_own_threshold, rain_advice, brier_skill_vs_rate_updated_bp, low_tier, target_2000, strongest_baseline, margin_over_strongest_baseline}`. `predictors` has `official_status`, `previous_sample`, `rate_updated`, `rate_ewma` and `model`. The margin is `null` until there are eight scored weeks and twenty exceedances. |
| `primary_set` | What the primary set is, in words. |
| `pass_rule` | `{criteria: {recall_margin, brier_skill, low_tier}, whole_season, anchored, passed, why_not_decided}`. `passed` is `null` until a whole anchored season has been scored. Never show a pass or a fail while it is `null`. |
| `scored_by_horizon` | Scored forecasts by days of lead. |

### Forecast records

One JSON object per line, integers, strings, booleans and `null` only, keys sorted:

```json
{"alert800":false,"b_ewma_pm":48,"b_prev":false,"b_rate_pm":58,"b_status":false,"fallback":false,"horizon":1,
 "inputs":"sha256:…","issued":"2026-12-26T03:00Z","model":"sha256:…","p2000_pm":35,"p800_pm":41,
 "point":"01-praia-ficticia-do-norte","stratum":"clean","target":"2026-12-27","through":"2026-12-23","type":"forecast"}
```

`p800_pm` and `p2000_pm` are the model's probabilities that the agency's sample
at `point` on `target` exceeds 800 and 2,000. `b_status`, `b_prev`, `b_rate_pm`
and `b_ewma_pm` are the calls of the simple rules, written at the same moment so
that they are sealed with the forecast. `through` is the last sampling day the
run knew. `model` is the SHA-256 of `model.json` without its own hash; `inputs`
is the SHA-256 of the canonical JSON of `{point, target, through, x_micro}`.
`fallback` is `true` when a point has fewer than five samples and its rate
stands in for the model. `alert800` applies the frozen threshold.

Canonical JSON, here and for finding ids: keys sorted, separators `,` and `:`
with no spaces, UTF-8 without escaping non-ASCII characters.

### Tests

```
python3 -W error -m unittest discover -s tests
```

`test_contract.py` and `test_weather.py` run on the standard library. The other
modules import numpy. `test_real_snapshot.py` checks the real exports against
values kept in `../data/expected/real-2026-12-26.json`, outside Git, and is
skipped with a message when that file or the snapshot is not on disk.
