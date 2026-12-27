"""Small numerical helpers shared by the audit and the models. numpy only.

Everything that leaves the pipeline is an integer: a rate is a pair {k, n}, an
interval bound is in basis points (1 bp = 0.01 percentage point), a
probability is per mille. The helpers at the top do those conversions in one
place.
"""
from __future__ import annotations

import math

import numpy as np


def rate(k, n) -> dict:
    return {"k": int(round(float(k))), "n": int(n)}


def bp(x) -> int | None:
    """A fraction (0.123) or a difference of fractions as basis points (1230)."""
    if x is None:
        return None
    x = float(x)
    return None if math.isnan(x) else int(round(x * 10000))


def pm(x) -> int:
    """A probability as per mille, kept inside 0..1000."""
    return max(0, min(1000, int(round(float(x) * 1000))))


def micro(x) -> int | None:
    if x is None:
        return None
    x = float(x)
    return None if math.isnan(x) else int(round(x * 1_000_000))


def frac(r: dict) -> float:
    return r["k"] / r["n"] if r["n"] else float("nan")


# ---------------------------------------------------------------- resampling

def cluster_rate_boot(k: np.ndarray, n: np.ndarray, rng: np.random.Generator, B: int) -> np.ndarray:
    """B resampled rates, resampling whole clusters (sampling days) with replacement.

    k[i] and n[i] are the exceedances and the samples of cluster i.
    """
    m = len(n)
    if m == 0:
        return np.full(B, np.nan)
    idx = rng.integers(0, m, size=(B, m))
    kk, nn = k[idx].sum(axis=1), n[idx].sum(axis=1)
    return np.where(nn > 0, kk / np.maximum(nn, 1), np.nan)


def clusters(days: list[str], flags: list[bool]) -> tuple[np.ndarray, np.ndarray]:
    """Per-day counts (exceedances, samples) from parallel lists of day and flag."""
    agg: dict[str, list[int]] = {}
    for d, f in zip(days, flags):
        a = agg.setdefault(d, [0, 0])
        a[0] += 1 if f else 0
        a[1] += 1
    keys = sorted(agg)
    return (np.array([agg[d][0] for d in keys], dtype=float), np.array([agg[d][1] for d in keys], dtype=float))


def interval(values: np.ndarray, lo: float = 2.5, hi: float = 97.5) -> tuple[float, float]:
    v = values[~np.isnan(values)]
    if len(v) == 0:
        return float("nan"), float("nan")
    return float(np.percentile(v, lo)), float(np.percentile(v, hi))


def diff_interval_by_day(days_a, flags_a, days_b, flags_b, rng, B) -> dict:
    """Rate in B minus rate in A, with a 95% interval from resampling sampling days in each period."""
    ka, na = clusters(days_a, flags_a)
    kb, nb = clusters(days_b, flags_b)
    if na.sum() == 0 or nb.sum() == 0:
        return {"diff_bp": None, "lo_bp": None, "hi_bp": None, "days_a": len(na), "days_b": len(nb)}
    d = cluster_rate_boot(kb, nb, rng, B) - cluster_rate_boot(ka, na, rng, B)
    lo, hi = interval(d)
    return {"diff_bp": bp(kb.sum() / nb.sum() - ka.sum() / na.sum()), "lo_bp": bp(lo), "hi_bp": bp(hi),
            "days_a": len(na), "days_b": len(nb)}


# ---------------------------------------------------------------- scoring

def auc(y: np.ndarray, p: np.ndarray) -> float:
    """Area under the ROC curve with average ranks for ties."""
    n1 = float(y.sum())
    n0 = float(len(y) - n1)
    if n1 == 0 or n0 == 0:
        return float("nan")
    order = np.argsort(p, kind="mergesort")
    _, inv, cnt = np.unique(p[order], return_inverse=True, return_counts=True)
    csum = np.cumsum(cnt)
    avg = csum - (cnt - 1) / 2.0
    ranks = np.empty(len(p))
    ranks[order] = avg[inv]
    return float((ranks[y == 1].sum() - n1 * (n1 + 1) / 2.0) / (n1 * n0))


def hits_at_k(y: np.ndarray, p: np.ndarray, k: int) -> float:
    """Expected number of exceedances among the k highest scores, ties at the cut shared evenly."""
    n = len(p)
    if k <= 0 or n == 0:
        return 0.0
    if k >= n:
        return float(y.sum())
    thr = np.partition(p, n - k)[n - k]
    above = p > thr
    tie = p == thr
    return float(y[above].sum() + (k - above.sum()) * y[tie].mean())


def recall_at_k(y: np.ndarray, p: np.ndarray, k: int) -> float:
    pos = float(y.sum())
    if k <= 0 or pos == 0:
        return float("nan")
    return hits_at_k(y, p, k) / pos


def hits_at_k_stable(y: np.ndarray, p: np.ndarray, k: int) -> int:
    """Exceedances among the first k rows after a stable sort by score, highest first."""
    idx = np.argsort(-p, kind="mergesort")[:k]
    return int(y[idx].sum())


def brier(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.mean((p - y) ** 2)) if len(y) else float("nan")


# ---------------------------------------------------------------- model

def fit_logit(X: np.ndarray, y: np.ndarray, l2: float = 1.0, iters: int = 60) -> np.ndarray:
    """Logistic regression by Newton steps with a ridge penalty (not on the intercept)."""
    X = np.hstack([np.ones((len(X), 1)), X])
    w = np.zeros(X.shape[1])
    reg = np.eye(X.shape[1]) * l2
    reg[0, 0] = 0.0
    for _ in range(iters):
        p = 1.0 / (1.0 + np.exp(-X @ w))
        g = X.T @ (p - y) + reg @ w
        H = (X * (p * (1 - p))[:, None]).T @ X + reg
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-8:
            break
    return w


def predict_logit(w: np.ndarray, X: np.ndarray) -> np.ndarray:
    X = np.hstack([np.ones((len(X), 1)), X])
    return 1.0 / (1.0 + np.exp(-(X @ w)))


def binom_tail_ge(k: int, n: int, p: float) -> float:
    """P(X >= k) for X ~ Binomial(n, p)."""
    if k <= 0:
        return 1.0
    if k > n:
        return 0.0
    return float(sum(math.comb(n, i) * p ** i * (1 - p) ** (n - i) for i in range(k, n + 1)))
