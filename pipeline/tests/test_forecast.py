"""Tests for the sealed forecasts and their scoreboard. Needs numpy.

The scoring path is exercised the way it will run: forecasts are written from a
copy of the fixture that stops at some day, sealed, and then scored against the
whole fixture, where the results of the following days are "published".
"""
import dataclasses
import json
import os
import sys
import unittest
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import contract as c, forecast as fc, records, scoreboard as sb  # noqa: E402

ISSUED = helpers.ISSUED


def flip(s):
    high = not s.gt800
    return dataclasses.replace(s, raw="9000" if high else "30", value=9000 if high else 30, qualifier="", cens="",
                               gt800=high, ge800=high, gt2000=high)


class IssueTime(unittest.TestCase):
    def test_minutes_in_utc_and_nothing_else(self):
        self.assertEqual(fc.parse_issued("2026-12-26T03:00Z").hour, 3)
        for bad in ("2026-12-26", "2026-12-26T03:00:00Z", "2026-12-26T03:00", "26/12/2026 03:00"):
            with self.assertRaises(ValueError):
                fc.parse_issued(bad)

    def test_the_day_is_the_local_day(self):
        self.assertEqual(fc.local_day("2026-12-26T03:00Z"), date(2026, 12, 26))
        self.assertEqual(fc.local_day("2026-12-26T02:59Z"), date(2026, 12, 25))
        self.assertEqual(fc.day_begins(date(2026, 12, 26)), fc.parse_issued("2026-12-26T03:00Z"))


