"""Tests for docs/evals: what may reach the public page, and that the page is not behind the code. Needs numpy."""
import copy
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import evals  # noqa: E402

HEX = "ab" * 32
POINT = "07-praia-do-exemplo"


def write(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(value, fh)


def jsonl(path, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row) + "\n")


# the states of twelve invented findings, as a review that was sealed with the day left them
REVIEWED = {f"f-{i:02d}": state for i, state in enumerate(
    ["published"] * 6 + ["downgraded"] * 3 + ["needs_human"] * 2 + ["blocked"])}


def review_summary(path, states, at):
    """What the reviewer writes next to the findings: the ones that may be shown in full, the others as an id."""
    shown = ("published", "downgraded")
    counts = {state: sum(1 for s in states.values() if s == state)
              for state in ("published", "downgraded", "blocked", "needs_human", "review_unavailable")}
    write(path, {"schema": 1, "generated_at": at, "reviewer": "some-model-1", "counts": counts, "notes_withheld": 4,
                 "findings": [{"finding": {"id": i, "claim": {"text_pt": "No Ponto 07, 55%."}}, "state": s,
                               "verdict": {"notes": "a note written by the reviewer"}}
                              for i, s in states.items() if s in shown],
                 "withheld": [{"finding_id": i, "state": s, "type": "exceedance_run", "reason_codes": ["thin_evidence"]}
                              for i, s in states.items() if s not in shown]})


def real_run(root, *, synthetic=False, kind="real"):
    """A folder shaped like a run on the real export, with the kind of content that must never leave it."""
    gain = {"diff_bp": 345, "lo_bp": 123, "hi_bp": 567}
    write(os.path.join(root, "audit", "scoreboard.json"), {
        "synthetic": synthetic, "generated_at": "2026-12-26T20:34Z", "data_through": "2026-12-21",
        "preregistration_sha256": HEX,
        "development": {
            "exceedances": {"k": 1234, "n": 5678}, "prior_rate_pm": 111, "n_train": 8642, "n_test": 5678,
            "train_years": [2003, 2021], "test_years": [2022, 2026], "strongest_baseline": "rate_ewma",
            "bootstrap": {"unit": "sampling week", "resamples": 300, "seed": 1},
            "predictors": [
                {"id": "official_status", "kind": "rule", "recall": {"k": 987, "n": 1234}},
                {"id": "rate_ewma", "kind": "rate", "recall": {"k": 1001, "n": 1234}},
                {"id": "logit_notes", "kind": "model", "recall": {"k": 1099, "n": 1234},
                 "vs": {"strongest_baseline": {"diff_bp": 794, "lo_bp": 402, "hi_bp": 915}}},
                {"id": "logit_advance_updated", "kind": "model", "recall": {"k": 1033, "n": 1234},
                 "vs": {"strongest_baseline": {"diff_bp": 260, "lo_bp": -40, "hi_bp": 530,
                                               "ge_500bp": {"k": 21, "n": 300}, "le_0": {"k": 17, "n": 300}}}}],
            "rain_experiment": {
                "primary_product": "era5", "text_pt": "Com a chuva do dia, a reanálise acrescenta 3,4 pontos.",
                "products": {"era5": {"note_gain": gain, "reanalysis_sameday_gain": gain,
                                      "reanalysis_advance_gain": gain, "answer_sameday": "yes",
                                      "answer_advance": "partly"},
                             "best": {"answer_sameday": "no", "answer_advance": "no"}}}},
        "sealed": {"forecasts": 70, "batches": 1, "scored": 0, "frozen_sha256": "sha256:" + HEX,
                   "gate": {"counts": False, "why": "a sentence written by the pipeline"},
                   "strata": {"chronic": {"scored": 0}}}})
    write(os.path.join(root, "audit", "model.json"), {
        "spec": {"name": "logit_advance_updated", "version": 1, "features": ["rate"]}, "fit_through": "2026-12-21",
        "n_fit": 4321, "prior_micro": 111222, "w800_micro": [1, 2, 3], "sha256": "sha256:" + HEX})
    write(os.path.join(root, "audit", "experiment_frozen.json"), {"strata": {POINT: "chronic"},
                                                                  "stratum_rate_pm": {POINT: 777}})
    write(os.path.join(root, "audit", "findings.json"), {"findings": [{"id": "f-1", "text_pt": "No Ponto 07, 55%."}]})
    write(os.path.join(root, "audit", "report.json"), {"point_changes": [{"point": POINT, "diff_bp": -1600}]})
    write(os.path.join(root, "proof", "log.json"), {"schema": 1, "kind": kind, "days": [
        {"seq": 0, "day": "2026-12-26", "hash": HEX, "anchors": 2}]})
    write(os.path.join(root, "proof", "days", "2026-12-26", "manifest.json"), {
        "code": "git:" + "c" * 40, "created_at": "2026-12-26T20:38:52Z", "day": "2026-12-26", "kind": kind,
        "prev": None, "seq": 0, "trees": {"forecast": {"n": 70, "root": HEX}, "sample": {"n": 9876, "root": HEX}}})
    # two reviews: the one whose decisions were sealed with the day, and a later one of a later run of the audit
    jsonl(os.path.join(root, "proof", "days", "2026-12-26", "records", "review.jsonl"),
          [{"type": "review", "finding": i, "state": s, "reasons": ["a reason"]} for i, s in REVIEWED.items()])
    review_summary(os.path.join(root, "oversight", "published.json"), REVIEWED, "2026-12-26T20:38:51Z")
    later = dict(REVIEWED, **{"f-06": "published", "f-99": REVIEWED["f-00"]})
    del later["f-00"]
    review_summary(os.path.join(root, "oversight-recheck-2026-12-26", "published.json"), later, "2026-12-26T20:52:22Z")
    return root


