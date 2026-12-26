"""Write the synthetic fixture: made-up exports in the exact layout of the source.

Nothing here is real. Beach names, coordinates and counts are invented so that
tests, CI and the app can run without the state agency's data. The values are
chosen to exercise every rule in the contract: the three laboratory eras, every
censoring flag, a doubled space in a name, a week with two samples, a point
with no sample in a year, a complementary point and an indeterminate status.

    python3 fixtures/make_synthetic.py        (run from pipeline/)
"""
import csv
import json
import os
import random
from datetime import date, timedelta

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "synthetic")
HEADER = ["Municipio", "Balneario", "Ponto Coleta", "Localização", "Data", "Hora", "Vento", "Maré", "Chuva",
          "Água (ºC}", "Ar (ºC}", "E. coli NMP*/100ml", "Condição"]
CITY = "Município Fictício"
# name, label, location text, lat, lon, typical exceedance, list
POINTS = [
    ("Praia Fictícia do Norte", "Ponto 01", "Em frente à Rua Um", -27.4300, -48.4480, 0.03, "main"),
    ("Praia Fictícia do Norte", "Ponto 02", "Rua Dois, n°20, na foz do rio", -27.4360, -48.4500, 0.70, "main"),
    ("Praia Fictícia do Leste", "Ponto 03", "Em frente à Rua Três", -27.5750, -48.4210, 0.08, "main"),
    ("Lagoa Fictícia", "Ponto 04", "Rua Quatro, próximo ao trapiche", -27.6050, -48.4620, 0.35, "main"),
    ("Praia Fictícia  do Sul", "Ponto 05", "Em frente à Rua Cinco", -27.7480, -48.5080, 0.05, "main"),
    ("Baía Fictícia", "Ponto 06", "Avenida Seis, próximo ao bolsão da CASAN", -27.5860, -48.5480, 0.85, "main"),
    ("Praia Fictícia do Oeste", "Ponto 07", "Em frente à Rua Sete", -27.5020, -48.5210, 0.20, "main"),
    ("Praia Fictícia do Norte", "Ponto 08", "Rua Oito, na lagoa", -27.4250, -48.4380, 0.75, "complementar"),
]
YEARS = [2010, 2011, 2012, 2013, 2014, 2025, 2026]


def count_for(rng, d, p_exceed):
    era = 1 if d < date(2011, 10, 1) else 2 if d < date(2013, 11, 1) else 3
    hot = rng.random() < p_exceed
    if era == 1:
        v = rng.choice([1100, 1300, 1700, 2400, 5000, 9000]) if hot else rng.choice([20, 40, 80, 130, 300, 500, 800])
        if not hot and rng.random() < 0.25:
            return "<20"
        if hot and rng.random() < 0.15:
            return ">=16000"
        return str(v)
    if era == 2:
        return str(rng.choice([1100, 2400, 5400])) if hot else rng.choice(["230", "230", "490", "790"])
    if hot:
        return ">24196" if rng.random() < 0.1 else str(rng.randint(801, 24000))
    if rng.random() < 0.3:
        return "<10" if d >= date(2026, 7, 27) else "10"
    return str(rng.randint(11, 800))


def main():
    rng = random.Random(20261226)
    os.makedirs(OUT, exist_ok=True)
    history = {p[1]: [] for p in POINTS}
    marked = False        # one indeterminate status, so the contract's third status is exercised
    for year in YEARS:
        rows = []
        for name, label, loc, _lat, _lon, p_exceed, _kind in POINTS:
            if label == "Ponto 08" and year < 2013:
                rows.append([CITY, name, label, str(year), "Sem registros"])
                continue
            d = date(year, 1, 4)
            d += timedelta(days=(7 - d.weekday()) % 7)            # first Monday
            while d.year == year:
                weekly = d.month in (11, 12, 1, 2, 3)
                day = d + timedelta(days=rng.choice([0, 0, 0, 1, 1, 2]))
                if day.year != year:
                    break
                rain = rng.choice(["Ausente", "Ausente", "Ausente", "Fraca", "Moderada", "Intensa"])
                p = min(0.95, p_exceed * (2.0 if rain in ("Moderada", "Intensa") else 1.0))
                raw = count_for(rng, day, p)
                history[label].append(raw)
                last5 = history[label][-5:]
                over = sum(1 for x in last5 if int(x.lstrip("<>=")) > 800)
                status = "IMPRÓPRIA" if over > 1 or int(raw.lstrip("<>=")) > 2000 else "PRÓPRIA"
                if label == "Ponto 03" and year == 2014 and not marked:
                    status, marked = "INDETERMINADO", True
                rows.append([CITY, name, label, loc, day.strftime("%d/%m/%Y"),
                             f"{rng.randint(7, 11):02d}:{rng.randint(0, 59):02d}",
                             rng.choice(["Norte", "Sul", "Leste", "Nordeste"]), rng.choice(["Enchente", "Vazante"]),
                             rain, str(rng.randint(18, 28)), str(rng.randint(17, 32)), raw, status])
                if label == "Ponto 01" and day.month == 1 and day.day < 12:   # a second sample in the same week
                    rows.append([CITY, name, label, loc, (day + timedelta(days=2)).strftime("%d/%m/%Y"), "09:30",
                                 "Sul", "Vazante", "Ausente", "24", "26", "45", "PRÓPRIA"])
                d += timedelta(days=7 if weekly else 28)
        rows.sort(key=lambda r: (r[1], r[2], r[4][6:] + r[4][3:5] + r[4][:2] if len(r) > 5 else ""), reverse=True)
        with open(os.path.join(OUT, f"historico_exemplo_{year}.csv"), "w", encoding="utf-8-sig", newline="") as fh:
            w = csv.writer(fh, quoting=csv.QUOTE_MINIMAL)
            w.writerow(HEADER)
            w.writerows(rows)
    def entry(i, p):
        return {"CODIGO": f"00000000-0000-4000-8000-{i:012d}", "MUNICIPIO_COD_IBGE": "0000000", "MUNICIPIO": CITY,
                "PONTO_NOME": p[1], "BALNEARIO": " ".join(p[0].split()), "LOCALIZACAO": p[2],
                "LATITUDE": f"{p[3]:.8f}", "LONGITUDE": f"{p[4]:.8f}", "ULTIMA_COLETA": "2026-12-21",
                "CONDICAO": "PRÓPRIO"}
    for fname, kind in (("mapa.json", "main"), ("mapa_complementar.json", "complementar")):
        with open(os.path.join(OUT, fname), "w", encoding="utf-8") as fh:
            json.dump([entry(i, p) for i, p in enumerate(POINTS, 1) if p[6] == kind], fh, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
