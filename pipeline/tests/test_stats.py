"""Tests for the numeric helpers. Needs numpy."""
import os
import sys
import unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402,F401

from aguas import stats as st  # noqa: E402


class Integers(unittest.TestCase):
    def test_a_rate_keeps_its_count(self):
        self.assertEqual(st.rate(3, 10), {"k": 3, "n": 10})
        self.assertIsInstance(st.rate(np.int64(3), np.int64(10))["k"], int)

    def test_units(self):
        self.assertEqual(st.bp(0.1234), 1234)
        self.assertEqual(st.bp(-0.05), -500)
        self.assertEqual(st.pm(0.2125), 212)
        self.assertEqual(st.micro(0.25), 250000)
        self.assertIsNone(st.bp(None))
        self.assertIsNone(st.bp(float("nan")))
        for v in (st.bp(0.5), st.pm(0.5), st.micro(0.5)):
            self.assertIs(type(v), int)

    def test_fraction_of_an_empty_rate_is_not_a_number(self):
        self.assertTrue(np.isnan(st.frac({"k": 0, "n": 0})))
        self.assertEqual(st.frac({"k": 1, "n": 4}), 0.25)


class Ranking(unittest.TestCase):
    def test_ties_at_the_cut_count_as_their_expected_share(self):
        y = np.array([1.0, 0.0, 1.0, 0.0])
        p = np.array([0.5, 0.5, 0.5, 0.5])
        self.assertAlmostEqual(st.hits_at_k(y, p, 2), 1.0)
        self.assertAlmostEqual(st.recall_at_k(y, p, 2), 0.5)

    def test_without_ties_it_is_a_plain_top_k(self):
        y = np.array([1.0, 0.0, 1.0, 0.0, 1.0])
        p = np.array([0.9, 0.8, 0.7, 0.2, 0.1])
        self.assertAlmostEqual(st.hits_at_k(y, p, 3), 2.0)
        self.assertEqual(st.hits_at_k_stable(y, p, 3), 2)
        self.assertAlmostEqual(st.recall_at_k(y, p, 3), 2 / 3)

    def test_asking_for_everything_finds_everything(self):
        y = np.array([1.0, 0.0, 1.0])
        p = np.array([0.1, 0.5, 0.9])
        self.assertAlmostEqual(st.recall_at_k(y, p, 3), 1.0)
        self.assertAlmostEqual(st.hits_at_k(y, p, 0), 0.0)

    def test_auc(self):
        y = np.array([0.0, 0.0, 1.0, 1.0])
        self.assertAlmostEqual(st.auc(y, np.array([0.1, 0.2, 0.8, 0.9])), 1.0)
        self.assertAlmostEqual(st.auc(y, np.array([0.9, 0.8, 0.2, 0.1])), 0.0)
        self.assertAlmostEqual(st.auc(y, np.array([0.5, 0.5, 0.5, 0.5])), 0.5)

    def test_brier(self):
        self.assertAlmostEqual(st.brier(np.array([1.0, 0.0]), np.array([0.5, 0.5])), 0.25)


class Logistic(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(7)
        x = rng.normal(size=400)
        self.X = x[:, None]                      # the fit adds the intercept itself
        self.y = (rng.random(400) < 1 / (1 + np.exp(-(0.5 + 2.0 * x)))).astype(float)

    def test_recovers_the_direction_and_is_repeatable(self):
        w = st.fit_logit(self.X, self.y)
        self.assertGreater(w[1], 1.0)
        self.assertTrue(np.array_equal(w, st.fit_logit(self.X, self.y)))
        p = st.predict_logit(w, self.X)
        self.assertTrue(((p > 0) & (p < 1)).all())
        self.assertGreater(st.auc(self.y, p), 0.8)

    def test_the_penalty_keeps_a_separable_fit_finite(self):
        X = np.r_[np.zeros(10), np.ones(10)][:, None]
        y = np.r_[np.zeros(10), np.ones(10)]
        w = st.fit_logit(X, y)
        self.assertTrue(np.isfinite(w).all())
        self.assertLess(abs(w[1]), 20)


class Resampling(unittest.TestCase):
    def test_days_are_the_unit(self):
        days = ["2026-01-05"] * 3 + ["2026-01-12"] * 2 + ["2026-01-19"]
        flags = [True, False, False, True, True, False]
        k, n = st.clusters(days, flags)
        self.assertEqual(sorted(zip(k.tolist(), n.tolist())), [(0, 1), (1, 3), (2, 2)])

    def test_same_seed_same_interval(self):
        k, n = np.array([1, 0, 2, 3, 0, 1]), np.array([3, 2, 4, 3, 5, 2])
        a = st.cluster_rate_boot(k, n, np.random.default_rng(1), 200)
        b = st.cluster_rate_boot(k, n, np.random.default_rng(1), 200)
        self.assertTrue(np.array_equal(a, b))
        lo, hi = st.interval(a)
        self.assertLessEqual(lo, k.sum() / n.sum())
        self.assertGreaterEqual(hi, k.sum() / n.sum())

    def test_difference_between_two_sets_of_days(self):
        da = [f"2010-01-{d:02d}" for d in range(1, 21) for _ in range(3)]
        db = [f"2020-01-{d:02d}" for d in range(1, 21) for _ in range(3)]
        fa = [i % 10 == 0 for i in range(60)]          # 10%
        fb = [i % 2 == 0 for i in range(60)]           # 50%
        d = st.diff_interval_by_day(da, fa, db, fb, np.random.default_rng(3), 300)
        self.assertEqual(d["diff_bp"], 4000)
        self.assertEqual((d["days_a"], d["days_b"]), (20, 20))
        self.assertGreater(d["lo_bp"], 0)
        self.assertTrue(all(type(v) is int for v in d.values()))

    def test_binomial_tail(self):
        self.assertAlmostEqual(st.binom_tail_ge(0, 10, 0.3), 1.0)
        self.assertAlmostEqual(st.binom_tail_ge(2, 2, 0.5), 0.25)
        self.assertAlmostEqual(st.binom_tail_ge(1, 2, 0.5), 0.75)


if __name__ == "__main__":
    unittest.main()