class RealRun(unittest.TestCase):
    """Of a run on the agency's export, fingerprints and a short list of preliminary results may be copied."""

    def test_nothing_but_fingerprints_dates_the_forecast_tally_flags_and_the_short_list(self):
        block = evals.real_block(real_run(helpers.tmpdir()))
        text = json.dumps(block)
        for leak in (POINT, "praia", "chronic", "official_status", "1234", "5678", "987", "111", "777", "4321",
                     "9876", "Ponto", "a sentence written by the pipeline", "features", "w800",
                     # how any rule scores, which rule does best, the recall of the model, the samples behind them
                     "rate_ewma", "strongest", "recall", "1001", "1033", "8642", "logit_notes", "794",
                     # the sizes in the rain experiment, the other product, the pipeline's sentence about it
                     "345", "123", "567", "best", "acrescenta",
                     # what a finding says, what the reviewer wrote about it, which finding ended where
                     "a note written by the reviewer", "thin_evidence", "exceedance_run", "f-0", "a reason"):
            self.assertNotIn(leak, text, leak)
        self.assertEqual(block["forecasts"], {"sealed": 70, "batches": 1, "scored": 0, "count_toward_pass_rule": False})
        self.assertEqual(block["frozen_values_sha256"], HEX)                 # the prefix is dropped
        self.assertEqual(sorted(block["files_sha256"]), sorted(evals.REAL_FILES))
        day = block["proof_log"][0]
        self.assertEqual(day["trees"]["sample"], {"root_sha256": HEX})                 # no count of samples
        self.assertEqual((day["manifest_sha256"], day["timestamp_tokens"], day["previous_sha256"]), (HEX, 2, None))

    def test_the_short_list_is_the_margin_the_rain_answers_and_the_review_counts(self):
        res = evals.real_block(real_run(helpers.tmpdir()))["results"]
        self.assertEqual(sorted(res), ["backtest", "computed_on", "rain", "reviews", "status"])
        self.assertEqual((res["status"], res["computed_on"]), ("preliminary", "2026-12-26"))
        self.assertEqual(res["backtest"], {
            "model": "logit_advance_updated", "train_years": [2003, 2021], "test_years": [2022, 2026],
            "resamples": 300, "margin": {"diff_bp": 260, "lo_bp": -40, "hi_bp": 530}, "pass_rule_margin_bp": 500,
            "clears_bar": False})
        self.assertEqual(res["rain"], {"product": "era5", "answer_sameday": "yes", "answer_advance": "partly"})
        first, second = res["reviews"]
        counts = ("published", "downgraded", "needs_human", "blocked", "review_unavailable")
        self.assertEqual([first[c] for c in counts], [6, 3, 2, 1, 0])
        self.assertEqual([second[c] for c in counts], [7, 2, 2, 1, 0])
        self.assertEqual((first["generated_at"], first["reviewer"]), ("2026-12-26T20:38:51Z", "some-model-1"))
        # only the review whose decisions are the sealed records, finding by finding, is tied to the day
        self.assertEqual((first["sealed_day"], second["sealed_day"]), ("2026-12-26", None))

    def test_a_review_by_the_stub_is_not_a_measurement(self):
        root = real_run(helpers.tmpdir())
        for folder in ("oversight", "oversight-recheck-2026-12-26"):
            path = os.path.join(root, folder, "published.json")
            with open(path, encoding="utf-8") as fh:
                pub = json.load(fh)
            write(path, dict(pub, reviewer="stub"))
        self.assertEqual(evals.real_block(root)["results"]["reviews"], [])

    def test_a_run_without_the_margin_or_the_rain_says_so(self):
        root = real_run(helpers.tmpdir())
        path = os.path.join(root, "audit", "scoreboard.json")
        with open(path, encoding="utf-8") as fh:
            sb = json.load(fh)
        del sb["development"]["predictors"][-1]["vs"]
        sb["development"]["rain_experiment"]["products"]["era5"]["answer_advance"] = "not_run"
        write(path, sb)
        block = evals.real_block(root)
        self.assertIsNone(block["results"]["backtest"])
        self.assertIsNone(block["results"]["rain"])
        page = evals.render({"generated": "2026-12-27", "fixture": evals.fixture_block(), "calibration": None,
                             "real_run": block})
        self.assertIn("The margin could not be computed on this run.", page)
        self.assertIn("The rain experiment was not run on this record.", page)
        self.assertNotIn("None", page)

    def test_the_check_refuses_anything_added_to_the_short_list(self):
        good = evals.real_block(real_run(helpers.tmpdir()))
        evals.check_real(good)
        for path, value in (
                (("status",), "final"), (("computed_on",), "yesterday"), (("note",), "the official status misses"),
                (("backtest", "model"), "logit_notes"), (("backtest", "model"), "official_status"),
                (("backtest", "strongest_simple_rule"), "rate_ewma"), (("backtest", "model_recall_bp"), 7280),
                (("backtest", "n_test"), 5678), (("backtest", "clears_bar"), True),
                (("backtest", "margin", "diff_bp"), 2.6), (("backtest", "margin", "weeks"), 480),
                (("backtest", "train_years"), [2003, 2021, 8642]),
                (("rain", "answer_advance"), "nearly"), (("rain", "sameday_gain"), {"diff_bp": 345}),
                (("rain", "product"), "the best of three"),
                (("reviews", 0, "reviewer"), "a model, on Ponto 07"), (("reviews", 0, "published"), -1),
                (("reviews", 0, "finding"), "f-00"), (("reviews", 0, "sealed_day"), "the day before"),
                (("reviews", 0, "generated_at"), "2026-12-26")):
            bad = copy.deepcopy(good)
            at = bad["results"]
            for step in path[:-1]:
                at = at[step]
            at[path[-1]] = value
            with self.assertRaises(ValueError, msg=str(path)):
                evals.check_real(bad)
        bad = copy.deepcopy(good)
        bad["results"]["reviews"].append("a sentence")
        with self.assertRaises(ValueError):
            evals.check_real(bad)

    def test_the_check_refuses_a_rate_a_float_and_a_sentence(self):
        good = evals.real_block(real_run(helpers.tmpdir()))
        evals.check_real(good)
        for path, value in ((("forecasts", "recall_bp"), 7280), (("forecasts", "sealed"), 0.5),
                            (("model", "name"), "Praia do Exemplo"), (("data_through",), "about a week ago"),
                            (("note",), "55% of samples"), (("proof_log", 0, "code"), "main"),
                            (("proof_log", 0, "trees", "sample", "records"), 9876)):
            bad = copy.deepcopy(good)
            at = bad
            for step in path[:-1]:
                at = at[step]
            at[path[-1]] = value
            with self.assertRaises(ValueError, msg=str(path)):
                evals.check_real(bad)

    def test_a_synthetic_folder_is_not_taken_for_the_real_run(self):
        with self.assertRaises(ValueError):
            evals.real_block(real_run(helpers.tmpdir(), synthetic=True))
        with self.assertRaises(ValueError):
            evals.real_block(real_run(helpers.tmpdir(), kind="synthetic"))

    def test_no_run_on_disk_is_not_an_error(self):
        self.assertIsNone(evals.real_block(helpers.tmpdir()))


