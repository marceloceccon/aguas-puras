"""Tests for the audit command end to end: the files the site and the reviewer read. Needs numpy."""
import hashlib
import os
import re
import subprocess
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import report  # noqa: E402

FILES = ("audit/report.json", "audit/scoreboard.json", "audit/findings.json", "audit/experiment_frozen.json",
         "audit/model.json", "audit/report.md", "records/forecast.jsonl")


class Outputs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.got = helpers.full_run()

    def test_every_file_is_written(self):
        for name in FILES:
            self.assertTrue(os.path.getsize(os.path.join(self.got["out"], name)) > 0, name)
        self.assertFalse(os.path.exists(os.path.join(self.got["out"], "sealed")))     # sealing is opt-in

    def test_no_floats_and_no_bare_percentages(self):
        # helpers.read_json already refused any float while loading these files
        for name in ("report", "scoreboard", "findings", "frozen", "model"):
            for path, v in helpers.walk(self.got[name]):
                self.assertNotIsInstance(v, float, name + path)
                key = path.rsplit(".", 1)[-1]
                self.assertNotRegex(key, r"(_pct|_percent)$", name + path)
                if re.search(r"(_share|_rate|recall|precision)$", key) and v is not None:
                    self.assertTrue(helpers.is_rate(v) or isinstance(v, (dict, list)), name + path)
                if helpers.is_rate(v):
                    self.assertIs(type(v["k"]), int, name + path)
                    self.assertTrue(0 <= v["k"] <= v["n"], name + path)

    def test_bounds_are_in_basis_points_next_to_their_estimate(self):
        seen = 0
        for name in ("report", "scoreboard"):
            for path, v in helpers.walk(self.got[name]):
                if isinstance(v, dict) and "lo_bp" in v:
                    seen += 1
                    self.assertIn("hi_bp", v, path)
                    if v["lo_bp"] is not None:
                        self.assertLessEqual(v["lo_bp"], v["hi_bp"], path)
        self.assertGreater(seen, 30)

    def test_the_report_says_what_it_is(self):
        rep = self.got["report"]
        self.assertIs(rep["synthetic"], True)
        self.assertEqual(rep["generated_at"], helpers.ISSUED)
        self.assertIn("not findings until", rep["standing"])
        self.assertEqual(rep["findings"]["count"], len(self.got["findings"]))
        self.assertEqual(rep["forecasts"]["records"], len(self.got["forecasts"]))
        self.assertEqual(rep["experiment_frozen"]["sha256"], self.got["frozen"]["sha256"])
        self.assertEqual(rep["forecasts"]["model_sha256"], self.got["model"]["sha256"])

    def test_the_preregistration_hash_is_the_file_s(self):
        with open(report.PREREG, "rb") as fh:
            digest = hashlib.sha256(fh.read()).hexdigest()
        self.assertEqual(self.got["report"]["preregistration"]["sha256"], digest)
        self.assertEqual(self.got["scoreboard"]["preregistration_sha256"], digest)
        self.assertTrue(digest in self.got["markdown"])

    def test_the_rain_answer_is_stated_plainly(self):
        x = self.got["report"]["rain_experiment"]
        self.assertIn(x["answer"], ("yes", "no", "partly"))
        self.assertEqual(x, self.got["scoreboard"]["development"]["rain_experiment"])
        md = self.got["markdown"]
        self.assertTrue("Does rain from a reanalysis recover what the sampler's note adds? "
                        + x["answer"].upper() in md.replace("**", ""))
        self.assertTrue("95% interval" in md)
        self.assertIn("Weather data by Open-Meteo.com", self.got["report"]["weather"]["credit"])

    def test_the_readable_copy_is_marked_and_complete(self):
        md = self.got["markdown"]
        self.assertIn("synthetic fixture: invented data", md.splitlines()[0])
        for heading in ("five-sample rule", "fixed panel", "After a status", "status already catches", "Rain",
                        "rain experiment", "Backtest (development data, not sealed)", "Sealed forecasts", "Findings"):
            self.assertTrue(heading in md, heading)
        cells = [cell for line in md.splitlines() if line.startswith("|") for cell in line.split("|")]
        rates = [cell for cell in cells if "%" in cell and "95% interval" not in cell]
        self.assertGreater(len(rates), 40)
        for cell in rates:                                   # in a table, a percentage always has its count
            self.assertRegex(cell, r"\d% \([\d,]+ of [\d,]+\)", cell)

    def test_the_scoreboard_keeps_development_and_sealed_apart(self):
        board = self.got["scoreboard"]
        self.assertIs(board["development"]["sealed"], False)
        self.assertIs(board["sealed"]["sealed"], True)
        self.assertEqual(board["sealed"]["scored"], 0)
        self.assertIsNone(board["sealed"]["pass_rule"]["passed"])
        self.assertEqual(board["data_through"], self.got["report"]["data_through"])


