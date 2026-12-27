"""Baselines, the logistic model and the backtest.

Target: "this sample exceeds 800 E. coli per 100 mL" (and the same for 2,000).
Every predictor is compared at the number of alerts the official status
raises, because a predictor that simply alerts more often always catches more.

The predictors, in the order of the table they produce:

  official_status   the status in force after the previous sample at the point
  previous_sample   the previous sample at the point exceeded
  rate_frozen       the point's rate up to the end of the training years
  rate_updated      the point's rate over every earlier sample (the simplest
                    rule that keeps learning); rate_roll20, rate_roll50 and
                    rate_ewma are variants with a shorter memory
  rain_advice       the agency's own advice: status unfit, or moderate or heavy
                    rain noted. It raises more alerts, so it has its own block.
  logit_advance     logistic model on what is known before the day begins
  logit_rain_*      the same plus rain from a gridded reanalysis: "advance" uses
                    rain up to the day before; "sameday" adds the day's total
  logit_notes       the same plus the sampler's notes on rain, tide and wind,
                    written when the bottle is filled. A ceiling, not a forecast.

Strata are fixed on the training years: usually clean (rate under 15%),
chronic (50% or more), intermittent (between).

numpy only.
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date

import numpy as np

from . import contract as c
from . import stats as st

SPLIT = date(2022, 1, 1)
TRAIN_YEARS = (2003, 2021)
TEST_YEARS = (2022, 2026)
RAIN_LEVEL = {"Ausente": 0, "Fraca": 1, "Moderada": 2, "Intensa": 3}
WINDS = ["Sul", "Nordeste", "Ausente", "Norte", "Noroeste", "Sudoeste", "Sudeste", "Oeste", "Leste"]
TIDES = ["Enchente", "Vazante", "Baixamar", "Preamar"]
CLEAN_BELOW = 0.15
CHRONIC_FROM = 0.50
SHRINK = 10                  # pseudo-samples at the prior rate, so a new point starts at the city's rate
MIN_HISTORY = 5              # a point needs five earlier samples before it gets a prediction
SEASON_MONTHS = (11, 12, 1, 2, 3)
STRATA = ("clean", "intermittent", "chronic")

HIST_FEATURES = ["logit_point_rate", "prev_exceeded", "prev_log10", "last5_rate", "last5_max_log10",
                 "gap_days_60", "season_sin", "season_cos"]
RAIN_ADV_FEATURES = ["log1p_r24", "log1p_r48", "log1p_r72", "log1p_r7d", "dry_days_14", "log1p_r24_x_clean",
                     "log1p_r72_x_clean", "rain_missing"]
RAIN_SAME_FEATURES = ["log1p_same", "log1p_same_x_clean", "same_missing"]


def stratum_of(rate: float) -> str:
    return "clean" if rate < CLEAN_BELOW else "chronic" if rate >= CHRONIC_FROM else "intermittent"


def _num(s: str, default: float) -> float:
    try:
        return float(s.replace(",", "."))
    except ValueError:
        return default


def _hour(s: c.Sample) -> float:
    if not s.time:
        return 0.0
    hh, mm = s.time.split(":")
    return int(hh) + int(mm) / 60.0


def _log10(s: c.Sample) -> float:
    return math.log10(max(s.value, 1))


def history_features(point_rate: float, prev: c.Sample, last5: list[c.Sample], target: date) -> list[float]:
    """What is known about a point before the target day begins."""
    gap = (target - date.fromisoformat(prev.day)).days
    doy = target.timetuple().tm_yday
    return [math.log(point_rate / (1 - point_rate)), 1.0 if prev.gt800 else 0.0, _log10(prev),
            sum(1.0 for r in last5 if r.gt800) / 5.0, max(_log10(r) for r in last5), min(gap, 60) / 60.0,
            math.sin(2 * math.pi * doy / 365.25), math.cos(2 * math.pi * doy / 365.25)]


def note_features(point_rate: float, cur: c.Sample) -> list[float]:
    """The sampler's same-day notes. They do not exist before the sample is taken."""
    rain = RAIN_LEVEL.get(cur.rain, 0)
    return [1.0 if rain == 1 else 0.0, 1.0 if rain == 2 else 0.0, 1.0 if rain == 3 else 0.0,
            *[1.0 if cur.tide == t else 0.0 for t in TIDES[1:]],
            *[1.0 if cur.wind == w else 0.0 for w in WINDS[1:]],
            (_num(cur.water_c, 22.0) - 22.0) / 5.0, (_num(cur.air_c, 22.0) - 22.0) / 5.0,
            (_hour(cur) - 9.0) / 4.0, rain * (1.0 - point_rate)]


