import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/Frame.tsx";
import { clear, k, points, pointsShort, type Predictor, type Report, type Scoreboard, STRATUM_PT } from "@/lib/audit.ts";
import { dateShort, int, LIMIT } from "@/lib/format.ts";
import { optional } from "@/lib/server-data.ts";

export const metadata: Metadata = { title: "Experimento" };

const REPO_FILE = "https://github.com/marceloceccon/aguas-puras/blob/main/pipeline/experiment/PREREGISTRATION.md";
const KIND_PT: Record<string, string> = { rule: "regra", rate: "taxa do ponto", model: "modelo" };

function recallOf(list: Predictor[], id: string): string {
  const p = list.find((x) => x.id === id);
  return p ? k(p.recall) : "—";
}

export default function ExperimentPage() {
  const report = optional<Report>("audit/report.json");
  const board = optional<Scoreboard>("audit/scoreboard.json");
  const dev = board?.development.available ? board.development : null;
  const sealed = board?.sealed ?? null;
  const mainModel = dev?.predictors.find((p) => p.id === "logit_advance_updated") ?? dev?.predictors.find((p) => p.kind === "model" && p.available_in_advance);
  const margin = mainModel?.vs?.strongest_baseline;

  return (
    <Page current="/experimento/">
      <p className="eyebrow">Experimento</p>
      <h1>Um modelo consegue avisar antes?</h1>
      <p className="lead">
        A pergunta: usando só o que se sabe antes de o dia começar, um modelo estatístico identifica as coletas acima de {int(LIMIT)} melhor do que as regras simples que qualquer pessoa já tem? A resposta esperada, escrita antes de medir, é <strong>não, não por margem suficiente</strong>. O resultado é publicado de qualquer jeito.
      </p>
      <p className="notice">
        Tudo nesta página é saída de modelo (nível T3). Não é medição, não é a condição oficial e não aparece no mapa. Uma previsão aqui diz respeito ao resultado da coleta oficial de uma manhã de dia útil; não diz nada sobre fins de semana, sobre outras horas nem sobre a causa.
      </p>

      <h2>O que foi fixado antes</h2>
      <ul className="prose">
        <li><strong>O alvo.</strong> A coleta oficial do ponto, naquele dia, passar de {int(LIMIT)} E. coli por 100 mL.</li>
        <li><strong>As regras a bater</strong>, nomeadas de antemão: a condição oficial em vigor, o resultado da coleta anterior, a taxa histórica do ponto e a mesma taxa com memória curta. A orientação sobre chuva é medida à parte, porque depende de uma anotação feita no próprio dia.</li>
        <li><strong>A comparação.</strong> Com o mesmo número de alertas que a condição oficial dá, quantas das coletas acima do limite cada um avisa.</li>
        <li><strong>O conjunto principal.</strong> Os meses de coleta semanal (novembro a março), sem os pontos crônicos: neles a condição oficial já avisa quase tudo, e um modelo que gasta seus alertas ali parece melhor do que é.</li>
        <li>
          <strong>O critério de sucesso</strong>, sobre pelo menos uma temporada de banho inteira de previsões lacradas, com as três condições ao mesmo tempo: cinco pontos percentuais ou mais acima da regra simples mais forte, com o limite inferior do intervalo de 95% acima de zero; ganho de 0,05 ou mais no escore de Brier sobre a taxa do ponto; e menos de 5% de coletas acima do limite entre as previsões da faixa mais baixa, com ao menos 200 previsões nela.
        </li>
      </ul>
      <p className="prose quote">
        A frase para o caso de falha, escrita antes: “Testamos se um modelo supera uma regra simples. As previsões foram lacradas antes de cada dia e abertas depois do resultado oficial. O modelo não superou a regra simples por margem suficiente.”
      </p>
      {report?.preregistration && (
        <p className="muted prose">
          O <a href={REPO_FILE}>pré-registro</a> está no repositório. SHA-256 do arquivo usado nesta rodada: <span className="mono">{report.preregistration.sha256}</span>.
          {report.experiment_frozen ? <> Valores congelados em {dateShort(report.experiment_frozen.frozen_at.slice(0, 10))}: <span className="mono">{report.experiment_frozen.sha256.replace("sha256:", "").slice(0, 16)}…</span>, com {Object.entries(report.experiment_frozen.strata).map(([s, n]) => `${int(n)} ${(STRATUM_PT[s] ?? s).toLowerCase()}`).join(", ")}.</> : null}
        </p>
      )}

      <h2>O placar que conta</h2>
      {!sealed ? (
        <p className="notice info">O placar ainda não foi gerado para este conjunto de dados.</p>
      ) : (
        <>
          <div className="grid2">
            <div className="card">
              <p className="eyebrow">Previsões lacradas</p>
              <p className="stat">{int(sealed.forecasts)}</p>
              <p className="muted" style={{ margin: 0 }}>em {int(sealed.batches)} {sealed.batches === 1 ? "rodada" : "rodadas"}, para {int(sealed.point_days)} pares de ponto e dia</p>
            </div>
            <div className="card">
              <p className="eyebrow">Já conferidas com o resultado oficial</p>
              <p className="stat">{int(sealed.scored)}</p>
              <p className="muted" style={{ margin: 0 }}>o resultado oficial sai dias depois da coleta</p>
            </div>
            <div className="card">
              <p className="eyebrow">Critério de sucesso</p>
              <p className="stat" style={{ fontSize: "1.2rem" }}>{sealed.pass_rule.passed === null ? "ainda não decidido" : sealed.pass_rule.passed ? "atingido" : "não atingido"}</p>
              <p className="muted" style={{ margin: 0 }}>
                {sealed.pass_rule.whole_season ? "Uma temporada inteira foi conferida." : "Falta uma temporada de banho inteira de previsões conferidas."}
              </p>
            </div>
          </div>
          {!sealed.gate.counts && (
            <p className="notice info">
              <strong>Nenhuma previsão conta ainda.</strong> Um carimbo do tempo mostra que uma previsão não foi escrita depois do resultado, mas não mostra que só um conjunto de previsões foi escrito. Enquanto a cabeça do registro de prova não for publicada todos os dias em um lugar que qualquer pessoa possa listar, as previsões são guardadas e conferidas, e ficam fora do critério de sucesso. Ver a <Link href="/prova/">prova</Link>.
            </p>
          )}
          {report?.forecasts && (
            <p className="muted prose">
              Esta rodada escreveu {int(report.forecasts.records)} previsões para {int(report.forecasts.points)} pontos, para os dias de {dateShort(report.forecasts.targets[0])} a {dateShort(report.forecasts.targets[1])}.
            </p>
          )}
        </>
      )}

      <h2>Ensaio com dados já vistos</h2>
      {!dev ? (
        <p className="notice info">O ensaio ainda não foi executado para este conjunto de dados.</p>
      ) : (
        <>
          <p className="notice">
            {dev.label_pt} Serve para escolher o que testar. Não serve como resultado.
          </p>
          <p className="prose">
            Treino de {dev.train_years[0]} a {dev.train_years[1]} ({int(dev.n_train)} coletas), teste de {dev.test_years[0]} a {dev.test_years[1]} ({int(dev.n_test)} coletas, {k(dev.exceedances)} acima de {int(LIMIT)}). Todos são comparados com o mesmo número de alertas da condição oficial: {int(dev.official_alerts.k)}.
          </p>
          <div className="scroll-x">
            <table className="data">
              <thead>
                <tr>
                  <th style={{ minWidth: "17rem" }}>Quem avisa</th>
                  <th>De véspera</th>
                  <th className="num">Avisadas</th>
                  <th className="num">Avisos confirmados</th>
                  <th className="num">Margem, em pontos</th>
                </tr>
              </thead>
              <tbody>
                {dev.predictors.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.name_pt} <span className="dim">· {KIND_PT[p.kind] ?? p.kind}{p.id === dev.strongest_baseline ? ", a regra simples mais forte" : ""}</span>
                    </td>
                    <td>{p.available_in_advance ? "sim" : <span className="tag warn">não</span>}</td>
                    <td className="num">{k(p.recall)}</td>
                    <td className="num">{k(p.precision)}</td>
                    <td className="num">{pointsShort(p.vs?.strongest_baseline)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted prose" style={{ marginTop: "0.6rem" }}>
            “Avisadas”: coletas acima do limite que receberam alerta. “Margem”: diferença para a regra simples mais forte, com o intervalo de 95% entre parênteses.
          </p>
          {mainModel && margin && (
            <p className="prose" style={{ marginTop: "0.8rem" }}>
              <strong>Leitura.</strong> O modelo que só usa o que se sabe de véspera ({mainModel.name_pt.toLowerCase()}) ficou a {points(margin)} da regra simples mais forte. {clear(margin) && margin.diff_bp >= 500 ? "A margem passa de cinco pontos neste ensaio, o que ainda precisa se repetir com previsões lacradas." : clear(margin) ? "A diferença existe, mas não chega aos cinco pontos exigidos." : "O intervalo inclui zero: neste ensaio o modelo não se distingue de uma conta que cabe em uma linha."}
            </p>
          )}

          <h3>Por grupo de pontos</h3>
          <div className="scroll-x">
            <table className="data">
              <thead>
                <tr>
                  <th>Grupo</th>
                  <th className="num">Acima do limite</th>
                  <th className="num">Condição oficial</th>
                  <th className="num">Taxa do ponto</th>
                  <th className="num">Modelo de véspera</th>
                  <th className="num">Anotações do dia (teto)</th>
                </tr>
              </thead>
              <tbody>
                {(["clean", "intermittent", "chronic"] as const).filter((s) => dev.strata[s]).map((s) => {
                  const st = dev.strata[s]!;
                  return (
                    <tr key={s}>
                      <td>{STRATUM_PT[s]}</td>
                      <td className="num">{k(st.exceedances)}</td>
                      <td className="num">{recallOf(st.predictors, "official_status")}</td>
                      <td className="num">{recallOf(st.predictors, "rate_updated")}</td>
                      <td className="num">{recallOf(st.predictors, mainModel?.id ?? "logit_advance_updated")}</td>
                      <td className="num">{recallOf(st.predictors, "logit_notes")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted prose" style={{ marginTop: "0.6rem" }}>
            A primeira coluna conta as coletas acima do limite no grupo. As outras mostram quantas delas cada regra avisou, com o mesmo número de alertas que a condição oficial deu naquele grupo; a taxa do ponto é a mantida atualizada. O modelo “com anotações do dia” usa a chuva, a maré e o vento anotados na hora da coleta: é um teto, não uma previsão, porque essa informação não existe de véspera.
          </p>

          {dev.rain_experiment && (
            <>
              <h3>A chuva de reanálise substitui a anotação do coletor?</h3>
              <p className="prose">{dev.rain_experiment.text_pt}</p>
            </>
          )}

          {dev.rain_advice && (
            <>
              <h3>A orientação de evitar o banho depois da chuva</h3>
              <p className="prose">
                Regra testada: “{dev.rain_advice.rule_pt}”. Ela alerta em {k(dev.rain_advice.alerts)} das coletas, avisa {k(dev.rain_advice.recall)} das que passaram do limite, e {k(dev.rain_advice.precision)} dos seus alertas se confirmam. A regra usa a anotação do próprio dia, que não é conhecida de véspera.
              </p>
            </>
          )}

          {dev.eight_week_windows?.pairs["rate_updated - official_status"] && (
            <>
              <h3>Por que uma temporada inteira</h3>
              <p className="prose">
                Em {int(dev.eight_week_windows.windows)} janelas de oito semanas com pelo menos {int(dev.eight_week_windows.min_samples)} coletas, a taxa do ponto ficou cinco pontos ou mais à frente da condição oficial em {k(dev.eight_week_windows.pairs["rate_updated - official_status"]!.ge_500bp)} das janelas, e empatada ou atrás em {k(dev.eight_week_windows.pairs["rate_updated - official_status"]!.le_0)}. O resultado de oito semanas depende de quais semanas são. Por isso o critério exige a temporada inteira.
              </p>
            </>
          )}
        </>
      )}

      <p className="dim" style={{ marginTop: "2rem" }}>
        Ver também a <Link href="/auditoria/">auditoria</Link> e o <Link href="/metodo/">método</Link>.
      </p>
    </Page>
  );
}
