"""Regression on the agency's real exports: the audit must reproduce the numbers of the evidence scripts.

The audit's numbers on the agency's data are not kept in this repository, so
the expected values are read from `data/expected/real-2026-12-26.json`, which Git
ignores. The class is skipped, with the reason shown, when that file or the
2026-12-26 snapshot of the exports is not on disk. Needs numpy.
"""
import json
import os
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import audit, contract as c, models as m  # noqa: E402

REAL = os.path.join(helpers.DATA, "raw", "ima")
EXPECTED = os.path.join(helpers.DATA, "expected", "real-2026-12-26.json")
SNAPSHOT = os.path.join(helpers.PIPELINE, "snapshots", "ima-florianopolis-2026-12-26.sha256")
BOOT = 1000           # as many resamples as the evidence scripts used


def x10(r):
    return round(1000 * r["k"] / r["n"])


def x100(r):
    return round(10000 * r["k"] / r["n"])


def snapshot_on_disk() -> str:
    """Empty when the exports on disk are the snapshot the expected values were computed on."""
    if not os.path.isdir(REAL):
        return "the agency's exports are not on disk (run `python3 -m aguas fetch`)"
    if not os.path.exists(EXPECTED):
        return "data/expected/real-2026-12-26.json is not on disk (it is kept outside Git)"
    with open(SNAPSHOT, encoding="utf-8") as fh:
        for line in fh:
            digest, name = line.split(None, 1)
            path = os.path.join(REAL, name.strip())
            if not os.path.exists(path) or c.sha256_file(path) != digest:
                return "the exports on disk are not the 2026-12-26 snapshot; the expected values do not apply"
    return ""


WHY_NOT = snapshot_on_disk()