def rain_features(point_rate: float, f: dict) -> tuple[list[float], list[float]]:
    """(known before the day begins, the day's own total) from weather.Rain.features."""
    l24, l72 = math.log1p(f["r24"]), math.log1p(f["r72"])
    adv = [l24, math.log1p(f["r48"]), l72, math.log1p(f["r7d"]), f["dry"] / 14.0,
           l24 * (1.0 - point_rate), l72 * (1.0 - point_rate), 1.0 if f["missing"] else 0.0]
    ls = math.log1p(f["same"])
    return adv, [ls, ls * (1.0 - point_rate), 1.0 if f["same_missing"] else 0.0]


def by_point(samples: list[c.Sample]) -> dict[str, list[c.Sample]]:
    """Samples with a usable count, per point, in time order."""
    out: dict[str, list[c.Sample]] = defaultdict(list)
    for s in samples:
        if s.value is not None and s.gt800 is not None:
            out[s.point].append(s)
    return out


def prior_rate(samples: list[c.Sample], before: date) -> float:
    """The city's rate before a date: where a point with no history starts."""
    ys = [1.0 if s.gt800 else 0.0 for s in samples
          if s.gt800 is not None and s.value is not None and date.fromisoformat(s.day) < before]
    return sum(ys) / len(ys) if ys else 0.2


class Frame:
    """One row per sample that has five earlier samples at its point."""

    def __init__(self):
        self.rows: list[c.Sample] = []
        self.col: dict[str, np.ndarray] = {}
        self.prior = float("nan")
        self.split = SPLIT
        self.products: list[str] = []
        self.train_n: dict[str, int] = {}


def build_frame(samples: list[c.Sample], *, split: date = SPLIT, prior: float | None = None,
                rains: dict | None = None) -> Frame:
    rains = rains or {}
    if prior is None:
        prior = prior_rate(samples, split)
    fr = Frame()
    fr.prior = prior
    fr.split = split
    fr.products = sorted(rains)
    E: dict[str, list] = defaultdict(list)
    for pid, v in sorted(by_point(samples).items()):
        tr = [1.0 if s.gt800 else 0.0 for s in v if date.fromisoformat(s.day) < split]
        fr.train_n[pid] = len(tr)
        frozen = (sum(tr) + prior * SHRINK) / (len(tr) + SHRINK)
        cs, ew, pri = 0.0, prior, []
        for i, cur in enumerate(v):
            y = 1.0 if cur.gt800 else 0.0
            if i >= MIN_HISTORY:
                prev, last5 = v[i - 1], v[i - 5:i]
                d = date.fromisoformat(cur.day)
                updated = (cs + prior * SHRINK) / (i + SHRINK)
                l20, l50 = pri[-20:], pri[-50:]
                fr.rows.append(cur)
                E["y"].append(y)
                E["y2"].append(1.0 if cur.gt2000 else 0.0)
                E["prev"].append(1.0 if prev.gt800 else 0.0)
                E["off"].append(1.0 if prev.status == "impropria" else 0.0)
                E["fit"].append(1.0 if prev.status == "propria" else 0.0)
                E["frozen"].append(frozen)
                E["updated"].append(updated)
                E["roll20"].append((sum(l20) + prior * 2) / (len(l20) + 2))
                E["roll50"].append((sum(l50) + prior * 4) / (len(l50) + 4))
                E["ewma"].append(ew)
                E["fh"].append(history_features(frozen, prev, last5, d))
                E["fd"].append(note_features(frozen, cur))
                E["fh2"].append(history_features(updated, prev, last5, d))
                E["fd2"].append(note_features(updated, cur))
                E["rain"].append(RAIN_LEVEL.get(cur.rain, 0))
                E["week"].append(cur.week)
                E["day"].append(d.toordinal())
                E["test"].append(d >= split)
                E["season"].append(d.year if d.month >= 11 else d.year - 1 if d.month <= 3 else 0)
                for product, rain in rains.items():
                    adv, same = rain_features(frozen, rain.features(pid, d))
                    E["xr_" + product].append(adv)
                    E["xs_" + product].append(same)
            cs += y
            pri.append(y)
            ew = 0.9 * ew + 0.1 * y
    for k, vals in E.items():
        fr.col[k] = np.array(vals, dtype=bool if k == "test" else float)
    if not fr.rows:
        for k in ("y", "y2", "prev", "off", "fit", "frozen", "updated", "roll20", "roll50", "ewma", "rain", "week",
                  "day", "season"):
            fr.col[k] = np.zeros(0)
        fr.col["test"] = np.zeros(0, dtype=bool)
    return fr


