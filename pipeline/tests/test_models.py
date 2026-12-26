"""Tests for the backtest frame, the baselines, the models and the rain experiment. Needs numpy.

All on the synthetic fixture and its synthetic rain: invented data, no network.
"""
import dataclasses
import os
import sys
import unittest
from datetime import date

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import models as m, weather  # noqa: E402


def flip(s):
    """The same sample with the opposite result and a different note."""
    high = not s.gt800
    return dataclasses.replace(s, raw="9000" if high else "30", value=9000 if high else 30, qualifier="", cens="",
                               gt800=high, ge800=high, gt2000=high,
                               rain="Intensa" if s.rain != "Intensa" else "Ausente")


class FrameRows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()
        cls.frame, cls.bt, cls.dev = helpers.backtest()

    def test_a_row_needs_five_earlier_samples_at_its_point(self):
        expect = sum(max(0, len(v) - m.MIN_HISTORY) for v in m.by_point(self.samples).values())
        self.assertEqual(len(self.frame.rows), expect)
        for name, col in self.frame.col.items():
            self.assertEqual(len(col), expect, name)
            self.assertTrue(np.isfinite(col.astype(float)).all(), name)

    def test_the_split_is_by_date(self):
        te = self.frame.col["test"]
        for row, is_test in zip(self.frame.rows, te):
            self.assertEqual(date.fromisoformat(row.day) >= m.SPLIT, bool(is_test))
        self.assertGreater(te.sum(), 0)
        self.assertGreater((~te).sum(), 0)

    def test_the_prior_is_the_rate_of_the_training_years(self):
        ys = [1.0 if s.gt800 else 0.0 for s in self.samples if date.fromisoformat(s.day) < m.SPLIT]
        self.assertAlmostEqual(self.frame.prior, sum(ys) / len(ys))

    def test_widths_match_the_feature_names(self):
        self.assertEqual(self.frame.col["fh"].shape[1], len(m.HIST_FEATURES))
        self.assertEqual(self.frame.col["xr_synthetic"].shape[1], len(m.RAIN_ADV_FEATURES))
        self.assertEqual(self.frame.col["xs_synthetic"].shape[1], len(m.RAIN_SAME_FEATURES))

    def test_strata_come_from_the_training_years_only(self):
        self.assertEqual(m.stratum_of(0.0), "clean")
        self.assertEqual(m.stratum_of(m.CLEAN_BELOW), "intermittent")
        self.assertEqual(m.stratum_of(m.CHRONIC_FROM), "chronic")
        bt = self.bt
        self.assertEqual(int(bt.clean.sum() + bt.mid.sum() + bt.chronic.sum()), len(bt.y))
        late = [flip(s) if s.day >= "2025-01-01" else s for s in self.samples]
        other = m.build_frame(late, prior=self.frame.prior)
        self.assertTrue(np.array_equal(other.col["frozen"], self.frame.col["frozen"]))


class NothingFromTheDayItself(unittest.TestCase):
    """The inputs labelled as known in advance must not move when the day's own result or note changes."""

    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()
        cls.rains = weather.rain_for(helpers.WEATHER, cls.points)
        cls.base = m.build_frame(cls.samples, prior=0.3, rains=cls.rains)
        pid = cls.points[0].id
        mine = [i for i, s in enumerate(cls.samples) if s.point == pid]
        cls.at = mine[len(mine) - 4]                           # a late sample with three more after it
        changed = list(cls.samples)
        changed[cls.at] = flip(changed[cls.at])
        cls.other = m.build_frame(changed, prior=0.3, rains=cls.rains)
        cls.row = next(i for i, r in enumerate(cls.base.rows) if r is cls.samples[cls.at])

    def test_advance_inputs_do_not_move(self):
        for name in ("fh", "fh2", "xr_synthetic", "frozen", "updated", "ewma", "roll20", "roll50", "prev", "off"):
            self.assertTrue(np.array_equal(self.base.col[name][self.row], self.other.col[name][self.row]), name)

    def test_the_outcome_and_the_note_do_move(self):
        self.assertNotEqual(self.base.col["y"][self.row], self.other.col["y"][self.row])
        self.assertFalse(np.array_equal(self.base.col["fd"][self.row], self.other.col["fd"][self.row]))

    def test_the_next_sample_sees_the_change(self):
        nxt = self.row + 1
        self.assertEqual(self.base.rows[nxt].point, self.base.rows[self.row].point)
        self.assertNotEqual(self.base.col["prev"][nxt], self.other.col["prev"][nxt])
        self.assertFalse(np.array_equal(self.base.col["fh2"][nxt], self.other.col["fh2"][nxt]))

    def test_models_are_labelled_by_what_they_may_see(self):
        _, bt, _ = helpers.backtest()
        for name, advance in bt.advance.items():
            sees_the_day = "notes" in name or "sameday" in name
            self.assertEqual(advance, not sees_the_day, name)


