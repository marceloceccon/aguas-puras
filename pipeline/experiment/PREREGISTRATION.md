# Forecast experiment: pre-registration

Version 1 (draft until the owner confirms it; see "Before the first counted forecast").

This file fixes, before any live forecast is scored, what the forecasting
experiment tests and what counts as passing. Its SHA-256 is written into every
audit report and scoreboard. The values that depend on the data (the strata of
each point, the alert threshold) are computed once by the pipeline and kept in
`data/<kind>/audit/experiment_frozen.json`, whose hash is recorded next to this
file's. No number taken from the agency's data appears here.

## 1. Question

Does a statistical model, using only what is known before a day begins,
identify the agency's samples that exceed the limit better than the simple
rules a person already has?

The expected result is a fail: **no, not by enough**. The result is published
either way, and the sentence for a fail is already written in section 10.

## 2. What a forecast is

One forecast per sampling point and calendar day, issued before the day begins
in local time (America/Sao_Paulo): the probability that the agency's sample at
that point on that day, if one is taken, exceeds 800 *E. coli* per 100 mL.
A second probability is recorded for 2,000 per 100 mL, the level that makes a
point unfit by itself.

A forecast predicts the result of the official weekday-morning sample. It says
nothing about weekends, about other hours or about the cause of a result.

Each nightly run issues forecasts for the seven days that follow. For a point
and day, the forecast that counts is the latest one issued before that day
began, provided the day manifest that holds it was anchored before the day
began. A forecast issued after the day began never counts.

## 3. Targets

- Primary: the sample exceeds 800 per 100 mL, read as the resolution reads it
  (above 800; a value reported as "greater than" a ceiling above 800 exceeds).
- Secondary: the sample exceeds 2,000 per 100 mL.

When a point has more than one sample on a day, the first one is the outcome.

## 4. Strata

Each point is placed once, from its rate of samples above 800 over every sample
published up to the freeze date, shrunk toward the city's rate with ten
pseudo-samples:

- **usually clean**: under 15%;
- **intermittent**: 15% up to 50%;
- **chronic**: 50% or more.

Points do not change stratum during the experiment. A point first sampled after
the freeze date is intermittent until the next version of this file.

## 5. The rules the model must beat

All named in advance. Each uses only the agency's published record.

1. **Official status**: alert when the status in force after the point's
   previous sample is unfit.
2. **Previous sample**: alert when the point's previous sample exceeded 800.
3. **Updated rate**: the point's rate over all its earlier samples, shrunk as
   above.
4. **Updated rate, short memory**: the same with exponential forgetting
   (weight 0.1 on each new sample).
5. **The agency's rain advice**: alert when the status is unfit, or when the
   sampler notes moderate or heavy rain. The note is written with the sample, so
   this rule cannot be applied in advance. It is scored for comparison and it
   raises more alerts than the others, so it is reported apart.

"The strongest named rule" is whichever of rules 1 to 4 has the highest recall
on the scored set, at the alert count of rule 1.

## 6. The model

Logistic regression with a ridge penalty of 1 (not on the intercept), refitted
at each issue on every sample published up to the issue day. Eight inputs, all
known before the day begins: the log-odds of the point's updated rate; whether
the previous sample exceeded; the log of the previous count; the share of the
last five samples that exceeded; the highest log count among them; days since
the previous sample, capped at 60; and the sine and cosine of the day of the
year. A point needs five earlier samples; with fewer, its updated rate stands in.

Coefficients and inputs are rounded to millionths before use and hashed into
each forecast, so that a forecast can be recomputed from the published model.

The alert threshold is fixed at the freeze: the value such that the share of
fitted probabilities above it equals the share of samples taken under an unfit
status. It is not tuned afterwards.

Rain from a gridded reanalysis is **not** an input in version 1. The
development data shows what it adds; it enters only through a new version of
this file, before the forecasts it affects.

## 7. Scoring

- **Scored set.** Forecasts whose point was sampled on the target day, in the
  months of weekly sampling (November to March).
- **Primary set.** The scored set without the chronic stratum. Chronic points
  are reported separately: the official status already catches nearly all their
  exceedances, and a model that spends its alerts there looks better than it is.
- **Matched alerts.** Recall is compared at the number of alerts the official
  status raised on the same forecasts. When several forecasts share the score at
  the cut, the expected value over ties is used.
- **Metrics.** Recall and precision at matched alerts; Brier score; Brier skill
  over rule 3; the observed rate in the lowest tier.
- **Uncertainty.** 95% intervals from resampling whole calendar weeks, 1,000
  resamples, fixed seed. An interval is reported only with at least eight scored
  weeks and twenty exceedances.
- **Tiers.** If probabilities are ever shown, the lowest tier is "under 5%".

## 8. Pass rule

On the primary set, over **at least one whole bathing season** of counted
forecasts (first scored week of November to last scored week of March), all of:

1. recall at matched alerts at least **5 percentage points** above the strongest
   named rule, with the lower 95% bound of that margin above zero;
2. Brier skill of at least **0.05** over the updated rate (rule 3);
3. the observed rate of samples above 800 among forecasts in the lowest tier
   **under 5%**, with at least 200 forecasts in that tier.

Fewer than eight weeks decide nothing, whatever they show: on the development
data, one simple rule beat another by five points in a sizeable share of
eight-week windows.

Forecasts count toward the rule only from the day the proof log's enumerable
anchor is switched on. A timestamp shows a forecast was not written after the
result. It does not show that only one set of forecasts was written.

## 9. What is already known, and what it does to the test

The years 2022 to 2026 were examined while this design was written. They are
development data and are labelled so wherever they appear. Nothing computed on
them counts toward the pass rule.

## 10. If it fails

The sentence for that outcome, written now:

> We tested whether a model beats a simple rule. The forecasts were sealed
> before each day and opened after the official result. The model did not beat
> the simple rule by enough.

As it will be published, in Portuguese:

> Testamos se um modelo supera uma regra simples. As previsões foram lacradas
> antes de cada dia e abertas depois do resultado oficial. O modelo não superou
> a regra simples por margem suficiente.

If it passes, the result is published with the same tables and a statement that
one season is one season.

## 11. What stays fixed, and how a change is made

Fixed: sections 2 to 8, the analysis code at the commit recorded in the day
manifest, and the frozen values file. A change is a new version of this file
with a dated note of what changed and why, made before the forecasts it affects
are issued. Forecasts scored under an earlier version stay scored under it.

## Before the first counted forecast

These are design choices made by the builder, to be confirmed by the owner and,
ideally, by the scientist who reads the audit:

- the three bounds in section 4 and the tier bound in section 7;
- leaving the chronic stratum out of the primary set;
- the seven-day horizon and the "latest before the day" rule;
- whether reanalysis rain enters the model in a version 2 before the season.
