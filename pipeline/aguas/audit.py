"""The audit: what the public record shows, each lead next to the analysis that tries to break it.

Nothing here is a finding about the water until the laboratory eras are
confirmed by the agency and a scientist has read it. The functions return
counts, never conclusions: a rate is a pair {k, n}, an interval is in basis
points, and every comparison that crosses a laboratory era says so.

  rule_reproduction   how well the five-sample rule of CONAMA 274/2000
                      reproduces the published status, under both readings of 800
  panel / periods     the city's rate on a fixed panel of points, because the set
                      of points grew and the newer points differ from the old ones
  point_changes       each point's rate in two periods, resampling sampling days
  after_fit_status    how often the next sample exceeded after a "própria" status
  rain_notes          exceedance by the sampler's rain note, clustered by day
  eras / method_shifts  where the values change character
  source_revision     rows the source changed after publishing them

numpy is used for the resampling only.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, timedelta

import numpy as np

from . import contract as c
from . import models as m
from . import stats as st

PERIOD_A = (2003, 2010)
PERIOD_B = (2019, 2026)
SEASON_MONTHS = (11, 12, 1, 2, 3)
MIN_PERIOD_SAMPLES = 30
SCREEN_DIFF = 0.15           # a point is a lead when its rate moved by more than this...
SCREEN_SE = 3.0              # ...and by more than this many naive standard errors


def label(period: tuple[int, int]) -> str:
    return f"{period[0]}–{period[1]}"


def usable(samples: list[c.Sample]) -> list[c.Sample]:
    return [s for s in samples if s.value is not None and s.gt800 is not None]


def _year(s: c.Sample) -> int:
    return int(s.day[:4])


def _in(s: c.Sample, period: tuple[int, int]) -> bool:
    return period[0] <= _year(s) <= period[1]


def _rate(rows: list[c.Sample], attr: str = "gt800") -> dict:
    return st.rate(sum(1 for s in rows if getattr(s, attr)), len(rows))


# ---------------------------------------------------------------- the five-sample rule

def rule_reproduction(samples: list[c.Sample], *, start: int = 4, test_from: date = m.SPLIT) -> dict:
    """Published status against the rule: unfit when more than one of the last five
    samples exceeds 800, or when the latest exceeds 2,000.

    `start` is the index of the first sample judged at each point: 4 is the first
    sample that has four before it.
    """
    ok = {"gt800": 0, "ge800": 0}
    n = 0
    mism = Counter()
    unfit = unfit_own_ok = unfit_t = unfit_own_ok_t = 0
    spans = {"season": [], "off_season": []}
    for v in m.by_point(samples).values():
        for i in range(start, len(v)):
            cur = v[i]
            if cur.status not in ("propria", "impropria"):
                continue
            published_unfit = cur.status == "impropria"
            last5 = v[i - 4:i + 1]
            n += 1
            rule = {a: sum(1 for r in last5 if getattr(r, a)) > 1 or bool(cur.gt2000) for a in ("gt800", "ge800")}
            for a in rule:
                ok[a] += rule[a] == published_unfit
            season = "season" if int(cur.day[5:7]) in SEASON_MONTHS else "off_season"
            spans[season].append((date.fromisoformat(cur.day) - date.fromisoformat(last5[0].day)).days)
            if rule["gt800"] != published_unfit:
                mism[("rule_unfit_published_fit" if rule["gt800"] else "rule_fit_published_unfit", season)] += 1
            if published_unfit:
                unfit += 1
                unfit_own_ok += not cur.gt800
                if date.fromisoformat(cur.day) >= test_from:
                    unfit_t += 1
                    unfit_own_ok_t += not cur.gt800

    def span(a):
        if not a:
            return None
        arr = np.array(a)
        return {"n": len(a), "median": int(round(float(np.median(arr)))), "p90": int(round(float(np.percentile(arr, 90)))),
                "max": int(arr.max()), "over_35_days": st.rate((arr > 35).sum(), len(a)),
                "over_90_days": st.rate((arr > 90).sum(), len(a))}
    return {
        "rule_pt": "Imprópria quando mais de uma das cinco últimas coletas passa de 800, ou quando a última passa de 2.000",
        "window": 5, "first_index": start,
        "gt800": st.rate(ok["gt800"], n), "ge800": st.rate(ok["ge800"], n),
        "mismatch": {k: {s: mism[(k, s)] for s in ("season", "off_season")}
                     for k in ("rule_unfit_published_fit", "rule_fit_published_unfit")},
        "unfit_with_own_sample_within_limit": st.rate(unfit_own_ok, unfit),
        "unfit_with_own_sample_within_limit_test_years": st.rate(unfit_own_ok_t, unfit_t),
        "span_days": {k: span(v) for k, v in spans.items()},
    }


# ---------------------------------------------------------------- the panel

def record_years(samples: list[c.Sample]) -> list[int]:
    return sorted({_year(s) for s in samples})


def fixed_panel(samples: list[c.Sample]) -> list[str]:
    """Points sampled in every year the record holds."""
    years = set(record_years(samples))
    seen: dict[str, set[int]] = defaultdict(set)
    for s in samples:
        seen[s.point].add(_year(s))
    return sorted(p for p, ys in seen.items() if ys >= years)


def _halves(rows: list[c.Sample]) -> tuple[list[c.Sample], list[c.Sample]]:
    """Split by the midpoint date of the span the rows cover."""
    if not rows:
        return [], []
    days = sorted(date.fromisoformat(s.day).toordinal() for s in rows)
    mid = (days[0] + days[-1]) / 2.0
    return ([s for s in rows if date.fromisoformat(s.day).toordinal() <= mid],
            [s for s in rows if date.fromisoformat(s.day).toordinal() > mid])


def _diff(rows_a, rows_b, rng, B, attr="gt800") -> dict:
    return st.diff_interval_by_day([s.day for s in rows_a], [bool(getattr(s, attr)) for s in rows_a],
                                   [s.day for s in rows_b], [bool(getattr(s, attr)) for s in rows_b], rng, B)


def direction(d: dict) -> str:
    """"up", "down" or "flat": flat when the day-clustered interval includes no change."""
    if d["diff_bp"] is None or d["lo_bp"] is None:
        return "flat"
    if d["lo_bp"] > 0:
        return "up"
    if d["hi_bp"] < 0:
        return "down"
    return "flat"


def era_split(rows: list[c.Sample], rng, B: int) -> dict:
    """The same comparison inside each laboratory era: first half of the era against its second half.

    A difference that shows only across an era boundary may be the method, not
    the water. One that shows inside an era cannot be the method.
    """
    out = {}
    for era in (1, 2, 3):
        er = [s for s in rows if s.era == era]
        h1, h2 = _halves(er)
        if len(h1) < MIN_PERIOD_SAMPLES or len(h2) < MIN_PERIOD_SAMPLES:
            continue
        out[f"era{era}_first_half"] = _rate(h1)
        out[f"era{era}_second_half"] = _rate(h2)
        d = _diff(h1, h2, rng, B)
        out[f"era{era}_diff"] = {k: d[k] for k in ("diff_bp", "lo_bp", "hi_bp")}
    return out


def era_split_holds(split: dict, claim_direction: str) -> bool | None:
    """Does the within-era evidence agree with the claim?

    For "up" or "down": some era shows a change the same way, with an interval
    that excludes zero. For "flat": no era shows such a change.
    """
    dirs = [direction(v) for k, v in split.items() if k.endswith("_diff")]
    if not dirs:
        return None
    if claim_direction == "flat":
        return all(d == "flat" for d in dirs)
    return claim_direction in dirs


def city_periods(samples: list[c.Sample], panel: list[str], rng, B: int) -> dict:
    rows = usable(samples)
    pset = set(panel)
    years = record_years(samples)
    blocks = []
    for period in (PERIOD_A, PERIOD_B):
        allp = [s for s in rows if _in(s, period)]
        fix = [s for s in allp if s.point in pset]
        blocks.append({"label": label(period), "years": list(period),
                       "fixed": _rate(fix), "fixed_ge800": _rate(fix, "ge800"),
                       "all": _rate(allp), "all_ge800": _rate(allp, "ge800"),
                       "points_all": len({s.point for s in allp})})
    A = [s for s in rows if _in(s, PERIOD_A)]
    Bp = [s for s in rows if _in(s, PERIOD_B)]
    fa, fb = [s for s in A if s.point in pset], [s for s in Bp if s.point in pset]
    diff = {"fixed": _diff(fa, fb, rng, B), "fixed_ge800": _diff(fa, fb, rng, B, "ge800"), "all": _diff(A, Bp, rng, B)}
    fixed_rows = [s for s in rows if s.point in pset]
    by_year = []
    for y in years:
        ya = [s for s in rows if _year(s) == y]
        by_year.append({"year": y, "all": _rate(ya), "fixed": _rate([s for s in ya if s.point in pset]),
                        "points": len({s.point for s in ya})})
    by_era = []
    for era in (1, 2, 3):
        ea = [s for s in rows if s.era == era]
        ef = [s for s in ea if s.point in pset]
        if ea:
            by_era.append({"era": era, "all": _rate(ea), "all_ge800": _rate(ea, "ge800"),
                           "fixed": _rate(ef), "fixed_ge800": _rate(ef, "ge800")})
    return {"points": len(panel), "panel_rule": "points sampled in every year of the record",
            "record_years": [years[0], years[-1]] if years else [], "periods": blocks, "diff": diff,
            "direction": direction(diff["fixed"]), "era_split": era_split(fixed_rows, rng, B),
            "by_year": by_year, "by_era": by_era,
            "points_first_seen": dict(sorted(Counter(
                min(_year(s) for s in v) for v in m.by_point(samples).values()).items()))}


def point_changes(samples: list[c.Sample], panel: list[str], rng, B: int) -> list[dict]:
    """Each point's rate in the two periods. `screen` marks the leads worth a sentence."""
    pset = set(panel)
    out = []
    for pid, v in sorted(m.by_point(samples).items()):
        a = [s for s in v if _in(s, PERIOD_A)]
        b = [s for s in v if _in(s, PERIOD_B)]
        if len(a) < MIN_PERIOD_SAMPLES or len(b) < MIN_PERIOD_SAMPLES:
            continue
        ra, rb = _rate(a), _rate(b)
        pa, pb = st.frac(ra), st.frac(rb)
        se = (pa * (1 - pa) / ra["n"] + pb * (1 - pb) / rb["n"]) ** 0.5
        d = _diff(a, b, rng, B)
        out.append({"point": pid, "panel": pid in pset, "a": ra, "b": rb,
                    "a_ge800": _rate(a, "ge800"), "b_ge800": _rate(b, "ge800"),
                    "diff_bp": d["diff_bp"], "lo_bp": d["lo_bp"], "hi_bp": d["hi_bp"],
                    "direction": direction(d),
                    "screen": bool(abs(pb - pa) > SCREEN_DIFF and abs(pb - pa) > SCREEN_SE * se)})
    return out