class Records(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()
        cls.frozen = fc.freeze(cls.samples, issued=ISSUED)
        cls.records, cls.model = fc.make(cls.samples, issued=ISSUED, frozen=cls.frozen)

    def test_one_per_point_and_day_for_the_week_ahead(self):
        today = fc.local_day(ISSUED)
        days = {(today + timedelta(days=h)).isoformat() for h in range(1, 8)}
        self.assertEqual(len(self.records), 8 * 7)
        self.assertEqual({r["target"] for r in self.records}, days)
        self.assertEqual(len({(r["point"], r["target"]) for r in self.records}), len(self.records))
        for r in self.records:
            self.assertEqual((date.fromisoformat(r["target"]) - today).days, r["horizon"])
            self.assertEqual(r["issued"], ISSUED)
            self.assertEqual(r["type"], "forecast")

    def test_fields_and_integers(self):
        need = {"type", "point", "target", "issued", "model", "inputs", "p800_pm", "p2000_pm", "b_status", "b_prev",
                "b_rate_pm", "b_ewma_pm", "alert800", "stratum", "horizon", "through", "fallback"}
        for r in self.records:
            self.assertEqual(set(r), need)
            for k, v in r.items():
                self.assertIn(type(v), (str, int, bool, type(None)), k)
            for k in ("p800_pm", "p2000_pm", "b_rate_pm", "b_ewma_pm"):
                self.assertTrue(0 <= r[k] <= 1000, k)
            self.assertLessEqual(r["p2000_pm"], r["p800_pm"] + 150)
            self.assertRegex(r["model"], r"^sha256:[0-9a-f]{64}$")
            self.assertRegex(r["inputs"], r"^sha256:[0-9a-f]{64}$")
        path = os.path.join(helpers.tmpdir(), "forecast.jsonl")
        records.write_jsonl(path, self.records)            # refuses floats
        self.assertEqual(helpers.read_jsonl(path), self.records)

    def test_same_inputs_and_issue_time_give_the_same_bytes(self):
        again, model = fc.make(self.samples, issued=ISSUED, frozen=self.frozen)
        self.assertEqual([fc.canonical(r) for r in again], [fc.canonical(r) for r in self.records])
        self.assertEqual(model, self.model)
        later, _ = fc.make(self.samples, issued="2026-12-26T04:00Z", frozen=self.frozen)
        self.assertEqual([r["p800_pm"] for r in later], [r["p800_pm"] for r in self.records])
        self.assertNotEqual(later[0]["issued"], self.records[0]["issued"])

    def test_the_hashes_are_of_the_content(self):
        body = {k: v for k, v in self.model.items() if k != "sha256"}
        self.assertEqual(fc.sha(body), self.model["sha256"])
        self.assertTrue(all(r["model"] == self.model["sha256"] for r in self.records))
        self.assertEqual(len({r["inputs"] for r in self.records}), len(self.records))
        self.assertEqual(fc.sha({"b": 1, "a": "é"}), fc.sha({"a": "é", "b": 1}))
        for w in self.model["w800_micro"] + self.model["w2000_micro"]:
            self.assertIs(type(w), int)

    def test_nothing_published_after_the_issue_day_is_used(self):
        today = fc.local_day(ISSUED).isoformat()
        self.assertTrue(any(s.day > today for s in self.samples), "the fixture should run past the issue day")
        future = [flip(s) if s.day > today else s for s in self.samples]
        recs, model = fc.make(future, issued=ISSUED, frozen=self.frozen)
        self.assertEqual(recs, self.records)
        self.assertEqual(model, self.model)
        self.assertLessEqual(self.records[0]["through"], today)
        self.assertEqual(self.model["fit_through"], self.records[0]["through"])

    def test_something_published_before_it_is_used(self):
        through = self.records[0]["through"]
        past = [flip(s) if s.day == through else s for s in self.samples]
        recs, model = fc.make(past, issued=ISSUED, frozen=self.frozen)
        self.assertNotEqual(model["sha256"], self.model["sha256"])
        self.assertNotEqual([r["inputs"] for r in recs], [r["inputs"] for r in self.records])

    def test_the_simple_rules_travel_with_each_forecast(self):
        today = fc.local_day(ISSUED).isoformat()
        last = {}
        for s in self.samples:
            if s.day <= today:
                last[s.point] = s
        for r in self.records:
            self.assertEqual(r["b_status"], last[r["point"]].status == "impropria")
            self.assertEqual(r["b_prev"], bool(last[r["point"]].gt800))
            self.assertEqual(r["stratum"], self.frozen["strata"][r["point"]])
            self.assertEqual(r["alert800"], r["p800_pm"] >= self.frozen["threshold_pm"])
            self.assertIs(r["fallback"], False)

    def test_a_point_with_little_history_falls_back_to_its_rate(self):
        early = [s for s in self.samples if s.day <= "2010-01-25"]
        frozen = fc.freeze(early, issued="2010-01-26T03:00Z")
        recs, _ = fc.make(early, issued="2010-01-26T03:00Z", frozen=frozen)
        self.assertTrue(recs)
        for r in recs:
            self.assertIs(r["fallback"], True)
            self.assertEqual(r["p800_pm"], r["b_rate_pm"])
            self.assertIsNone(r["p2000_pm"])

    def test_a_point_no_longer_sampled_gets_no_forecast(self):
        gone = self.points[0].id
        rows = [s for s in self.samples if not (s.point == gone and s.day > "2014-12-31")]
        recs, _ = fc.make(rows, issued=ISSUED, frozen=self.frozen)
        self.assertEqual({r["point"] for r in recs}, {p.id for p in self.points} - {gone})

    def test_a_point_that_is_not_in_the_frozen_file_is_intermittent(self):
        # the pre-registration says so, whatever the point's own rate is
        gone = self.points[1].id
        frozen = dict(self.frozen, strata={k: v for k, v in self.frozen["strata"].items() if k != gone})
        self.assertEqual(self.frozen["strata"][gone], "chronic")
        recs, _ = fc.make(self.samples, issued=ISSUED, frozen=frozen)
        self.assertEqual({r["stratum"] for r in recs if r["point"] == gone}, {"intermittent"})
        self.assertEqual({r["stratum"] for r in recs if r["point"] != gone},
                         {v for k, v in frozen["strata"].items()})

    def test_the_horizon_can_be_shorter(self):
        recs, _ = fc.make(self.samples, issued=ISSUED, frozen=self.frozen, horizon=2)
        self.assertEqual(len(recs), 8 * 2)


class Frozen(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()

    def test_it_holds_what_the_experiment_fixes(self):
        fz = fc.freeze(self.samples, issued=ISSUED)
        self.assertEqual(fz, fc.freeze(self.samples, issued=ISSUED))
        self.assertEqual(set(fz["strata"]), {p.id for p in self.points})
        self.assertLessEqual(set(fz["strata"].values()), {"clean", "intermittent", "chronic"})
        self.assertTrue(0 < fz["threshold_pm"] < 1000)
        self.assertEqual(fz["sha256"], fc.sha({k: v for k, v in fz.items() if k != "sha256"}))
        self.assertEqual(fz["spec"], fc.SPEC)
        self.assertLessEqual(fz["data_through"], fc.local_day(ISSUED).isoformat())
        for _, v in helpers.walk(fz):
            self.assertNotIsInstance(v, float)

    def test_it_is_written_once(self):
        path = os.path.join(helpers.tmpdir(), "audit", "experiment_frozen.json")
        first, created = fc.load_or_freeze(path, self.samples, issued="2026-12-01T03:00Z")
        self.assertTrue(created)
        second, created = fc.load_or_freeze(path, self.samples, issued=ISSUED)
        self.assertFalse(created)
        self.assertEqual(second, first)
        third, created = fc.load_or_freeze(path, self.samples, issued=ISSUED, refreeze=True)
        self.assertTrue(created)
        self.assertEqual(third["frozen_at"], ISSUED)
        self.assertNotEqual(third["sha256"], first["sha256"])


class Sealing(unittest.TestCase):
    def setUp(self):
        self.samples, _ = helpers.fixture()
        self.frozen = fc.freeze(self.samples, issued=ISSUED)
        self.records, _ = fc.make(self.samples, issued=ISSUED, frozen=self.frozen)
        self.dir = os.path.join(helpers.tmpdir(), "sealed", "forecasts")

    def test_a_batch_is_kept_and_read_back(self):
        path = fc.seal(self.records, self.dir)
        self.assertEqual(os.listdir(self.dir), [os.path.basename(path)])
        self.assertEqual(fc.read_sealed(self.dir), self.records)
        self.assertEqual(fc.seal(self.records, self.dir), path)       # sealing the same bytes again is harmless

    def test_a_sealed_batch_is_never_replaced(self):
        fc.seal(self.records, self.dir)
        changed = [dict(r) for r in self.records]
        changed[0]["p800_pm"] = (changed[0]["p800_pm"] + 1) % 1000
        with self.assertRaises(RuntimeError):
            fc.seal(changed, self.dir)
        self.assertEqual(fc.read_sealed(self.dir), self.records)

    def test_nothing_to_seal(self):
        self.assertEqual(fc.seal([], self.dir), "")
        self.assertEqual(fc.read_sealed(self.dir), [])


def daily_batches(samples, first: date, last: date, frozen):
    """What a daily job would have sealed: each morning it sees only what was published by then."""
    out = []
    d = first
    while d <= last:
        issued = d.isoformat() + "T03:00Z"                 # midnight local time
        known = [s for s in samples if s.day <= d.isoformat()]
        recs, _ = fc.make(known, issued=issued, frozen=frozen)
        out.append(recs)
        d += timedelta(days=1)
    return out


class Scoring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.full, _ = helpers.fixture()
        raw = helpers.truncated_fixture("2026-10-31")
        cls.then, _ = c.load_samples(raw)
        cls.frozen = fc.freeze(cls.then, issued="2026-11-01T03:00Z")
        cls.dir = os.path.join(helpers.tmpdir(), "sealed", "forecasts")
        for batch in daily_batches(cls.full, date(2026, 11, 1), date(2026, 12, 20), cls.frozen):
            fc.seal(batch, cls.dir)
        cls.sealed = fc.read_sealed(cls.dir)
        cls.score = sb.score_sealed(cls.sealed, cls.full, cls.frozen, B=helpers.BOOT)

    def test_the_truncated_copy_knows_nothing_later(self):
        last = max(s.day for s in self.then)
        self.assertLessEqual(last, "2026-10-31")
        self.assertGreater(last, "2026-10-01")
        self.assertEqual(self.frozen["data_through"], last)
        self.assertEqual(sb.score_sealed(self.sealed, self.then, self.frozen, B=10)["scored"], 0)

    def test_published_results_are_scored(self):
        after = {(s.point, s.day) for s in self.full if "2026-11-02" <= s.day <= "2026-12-27"}
        self.assertEqual(self.score["scored"], len(after))
        self.assertGreater(self.score["scored"], 40)
        self.assertEqual(self.score["batches"], 50)
        self.assertEqual(self.score["forecasts"], len(self.sealed))
        self.assertIs(self.score["sealed"], True)

    def test_the_forecast_that_counts_is_the_last_one_before_the_day(self):
        prim = sb.primary_forecasts(self.sealed)
        for (point, target), r in list(prim.items())[::17]:
            self.assertLess(fc.parse_issued(r["issued"]), fc.day_begins(date.fromisoformat(target)))
            rivals = [x["issued"] for x in self.sealed if (x["point"], x["target"]) == (point, target)]
            self.assertEqual(r["issued"], max(rivals))
        # While the daily job ran, the forecast that counts is the day-ahead one; after its last
        # morning only the longer horizons are left.
        self.assertTrue(all(r["horizon"] == 1 for (_, target), r in prim.items() if target <= "2026-12-21"))
        self.assertTrue(all(r["horizon"] > 1 for (_, target), r in prim.items() if target > "2026-12-21"))
        self.assertEqual(sum(self.score["scored_by_horizon"].values()), self.score["scored"])
        self.assertGreater(self.score["scored_by_horizon"]["1"], self.score["scored"] // 2)

    def test_a_forecast_written_once_the_day_has_begun_does_not_count(self):
        r = dict(self.sealed[0])
        day = date.fromisoformat(r["target"])
        late = dict(r, issued=day.isoformat() + "T03:00Z")            # local midnight of the day itself
        in_time = dict(r, issued=day.isoformat() + "T02:59Z")
        self.assertEqual(sb.primary_forecasts([late]), {})
        self.assertEqual(list(sb.primary_forecasts([late, in_time]).values()), [in_time])
        self.assertEqual(sb.primary_forecasts([dict(r, type="sample")]), {})

    def test_the_table_compares_at_the_official_alert_count(self):
        blk = self.score["all"]
        ids = [p["id"] for p in blk["predictors"]]
        self.assertEqual(ids, ["official_status", "previous_sample", "rate_updated", "rate_ewma", "model"])
        prim = sb.primary_forecasts(self.sealed)
        out = {(s.point, s.day): s for s in reversed(self.full) if s.value is not None}
        rows = [(r, out[k]) for k, r in prim.items() if k in out]
        pos = sum(1 for _, s in rows if s.gt800)
        alerts = sum(1 for r, _ in rows if r["b_status"])
        caught = sum(1 for r, s in rows if r["b_status"] and s.gt800)
        self.assertEqual(blk["exceedances"], {"k": pos, "n": len(rows)})
        self.assertEqual(blk["official_alerts"], {"k": alerts, "n": len(rows)})
        self.assertEqual(blk["predictors"][0]["recall"], {"k": caught, "n": pos})
        for p in blk["predictors"]:
            self.assertEqual(p["alerts"], alerts)
            self.assertEqual(p["recall"]["n"], pos)
        self.assertIn(blk["strongest_baseline"], ids[:4])
        self.assertEqual(blk["low_tier"]["below_pm"], fc.SPEC["low_tier_below_pm"])
        for path, v in helpers.walk(self.score):
            self.assertNotIsInstance(v, float, path)

    def test_the_primary_set_leaves_the_chronic_stratum_out(self):
        chronic = self.score["strata"]["chronic"]["scored"]
        self.assertGreater(chronic, 0)
        self.assertEqual(self.score["primary"]["scored"], self.score["season"]["scored"] - chronic)
        self.assertEqual(self.score["season"]["scored"], self.score["all"]["scored"])   # November and December

    def test_nothing_is_decided_before_a_whole_anchored_season(self):
        rule = self.score["pass_rule"]
        self.assertIsNone(rule["passed"])
        self.assertTrue(rule["why_not_decided"])
        self.assertIs(self.score["gate"]["counts"], False)
        self.assertTrue(self.score["gate"]["why"])
        anchored = sb.score_sealed(self.sealed, self.full, self.frozen, B=10, anchored=True)
        self.assertIs(anchored["gate"]["counts"], True)
        self.assertIsNone(anchored["pass_rule"]["passed"])            # two months are not a season

    def test_scoring_is_repeatable(self):
        self.assertEqual(sb.score_sealed(self.sealed, self.full, self.frozen, B=helpers.BOOT), self.score)


class PassRule(unittest.TestCase):
    def block(self, diff=700, lo=100, skill=800, low=(5, 300)):
        return {"margin_over_strongest_baseline": {"diff_bp": diff, "lo_bp": lo, "hi_bp": diff + 600},
                "brier_skill_vs_rate_updated_bp": skill, "low_tier": {"observed": {"k": low[0], "n": low[1]}}}

    def test_all_three_criteria_over_a_whole_anchored_season(self):
        self.assertIs(sb.pass_rule(self.block(), True, True)["passed"], True)

    def test_each_criterion_can_fail_it(self):
        self.assertIs(sb.pass_rule(self.block(diff=499), True, True)["passed"], False)
        self.assertIs(sb.pass_rule(self.block(lo=0), True, True)["passed"], False)
        self.assertIs(sb.pass_rule(self.block(skill=499), True, True)["passed"], False)
        self.assertIs(sb.pass_rule(self.block(low=(15, 300)), True, True)["passed"], False)

    def test_it_stays_open_without_a_season_an_anchor_or_enough_forecasts(self):
        self.assertIsNone(sb.pass_rule(self.block(), False, True)["passed"])
        self.assertIsNone(sb.pass_rule(self.block(), True, False)["passed"])
        thin = sb.pass_rule(self.block(low=(0, 199)), True, True)
        self.assertIsNone(thin["passed"])
        self.assertIn("too few", thin["why_not_decided"])
        self.assertIsNone(sb.pass_rule({"scored": 0}, True, True)["passed"])

    def test_a_season_runs_from_early_november_to_late_march(self):
        def rows(first, last):
            return [({"target": first}, None), ({"target": last}, None)]
        self.assertTrue(sb._whole_season(rows("2026-11-03", "2027-03-29")))
        self.assertFalse(sb._whole_season(rows("2026-12-01", "2027-03-29")))
        self.assertFalse(sb._whole_season(rows("2026-11-03", "2027-02-28")))
        self.assertFalse(sb._whole_season([]))


class EndToEnd(unittest.TestCase):
    """Two runs of the command against the same output folder, a month apart."""

    @classmethod
    def setUpClass(cls):
        cls.out = helpers.tmpdir()
        cls.first = helpers.run_audit(raw=helpers.truncated_fixture("2026-11-30"), out=cls.out,
                                      issued="2026-12-01T03:00Z", seal=True)
        cls.second = helpers.run_audit(out=cls.out, issued=helpers.ISSUED)

    def test_the_first_run_seals_and_scores_nothing(self):
        self.assertEqual(self.first["summary"]["sealed_scored"], 0)
        self.assertIs(self.first["report"]["forecasts"]["sealed_this_run"], True)
        self.assertIs(self.first["summary"]["frozen_written"], True)
        self.assertEqual(os.listdir(os.path.join(self.out, "sealed", "forecasts")), ["20261201T0300Z.jsonl"])
        self.assertEqual(self.first["scoreboard"]["sealed"]["forecasts"], 56)
        types = {f["claim"]["template"] for f in self.first["findings"]}
        self.assertNotIn("forecast_scored.sealed.v1", types)

    def test_the_second_run_scores_what_has_been_published_since(self):
        sealed = self.second["scoreboard"]["sealed"]
        week = {(s.point, s.day) for s in helpers.fixture()[0] if "2026-12-02" <= s.day <= "2026-12-08"}
        self.assertEqual(sealed["scored"], len(week))
        self.assertGreater(sealed["scored"], 0)
        self.assertIs(self.second["report"]["forecasts"]["sealed_this_run"], False)
        self.assertEqual(sealed["batches"], 1)
        self.assertIn("predictors", sealed["all"])

    def test_the_frozen_values_survive_the_second_run(self):
        self.assertIs(self.second["summary"]["frozen_written"], False)
        self.assertEqual(self.second["frozen"], self.first["frozen"])
        self.assertEqual(self.second["scoreboard"]["sealed"]["frozen_sha256"], self.first["frozen"]["sha256"])
        self.assertEqual(self.second["report"]["experiment_frozen"]["frozen_at"], "2026-12-01T03:00Z")

    def test_the_two_sections_are_labelled_apart(self):
        board = self.second["scoreboard"]
        self.assertIs(board["development"]["sealed"], False)
        self.assertIs(board["sealed"]["sealed"], True)
        self.assertRegex(board["preregistration_sha256"], r"^[0-9a-f]{64}$")

    def test_a_scored_set_becomes_a_finding(self):
        found = [f for f in self.second["findings"] if f["claim"]["template"] == "forecast_scored.sealed.v1"]
        self.assertEqual(len(found), 1)
        f = found[0]
        self.assertEqual(f["tier"], "T3")
        self.assertEqual(f["claim"]["params"]["scored"], self.second["scoreboard"]["sealed"]["scored"])
        self.assertEqual(f["claim"]["params"]["counts_toward_gate"], "no")
        self.assertEqual([a["name"] for a in f["attacks"]], ["alt_baseline"])
        self.assertIn("ainda não contam", f["claim"]["text_pt"])
        self.assertEqual(json.loads(json.dumps(f)), f)


if __name__ == "__main__":
    unittest.main()
