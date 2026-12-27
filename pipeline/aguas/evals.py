"""docs/evals: the public summary of what has been measured.

A claim in this repository should have its measurement next to it. This module
writes that page, and the numbers behind it, from the files the other commands
produce. Nothing on the page is typed by hand.

Three blocks, each with its own source:

fixture      The audit and the backtest on the invented fixture, run here, in
             process. A clone gives the same numbers, and a test compares the
             committed page with a fresh run, so the page cannot fall behind
             the code.
calibration  The reviewer measured with planted errors about an invented city.
             Read from the summary the harness in packages/oversight writes.
             That run needs a key and costs money, so when its file is not on
             disk the block already on the page is kept.
real_run     The run on the agency's export: fingerprints, and a short list
             of results marked preliminary. Kept the same way when data/real
             is not on disk.

The rule for the third block. Of everything computed from the agency's export,
two things may reach this folder.

Fingerprints: SHA-256 hashes, dates, how many forecasts were sealed and
scored, and yes-or-no flags.

Three measurements of the project's own tools, under `results`, published as
preliminary before the agency or a scientist has read them: the margin of the
pre-registered model over the strongest simple rule, the two answers of the
rain experiment, and how many findings the reviewer kept, downgraded, held and
blocked.

Nothing else. In particular: no recall level, for the model or for any rule,
and not the name of the rule that does best. The official status is one of the
four simple rules, so either would say how it scores, and that waits for the
agency. No count of samples, no size of a rain effect, no sentence, nothing by
place. `real_block` copies named keys and nothing else, and `check_real`
refuses a key or a value outside the list, so a field added to a report later
cannot reach the page by accident.
"""
from __future__ import annotations

import glob
import hashlib
import json
import os
import re
import shutil
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
PIPELINE = os.path.dirname(HERE)
REPO = os.path.dirname(PIPELINE)
FIXTURE = os.path.join(PIPELINE, "fixtures", "synthetic")
OUT = os.path.join(REPO, "docs", "evals")

SCHEMA = 1
ISSUED = "2026-12-26T03:00Z"    # a fixed issue time, so the fixture block is the same on every run
BOOT = 200                      # resamples for the fixture's intervals: the page shows machinery, not precision
FIXTURE_FILES = ("report.json", "scoreboard.json", "findings.json", "experiment_frozen.json", "model.json")
REAL_FILES = ("audit/report.json", "audit/scoreboard.json", "audit/findings.json", "audit/experiment_frozen.json",
              "audit/model.json")

CAL_TOP = ("reviewer", "measures", "models_seen", "prompt_hash", "effort", "seed", "per_class", "clean_controls",
           "release_rule", "calls_this_run", "cached_this_run", "cost_this_run_usd_micro",
           "cost_all_verdicts_usd_micro", "complete", "started_at", "finished_at")
CAL_CLASS = ("planted", "reviewed", "caught", "missed", "reason_matched", "unavailable", "stopped_by_code_anyway",
             "meets_release_rule")
RATE = ("k", "n", "rate_bp", "lo_bp", "hi_bp")
MARGIN = ("diff_bp", "lo_bp", "hi_bp")
REVIEW_STATES = ("published", "downgraded", "needs_human", "blocked", "review_unavailable")
ANSWERS = ("yes", "partly", "no")
RESAMPLED_BY = "sampling week"    # the page's wording about the interval assumes this unit


# ---------- small helpers ----------

