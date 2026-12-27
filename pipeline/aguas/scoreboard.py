"""The scoreboard: sealed forecasts opened after the official result and graded next to simple rules.

Two sections, never mixed:

  development   the backtest of models.py. These years were looked at while the
                model was designed, so nothing here counts as a test.
  sealed        forecasts written before the day they refer to, scored only
                against results published afterwards.

One forecast counts per point and day: the latest one issued before the target
day began (local time). The rules of the experiment are in
pipeline/experiment/PREREGISTRATION.md.

numpy only.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date

import numpy as np

from . import contract as c
from . import forecast as fc
from . import models as m
from . import stats as st

SEASON_MONTHS = (11, 12, 1, 2, 3)
MIN_WEEKS_FOR_INTERVAL = 8
MIN_EXCEEDANCES_FOR_INTERVAL = 20
PASS_RECALL_MARGIN_BP = 500
PASS_BRIER_SKILL_BP = 500
MIN_LOW_TIER_FORECASTS = 200


def primary_forecasts(records: list[dict]) -> dict[tuple[str, str], dict]:
    """The one forecast that counts for each point and day."""
    best: dict[tuple[str, str], dict] = {}
    for r in records:
        if r.get("type") != "forecast":
            continue
        target = date.fromisoformat(r["target"])
        if fc.parse_issued(r["issued"]) >= fc.day_begins(target):
            continue                      # written when the day had begun: it does not count
        key = (r["point"], r["target"])
        if key not in best or r["issued"] > best[key]["issued"]:
            best[key] = r
    return best


def _outcomes(samples: list[c.Sample]) -> dict[tuple[str, str], c.Sample]:
    out: dict[tuple[str, str], c.Sample] = {}
    for s in samples:                      # sorted by point, day, time: the first sample of the day wins
        if s.value is not None and s.gt800 is not None:
            out.setdefault((s.point, s.day), s)
    return out


def _block(rows: list[tuple[dict, c.Sample]], frozen: dict, rng, B: int) -> dict:
    n = len(rows)
    if n == 0:
        return {"scored": 0}
    y = np.array([1.0 if s.gt800 else 0.0 for _, s in rows])
    y2 = np.array([1.0 if s.gt2000 else 0.0 for _, s in rows])
    P = {
        "official_status": np.array([1.0 if r["b_status"] else 0.0 for r, _ in rows]),
        "previous_sample": np.array([1.0 if r["b_prev"] else 0.0 for r, _ in rows]),
        "rate_updated": np.array([r["b_rate_pm"] / 1000.0 for r, _ in rows]),
        "rate_ewma": np.array([r["b_ewma_pm"] / 1000.0 for r, _ in rows]),
        "model": np.array([r["p800_pm"] / 1000.0 for r, _ in rows]),
    }
    off = P["official_status"]
    k = int(off.sum())
    pos = float(y.sum())
    out: dict = {"scored": n, "exceedances": st.rate(pos, n), "official_alerts": st.rate(k, n),
                 "first_target": min(r["target"] for r, _ in rows), "last_target": max(r["target"] for r, _ in rows),
                 "predictors": []}
    for name, p in P.items():
        hits = float((off * y).sum()) if name == "official_status" else st.hits_at_k(y, p, k)
        row = {"id": name, "alerts": k, "recall": st.rate(hits, pos), "precision": st.rate(hits, k)}
        if name in ("rate_updated", "rate_ewma", "model"):
            row["brier_micro"] = st.micro(st.brier(y, p))
        out["predictors"].append(row)
    own = np.array([1.0 if r["alert800"] else 0.0 for r, _ in rows])
    out["model_own_threshold"] = {"threshold_pm": frozen.get("threshold_pm"), "alerts": st.rate(own.sum(), n),
                                  "recall": st.rate((own * y).sum(), pos), "precision": st.rate((own * y).sum(), own.sum())}
    adv = (off == 1) | np.array([s.rain in ("Moderada", "Intensa") for _, s in rows])
    out["rain_advice"] = {"alerts": st.rate(adv.sum(), n), "recall": st.rate((adv * y).sum(), pos),
                          "precision": st.rate((adv * y).sum(), adv.sum()),
                          "note": "uses the rain note written with the sample, so it is not known in advance",
                          "model_at_same_alerts": st.rate(st.hits_at_k(y, P["model"], int(adv.sum())), pos)}
    b_ref = st.brier(y, P["rate_updated"])
    out["brier_skill_vs_rate_updated_bp"] = st.bp(1 - st.brier(y, P["model"]) / b_ref) if b_ref > 0 else None
    low = np.array([r["p800_pm"] < fc.SPEC["low_tier_below_pm"] for r, _ in rows])
    out["low_tier"] = {"below_pm": fc.SPEC["low_tier_below_pm"], "ceiling_bp": fc.SPEC["low_tier_ceiling_bp"],
                       "observed": st.rate(y[low].sum(), low.sum())}
    p2 = [r["p2000_pm"] for r, _ in rows]
    if all(v is not None for v in p2) and y2.sum() > 0:
        out["target_2000"] = {"exceedances": st.rate(y2.sum(), n),
                              "official_status": st.rate((off * y2).sum(), y2.sum()),
                              "model": st.rate(st.hits_at_k(y2, np.array(p2) / 1000.0, k), y2.sum())}

    # margin over the strongest named rule, resampling whole weeks
    base = ("official_status", "previous_sample", "rate_updated", "rate_ewma")
    rec = {b: (float((off * y).sum()) / pos if b == "official_status" else st.recall_at_k(y, P[b], k)) if pos and k else float("nan")
           for b in base}
    out["strongest_baseline"] = max(rec, key=lambda b: (rec[b], b)) if pos and k else None
    weeks = np.array([s.week for _, s in rows])
    uw = np.unique(weeks)
    out["margin_over_strongest_baseline"] = None
    if pos and k and len(uw) >= MIN_WEEKS_FOR_INTERVAL and pos >= MIN_EXCEEDANCES_FOR_INTERVAL:
        idx = {w: np.where(weeks == w)[0] for w in uw}
        diffs = []
        for _ in range(B):
            ii = np.concatenate([idx[w] for w in rng.choice(uw, len(uw))])
            yy, kk = y[ii], int(off[ii].sum())
            if yy.sum() == 0 or kk == 0:
                continue
            best = max(st.recall_at_k(yy, P[b][ii], kk) for b in base)
            diffs.append(st.recall_at_k(yy, P["model"][ii], kk) - best)
        if diffs:
            d = np.array(diffs)
            lo, hi = st.interval(d)
            point = st.recall_at_k(y, P["model"], k) - max(rec.values())
            out["margin_over_strongest_baseline"] = {"diff_bp": st.bp(point), "lo_bp": st.bp(lo), "hi_bp": st.bp(hi),
                                                     "weeks": int(len(uw)), "resamples": len(diffs)}
    return out


def _whole_season(rows: list[tuple[dict, c.Sample]]) -> bool:
    """True when the scored forecasts cover one bathing season from its first week to its last."""
    days = sorted(r["target"] for r, _ in rows)
    if not days:
        return False
    first, last = date.fromisoformat(days[0]), date.fromisoformat(days[-1])
    start_year = first.year if first.month >= 11 else first.year - 1
    return first <= date(start_year, 11, 7) and last >= date(start_year + 1, 3, 25)


def pass_rule(block: dict, whole_season: bool, anchored: bool) -> dict:
    """The rule written before the first forecast. `passed` stays null until a whole season is in."""
    margin = block.get("margin_over_strongest_baseline")
    skill = block.get("brier_skill_vs_rate_updated_bp")
    low = (block.get("low_tier") or {}).get("observed")
    crit = {
        "recall_margin": {"needs": f"at least {PASS_RECALL_MARGIN_BP} bp over the strongest named rule at the same alerts, "
                                   "lower 95% bound above zero",
                          "value": margin,
                          "met": None if not margin else bool(margin["diff_bp"] >= PASS_RECALL_MARGIN_BP and margin["lo_bp"] > 0)},
        "brier_skill": {"needs": f"at least {PASS_BRIER_SKILL_BP} bp over the point's updated rate", "value_bp": skill,
                        "met": None if skill is None else bool(skill >= PASS_BRIER_SKILL_BP)},
        "low_tier": {"needs": f"observed rate in the lowest tier under {fc.SPEC['low_tier_ceiling_bp']} bp, with at least "
                              f"{MIN_LOW_TIER_FORECASTS} forecasts in it", "value": low,
                     "met": None if not low or low["n"] < MIN_LOW_TIER_FORECASTS
                     else bool(low["k"] * 10000 < fc.SPEC["low_tier_ceiling_bp"] * low["n"])},
    }
    mets = [v["met"] for v in crit.values()]
    ready = whole_season and anchored and all(v is not None for v in mets)
    return {"criteria": crit, "whole_season": whole_season, "anchored": anchored,
            "passed": bool(all(mets)) if ready else None,
            "why_not_decided": None if ready else
            "no whole bathing season of anchored forecasts has been scored yet" if not (whole_season and anchored)
            else "too few scored forecasts for one of the criteria"}


def score_sealed(records: list[dict], samples: list[c.Sample], frozen: dict, *, B: int = 1000,
                 seed: int = 20261226, anchored: bool = False) -> dict:
    """Score every sealed forecast whose official result has been published since."""
    rng = np.random.default_rng(seed + 2)
    prim = primary_forecasts(records)
    outcomes = _outcomes(samples)
    rows = [(r, outcomes[key]) for key, r in sorted(prim.items()) if key in outcomes]
    season = [(r, s) for r, s in rows if int(r["target"][5:7]) in SEASON_MONTHS]
    main = [(r, s) for r, s in season if r["stratum"] != "chronic"]
    out = {
        "sealed": True,
        "label_pt": "Previsões lacradas antes do dia a que se referem e abertas depois do resultado oficial.",
        "forecasts": len([r for r in records if r.get("type") == "forecast"]),
        "point_days": len(prim), "scored": len(rows),
        "issued": sorted({r["issued"] for r in records if r.get("type") == "forecast"})[-5:],
        "batches": len({r["issued"] for r in records if r.get("type") == "forecast"}),
        "frozen_sha256": frozen.get("sha256"),
        "gate": {"counts": anchored,
                 "why": None if anchored else "the enumerable anchor of the proof log is not switched on; forecasts logged "
                                              "before it do not count toward the pass rule"},
        "all": _block(rows, frozen, rng, B),
        "season": _block(season, frozen, rng, B),
        "primary": _block(main, frozen, rng, B),
        "primary_set": "November to March, points outside the chronic stratum",
        "strata": {s: _block([(r, o) for r, o in season if r["stratum"] == s], frozen, rng, B) for s in m.STRATA},
    }
    out["pass_rule"] = pass_rule(out["primary"], _whole_season(main), anchored)
    by_h = defaultdict(int)
    for r, _ in rows:
        by_h[r["horizon"]] += 1
    out["scored_by_horizon"] = {str(h): n for h, n in sorted(by_h.items())}
    return out


def build(development: dict, sealed: dict, *, synthetic: bool, generated_at: str, data_through: str,
          prereg_sha256: str) -> dict:
    return {"schema": 1, "synthetic": synthetic, "generated_at": generated_at, "data_through": data_through,
            "preregistration_sha256": prereg_sha256, "development": development, "sealed": sealed}