# ---------------------------------------------------------------- evaluation

NAMES_PT = {
    "official_status": "Condição oficial após a coleta anterior",
    "previous_sample": "A coleta anterior passou de 800",
    "rate_frozen": "Taxa histórica do ponto, congelada no fim do treino",
    "rate_updated": "Taxa do ponto, mantida atualizada",
    "rate_roll20": "Taxa do ponto nas últimas 20 coletas",
    "rate_roll50": "Taxa do ponto nas últimas 50 coletas",
    "rate_ewma": "Taxa do ponto com memória curta (média exponencial)",
    "logit_advance": "Modelo logístico com o que se sabe de antemão",
    "logit_advance_updated": "Modelo logístico com o que se sabe de antemão, taxa atualizada",
    "logit_notes": "Modelo com as anotações do coletor no dia (teto, não é previsão)",
    "logit_notes_updated": "Modelo com as anotações do dia, taxa atualizada (teto)",
}
BASELINES = ("official_status", "previous_sample", "rate_updated", "rate_ewma")


# The rain products as a reader should see them. The ids ("era5", "best") are the provider's and stay in the data.
PRODUCT_PT = {"era5": "ERA5", "best": "combinação do provedor", "synthetic": "chuva inventada"}


def _product_pt(product: str) -> str:
    return PRODUCT_PT.get(product, product)


def _name_pt(pid: str) -> str:
    if pid in NAMES_PT:
        return NAMES_PT[pid]
    product = _product_pt(pid.rsplit("_", 1)[1])
    if pid.startswith("logit_rain_advance_"):
        return f"Modelo com chuva de reanálise até a véspera ({product})"
    if pid.startswith("logit_rain_sameday_"):
        return f"Modelo com chuva de reanálise incluindo o dia da coleta ({product})"
    if pid.startswith("logit_notes_rain_"):
        return f"Modelo com anotações do dia e chuva de reanálise ({product})"
    return pid


class Backtest:
    """The fitted predictors on the test years, as arrays, plus the masks that go with them."""

    def __init__(self, fr: Frame):
        self.fr = fr
        col = fr.col
        self.te = col["test"]
        self.tr = ~self.te
        self.y = col["y"][self.te]
        self.y2 = col["y2"][self.te]
        self.off = col["off"][self.te]
        self.fit = col["fit"][self.te]
        self.week = col["week"][self.te]
        self.day = col["day"][self.te]
        self.rain = col["rain"][self.te]
        self.season = col["season"][self.te]
        self.rows = [r for r, t in zip(fr.rows, self.te) if t]
        frozen = col["frozen"][self.te]
        self.clean = frozen < CLEAN_BELOW
        self.chronic = frozen >= CHRONIC_FROM
        self.mid = ~self.clean & ~self.chronic
        self.P: dict[str, np.ndarray] = {}        # predictions on the test rows
        self.P_train: dict[str, np.ndarray] = {}  # and on the training rows, for thresholds fixed in advance
        self.P2: dict[str, np.ndarray] = {}       # predictions for the 2,000 target
        self.weights: dict[str, np.ndarray] = {}
        self.advance: dict[str, bool] = {}
        self.kind: dict[str, str] = {}

    def mask(self, name: str) -> np.ndarray:
        return {"all": np.ones(len(self.y), dtype=bool), "clean": self.clean, "intermittent": self.mid,
                "chronic": self.chronic}[name]