def calibration(**over):
    rate = {"k": 0, "n": 60, "rate_bp": 0, "lo_bp": 0, "hi_bp": 602}
    cal = {"schema": 1, "reviewer": "some-model-1", "measures": "planted errors about an invented city",
           "models_seen": ["some-model-1"], "prompt_hash": "sha256:" + HEX, "effort": "high", "seed": "1",
           "per_class": 60, "clean_controls": 60, "release_rule": {"min_n": 60, "min_caught": 55},
           "classes": {"causal_wording": {"planted": 60, "reviewed": 60, "caught": 60, "missed": 0, "miss": dict(rate),
                                          "reason_matched": 60, "unavailable": 0, "stopped_by_code_anyway": 0,
                                          "meets_release_rule": True, "examples": ["a case, word for word"]}},
           "all_planted": {"reviewed": 60, "caught": 60, "missed": 0, "miss": dict(rate)},
           "clean": {"controls": 60, "reviewed": 60, "false_alarms": 0, "false_alarm": dict(rate), "unavailable": 0},
           "calls_this_run": 120, "cached_this_run": 0, "cost_this_run_usd_micro": 5_500_000,
           "cost_all_verdicts_usd_micro": 5_500_000, "complete": True, "stopped": None,
           "started_at": "2026-12-26T20:08:45Z", "finished_at": "2026-12-26T20:17:39Z", "ledger_path": "/home/someone/x"}
    cal.update(over)
    path = os.path.join(helpers.tmpdir(), "calibration.json")
    write(path, cal)
    return path


