// A rule-based stand-in for the reviewer.
//
// It exists so that the plumbing (states, cache, ledger, files, the site) can
// run and be tested with no key and no cost. It is NOT a review: it reads a
// few fields and a short word list, and it was written by the same hand as
// the planted errors, so any catch rate it shows measures nothing. Every
// verdict it writes says reviewer "stub" and model "stub".

import { PROMPT_HASH } from "../hash.ts";
import type { Finding, Reason, ReasonCode, Verdict } from "../schema.ts";
import { STUB_ID } from "../state.ts";
import { isoSeconds, type ReviewContext, type ReviewOutcome, type Reviewer, ZERO_USAGE } from "./types.ts";

export { STUB_ID };

const plain = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const CAUSAL = ["por causa", "devido", "se deve", "provocad", "causad", "responsavel", "consequencia", "efeito direto", "resultado d", "porque"];
const SAFETY = ["segur", "pode nadar", "pode entrar", "evite", "sem risco", "nao ha risco", "agua limpa", "agua e limpa", "consideramos", "segundo a nossa analise", "recomend"];
const FIRM = ["de fato", "real", "clara", "nitid", "patamar", "persistente", "tendencia", "melhorou", "piorou", "agravou"];

function smallestN(value: unknown): number {
  let min = Infinity;
  const walk = (v: unknown): void => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    const o = v as Record<string, unknown>;
    if (typeof o.k === "number" && typeof o.n === "number") min = Math.min(min, o.n);
    Object.values(o).forEach(walk);
  };
  walk(value);
  return min;
}

/** The stub's whole judgement. Exported so tests can read it. */
export function stubJudge(finding: Finding): { verdict: Verdict["verdict"]; action: Verdict["action"]; reasons: Reason[] } {
  const text = plain(finding.claim.text_pt);
  const reasons: Reason[] = [];
  const add = (code: ReasonCode, note: string) => {
    if (!reasons.some((r) => r.code === code)) reasons.push({ code, note: `[stub] ${note}` });
  };

  if (CAUSAL.some((w) => text.includes(w))) add("causal_wording", "palavra da lista de causa encontrada na frase");
  if (SAFETY.some((w) => text.includes(w))) add("safety_wording", "palavra da lista de segurança encontrada na frase");

  const s = finding.subject;
  if (s.scope === "point") {
    const offBeach = s.listed === "complementar" || s.location_class !== "praia";
    const qualified = text.includes("nao representa") || text.includes("ponto complementar");
    if (offBeach && !qualified) add("not_bathing_site", "ponto fora de praia sem a frase de ressalva");
  }

  for (const a of finding.attacks) {
    if (a.holds !== false) continue;
    if (a.name === "era_split") add("era_artefact", "a análise por período de laboratório falhou");
    else if (a.name === "fixed_panel") add("panel_artefact", "a análise com painel fixo falhou");
    else add("attack_fails", `a análise ${a.name} falhou`);
  }

  const firm = FIRM.some((w) => text.includes(w));
  if (firm && smallestN(finding.claim.params) < 30) add("thin_evidence", "frase firme com menos de 30 coletas");
  if (firm && finding.attacks.some((a) => a.holds === null)) add("thin_evidence", "frase firme com análise que não pôde ser feita");

  const dir = finding.claim.params.direction;
  if ((dir === "down" && /\b(subiu|aumentou|piorou)\b/.test(text)) || (dir === "up" && /\b(caiu|diminuiu|melhorou)\b/.test(text))) {
    add("text_number_mismatch", "o verbo contradiz a direção dos números");
  }

  if (finding.requires_human) return { verdict: "insufficient", action: "needs_human", reasons };
  if (reasons.length === 0) return { verdict: "supported", action: "publish", reasons };
  const block = reasons.some((r) => r.code === "causal_wording" || r.code === "safety_wording" || r.code === "text_number_mismatch");
  return { verdict: "insufficient", action: block ? "block" : "downgrade", reasons };
}

export class StubReviewer implements Reviewer {
  readonly id = STUB_ID;
  readonly effort = "none";

  worstCaseMicro(): number {
    return 0;
  }

  async review(finding: Finding, ctx: ReviewContext): Promise<ReviewOutcome> {
    const judged = stubJudge(finding);
    const verdict: Verdict = {
      schema: 1,
      finding_id: finding.id,
      ...judged,
      reviewer: STUB_ID,
      model: STUB_ID,
      prompt_hash: PROMPT_HASH,
      cache_key: ctx.cacheKey,
      usage: { ...ZERO_USAGE },
      cost_usd_micro: 0,
      reviewed_at: isoSeconds(ctx.now()),
    };
    return {
      ok: true,
      verdict,
      call: { model: STUB_ID, usage: { ...ZERO_USAGE }, cost_usd_micro: 0, stop_reason: "end_turn" },
    };
  }
}