def _read(path: str):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def _text(path: str) -> str:
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def _sha(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _hex(value: str) -> str:
    """A fingerprint without its `sha256:` prefix, so every one on the page reads the same."""
    return value.split(":", 1)[1] if value.startswith("sha256:") else value


def _take(src: dict, keys) -> dict:
    return {k: src[k] for k in keys if k in src}


def dumps(results: dict) -> str:
    return json.dumps(results, ensure_ascii=False, indent=1, sort_keys=True) + "\n"


# ---------- block 1: the invented fixture ----------

def fixture_block(boot: int = BOOT) -> dict:
    """Run the audit on the fixture in a temporary folder and keep what the page shows."""
    from . import report, scoreboard          # numpy is needed from here on

    tmp = tempfile.mkdtemp(prefix="aguas-evals-")
    try:
        report.run(FIXTURE, tmp, synthetic=True, weather_dir=os.path.join(FIXTURE, "weather"), issued=ISSUED, B=boot)
        audit = os.path.join(tmp, "audit")
        files = {name: _sha(os.path.join(audit, name)) for name in FIXTURE_FILES}
        rp, sb, frozen, model = (_read(os.path.join(audit, name)) for name in
                                 ("report.json", "scoreboard.json", "experiment_frozen.json", "model.json"))
    finally:
        shutil.rmtree(tmp, True)

    dev = sb["development"]
    predictors = []
    for p in dev["predictors"]:
        vs = (p.get("vs") or {}).get("strongest_baseline")
        predictors.append({"id": p["id"], "kind": p["kind"], "known_in_advance": p["available_in_advance"],
                           "recall": _take(p["recall"], ("k", "n")), "precision": _take(p["precision"], ("k", "n")),
                           "margin_over_strongest": None if vs is None else _take(vs, MARGIN)})
    rain = dev["rain_experiment"]
    product = rain["products"][rain["primary_product"]]
    return {
        "issued": ISSUED,
        "resamples": boot,
        "record": _take(rp, ("samples", "usable", "points", "first_day", "data_through", "sampling_days")),
        "backtest": {
            "target": dev["target"],
            "train_years": dev["train_years"], "test_years": dev["test_years"],
            "n_train": dev["n_train"], "n_test": dev["n_test"],
            "exceedances": _take(dev["exceedances"], ("k", "n")),
            "alerts": _take(dev["official_alerts"], ("k", "n")),
            "matched_at": dev["matched_at"],
            "strongest_simple_rule": dev["strongest_baseline"],
            "preregistered_model": frozen["spec"]["name"],
            "pass_rule_margin_bp": scoreboard.PASS_RECALL_MARGIN_BP,
            "predictors": predictors,
        },
        "rain": {
            "product": rain["primary_product"],
            "note_gain": _take(product["note_gain"], MARGIN),
            "sameday_gain": _take(product["reanalysis_sameday_gain"], MARGIN),
            "advance_gain": _take(product["reanalysis_advance_gain"], MARGIN),
            "answer_sameday": product["answer_sameday"], "answer_advance": product["answer_advance"],
        },
        "findings": {"count": rp["findings"]["count"], "by_type": dict(sorted(rp["findings"]["by_type"].items())),
                     "requires_human": rp["findings"]["requires_human"]},
        "fingerprints": {
            "preregistration": _hex(sb["preregistration_sha256"]),
            "frozen_values": _hex(frozen["sha256"]),
            "model": _hex(model["sha256"]),
            "files": files,
        },
    }


# ---------- block 2: the reviewer's calibration ----------

def calibration_block(path: str) -> dict | None:
    """The harness's summary, key by key. None when the run was the stub or did not finish."""
    cal = _read(path)
    if cal.get("reviewer") in (None, "stub") or not cal.get("complete"):
        return None
    out = _take(cal, CAL_TOP)
    out["prompt_hash"] = _hex(out["prompt_hash"])
    out["classes"] = {name: {**_take(c, CAL_CLASS), "miss": _take(c["miss"], RATE)}
                      for name, c in sorted(cal["classes"].items())}
    out["all_planted"] = {**_take(cal["all_planted"], ("reviewed", "caught", "missed")),
                          "miss": _take(cal["all_planted"]["miss"], RATE)}
    out["clean"] = {**_take(cal["clean"], ("controls", "reviewed", "false_alarms", "unavailable")),
                    "false_alarm": _take(cal["clean"]["false_alarm"], RATE)}
    out["source_sha256"] = _sha(path)
    return out


# ---------- block 3: the run on the agency's export ----------

def _reviews(real_dir: str, days: list[dict]) -> list[dict]:
    """How many findings ended in each state, for each time the reviewer read the findings of this run.

    `sealed_day` names the day whose sealed review records are this review, finding by finding. A review made
    after the day was closed has none.
    """
    sealed = {}
    for d in days:
        path = os.path.join(real_dir, "proof", "days", d["day"], "records", "review.jsonl")
        if os.path.exists(path):
            with open(path, encoding="utf-8") as fh:
                rows = [json.loads(line) for line in fh if line.strip()]
            sealed[d["day"]] = {r["finding"]: r["state"] for r in rows}
    paths = [os.path.join(real_dir, "oversight", "published.json")]
    paths += sorted(glob.glob(os.path.join(real_dir, "oversight-recheck-*", "published.json")))
    out = []
    for path in paths:
        if not os.path.exists(path):
            continue
        pub = _read(path)
        if pub.get("reviewer") in (None, "stub"):
            continue
        states = {f["finding"]["id"]: f["state"] for f in pub["findings"]}
        states.update({w["finding_id"]: w["state"] for w in pub["withheld"]})
        counts = {s: int(pub["counts"].get(s, 0)) for s in REVIEW_STATES}
        if sum(counts.values()) != len(states) or set(pub["counts"]) - set(REVIEW_STATES):
            raise ValueError(f"{path}: the counts are not the findings listed")
        out.append({"generated_at": pub["generated_at"], "reviewer": pub["reviewer"],
                    "sealed_day": next((day for day, s in sorted(sealed.items()) if s == states), None), **counts})
    return sorted(out, key=lambda r: r["generated_at"])


def real_results(real_dir: str, sb: dict, model_name: str, days: list[dict]) -> dict:
    """The three measurements that are public as preliminary. The module's docstring says what stays out and why."""
    from . import scoreboard

    dev = sb["development"]
    model = next((p for p in dev["predictors"] if p["id"] == model_name), None)
    vs = ((model or {}).get("vs") or {}).get("strongest_baseline")
    backtest = None
    if vs is not None:
        if dev["bootstrap"]["unit"] != RESAMPLED_BY:
            raise ValueError(f"the interval is resampled by {dev['bootstrap']['unit']!r}; "
                             f"the page says {RESAMPLED_BY!r}")
        margin = _take(vs, MARGIN)
        need = scoreboard.PASS_RECALL_MARGIN_BP
        backtest = {"model": model_name, "train_years": list(dev["train_years"]), "test_years": list(dev["test_years"]),
                    "resamples": dev["bootstrap"]["resamples"], "margin": margin, "pass_rule_margin_bp": need,
                    "clears_bar": bool(margin["diff_bp"] >= need and margin["lo_bp"] > 0)}
    rain = dev.get("rain_experiment") or {}
    product = (rain.get("products") or {}).get(rain.get("primary_product"))
    answers = None
    if product and product["answer_sameday"] in ANSWERS and product["answer_advance"] in ANSWERS:
        answers = {"product": rain["primary_product"], "answer_sameday": product["answer_sameday"],
                   "answer_advance": product["answer_advance"]}
    return {"status": "preliminary", "computed_on": sb["generated_at"][:10], "backtest": backtest, "rain": answers,
            "reviews": _reviews(real_dir, days)}


def real_block(real_dir: str) -> dict | None:
    """Fingerprints, dates, the forecast tally, flags and the short list under `results`. Nothing else is copied."""
    need = [os.path.join(real_dir, "audit", "scoreboard.json"), os.path.join(real_dir, "audit", "model.json"),
            os.path.join(real_dir, "proof", "log.json")]
    if not all(os.path.exists(p) for p in need):
        return None
    sb, model, log = (_read(p) for p in need)
    if sb.get("synthetic") is not False or log.get("kind") != "real":
        raise ValueError(f"{real_dir} does not hold a run on the real export")
    days = []
    for d in log["days"]:
        man = _read(os.path.join(real_dir, "proof", "days", d["day"], "manifest.json"))
        days.append({
            "day": d["day"], "seq": d["seq"], "manifest_sha256": _hex(d["hash"]), "timestamp_tokens": d["anchors"],
            "created_at": man["created_at"], "code": man["code"],
            "previous_sha256": None if man.get("prev") is None else _hex(man["prev"]),
            "trees": {name: {"root_sha256": _hex(t["root"])} for name, t in sorted(man["trees"].items())},
        })
    sealed = sb["sealed"]
    block = {
        "generated_at": sb["generated_at"],
        "data_through": sb["data_through"],
        "preregistration_sha256": _hex(sb["preregistration_sha256"]),
        "frozen_values_sha256": _hex(sealed["frozen_sha256"]),
        "model": {"name": model["spec"]["name"], "version": model["spec"]["version"],
                  "fit_through": model["fit_through"], "sha256": _hex(model["sha256"])},
        "files_sha256": {name: _sha(os.path.join(real_dir, name)) for name in REAL_FILES
                         if os.path.exists(os.path.join(real_dir, name))},
        "forecasts": {"sealed": sealed["forecasts"], "batches": sealed["batches"], "scored": sealed["scored"],
                      "count_toward_pass_rule": sealed["gate"]["counts"]},
        "proof_log": days,
        "results": real_results(real_dir, sb, model["spec"]["name"], days),
    }
    check_real(block)
    return block


_HEX64 = re.compile(r"[0-9a-f]{64}\Z")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?Z)?\Z")
_CODE = re.compile(r"git:[0-9a-f]{40}\Z")
_NAME = re.compile(r"[a-z][a-z0-9_]*\Z")
_REAL_INTS = {"sealed", "batches", "scored", "seq", "timestamp_tokens", "version"}
_REAL_DATES = {"generated_at", "data_through", "fit_through", "created_at", "day"}