class Calibration(unittest.TestCase):
    def test_the_summary_is_copied_key_by_key(self):
        block = evals.calibration_block(calibration())
        text = json.dumps(block)
        self.assertNotIn("word for word", text)
        self.assertNotIn("/home/someone", text)
        self.assertEqual(block["prompt_hash"], HEX)
        self.assertEqual(block["classes"]["causal_wording"]["miss"]["hi_bp"], 602)
        self.assertRegex(block["source_sha256"], r"^[0-9a-f]{64}$")

    def test_a_stub_or_unfinished_run_is_not_a_measurement(self):
        self.assertIsNone(evals.calibration_block(calibration(reviewer="stub")))
        self.assertIsNone(evals.calibration_block(calibration(complete=False)))


class Fixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.block = evals.fixture_block()

    def test_the_block_names_the_model_and_the_rule_it_is_held_against(self):
        bt = self.block["backtest"]
        ids = [p["id"] for p in bt["predictors"]]
        self.assertIn(bt["preregistered_model"], ids)
        self.assertIn(bt["strongest_simple_rule"], ids)
        for p in bt["predictors"]:
            margin = p["margin_over_strongest"]
            if p["kind"] == "model":
                self.assertEqual(sorted(margin), ["diff_bp", "hi_bp", "lo_bp"], p["id"])
            else:
                self.assertIsNone(margin, p["id"])
        self.assertEqual(bt["pass_rule_margin_bp"], 500)

    def test_a_second_run_gives_the_same_block(self):
        self.assertEqual(evals.fixture_block(), self.block)

    def test_no_float_reaches_the_numbers(self):
        json.loads(evals.dumps({"fixture": self.block}), parse_float=lambda t: self.fail(f"a float: {t}"))