# ---------------------------------------------------------------- what the status leaves out

def after_fit_status(samples: list[c.Sample]) -> dict:
    """The next sample at a point after a sample whose published status was "própria"."""
    n = k8 = k20 = 0
    for v in m.by_point(samples).values():
        for a, b in zip(v, v[1:]):
            if a.status == "propria":
                n += 1
                k8 += bool(b.gt800)
                k20 += bool(b.gt2000)
    return {"gt800": st.rate(k8, n), "gt2000": st.rate(k20, n)}


def strata_tables(bt: m.Backtest) -> dict:
    """Test years, strata fixed on the training years: after a fit status, and what the status catches."""
    out = {"after_fit_status": {}, "status_catch": {}}
    if len(bt.y) == 0:
        return out
    for s in ("all",) + m.STRATA:
        mk = bt.mask(s)
        fit = mk & (bt.fit == 1)
        out["after_fit_status"][s] = {"gt800": st.rate(bt.y[fit].sum(), fit.sum()),
                                      "gt2000": st.rate(bt.y2[fit].sum(), fit.sum())}
        tp = (bt.off[mk] * bt.y[mk]).sum()
        out["status_catch"][s] = {
            "samples": st.rate(mk.sum(), len(bt.y)), "exceedances": st.rate(bt.y[mk].sum(), bt.y.sum()),
            "exceedance_rate": st.rate(bt.y[mk].sum(), mk.sum()),
            "alerts": st.rate(bt.off[mk].sum(), mk.sum()),
            "caught": st.rate(tp, bt.y[mk].sum()), "precision": st.rate(tp, bt.off[mk].sum())}
    return out