_DAY = re.compile(r"\d{4}-\d{2}-\d{2}\Z")
_STAMP = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z\Z")
_REVIEWER = re.compile(r"[a-z][a-z0-9.-]*\Z")
_PRODUCT = re.compile(r"[a-z][a-z0-9_]*\Z")


def _int(value, lo: int, hi: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and lo <= value <= hi


def _check_results(res, model_name: str) -> None:
    """Raise unless `results` is the short list the module's docstring names, key for key."""
    def need(ok, what):
        if not ok:
            raise ValueError(f"not allowed in the real-run block: results: {what}")

    def keys(value, names, what):
        need(isinstance(value, dict) and sorted(value) == sorted(names), f"{what} must hold exactly {sorted(names)}")

    def years(value):
        return isinstance(value, list) and len(value) == 2 and all(_int(y, 1990, 2100) for y in value)

    keys(res, ("status", "computed_on", "backtest", "rain", "reviews"), "the block")
    need(res["status"] == "preliminary", "the status must be 'preliminary'")
    need(isinstance(res["computed_on"], str) and _DAY.match(res["computed_on"]), "computed_on must be a day")
    bt = res["backtest"]
    if bt is not None:
        keys(bt, ("model", "train_years", "test_years", "resamples", "margin", "pass_rule_margin_bp", "clears_bar"),
             "the backtest")
        need(bt["model"] == model_name, "the backtest may name the pre-registered model and no other predictor")
        need(years(bt["train_years"]) and years(bt["test_years"]), "the years")
        need(_int(bt["resamples"], 1, 100_000) and _int(bt["pass_rule_margin_bp"], 0, 10_000),
             "the backtest's settings")
        keys(bt["margin"], MARGIN, "the margin")
        need(all(_int(bt["margin"][k], -10_000, 10_000) for k in MARGIN), "the margin")
        clears = bt["margin"]["diff_bp"] >= bt["pass_rule_margin_bp"] and bt["margin"]["lo_bp"] > 0
        need(bt["clears_bar"] is clears, "clears_bar must follow from the margin")
    rain = res["rain"]
    if rain is not None:
        keys(rain, ("product", "answer_sameday", "answer_advance"), "the rain experiment")
        need(isinstance(rain["product"], str) and _PRODUCT.match(rain["product"]), "the rain product")
        need(rain["answer_sameday"] in ANSWERS and rain["answer_advance"] in ANSWERS, "a rain answer")
    need(isinstance(res["reviews"], list), "the reviews")
    for r in res["reviews"]:
        keys(r, ("generated_at", "reviewer", "sealed_day") + REVIEW_STATES, "a review")
        need(isinstance(r["generated_at"], str) and _STAMP.match(r["generated_at"]), "a review's time")
        need(isinstance(r["reviewer"], str) and _REVIEWER.match(r["reviewer"]), "a reviewer's name")
        need(r["sealed_day"] is None or (isinstance(r["sealed_day"], str) and _DAY.match(r["sealed_day"])),
             "a review's sealed day")
        need(all(_int(r[s], 0, 100_000) for s in REVIEW_STATES), "a review's counts")


def check_real(block) -> None:
    """Raise unless the real-run block is fingerprints, dates, a forecast tally, flags and the short `results` list."""
    def bad(path, value):
        raise ValueError(f"not allowed in the real-run block: {path} = {value!r}")

    def walk(value, path, key):
        if isinstance(value, dict):
            for k, v in value.items():
                walk(v, f"{path}.{k}", k)
        elif isinstance(value, list):
            for i, v in enumerate(value):
                walk(v, f"{path}[{i}]", key)
        elif value is None or isinstance(value, bool):
            return
        elif isinstance(value, int):
            if key not in _REAL_INTS:
                bad(path, value)
        elif isinstance(value, str):
            ok = (_HEX64.match(value) or (key in _REAL_DATES and _DATE.match(value))
                  or (key == "code" and _CODE.match(value)) or (key == "name" and _NAME.match(value)))
            if not ok:
                bad(path, value)
        else:
            bad(path, value)

    walk({k: v for k, v in block.items() if k != "results"}, "real_run", "")
    if block.get("results") is not None:
        _check_results(block["results"], block["model"]["name"])


# ---------- putting the page together ----------

def build(existing: dict | None, *, generated: str, calibration_path: str | None, real_dir: str | None,
          boot: int = BOOT) -> dict:
    """The page's numbers. A block whose source is not on this machine is kept as it was."""
    existing = existing or {}
    cal = calibration_block(calibration_path) if calibration_path and os.path.exists(calibration_path) else None
    real = real_block(real_dir) if real_dir and os.path.isdir(real_dir) else None
    real = real if real is not None else existing.get("real_run")
    if real is not None:
        check_real(real)
    return {"schema": SCHEMA, "generated": generated, "fixture": fixture_block(boot),
            "calibration": cal if cal is not None else existing.get("calibration"), "real_run": real}


def _pct(r: dict) -> str:
    return f"{100 * r['k'] / r['n']:.1f}% ({r['k']:,} of {r['n']:,})"


def _points(m: dict | None) -> str:
    if m is None:
        return "n/a"
    return f"{m['diff_bp'] / 100:+.1f} ({m['lo_bp'] / 100:+.1f} to {m['hi_bp'] / 100:+.1f})"


def _bp(value: int) -> str:
    return f"{value / 100:.1f}%"


def _usd(micro: int) -> str:
    return f"US$ {micro / 1_000_000:,.2f}"


def _n(count: int, one: str, many: str) -> str:
    return f"{count:,} {one if count == 1 else many}"


_MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
           "November", "December")


