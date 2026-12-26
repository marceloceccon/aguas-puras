"""Tests for the data contract and the bundle.

They run on the synthetic fixture, so they need neither the network nor the
state agency's data. One test class checks the real exports as well, and is
skipped with a message when they are not on disk.
"""
import json
import os
import struct
import sys
import tempfile
import unittest
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from aguas import bundle, contract as c, records  # noqa: E402

FIXTURE = os.path.join(os.path.dirname(HERE), "fixtures", "synthetic")
REAL = os.path.join(os.path.dirname(os.path.dirname(HERE)), "data", "raw", "ima")
SNAPSHOT = os.path.join(os.path.dirname(HERE), "snapshots", "ima-florianopolis-2026-12-26.sha256")


def _read(path):
    with open(path, "rb") as fh:
        return fh.read()


class CountRules(unittest.TestCase):
    def test_flags_decide_censoring(self):
        self.assertEqual(c._parse_count("<20", date(2005, 1, 3)), ("<", 20, "left"))
        self.assertEqual(c._parse_count(">24196", date(2020, 1, 6)), (">", 24196, "right"))
        self.assertEqual(c._parse_count(">=16000", date(2005, 1, 3)), (">=", 16000, "right"))

    def test_unflagged_floors_are_marked_by_era(self):
        # A plain 230 is a floor only in the second laboratory era.
        self.assertEqual(c._parse_count("230", date(2012, 6, 4))[2], "left_inferred")
        self.assertEqual(c._parse_count("230", date(2016, 6, 6))[2], "")
        # A plain 10 may be a non-detect until the export starts flagging "<10".
        self.assertEqual(c._parse_count("10", date(2020, 1, 6))[2], "left_possible")
        self.assertEqual(c._parse_count("10", date(2026, 8, 3))[2], "")

    def test_exactly_800_is_not_an_exceedance_in_the_legal_reading(self):
        self.assertIs(c._exceeds(800, "", c.LIMIT_SAMPLE), False)
        self.assertIs(c._exceeds(800, "", c.LIMIT_SAMPLE, inclusive=True), True)
        self.assertIs(c._exceeds(801, "", c.LIMIT_SAMPLE), True)

    def test_censored_values_exceed_only_when_certain(self):
        self.assertIs(c._exceeds(24196, "right", c.LIMIT_LATEST), True)
        self.assertIs(c._exceeds(20, "left", c.LIMIT_SAMPLE), False)
        self.assertIsNone(c._exceeds(None, "", c.LIMIT_SAMPLE))

    def test_unparseable_count_is_kept_without_a_value(self):
        self.assertEqual(c._parse_count("ausente", date(2020, 1, 6)), ("", None, ""))


class Naming(unittest.TestCase):
    def test_doubled_space_does_not_make_a_second_beach(self):
        self.assertEqual(c.norm_text("Praia Fictícia  do Sul"), "Praia Fictícia do Sul")
        self.assertEqual(c.point_slug("Praia Fictícia do Sul", "Ponto 05"), "05-praia-ficticia-do-sul")

    def test_location_class_reads_only_the_agency_text(self):
        self.assertEqual(c.location_class("Rua Dois, n°20, na foz do rio"), "foz")
        self.assertEqual(c.location_class("Rua Oito, na lagoa"), "lagoa")
        self.assertEqual(c.location_class("Avenida Seis, próximo ao bolsão da CASAN"), "estrutura")
        self.assertEqual(c.location_class("Em frente à Rua Um"), "praia")

    def test_a_point_filed_under_a_lagoon_is_a_lagoon_point(self):
        # Its location text is a street address with no word about water in it.
        self.assertEqual(c.location_class("Rua Três, próximo ao trapiche", "Lagoa Fictícia"), "lagoa")
        self.assertEqual(c.location_class("Rua Três, próximo ao trapiche", "LAGOA FICTÍCIA"), "lagoa")
        # A sea beach whose name contains the word is not a lagoon.
        self.assertEqual(c.location_class("Em frente à Rua Um", "Praia da Barra da Lagoa"), "praia")
        # A river mouth stays a river mouth wherever it is filed.
        self.assertEqual(c.location_class("Na foz do rio", "Lagoa Fictícia"), "foz")

    def test_weeks_start_on_monday(self):
        self.assertEqual(c.week_of(date(2002, 12, 30)), 0)
        self.assertEqual(c.week_of(date(2003, 1, 5)), 0)
        self.assertEqual(c.week_of(date(2003, 1, 6)), 1)
        self.assertEqual(c.week_start(1).weekday(), 0)


class Fixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.report = c.load_samples(FIXTURE)
        cls.points = c.load_points(cls.samples, FIXTURE)

    def test_every_row_is_accounted_for(self):
        r = self.report
        self.assertEqual(r.rows_read, len(self.samples) + r.rows_no_records + r.rows_bad_shape
                         + r.rows_bad_date + r.rows_duplicate)
        self.assertEqual(r.rows_bad_shape, 0)
        self.assertGreater(r.rows_no_records, 0)

    def test_points_and_names(self):
        self.assertEqual(len(self.points), 8)
        self.assertEqual(len({p.beach for p in self.points}), 6)
        self.assertGreater(self.report.names_respelled, 0)

    def test_complementary_point_is_joined_and_marked(self):
        by = {p.label: p for p in self.points}
        self.assertEqual(by["Ponto 08"].listed, "complementar")
        self.assertEqual(by["Ponto 01"].listed, "main")
        self.assertTrue(all(p.lat is not None for p in self.points))

    def test_all_three_eras_and_every_flag_appear(self):
        self.assertEqual({s.era for s in self.samples}, {1, 2, 3})
        self.assertEqual({s.cens for s in self.samples}, {"", "left", "right", "left_inferred", "left_possible"})
        self.assertIn("indeterminado", {s.status for s in self.samples})

    def test_time_is_converted_with_historical_summer_time(self):
        jan2010 = next(s for s in self.samples if s.day.startswith("2010-01"))
        jul2010 = next(s for s in self.samples if s.day.startswith("2010-07"))
        off = lambda s: (int(s.utc[11:13]) - int(s.time[:2])) % 24
        self.assertEqual(off(jan2010), 2)      # summer time was in force in January 2010
        self.assertEqual(off(jul2010), 3)

    def test_source_row_points_back_into_the_export(self):
        s = self.samples[0]
        name, line = s.src.split("#L")
        with open(os.path.join(FIXTURE, name), encoding="utf-8-sig") as fh:
            row = fh.read().splitlines()[int(line) - 1]
        self.assertIn(s.raw, row)
        self.assertIn(s.label, row)

    def test_bundle_grids(self):
        with tempfile.TemporaryDirectory() as tmp:
            meta = bundle.build(self.samples, self.points, self.report, tmp, municipality="x", synthetic=True,
                                source_url="", generated_at="2026-12-26T00:00:00Z")
            n_p, n_w = meta["counts"]["points"], meta["counts"]["weeks"]
            grid = _read(os.path.join(tmp, "grid.bin"))
            state = _read(os.path.join(tmp, "state.bin"))
            value = _read(os.path.join(tmp, "value.bin"))
            self.assertEqual((len(grid), len(state), len(value)), (n_p * n_w, n_p * n_w, n_p * n_w * 2))
            pts = json.loads(_read(os.path.join(tmp, "points.json")))
            self.assertEqual([p["id"] for p in pts], meta["order"])
            # The grid cell of a point's latest sample holds its class, and the value grid its count.
            pi = 0
            last = pts[pi]["latest"]
            w = c.week_of(date.fromisoformat(last["day"]))
            self.assertEqual(grid[pi * n_w + w] & 3, last["cls"])
            self.assertEqual(struct.unpack_from("<H", value, (pi * n_w + w) * 2)[0], min(last["value"], 65535))
            # A week with two samples is flagged, and the status is carried forward with its age.
            self.assertTrue(any(b & 0x80 for b in grid))
            row = state[pi * n_w:(pi + 1) * n_w]
            self.assertEqual(row[w] >> 2, 0)
            self.assertTrue(any((b >> 2) > 0 and (b & 3) for b in row))
            cols = json.loads(_read(os.path.join(tmp, "samples", pts[0]["id"] + ".json")))
            self.assertEqual(len(cols["day"]), pts[0]["n"])

    def test_records_hold_no_floats(self):
        recs = records.sample_records(self.samples[:50]) + records.snapshot_records(
            self.report, source="x", fetched_at="2026-12-26T00:00:00Z")
        for r in recs:
            for v in r.values():
                self.assertNotIsInstance(v, float)
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(TypeError):
                records.write_jsonl(os.path.join(tmp, "x.jsonl"), [{"type": "bad", "p": 0.5}])


@unittest.skipUnless(os.path.isdir(REAL), "the agency's exports are not on disk (run `python3 -m aguas fetch`)")
class RealExports(unittest.TestCase):
    """Properties that hold for any copy of the exports. The counts of one dated
    snapshot are checked in test_real_snapshot.py against a file kept outside Git."""

    @classmethod
    def setUpClass(cls):
        with open(SNAPSHOT, encoding="utf-8") as fh:
            want = dict(reversed(line.split()) for line in fh if line.strip())
        have = {}
        for name in want:
            path = os.path.join(REAL, name)
            if os.path.exists(path):
                have[name] = c.sha256_file(path)
        cls.same_snapshot = have == want
        cls.samples, cls.report = c.load_samples(REAL)
        cls.points = c.load_points(cls.samples, REAL)

    def test_nothing_is_dropped_without_a_reason(self):
        r = self.report
        self.assertEqual(r.rows_bad_shape + r.rows_bad_date + r.rows_duplicate + r.rows_no_count, 0)
        self.assertEqual(r.rows_read, len(self.samples) + r.rows_no_records)

    def test_every_point_has_coordinates_from_one_of_the_two_lists(self):
        self.assertTrue(all(p.lat is not None and p.listed for p in self.points))


if __name__ == "__main__":
    unittest.main(verbosity=2)
