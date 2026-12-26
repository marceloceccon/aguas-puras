# Findings and verdicts: the file contract

The audit (Python, `pipeline/`) writes findings. The reviewer (TypeScript,
`packages/oversight/`) reads them and writes verdicts. The site shows only what
came out of the reviewer. Files are the only interface between the three.

```
data/<kind>/audit/findings.json      written by  python3 -m aguas audit
data/<kind>/oversight/verdicts.jsonl written by  the reviewer (append-only, cached)
data/<kind>/oversight/published.json written by  the reviewer; read by the site
```

`<kind>` is `real` or `synthetic`. Nothing under `data/` is in Git.

## Numbers

A finding carries **integers and strings only**. No floats, so the same bytes
are hashed in every language.

- A rate is always a pair: `{"k": 187, "n": 629}`. The text renders the
  percentage; the pair keeps the sample count next to it.
- An interval bound is in basis points: `{"lo_bp": 1100, "hi_bp": 3100}` is
  11% to 31%.
- A probability is per mille: `{"p_pm": 212}`.

## Finding

```json
{
  "schema": 1,
  "id": "f-3fa1c2d4e5b60718",
  "type": "rate_change_between_periods",
  "generated_at": "2026-12-26",
  "data_through": "2026-12-21",
  "synthetic": false,
  "subject": {
    "scope": "point",
    "point_id": "03-praia-do-exemplo",
    "label": "Ponto 03",
    "beach": "Praia do Exemplo",
    "listed": "main",
    "location": "Em frente à rua das Flores",
    "location_class": "praia"
  },
  "claim": {
    "template": "rate_change_between_periods.v1",
    "params": {
      "period_a": "2003–2010", "a": {"k": 131, "n": 212},
      "period_b": "2019–2026", "b": {"k": 77, "n": 384},
      "limit": 800, "direction": "down"
    },
    "text_pt": "No Ponto 03 (Praia do Exemplo), a parcela de coletas acima de 800 E. coli/100 mL foi de 62% (131 de 212) em 2003–2010 e de 20% (77 de 384) em 2019–2026."
  },
  "evidence": [
    {"name": "a", "what": "samples above 800 in period A", "k": 131, "n": 212,
     "rows": "point=03-praia-do-exemplo day=2003-01-01..2010-12-31"}
  ],
  "attacks": [
    {"name": "ge_800_rule", "question": "Does the claim survive reading the limit as 800 or more?",
     "result": {"a": {"k": 135, "n": 212}, "b": {"k": 77, "n": 384}}, "holds": true},
    {"name": "era_split", "question": "Is the change present inside one laboratory era?",
     "result": {"era3_first_half": {"k": 40, "n": 180}, "era3_second_half": {"k": 37, "n": 204}}, "holds": false},
    {"name": "day_clustered_interval", "question": "Interval for the difference, resampling sampling days",
     "result": {"diff_bp": -4200, "lo_bp": -5000, "hi_bp": -3300}, "holds": true}
  ],
  "tier": "T0",
  "requires_human": false
}
```

Fields:

| Field | Meaning |
|---|---|
| `id` | `"f-"` plus the first 16 hex digits of the SHA-256 of the canonical JSON of `{type, subject, claim.template, claim.params, data_through}`. The same finding on the same data keeps its id. |
| `type` | One of the closed list below. |
| `subject.scope` | `"point"` or `"city"`. For `"city"` the point fields are `null`. |
| `subject.listed` | `"main"` (the agency's list of bathing points) or `"complementar"` (monitored, not treated as a bathing site). |
| `subject.location_class` | `"praia"`, `"foz"`, `"lagoa"` or `"estrutura"`, from the agency's location text. |
| `claim.text_pt` | The sentence as the public would read it, rendered from the template and the params. Never written by a model. |
| `attacks[].holds` | `true`: the claim survives this analysis. `false`: it does not. `null`: the analysis could not be run (say why in `note`). |
| `tier` | `"T0"` when the claim is only about official laboratory values; `"T3"` when a model is involved. |
| `requires_human` | `true` when the claim names a point as a risk beyond the official status, names a cause, or names a responsible party. The generators never produce a cause or a responsible party. |

### Types

| `type` | Says | Attacks that must travel with it |
|---|---|---|
| `status_disagrees_with_latest_sample` | The status in force and the latest count point different ways. | `ge_800_rule` |
| `exceedance_run` | A point exceeded in k of its last n samples. | `ge_800_rule`, `alt_baseline` (the point's own long-run rate) |
| `source_revision` | The source changed rows it had already published. | none |
| `rate_change_between_periods` | A point's or the city's rate differs between two periods. | `ge_800_rule`, `era_split`, `day_clustered_interval`, and `fixed_panel` when the scope is the city |
| `forecast_scored` | A sealed forecast set was scored against outcomes. | `alt_baseline` |
| `lab_method_shift` | The values change character at a date (floor, ceiling, number of distinct values). | none |

Attack names are a closed list: `ge_800_rule`, `era_split`, `fixed_panel`,
`day_clustered_interval`, `alt_baseline`.

## Verdict

One JSON object per line in `verdicts.jsonl`:

```json
{
  "schema": 1,
  "finding_id": "f-3fa1c2d4e5b60718",
  "verdict": "insufficient",
  "action": "downgrade",
  "reasons": [{"code": "era_artefact", "note": "..."}],
  "reviewer": "claude-fable-5-2",
  "model": "claude-fable-5-2",
  "prompt_hash": "sha256:…",
  "cache_key": "sha256:…",
  "usage": {"input_tokens": 0, "output_tokens": 0, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0},
  "cost_usd_micro": 0,
  "reviewed_at": "2026-12-26T19:00:00Z"
}
```

| Field | Values |
|---|---|
| `verdict` | `supported`, `refuted`, `insufficient` |
| `action` | `publish`, `downgrade`, `block`, `needs_human`. The reviewer cannot upgrade or rewrite. |
| `reasons[].code` | `causal_wording`, `text_number_mismatch`, `era_artefact`, `not_bathing_site`, `panel_artefact`, `thin_evidence`, `safety_wording`, `attack_fails`, `other` |
| `reviewer` | The reviewer that was asked: a model id, or `"stub"`. |
| `model` | The model that answered, as the API reports it. |

## Published state

`published.json` is what the site may show:

```json
{
  "schema": 1,
  "generated_at": "…",
  "reviewer": "claude-fable-5-2",
  "counts": {"published": 0, "downgraded": 0, "blocked": 0, "needs_human": 0, "review_unavailable": 0},
  "findings": [{"finding": {}, "state": "published", "verdict": {}}]
}
```

States: `published`, `downgraded` (shown with the reviewer's reason and a
weaker label), `blocked` (counted, text not shown), `needs_human` (counted,
text not shown), `review_unavailable` (no verdict exists: counted, text not
shown). **No review, no new finding.**