def _day(iso: str) -> str:
    """2026-12-26 as 26 December 2026."""
    year, month, day = iso[:10].split("-")
    return f"{int(day)} {_MONTHS[int(month) - 1]} {year}"


def _disclaimer(res: dict) -> str:
    return (f"> **Preliminary.** Computed by code on {_day(res['computed_on'])} and not yet read by the agency or by "
            "an independent scientist. It may contain errors and it will change. It says nothing about the water at "
            "any place, and the official classification is the agency's alone.")


def render(results: dict) -> str:
    """The page, in Markdown, from the numbers alone."""
    fx, cal, real = results["fixture"], results.get("calibration"), results.get("real_run")
    bt = fx["backtest"]
    model = next(p for p in bt["predictors"] if p["id"] == bt["preregistered_model"])
    strongest = next(p for p in bt["predictors"] if p["id"] == bt["strongest_simple_rule"])
    L: list[str] = []
    add = L.append

    add("# Evals: what has been measured")
    add("")
    add(f"Generated on {results['generated']} by `python3 -m aguas evals`. Do not edit this file: its text is in "
        "[`pipeline/aguas/evals.py`](../../pipeline/aguas/evals.py) and its numbers are in "
        "[`results.json`](results.json).")
    add("")
    add("A claim in this repository should have its measurement next to it. This page is where the measurements "
        "are. It is rewritten when the data, the models or the rules change, and its Git history is the record of "
        "how they changed.")
    add("")
    add("## What may appear here")
    add("")
    add("- **Results on invented data, in full.** The fixture and the reviewer's test cases are made up, so "
        "nothing about them needs to be held back.")
    add("- **From the run on the agency's export, fingerprints:** SHA-256 hashes, dates, how many forecasts were "
        "sealed and scored, and yes-or-no flags. Section 4.")
    add("- **From the same run, three measurements of this project's own tools, marked preliminary:** the "
        "margin of the pre-registered model over the strongest simple rule, the two answers of the rain "
        "experiment, and how many findings the reviewer kept, downgraded and held. Section 3.")
    add("")
    add("Everything else computed from the real record stays on the machine that computes it until the agency and "
        "an independent scientist have seen it. Rule 6 of the [design note](../observatorio/DESIGN.md) holds "
        "anything about a place. This page also holds how the official status scores, the counts of samples and "
        "every sentence the audit wrote; section 5 has the list. The fingerprints in section 4 are there so that a "
        "file published later can be compared with them. That section says which of them a timestamp authority "
        "vouches for and which only this page's history does.")
    add("")
    add("## At a glance")
    add("")
    add("| What the repository says | What was measured | Where it stands |")
    add("|---|---|---|")
    if cal:
        ap, cl = cal["all_planted"], cal["clean"]
        add(f"| A model reviewer can stop a bad sentence and leaves sound ones alone | {ap['caught']:,} of "
            f"{ap['reviewed']:,} planted errors stopped; {cl['false_alarms']} of {cl['reviewed']} sound findings "
            "stopped | Measured once, on errors that are easy to see. Section 1 |")
    else:
        add("| A model reviewer can stop a bad sentence and leaves sound ones alone | Not measured yet | Section 1 |")
    add(f"| The whole chain runs on invented data and its numbers can be reproduced | {fx['record']['samples']:,} "
        f"invented samples at {fx['record']['points']} invented points, compared with a fresh run by a test | "
        "Holds while CI is green. Section 2 |")
    if real:
        f = real["forecasts"]
        add(f"| Forecasts are written down before the day they refer to | {_n(f['sealed'], 'forecast', 'forecasts')} "
            f"sealed, {f['scored']} scored | They do not count toward the pass rule yet. Section 4 |")
        tokens = _n(real['proof_log'][-1]['timestamp_tokens'], 'timestamp token', 'timestamp tokens')
        add(f"| What was computed cannot be changed afterwards without it showing | "
            f"{_n(len(real['proof_log']), 'day', 'days')} sealed, the latest with {tokens} | The daily public anchor "
            "is switched off. Section 4 |")
    else:
        add("| Forecasts are written down before the day they refer to | No sealed day on record here | Section 4 |")
    res = (real or {}).get("results") or {}
    if res.get("backtest"):
        rb = res["backtest"]
        m = rb["margin"]
        side = "ahead of" if m["diff_bp"] >= 0 else "behind"
        add(f"| A model forecasts better than simple rules | On past years of the real record the pre-registered "
            f"model is {side} the strongest simple rule by {abs(m['diff_bp']) / 100:.1f} points of recall (95% "
            f"interval {m['lo_bp'] / 100:+.1f} to {m['hi_bp'] / 100:+.1f}); the pass rule asks for "
            f"{rb['pass_rule_margin_bp'] / 100:.0f} | {'Clears' if rb['clears_bar'] else 'Does not clear'} the bar. "
            "Preliminary, and not the sealed experiment. Section 3 |")
    else:
        add("| A model forecasts better than simple rules | Nothing on real data is shown here | No claim is made. "
            "Section 5 |")
    if res.get("reviews"):
        r0 = res["reviews"][0]
        add(f"| Every finding is read by a reviewer before anyone sees it | {sum(r0[s] for s in REVIEW_STATES)} "
            f"findings from the real record: {r0['published']} kept, {r0['downgraded']} downgraded to a lead, "
            f"{r0['needs_human']} held for a person, {r0['blocked']} blocked | Preliminary. Nobody has checked the "
            "decisions. Section 3 |")
    add("")

    # ----- 1
    add("## 1. The reviewer, measured with planted errors")
    add("")
    if not cal:
        add("No calibration run is on record. `packages/oversight` holds the harness.")
        add("")
    else:
        ap, cl = cal["all_planted"], cal["clean"]
        add("The reviewer reads each finding as a member of the public would and may keep it, downgrade it or block "
            "it. To know how often it lets a bad sentence through, the harness writes findings about an invented "
            "city, plants one known design error in each, and counts what the reviewer does. Sound findings go "
            "through the same way, to count false alarms. A case is caught when the reviewer's own answer is "
            "anything other than \"publish\", before any rule in code is applied.")
        add("")
        add(f"- Reviewer: `{cal['reviewer']}`, effort `{cal['effort']}`, instructions with SHA-256 "
            f"`{cal['prompt_hash']}`.")
        add(f"- Run: {cal['started_at']} to {cal['finished_at']}, seed `{cal['seed']}`, {cal['calls_this_run']:,} "
            f"calls, {_usd(cal['cost_this_run_usd_micro'])}.")
        add(f"- Release rule, fixed before the run: at least {cal['release_rule']['min_n']} planted cases per class "
            f"and at least {cal['release_rule']['min_caught']} of them caught.")
        add("")
        add("| Planted error | Cases | Caught | Missed | Miss rate, 95% upper bound | Code would have stopped it anyway | Meets the rule |")
        add("|---|---|---|---|---|---|---|")
        for name, c in cal["classes"].items():
            add(f"| `{name}` | {c['reviewed']} | {c['caught']} | {c['missed']} | {_bp(c['miss']['hi_bp'])} | "
                f"{c['stopped_by_code_anyway']} | {'yes' if c['meets_release_rule'] else 'no'} |")
        add(f"| **All planted** | **{ap['reviewed']}** | **{ap['caught']}** | **{ap['missed']}** | "
            f"**{_bp(ap['miss']['hi_bp'])}** | | |")
        add("")
        add(f"Sound findings: {cl['false_alarms']} of {cl['reviewed']} stopped (95% upper bound "
            f"{_bp(cl['false_alarm']['hi_bp'])}).")
        add("")
        add("What this does not show:")
        add("")
        add("- The planted errors are blatant, and they were written by this project. A subtle error, or one of a "
            "kind nobody thought to plant, is not measured.")
        add("- The cases are invented and say so. A model may treat an obvious test differently from a real "
            "finding.")
        add("- It is one model version, one set of instructions, one effort level and one seed. A change to any of "
            "them needs a new run. Nothing checks that for you: compare the model and the hash above with the "
            "ones in `packages/oversight`.")
        add("- Zero misses in a class of 60 still leaves room for a miss rate of up to "
            f"{_bp(next(iter(cal['classes'].values()))['miss']['hi_bp'])} in that class.")
        add("- In some classes code stops part of the cases whatever the reviewer answers. The column shows how "
            "many, so the two safeguards are not counted as one.")
        add("")
        add(f"Source: the harness's summary, SHA-256 `{cal['source_sha256']}`. To run it again: "
            "[`packages/oversight`](../../packages/oversight/README.md). It needs a key and costs about what the "
            "run above cost.")
        add("")

    # ----- 2
    rec = fx["record"]
    add("## 2. The whole chain on the invented fixture")
    add("")
    add(f"The fixture is {rec['samples']:,} made-up samples at {rec['points']} made-up points, from {rec['first_day']} "
        f"to {rec['data_through']}. These numbers say nothing about any water. They show that the data contract, "
        "the audit, the simple rules, the models and the rain experiment compute, and that the result can be "
        "reproduced: a test runs the chain again, on the machine that writes this page and on the CI runner, and "
        "fails if this section differs from what it gets.")
    add("")
    add(f"Backtest: fit on {bt['train_years'][0]} to {bt['train_years'][1]} ({bt['n_train']:,} samples), tested on "
        f"{bt['test_years'][0]} to {bt['test_years'][1]} ({bt['n_test']:,}). Target: {bt['target']}. In the test "
        f"years {_pct(bt['exceedances'])} of the samples exceed. Every predictor raises the same number of alerts, "
        f"{bt['alerts']['k']:,}, which is {bt['matched_at']}.")
    add("")
    add("| Predictor | Kind | Known in advance | Recall | Margin over the strongest simple rule, in points (95% interval) |")
    add("|---|---|---|---|---|")
    for p in bt["predictors"]:
        mark = " (pre-registered)" if p["id"] == bt["preregistered_model"] else ""
        mark = " (strongest simple rule)" if p["id"] == bt["strongest_simple_rule"] else mark
        add(f"| `{p['id']}`{mark} | {p['kind']} | {'yes' if p['known_in_advance'] else 'no'} | {_pct(p['recall'])} | "
            f"{_points(p['margin_over_strongest'])} |")
    add("")
    need = bt["pass_rule_margin_bp"] / 100
    m = model["margin_over_strongest"]
    verdict = ("clears" if m["diff_bp"] >= bt["pass_rule_margin_bp"] and m["lo_bp"] > 0 else "does not clear")
    add(f"The pass rule asks the pre-registered model for at least {need:.0f} points of recall over the strongest "
        f"simple rule, with the lower bound above zero. On the fixture it gets {_points(m)} against "
        f"`{strongest['id']}`, so it {verdict} the bar. The fixture was not built to make it pass.")
    add("")
    rain = fx["rain"]
    add(f"Rain experiment, on invented rain: the sampler's note adds {_points(rain['note_gain'])} points of recall; "
        f"rain including the sampling day adds {_points(rain['sameday_gain'])}; rain up to the day before adds "
        f"{_points(rain['advance_gain'])}. Does the rain record recover what the note adds? Same day: "
        f"{rain['answer_sameday']}. In advance: {rain['answer_advance']}.")
    add("")
    fd = fx["findings"]
    kinds = ", ".join(f"{n} `{k}`" for k, n in fd["by_type"].items())
    add(f"Findings handed to the reviewer: {fd['count']} ({kinds}), of which {fd['requires_human']} are marked for "
        "a person whatever the reviewer says.")
    add("")
    add(f"Intervals use {fx['resamples']} resamples, enough to exercise the code and not to trust a bound. A margin "
        "is the mean over the resamples, and in each one the strongest simple rule is chosen again.")
    add("")
    fp = fx["fingerprints"]
    add("| Fingerprint (SHA-256) | |")
    add("|---|---|")
    add(f"| Pre-registration, [`pipeline/experiment/PREREGISTRATION.md`](../../pipeline/experiment/PREREGISTRATION.md) | `{fp['preregistration']}` |")
    add(f"| Frozen values | `{fp['frozen_values']}` |")
    add(f"| Model | `{fp['model']}` |")
    for name, digest in fp["files"].items():
        add(f"| `audit/{name}` | `{digest}` |")
    add("")
    add("To get the same files, run `cd pipeline && python3 -m aguas audit --synthetic --issued "
        f"{fx['issued']} --boot {fx['resamples']} --out /tmp/aguas-fixture` and hash what it writes under "
        "`/tmp/aguas-fixture/audit`.")
    add("")

    # ----- 3
    add("## 3. First results on the real record (preliminary)")
    add("")
    if not res:
        add("No result from a run on the real export is on record here.")
        add("")
    else:
        add(_disclaimer(res))
        add("")
        add(f"These are three measurements of this project's own tools, taken on the agency's public export with "
            f"data through {real['data_through']}. Everything else computed from that export stays off this page; "
            "section 5 has the list.")
        add("")
        dated = ("How far to trust the date: the backtest and the rain experiment are read from the audit files "
                 "hashed in section 4. No timestamp token covers those files, so the earliest date anyone can hold "
                 "these two results to is the date of the commit that put them here.")
        if any(r["sealed_day"] for r in res.get("reviews") or []):
            dated += (" A review marked as sealed in the last table is different: its decisions are records of a "
                      "sealed day.")
        add(dated)
        add("")

        add("### The pre-registered model against the simple rules")
        add("")
        rb = res.get("backtest")
        if not rb:
            add("The margin could not be computed on this run.")
            add("")
        else:
            m = rb["margin"]
            scored = real["forecasts"]["scored"]
            add("This is a backtest on past years, which the scoreboard calls development data. It is not the "
                "experiment. The pass rule is decided on forecasts sealed before the day they refer to, over a whole "
                "bathing season, and "
                + ("none of those has been scored so far." if not scored
                   else f"{scored:,} of those have been scored so far.")
                + " The pre-registration also says that the test years below were looked at while the design was "
                "written, and that nothing computed on them counts toward the pass rule.")
            add("")
            add("| | |")
            add("|---|---|")
            add(f"| Model | `{rb['model']}`, the one named in the pre-registration |")
            add(f"| Fit on | {rb['train_years'][0]} to {rb['train_years'][1]} |")
            add(f"| Tested on | {rb['test_years'][0]} to {rb['test_years'][1]} |")
            add(f"| Recall of the model minus recall of the strongest simple rule, at the same number of alerts: the "
                f"mean over {rb['resamples']:,} resamples of whole sampling weeks | {m['diff_bp'] / 100:+.1f} points |")
            add(f"| 95% interval of those resamples | {m['lo_bp'] / 100:+.1f} to {m['hi_bp'] / 100:+.1f} points |")
            add(f"| What the first criterion of the pass rule asks, of sealed forecasts | at least "
                f"{rb['pass_rule_margin_bp'] / 100:.0f} points, with the lower bound above zero |")
            verdict = "clears it" if rb["clears_bar"] else "does not clear it"
            add(f"| Held against that bar, on these years | **{verdict}** |")
            add("")
            add(_disclaimer(res))
            add("")
            add("Recall is the share of the samples over the limit that had an alert raised for them. The simple "
                "rules are the four named in the "
                "[pre-registration](../../pipeline/experiment/PREREGISTRATION.md). In each resample the margin is "
                "taken over whichever of them does best in that resample, at the number of alerts the official "
                "status raises in it.")
            add("")
            add("The table gives the margin and leaves out the two recall levels and the name of the rule that does "
                "best. The official status is one of the four rules, so a level or a name would say how the "
                "official status scores, and that is for the agency to read first. The counts of samples behind the "
                "margin are held as well: they would give the share of the city's samples that are over the limit. "
                "That makes this table an exception to rule 5 of the design note, which asks for a sample count "
                "next to every rate.")
            add("")

        add("### The rain experiment")
        add("")
        rr = res.get("rain")
        if not rr:
            add("The rain experiment was not run on this record.")
            add("")
        else:
            add("The sampler writes down whether it rained. A forecast cannot use that note, because it is written "
                "with the sample. The question: does a public rain record recover what the note adds to the model? "
                f"With the `{rr['product']}` reanalysis:")
            add("")
            add(f"- rain up to and including the sampling day: **{rr['answer_sameday']}**;")
            add(f"- rain up to the day before, which is all a forecast can use: **{rr['answer_advance']}**.")
            add("")
            add("\"Yes\" means three things together: the rain record adds recall, with the lower bound of its gain "
                "above zero; what the note still adds on top of it cannot be told from zero; and it recovers at "
                "least two thirds of what the note adds. \"Partly\" means it adds, and the note still adds more. "
                "\"No\" means it does not add. The rule is `rain_verdict` in "
                "[`pipeline/aguas/models.py`](../../pipeline/aguas/models.py). The sizes of the gains are not on "
                "this page yet. Development data, like the table above.")
            add("")

        add("### What the reviewer did with the findings")
        add("")
        if not res.get("reviews"):
            add("No review by a model is on record for this run.")
            add("")
        else:
            add("The audit writes findings: sentences about the record, each with its evidence. A model reads every "
                "one before anyone else does, and rules in code are applied to its answer. Section 1 measures that "
                "reviewer on planted errors. This is what it did with the findings from the real record.")
            add("")
            add("| Review written at | Sealed | Reviewer | Findings | Kept | Downgraded to a lead | Held for a person | Blocked | No verdict |")
            add("|---|---|---|---|---|---|---|---|---|")
            for r in res["reviews"]:
                where = f"yes, in the day {r['sealed_day']}" if r["sealed_day"] else "no"
                add(f"| {r['generated_at']} | {where} | `{r['reviewer']}` | {sum(r[s] for s in REVIEW_STATES)} | "
                    f"{r['published']} | {r['downgraded']} | {r['needs_human']} | {r['blocked']} | "
                    f"{r['review_unavailable']} |")
            add("")
            add(_disclaimer(res))
            add("")
            add("- **Kept**: the reviewer answered that the sentence is supported and no rule objected. The code "
                "calls this state `published`. Nothing has been published: no finding from the real record is on "
                "this page or anywhere public, kept or not.")
            add("- **Downgraded to a lead**: it may be shown only as something to look into, with the reason.")
            add("- **Held for a person**: not shown. Some kinds of finding always need a person, and the sign-off "
                "step is not built, so today they stay held.")
            add("- **Blocked**: not shown.")
            add("")
            if any(r["sealed_day"] for r in res["reviews"]):
                add("A sealed review is one whose decisions are the records under that day's `review` hash tree in "
                    "section 4, finding by finding.")
                add("")
            if any(not r["sealed_day"] for r in res["reviews"]):
                add("A review that is not sealed was written outside a sealed day, for instance after the audit was "
                    "run again. It read the findings of its own run, which need not be the same set as another "
                    "row's, and no timestamp covers it.")
                add("")
            add("These counts say what the reviewer did. They do not say it was right: nobody has compared its "
                "decisions with a person's.")
            add("")

    # ----- 4
    add("## 4. The run on the agency's export: fingerprints")
    add("")
    if not real:
        add("No run on the real export is on record here.")
        add("")
    else:
        f = real["forecasts"]
        add(f"The chain has been run on the public export, with data through {real['data_through']}. Two kinds of "
            "fingerprint of that run are on this page, and they are not equally strong.")
        add("")
        add("**Sealed and timestamped.** Each day the run closes a manifest: the hash of the day before and the "
            "root of one hash tree per kind of record (the samples read, the source snapshots, the forecasts and "
            "what the reviewer decided). A public authority then signs a standard RFC 3161 timestamp token over "
            "the manifest's hash, and the token is checked with OpenSSL. For these records someone other than "
            "this project vouches for the time.")
        add("")
        add("| Day | Manifest (SHA-256) | Timestamp tokens | Hash trees under it | Sealed at | Code |")
        add("|---|---|---|---|---|---|")
        for d in real["proof_log"]:
            add(f"| {d['day']} | `{d['manifest_sha256']}` | {d['timestamp_tokens']} | {', '.join(d['trees'])} | "
                f"{d['created_at']} | `{d['code'][4:11]}` |")
        add("")
        add("A token shows the manifest existed at that time. It does not show that no other manifest was written. "
            "That takes a public place where every day can be listed, which is prepared and switched off, and a "
            "hash shown on this page is not that place: the page is written after the day, by a command someone "
            "runs.")
        add("")
        add(f"Forecasts: {f['sealed']:,} sealed in {_n(f['batches'], 'batch', 'batches')}, {f['scored']} scored "
            f"against a published result. Do they count toward the pass rule? "
            f"{'Yes' if f['count_toward_pass_rule'] else 'No'}, for the reason above.")
        add("")
        add("**Hashed for this page only.** The files below are the audit as it stands on the machine that ran it "
            f"(issue time {real['generated_at']}). No timestamp token covers them. The earliest date anyone can "
            "hold them to is the date of the commit that put their hashes here. The audit can be run again after "
            "a day is sealed, for instance when a sentence is reworded, so these files may be later than the "
            "sealed records and need not match them one for one.")
        add("")
        add("| Fingerprint (SHA-256) | |")
        add("|---|---|")
        add(f"| Pre-registration | `{real['preregistration_sha256']}` |")
        add(f"| Frozen values (each point's stratum, the alert threshold) | `{real['frozen_values_sha256']}` |")
        add(f"| Model `{real['model']['name']}` version {real['model']['version']}, fit through "
            f"{real['model']['fit_through']} | `{real['model']['sha256']}` |")
        for name, digest in real["files_sha256"].items():
            add(f"| `{name}` | `{digest}` |")
        add("")

    # ----- 5
    add("## 5. Not on this page")
    add("")
    add("From the run on the real record:")
    add("")
    add("- The recall of the model and of each simple rule, and which simple rule does best. The official status "
        "is one of the rules, and how it scores is for the agency to read first.")
    add("- The counts of samples behind any percentage. They would give the share of the city's samples that are "
        "over the limit.")
    add("- The sizes of the gains in the rain experiment.")
    add("- The audit of the record, and the text of every finding.")
    add("- Any result for a named point.")
    add("")
    add("They are computed and kept, and section 4 holds the fingerprints of the files they are in. They are not "
        "public because nobody outside has read them yet.")
    add("")
    add("## How this page is kept")
    add("")
    add("- `python3 -m aguas evals` rewrites this file and `results.json`. Section 2 is computed on the spot. "
        "Sections 1, 3 and 4 are read from the files of the latest runs when they are on the machine, and kept as "
        "they are when they are not.")
    add("- `python3 -m aguas evals --check` fails when the page is behind the code. The pipeline's tests run the "
        "same check, so a change to the audit or the models cannot be merged with an old page.")
    add("- An older version of any number is in this folder's Git history.")
    add("")
    return "\n".join(L)


