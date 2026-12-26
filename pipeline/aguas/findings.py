"""Typed findings: the sentences the audit may put in front of the reviewer.

The contract is docs/observatorio/FINDINGS.md. A finding is a sentence rendered
by code from a template, the numbers behind it, and the analyses that tried to
break it. It holds integers and strings only.

Rules the generators follow, each checked by `validate`:

- no cause and no responsible party, ever;
- "própria" and "imprópria" only for the agency's status;
- nothing is called safe or clean, and nobody is told to swim or not to swim;
- a point that is not a plain bathing point is described by the agency's own
  location text with a sentence saying it does not stand for the whole beach,
  and the beach name is left out of the sentence.

Standard library only; the numbers come from audit.py, models.py and scoreboard.py.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import date

from . import audit
from . import contract as c
from . import models as m
from . import stats as st

SCHEMA = 1
TYPES = ("status_disagrees_with_latest_sample", "exceedance_run", "source_revision",
         "rate_change_between_periods", "forecast_scored", "lab_method_shift")
ATTACKS = ("ge_800_rule", "era_split", "fixed_panel", "day_clustered_interval", "alt_baseline")
REQUIRED_ATTACKS = {
    "status_disagrees_with_latest_sample": {"ge_800_rule"},
    "exceedance_run": {"ge_800_rule", "alt_baseline"},
    "source_revision": set(),
    "rate_change_between_periods": {"ge_800_rule", "era_split", "day_clustered_interval"},
    "forecast_scored": {"alt_baseline"},
    "lab_method_shift": set(),
}
RUN_LENGTH = 10
RUN_MIN = 5
ACTIVE_DAYS = 45             # "latest" means something only while the point is still being sampled
RUN_SPAN_DAYS = 400          # and a run of ten samples only when they are recent
QUALIFIER = {
    "foz": "ponto de coleta na foz de um rio ou canal; não representa a praia inteira",
    "lagoa": "ponto de coleta em lagoa, não em praia de mar",
    "estrutura": "ponto de coleta junto a uma estrutura de drenagem ou de saneamento; não representa a praia inteira",
}
COMPLEMENTAR = "ponto complementar do IMA-SC, monitorado mas não tratado como local de banho"
STATUS_PT = {"propria": "PRÓPRIA", "impropria": "IMPRÓPRIA", "indeterminado": "INDETERMINADA"}
MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
             "novembro", "dezembro"]
# Words a generated sentence must never contain. The status words are checked apart.
FORBIDDEN = re.compile(
    r"\bsegur[oa]s?\b|\blimp[oa]s?\b|\bpode nadar\b|\bn[ãa]o nade\b|\bevite\b|\bpor causa\b|\bdevido\b|\bcausad[oa]\b"
    r"|\bculpa\b|\brespons[áa]ve[li]s?\b|\bcontaminad[oa]\b|\bpolu[íi]d[oa]\b|\bbalne[áa]vel\b"
    r"|\bporque\b|\bse deve\b|\bprovocad[oa]\b|\bconsequ[êe]ncia\b|\befeito direto\b|\bsem risco\b"
    r"|\bn[ãa]o h[áa] risco\b|\bpode entrar\b|\brecomend\w*|\besgotos?\b", re.IGNORECASE)
STATUS_WORD = re.compile(r"\bimpr[óo]pri[ao]s?\b|\bpr[óo]pri[ao]s?\b", re.IGNORECASE)


# ---------------------------------------------------------------- formatting

def n_pt(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def pct_pt(r: dict) -> str:
    """A rate as text: whole percent, or one decimal when there are a thousand samples or more."""
    k, n = r["k"], r["n"]
    if n <= 0:
        return "n/d"
    if n >= 1000:
        tenths = (2000 * k + n) // (2 * n)
        return f"{tenths // 10},{tenths % 10}%"
    return f"{(200 * k + n) // (2 * n)}%"


def rate_pt(r: dict) -> str:
    return f"{pct_pt(r)} ({n_pt(r['k'])} de {n_pt(r['n'])})"


def day_pt(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[0:4]}"


def month_pt(iso: str) -> str:
    return f"{MONTHS_PT[int(iso[5:7]) - 1]} de {iso[0:4]}"


def count_pt(s: c.Sample) -> str:
    """The count as published, with its flag, and thousands separated the Brazilian way."""
    return f"{s.qualifier}{n_pt(s.value)}"


# ---------------------------------------------------------------- subjects

def city_subject() -> dict:
    return {"scope": "city", "point_id": None, "label": None, "beach": None, "listed": None, "location": None,
            "location_class": None}


def point_subject(p: c.Point) -> dict:
    return {"scope": "point", "point_id": p.id, "label": p.label, "beach": p.beach, "listed": p.listed,
            "location": p.location, "location_class": p.location_class}


def plain_bathing_point(p: c.Point) -> bool:
    return p.listed == "main" and p.location_class == "praia"


def where_pt(p: c.Point) -> str:
    """How a sentence names a point.

    A plain bathing point is named by its beach. Any other point is named by the
    agency's location text and carries a qualifier, so that a result at a river
    mouth is not read as a result for the beach it is filed under. The one
    exception is a point filed under a lagoon: there the place name is where
    the point is, and a street address alone would not say which lagoon.
    """
    if plain_bathing_point(p):
        return f"No {p.label} ({p.beach})"
    q = COMPLEMENTAR if p.listed == "complementar" else QUALIFIER[p.location_class]
    if p.listed == "complementar" and p.location_class in QUALIFIER:
        q = COMPLEMENTAR + "; " + QUALIFIER[p.location_class]
    name = p.beach if named_by_its_lagoon(p.location_class, p.beach) else p.location
    return f"No {p.label} ({name}; {q})"


def named_by_its_lagoon(location_class: str | None, beach: str | None) -> bool:
    return location_class == "lagoa" and bool(beach) and c.is_lagoon_name(beach)


QUALIFYING = ("não representa a praia inteira", "não em praia de mar", "não tratado como local de banho")


# ---------------------------------------------------------------- assembling

def finding_id(type_: str, subject: dict, template: str, params: dict, data_through: str) -> str:
    core = {"type": type_, "subject": subject, "claim.template": template, "claim.params": params,
            "data_through": data_through}
    blob = json.dumps(core, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return "f-" + hashlib.sha256(blob).hexdigest()[:16]


def make(type_: str, subject: dict, template: str, params: dict, text: str, evidence: list, attacks: list, *,
         tier: str, requires_human: bool, ctx: dict) -> dict:
    return {"schema": SCHEMA, "id": finding_id(type_, subject, template, params, ctx["data_through"]), "type": type_,
            "generated_at": ctx["generated_at"], "data_through": ctx["data_through"], "synthetic": ctx["synthetic"],
            "subject": subject, "claim": {"template": template, "params": params, "text_pt": text},
            "evidence": evidence, "attacks": attacks, "tier": tier, "requires_human": requires_human}


def attack(name: str, question: str, result: dict, holds: bool | None, note: str | None = None) -> dict:
    out = {"name": name, "question": question, "result": result, "holds": holds}
    if note:
        out["note"] = note
    return out


def _floats(obj, path="") -> list[str]:
    if isinstance(obj, float):
        return [path]
    if isinstance(obj, dict):
        return [x for k, v in obj.items() for x in _floats(v, f"{path}.{k}")]
    if isinstance(obj, list):
        return [x for i, v in enumerate(obj) for x in _floats(v, f"{path}[{i}]")]
    return []


_KEYS = {
    "finding": {"schema", "id", "type", "generated_at", "data_through", "synthetic", "subject", "claim", "evidence",
                "attacks", "tier", "requires_human"},
    "subject": {"scope", "point_id", "label", "beach", "listed", "location", "location_class"},
    "claim": {"template", "params", "text_pt"},
    "attack": {"name", "question", "result", "holds", "note"},
}
_ID = re.compile(r"^f-[0-9a-f]{16}$")
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TEMPLATE = re.compile(r"^[a-z0-9_]+(\.[a-z0-9_]+)*\.v\d+$")


def validate(f: dict) -> list[str]:
    """Everything wrong with a finding, as text. An empty list means it fits the contract."""
    bad = []
    for key in ("schema", "id", "type", "generated_at", "data_through", "synthetic", "subject", "claim", "evidence",
                "attacks", "tier", "requires_human"):
        if key not in f:
            bad.append(f"missing {key}")
    if bad:
        return bad
    # The reviewer reads these files with strict schemas: an unknown key or a badly shaped value stops it.
    bad += [f"unknown key {k}" for k in sorted(set(f) - _KEYS["finding"])]
    for part, obj in (("subject", f["subject"]), ("claim", f["claim"])):
        if set(obj) != _KEYS[part]:
            bad.append(f"{part} must have exactly the keys {sorted(_KEYS[part])}")
            return bad
    if f["schema"] != SCHEMA:
        bad.append("unknown schema")
    if not _ID.match(str(f["id"])):
        bad.append("id must be f- and sixteen hex digits")
    for key in ("generated_at", "data_through"):
        if not _DAY.match(str(f[key])):
            bad.append(f"{key} must be YYYY-MM-DD")
    if not _TEMPLATE.match(f["claim"]["template"]):
        bad.append("claim.template must be <name>.v<N>")
    if not f["claim"]["text_pt"].strip():
        bad.append("claim.text_pt is empty")
    for e in f["evidence"]:
        if not e.get("name") or not e.get("what"):
            bad.append("an evidence item needs name and what")
        for key in ("k", "n"):
            if key in e and (isinstance(e[key], bool) or not isinstance(e[key], int) or e[key] < 0):
                bad.append(f"evidence {e.get('name')}: {key} must be a count")
    for a in f["attacks"]:
        if not set(a) <= _KEYS["attack"] or not {"name", "question", "result", "holds"} <= set(a):
            bad.append(f"attack {a.get('name')}: keys must be name, question, result, holds and optionally note")
            return bad
        if not isinstance(a["result"], dict):
            bad.append(f"attack {a['name']}: result must be an object")
        if a["holds"] is None and not a.get("note"):
            bad.append(f"attack {a['name']}: an analysis that could not be run says why in note")
    if f["type"] not in TYPES:
        bad.append(f"unknown type {f['type']}")
    if f["tier"] not in ("T0", "T3"):
        bad.append(f"unknown tier {f['tier']}")
    bad += [f"float at {p}" for p in _floats(f)]
    sub = f["subject"]
    if sub["scope"] == "city":
        if any(sub[k] is not None for k in ("point_id", "label", "beach", "listed", "location", "location_class")):
            bad.append("a city finding must have null point fields")
    elif sub["scope"] == "point":
        if sub["listed"] not in ("main", "complementar"):
            bad.append("subject.listed must be main or complementar")
        if sub["location_class"] not in ("praia", "foz", "lagoa", "estrutura"):
            bad.append("unknown location_class")
    else:
        bad.append("unknown scope")
    names = [a["name"] for a in f["attacks"]]
    bad += [f"unknown attack {n}" for n in names if n not in ATTACKS]
    need = set(REQUIRED_ATTACKS.get(f["type"], set()))
    if f["type"] == "rate_change_between_periods" and sub["scope"] == "city":
        need.add("fixed_panel")
    bad += [f"missing attack {n}" for n in sorted(need - set(names))]
    for a in f["attacks"]:
        if a["holds"] not in (True, False, None):
            bad.append(f"attack {a['name']}: holds must be true, false or null")
    text = f["claim"]["text_pt"]
    if FORBIDDEN.search(text):
        bad.append(f"forbidden wording: {FORBIDDEN.search(text).group(0)}")
    if STATUS_WORD.search(text) and f["type"] != "status_disagrees_with_latest_sample":
        bad.append("the status words are used outside a sentence about the agency's status")
    if sub["scope"] == "point" and not (sub["listed"] == "main" and sub["location_class"] == "praia"):
        if not any(q in text for q in QUALIFYING):
            bad.append("a point that is not a plain bathing point needs its qualifying sentence")
        # the agency's own location text may mention the beach; the sentence around it must not,
        # unless the point is filed under a lagoon and that name is where it is
        if (not named_by_its_lagoon(sub["location_class"], sub["beach"])
                and sub["beach"] and sub["beach"] in text.replace(sub["location"] or "", "")):
            bad.append("a point that is not a plain bathing point must not be named by its beach")
    if f["id"] != finding_id(f["type"], sub, f["claim"]["template"], f["claim"]["params"], f["data_through"]):
        bad.append("id does not match the content")
    return bad


# ---------------------------------------------------------------- generators

def _sign(bp_value: int | None) -> int:
    return 0 if not bp_value else (1 if bp_value > 0 else -1)


def rate_change_city(report: dict, ctx: dict) -> list[dict]:
    pn = report["panel"]
    if len(pn["periods"]) != 2 or not pn["periods"][0]["fixed"]["n"] or not pn["periods"][1]["fixed"]["n"]:
        return []
    A, B = pn["periods"]
    d = pn["diff"]["fixed"]
    claim_dir = pn["direction"]
    params = {"panel_points": pn["points"], "period_a": A["label"], "a": A["fixed"], "period_b": B["label"],
              "b": B["fixed"], "limit": c.LIMIT_SAMPLE, "direction": claim_dir}
    text = (f"No painel fixo de {pn['points']} pontos amostrados em todos os anos do registro, a parcela de coletas acima "
            f"de {c.LIMIT_SAMPLE} E. coli/100 mL foi de {rate_pt(A['fixed'])} em {A['label']} e de {rate_pt(B['fixed'])} "
            f"em {B['label']}.")
    if claim_dir == "flat":
        text += " A diferença não se distingue de zero quando se reamostram os dias de coleta."
    dge = pn["diff"]["fixed_ge800"]
    dall = pn["diff"]["all"]
    split = pn["era_split"]
    attacks = [
        attack("ge_800_rule", "Does the claim survive reading the limit as 800 or more?",
               {"a": A["fixed_ge800"], "b": B["fixed_ge800"], "diff_bp": dge["diff_bp"], "lo_bp": dge["lo_bp"],
                "hi_bp": dge["hi_bp"]}, audit.direction(dge) == claim_dir),
        attack("era_split", "Is the same picture present inside each laboratory era, first half against second half?",
               split, audit.era_split_holds(split, claim_dir),
               "the two periods lie in different laboratory eras"),
        attack("fixed_panel", "Does the picture change when every point is counted instead of the fixed panel?",
               {"all_a": A["all"], "all_b": B["all"], "points_a": A["points_all"], "points_b": B["points_all"],
                "diff_bp": dall["diff_bp"], "lo_bp": dall["lo_bp"], "hi_bp": dall["hi_bp"]},
               audit.direction(dall) == claim_dir),
        attack("day_clustered_interval", "Interval for the difference, resampling sampling days",
               {"diff_bp": d["diff_bp"], "lo_bp": d["lo_bp"], "hi_bp": d["hi_bp"], "days_a": d["days_a"],
                "days_b": d["days_b"]}, audit.direction(d) == claim_dir),
    ]
    ev = [{"name": "a", "what": "samples above 800 on the fixed panel in period A", **A["fixed"],
           "rows": f"panel points, day={A['years'][0]}-01-01..{A['years'][1]}-12-31"},
          {"name": "b", "what": "samples above 800 on the fixed panel in period B", **B["fixed"],
           "rows": f"panel points, day={B['years'][0]}-01-01..{B['years'][1]}-12-31"}]
    return [make("rate_change_between_periods", city_subject(), "rate_change_between_periods.city.v1", params, text, ev,
                 attacks, tier="T0", requires_human=False, ctx=ctx)]


def rate_change_points(report: dict, samples: list[c.Sample], points: dict[str, c.Point], ctx: dict, rng, B: int) -> list[dict]:
    out = []
    pn = report["panel"]
    if len(pn["periods"]) != 2:
        return out
    PA, PB = pn["periods"]
    panel_diff = pn["diff"]["fixed"]["diff_bp"] or 0
    rows_by = m.by_point(samples)
    for pc in report["point_changes"]:
        p = points.get(pc["point"])
        if not (pc["screen"] and pc["panel"]) or p is None or p.listed not in ("main", "complementar"):
            continue
        claim_dir = pc["direction"]
        params = {"period_a": PA["label"], "a": pc["a"], "period_b": PB["label"], "b": pc["b"],
                  "limit": c.LIMIT_SAMPLE, "direction": claim_dir}
        text = (f"{where_pt(p)}, a parcela de coletas acima de {c.LIMIT_SAMPLE} E. coli/100 mL foi de {rate_pt(pc['a'])} "
                f"em {PA['label']} e de {rate_pt(pc['b'])} em {PB['label']}.")
        dge = st.bp(st.frac(pc["b_ge800"]) - st.frac(pc["a_ge800"]))
        split = audit.era_split(rows_by[p.id], rng, B)
        attacks = [
            attack("ge_800_rule", "Does the claim survive reading the limit as 800 or more?",
                   {"a": pc["a_ge800"], "b": pc["b_ge800"], "diff_bp": dge},
                   bool(_sign(dge) == _sign(pc["diff_bp"]) and abs(dge) * 2 >= abs(pc["diff_bp"]))),
            attack("era_split", "Is the change present inside one laboratory era, first half against second half?",
                   split, audit.era_split_holds(split, claim_dir),
                   "the two periods lie in different laboratory eras"),
            attack("day_clustered_interval", "Interval for the difference, resampling sampling days",
                   {"diff_bp": pc["diff_bp"], "lo_bp": pc["lo_bp"], "hi_bp": pc["hi_bp"]}, claim_dir != "flat"),
            attack("alt_baseline", "Did the fixed panel as a whole move the same way over the same periods?",
                   {"panel_a": PA["fixed"], "panel_b": PB["fixed"], "panel_diff_bp": panel_diff,
                    "point_minus_panel_bp": pc["diff_bp"] - panel_diff},
                   bool(abs(pc["diff_bp"] - panel_diff) > st.bp(audit.SCREEN_DIFF))),
        ]
        ev = [{"name": "a", "what": "samples above 800 in period A", **pc["a"],
               "rows": f"point={p.id} day={PA['years'][0]}-01-01..{PA['years'][1]}-12-31"},
              {"name": "b", "what": "samples above 800 in period B", **pc["b"],
               "rows": f"point={p.id} day={PB['years'][0]}-01-01..{PB['years'][1]}-12-31"}]
        out.append(make("rate_change_between_periods", point_subject(p), "rate_change_between_periods.point.v1", params,
                        text, ev, attacks, tier="T0", requires_human=claim_dir == "up", ctx=ctx))
    return out


def _days_between(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _active(latest: c.Sample, ctx: dict) -> bool:
    return _days_between(latest.day, ctx["data_through"]) <= ACTIVE_DAYS


def status_disagrees(samples: list[c.Sample], points: dict[str, c.Point], ctx: dict) -> list[dict]:
    out = []
    for pid, v in sorted(m.by_point(samples).items()):
        p = points.get(pid)
        cur = v[-1]
        if p is None or p.listed not in ("main", "complementar") or cur.status not in ("propria", "impropria"):
            continue
        if not _active(cur, ctx):
            continue
        unfit, above = cur.status == "impropria", bool(cur.gt800)
        if unfit != above:
            last5 = v[-5:]
            over5 = st.rate(sum(1 for s in last5 if s.gt800), len(last5))
            case = "unfit_sample_within_limit" if unfit else "fit_sample_above_limit"
            params = {"case": case, "status": cur.status, "day": cur.day, "raw": cur.raw, "value": cur.value,
                      "limit": c.LIMIT_SAMPLE, "last5": over5}
            head = (f"{where_pt(p)}, a condição oficial em vigor é {STATUS_PT[cur.status]}; a coleta mais recente, de "
                    f"{day_pt(cur.day)}, mediu {count_pt(cur)} E. coli/100 mL, ")
            if unfit:
                text = (head + f"dentro do limite de {c.LIMIT_SAMPLE} por amostra. A condição oficial resume as cinco "
                        f"últimas coletas, das quais {over5['k']} passaram de {c.LIMIT_SAMPLE}.")
            else:
                text = (head + f"acima do limite de {c.LIMIT_SAMPLE} por amostra. Pela regra das cinco coletas, uma única "
                        f"amostra acima de {c.LIMIT_SAMPLE} e até {n_pt(c.LIMIT_LATEST)} não muda a condição oficial.")
            holds = (not cur.ge800) if unfit else True
            attacks = [attack("ge_800_rule", "Does the disagreement survive reading the limit as 800 or more?",
                              {"value": cur.value, "above_800": above, "at_or_above_800": bool(cur.ge800)}, holds)]
            ev = [{"name": "latest", "what": "the latest sample at the point", "value": cur.value, "raw": cur.raw,
                   "day": cur.day, "status": cur.status, "rows": cur.src},
                  {"name": "last5", "what": "samples above 800 among the last five", **over5,
                   "rows": "; ".join(s.src for s in last5)}]
            out.append(make("status_disagrees_with_latest_sample", point_subject(p),
                            "status_disagrees_with_latest_sample." + case + ".v1", params, text, ev, attacks,
                            tier="T0", requires_human=not unfit, ctx=ctx))
    return out


def exceedance_runs(samples: list[c.Sample], points: dict[str, c.Point], ctx: dict) -> list[dict]:
    out = []
    for pid, v in sorted(m.by_point(samples).items()):
        p = points.get(pid)
        if p is None or p.listed not in ("main", "complementar") or len(v) < RUN_LENGTH + MIN_HISTORY_FOR_RUN:
            continue
        run, before = v[-RUN_LENGTH:], v[:-RUN_LENGTH]
        if not _active(run[-1], ctx) or _days_between(run[0].day, run[-1].day) > RUN_SPAN_DAYS:
            continue
        k = sum(1 for s in run if s.gt800)
        long_run = st.rate(sum(1 for s in before if s.gt800), len(before))
        tail = st.binom_tail_ge(k, RUN_LENGTH, st.frac(long_run))
        unusual = tail < 0.05
        if not (k >= RUN_MIN or (unusual and k >= 3)):
            continue
        kge = sum(1 for s in run if s.ge800)
        params = {"run": {"k": k, "n": RUN_LENGTH}, "from": run[0].day, "to": run[-1].day, "limit": c.LIMIT_SAMPLE,
                  "long_run": long_run, "status": v[-1].status}
        text = (f"{where_pt(p)}, {k} das últimas {RUN_LENGTH} coletas passaram de {c.LIMIT_SAMPLE} E. coli/100 mL "
                f"(de {day_pt(run[0].day)} a {day_pt(run[-1].day)}). No histórico anterior do ponto, a parcela foi de "
                f"{rate_pt(long_run)}.")
        attacks = [
            attack("ge_800_rule", "Does the count change when the limit is read as 800 or more?",
                   {"run": {"k": kge, "n": RUN_LENGTH}}, kge == k),
            attack("alt_baseline", "Is the run more than the point's own long-run rate would give by chance?",
                   {"long_run": long_run, "chance_of_k_or_more_bp": st.bp(tail)}, bool(unusual),
                   "binomial tail at the point's long-run rate; samples close in time are not independent"),
        ]
        ev = [{"name": "run", "what": "samples above 800 among the last ten", "k": k, "n": RUN_LENGTH,
               "rows": "; ".join(s.src for s in run)},
              {"name": "long_run", "what": "samples above 800 before those ten", **long_run,
               "rows": f"point={pid} day=..{before[-1].day}"}]
        out.append(make("exceedance_run", point_subject(p), "exceedance_run.v1", params, text, ev, attacks,
                        tier="T0", requires_human=v[-1].status != "impropria", ctx=ctx))
    return out


MIN_HISTORY_FOR_RUN = 30


def lab_method_shifts(report: dict, ctx: dict) -> list[dict]:
    """One finding per dated change in the character of the published values.

    The comparison is twelve months on each side of the date. For a recent date the record does not yet hold
    twelve months after it, and the sentence then says how many days it does hold and between which dates.
    The first real review caught the earlier wording, which said "twelve months" on both sides whatever the
    record covered."""
    out = []
    for sh in report["method_shifts"]:
        b, a = sh["before"], sh["after"]

        def numbers(x):
            return {"samples": x["samples"], "distinct_values": x["distinct_values"],
                    "most_common_value": x["most_common_value"], "at_most_common_value": x["at_most_common_value"],
                    "flagged_below": x["flagged_below"], "highest_value": x["highest_value"],
                    "from": x["span"]["from"], "to": x["span"]["to"], "days": x["span"]["days"],
                    "whole_window": "yes" if x["span"]["complete"] else "no"}

        def side(x):
            return (f"{n_pt(x['distinct_values'])} valores distintos em {n_pt(x['samples'])} coletas, valor mais frequente "
                    f"{n_pt(x['most_common_value'])} ({n_pt(x['at_most_common_value']['k'])} coletas), "
                    f"{n_pt(x['flagged_below']['k'])} coletas com o sinal \"<\", maior valor {n_pt(x['highest_value'])}")

        def window_pt(x, which):
            sp = x["span"]
            if sp["complete"]:
                return f"Nos doze meses {which}"
            return (f"Nos {n_pt(sp['days'])} dias {which} que o registro cobre, de {day_pt(sp['from'])} a {day_pt(sp['to'])} "
                    "(menos de doze meses)")

        def window_en(x, which):
            sp = x["span"]
            if sp["complete"]:
                return f"the twelve months {which}"
            return f"the {sp['days']} days {which} that the record holds (less than twelve months)"

        params = {"shift": sh["name"], "date": sh["date"], "before": numbers(b), "after": numbers(a)}
        text = (f"Em {month_pt(sh['date'])} os valores publicados mudam de caráter. {window_pt(b, 'anteriores')}: {side(b)}. "
                f"{window_pt(a, 'seguintes')}: {side(a)}. É o padrão de uma troca de método ou de registro do laboratório, "
                "não uma medida da água. A data foi inferida a partir dos valores e ainda não foi confirmada pelo IMA-SC.")
        ev = [{"name": "before", "what": f"distinct count values in {window_en(b, 'before')}", "k": b["distinct_values"],
               "n": b["samples"], "rows": f"day={b['span']['from']}..{b['span']['to']}"},
              {"name": "after", "what": f"distinct count values in {window_en(a, 'after')}", "k": a["distinct_values"],
               "n": a["samples"], "rows": f"day={a['span']['from']}..{a['span']['to']}"}]
        out.append(make("lab_method_shift", city_subject(), "lab_method_shift.v2", params, text, ev, [],
                        tier="T0", requires_human=False, ctx=ctx))
    return out


def source_revisions(report: dict, ctx: dict) -> list[dict]:
    rv = report["source_revision"]
    if not rv.get("compared") or not (rv["changed"] or rv["removed"] or rv["added_in_past"]):
        return []
    params = {"previous_through": rv["previous_through"], "current_through": rv["current_through"],
              "previous_rows": rv["previous_rows"], "changed": rv["changed"], "removed": rv["removed"],
              "added_in_past": rv["added_in_past"]}
    text = (f"Entre a cópia com dados até {day_pt(rv['previous_through'])} e a cópia com dados até "
            f"{day_pt(rv['current_through'])}, a fonte alterou {n_pt(rv['changed'])} das {n_pt(rv['previous_rows'])} linhas "
            f"já publicadas, removeu {n_pt(rv['removed'])} e acrescentou {n_pt(rv['added_in_past'])} com data anterior.")
    ev = [{"name": "changed", "what": "rows whose count or status changed", "k": rv["changed"], "n": rv["previous_rows"],
           "rows": "; ".join(f"{e['point']} {e['day']}" for e in rv["examples"]) or "none"}]
    return [make("source_revision", city_subject(), "source_revision.v1", params, text, ev, [], tier="T0",
                 requires_human=False, ctx=ctx)]


def _pred(block: dict, pid: str) -> dict | None:
    return next((r for r in block.get("predictors", []) if r["id"] == pid), None)


RULE_PT = {"official_status": "a condição oficial", "previous_sample": "a coleta anterior",
           "rate_updated": "a taxa do ponto mantida atualizada", "rate_ewma": "a taxa do ponto com memória curta"}


def forecast_scored(dev: dict, sealed: dict, ctx: dict, *, include_backtest: bool = False) -> list[dict]:
    """A sealed set that has been scored. The backtest is not one: it is written only when asked for.

    The contract defines this type as sealed forecasts scored against outcomes.
    The development years were seen while the model was designed, so a sentence
    about them stays in the scoreboard and is not handed to the reviewer.
    """
    out = []
    if include_backtest and dev.get("available"):
        model, off = _pred(dev, "logit_advance_updated"), _pred(dev, "official_status")
        strongest = dev.get("strongest_baseline")
        base = _pred(dev, strongest) if strongest else None
        if model and off and base:
            years = f"{dev['test_years'][0]}–{dev['test_years'][1]}"
            params = {"sealed": "no", "test_years": years, "alerts": model["alerts"], "model": model["recall"],
                      "official_status": off["recall"], "strongest_rule": strongest, "strongest": base["recall"],
                      "limit": c.LIMIT_SAMPLE}
            text = (f"Em dados de desenvolvimento ({years}, previsões não lacradas), com o mesmo número de alertas da "
                    f"condição oficial ({n_pt(model['alerts'])}), o modelo acertou {rate_pt(model['recall'])} das coletas "
                    f"acima de {c.LIMIT_SAMPLE} E. coli/100 mL. A condição oficial acertou {rate_pt(off['recall'])}")
            if strongest != "official_status":
                text += f" e a regra simples mais forte, {RULE_PT[strongest]}, {rate_pt(base['recall'])}"
            text += "."
            margin = (model.get("vs") or {}).get("strongest_baseline")
            res = {"strongest_rule": strongest}
            if margin:
                res.update({k: margin[k] for k in ("diff_bp", "lo_bp", "hi_bp")})
            attacks = [attack("alt_baseline", "Does the model beat the strongest simple rule by more than chance, "
                                              "resampling whole weeks?", res,
                              None if not margin or margin["lo_bp"] is None else bool(margin["lo_bp"] > 0),
                              "development data: these years were seen while the model was designed")]
            ev = [{"name": "model", "what": "exceedances caught by the model at the official alert count",
                   **model["recall"], "rows": f"test years {years}"},
                  {"name": "official_status", "what": "exceedances caught by the official status", **off["recall"],
                   "rows": f"test years {years}"}]
            out.append(make("forecast_scored", city_subject(), "forecast_scored.backtest.v1", params, text, ev, attacks,
                            tier="T3", requires_human=False, ctx=ctx))
    blk = (sealed or {}).get("all") or {}
    if blk.get("scored") and blk.get("exceedances", {}).get("k") and blk.get("official_alerts", {}).get("k"):
        model, off = _pred(blk, "model"), _pred(blk, "official_status")
        strongest = blk.get("strongest_baseline") or "official_status"
        base = _pred(blk, strongest)
        params = {"sealed": "yes", "from": blk["first_target"], "to": blk["last_target"], "scored": blk["scored"],
                  "alerts": model["alerts"], "model": model["recall"], "official_status": off["recall"],
                  "strongest_rule": strongest, "strongest": base["recall"], "limit": c.LIMIT_SAMPLE,
                  "counts_toward_gate": "yes" if sealed["gate"]["counts"] else "no"}
        text = (f"Entre {day_pt(blk['first_target'])} e {day_pt(blk['last_target'])}, {n_pt(blk['scored'])} previsões "
                f"lacradas foram abertas depois do resultado oficial. Com o mesmo número de alertas da condição oficial "
                f"({n_pt(model['alerts'])}), o modelo acertou {rate_pt(model['recall'])} das coletas acima de "
                f"{c.LIMIT_SAMPLE} E. coli/100 mL. A condição oficial acertou {rate_pt(off['recall'])}")
        if strongest != "official_status":
            text += f" e a regra simples mais forte, {RULE_PT[strongest]}, {rate_pt(base['recall'])}"
        text += "."
        if not sealed["gate"]["counts"]:
            text += " Estas previsões ainda não contam para o critério de aprovação do experimento."
        margin = blk.get("margin_over_strongest_baseline")
        usable = bool(margin) and margin["lo_bp"] is not None
        res = {"strongest_rule": strongest}
        if usable:
            res.update({k: margin[k] for k in ("diff_bp", "lo_bp", "hi_bp")})
        attacks = [attack("alt_baseline", "Does the model beat the strongest simple rule by more than chance, "
                                          "resampling whole weeks?", res,
                          None if not usable else bool(margin["lo_bp"] > 0),
                          None if usable else "too few scored weeks or exceedances for an interval")]
        ev = [{"name": "model", "what": "exceedances caught by the sealed forecasts at the official alert count",
               **model["recall"], "rows": f"sealed forecasts, target={blk['first_target']}..{blk['last_target']}"},
              {"name": "official_status", "what": "exceedances caught by the official status", **off["recall"],
               "rows": f"sealed forecasts, target={blk['first_target']}..{blk['last_target']}"}]
        out.append(make("forecast_scored", city_subject(), "forecast_scored.sealed.v1", params, text, ev, attacks,
                        tier="T3", requires_human=False, ctx=ctx))
    return out


def generate(samples: list[c.Sample], points: list[c.Point], report: dict, dev: dict, sealed: dict, *,
             synthetic: bool, generated_at: str, rng, B: int, include_backtest: bool = False) -> list[dict]:
    """Every finding the data supports today, in a fixed order."""
    ctx = {"generated_at": generated_at[:10], "data_through": report["data_through"], "synthetic": synthetic}
    by_id = {p.id: p for p in points}
    out = []
    out += rate_change_city(report, ctx)
    out += rate_change_points(report, samples, by_id, ctx, rng, B)
    out += lab_method_shifts(report, ctx)
    out += source_revisions(report, ctx)
    out += forecast_scored(dev, sealed, ctx, include_backtest=include_backtest)
    out += status_disagrees(samples, by_id, ctx)
    out += exceedance_runs(samples, by_id, ctx)
    for f in out:
        problems = validate(f)
        if problems:
            raise ValueError(f"finding {f['id']} ({f['type']}) breaks the contract: {problems}")
    ids = [f["id"] for f in out]
    if len(ids) != len(set(ids)):
        raise ValueError("two findings share an id")
    return out


def data_day(samples: list[c.Sample]) -> str:
    return max(s.day for s in samples) if samples else date.today().isoformat()
