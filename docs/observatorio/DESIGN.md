# Observatório AguasPuras: design note

Status: in construction. Nothing is deployed.

## The idea in one paragraph

The state environment agency (IMA-SC) publishes every bathing-water sample it has taken in Florianópolis since 2003, with the laboratory count. The observatory makes that public record legible: a 3D scene and a plain 2D view in which every mark is a published sample, traceable to the row it came from. It adds three things on top, each built so that it can be checked: an audit of what the record shows, a forecasting experiment that is scored in public, and a model reviewer whose own error rate is measured.

## Rules the build follows

1. **The official status comes first.** It is on screen wherever a point is, and it decides the colour of a point's marker. The project never calls water safe, and never uses the agency's words for its own estimates.
2. **Points, not beaches.** A sample describes the place where the bottle was filled. Some points sit at a river mouth or inside a lagoon under a well-known beach name, and the agency's own location text says so. That text is shown as the agency wrote it.
3. **Data elements move only with data.** The camera and the light may move. Nothing is animated for atmosphere, and nothing is drawn that implies a cause.
4. **Measured and modelled never mix silently.** Every row carries an evidence tier: T0 official laboratory, T1 own samples through an accredited laboratory, T2 own field screening, T3 model output.
5. **A rate is never shown without its sample count**, and a replay marks where the laboratory method changed.
6. **Nothing about a place is public before the agency and an independent scientist have seen it.** Measurements of the project's own tools are public as preliminary, in [`docs/evals`](../evals/README.md).

## What is in this repository, and what is not

In the repository: code, tests, a synthetic fixture with made-up names and values, hashes of the source files, and [`docs/evals`](../evals/README.md), the page of what has been measured. That page gives results on invented data in full. Of a run on the real export it gives fingerprints (hashes, dates and how many forecasts were sealed) and three measurements of the project's own tools, marked preliminary: the margin of the pre-registered model over the strongest simple rule, the answers of the rain experiment, and how many findings the reviewer kept, downgraded and held. The margin is given without its sample counts, which is an exception to rule 5 that the page explains: the counts, like the way the official status scores, are for the agency to read first.

Not in the repository: the agency's data, anything else derived from it (bundles, share images, reports, any result about a place or about the official status), and the baked city bathymetry. No licence is stated for those sources, so they stay on the machine that builds them until the owners have answered. `python3 -m aguas fetch` downloads the public export; `python3 -m aguas build` rebuilds everything from it. CI runs on the synthetic fixture only.

## Architecture

```
public source ─► fetch ─► raw bytes + SHA-256 ─► data contract ─► samples
                                                        │
              ┌─────────────────────────────────────────┼──────────────────────────┐
              ▼                                         ▼                          ▼
        static bundle                          audit, baselines,              proof records
   (JSON per point, binary                    sealed forecasts                (no floats)
    point-by-week grids)                              │                            │
              │                                       ▼                            ▼
              ▼                               typed findings ─► reviewer     day manifest,
     observatory (3D, 2D,                     (with attack       (may block   chained to the
      per-point share cards)                   analyses)          or downgrade) previous day,
                                                                                timestamped
```

| Folder | What it holds |
|---|---|
| `pipeline/` | Python, standard library plus numpy. The data contract, the bundle builder, the audit and the models. |
| `packages/proof/` | TypeScript. Canonical records, Merkle trees, day manifests, timestamp tokens and a verifier that runs on the command line and in the page. |
| `packages/oversight/` | TypeScript. Finding schemas, the reviewer, its ledger and the harness that measures it with planted errors. |
| `apps/observatorio/` | Next.js static site with the 2D view and the 3D scene. |
| `docs/evals/` | What has been measured, written by `python3 -m aguas evals` and checked against the code by a test. |
| `data/` | Local only, ignored by Git. |

The contracts, the indexer, the capture app and the old dashboard remain as the April 2026 prototype. The observatory does not depend on them.

## The data contract

`pipeline/aguas/contract.py` is the single place where a row of the export becomes a sample. It records what it could not use instead of dropping it. The rules that matter most:

- **Point identity** is the beach name with whitespace collapsed plus the point label. The export spells some names two ways.
- **Time** is local, with the historical summer-time rules of the São Paulo zone.
- **Laboratory eras.** The values show three periods with different floors, ceilings and resolution. The bounds are inferred from the data and are to be confirmed with the agency. Each sample carries its era.
- **Censoring.** Flags in the export (`<`, `>`) are kept. Two floors that carry no flag are marked as inferred or possible, not treated as measured values.
- **The limit.** A sample exceeds when its count is above 800 per 100 mL, as CONAMA 274/2000 reads. The inclusive reading (800 or more) is kept alongside, because the agency's own statuses fit it slightly better in the early years.
- **Lists.** The agency keeps a list of bathing points and a short list of complementary points that it monitors but does not treat as bathing sites. Each point is marked with the list it is on.

## Proof

Two claims, two anchors.

- **Not backdated.** Each day's manifest gets a standard timestamp token (RFC 3161) from a public authority.
- **Not cherry-picked.** A timestamp cannot show that only one set of forecasts was written. That needs a log with one identified writer, that anyone can list, in which each day includes the hash of the day before. The day manifests are chained for this purpose; publishing the chain head through one enumerable, identity-bound anchor (an attestation from a single published address, or a workflow-identity entry in a public transparency log) is prepared and switched off.

Until the second anchor is on, the page claims the first and nothing more.

Records hold only strings, integers, booleans and null, so that the same bytes are hashed in every language.

## Forecasting is an experiment

Forecasts are sealed in the proof log before the day they refer to, opened after the official result is out, and graded next to simple rules: the official status, each point's own rate kept up to date, the previous sample, and the agency's rain advice. The pass rule is written and fingerprinted before the first live forecast and needs a full bathing season. No estimate about a named point is shown ahead of time before that rule is met.

## The reviewer

Findings are typed and templated; code computes every number and runs a fixed set of attack analyses that travel with the finding. A frontier model then reads the sentence as the public would and judges what code cannot: causal wording, text that contradicts its own numbers, a method change read as an event, a point that is not a bathing site. It answers supported, refuted or insufficient. It may block or downgrade. It may not write or upgrade a finding. It is measured with planted design errors, and its miss rate is published per model version. If no review ran, no new finding is published.