@unittest.skipIf(WHY_NOT, WHY_NOT)
class RealSnapshot(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.x = helpers.read_json(EXPECTED, floats_ok=True)
        cls.samples, _ = c.load_samples(REAL)
        cls.points = c.load_points(cls.samples, REAL)
        # the evidence scripts start a new point at a rounded city rate; the pipeline computes it
        frame = m.build_frame(cls.samples, prior=cls.x["probe_prior_pm"] / 1000)
        cls.bt = m.fit_backtest(frame)
        cls.dev = m.evaluate(cls.bt, B=BOOT)
        cls.rep = audit.run(cls.samples, cls.points, cls.bt, B=BOOT)
        cls.pred = {p["id"]: p for p in cls.dev["predictors"]}

    def near(self, got, want, tol, what):
        self.assertLessEqual(abs(got - want), tol, f"{what}: got {got}, evidence {want}")

    # ---------------------------------------------------------------- the record
    def test_record(self):
        x, rep = self.x["record"], self.rep
        for key in ("samples", "points", "first_day", "data_through", "sampling_days"):
            self.assertEqual(rep[key], x[key], key)
        cal = rep["calendar"]
        self.assertEqual(cal["weekday"], x["weekday"])
        self.assertEqual(cal["weekend"]["k"], x["weekend"])
        self.assertEqual(cal["mon_to_wed"]["k"], x["mon_to_wed"])
        self.assertEqual(cal["by_month"], x["by_month"])
        self.assertEqual(sum(e["exactly_800"] for e in rep["eras"]), x["exactly_800"])
        flags = {}
        for e in rep["eras"]:
            for k, v in e["flags"].items():
                flags[k] = flags.get(k, 0) + v
        self.assertEqual(flags, x["flags"])
        status = {}
        for s in self.samples:
            status[s.status] = status.get(s.status, 0) + 1
        self.assertEqual(status, x["status"])
        n = len(self.samples)
        self.assertEqual(x100({"k": sum(1 for s in self.samples if s.gt800), "n": n}), x["gt800_pct_x100"])
        self.assertEqual(x100({"k": sum(1 for s in self.samples if s.ge800), "n": n}), x["ge800_pct_x100"])
        self.assertEqual(x100({"k": sum(1 for s in self.samples if s.gt2000), "n": n}), x["gt2000_pct_x100"])
        self.assertEqual({str(k): v for k, v in rep["panel"]["points_first_seen"].items()}, x["points_first_seen"])

    # ---------------------------------------------------------------- rule reproduction
    def test_rule_reproduction_under_both_readings_of_800(self):
        x = self.x["rule"]
        r4 = audit.rule_reproduction(self.samples, start=4)
        self.assertEqual(r4["gt800"]["n"], x["start4"]["n"])
        self.assertEqual(x10(r4["gt800"]), x["start4"]["gt800_pct_x10"])
        self.assertEqual(r4["mismatch"], x["start4"]["mismatch"])
        self.assertEqual(r4["gt800"]["n"] - r4["gt800"]["k"],
                         sum(v for kind in x["start4"]["mismatch"].values() for v in kind.values()))
        r5 = audit.rule_reproduction(self.samples, start=5)
        self.assertEqual(r5["gt800"]["n"], x["start5"]["n"])
        self.assertEqual(x100(r5["gt800"]), x["start5"]["gt800_pct_x100"])
        self.assertEqual(x100(r5["ge800"]), x["start5"]["ge800_pct_x100"])
        self.assertEqual(self.rep["rule"], r4)

    def test_what_sits_behind_an_unfit_status(self):
        x, r = self.x["rule"], self.rep["rule"]
        own = r["unfit_with_own_sample_within_limit"]
        self.assertEqual((own["n"], x10(own)), (x["unfit_own_within_limit"]["n"], x["unfit_own_within_limit"]["pct_x10"]))
        own = r["unfit_with_own_sample_within_limit_test_years"]
        self.assertEqual((own["n"], x10(own)), (x["unfit_own_within_limit_test_years"]["n"],
                                               x["unfit_own_within_limit_test_years"]["pct_x10"]))
        for part in ("season", "off_season"):
            got, want = r["span_days"][part], x["span_days"][part]
            self.assertEqual((got["median"], got["p90"], got["max"]), (want["median"], want["p90"], want["max"]), part)
            self.assertEqual(x10(got["over_35_days"]), want["over_35_pct_x10"], part)
            self.assertEqual(x10(got["over_90_days"]), want["over_90_pct_x10"], part)

    # ---------------------------------------------------------------- the fixed panel
    def test_fixed_panel_period_rates(self):
        x, pn = self.x["panel"], self.rep["panel"]
        self.assertEqual(pn["points"], x["points"])
        a, b = pn["periods"]
        self.assertEqual((a["fixed"]["n"], x10(a["fixed"])), (x["period_a"]["n"], x["period_a"]["pct_x10"]))
        self.assertEqual((b["fixed"]["n"], x10(b["fixed"])), (x["period_b"]["n"], x["period_b"]["pct_x10"]))
        for row in pn["by_year"]:
            want_all, want_fixed = x["by_year_pct_x10"][str(row["year"])]
            self.assertEqual(row["all"]["n"], x["by_year_n"][str(row["year"])], row["year"])
            self.assertEqual((x10(row["all"]), x10(row["fixed"])), (want_all, want_fixed), row["year"])
        self.assertEqual(len(pn["by_year"]), len(x["by_year_n"]))

    def test_the_same_panel_points_pass_the_screen(self):
        by_id = {p.id: p for p in self.points}
        got = set()
        for pc in self.rep["point_changes"]:
            if pc["screen"] and pc["panel"]:
                p = by_id[pc["point"]]
                got.add((p.beach, p.label, round(100 * pc["a"]["k"] / pc["a"]["n"]),
                         round(100 * pc["b"]["k"] / pc["b"]["n"])))
        want = {(re.sub(r"\s+", " ", beach), label, a, b) for beach, label, a, b in self.x["panel"]["screened_panel_points"]}
        self.assertEqual(got, want)

    # ---------------------------------------------------------------- after a status of "própria"
    def test_after_a_fit_status(self):
        x, got = self.x["after_fit_status"], self.rep["after_fit_status"]
        w = got["whole_record"]
        self.assertEqual((w["gt800"]["n"], x10(w["gt800"]), x10(w["gt2000"])),
                         (x["whole_record"]["n"], x["whole_record"]["gt800_pct_x10"], x["whole_record"]["gt2000_pct_x10"]))
        for stratum, want in x["test_years"].items():
            g = got["test_years"][stratum]
            self.assertEqual((g["gt800"]["n"], x10(g["gt800"]), x10(g["gt2000"])),
                             (want["n"], want["gt800_pct_x10"], want["gt2000_pct_x10"]), stratum)

    # ---------------------------------------------------------------- the sampler's rain note
    def test_rain_notes(self):
        x, got = self.x["rain_notes"], self.rep["rain_notes"]
        for row in got["whole_record"]:
            n, p800, p2000 = x["whole_record"][row["note"]]
            self.assertEqual((row["gt800"]["n"], x10(row["gt800"]), x10(row["gt2000"])), (n, p800, p2000), row["note"])
        tol = x["interval_tolerance_bp"]
        for row in got["test_years_by_stratum"]["clean"]:
            want = x["test_clean"][row["note"]]
            self.assertEqual((row["gt800"]["n"], x10(row["gt800"])), (want["n"], want["pct_x10"]), row["note"])
            if "days" in want:
                self.assertEqual(row["days"], want["days"], row["note"])
                self.near(row["lo_bp"], want["lo_bp"], tol, row["note"] + " lower bound")
                self.near(row["hi_bp"], want["hi_bp"], tol, row["note"] + " upper bound")

    # ---------------------------------------------------------------- the backtest
    def test_split_and_official_alerts(self):
        x, dev = self.x["backtest"], self.dev
        self.assertEqual((dev["n_train"], dev["n_test"]), (x["n_train"], x["n_test"]))
        self.assertEqual(dev["official_alerts"]["k"], x["official_alerts"])
        off = self.pred["official_status"]
        self.assertEqual((x10(off["recall"]), x10(off["precision"])),
                         (x["official"]["recall_pct_x10"], x["official"]["precision_pct_x10"]))

    def test_recall_at_the_official_number_of_alerts(self):
        for pid, want in self.x["backtest"]["at_official_alerts"].items():
            got = self.pred[pid]
            self.assertEqual(got["alerts"], self.x["backtest"]["official_alerts"], pid)
            self.near(x10(got["recall"]), want["recall_pct_x10"], want.get("tolerance_x10", 0), pid + " recall")
            if "precision_pct_x10" in want:
                self.assertEqual(x10(got["precision"]), want["precision_pct_x10"], pid)
            self.assertEqual(round(got["auc_bp"] / 10), want["auc_x1000"], pid)
            self.assertEqual(round(got["brier_micro"] / 100), want["brier_x10000"], pid)

    def test_strata(self):
        for stratum, want in self.x["backtest"]["strata"].items():
            got = self.dev["strata"][stratum]
            self.assertEqual((got["n"], got["exceedances"]["k"], got["official_alerts"]["k"]),
                             (want["n"], want["exceedances"], want["alerts"]), stratum)
            rows = {r["id"]: r for r in got["predictors"]}
            self.assertEqual(x10(rows["official_status"]["recall"]), want["official_recall_pct_x10"], stratum)
            self.assertEqual(x10(rows["official_status"]["precision"]), want["official_precision_pct_x10"], stratum)
            for pid, pct in want["matched"].items():
                self.near(x10(rows[pid]["recall"]), pct, 1, f"{stratum} {pid}")
            cut = {r["id"]: r for r in got["global_cut"]}
            for pid, (alerts, pct) in want["global_cut"].items():
                self.assertEqual((cut[pid]["alerts"], x10(cut[pid]["recall"])), (alerts, pct), f"{stratum} {pid}")

    def test_thresholds_fixed_on_the_training_years(self):
        x, got = self.x["backtest"]["fixed_threshold"], self.dev["fixed_threshold"]
        self.assertEqual(round(1000 * got["official_alert_share_train"]["k"] / got["official_alert_share_train"]["n"]),
                         x["official_alert_share_train_x1000"])
        rows = {r["id"]: r for r in got["predictors"]}
        for pid, (thr, alerts, recall, precision) in ((k, v) for k, v in x.items() if isinstance(v, list)):
            r = rows[pid]
            self.assertEqual((r["threshold_pm"], r["alerts"], x10(r["recall"]), x10(r["precision"])),
                             (thr, alerts, recall, precision), pid)

    def test_the_agency_s_rain_advice(self):
        x, got = self.x["backtest"]["rain_advice"], self.dev["rain_advice"]
        self.assertEqual((got["alerts"]["k"], x10(got["recall"]), x10(got["precision"])),
                         (x["alerts"], x["recall_pct_x10"], x["precision_pct_x10"]))
        same = {r["id"]: r["recall"] for r in got["at_same_alerts"]}
        for pid, pct in x["at_same_alerts"].items():
            self.near(x10(same[pid]), pct, 1, pid)
        clean = got["clean"]
        self.assertEqual((clean["alerts"]["k"], x10(clean["recall"]), x10(clean["precision"])),
                         (x["clean"]["alerts"], x["clean"]["recall_pct_x10"], x["clean"]["precision_pct_x10"]))
        self.near(x10(clean["logit_notes_at_same_alerts"]), x["clean"]["logit_notes_at_same_alerts"], 1, "clean notes")

    def test_seasons_windows_and_the_2000_target(self):
        x, dev = self.x["backtest"], self.dev
        self.assertEqual(dev["eight_week_windows"]["windows"], x["eight_week_windows"])
        t = dev["target_2000"]
        self.assertEqual(x10(t["official_status"]["recall"]), x["target_2000"]["official_recall_pct_x10"])
        self.assertEqual(x10(t["exceedances"]), x["target_2000"]["base_rate_pct_x10"])
        seasons = {s["season"]: s for s in dev["seasons"]}
        self.assertEqual(set(seasons), set(x["seasons"]))
        for name, want in x["seasons"].items():
            got = seasons[name]
            self.assertEqual((got["n"], got["exceedances"]), (want["n"], want["exceedances"]), name)
            self.assertEqual(x10(got["recall"]["official_status"]), want["official"], name)
            for pid in ("rate_frozen", "rate_updated", "logit_advance", "logit_notes"):
                self.near(x10(got["recall"][pid]), want[pid], 2, f"{name} {pid}")

    def test_within_point_skill_and_brier_skill(self):
        x = self.x["backtest"]
        for pid in ("logit_advance", "logit_notes"):
            self.assertEqual(round(self.pred[pid]["within_point_auc_bp"] / 10), x["within_point_auc_x1000"][pid], pid)
            self.assertEqual(self.pred[pid]["within_point_auc_points"], x["within_point_auc_x1000"]["points"])
        skill = {(r["id"], r["stratum"]): r for r in self.dev["brier_skill"]}
        for stratum, rows in x["brier_skill_x1000"].items():
            for pid, (vs_updated, vs_frozen) in rows.items():
                got = skill[(pid, stratum)]
                self.near(got["vs_rate_updated_bp"], vs_updated * 10, 5, f"{pid} {stratum} vs updated")
                if vs_frozen is not None:
                    self.near(got["vs_rate_frozen_bp"], vs_frozen * 10, 5, f"{pid} {stratum} vs frozen")

    def test_week_block_intervals_are_close_to_the_evidence(self):
        # Another random stream than the evidence script, so the bounds agree only within a tolerance.
        x = self.x["backtest"]["margins_bp"]
        tol = x["tolerance_bp"]
        for stratum in ("all", "clean"):
            rows = self.dev["predictors"] if stratum == "all" else self.dev["strata"][stratum]["predictors"]
            vs = {r["id"]: r.get("vs") or {} for r in rows}
            for key, (mean, lo, hi) in x[stratum].items():
                a, b = key.split(" - ")
                got = self.dev["pairs"][stratum].get(key) or vs[a].get(b)
                self.assertIsNotNone(got, f"{stratum} {key} is not reported")
                wide = tol * (3 if stratum == "clean" else 1)
                self.near(got["diff_bp"], mean, wide, f"{stratum} {key} difference")
                self.near(got["lo_bp"], lo, wide, f"{stratum} {key} lower bound")
                self.near(got["hi_bp"], hi, wide, f"{stratum} {key} upper bound")


class NothingRealInTheRepository(unittest.TestCase):
    """The expected file lists counts that come from the agency's data; none may appear under pipeline/ or docs/."""

    @unittest.skipUnless(os.path.exists(EXPECTED), "data/expected/real-2026-12-26.json is not on disk")
    def test_distinctive_counts_are_not_in_the_code_or_the_documents(self):
        x = helpers.read_json(EXPECTED, floats_ok=True)
        counts = set()
        for path, v in helpers.walk({k: x[k] for k in ("record", "rule", "panel", "after_fit_status", "rain_notes")}):
            if type(v) is int and v >= 10000 and "pct" not in path:
                counts.add(str(v))
        counts |= {str(x["backtest"][k]) for k in ("n_train", "n_test")}
        self.assertGreater(len(counts), 15)
        pattern = re.compile(r"(?<![\d.])(" + "|".join(sorted(counts)) + r")(?!\d)")
        names = {beach for beach, *_ in x["panel"]["screened_panel_points"]}
        docs = os.path.join(os.path.dirname(helpers.PIPELINE), "docs")      # docs/evals is public and generated
        walked = [entry for root in (helpers.PIPELINE, docs) for entry in os.walk(root)]
        for folder, _dirs, files in walked:
            if "__pycache__" in folder or os.path.join("fixtures", "synthetic") in folder:
                continue
            for name in files:
                if not name.endswith((".py", ".md", ".json", ".txt")):
                    continue
                text = helpers.read_text(os.path.join(folder, name))
                # a fingerprint is 64 hex characters and may hold any run of digits by chance
                plain = re.sub(r"[0-9a-f]{64}", "", text).replace(",", "").replace(".", "")
                hit = pattern.search(plain)
                self.assertIsNone(hit, f"{name} holds {hit.group(0) if hit else ''}, a count from the real data")
                for beach in names:
                    self.assertFalse(beach in text, f"{name} names a real beach")


if __name__ == "__main__":
    unittest.main()