class Page(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = evals.fixture_block()
        cls.real = evals.real_block(real_run(helpers.tmpdir()))
        cls.cal = evals.calibration_block(calibration())

    def build(self, existing, **kw):
        with mock.patch.object(evals, "fixture_block", return_value=self.fixture):
            return evals.build(existing, generated="2026-12-27", **kw)

    def test_a_block_whose_source_is_not_on_this_machine_is_kept(self):
        before = {"calibration": self.cal, "real_run": self.real}
        after = self.build(before, calibration_path=os.path.join(helpers.tmpdir(), "nothing.json"), real_dir=None)
        self.assertEqual(after["calibration"], self.cal)
        self.assertEqual(after["real_run"], self.real)

    def test_a_kept_block_is_checked_again(self):
        tampered = copy.deepcopy(self.real)
        tampered["forecasts"]["recall_bp"] = 7280
        with self.assertRaises(ValueError):
            self.build({"real_run": tampered}, calibration_path=None, real_dir=None)

    def test_the_page_renders_with_and_without_the_optional_blocks(self):
        full = evals.render(self.build({"calibration": self.cal, "real_run": self.real},
                                       calibration_path=None, real_dir=None))
        bare = evals.render(self.build(None, calibration_path=None, real_dir=None))
        for page in (full, bare):
            for heading in ("# Evals: what has been measured", "## 1. The reviewer", "## 2. The whole chain",
                            "## 3. First results on the real record (preliminary)",
                            "## 4. The run on the agency's export: fingerprints", "## 5. Not on this page"):
                self.assertIn(heading, page)
            self.assertNotIn("None", page)
        self.assertIn("some-model-1", full)
        self.assertIn("No calibration run is on record", bare)
        self.assertIn("No result from a run on the real export is on record", bare)
        self.assertIn("No run on the real export is on record", bare)

    def test_every_result_from_the_real_record_carries_the_disclaimer(self):
        page = evals.render(self.build({"real_run": self.real}, calibration_path=None, real_dir=None))
        section = page.split("## 3. First results on the real record (preliminary)")[1].split("\n## 4. ")[0]
        disclaimer = ("> **Preliminary.** Computed by code on 26 December 2026 and not yet read by the agency or by an "
                      "independent scientist. It may contain errors and it will change. It says nothing about the "
                      "water at any place, and the official classification is the agency's alone.")
        self.assertEqual(section.count(disclaimer), 3)                 # on top, and under each of the two tables
        self.assertIn("| +2.6 points |", section)
        self.assertIn("| 95% interval of those resamples | -0.4 to +5.3 points |", section)
        self.assertIn("**does not clear it**", section)
        self.assertIn("| 2026-12-26T20:38:51Z | yes, in the day 2026-12-26 | `some-model-1` | 12 | 6 | 3 | 2 | 1 | 0 |",
                      section)
        self.assertIn("| 2026-12-26T20:52:22Z | no | `some-model-1` | 12 | 7 | 2 | 2 | 1 | 0 |", section)
        for held in ("rate_ewma", "official_status", "%"):                 # no rule's name and no level
            self.assertNotIn(held, section.replace("95% interval", ""), held)

    def test_a_page_from_before_the_short_list_still_renders(self):
        older = {k: v for k, v in self.real.items() if k != "results"}
        page = evals.render(self.build({"real_run": older}, calibration_path=None, real_dir=None))
        self.assertIn("No result from a run on the real export is on record", page)
        self.assertIn("Nothing on real data is shown here", page)

    def test_writing_and_checking_agree(self):
        out = helpers.tmpdir()
        results = self.build({"calibration": self.cal, "real_run": self.real}, calibration_path=None, real_dir=None)
        evals.write(out, results)
        with mock.patch.object(evals, "fixture_block", return_value=self.fixture):
            self.assertEqual(evals.check(out), [])
            with open(os.path.join(out, "README.md"), "a", encoding="utf-8") as fh:
                fh.write("a line typed by hand\n")
            self.assertEqual(evals.check(out), ["README.md is not what results.json renders to"])
        stale = copy.deepcopy(self.fixture)
        stale["record"]["samples"] += 1
        with mock.patch.object(evals, "fixture_block", return_value=stale):
            self.assertIn("the fixture block differs from a fresh run on the invented fixture", evals.check(out))


class CommittedPage(unittest.TestCase):
    """docs/evals in this repository is what the code produces today."""

    def test_the_page_is_not_behind_the_code(self):
        self.assertEqual(evals.check(evals.OUT), [], "run `python3 -m aguas evals` and commit docs/evals")

    def results(self):
        with open(os.path.join(evals.OUT, "results.json"), encoding="utf-8") as fh:
            return json.load(fh)

    def test_the_real_run_on_the_page_holds_nothing_outside_the_list(self):
        results = self.results()
        if results.get("real_run") is not None:
            evals.check_real(results["real_run"])

    def test_a_machine_without_the_real_run_keeps_what_the_page_holds(self):
        """CI has no data/real and no calibration file: writing the page there must change nothing."""
        results = self.results()
        with mock.patch.object(evals, "fixture_block", return_value=results["fixture"]):
            again = evals.build(results, generated=results["generated"], calibration_path=None, real_dir=None)
        self.assertEqual(evals.dumps(again), evals.dumps(results))
        self.assertEqual(evals.render(again), evals._text(os.path.join(evals.OUT, "README.md")))

    def test_the_section_on_the_real_record_names_no_rule_and_no_level(self):
        """How the official status scores is held: no rule's name and no percentage in the real-record sections."""
        page = evals._text(os.path.join(evals.OUT, "README.md"))
        if "## 3. First results on the real record (preliminary)" not in page:
            self.skipTest("the page holds no result from the real record")
        section = page.split("## 3. First results on the real record (preliminary)")[1].split("\n## 5. ")[0]
        for held in ("official_status", "previous_sample", "rate_updated", "rate_ewma", "rate_frozen", "rate_roll",
                     "%"):
            self.assertNotIn(held, section.replace("95% interval", ""), held)


if __name__ == "__main__":
    unittest.main()