def rain_notes(samples: list[c.Sample], bt: m.Backtest, rng, B: int) -> dict:
    rows = usable(samples)
    whole = []
    for lvl in ("Ausente", "Fraca", "Moderada", "Intensa", ""):
        sub = [s for s in rows if s.rain == lvl]
        if sub:
            whole.append({"note": lvl or "(sem anotação)", "gt800": _rate(sub), "gt2000": _rate(sub, "gt2000"),
                          "days": len({s.day for s in sub})})
    strata = {}
    for sname in ("clean", "intermittent", "chronic"):
        blk = []
        if len(bt.y):
            mk = bt.mask(sname)
            for lvl, name in enumerate(("Ausente", "Fraca", "Moderada", "Intensa")):
                sel = mk & (bt.rain == lvl)
                if not sel.sum():
                    continue
                days = [str(int(d)) for d in bt.day[sel]]
                k, n = st.clusters(days, [bool(v) for v in bt.y[sel]])
                lo, hi = st.interval(st.cluster_rate_boot(k, n, rng, B))
                blk.append({"note": name, "gt800": st.rate(bt.y[sel].sum(), sel.sum()), "days": len(n),
                            "lo_bp": st.bp(lo), "hi_bp": st.bp(hi)})
        strata[sname] = blk
    return {"whole_record": whole, "test_years_by_stratum": strata,
            "interval": "95%, resampling sampling days", "note": "the note is written when the sample is taken"}


