"""Run the audit end to end and write its files.

    <out>/audit/report.json            the audit, as integers (rates are {k, n}, bounds in basis points)
    <out>/audit/report.md              the same for a person to read
    <out>/audit/scoreboard.json        the backtest (development data) and the sealed forecasts scored so far
    <out>/audit/findings.json          typed findings, per docs/observatorio/FINDINGS.md
    <out>/audit/experiment_frozen.json the values the experiment fixes once
    <out>/audit/model.json             the coefficients behind today's forecasts
    <out>/records/forecast.jsonl       today's forecast records, for the day's proof manifest
    <out>/sealed/forecasts/*.jsonl     the append-only store of sealed batches (only with seal=True)

Everything under <out> is derived from the source data and stays out of Git.
"""
from __future__ import annotations

import hashlib
import json
import os
from collections import Counter

import numpy as np

from . import audit, contract as c, findings as fnd, forecast as fc, models as m, records, scoreboard as sb, weather

HERE = os.path.dirname(os.path.abspath(__file__))
PREREG = os.path.join(os.path.dirname(HERE), "experiment", "PREREGISTRATION.md")
WEATHER_CREDIT = "Weather data by Open-Meteo.com (CC BY 4.0). ERA5: Copernicus Climate Change Service."


def _sha_file(path: str) -> str:
    return c.sha256_file(path) if os.path.exists(path) else ""


def _write_json(path: str, obj) -> None:
    floats = fnd._floats(obj)
    if floats:
        raise TypeError(f"{os.path.basename(path)} would hold floats at {floats[:5]}; use {{k, n}}, basis points or per mille")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=1)
        fh.write("\n")


def _read_jsonl(path: str | None) -> list[dict] | None:
    if not path or not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def run(raw: str, out: str, *, synthetic: bool, weather_dir: str | None, issued: str, B: int = 1000,
        seed: int = 20261226, seal: bool = False, refreeze: bool = False, previous: str | None = None,
        horizon: int = fc.HORIZON_DAYS) -> dict:
    samples, _rep = c.load_samples(raw)
    if not samples:
        raise ValueError(f"no samples found in {raw}")
    points = c.load_points(samples, raw)
    rains = weather.rain_for(weather_dir, points)
    frame = m.build_frame(samples, rains=rains)
    bt = m.fit_backtest(frame)
    dev = m.evaluate(bt, B=B, seed=seed)

    rep = audit.run(samples, points, bt, B=B, seed=seed, previous_records=_read_jsonl(previous),
                    current_records=records.sample_records(samples))

    adir = os.path.join(out, "audit")
    frozen, created = fc.load_or_freeze(os.path.join(adir, "experiment_frozen.json"), samples, issued=issued,
                                        refreeze=refreeze)
    fc_records, model = fc.make(samples, issued=issued, frozen=frozen, horizon=horizon)
    records.write_jsonl(os.path.join(out, "records", "forecast.jsonl"), fc_records)
    _write_json(os.path.join(adir, "model.json"), model)
    sealed_dir = os.path.join(out, "sealed", "forecasts")
    sealed_path = fc.seal(fc_records, sealed_dir) if seal else ""
    sealed = sb.score_sealed(fc.read_sealed(sealed_dir), samples, frozen, B=B, seed=seed)

    prereg_sha = _sha_file(PREREG)
    board = sb.build(dev, sealed, synthetic=synthetic, generated_at=issued, data_through=rep["data_through"],
                     prereg_sha256=prereg_sha)
    found = fnd.generate(samples, points, rep, dev, sealed, synthetic=synthetic, generated_at=issued,
                         rng=np.random.default_rng(seed + 3), B=B)

    report = {
        "schema": 1, "synthetic": synthetic, "generated_at": issued,
        "standing": "leads computed by code; not findings until the laboratory eras are confirmed and a scientist has read them",
        "preregistration": {"path": "pipeline/experiment/PREREGISTRATION.md", "sha256": prereg_sha},
        "experiment_frozen": {"sha256": frozen.get("sha256"), "frozen_at": frozen.get("frozen_at"),
                              "data_through": frozen.get("data_through"), "threshold_pm": frozen.get("threshold_pm"),
                              "strata": dict(sorted(Counter(frozen.get("strata", {}).values()).items()))},
        "weather": {"available": bool(rains), "products": [r.describe() for r in rains.values()],
                    "credit": WEATHER_CREDIT if rains else None},
        "rain_experiment": dev.get("rain_experiment") if dev.get("available") else
        {"answer": "not_run", "why": dev.get("reason"), "text_pt": "O experimento da chuva não pôde ser calculado."},
        **rep,
        "forecasts": {"issued": issued, "records": len(fc_records), "points": len({r["point"] for r in fc_records}),
                      "targets": sorted({r["target"] for r in fc_records})[:1] + sorted({r["target"] for r in fc_records})[-1:],
                      "model_sha256": model.get("sha256"), "sealed_this_run": bool(sealed_path),
                      "alerts": sum(1 for r in fc_records if r["alert800"])},
        "findings": {"count": len(found), "by_type": dict(sorted(Counter(f["type"] for f in found).items())),
                     "requires_human": sum(1 for f in found if f["requires_human"])},
    }
    _write_json(os.path.join(adir, "report.json"), report)
    _write_json(os.path.join(adir, "scoreboard.json"), board)
    _write_json(os.path.join(adir, "findings.json"), found)
    with open(os.path.join(adir, "report.md"), "w", encoding="utf-8") as fh:
        fh.write(markdown(report, board, found))
    return {"out": out, "samples": report["samples"], "points": report["points"], "data_through": report["data_through"],
            "findings": report["findings"], "forecasts": report["forecasts"]["records"],
            "sealed_scored": sealed["scored"], "rain_experiment": report["rain_experiment"]["answer"],
            "weather": [r.describe() for r in rains.values()], "frozen_written": created}


