"""Write synthetic daily rain for the synthetic fixture, in the layout of the weather cache.

Nothing here is real. The rain is invented so that tests, CI and the app can
run the rain experiment without the network. To give the code something to
find, a day's rain follows the notes the fixture's samplers "wrote" that day
(more rain where they noted moderate or heavy rain), with seeded noise; days
with no sample get seeded random rain.

    python3 fixtures/make_synthetic_weather.py        (run from pipeline/)
"""
import json
import os
import random
import sys
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from aguas import contract as c, weather as w  # noqa: E402

FIXTURE = os.path.join(HERE, "synthetic")
OUT = os.path.join(FIXTURE, "weather")
PRODUCT = "synthetic"
STEP = 0.25
LEVEL_MM = {"Ausente": 0.0, "Fraca": 2.0, "Moderada": 12.0, "Intensa": 45.0}


def main():
    rng = random.Random(20261226)
    samples, _ = c.load_samples(FIXTURE)
    points = c.load_points(samples, FIXTURE)
    cell_of = {p.id: (w.snap(p.lat, STEP), w.snap(p.lon, STEP)) for p in points}
    notes = {}
    for s in samples:
        notes.setdefault((cell_of[s.point], s.day), []).append(LEVEL_MM.get(s.rain, 0.0))
    first = date(min(int(s.day[:4]) for s in samples), 1, 1)
    last = date.fromisoformat(max(s.day for s in samples))
    os.makedirs(OUT, exist_ok=True)
    for name in os.listdir(OUT):
        if name.endswith(".json"):
            os.remove(os.path.join(OUT, name))
    for cell in sorted(set(cell_of.values())):
        days, vals = [], []
        d = first
        while d <= last:
            noted = notes.get((cell, d.isoformat()))
            if noted:
                mm = sum(noted) / len(noted) * rng.uniform(0.5, 1.5)
            else:
                mm = rng.choice([0.0, 0.0, 0.0, 0.0, 0.4, 3.0, 11.0, 30.0]) * rng.uniform(0.5, 1.5)
            days.append(d.isoformat())
            vals.append(round(mm, 1))
            d += timedelta(days=1)
        doc = {"latitude": cell[0], "longitude": cell[1], "timezone": "America/Sao_Paulo", "synthetic": True,
               "daily_units": {"time": "iso8601", "precipitation_sum": "mm"},
               "daily": {"time": days, "precipitation_sum": vals}}
        with open(os.path.join(OUT, w._fname(PRODUCT, cell[0], cell[1], first, last)), "w", encoding="utf-8") as fh:
            json.dump(doc, fh, separators=(",", ":"))
            fh.write("\n")
    print(len(set(cell_of.values())), "cell(s) written to", OUT)


if __name__ == "__main__":
    main()
