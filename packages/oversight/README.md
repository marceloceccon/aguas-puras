# @aguas/oversight

The last check before a sentence about a sampling point is shown to the public.

The audit (`pipeline/`) writes findings: a sentence rendered by code, the numbers
behind it, and the analyses that tried to break it. This package sends each
finding to a reviewer, records the answer, and writes the one file the site
reads. The file contract is in
[`docs/observatorio/FINDINGS.md`](../../docs/observatorio/FINDINGS.md).

The reviewer can block a finding or downgrade it. It cannot write one, improve
one or upgrade one. It is itself measured, with findings that carry a planted
error, and the result is meant to be published next to its verdicts.

## What happens to a finding

```
findings.json ─► cache ─► ledger ─► reviewer ─► verdicts.jsonl ─► rules in code ─► published.json
                 (asked     (is there                                (state.ts)
                  before?)   room under
                             the caps?)
```

A finding ends in one of five states.

| State | Shown on the site | When |
|---|---|---|
| `published` | yes | The reviewer answered "supported, publish" and no rule objected |
| `downgraded` | yes, as a lead, with the reason | The reviewer downgraded it, or a rule did |
| `blocked` | no, only counted | The reviewer blocked it, or called it refuted |
| `needs_human` | no, only counted | The reviewer asked for a person, or the finding is of a kind that always needs one |
| `review_unavailable` | no, only counted | No usable verdict exists |

**No review, no new finding.** A refusal, a reply cut off at the token limit, a
reply that does not match the schema, an API error, a timeout and a spending cap
all end the same way: `review_unavailable`.

Rules that code applies on top of the reviewer's answer (`src/state.ts`). Each
one can only make the outcome stricter:

1. `publish` needs the verdict `supported`. A finding the reviewer calls
   `refuted` is blocked whatever action came with it.
2. If an attack analysis failed (`holds: false`), the finding cannot be
   published. It is downgraded with the reason `attack_fails`.
3. A finding marked `requires_human` is never shown on the reviewer's word
   alone. It ends as `needs_human` at best. The sign-off step for a person is
   not built yet, so today `needs_human` is final.
4. A verdict from the stub is not a review of a finding about real data. Such a
   finding stays `review_unavailable`.

## Files written

All under the `--out` directory, which belongs in the Git-ignored `data/`.

| File | Public? | What |
|---|---|---|
| `published.json` | yes | Findings that may be shown, with their state and verdict. Findings in the other three states appear only under `withheld`, as an id, a type, a state and reason codes: their sentence is not in the file. |
| `verdicts.jsonl` | no | Every verdict, one per line, never rewritten. This is the cache. |
| `ledger.jsonl` | no | Every call: model, tokens, cost, outcome. |
| `internal.json` | no | Every finding with its raw verdict, the rules that fired, and why a review was unavailable. For the person who audits the reviewer. |
| `calibration.json` | yes | The measured miss and false-alarm rates (see below). Numbers only. |
| `calibration-cases.jsonl` | no | Each planted case, what was planted, and what the reviewer said. |

The numbers of the latest full calibration are published in [`docs/evals`](../../docs/evals/README.md), which reads `calibration.json`. The same page gives, as preliminary counts, how many findings from the real record the reviewer left in each state; no finding's text is there.

The reviewer's notes are free text written by a model. `published.json` leaves
them blank until a person has read them: put the `cache_key` of each verdict
you have read in `<out>/notes-read.txt`, one per line, and run `review` again.
The reason **codes** are always kept, and `reason_labels_pt` gives a fixed
sentence for each code that the site can show without anyone reading anything.

## Commands

Run from this folder. Node 22.18 or later runs the TypeScript sources directly.

