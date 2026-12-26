"""Tests for the rain cache and the rain inputs. No network and no numpy."""
import io
import json
import os
import sys
import unittest
import urllib.parse
from datetime import date, timedelta
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helpers  # noqa: E402

from aguas import weather as w  # noqa: E402


def write_cell(folder, product, lat, lon, start, values):
    days = [(start + timedelta(days=i)).isoformat() for i in range(len(values))]
    name = w._fname(product, lat, lon, start, start + timedelta(days=len(values) - 1))
    with open(os.path.join(folder, name), "w", encoding="utf-8") as fh:
        json.dump({"daily": {"time": days, "precipitation_sum": values}}, fh)
    return name


class Cells(unittest.TestCase):
    def test_points_share_a_few_grid_cells(self):
        _, points = helpers.fixture()
        cells = w.cells_for(points, 0.25)
        self.assertEqual(len(points), 8)
        self.assertEqual(len(cells), 2)
        for lat, lon in cells:
            self.assertAlmostEqual(lat / 0.25, round(lat / 0.25))
            self.assertAlmostEqual(lon / 0.25, round(lon / 0.25))

    def test_snapping_is_to_the_nearest_node(self):
        self.assertEqual(w.snap(-27.43, 0.25), -27.5)
        self.assertEqual(w.snap(-27.61, 0.25), -27.5)
        self.assertEqual(w.snap(-27.63, 0.25), -27.75)
        self.assertEqual(w.snap(-48.448, 0.1), -48.4)


class Cache(unittest.TestCase):
    def test_a_value_wins_over_a_gap_when_files_overlap(self):
        d = helpers.tmpdir()
        write_cell(d, "era5", -27.5, -48.5, date(2026, 1, 1), [1.0, 2.0, None, None])
        write_cell(d, "era5", -27.5, -48.5, date(2026, 1, 3), [5.5, None])
        cell = w.load(d)["era5"][(-27.5, -48.5)]
        self.assertEqual(cell, {"2026-01-01": 1.0, "2026-01-02": 2.0, "2026-01-03": 5.5, "2026-01-04": None})

    def test_other_files_in_the_folder_are_ignored(self):
        d = helpers.tmpdir()
        write_cell(d, "era5", -27.5, -48.5, date(2026, 1, 1), [1.0])
        with open(os.path.join(d, "requests.log"), "w") as fh:
            fh.write("not json\n")
        with open(os.path.join(d, "notes.json"), "w") as fh:
            fh.write("{}")
        self.assertEqual(list(w.load(d)), ["era5"])

    def test_no_folder_means_no_rain(self):
        _, points = helpers.fixture()
        self.assertEqual(w.rain_for(os.path.join(helpers.tmpdir(), "absent"), points), {})
        self.assertEqual(w.rain_for(None, points), {})


class Inputs(unittest.TestCase):
    def setUp(self):
        _, self.points = helpers.fixture()
        self.pid = self.points[0].id
        lat, lon = w.snap(self.points[0].lat, 0.25), w.snap(self.points[0].lon, 0.25)
        # 1 to 10 January: 0, 0, 0, 4, 0, 0, 8, 1, 2, 16
        self.cells = {(lat, lon): {(date(2026, 1, 1) + timedelta(days=i)).isoformat(): v
                                   for i, v in enumerate([0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 8.0, 1.0, 2.0, 16.0])}}

    def test_sums_end_the_day_before(self):
        rain = w.Rain("era5", self.cells, self.points)
        f = rain.features(self.pid, date(2026, 1, 10))
        self.assertEqual((f["r24"], f["r48"], f["r72"]), (2.0, 3.0, 11.0))
        self.assertEqual(f["r7d"], 15.0)
        self.assertEqual(f["same"], 16.0)
        self.assertEqual(f["dry"], 0)
        self.assertFalse(f["missing"])
        self.assertFalse(f["same_missing"])

    def test_dry_days_before(self):
        rain = w.Rain("era5", self.cells, self.points)
        f = rain.features(self.pid, date(2026, 1, 7))
        self.assertEqual(f["r24"], 0.0)
        self.assertEqual(f["dry"], 2)
        self.assertEqual(f["same"], 8.0)

    def test_the_sampling_day_never_leaks_into_the_advance_sums(self):
        rain = w.Rain("era5", self.cells, self.points)
        before = rain.features(self.pid, date(2026, 1, 10))
        wet = {k: dict(v) for k, v in self.cells.items()}
        next(iter(wet.values()))["2026-01-10"] = 99.0
        after = w.Rain("era5", wet, self.points).features(self.pid, date(2026, 1, 10))
        for key in ("r24", "r48", "r72", "r7d", "dry", "missing"):
            self.assertEqual(before[key], after[key])
        self.assertEqual(after["same"], 99.0)

    def test_a_gap_is_flagged_not_read_as_dry(self):
        gap = {k: dict(v) for k, v in self.cells.items()}
        next(iter(gap.values()))["2026-01-09"] = None
        rain = w.Rain("era5", gap, self.points)
        self.assertTrue(rain.features(self.pid, date(2026, 1, 10))["missing"])
        f = rain.features(self.pid, date(2026, 1, 11))           # the day itself is not on disk
        self.assertTrue(f["same_missing"])
        self.assertTrue(rain.features(self.pid, date(2027, 6, 1))["missing"])


