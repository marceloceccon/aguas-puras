"""Tests for the findings file against docs/observatorio/FINDINGS.md. Needs numpy.

The reviewer reads this file with strict schemas, so the checks here are the
same ones it applies, plus the wording rules a generated sentence must keep.
"""
import copy
import dataclasses
import hashlib
import json
import os
import re
import sys
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import audit, contract as c, findings as fnd, models as m, records  # noqa: E402

TYPES = {"status_disagrees_with_latest_sample", "exceedance_run", "source_revision", "rate_change_between_periods",
         "forecast_scored", "lab_method_shift"}
ATTACKS = {"ge_800_rule", "era_split", "fixed_panel", "day_clustered_interval", "alt_baseline"}
REQUIRED = {"status_disagrees_with_latest_sample": {"ge_800_rule"},
            "exceedance_run": {"ge_800_rule", "alt_baseline"},
            "source_revision": set(),
            "rate_change_between_periods": {"ge_800_rule", "era_split", "day_clustered_interval"},
            "forecast_scored": {"alt_baseline"},
            "lab_method_shift": set()}
QUALIFIED = "não representa a praia inteira"


def contract_id(f):
    """The id as FINDINGS.md defines it, written out again here on purpose."""
    core = {"type": f["type"], "subject": f["subject"], "claim.template": f["claim"]["template"],
            "claim.params": f["claim"]["params"], "data_through": f["data_through"]}
    blob = json.dumps(core, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return "f-" + hashlib.sha256(blob).hexdigest()[:16]


def generate(samples, points, *, previous=None, patches=(), backtest=False):
    """Findings from the pieces, so a test can change the data or a screening constant first."""
    frame = m.build_frame(samples)
    bt = m.fit_backtest(frame)
    dev = m.evaluate(bt, B=helpers.BOOT)
    with_patches = [mock.patch.object(audit, k, v) for k, v in patches]
    for p in with_patches:
        p.start()
    try:
        rep = audit.run(samples, points, bt, B=helpers.BOOT, previous_records=previous,
                        current_records=records.sample_records(samples))
        return fnd.generate(samples, points, rep, dev, {}, synthetic=True, generated_at=helpers.ISSUED,
                            rng=np.random.default_rng(1), B=helpers.BOOT, include_backtest=backtest)
    finally:
        for p in with_patches:
            p.stop()


def replace_latest(samples, point_id, **changes):
    idx = max(i for i, s in enumerate(samples) if s.point == point_id)
    out = list(samples)
    out[idx] = dataclasses.replace(out[idx], **changes)
    return out


class Contract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()
        cls.by_id = {p.id: p for p in cls.points}
        cls.found = helpers.full_run()["findings"]
        # Point-level rate changes need both periods populated, which the fixture's years do not give;
        # the periods are moved for this set and the screen opened so every panel point produces one.
        cls.moved = generate(cls.samples, cls.points,
                             patches=(("PERIOD_A", (2010, 2014)), ("PERIOD_B", (2025, 2026)),
                                      ("SCREEN_DIFF", -1.0), ("SCREEN_SE", -1.0)))
        cls.everything = cls.found + cls.moved

    def test_the_file_is_a_list_with_the_fixture_s_leads(self):
        self.assertIsInstance(self.found, list)
        types = {f["type"] for f in self.found}
        self.assertLessEqual(types, TYPES)
        self.assertLessEqual({"rate_change_between_periods", "lab_method_shift", "exceedance_run",
                              "status_disagrees_with_latest_sample"}, types)
        self.assertNotIn("forecast_scored", types)         # nothing has been sealed and scored in this run
        scopes = {f["subject"]["scope"] for f in self.found}
        self.assertEqual(scopes, {"city", "point"})
        self.assertTrue(all(f["synthetic"] is True for f in self.found))

    def test_shape(self):
        keys = {"schema", "id", "type", "generated_at", "data_through", "synthetic", "subject", "claim", "evidence",
                "attacks", "tier", "requires_human"}
        for f in self.everything:
            self.assertEqual(set(f), keys)
            self.assertEqual(f["schema"], 1)
            self.assertRegex(f["id"], r"^f-[0-9a-f]{16}$")
            self.assertRegex(f["generated_at"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertRegex(f["data_through"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertEqual(set(f["claim"]), {"template", "params", "text_pt"})
            self.assertRegex(f["claim"]["template"], r"^[a-z0-9_]+(\.[a-z0-9_]+)*\.v\d+$")
            self.assertTrue(f["claim"]["template"].startswith(f["type"] + "."))
            self.assertIn(f["tier"], ("T0", "T3"))
            self.assertIs(type(f["requires_human"]), bool)
            self.assertEqual(f["tier"] == "T3", f["type"] == "forecast_scored")
            for e in f["evidence"]:
                self.assertTrue(e["name"] and e["what"])
            self.assertEqual(fnd.validate(f), [], f["id"])

    def test_integers_and_strings_only(self):
        for f in self.everything:
            for path, v in helpers.walk(f):
                self.assertIn(type(v), (dict, list, str, int, bool, type(None)), f"{f['id']}{path}")
                if helpers.is_rate(v):
                    self.assertTrue(0 <= v["k"] <= v["n"], f"{f['id']}{path}")
            json.loads(json.dumps(f), parse_float=lambda t: self.fail(f"float {t} in {f['id']}"))

    def test_ids_follow_the_contract_and_are_unique(self):
        for batch in (self.found, self.moved):
            ids = [f["id"] for f in batch]
            self.assertEqual(len(ids), len(set(ids)))
        # the same sentence about the same data keeps its id from one run to the next
        again = {f["id"]: f["claim"] for f in self.moved}
        shared = [f for f in self.found if f["id"] in again]
        self.assertTrue(shared)
        for f in shared:
            self.assertEqual(again[f["id"]], f["claim"])
        for f in self.everything:
            self.assertEqual(f["id"], contract_id(f))

    def test_the_id_is_stable_and_moves_with_the_data(self):
        again = helpers.run_audit()["findings"]
        self.assertEqual([f["id"] for f in again], [f["id"] for f in self.found])
        f = copy.deepcopy(self.found[0])
        f["data_through"] = "2027-01-04"
        self.assertNotEqual(contract_id(f), self.found[0]["id"])
        g = copy.deepcopy(self.found[0])
        g["generated_at"] = "2027-01-04"                  # when it was computed is not part of the id
        self.assertEqual(contract_id(g), self.found[0]["id"])

    def test_subjects(self):
        fields = ("point_id", "label", "beach", "listed", "location", "location_class")
        for f in self.everything:
            sub = f["subject"]
            self.assertEqual(set(sub), {"scope", *fields})
            if sub["scope"] == "city":
                self.assertTrue(all(sub[k] is None for k in fields))
            else:
                p = self.by_id[sub["point_id"]]
                self.assertEqual((sub["label"], sub["beach"], sub["listed"], sub["location"], sub["location_class"]),
                                 (p.label, p.beach, p.listed, p.location, p.location_class))
                self.assertIn(sub["listed"], ("main", "complementar"))

    def test_attacks_are_from_the_closed_list_and_complete(self):
        for f in self.everything:
            names = [a["name"] for a in f["attacks"]]
            self.assertLessEqual(set(names), ATTACKS)
            self.assertEqual(len(names), len(set(names)))
            need = set(REQUIRED[f["type"]])
            if f["type"] == "rate_change_between_periods" and f["subject"]["scope"] == "city":
                need.add("fixed_panel")
            self.assertLessEqual(need, set(names), f["id"])
            for a in f["attacks"]:
                self.assertLessEqual(set(a), {"name", "question", "result", "holds", "note"})
                self.assertIn(a["holds"], (True, False, None))
                self.assertIsInstance(a["result"], dict)
                if a["holds"] is None:
                    self.assertTrue(a.get("note"))

    def test_point_level_rate_changes_carry_their_attacks(self):
        points = [f for f in self.moved if f["type"] == "rate_change_between_periods"
                  and f["subject"]["scope"] == "point"]
        self.assertEqual(len(points), 7)                   # the fixed panel; the eighth point is not on it
        for f in points:
            names = {a["name"] for a in f["attacks"]}
            self.assertLessEqual({"ge_800_rule", "era_split", "day_clustered_interval"}, names)
            p = f["claim"]["params"]
            self.assertIn(p["direction"], ("up", "down", "flat"))
            self.assertEqual(f["requires_human"], p["direction"] == "up")
            interval = next(a for a in f["attacks"] if a["name"] == "day_clustered_interval")
            self.assertEqual(interval["holds"], p["direction"] != "flat")
            self.assertLessEqual(interval["result"]["lo_bp"], interval["result"]["hi_bp"])
            self.assertIn(f"{p['a']['k']} de {p['a']['n']}", f["claim"]["text_pt"])
            self.assertIn(f"{p['b']['k']} de {p['b']['n']}", f["claim"]["text_pt"])


class Wording(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()
        cls.by_id = {p.id: p for p in cls.points}
        cls.found = helpers.full_run()["findings"] + Contract_moved()

    def test_a_rate_is_never_shown_without_its_count(self):
        for f in self.found:
            text = f["claim"]["text_pt"]
            for pct in re.finditer(r"\d+(?:,\d+)?%", text):
                self.assertRegex(text[pct.end():pct.end() + 4], r"^ \(\d", f"{f['id']}: {text}")

    def test_no_cause_no_culprit_no_safety_word(self):
        banned = re.compile(r"segur|limp[oa]|pode nadar|não nade|evite|por causa|devido|causad|culpa|responsáve|"
                            r"contaminad|poluíd|esgoto|balneáve|recomend", re.IGNORECASE)
        for f in self.found:
            text = f["claim"]["text_pt"].replace(f["subject"]["location"] or "\0", "")
            self.assertIsNone(banned.search(text), f"{f['id']}: {text}")

    def test_the_status_words_only_name_the_agency_s_status(self):
        word = re.compile(r"\b(im)?pr[óo]pri[ao]s?\b", re.IGNORECASE)
        for f in self.found:
            text = f["claim"]["text_pt"]
            if f["type"] == "status_disagrees_with_latest_sample":
                for hit in word.finditer(text):
                    self.assertIn("condição oficial em vigor é", text[:hit.start()][-30:], text)
            else:
                self.assertIsNone(word.search(text), f"{f['id']}: {text}")

    def test_a_point_that_is_not_a_plain_bathing_point_is_qualified_and_not_named_by_its_beach(self):
        seen = set()
        for f in self.found:
            sub = f["subject"]
            if sub["scope"] != "point":
                continue
            text = f["claim"]["text_pt"]
            plain = sub["listed"] == "main" and sub["location_class"] == "praia"
            if plain:
                self.assertIn(sub["beach"], text)
                self.assertFalse(any(q in text for q in fnd.QUALIFYING))
            else:
                seen.add(sub["location_class"] if sub["listed"] == "main" else "complementar")
                self.assertTrue(any(q in text for q in fnd.QUALIFYING), text)
                self.assertIn(sub["label"], text)
                if sub["listed"] == "main" and sub["location_class"] == "lagoa":
                    # filed under a lagoon: the lagoon's name is where the point is
                    self.assertIn(sub["beach"], text)
                    self.assertIn("não em praia de mar", text)
                else:
                    self.assertNotIn(sub["beach"], text)
                if sub["listed"] == "complementar":
                    self.assertIn("ponto complementar", text)
                    self.assertIn("não tratado como local de banho", text)
        self.assertEqual(seen, {"foz", "lagoa", "estrutura", "complementar"})

    def test_each_kind_of_place_has_its_own_sentence(self):
        self.assertIn("foz", fnd.QUALIFIER["foz"])
        self.assertIn("lagoa", fnd.QUALIFIER["lagoa"])
        self.assertTrue(fnd.QUALIFIER["foz"].endswith(QUALIFIED))
        self.assertTrue(fnd.QUALIFIER["estrutura"].endswith(QUALIFIED))
        # a lagoon is not a part of a beach, so its sentence does not speak of "the whole beach"
        self.assertTrue(fnd.QUALIFIER["lagoa"].endswith("não em praia de mar"))
        self.assertEqual(set(fnd.QUALIFIER), {"foz", "lagoa", "estrutura"})

    def test_a_lagoon_point_under_a_beach_name_is_not_named_by_that_beach(self):
        self.assertTrue(fnd.named_by_its_lagoon("lagoa", "Lagoa Fictícia"))
        self.assertFalse(fnd.named_by_its_lagoon("lagoa", "Praia Fictícia do Norte"))
        self.assertFalse(fnd.named_by_its_lagoon("praia", "Lagoa Fictícia"))

    def test_numbers_are_written_the_brazilian_way(self):
        self.assertEqual(fnd.n_pt(24196), "24.196")
        self.assertEqual(fnd.rate_pt({"k": 131, "n": 212}), "62% (131 de 212)")
        self.assertEqual(fnd.day_pt("2026-12-21"), "21/12/2026")
        self.assertIn("1.234", fnd.rate_pt({"k": 1234, "n": 5678}))


def Contract_moved():
    samples, points = helpers.fixture()
    return generate(samples, points, patches=(("PERIOD_A", (2010, 2014)), ("PERIOD_B", (2025, 2026)),
                                              ("SCREEN_DIFF", -1.0), ("SCREEN_SE", -1.0)))


class Validator(unittest.TestCase):
    """The generator refuses to write a finding that breaks the contract; these are the breaks it must see."""

    def setUp(self):
        found = helpers.full_run()["findings"]
        self.city = copy.deepcopy(next(f for f in found if f["type"] == "rate_change_between_periods"))
        self.point = copy.deepcopy(next(f for f in found if f["subject"]["location_class"] == "foz"))
        self.plain = copy.deepcopy(next(f for f in found if f["subject"]["location_class"] == "praia"))

    def reseal(self, f):
        f["id"] = contract_id(f)
        return f

    def test_a_good_finding_has_no_problems(self):
        for f in (self.city, self.point, self.plain):
            self.assertEqual(fnd.validate(f), [])

    def test_a_float_anywhere(self):
        self.city["attacks"][0]["result"]["share"] = 0.42
        self.assertTrue(any("float" in p for p in fnd.validate(self.city)))

    def test_a_changed_claim_under_an_old_id(self):
        self.city["claim"]["params"]["a"]["k"] += 1
        self.assertIn("id does not match the content", fnd.validate(self.city))

    def test_a_missing_or_unknown_attack(self):
        self.city["attacks"] = [a for a in self.city["attacks"] if a["name"] != "fixed_panel"]
        self.assertIn("missing attack fixed_panel", fnd.validate(self.city))
        self.city["attacks"].append({"name": "vibes", "question": "?", "result": {}, "holds": True})
        self.assertIn("unknown attack vibes", fnd.validate(self.city))

    def test_an_analysis_that_was_not_run_must_say_why(self):
        self.city["attacks"][0]["holds"] = None
        self.city["attacks"][0].pop("note", None)
        self.assertTrue(any("says why" in p for p in fnd.validate(self.city)))

    def test_unknown_keys_and_types(self):
        self.city["severity"] = "high"
        self.assertIn("unknown key severity", fnd.validate(self.city))
        del self.city["severity"]
        self.city["type"] = "beach_is_dirty"
        self.assertTrue(any("unknown type" in p for p in fnd.validate(self.city)))

    def test_a_date_with_a_time(self):
        self.city["generated_at"] = "2026-12-26T03:00Z"
        self.assertIn("generated_at must be YYYY-MM-DD", fnd.validate(self.city))

    def test_wording(self):
        for extra, problem in ((" A água está segura.", "forbidden wording"),
                               (" Evite o banho.", "forbidden wording"),
                               (" Isso ocorre por causa da chuva.", "forbidden wording"),
                               (" A CASAN é responsável.", "forbidden wording"),
                               (" A praia está imprópria.", "status words")):
            f = copy.deepcopy(self.city)
            f["claim"]["text_pt"] += extra
            self.assertTrue(any(problem in p for p in fnd.validate(f)), extra)

    def test_a_river_mouth_named_as_the_beach(self):
        f = self.point
        f["claim"]["text_pt"] = f["claim"]["text_pt"].replace(f["subject"]["label"],
                                                              f["subject"]["label"] + " da " + f["subject"]["beach"])
        self.assertTrue(any("must not be named by its beach" in p for p in fnd.validate(f)))
        g = copy.deepcopy(self.plain)
        g["subject"]["location_class"] = "foz"
        self.reseal(g)
        self.assertTrue(any("qualifying sentence" in p for p in fnd.validate(g)))

    def test_a_city_finding_names_no_point(self):
        self.city["subject"]["beach"] = "Praia Fictícia do Norte"
        self.reseal(self.city)
        self.assertIn("a city finding must have null point fields", fnd.validate(self.city))

    def test_the_generator_stops_on_a_broken_finding(self):
        samples, points = helpers.fixture()
        with mock.patch.dict(fnd.QUALIFIER, {"foz": "na foz do rio"}):
            with self.assertRaises(ValueError):
                generate(samples, points)


class Generators(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.points = helpers.fixture()
        cls.by_id = {p.id: p for p in cls.points}
        cls.ctx = {"generated_at": "2026-12-31", "data_through": max(s.day for s in cls.samples), "synthetic": True}
        cls.plain = next(p.id for p in cls.points if fnd.plain_bathing_point(p))

    def one(self, samples, point_id):
        found = [f for f in fnd.status_disagrees(samples, self.by_id, self.ctx)
                 if f["subject"]["point_id"] == point_id]
        self.assertEqual(len(found), 1)
        self.assertEqual(fnd.validate(found[0]), [])
        return found[0]

    def test_a_fit_status_over_a_high_sample_goes_to_a_person(self):
        rows = replace_latest(self.samples, self.plain, raw="900", value=900, qualifier="", cens="", gt800=True,
                              ge800=True, gt2000=False, status="propria")
        f = self.one(rows, self.plain)
        self.assertEqual(f["claim"]["params"]["case"], "fit_sample_above_limit")
        self.assertIs(f["requires_human"], True)
        self.assertIn("PRÓPRIA", f["claim"]["text_pt"])
        self.assertIn("900", f["claim"]["text_pt"])
        self.assertIs(f["attacks"][0]["holds"], True)

    def test_an_unfit_status_over_a_low_sample_does_not(self):
        rows = replace_latest(self.samples, self.plain, raw="50", value=50, qualifier="", cens="", gt800=False,
                              ge800=False, gt2000=False, status="impropria")
        f = self.one(rows, self.plain)
        self.assertEqual(f["claim"]["params"]["case"], "unfit_sample_within_limit")
        self.assertIs(f["requires_human"], False)
        self.assertIs(f["attacks"][0]["holds"], True)

    def test_exactly_800_fails_the_other_reading_of_the_limit(self):
        rows = replace_latest(self.samples, self.plain, raw="800", value=800, qualifier="", cens="", gt800=False,
                              ge800=True, gt2000=False, status="impropria")
        f = self.one(rows, self.plain)
        self.assertIs(f["attacks"][0]["holds"], False)

    def test_agreement_is_not_a_finding(self):
        rows = replace_latest(self.samples, self.plain, raw="50", value=50, qualifier="", cens="", gt800=False,
                              ge800=False, gt2000=False, status="propria")
        self.assertEqual([f for f in fnd.status_disagrees(rows, self.by_id, self.ctx)
                          if f["subject"]["point_id"] == self.plain], [])

    def test_a_point_no_longer_sampled_has_no_latest(self):
        later = dict(self.ctx, data_through="2027-06-30")
        self.assertEqual(fnd.status_disagrees(self.samples, self.by_id, later), [])
        self.assertEqual(fnd.exceedance_runs(self.samples, self.by_id, later), [])
        self.assertTrue(fnd.exceedance_runs(self.samples, self.by_id, self.ctx))

    def test_a_run_is_compared_with_the_point_s_own_long_run_rate(self):
        for f in fnd.exceedance_runs(self.samples, self.by_id, self.ctx):
            self.assertEqual(fnd.validate(f), [])
            p = f["claim"]["params"]
            self.assertEqual(p["run"]["n"], fnd.RUN_LENGTH)
            rows = [s for s in self.samples if s.point == f["subject"]["point_id"]]
            self.assertEqual(p["run"]["k"], sum(1 for s in rows[-fnd.RUN_LENGTH:] if s.gt800))
            self.assertEqual(p["long_run"], {"k": sum(1 for s in rows[:-fnd.RUN_LENGTH] if s.gt800),
                                             "n": len(rows) - fnd.RUN_LENGTH})
            alt = next(a for a in f["attacks"] if a["name"] == "alt_baseline")
            self.assertIn(alt["holds"], (True, False))
            self.assertIn(f"{p['run']['k']} das últimas {fnd.RUN_LENGTH}", f["claim"]["text_pt"])

    def test_a_revised_source_becomes_a_finding(self):
        previous = [dict(r) for r in records.sample_records(self.samples) if r["day"] <= "2026-06-30"]
        previous[5]["raw"] = "777"
        previous.pop(9)
        found = [f for f in generate(self.samples, self.points, previous=previous) if f["type"] == "source_revision"]
        self.assertEqual(len(found), 1)
        f = found[0]
        self.assertEqual(f["subject"]["scope"], "city")
        self.assertEqual(f["attacks"], [])
        self.assertEqual((f["claim"]["params"]["changed"], f["claim"]["params"]["added_in_past"]), (1, 1))
        self.assertEqual(f["tier"], "T0")
        unchanged = [dict(r) for r in records.sample_records(self.samples)]
        self.assertFalse([x for x in generate(self.samples, self.points, previous=unchanged)
                          if x["type"] == "source_revision"])

    def test_the_backtest_is_not_a_finding_unless_asked_for(self):
        self.assertFalse([x for x in generate(self.samples, self.points) if x["type"] == "forecast_scored"])
        f = next(x for x in generate(self.samples, self.points, backtest=True) if x["type"] == "forecast_scored")
        self.assertEqual(fnd.validate(f), [])
        self.assertEqual(f["claim"]["template"], "forecast_scored.backtest.v1")
        self.assertEqual(f["claim"]["params"]["sealed"], "no")
        self.assertIn("não lacradas", f["claim"]["text_pt"])
        self.assertIn("desenvolvimento", f["claim"]["text_pt"])
        self.assertEqual(f["tier"], "T3")

    def test_method_shifts_are_dated_and_marked_unconfirmed(self):
        shifts = [x for x in helpers.full_run()["findings"] if x["type"] == "lab_method_shift"]
        self.assertEqual(len(shifts), 3)
        for f in shifts:
            self.assertEqual(f["attacks"], [])
            self.assertIn("ainda não foi confirmada", f["claim"]["text_pt"])

    def test_a_recent_shift_does_not_claim_twelve_months_it_does_not_have(self):
        """The first real review caught a sentence that said "twelve months after" a date five months old."""
        shifts = {x["claim"]["params"]["shift"]: x for x in helpers.full_run()["findings"] if x["type"] == "lab_method_shift"}
        old, recent = shifts["era2_start"], shifts["lt10_flag_start"]
        self.assertIn("Nos doze meses anteriores:", old["claim"]["text_pt"])
        self.assertIn("Nos doze meses seguintes:", old["claim"]["text_pt"])
        self.assertEqual(old["claim"]["params"]["after"]["whole_window"], "yes")
        after = recent["claim"]["params"]["after"]
        self.assertEqual(after["whole_window"], "no")
        self.assertLess(after["days"], 365)
        self.assertIn("Nos doze meses anteriores:", recent["claim"]["text_pt"])
        self.assertNotIn("doze meses seguintes", recent["claim"]["text_pt"])
        self.assertIn(f"Nos {after['days']} dias seguintes que o registro cobre, de {fnd.day_pt(after['from'])} a "
                      f"{fnd.day_pt(after['to'])} (menos de doze meses):", recent["claim"]["text_pt"])
        self.assertEqual(recent["evidence"][1]["rows"], f"day={after['from']}..{after['to']}")
        self.assertIn("less than twelve months", recent["evidence"][1]["what"])
        self.assertEqual(fnd.validate(recent), [])


if __name__ == "__main__":
    unittest.main()