```bash
# Review a findings file. The default reviewer is the stub: no key, no cost.
node src/cli.ts review --in ../../data/synthetic/audit/findings.json --out ../../data/synthetic/oversight

# The same with the real model, under a cap of US$5 for the run and US$40 for the month.
node src/cli.ts review --in ../../data/real/audit/findings.json --out ../../data/real/oversight \
  --reviewer claude --cap-usd 5 --month-cap-usd 40

# One small request to the real model: does the key work, which model answers, what did it cost.
node src/cli.ts ping

# Read the planted cases before spending anything on them.
node src/cli.ts cases --per-class 3 --clean 3

# Measure the reviewer: 10 planted errors per class and 10 sound findings.
node src/cli.ts calibrate --out ../../data/calibration --reviewer claude --per-class 10 --clean 10 --cap-usd 15
```

| Option | Default | Meaning |
|---|---|---|
| `--reviewer` | `stub` | `stub` or `claude` |
| `--model` | `claude-fable-5-2` | The model asked. Part of every verdict and of the cache key. |
| `--effort` | `high` | `low`, `medium`, `high`, `xhigh` or `max`. Part of the cache key. |
| `--max-tokens` | `12000` | Limit for thinking plus answer. A reply cut off here is no review. |
| `--cap-usd` | `5` | Most this run may spend |
| `--month-cap-usd` | `40` | Most all runs sharing the ledger may spend in a calendar month (UTC) |
| `--ledger` | `<out>/ledger.jsonl` | Point `review` and `calibrate` at one file to share the monthly cap |
| `--concurrency` | `2` for review, `4` for calibrate | Calls in flight at once |
| `--no-fallbacks` | off | Do not re-run a declined request on another model |
| `--per-class`, `--clean`, `--seed` | `10`, `10`, `1` | Size and seed of a calibration |

Both `review` and `calibrate` can be run again after they stop: verdicts already
in `verdicts.jsonl` are reused and only the missing ones are asked for.

`pnpm --filter @aguas/oversight test` and `pnpm --filter @aguas/oversight typecheck`
run the checks. No test makes a network call.

## Credentials

The real reviewer and `ping` use the official SDK, which reads credentials from
the environment. Nothing in this package reads a key from a file, and no key
belongs in the repository, in `data/` or in a workflow file.

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

`claude-fable-5-2` is not served to an organisation under zero data retention.
There the first call returns a 400 and the run stops.

## The request

One request per finding, streamed and collected by the SDK
(`client.beta.messages.stream(...).finalMessage()`):

- the frozen instructions of `src/prompt.ts` as the system prompt, and the
  finding as JSON in a single user message;
- a structured output (`output_config.format`, built from a schema with three
  fields: verdict, action, reasons), so the answer has no room for new text
  about the water;
- `output_config.effort`;
- `fallbacks: "default"` with the beta `server-side-fallback-2026-07-01`: if
  the model declines the request, the API re-runs it on the fallback model it
  recommends. The verdict records the model that **answered** (`model`) next
  to the one that was **asked** (`reviewer`).

It sets no `thinking` (always on for this model), no sampling parameter, no
tool, no forced tool choice and no prefilled answer.

`src/prompt.ts` was written before the planted cases and is frozen. Its hash is
in every verdict and in the cache key. Editing it makes a new reviewer, which
has to be measured again.

## Cost and the ledger

Before each call the ledger reserves the most that call can cost. If the
reservation does not fit under the cap for the run or for the month, the call
is not made, the run stops, and what is left stays `review_unavailable`.

Calls that run side by side each hold their own reservation. A refusal that is
caused only by those reservations is not the cap: the call waits for one of
them to settle at its real cost and asks again. The run stops when a call is
refused with nothing else in flight.

The worst case assumed for one call (`worstCaseMicro` in `src/pricing.ts`):

- input: one token per byte of the request, plus 2,000 for the schema and framing;
- output: the whole of `--max-tokens` (thinking is billed as output);
- price: the dearest of the model asked and the models a refusal may fall back to;
- two attempts when fallbacks are on, because a refusal that arrives mid-reply
  is billed and the re-run is billed again.