def fit_backtest(fr: Frame) -> Backtest:
    bt = Backtest(fr)
    col, tr, te = fr.col, bt.tr, bt.te
    if te.sum() == 0 or tr.sum() == 0:
        return bt
    ytr = col["y"][tr]

    def add(name, values, advance, kind):
        bt.P[name] = values[te]
        bt.P_train[name] = values[tr]
        bt.advance[name] = advance
        bt.kind[name] = kind

    add("official_status", col["off"], True, "rule")
    add("previous_sample", col["prev"], True, "rule")
    add("rate_frozen", col["frozen"], True, "rate")
    add("rate_updated", col["updated"], True, "rate")
    add("rate_roll20", col["roll20"], True, "rate")
    add("rate_roll50", col["roll50"], True, "rate")
    add("rate_ewma", col["ewma"], True, "rate")

    def model(name, X, advance):
        w = st.fit_logit(X[tr], ytr)
        bt.weights[name] = w
        add(name, st.predict_logit(w, X), advance, "model")

    model("logit_advance", col["fh"], True)
    model("logit_advance_updated", col["fh2"], True)
    for product in fr.products:
        xr, xs = col["xr_" + product], col["xs_" + product]
        model("logit_rain_advance_" + product, np.hstack([col["fh"], xr]), True)
        model("logit_rain_sameday_" + product, np.hstack([col["fh"], xr, xs]), False)
        model("logit_notes_rain_" + product, np.hstack([col["fh"], col["fd"], xr, xs]), False)
    model("logit_notes", np.hstack([col["fh"], col["fd"]]), False)
    model("logit_notes_updated", np.hstack([col["fh2"], col["fd2"]]), False)

    # The 2,000 target: the level that changes the status by itself.
    y2tr = col["y2"][tr]
    if 0 < y2tr.sum() < len(y2tr):
        bt.P2["official_status"] = col["off"][te]
        bt.P2["logit_advance"] = st.predict_logit(st.fit_logit(col["fh"][tr], y2tr), col["fh"])[te]
        bt.P2["logit_notes"] = st.predict_logit(st.fit_logit(np.hstack([col["fh"], col["fd"]])[tr], y2tr),
                                                np.hstack([col["fh"], col["fd"]]))[te]
    return bt


def within_point_auc(bt: Backtest, p: np.ndarray, mask: np.ndarray | None = None) -> tuple[float, int]:
    """Sample-weighted mean of the AUC inside each point: does the predictor know when, not only where?"""
    pts = np.array([r.point for r in bt.rows])
    tot = wsum = 0.0
    n_pts = 0
    for pid in np.unique(pts):
        m = pts == pid
        if mask is not None:
            m = m & mask
        yy = bt.y[m]
        if yy.sum() >= 10 and (len(yy) - yy.sum()) >= 10:
            tot += m.sum() * st.auc(yy, p[m])
            wsum += m.sum()
            n_pts += 1
    return (tot / wsum if wsum else float("nan")), n_pts


def _row(bt: Backtest, name: str, m: np.ndarray, k: int) -> dict:
    y, p = bt.y[m], bt.P[name][m]
    hits = st.hits_at_k(y, p, k)
    out = {"id": name, "alerts": k, "recall": st.rate(hits, y.sum()), "precision": st.rate(hits, k)}
    return out


def _boot(bt: Backtest, m: np.ndarray, names: list[str], pairs: list[tuple[str, str]], rng, B: int) -> dict:
    """Recall differences at the official alert count of each resample, resampling whole weeks."""
    weeks = np.unique(bt.week)
    idx_by_w = {w: np.where(bt.week == w)[0] for w in weeks}
    out: dict[str, list[float]] = defaultdict(list)
    base = [b for b in BASELINES if b in bt.P]
    for _ in range(B):
        ii = np.concatenate([idx_by_w[w] for w in rng.choice(weeks, len(weeks))])
        ii = ii[m[ii]]
        yy, oo = bt.y[ii], bt.off[ii]
        k = int(oo.sum())
        if yy.sum() == 0 or k == 0:
            continue
        r = {n: st.recall_at_k(yy, bt.P[n][ii], k) for n in names}
        r["strongest_baseline"] = max(r[b] for b in base)
        for a, b in pairs:
            out[a + " - " + b].append(r[a] - r[b])
    res = {}
    for key, vals in out.items():
        v = np.array(vals)
        lo, hi = st.interval(v)
        res[key] = {"diff_bp": st.bp(v.mean()), "lo_bp": st.bp(lo), "hi_bp": st.bp(hi),
                    "ge_500bp": st.rate((v >= 0.05).sum(), len(v)), "le_0": st.rate((v <= 0).sum(), len(v))}
    return res