class Determinism(unittest.TestCase):
    def test_the_same_inputs_and_issue_time_give_the_same_bytes(self):
        a, b = helpers.full_run()["out"], helpers.run_audit()["out"]
        for name in FILES:
            with open(os.path.join(a, name), "rb") as fa, open(os.path.join(b, name), "rb") as fb:
                self.assertEqual(fa.read(), fb.read(), name)

    def test_a_second_run_into_the_same_folder_changes_nothing(self):
        out = helpers.run_audit()["out"]
        before = {name: helpers.read_text(os.path.join(out, name)) for name in FILES}
        helpers.run_audit(out=out)
        for name in FILES:
            self.assertTrue(helpers.read_text(os.path.join(out, name)) == before[name], name)

    def test_another_issue_time_moves_the_forecasts_only_forward(self):
        later = helpers.run_audit(issued="2026-12-27T03:00Z")
        self.assertEqual(min(r["target"] for r in later["forecasts"]), "2026-12-28")
        self.assertEqual(later["report"]["rule"], helpers.full_run()["report"]["rule"])


class CommandLine(unittest.TestCase):
    def run_cli(self, *args):
        env = dict(os.environ, PYTHONPATH=helpers.PIPELINE)
        return subprocess.run([sys.executable, "-W", "error", "-m", "aguas", *args], cwd=helpers.PIPELINE, env=env,
                              capture_output=True, text=True, timeout=120)

    def test_audit_on_the_fixture(self):
        out = helpers.tmpdir()
        done = self.run_cli("audit", "--synthetic", "--out", out, "--issued", helpers.ISSUED, "--boot",
                            str(helpers.BOOT))
        self.assertEqual(done.returncode, 0, done.stderr)
        got = helpers.load_outputs(out)
        self.assertEqual(got["findings"], helpers.full_run()["findings"])
        self.assertEqual(got["forecasts"], helpers.full_run()["forecasts"])
        self.assertIn('"rain_experiment"', done.stdout)

    def test_seal_is_a_flag(self):
        out = helpers.tmpdir()
        done = self.run_cli("audit", "--synthetic", "--out", out, "--issued", helpers.ISSUED, "--boot", "10", "--seal")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(os.listdir(os.path.join(out, "sealed", "forecasts")), ["20261226T0300Z.jsonl"])

    def test_a_bad_issue_time_is_refused(self):
        done = self.run_cli("audit", "--synthetic", "--out", helpers.tmpdir(), "--issued", "yesterday")
        self.assertNotEqual(done.returncode, 0)

    def test_missing_raw_data_is_explained(self):
        done = self.run_cli("audit", "--raw", os.path.join(helpers.tmpdir(), "absent"), "--out", helpers.tmpdir())
        self.assertEqual(done.returncode, 2)
        self.assertIn("no raw data", done.stderr)

    def test_fetch_and_build_do_not_need_numpy(self):
        code = ("import sys; sys.modules['numpy'] = None\n"
                "from aguas.__main__ import main\n"
                "raise SystemExit(main(['build', '--synthetic', '--out', sys.argv[1]]))")
        env = dict(os.environ, PYTHONPATH=helpers.PIPELINE)
        done = subprocess.run([sys.executable, "-W", "error", "-c", code, helpers.tmpdir()], cwd=helpers.PIPELINE,
                              env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr)


class Documentation(unittest.TestCase):
    def test_the_preregistration_fixes_what_it_must(self):
        text = helpers.read_text(report.PREREG)
        for phrase in ("pass rule", "strongest", "5 percentage points", "whole bathing season", "expected result",
                       "Brier", "strata", "lower 95% bound", "development data",
                       "Testamos se um modelo supera uma regra simples"):
            self.assertTrue(phrase.lower() in text.lower(), phrase)
        self.assertFalse("Testámos" in text)

    def test_the_readme_documents_the_files_the_site_reads(self):
        text = helpers.read_text(os.path.join(helpers.PIPELINE, "README.md"))
        for phrase in ("report.json", "scoreboard.json", "findings.json", "forecast.jsonl", "experiment_frozen.json",
                       "python3 -m aguas audit", "python3 -m aguas weather", "numpy"):
            self.assertTrue(phrase in text, phrase)
        board = helpers.full_run()["scoreboard"]
        rep = helpers.full_run()["report"]
        for key in list(board) + list(board["development"]) + list(board["sealed"]) + list(rep):
            self.assertTrue("`" + key + "`" in text, f"{key} is not documented in README.md")


if __name__ == "__main__":
    unittest.main()