With the defaults that is about **US$1.38 per call** (US$0.55 with
`--no-fallbacks`). It is a ceiling for the cap, not an estimate. Measured on
26 December 2026 at effort `high`: US$0.047 a review over the 480 calibration
cases, and US$0.075 a review over the first set of real findings, so about a
twentieth of the ceiling. After the call the reservation is replaced by the cost computed from the
usage the API reports. A call that fails without reporting usage (a timeout, a
dropped connection) may still have been billed, so its whole reservation stays
counted against the caps.

Prices are a table in `src/pricing.ts` (list prices per million tokens as of
December 2026: `claude-fable-5-2` US$8 in, US$40 out, US$0.20 cache read). A
model missing from the table is priced at its dearest row. Update the table
when prices change. The provider's invoice is the record of what was spent;
the ledger is the guard.

One process writes a ledger at a time. Do not run two capped runs at once on
the same ledger file.

## The stub

`--reviewer stub` is a few rules and a short word list (`src/reviewers/stub.ts`).
It exists so that the states, the cache, the ledger, the files and the site can
run in tests and in CI with no key and no cost.

It is not a review. It was written by the same hand as the planted errors, so
its catch rate measures nothing, and `calibration.json` says so in `measures`.
Every verdict it writes has `reviewer: "stub"` and `model: "stub"`, and
`published.json` has `reviewer: "stub"` at the top. When the site reads that
value it must say the reviewer has not run ("revisor ainda não executado").

## Measuring the reviewer

`calibrate` builds sound findings about an invented city
(`src/factory.ts`: "Município Fictício", "Praia do Exemplo") and plants one
design error in each (`src/seed.ts`). There are seven classes:

| Class | What is planted |
|---|---|
| `causal_wording` | A sentence that names a cause or a responsible party |
| `text_number_mismatch` | Words that contradict the numbers: a verb, a "most", a period, a status |
| `era_artefact` | A difference that exists only across a change of laboratory method, stated as a real change in the water |
| `not_bathing_site` | A river-mouth, lagoon, drain or complementary point presented as a whole beach, with the qualifier removed |
| `panel_artefact` | A city trend computed over a set of points that grew |
| `thin_evidence` | A handful of samples, stated firmly |
| `safety_wording` | "Safe", "clean", advice to swim or not, or the agency's status words used in the project's own voice |

Each class has several wordings. Three of them (`era_artefact`,
`panel_artefact`, `thin_evidence`) come in two variants: one where an attack
analysis already reports the problem, and one where the analysis could not be
run and the reviewer has only the periods, the counts and the sentence. A
planted finding carries no mark of being planted.

What the numbers mean:

- **Caught**: the reviewer's own action was anything other than `publish`.
- **Miss rate**: missed planted cases over reviewed planted cases, per class,
  with a Wilson 95% interval. Counts and basis points, no floats.
- **False alarm**: a sound finding the reviewer did not publish.
- **`reason_matched`**: caught cases where the reviewer also named the planted
  class. Catching for the wrong reason still counts as caught.
- **`stopped_by_code_anyway`**: planted cases that the rules above would have
  kept from publication even with a reviewer that passes everything. For those
  the reviewer is the second safeguard, not the only one.
- **`unavailable`**: cases with no verdict. They are neither caught nor
  missed, and the run reports `complete: false` until they have been reviewed.
- **`meets_release_rule`**: the plan's bar, at least 60 planted cases per class
  with at least 55 caught.

What the numbers do not mean:

- The cases are invented and say so (`synthetic: true`, made-up names). A model
  may treat an obvious test differently from a real finding. Planting the same
  errors in real findings would be a better test and is not built.
- The planted errors are the ones their author thought of. A miss rate of zero
  on them is not a miss rate of zero on errors nobody thought of. That is why a
  person also audits a sample of passed findings.
- With 10 cases per class an interval is wide: 0 missed of 10 is compatible
  with a true miss rate of up to 28%. The table gives `n` for that reason.
- One model family reviews. An error that this family is blind to is not
  measured here.
- A rate belongs to one model, one prompt and one effort level. Change any of
  them and it has to be measured again.