class Fetching(unittest.TestCase):
    """The network is replaced: these tests check what would be asked, and that nothing is asked twice."""

    def setUp(self):
        _, self.points = helpers.fixture()
        self.dir = helpers.tmpdir()
        self.calls = []
        self.end = date(2026, 12, 10)

    def fake(self, req, timeout=None):
        self.calls.append(req)
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(req.full_url).query))
        a, b = date.fromisoformat(q["start_date"]), date.fromisoformat(q["end_date"])
        days = [(a + timedelta(days=i)).isoformat() for i in range((b - a).days + 1)]
        body = json.dumps({"daily": {"time": days, "precipitation_sum": [1.5] * len(days)}}).encode()
        resp = io.BytesIO(body)
        resp.status = 200
        return resp

    def fetch(self):
        with mock.patch.object(w, "START", date(2026, 12, 1)), mock.patch.object(w.time, "sleep") as sleep, \
                mock.patch.object(w.urllib.request, "urlopen", self.fake):
            names = w.fetch(self.dir, self.points, end=self.end, log=lambda *a: None)
        return names, sleep

    def test_one_request_per_cell_and_nothing_twice(self):
        names, sleep = self.fetch()
        cells = sum(len(w.cells_for(self.points, step)) for _model, step in w.PRODUCTS.values())
        self.assertEqual(len(names), cells)
        self.assertEqual(len(self.calls), cells)
        self.assertEqual(sleep.call_count, cells - 1)                 # a pause between requests
        self.assertGreaterEqual(w.PAUSE_S, 5)
        again, _ = self.fetch()
        self.assertEqual(again, [])
        self.assertEqual(len(self.calls), cells)                      # the second run asked for nothing

    def test_the_request_identifies_nobody(self):
        self.fetch()
        allowed = {"latitude", "longitude", "start_date", "end_date", "daily", "timezone", "models"}
        for req in self.calls:
            self.assertTrue(req.full_url.startswith(w.API + "?"))
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(req.full_url).query))
            self.assertLessEqual(set(q), allowed)
            self.assertEqual(q["daily"], "precipitation_sum")
            headers = {k.lower(): v for k, v in req.header_items()}
            self.assertEqual(set(headers), {"user-agent"})
            for word in ("aguas", "observat", "@", "github", "ceccon"):
                self.assertNotIn(word, headers["user-agent"].lower())
            self.assertEqual(len(q["latitude"].split(".")[1]), 2)     # a grid node, not a sampling point

    def test_only_the_missing_tail_is_asked_for(self):
        self.fetch()
        first = len(self.calls)
        self.end = date(2026, 12, 14)
        self.fetch()
        tail = self.calls[first:]
        self.assertEqual(len(tail), first)
        for req in tail:
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(req.full_url).query))
            self.assertEqual((q["start_date"], q["end_date"]), ("2026-12-11", "2026-12-14"))

    def test_an_unexpected_answer_stops_the_run(self):
        def bad(req, timeout=None):
            resp = io.BytesIO(b'{"error": true}')
            resp.status = 200
            return resp
        with mock.patch.object(w, "START", date(2026, 12, 1)), mock.patch.object(w.time, "sleep"), \
                mock.patch.object(w.urllib.request, "urlopen", bad):
            with self.assertRaises(RuntimeError):
                w.fetch(self.dir, self.points, end=self.end, log=lambda *a: None)
        self.assertEqual([n for n in os.listdir(self.dir) if n.endswith(".json")], [])


class SyntheticRain(unittest.TestCase):
    def test_the_fixture_has_rain_for_every_sampling_day(self):
        samples, points = helpers.fixture()
        rains = w.rain_for(helpers.WEATHER, points)
        self.assertEqual(list(rains), ["synthetic"])
        rain = rains["synthetic"]
        self.assertEqual(rain.describe()["cells"], 2)
        for s in samples[::37]:
            f = rain.features(s.point, date.fromisoformat(s.day))
            self.assertFalse(f["same_missing"])
            self.assertGreaterEqual(f["same"], 0.0)

    def test_the_generator_is_repeatable(self):
        sys.path.insert(0, os.path.join(helpers.PIPELINE, "fixtures"))
        import make_synthetic_weather as gen
        out = helpers.tmpdir()
        with mock.patch.object(gen, "OUT", out), mock.patch("builtins.print"):
            gen.main()
        names = sorted(n for n in os.listdir(helpers.WEATHER) if n.endswith(".json"))
        self.assertEqual(sorted(os.listdir(out)), names)
        for name in names:
            with open(os.path.join(out, name), "rb") as a, open(os.path.join(helpers.WEATHER, name), "rb") as b:
                self.assertEqual(a.read(), b.read(), name)

    def test_the_files_say_they_are_invented(self):
        for name in os.listdir(helpers.WEATHER):
            self.assertTrue(name.startswith("synthetic_"))
            self.assertIs(helpers.read_json(os.path.join(helpers.WEATHER, name), floats_ok=True)["synthetic"], True)


if __name__ == "__main__":
    unittest.main()