class Development(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frame, cls.bt, cls.dev = helpers.backtest()
        cls.by_id = {p["id"]: p for p in cls.dev["predictors"]}

    def test_every_baseline_and_model_is_there(self):
        need = {"official_status", "previous_sample", "rate_frozen", "rate_updated", "rate_ewma", "logit_advance",
                "logit_advance_updated", "logit_rain_advance_synthetic", "logit_rain_sameday_synthetic",
                "logit_notes"}
        self.assertLessEqual(need, set(self.by_id))
        self.assertIn("rain_advice", self.dev)

    def test_everything_is_compared_at_the_official_number_of_alerts(self):
        k = int(self.bt.off.sum())
        self.assertEqual(self.dev["official_alerts"], {"k": k, "n": len(self.bt.y)})
        pos = int(self.bt.y.sum())
        for pid, p in self.by_id.items():
            self.assertEqual(p["alerts"], k, pid)
            self.assertEqual(p["recall"]["n"], pos, pid)
            self.assertEqual(p["precision"]["n"], k, pid)
            self.assertEqual(p["recall"]["k"], p["precision"]["k"], pid)
            self.assertLessEqual(p["recall"]["k"], min(k, pos), pid)

    def test_the_status_row_is_a_plain_count(self):
        hits = int(((self.bt.off == 1) & (self.bt.y == 1)).sum())
        self.assertEqual(self.by_id["official_status"]["recall"]["k"], hits)
        prev = int(((self.frame.col["prev"][self.bt.te] == 1) & (self.bt.y == 1)).sum())
        self.assertLessEqual(abs(self.by_id["previous_sample"]["recall"]["k"] - prev), int(self.bt.off.sum()))

    def test_integers_only(self):
        for path, v in helpers.walk(self.dev):
            self.assertNotIsInstance(v, float, path)
            if helpers.is_rate(v):
                self.assertTrue(0 <= v["k"] <= v["n"], path)

    def test_strata_partition_the_test_years(self):
        st = self.dev["strata"]
        self.assertEqual(sum(st[s]["n"] for s in m.STRATA), self.dev["n_test"])
        self.assertEqual(sum(st[s]["exceedances"]["k"] for s in m.STRATA), self.dev["exceedances"]["k"])
        self.assertEqual(sum(st[s]["official_alerts"]["k"] for s in m.STRATA), self.dev["official_alerts"]["k"])

    def test_it_says_it_is_not_sealed(self):
        self.assertIs(self.dev["sealed"], False)
        self.assertIn("desenvolvimento", self.dev["label_pt"].lower())
        self.assertEqual(self.dev["bootstrap"]["unit"], "sampling week")

    def test_same_seed_same_numbers_and_another_seed_moves_only_intervals(self):
        again = m.evaluate(self.bt, B=helpers.BOOT)
        self.assertEqual(again, self.dev)
        other = m.evaluate(self.bt, B=helpers.BOOT, seed=5)
        self.assertNotEqual(other["pairs"], self.dev["pairs"])
        for a, b in zip(other["predictors"], self.dev["predictors"]):
            self.assertEqual((a["id"], a["recall"], a["precision"]), (b["id"], b["recall"], b["precision"]))

    def test_the_2000_target_is_scored_too(self):
        t = self.dev["target_2000"]
        self.assertEqual(t["exceedances"]["k"], int(self.bt.y2.sum()))
        self.assertTrue(t["predictors"])


class RainExperiment(unittest.TestCase):
    def test_the_answer_is_one_plain_word_with_its_interval(self):
        _, _, dev = helpers.backtest()
        x = dev["rain_experiment"]
        self.assertEqual(x["primary_product"], "synthetic")
        self.assertIn(x["answer"], ("yes", "no", "partly"))
        self.assertEqual(x["matched_alerts"], dev["official_alerts"]["k"])
        prod = x["products"]["synthetic"]
        for key in ("note_gain", "reanalysis_sameday_gain", "reanalysis_advance_gain",
                    "note_minus_reanalysis_sameday", "note_minus_reanalysis_advance"):
            self.assertLessEqual(prod[key]["lo_bp"], prod[key]["hi_bp"], key)
            self.assertIs(type(prod[key]["diff_bp"]), int, key)
        if x["answer_sameday"] == x["answer_advance"]:
            self.assertEqual(x["answer"], x["answer_sameday"])
        else:
            self.assertEqual(x["answer"], "partly")
        word = {"yes": "Sim", "no": "Não", "partly": "Em parte"}[x["answer"]]
        self.assertIn(word, x["text_pt"])
        self.assertIn("intervalo", x["text_pt"])

    def test_the_verdict_rule(self):
        def d(diff, lo, hi):
            return {"diff_bp": diff, "lo_bp": lo, "hi_bp": hi}
        note = d(200, 80, 320)
        # adds, and what is left cannot be told from zero, and most of the gain is there
        self.assertEqual(m.rain_verdict(d(160, 40, 280), d(40, -50, 130), note), "yes")
        # adds, but the note still adds more
        self.assertEqual(m.rain_verdict(d(90, 10, 170), d(110, 10, 210), note), "partly")
        # adds, the remainder's interval includes zero, yet under two thirds is recovered
        self.assertEqual(m.rain_verdict(d(100, 10, 190), d(100, -20, 220), note), "partly")
        # does not add
        self.assertEqual(m.rain_verdict(d(50, -40, 140), d(150, 50, 240), note), "no")
        self.assertEqual(m.rain_verdict(d(0, 0, 0), d(200, 80, 320), note), "no")
        # the note itself adds nothing: nothing to recover
        self.assertEqual(m.rain_verdict(d(90, 10, 170), d(-90, -200, 20), d(0, -100, 100)), "partly")
        self.assertEqual(m.rain_verdict(None, d(1, 0, 2), note), "not_run")
        self.assertEqual(m.rain_verdict(d(1, None, None), d(1, 0, 2), note), "not_run")

    def test_the_gains_are_differences_of_the_recalls_shown(self):
        _, _, dev = helpers.backtest()
        prod = dev["rain_experiment"]["products"]["synthetic"]
        r = prod["recall"]

        def bp(a, b):
            return round(10000 * (r[a]["k"] / r[a]["n"] - r[b]["k"] / r[b]["n"]))
        self.assertLessEqual(abs(prod["note_gain"]["diff_bp"] - bp("logit_notes", "logit_advance")), 60)
        self.assertLessEqual(abs(prod["reanalysis_advance_gain"]["diff_bp"]
                                 - bp("logit_rain_advance_synthetic", "logit_advance")), 60)

    def test_without_rain_on_disk_it_says_so(self):
        samples, _ = helpers.fixture()
        dev = m.evaluate(m.fit_backtest(m.build_frame(samples)), B=10)
        self.assertEqual(dev["rain_experiment"]["answer"], "not_run")
        self.assertIn("weather", dev["rain_experiment"]["why"])

    def test_a_record_with_no_test_years_is_reported_not_guessed(self):
        samples, _ = helpers.fixture()
        early = [s for s in samples if s.day < "2015-01-01"]
        dev = m.evaluate(m.fit_backtest(m.build_frame(early)), B=10)
        self.assertEqual(dev["available"], False)
        self.assertTrue(dev["reason"])


if __name__ == "__main__":
    unittest.main()