# ---------------------------------------------------------------- the readable copy

def _pct(r: dict | None) -> str:
    if not r or not r.get("n"):
        return "n/a"
    return f"{100 * r['k'] / r['n']:.1f}% ({r['k']:,} of {r['n']:,})"


def _pts(bp_value) -> str:
    return "n/a" if bp_value is None else f"{bp_value / 100:+.1f}"


def _ci(d: dict | None) -> str:
    if not d or d.get("diff_bp") is None:
        return "n/a"
    return f"{_pts(d['diff_bp'])} points (95% interval {_pts(d['lo_bp'])} to {_pts(d['hi_bp'])})"


def markdown(rep: dict, board: dict, found: list[dict]) -> str:
    L: list[str] = []
    add = L.append
    add("# Audit report" + (" (synthetic fixture: invented data)" if rep["synthetic"] else ""))
    add("")
    add(f"Generated {rep['generated_at']}, data through {rep['data_through']}. {rep['samples']:,} samples at "
        f"{rep['points']} points on {rep['sampling_days']:,} sampling days.")
    add("")
    add("**Standing.** Everything below is a lead computed by code. Nothing is a finding about the water until the "
        "laboratory eras are confirmed by the agency and a scientist has read it. Rates always come with their counts.")
    add("")
    add("## 1. Does the five-sample rule reproduce the published status?")
    add("")
    r = rep["rule"]
    add(f"- Reading the limit as above 800: {_pct(r['gt800'])}.")
    add(f"- Reading it as 800 or more: {_pct(r['ge800'])}.")
    add(f"- Statuses published as unfit whose own sample was within the limit: {_pct(r['unfit_with_own_sample_within_limit'])}. "
        "That is the rule working as written.")
    for k, name in (("season", "November to March"), ("off_season", "April to October")):
        sp = r["span_days"].get(k)
        if sp:
            add(f"- Days covered by the five samples behind a status, {name}: median {sp['median']}, 90th percentile {sp['p90']}.")
    add("")
    add("## 2. The city over the years, on a fixed panel")
    add("")
    pn = rep["panel"]
    add(f"The panel is the {pn['points']} points sampled in every year of the record. The set of all points grew, "
        "so all-point rates are not comparable across years.")
    add("")
    add("| Period | Fixed panel, above 800 | Fixed panel, 800 or more | All points, above 800 | Points |")
    add("|---|---|---|---|---|")
    for p in pn["periods"]:
        add(f"| {p['label']} | {_pct(p['fixed'])} | {_pct(p['fixed_ge800'])} | {_pct(p['all'])} | {p['points_all']} |")
    add("")
    add(f"- Change on the fixed panel, above 800: {_ci(pn['diff']['fixed'])}. Read as: **{pn['direction']}**.")
    add(f"- The same with 800 or more: {_ci(pn['diff']['fixed_ge800'])}.")
    add(f"- All points: {_ci(pn['diff']['all'])}.")
    for era in (1, 2, 3):
        d = pn["era_split"].get(f"era{era}_diff")
        if d:
            add(f"- Inside laboratory era {era}, first half against second half: {_pct(pn['era_split'][f'era{era}_first_half'])} "
                f"then {_pct(pn['era_split'][f'era{era}_second_half'])}; change {_ci(d)}.")
    add("")
    leads = [x for x in rep["point_changes"] if x["screen"]]
    add(f"## 3. Points whose rate moved ({len(leads)} leads of {len(rep['point_changes'])} points with enough samples)")
    add("")
    if leads:
        add("| Point | Panel | First period | Second period | Change |")
        add("|---|---|---|---|---|")
        for x in leads:
            add(f"| {x['point']} | {'yes' if x['panel'] else 'no'} | {_pct(x['a'])} | {_pct(x['b'])} | {_ci(x)} |")
    else:
        add("None passed the screen.")
    add("")
    add("## 4. After a status of \"própria\"")
    add("")
    af = rep["after_fit_status"]
    add(f"- Whole record, next sample above 800: {_pct(af['whole_record']['gt800'])}; above 2,000: {_pct(af['whole_record']['gt2000'])}.")
    for s, blk in af["test_years"].items():
        add(f"- Test years, {s}: above 800 {_pct(blk['gt800'])}; above 2,000 {_pct(blk['gt2000'])}.")
    add("")
    add("## 5. What the status already catches (test years, strata fixed on the training years)")
    add("")
    add("| Stratum | Share of samples | Share of exceedances | Caught by the status | Precision |")
    add("|---|---|---|---|---|")
    for s, blk in rep["status_catch"].items():
        add(f"| {s} | {_pct(blk['samples'])} | {_pct(blk['exceedances'])} | {_pct(blk['caught'])} | {_pct(blk['precision'])} |")
    add("")
    add("## 6. Rain, from the sampler's note")
    add("")
    add("| Note | Whole record, above 800 | Sampling days |")
    add("|---|---|---|")
    for x in rep["rain_notes"]["whole_record"]:
        add(f"| {x['note']} | {_pct(x['gt800'])} | {x['days']} |")
    add("")
    for s, rows in rep["rain_notes"]["test_years_by_stratum"].items():
        for x in rows:
            add(f"- Test years, {s}, {x['note']}: {_pct(x['gt800'])} on {x['days']} days; day-clustered interval "
                f"{x['lo_bp'] / 100:.1f}% to {x['hi_bp'] / 100:.1f}%.")
    add("")
    add("## 7. The rain experiment")
    add("")
    rx = rep["rain_experiment"]
    add(f"**Does rain from a reanalysis recover what the sampler's note adds? {rx['answer'].replace('_', ' ').upper()}.**")
    add("")
    add(rx.get("text_pt", ""))
    add("")
    for product, p in (rx.get("products") or {}).items():
        add(f"- {product}: the note adds {_ci(p['note_gain'])}; reanalysis including the sampling day adds "
            f"{_ci(p['reanalysis_sameday_gain'])} ({p['answer_sameday']}); up to the day before, "
            f"{_ci(p['reanalysis_advance_gain'])} ({p['answer_advance']}).")
    add("")
    add("## 8. Backtest (development data, not sealed)")
    add("")
    dev = board["development"]
    if dev.get("available"):
        add(f"Train {dev['train_years'][0]} to {dev['train_years'][1]} ({dev['n_train']:,} samples), test "
            f"{dev['test_years'][0]} to {dev['test_years'][1]} ({dev['n_test']:,}). Exceedances in the test years: "
            f"{_pct(dev['exceedances'])}. Every predictor is compared at the official status's {dev['official_alerts']['k']:,} alerts.")
        add("")
        add("| Predictor | Known in advance | Recall | Precision | Within-point AUC | Margin over the strongest simple rule |")
        add("|---|---|---|---|---|---|")
        for p in dev["predictors"]:
            w = p.get("within_point_auc_bp")
            add(f"| {p['id']} | {'yes' if p['available_in_advance'] else 'no'} | {_pct(p['recall'])} | {_pct(p['precision'])} | "
                f"{'n/a' if w is None else f'{w / 10000:.3f}'} | {_ci((p.get('vs') or {}).get('strongest_baseline'))} |")
        add("")
        add(f"Strongest simple rule on these years: `{dev['strongest_baseline']}`.")
        add("")
        for s, blk in dev["strata"].items():
            row = {p["id"]: p for p in blk["predictors"]}
            if "official_status" in row:
                add(f"- {s}: at the stratum's own {blk['official_alerts']['k']:,} official alerts, status "
                    f"{_pct(row['official_status']['recall'])}, updated rate {_pct(row['rate_updated']['recall'])}, "
                    f"model {_pct(row['logit_advance']['recall'])}, with same-day notes {_pct(row['logit_notes']['recall'])}.")
        ra = dev["rain_advice"]
        add(f"- The agency's rain advice (unfit status, or moderate or heavy rain noted): {_pct(ra['alerts'])} of samples "
            f"alerted, recall {_pct(ra['recall'])}, precision {_pct(ra['precision'])}.")
        w8 = dev["eight_week_windows"]
        pr = w8["pairs"].get("rate_updated - official_status")
        if pr:
            add(f"- Eight-week windows: in {_pct(pr['ge_500bp'])} of {w8['windows']} windows one simple rule beat another "
                "by five points or more. Eight weeks decide nothing.")
    else:
        add(f"Not available: {dev.get('reason')}")
    add("")
    add("## 9. Sealed forecasts")
    add("")
    sl = board["sealed"]
    add(f"{sl['forecasts']:,} sealed forecast records in {sl['batches']} batches; {sl['scored']:,} scored against a published result. "
        f"Counts toward the pass rule: {'yes' if sl['gate']['counts'] else 'no'}.")
    fr = rep["forecasts"]
    add(f"This run wrote {fr['records']:,} forecast records for {fr['points']} points"
        + (f", targets {fr['targets'][0]} to {fr['targets'][-1]}" if fr["targets"] else "")
        + f"; sealed by this run: {'yes' if fr['sealed_this_run'] else 'no'}.")
    add(f"Pre-registration SHA-256: `{rep['preregistration']['sha256']}`. Frozen values SHA-256: `{rep['experiment_frozen']['sha256']}`.")
    add("")
    add(f"## 10. Findings handed to the reviewer ({len(found)})")
    add("")
    for f in found:
        fails = [a["name"] for a in f["attacks"] if a["holds"] is False]
        add(f"- `{f['id']}` {f['type']}" + (" · needs a human" if f["requires_human"] else "")
            + (f" · fails: {', '.join(fails)}" if fails else "") + f"\n  {f['claim']['text_pt']}")
    add("")
    return "\n".join(L)