def write(out_dir: str, results: dict) -> None:
    os.makedirs(out_dir, exist_ok=True)
    text = dumps(results)
    with open(os.path.join(out_dir, "results.json"), "w", encoding="utf-8") as fh:
        fh.write(text)
    # the page is rendered from the file as written, so the two cannot disagree, down to the order of the rows
    with open(os.path.join(out_dir, "README.md"), "w", encoding="utf-8") as fh:
        fh.write(render(json.loads(text)))


def check(out_dir: str, boot: int | None = None) -> list[str]:
    """What is out of date in `out_dir`, as sentences. An empty list means the page is current."""
    path = os.path.join(out_dir, "results.json")
    if not os.path.exists(path):
        return [f"{path} does not exist"]
    results = _read(path)
    problems = []
    if results.get("real_run") is not None:
        try:
            check_real(results["real_run"])
        except ValueError as err:
            problems.append(str(err))
    if fixture_block(boot or results["fixture"]["resamples"]) != results["fixture"]:
        problems.append("the fixture block differs from a fresh run on the invented fixture")
    page = os.path.join(out_dir, "README.md")
    if not os.path.exists(page) or _text(page) != render(results):
        problems.append("README.md is not what results.json renders to")
    if _text(path) != dumps(results):
        problems.append("results.json is not written the way this command writes it")
    return problems