# ---------------------------------------------------------------- the calendar

def calendar(samples: list[c.Sample]) -> dict:
    wd = Counter(date.fromisoformat(s.day).weekday() for s in samples)
    hours = Counter(int(s.time[:2]) for s in samples if s.time)
    n = len(samples)
    by_month = Counter(int(s.day[5:7]) for s in samples)
    return {"weekday": [wd[i] for i in range(7)], "mon_to_wed": st.rate(wd[0] + wd[1] + wd[2], n),
            "weekend": st.rate(wd[5] + wd[6], n),
            "between_7_and_12": st.rate(sum(hours[h] for h in range(7, 12)), n),
            "no_time": n - sum(hours.values()), "by_month": [by_month[i] for i in range(1, 13)]}


# ---------------------------------------------------------------- laboratory eras

def eras(samples: list[c.Sample]) -> list[dict]:
    rows = usable(samples)
    bounds = {1: ("", (c.ERA2_START - timedelta(days=1)).isoformat()),
              2: (c.ERA2_START.isoformat(), (c.ERA3_START - timedelta(days=1)).isoformat()),
              3: (c.ERA3_START.isoformat(), "")}
    out = []
    for era in (1, 2, 3):
        er = [s for s in rows if s.era == era]
        if not er:
            continue
        per_year: dict[int, set[int]] = defaultdict(set)
        for s in er:
            per_year[_year(s)].add(s.value)
        vals = Counter(s.value for s in er)
        low = min(vals)
        mode = min(vals, key=lambda v: (-vals[v], v))
        out.append({"era": era, "from": bounds[era][0] or min(s.day for s in er), "to": bounds[era][1] or max(s.day for s in er),
                    "samples": len(er),
                    "distinct_values_by_year": [{"year": y, "distinct": len(v)} for y, v in sorted(per_year.items())],
                    "lowest_value": low, "at_lowest_value": st.rate(vals[low], len(er)),
                    "most_common_value": mode, "at_most_common_value": st.rate(vals[mode], len(er)),
                    "highest_value": max(vals),
                    "flags": dict(sorted(Counter(s.qualifier + str(s.value) for s in er if s.qualifier).items())),
                    "censoring": dict(sorted(Counter(s.cens or "none" for s in er).items())),
                    "exactly_800": sum(1 for s in er if s.value == 800 and not s.qualifier),
                    "gt800": _rate(er), "ge800": _rate(er, "ge800")})
    return out


def _window(rows: list[c.Sample]) -> dict:
    vals = Counter(s.value for s in rows)
    low = min(vals)
    mode = min(vals, key=lambda v: (-vals[v], v))
    return {"samples": len(rows), "distinct_values": len(vals), "lowest_value": low,
            "at_lowest_value": st.rate(vals[low], len(rows)),
            "most_common_value": mode, "at_most_common_value": st.rate(vals[mode], len(rows)),
            "flagged_below": st.rate(sum(1 for s in rows if s.qualifier in ("<", "<=")), len(rows)),
            "highest_value": max(vals), "gt800": _rate(rows)}


def _span(lo: date, hi: date, first: date, last: date) -> dict:
    """What the record holds of the window [lo, hi). A window that the record does not cover from end to end is
    not twelve months, and a sentence about it must not say so."""
    a, b = max(lo, first), min(hi - timedelta(days=1), last)
    return {"from": a.isoformat(), "to": b.isoformat(), "days": (b - a).days + 1,
            "complete": first <= lo and last >= hi - timedelta(days=1)}