def evaluate(bt: Backtest, *, B: int = 1000, seed: int = 20261226) -> dict:
    """The backtest as integers: the development section of the scoreboard."""
    fr = bt.fr
    n_te, n_tr = int(bt.te.sum()), int(bt.tr.sum())
    if n_te == 0 or n_tr == 0 or bt.y.sum() == 0:
        return {"available": False, "reason": "no samples on one side of the split, or no exceedance in the test years"}
    rng = np.random.default_rng(seed)
    all_m = bt.mask("all")
    ko = int(bt.off.sum())
    names = list(bt.P)
    models = [n for n in names if bt.kind[n] == "model"]
    rates = [n for n in names if bt.kind[n] == "rate"]
    primary = fr.products[0] if fr.products else None
    if "era5" in fr.products:
        primary = "era5"

    # pairs for the bootstrap: every model against every baseline, and the rain questions
    pairs = [(a, b) for a in models for b in ("official_status", "rate_frozen", "rate_updated", "rate_ewma",
                                              "strongest_baseline")]
    pairs += [("rate_updated", "official_status"), ("rate_ewma", "official_status"),
              ("logit_notes", "logit_advance")]
    for product in fr.products:
        pairs += [("logit_rain_advance_" + product, "logit_advance"),
                  ("logit_rain_sameday_" + product, "logit_advance"),
                  ("logit_notes", "logit_rain_sameday_" + product),
                  ("logit_notes", "logit_rain_advance_" + product),
                  ("logit_notes_rain_" + product, "logit_notes")]
    boots = {s: _boot(bt, bt.mask(s), names, pairs, rng, B) for s in ("all", "clean", "intermittent")}

    def table(stratum: str) -> list[dict]:
        m = bt.mask(stratum)
        k = int(bt.off[m].sum())
        rows = []
        if bt.y[m].sum() == 0 or k == 0:
            return rows
        for n in names:
            row = _row(bt, n, m, k)
            row["name_pt"] = _name_pt(n)
            row["kind"] = bt.kind[n]
            row["available_in_advance"] = bt.advance[n]
            if n == "official_status":
                tp = float((bt.off[m] * bt.y[m]).sum())
                row["recall"], row["precision"] = st.rate(tp, bt.y[m].sum()), st.rate(tp, k)
            if n == "previous_sample":
                own = int(bt.P[n][m].sum())
                tp = float((bt.P[n][m] * bt.y[m]).sum())
                row["own"] = {"alerts": own, "recall": st.rate(tp, bt.y[m].sum()), "precision": st.rate(tp, own)}
            if bt.kind[n] != "rule":
                row["brier_micro"] = st.micro(st.brier(bt.y[m], bt.P[n][m]))
                row["auc_bp"] = st.bp(st.auc(bt.y[m], bt.P[n][m]))
                if stratum == "all":
                    a, npts = within_point_auc(bt, bt.P[n])
                    row["within_point_auc_bp"], row["within_point_auc_points"] = st.bp(a), npts
            if bt.kind[n] == "model" and stratum in boots:
                row["vs"] = {b: boots[stratum].get(f"{n} - {b}") for b in
                             ("official_status", "rate_frozen", "rate_updated", "rate_ewma", "strongest_baseline")}
            rows.append(row)
        return rows

    out: dict = {
        "available": True,
        "label_pt": "Dados de desenvolvimento: estes anos já foram vistos ao desenhar o modelo. Nada aqui foi lacrado.",
        "sealed": False,
        "target": "sample exceeds 800 E. coli per 100 mL",
        "train_years": list(TRAIN_YEARS), "test_years": list(TEST_YEARS),
        "n_train": n_tr, "n_test": n_te,
        "exceedances": st.rate(bt.y.sum(), n_te),
        "official_alerts": st.rate(ko, n_te),
        "matched_at": "the number of alerts the official status raises in the same set of samples",
        "ties": "expected value when several samples share the score at the cut",
        "bootstrap": {"unit": "sampling week", "resamples": B, "seed": seed},
        "prior_rate_pm": st.pm(fr.prior),
        "rain_products": fr.products,
        "predictors": table("all"),
        "strata": {},
    }
    base_now = {b: st.recall_at_k(bt.y, bt.P[b], ko) for b in BASELINES if b in bt.P}
    out["strongest_baseline"] = max(base_now, key=lambda b: (base_now[b], b)) if base_now else None

    # inside each stratum: at the stratum's own official alert count, and under one global cut
    for s in STRATA:
        m = bt.mask(s)
        blk = {"n": int(m.sum()), "exceedances": st.rate(bt.y[m].sum(), m.sum()),
               "official_alerts": st.rate(bt.off[m].sum(), m.sum()),
               "share_of_test_samples": st.rate(m.sum(), n_te),
               "share_of_test_exceedances": st.rate(bt.y[m].sum(), bt.y.sum()),
               "predictors": table(s), "global_cut": []}
        for n in models:
            order = np.argsort(-bt.P[n], kind="mergesort")[:ko]
            a = np.zeros(n_te, dtype=bool)
            a[order] = True
            blk["global_cut"].append({"id": n, "alerts": int(a[m].sum()),
                                      "recall": st.rate((a[m] * bt.y[m]).sum(), bt.y[m].sum())})
        if s == "clean" or s == "intermittent":
            a, npts = within_point_auc(bt, bt.P["logit_advance"], m)
            blk["within_point_auc_bp"] = {"logit_advance": st.bp(a), "points": npts}
        out["strata"][s] = blk

    # the agency's rain advice: it raises more alerts, so everything is matched at its own count
    adv = (bt.off == 1) | (bt.rain >= 2)
    ka = int(adv.sum())
    ra = {"rule_pt": "Condição oficial imprópria, ou chuva moderada ou intensa anotada na coleta",
          "available_in_advance": False,
          "alerts": st.rate(ka, n_te), "recall": st.rate((adv * bt.y).sum(), bt.y.sum()),
          "precision": st.rate((adv * bt.y).sum(), ka), "at_same_alerts": []}
    for n in ("rate_ewma", "logit_advance", "logit_notes"):
        ra["at_same_alerts"].append({"id": n, "recall": st.rate(st.hits_at_k(bt.y, bt.P[n], ka), bt.y.sum())})
    mc = bt.clean
    if bt.y[mc].sum() > 0:
        kc = int(adv[mc].sum())
        ra["clean"] = {"alerts": st.rate(kc, mc.sum()), "recall": st.rate((adv[mc] * bt.y[mc]).sum(), bt.y[mc].sum()),
                       "precision": st.rate((adv[mc] * bt.y[mc]).sum(), kc),
                       "logit_notes_at_same_alerts": st.rate(st.hits_at_k(bt.y[mc], bt.P["logit_notes"][mc], kc),
                                                             bt.y[mc].sum())}
    out["rain_advice"] = ra

    # a threshold fixed on the training years, which is what a live system has
    share = float(fr.col["off"][bt.tr].mean())
    out["fixed_threshold"] = {"official_alert_share_train": st.rate(fr.col["off"][bt.tr].sum(), n_tr), "predictors": []}
    for n in ["rate_updated"] + models:
        t = float(np.quantile(bt.P_train[n], 1 - share))
        a = bt.P[n] >= t
        out["fixed_threshold"]["predictors"].append({
            "id": n, "threshold_pm": st.pm(t), "alerts": int(a.sum()),
            "recall": st.rate((a * bt.y).sum(), bt.y.sum()), "precision": st.rate((a * bt.y).sum(), max(int(a.sum()), 0))})

    # Brier skill of the models over the two rate rules
    def skill(p, ref, m):
        b_ref = st.brier(bt.y[m], bt.P[ref][m])
        return st.bp(1 - st.brier(bt.y[m], p[m]) / b_ref) if b_ref > 0 else None
    out["brier_skill"] = [{"id": n, "stratum": s, "vs_rate_updated_bp": skill(bt.P[n], "rate_updated", bt.mask(s)),
                           "vs_rate_frozen_bp": skill(bt.P[n], "rate_frozen", bt.mask(s))}
                          for n in models for s in ("all", "clean")]

    # calibration of the shipped model, ten bins of equal count
    p = bt.P["logit_advance_updated"]
    out["calibration"] = {"id": "logit_advance_updated", "bins": [
        {"predicted_pm": st.pm(p[chunk].mean()), "observed": st.rate(bt.y[chunk].sum(), len(chunk))}
        for chunk in np.array_split(np.argsort(p, kind="mergesort"), 10) if len(chunk)]}

    # season by season, and how noisy eight weeks are
    seasons = []
    min_n = max(50, min(500, n_te // 20))     # a window needs enough samples to mean anything
    last_day = max(r.day for r in bt.rows)
    for yr in sorted({int(s) for s in bt.season if s > 0}):
        m = bt.season == yr
        yy, k = bt.y[m], int(bt.off[m].sum())
        whole = date(yr, 11, 1) >= fr.split and last_day >= date(yr + 1, 3, 25).isoformat()
        if not whole or m.sum() < min_n or yy.sum() == 0 or k == 0:
            continue
        r = {n: st.recall_at_k(yy, bt.P[n][m], k) for n in names}
        best = max(r[b] for b in BASELINES)
        seasons.append({"season": f"{yr}/{(yr + 1) % 100:02d}", "n": int(m.sum()), "exceedances": int(yy.sum()),
                        "alerts": k, "recall": {n: st.rate(r[n] * yy.sum(), yy.sum()) for n in
                                                ("official_status", "rate_frozen", "rate_updated", "rate_ewma",
                                                 "logit_advance", "logit_notes")},
                        "logit_advance_margin_bp": st.bp(r["logit_advance"] - best),
                        "logit_notes_margin_bp": st.bp(r["logit_notes"] - best)})
    out["seasons"] = seasons
    win = defaultdict(list)
    lo_w, hi_w = int(bt.week.min()), int(bt.week.max())
    for s0 in range(lo_w, hi_w - 6):
        m = (bt.week >= s0) & (bt.week < s0 + 8)
        yy, k = bt.y[m], int(bt.off[m].sum())
        if m.sum() < min_n or yy.sum() == 0 or k == 0:
            continue
        r = {n: st.recall_at_k(yy, bt.P[n][m], k) for n in ("official_status", "rate_frozen", "rate_updated",
                                                             "logit_advance", "logit_notes")}
        best = max(r["official_status"], r["rate_frozen"], r["rate_updated"])
        win["rate_updated - official_status"].append(r["rate_updated"] - r["official_status"])
        win["logit_advance - strongest"].append(r["logit_advance"] - best)
        win["logit_notes - strongest"].append(r["logit_notes"] - best)
    out["eight_week_windows"] = {"windows": len(win["rate_updated - official_status"]), "min_samples": min_n, "pairs": {
        k: {"mean_bp": st.bp(np.mean(v)), "min_bp": st.bp(np.min(v)), "max_bp": st.bp(np.max(v)),
            "ge_500bp": st.rate(sum(1 for x in v if x >= 0.05), len(v)),
            "le_0": st.rate(sum(1 for x in v if x <= 0), len(v))} for k, v in win.items() if v}}

    # the 2,000 target
    if bt.P2 and bt.y2.sum() > 0:
        out["target_2000"] = {
            "exceedances": st.rate(bt.y2.sum(), n_te),
            "official_status": {"alerts": ko, "recall": st.rate((bt.off * bt.y2).sum(), bt.y2.sum())},
            "predictors": [{"id": n, "alerts": ko, "recall": st.rate(st.hits_at_k(bt.y2, bt.P2[n], ko), bt.y2.sum()),
                            "brier_micro": st.micro(st.brier(bt.y2, bt.P2[n])), "auc_bp": st.bp(st.auc(bt.y2, bt.P2[n]))}
                           for n in ("logit_advance", "logit_notes")]}

    out["rain_experiment"] = rain_experiment(bt, boots["all"], primary)
    out["pairs"] = {s: {k: v for k, v in boots[s].items() if k.startswith(("rate_", "logit_notes - "))
                        or " - logit_" in k} for s in boots}
    return out


def rain_verdict(gain: dict | None, left: dict | None, notes_gain: dict | None) -> str:
    """One word for "does the reanalysis recover what the note adds?".

    `gain` is what the reanalysis adds to the model, `left` what the note still
    adds over the reanalysis, `notes_gain` what the note adds to the model.
    "yes": the reanalysis adds (lower bound above zero), what is left cannot be
    told from zero, and at least two thirds of the note's gain is recovered.
    "partly": it adds, but the note still adds more. "no": it does not add.
    """
    if gain is None or left is None or notes_gain is None or gain["lo_bp"] is None or left["lo_bp"] is None:
        return "not_run"
    adds = gain["lo_bp"] > 0
    closes = left["lo_bp"] <= 0 and notes_gain["diff_bp"] > 0 and 3 * gain["diff_bp"] >= 2 * notes_gain["diff_bp"]
    return "yes" if adds and closes else "partly" if adds else "no"


def rain_experiment(bt: Backtest, boot_all: dict, primary: str | None) -> dict:
    """Does rain from a reanalysis recover what the sampler's same-day note adds?

    Like for like: the note is written on the day, so it is compared with the
    reanalysis including the day's total. The version a forecast could use
    (rain up to the day before) is reported next to it.
    """
    fr = bt.fr
    if not fr.products:
        return {"answer": "not_run", "why": "no reanalysis rain on disk; run `python3 -m aguas weather` first",
                "text_pt": "O experimento da chuva não foi executado: não há dados de chuva de reanálise no disco."}
    ko = int(bt.off.sum())
    rec = {n: st.recall_at_k(bt.y, bt.P[n], ko) for n in bt.P}
    pos = bt.y.sum()
    out = {"primary_product": primary, "matched_alerts": ko, "products": {}}
    for product in fr.products:
        adv, same = "logit_rain_advance_" + product, "logit_rain_sameday_" + product
        notes_gain = boot_all.get("logit_notes - logit_advance")
        same_gain = boot_all.get(f"{same} - logit_advance")
        adv_gain = boot_all.get(f"{adv} - logit_advance")
        left_same = boot_all.get(f"logit_notes - {same}")
        left_adv = boot_all.get(f"logit_notes - {adv}")
        both = boot_all.get(f"logit_notes_rain_{product} - logit_notes")

        def verdict(gain, left):
            return rain_verdict(gain, left, notes_gain)
        out["products"][product] = {
            "recall": {"logit_advance": st.rate(rec["logit_advance"] * pos, pos),
                       adv: st.rate(rec[adv] * pos, pos), same: st.rate(rec[same] * pos, pos),
                       "logit_notes": st.rate(rec["logit_notes"] * pos, pos)},
            "note_gain": notes_gain, "reanalysis_sameday_gain": same_gain, "reanalysis_advance_gain": adv_gain,
            "note_minus_reanalysis_sameday": left_same, "note_minus_reanalysis_advance": left_adv,
            "reanalysis_on_top_of_notes": both,
            "answer_sameday": verdict(same_gain, left_same), "answer_advance": verdict(adv_gain, left_adv),
        }
    p = out["products"][primary]
    out["answer_sameday"] = p["answer_sameday"]
    out["answer_advance"] = p["answer_advance"]
    pair = {p["answer_sameday"], p["answer_advance"]}
    out["answer"] = "not_run" if "not_run" in pair else pair.pop() if len(pair) == 1 else "partly"

    def pts(x):
        return "n/d" if x is None else f"{x / 100:+.1f}".replace(".", ",")
    word = {"yes": "Sim", "no": "Não", "partly": "Em parte", "not_run": "Não executado"}
    ng, sg, ag, left = p["note_gain"], p["reanalysis_sameday_gain"], p["reanalysis_advance_gain"], \
        p["note_minus_reanalysis_sameday"]
    if ng and sg and ag and left:
        out["text_pt"] = (
            f"A chuva de reanálise recupera o que a anotação do coletor acrescenta? {word[out['answer']]}. "
            f"Com o mesmo número de alertas da condição oficial, a anotação do dia acrescenta {pts(ng['diff_bp'])} pontos "
            f"de sensibilidade ao modelo (intervalo de 95%: {pts(ng['lo_bp'])} a {pts(ng['hi_bp'])}). "
            f"Com o total de chuva do próprio dia da coleta, a reanálise acrescenta {pts(sg['diff_bp'])} "
            f"({pts(sg['lo_bp'])} a {pts(sg['hi_bp'])}) e o que falta para igualar a anotação é {pts(left['diff_bp'])} "
            f"({pts(left['lo_bp'])} a {pts(left['hi_bp'])}): {word[out['answer_sameday']].lower()}. "
            f"Só com a chuva até a véspera, que é o que uma previsão pode usar, acrescenta {pts(ag['diff_bp'])} "
            f"({pts(ag['lo_bp'])} a {pts(ag['hi_bp'])}): {word[out['answer_advance']].lower()}. "
            f"Produto de chuva: {_product_pt(primary)}. Dados de desenvolvimento, não lacrados.")
    else:
        out["text_pt"] = "O experimento da chuva não pôde ser calculado neste conjunto de dados."
    return out
