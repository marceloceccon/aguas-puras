"""Sealed forecasts: one per point and day, written before the day begins.

A forecast here predicts one thing: the probability that the agency's next
sample at a point, if taken on the target day, exceeds 800 E. coli per 100 mL
(and the same for 2,000). It is not advice and it is not shown to the public
ahead of time. It exists to be scored later against simple rules.

What makes a forecast checkable:

- the record holds integers and strings only, so it hashes the same everywhere;
- `model` is the hash of the coefficients it was computed with, rounded to
  millionths, and `inputs` is the hash of the feature values, rounded the same
  way. Anyone holding the model file can recompute the probability exactly;
- the day's records go into the proof log's manifest, which is timestamped.
  Whether a forecast counts is decided there, not here.

The model is the plain logistic regression of models.py with the inputs known
in advance. It is refitted at each issue on every sample published so far. The
things that must not move during the experiment (the strata, the alert
threshold, the tier bound) are computed once and kept in a frozen file.

numpy only.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
from datetime import date, datetime, time, timedelta, timezone

import numpy as np

from . import contract as c
from . import models as m
from . import stats as st

SPEC = {
    "name": "logit_advance_updated", "version": 1,
    "features": m.HIST_FEATURES, "l2": 1, "shrink": m.SHRINK, "min_history": m.MIN_HISTORY,
    "clean_below_pm": st.pm(m.CLEAN_BELOW), "chronic_from_pm": st.pm(m.CHRONIC_FROM),
    "low_tier_below_pm": 50, "low_tier_ceiling_bp": 500,
    "rounding": "coefficients and features to millionths; probabilities to per mille",
}
HORIZON_DAYS = 7
ACTIVE_WITHIN_DAYS = 400     # a point that has not been sampled for this long gets no forecast
UTC = timezone.utc


def canonical(obj) -> bytes:
    """The byte form that gets hashed: sorted keys, no spaces, UTF-8."""
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def sha(obj) -> str:
    return "sha256:" + hashlib.sha256(canonical(obj)).hexdigest()


def parse_issued(issued: str) -> datetime:
    return datetime.strptime(issued, "%Y-%m-%dT%H:%MZ").replace(tzinfo=UTC)


def local_day(issued: str) -> date:
    return parse_issued(issued).astimezone(c.TZ).date()


def day_begins(target: date) -> datetime:
    return datetime.combine(target, time(0, 0), tzinfo=c.TZ)


def _known(samples: list[c.Sample], through: date) -> list[c.Sample]:
    key = through.isoformat()
    return [s for s in samples if s.day <= key]


def fit_live(samples: list[c.Sample], through: date) -> dict:
    """Fit on everything published up to `through`. Returns the model as integers."""
    rows = _known(samples, through)
    after = through + timedelta(days=1)
    prior = m.prior_rate(rows, after)
    fr = m.build_frame(rows, split=after, prior=prior)
    X, y, y2 = fr.col.get("fh2"), fr.col["y"], fr.col["y2"]
    model = {"spec": SPEC, "fit_through": through.isoformat(), "n_fit": int(len(y)), "prior_micro": st.micro(prior),
             "w800_micro": None, "w2000_micro": None}
    if len(y) and 0 < y.sum() < len(y):
        model["w800_micro"] = [st.micro(w) for w in st.fit_logit(X, y)]
    if len(y) and 0 < y2.sum() < len(y2):
        model["w2000_micro"] = [st.micro(w) for w in st.fit_logit(X, y2)]
    model["sha256"] = sha({k: v for k, v in model.items()})
    return model


def _prob(w_micro: list[int] | None, x_micro: list[int]) -> float | None:
    if w_micro is None:
        return None
    z = w_micro[0] / 1e6 + sum(w * x for w, x in zip(w_micro[1:], x_micro)) / 1e12
    return 1.0 / (1.0 + math.exp(-z))


def _point_state(v: list[c.Sample], prior: float) -> dict:
    ys = [1.0 if s.gt800 else 0.0 for s in v]
    ew = prior
    for y in ys:
        ew = 0.9 * ew + 0.1 * y
    return {"updated": (sum(ys) + prior * m.SHRINK) / (len(ys) + m.SHRINK), "ewma": ew}


def freeze(samples: list[c.Sample], *, issued: str) -> dict:
    """The values the experiment fixes once: strata, the alert threshold, the tier bound."""
    through = min(local_day(issued), date.fromisoformat(max(s.day for s in samples)))
    rows = _known(samples, through)
    model = fit_live(samples, through)
    prior = model["prior_micro"] / 1e6
    after = through + timedelta(days=1)
    fr = m.build_frame(rows, split=after, prior=prior)
    threshold = None
    if model["w800_micro"] is not None and len(fr.rows):
        w = np.array(model["w800_micro"]) / 1e6
        p = st.predict_logit(w, np.round(fr.col["fh2"] * 1e6) / 1e6)
        share = float(fr.col["off"].mean())
        threshold = st.pm(float(np.quantile(p, 1 - share)))
    rates = {pid: _point_state(v, prior)["updated"] for pid, v in sorted(m.by_point(rows).items())}
    out = {"schema": 1, "frozen_at": issued, "data_through": through.isoformat(), "spec": SPEC, "spec_sha256": sha(SPEC),
           "prior_micro": model["prior_micro"], "threshold_pm": threshold,
           "threshold_rule": "the share of fitted probabilities above it equals the share of samples taken under an unfit status",
           "strata": {pid: m.stratum_of(r) for pid, r in rates.items()},
           "stratum_rate_pm": {pid: st.pm(r) for pid, r in rates.items()}}
    out["sha256"] = sha(out)
    return out


def load_or_freeze(path: str, samples: list[c.Sample], *, issued: str, refreeze: bool = False) -> tuple[dict, bool]:
    """Read the frozen file, or write it on the first run. It is never overwritten silently."""
    if os.path.exists(path) and not refreeze:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh), False
    frozen = freeze(samples, issued=issued)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(frozen, fh, ensure_ascii=False, indent=1, sort_keys=True)
    return frozen, True


def make(samples: list[c.Sample], *, issued: str, frozen: dict, horizon: int = HORIZON_DAYS) -> tuple[list[dict], dict]:
    """Forecast records for the `horizon` days after the issue day, and the model they came from.

    Only samples dated up to the issue day (local time) are used.
    """
    today = local_day(issued)
    rows = _known(samples, today)
    if not rows:
        return [], {}
    through = date.fromisoformat(max(s.day for s in rows))
    model = fit_live(rows, through)
    prior = model["prior_micro"] / 1e6
    records = []
    for pid, v in sorted(m.by_point(rows).items()):
        last = date.fromisoformat(v[-1].day)
        if (today - last).days > ACTIVE_WITHIN_DAYS:
            continue
        state = _point_state(v, prior)
        prev, last5 = v[-1], v[-5:]
        enough = len(v) >= m.MIN_HISTORY and model["w800_micro"] is not None
        for h in range(1, horizon + 1):
            target = today + timedelta(days=h)
            if enough:
                x = [st.micro(f) for f in m.history_features(state["updated"], prev, last5, target)]
                p800, p2000 = _prob(model["w800_micro"], x), _prob(model["w2000_micro"], x)
            else:                      # too little history for the model: the point's rate stands in
                x, p800, p2000 = [], state["updated"], None
            p800_pm = st.pm(p800)
            records.append({
                "type": "forecast", "point": pid, "target": target.isoformat(), "issued": issued, "horizon": h,
                "through": through.isoformat(), "model": model["sha256"],
                "inputs": sha({"point": pid, "target": target.isoformat(), "through": through.isoformat(), "x_micro": x}),
                "fallback": not enough,
                "p800_pm": p800_pm, "p2000_pm": None if p2000 is None else st.pm(p2000),
                "alert800": bool(frozen.get("threshold_pm") is not None and p800_pm >= frozen["threshold_pm"]),
                "b_status": prev.status == "impropria", "b_prev": bool(prev.gt800),
                "b_rate_pm": st.pm(state["updated"]), "b_ewma_pm": st.pm(state["ewma"]),
                # a point first sampled after the freeze is intermittent until the next version (pre-registration, 4)
                "stratum": frozen.get("strata", {}).get(pid, "intermittent"),
            })
    return records, model


def seal(records: list[dict], sealed_dir: str) -> str:
    """Keep the day's batch in the append-only store. A batch that exists is never replaced."""
    if not records:
        return ""
    name = records[0]["issued"].replace(":", "").replace("-", "") + ".jsonl"
    path = os.path.join(sealed_dir, name)
    body = b"".join(canonical(r) + b"\n" for r in records)
    if os.path.exists(path):
        with open(path, "rb") as fh:
            if fh.read() != body:
                raise RuntimeError(f"{name} is already sealed with different content; a sealed batch is never replaced")
        return path
    os.makedirs(sealed_dir, exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(body)
    return path


def read_sealed(sealed_dir: str) -> list[dict]:
    out = []
    if not os.path.isdir(sealed_dir):
        return out
    for name in sorted(os.listdir(sealed_dir)):
        if name.endswith(".jsonl"):
            with open(os.path.join(sealed_dir, name), encoding="utf-8") as fh:
                out.extend(json.loads(line) for line in fh if line.strip())
    return out