def method_shifts(samples: list[c.Sample]) -> list[dict]:
    """The twelve months before and after each date where the contract places a change of method, or as much of
    them as the record holds: each side says which days it covers and whether that is the whole window."""
    rows = usable(samples)
    days = [date.fromisoformat(s.day) for s in rows]
    out = []
    if not days:
        return out
    first, last = min(days), max(days)
    year = timedelta(days=365)
    for name, d in (("era2_start", c.ERA2_START), ("era3_start", c.ERA3_START), ("lt10_flag_start", c.LT10_FLAG_START)):
        before = [s for s, day in zip(rows, days) if d - year <= day < d]
        after = [s for s, day in zip(rows, days) if d <= day < d + year]
        if len(before) < MIN_PERIOD_SAMPLES or len(after) < MIN_PERIOD_SAMPLES:
            continue
        out.append({"name": name, "date": d.isoformat(),
                    "before": {**_window(before), "span": _span(d - year, d, first, last)},
                    "after": {**_window(after), "span": _span(d, d + year, first, last)},
                    "source": "inferred from the values; to be confirmed with the agency"})
    return out


def censoring(samples: list[c.Sample]) -> dict:
    return dict(sorted(Counter(s.cens or "none" for s in usable(samples)).items()))


# ---------------------------------------------------------------- revisions by the source

def source_revision(previous: list[dict] | None, current: list[dict]) -> dict:
    """Compare two sets of sample records (see records.py): what changed in rows already published.

    A row is identified by point, day and time. "changed" means the count or the
    status differs; "removed" means the row is gone; "added_in_past" means a row
    appeared with a date inside the span the earlier copy already covered.
    """
    if not previous:
        return {"compared": False, "why": "no earlier copy to compare with"}
    key = lambda r: (r["point"], r["day"], r["time"])
    prev = {key(r): r for r in previous}
    cur = {key(r): r for r in current}
    through = max(r["day"] for r in previous)
    changed = [k for k in prev if k in cur and (prev[k]["raw"], prev[k]["status"]) != (cur[k]["raw"], cur[k]["status"])]
    removed = [k for k in prev if k not in cur]
    added_past = [k for k in cur if k not in prev and k[1] <= through]
    return {"compared": True, "previous_through": through, "current_through": max(r["day"] for r in current),
            "previous_rows": len(prev), "current_rows": len(cur), "changed": len(changed), "removed": len(removed),
            "added_in_past": len(added_past),
            "changed_count": sum(1 for k in changed if prev[k]["raw"] != cur[k]["raw"]),
            "changed_status": sum(1 for k in changed if prev[k]["status"] != cur[k]["status"]),
            "examples": [{"point": k[0], "day": k[1], "time": k[2], "was": prev[k]["raw"] + " " + prev[k]["status"],
                          "now": cur[k]["raw"] + " " + cur[k]["status"]} for k in sorted(changed)[:10]]}


# ---------------------------------------------------------------- all of it

def run(samples: list[c.Sample], points: list[c.Point], bt: m.Backtest, *, B: int = 1000, seed: int = 20261226,
        previous_records: list[dict] | None = None, current_records: list[dict] | None = None) -> dict:
    rng = np.random.default_rng(seed + 1)
    panel = fixed_panel(samples)
    strata = strata_tables(bt)
    days = sorted({s.day for s in samples})
    return {
        "samples": len(samples), "usable": len(usable(samples)), "points": len(points),
        "first_day": days[0], "data_through": days[-1], "sampling_days": len(days),
        "points_listed": dict(sorted(Counter(p.listed or "unlisted" for p in points).items())),
        "points_by_location_class": dict(sorted(Counter(p.location_class for p in points).items())),
        "limits": {"sample": c.LIMIT_SAMPLE, "latest": c.LIMIT_LATEST},
        "calendar": calendar(samples),
        "rule": rule_reproduction(samples),
        "panel": city_periods(samples, panel, rng, B),
        "panel_points": panel,
        "point_changes": point_changes(samples, panel, rng, B),
        "after_fit_status": {"whole_record": after_fit_status(samples), "test_years": strata["after_fit_status"]},
        "status_catch": strata["status_catch"],
        "strata_rule": {"fixed_on": "training years", "clean_below_bp": st.bp(m.CLEAN_BELOW),
                        "chronic_from_bp": st.bp(m.CHRONIC_FROM)},
        "rain_notes": rain_notes(samples, bt, rng, B),
        "eras": eras(samples), "method_shifts": method_shifts(samples), "censoring": censoring(samples),
        "source_revision": source_revision(previous_records, current_records or []),
        "bootstrap": {"unit": "sampling day", "resamples": B, "seed": seed + 1},
    }
