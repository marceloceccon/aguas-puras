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


def real_run(root, *, synthetic=False, kind="real"):
    """A folder shaped like a run on the real export, with the kind of content that must never leave it."""
    write(os.path.join(root, "audit", "scoreboard.json"), {
        "synthetic": synthetic, "generated_at": "2026-12-26T20:34Z", "data_through": "2026-12-21",
        "preregistration_sha256": HEX,
        "development": {"exceedances": {"k": 1234, "n": 5678}, "prior_rate_pm": 111,
                        "predictors": [{"id": "official_status", "recall": {"k": 987, "n": 1234}}]},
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
    return root


class RealRun(unittest.TestCase):
    """Of a run on the agency's export, only fingerprints, dates, the forecast tally and flags may be copied."""

    def test_nothing_but_fingerprints_dates_the_forecast_tally_and_flags(self):
        block = evals.real_block(real_run(helpers.tmpdir()))
        text = json.dumps(block)
        for leak in (POINT, "praia", "chronic", "official_status", "1234", "5678", "987", "111", "777", "4321",
                     "9876", "Ponto", "a sentence written by the pipeline", "features", "w800"):
            self.assertNotIn(leak, text, leak)
        self.assertEqual(block["forecasts"], {"sealed": 70, "batches": 1, "scored": 0, "count_toward_pass_rule": False})
        self.assertEqual(block["frozen_values_sha256"], HEX)                 # the prefix is dropped
        self.assertEqual(sorted(block["files_sha256"]), sorted(evals.REAL_FILES))
        day = block["proof_log"][0]
        self.assertEqual(day["trees"]["sample"], {"root_sha256": HEX})                 # no count of samples
        self.assertEqual((day["manifest_sha256"], day["timestamp_tokens"], day["previous_sha256"]), (HEX, 2, None))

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
                            "## 3. The run on the agency's export", "## 4. Not on this page"):
                self.assertIn(heading, page)
            self.assertNotIn("None", page)
        self.assertIn("some-model-1", full)
        self.assertIn("No calibration run is on record", bare)
        self.assertIn("No run on the real export is on record", bare)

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

    def test_the_real_run_on_the_page_is_fingerprints_only(self):
        with open(os.path.join(evals.OUT, "results.json"), encoding="utf-8") as fh:
            results = json.load(fh)
        if results.get("real_run") is not None:
            evals.check_real(results["real_run"])


if __name__ == "__main__":
    unittest.main()
