import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/Frame.tsx";
import { bpText, type CalibrationFile, clear, FINDING_TYPE_PT, k, PLANTED_PT, points, type PublishedFile, type Report, STATE_PT, STRATUM_PT, usd } from "@/lib/audit.ts";
import { dateShort, int, LIMIT, LIMIT_LATEST } from "@/lib/format.ts";
import { getMeta, optional } from "@/lib/server-data.ts";

export const metadata: Metadata = { title: "Auditoria" };

const STRATA = ["clean", "intermittent", "chronic", "all"] as const;
const DIRECTION_PT: Record<string, string> = { flat: "não se distingue de zero", up: "subiu", down: "caiu" };

export default function AuditPage() {
  const meta = getMeta();
  const report = optional<Report>("audit/report.json");
  const published = optional<PublishedFile>("oversight/published.json");
  const calibration = optional<CalibrationFile>("oversight/calibration.json");
  const reviewerRan = published !== null && published.reviewer !== "stub";

  return (
    <Page current="/auditoria/">
      <p className="eyebrow">Auditoria</p>
      <h1>O que o registro sustenta, e o que não sustenta</h1>
      <p className="lead">
        Contas feitas por código sobre todas as coletas publicadas. Cada parcela vem com a contagem de onde saiu, e cada afirmação passa por análises que tentam derrubá-la antes de aparecer aqui.
      </p>
      <p className="notice">
        <strong>São pistas, não conclusões.</strong> As datas das trocas de método de laboratório foram inferidas dos valores e não confirmadas pelo IMA-SC, e nenhum cientista independente leu estas análises. Nada nesta página diz por que uma contagem subiu, nem se a água é segura.
      </p>

      {!report ? (
        <p className="notice info">A auditoria ainda não foi executada para este conjunto de dados.</p>
      ) : (
        <>
          <p className="dim">
            {report.synthetic ? "Dados sintéticos de teste. " : ""}
            {int(report.samples)} coletas em {int(report.points)} pontos e {int(report.sampling_days)} dias de coleta, até {dateShort(report.data_through)}.
          </p>

          {report.rule && (
            <>
              <h2>1. A regra das cinco coletas explica a condição publicada?</h2>
              <div className="grid2">
                <div className="card">
                  <p className="eyebrow">Lendo “acima de {int(LIMIT)}”</p>
                  <p className="stat">{k(report.rule.gt800)}</p>
                  <p className="muted" style={{ margin: 0 }}>das condições publicadas são reproduzidas pela regra da Resolução CONAMA 274/2000 aplicada às cinco coletas mais recentes.</p>
                </div>
                <div className="card">
                  <p className="eyebrow">Lendo “{int(LIMIT)} ou mais”</p>
                  <p className="stat">{k(report.rule.ge800)}</p>
                  <p className="muted" style={{ margin: 0 }}>com a leitura inclusiva do limite. As duas leituras são mantidas lado a lado.</p>
                </div>
                <div className="card">
                  <p className="eyebrow">Imprópria com coleta dentro do limite</p>
                  <p className="stat">{k(report.rule.unfit_with_own_sample_within_limit)}</p>
                  <p className="muted" style={{ margin: 0 }}>das condições IMPRÓPRIAS foram publicadas com uma coleta que, sozinha, estava dentro do limite. É a regra funcionando como escrita: ela resume cinco coletas.</p>
                </div>
              </div>
              <p className="muted prose" style={{ marginTop: "0.8rem" }}>
                Quanto tempo as cinco coletas cobrem: de novembro a março, mediana de {int(report.rule.span_days.season.median)} dias (em 10% dos casos, mais de {int(report.rule.span_days.season.p90)}); de abril a outubro, mediana de {int(report.rule.span_days.off_season.median)} dias (em 10% dos casos, mais de {int(report.rule.span_days.off_season.p90)}).
              </p>
            </>
          )}

          {report.status_catch && (
            <>
              <h2>2. O que a condição oficial já avisa</h2>
              <p className="muted prose">
                Nos anos de teste, quantas das coletas acima de {int(LIMIT)} aconteceram em pontos que já estavam com condição IMPRÓPRIA depois da coleta anterior. Os pontos são separados em três grupos pela parcela histórica acima do limite, fixada antes dos anos de teste.
              </p>
              <div className="scroll-x">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Grupo de pontos</th>
                      <th className="num">Coletas acima de {int(LIMIT)}</th>
                      <th className="num">Já avisadas pela condição</th>
                      <th className="num">Avisos que se confirmaram</th>
                    </tr>
                  </thead>
                  <tbody>
                    {STRATA.filter((s) => report.status_catch![s]).map((s) => {
                      const row = report.status_catch![s]!;
                      return (
                        <tr key={s}>
                          <td>{STRATUM_PT[s]}</td>
                          <td className="num">{k(row.exceedance_rate)}</td>
                          <td className="num">{k(row.caught)}</td>
                          <td className="num">{k(row.precision)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {report.status_catch.clean && report.status_catch.chronic && (
                <p className="muted prose" style={{ marginTop: "0.6rem" }}>
                  Nos pontos cronicamente acima do limite, a condição já avisava {k(report.status_catch.chronic.caught)} das coletas acima de {int(LIMIT)}. Nos pontos geralmente limpos, {k(report.status_catch.clean.caught)}. A condição resume o passado recente de cada ponto; ela não foi desenhada para antecipar a coleta seguinte.
                </p>
              )}
            </>
          )}

          {report.after_fit_status && (
            <>
              <h2>3. Depois de uma condição PRÓPRIA</h2>
              <p className="prose">
                Em todo o registro, {k(report.after_fit_status.whole_record.gt800)} das coletas feitas com o ponto em condição PRÓPRIA passaram de {int(LIMIT)}, e {k(report.after_fit_status.whole_record.gt2000)} passaram de {int(LIMIT_LATEST)}.
              </p>
              <ul className="prose muted">
                {(["clean", "intermittent", "chronic"] as const).filter((s) => (report.after_fit_status!.test_years[s]?.gt800.n ?? 0) > 0).map((s) => (
                  <li key={s}>{STRATUM_PT[s]}, anos de teste: {k(report.after_fit_status!.test_years[s]!.gt800)} acima de {int(LIMIT)}.</li>
                ))}
              </ul>
            </>
          )}

          {report.panel && report.panel.periods.length === 2 && (
            <>
              <h2>4. A cidade ao longo dos anos</h2>
              <p className="muted prose">
                O conjunto de pontos monitorados cresceu, então a parcela de “todos os pontos” não é comparável entre épocas. A comparação honesta usa um painel fixo: os {int(report.panel.points)} pontos coletados em todos os anos do registro.
              </p>
              <div className="scroll-x">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Período</th>
                      <th className="num">Painel fixo, acima de {int(LIMIT)}</th>
                      <th className="num">Painel fixo, {int(LIMIT)} ou mais</th>
                      <th className="num">Todos os pontos</th>
                      <th className="num">Pontos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.panel.periods.map((p) => (
                      <tr key={p.label}>
                        <td className="num">{p.label}</td>
                        <td className="num">{k(p.fixed)}</td>
                        <td className="num">{k(p.fixed_ge800)}</td>
                        <td className="num">{k(p.all)}</td>
                        <td className="num">{int(p.points_all)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="prose" style={{ marginTop: "0.7rem" }}>
                <li>Painel fixo, acima de {int(LIMIT)}: {points(report.panel.diff.fixed)}. A diferença {clear(report.panel.diff.fixed) ? DIRECTION_PT[report.panel.direction] ?? report.panel.direction : "não se distingue de zero"}.</li>
                <li>Painel fixo, {int(LIMIT)} ou mais: {points(report.panel.diff.fixed_ge800)}.</li>
                <li>Todos os pontos: {points(report.panel.diff.all)}.</li>
              </ul>
              <p className="notice info">
                {report.panel.periods[0]!.years[1] <= 2011 && report.panel.periods[1]!.years[0] >= 2013 ? "Os dois períodos ficam em métodos de laboratório diferentes. " : "O método de laboratório mudou ao longo do registro. "}
                Uma diferença entre períodos pode vir do método, e esta página não a apresenta como mudança na água. Quando a leitura “acima de {int(LIMIT)}” e a leitura “{int(LIMIT)} ou mais” discordam, a diferença depende de como o laboratório registrava valores iguais ao limite.
              </p>
            </>
          )}

          {report.rain_notes && (
            <>
              <h2>5. Chuva anotada pelo coletor</h2>
              <div className="scroll-x">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Anotação de chuva</th>
                      <th className="num">Acima de {int(LIMIT)}</th>
                      <th className="num">Acima de {int(LIMIT_LATEST)}</th>
                      <th className="num">Dias de coleta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rain_notes.whole_record.map((r) => (
                      <tr key={r.note}>
                        <td>{r.note || "sem anotação"}</td>
                        <td className="num">{k(r.gt800)}</td>
                        <td className="num">{k(r.gt2000)}</td>
                        <td className="num">{int(r.days)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted prose" style={{ marginTop: "0.6rem" }}>
                A anotação é feita no momento da coleta. Ela descreve o dia; não está disponível de véspera e não prova que a chuva causou a contagem. {report.rain_experiment ? report.rain_experiment.text_pt : ""}
              </p>
            </>
          )}

          {report.method_shifts && report.method_shifts.length > 0 && (
            <>
              <h2>6. Onde os valores mudam de feição</h2>
              <p className="muted prose">Doze meses antes e doze meses depois de cada data, ou o que o registro tiver: quando ele cobre menos de doze meses, a linha diz até onde vai. É o padrão de uma troca de método ou de registro no laboratório, a confirmar com o IMA-SC.</p>
              <div className="scroll-x">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th />
                      <th className="num">Coletas</th>
                      <th className="num">Valores distintos</th>
                      <th className="num">Menor</th>
                      <th className="num">Mais frequente</th>
                      <th className="num">Com sinal “&lt;”</th>
                      <th className="num">Maior</th>
                      <th className="num">Acima de {int(LIMIT)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.method_shifts.flatMap((s) =>
                      (["before", "after"] as const).map((side) => (
                        <tr key={s.name + side}>
                          <td className="num">{side === "before" ? dateShort(s.date) : ""}</td>
                          <td className="muted">
                            {side === "before" ? "antes" : "depois"}
                            {s[side].span && !s[side].span.complete ? ` (${int(s[side].span.days)} dias, ${dateShort(s[side].span.from)} a ${dateShort(s[side].span.to)})` : ""}
                          </td>
                          <td className="num">{int(s[side].samples)}</td>
                          <td className="num">{int(s[side].distinct_values)}</td>
                          <td className="num">{int(s[side].lowest_value)}</td>
                          <td className="num">{int(s[side].most_common_value)} ({int(s[side].at_most_common_value.k)})</td>
                          <td className="num">{int(s[side].flagged_below.k)}</td>
                          <td className="num">{int(s[side].highest_value)}</td>
                          <td className="num">{k(s[side].gt800)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      <h2>Frases revisadas</h2>
      <p className="muted prose">
        Quando o código encontra algo que merece uma frase, a frase é escrita por um modelo fixo de texto, com os números no lugar, e enviada a um revisor: um modelo de linguagem que recebe a frase, os números e as análises que tentaram derrubá-la. O revisor só pode manter, rebaixar ou barrar. Ele não escreve nem melhora frase alguma, e sem revisão nenhuma frase nova aparece.
      </p>
      {!published ? (
        <p className="notice info">Nenhuma frase foi enviada ao revisor para este conjunto de dados.</p>
      ) : !reviewerRan ? (
        <p className="notice info">
          Revisor ainda não executado. {meta.synthetic ? "Nesta cópia de teste, um substituto simples (uma lista de palavras) ocupa o lugar dele para exercitar o caminho; o resultado não mede nada." : "As frases existem, mas nenhuma é mostrada sem revisão."}
        </p>
      ) : null}
      {published && (reviewerRan || meta.synthetic) && (
        <>
          <p className="prose">
            {(["published", "downgraded", "needs_human", "blocked", "review_unavailable"] as const).filter((s) => published.counts[s] > 0).map((s) => `${int(published.counts[s])} ${STATE_PT[s]}`).join(" · ")}
            <span className="dim"> · revisor: {published.reviewer}</span>
          </p>
          {published.findings.map(({ finding, state, verdict }) => {
            const codes = [...new Set(verdict.reasons.map((r) => r.code))];
            const failed = finding.attacks.filter((a) => a.holds === false).length;
            return (
              <article key={finding.id} className="card" style={{ marginBottom: "0.8rem" }}>
                <p style={{ margin: "0 0 0.4rem" }}>
                  <span className={state === "published" ? "tag" : "tag warn"}>{STATE_PT[state]}</span>{" "}
                  <span className="dim">{FINDING_TYPE_PT[finding.type] ?? finding.type}</span>
                </p>
                <p style={{ margin: 0 }}>{finding.claim.text_pt}</p>
                {codes.length > 0 && (
                  <p className="muted" style={{ margin: "0.5rem 0 0", fontSize: "0.9rem" }}>
                    Ressalva: {codes.map((c) => published.reason_labels_pt[c] ?? c).join("; ")}.
                  </p>
                )}
                <p className="dim" style={{ margin: "0.4rem 0 0", fontSize: "0.8rem" }}>
                  {finding.attacks.length} {finding.attacks.length === 1 ? "análise tentou" : "análises tentaram"} derrubar a frase{failed > 0 ? `; ${failed} conseguiu` : ""} · dados até {dateShort(finding.data_through)} · <span className="mono">{finding.id}</span>
                </p>
              </article>
            );
          })}
          {published.withheld.length > 0 && (
            <p className="muted prose">
              Não mostradas: {published.withheld.length} {published.withheld.length === 1 ? "frase" : "frases"} ({Object.entries(published.withheld.reduce<Record<string, number>>((acc, w) => ({ ...acc, [w.state]: (acc[w.state] ?? 0) + 1 }), {})).map(([s, n]) => `${n} ${STATE_PT[s] ?? s}`).join(", ")}). O texto delas não é publicado.
            </p>
          )}
        </>
      )}

      <h2>O revisor, medido</h2>
      {!calibration || calibration.reviewer === "stub" ? (
        <p className="notice info">O revisor ainda não foi medido neste conjunto de dados.</p>
      ) : (
        <>
          <p className="prose">
            Antes de revisar qualquer frase real, o revisor recebeu {int(calibration.all_planted.reviewed)} frases sobre uma cidade inventada, cada uma com um erro de desenho plantado, e {int(calibration.clean.reviewed)} frases corretas de controle. Deixou passar {int(calibration.all_planted.missed)} das {int(calibration.all_planted.reviewed)} frases com erro e recusou {int(calibration.clean.false_alarms)} das {int(calibration.clean.reviewed)} corretas.
          </p>
          <div className="scroll-x">
            <table className="data">
              <thead>
                <tr>
                  <th>Erro plantado</th>
                  <th className="num">Pego</th>
                  <th className="num">Deixou passar</th>
                  <th className="num">Limite superior (95%)</th>
                  <th className="num">O código barraria sozinho</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(calibration.classes).map(([name, c]) => (
                  <tr key={name}>
                    <td>{PLANTED_PT[name] ?? name}</td>
                    <td className="num">{int(c.caught)} de {int(c.reviewed)}</td>
                    <td className="num">{int(c.missed)}</td>
                    <td className="num">{bpText(c.miss.hi_bp)}</td>
                    <td className="num">{int(c.stopped_by_code_anyway)} de {int(c.planted)}</td>
                  </tr>
                ))}
                <tr>
                  <td>Frases corretas recusadas (falso alarme)</td>
                  <td className="num" />
                  <td className="num">{int(calibration.clean.false_alarms)} de {int(calibration.clean.reviewed)}</td>
                  <td className="num">{bpText(calibration.clean.false_alarm.hi_bp)}</td>
                  <td className="num" />
                </tr>
              </tbody>
            </table>
          </div>
          <ul className="prose muted" style={{ marginTop: "0.8rem" }}>
            <li>“Pego” quer dizer que o revisor não liberou a frase: barrou, rebaixou ou pediu leitura de uma pessoa.</li>
            <li>Com zero erros em {int(calibration.per_class)} casos, o que se pode afirmar é que a taxa de falha está abaixo do limite superior da tabela, não que ela é zero.</li>
            <li>Os erros plantados são evidentes: uma frase a mais, um verbo trocado, uma análise que falhou. O teste mostra que o revisor não deixa passar o óbvio. Não mede erros sutis, nem erros que ninguém pensou em plantar.</li>
            <li>As frases de teste foram escritas pelo próprio projeto. Um teste melhor usa casos escritos por outra pessoa.</li>
            <li>
              Revisor: <span className="mono">{calibration.models_seen.join(", ")}</span>, esforço {calibration.effort}, instruções <span className="mono">{calibration.prompt_hash.slice(0, 19)}…</span>, medido em {dateShort(calibration.finished_at.slice(0, 10))}. Custo da medição: {usd(calibration.cost_all_verdicts_usd_micro)}. Mudar as instruções ou o modelo exige medir de novo.
            </li>
          </ul>
        </>
      )}

      <p className="dim" style={{ marginTop: "2rem" }}>
        Ver também o <Link href="/experimento/">experimento de previsão</Link>, o <Link href="/metodo/">método</Link> e a <Link href="/prova/">prova</Link>.
      </p>
    </Page>
  );
}
