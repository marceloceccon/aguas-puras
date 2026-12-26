import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AgeClock } from "@/components/AgeClock.tsx";
import { Page } from "@/components/Frame.tsx";
import { SampleRows } from "@/components/SampleRows.tsx";
import { StatusBadge } from "@/components/StatusMark.tsx";
import { withBase } from "@/lib/base.ts";
import { classNote, COMPLEMENTAR_NOTE, countText, dateShort, daysBetween, int, LIMIT, LIMIT_LATEST, pointSentence, pointTitle, share } from "@/lib/format.ts";
import { getMeta, getPoint, getPoints, getSamples, optional, yearSpan } from "@/lib/server-data.ts";
import { buildStrip, CLASS_COLOR, EMPTY_COLOR, stripHeight, stripSvg } from "@/lib/strip.ts";
import type { Samples } from "@/lib/types.ts";
import { STALE_WEEKS } from "@/lib/weeks.ts";

export const dynamicParams = false;

export function generateStaticParams() {
  return getPoints().map((p) => ({ id: p.id }));
}

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const p = getPoint(id);
  if (!p) return {};
  const years = Number(p.last.slice(0, 4)) - Number(p.first.slice(0, 4)) + 1;
  const title = `${pointTitle(p)}: ${years === 1 ? "1 ano" : `${years} anos`} de coletas`;
  const description = `${pointSentence(p)} Fonte: IMA-SC.`;
  const image = withBase(`/cards/${p.id}.png`);
  return { title, description, openGraph: { title, description, type: "article", locale: "pt_BR", images: [{ url: image, width: 1200, height: 630 }] }, twitter: { card: "summary_large_image", title, description, images: [image] } };
}

function tail(s: Samples, n: number): Samples {
  const out = {} as Record<string, unknown[]>;
  for (const [k, v] of Object.entries(s)) out[k] = (v as unknown[]).slice(-n);
  return out as unknown as Samples;
}

export default async function PointPage({ params }: Params) {
  const { id } = await params;
  const p = getPoint(id);
  if (!p) notFound();
  const meta = getMeta();
  const samples = getSamples(p.id);
  const span = yearSpan();
  const strip = buildStrip(samples, span.first, span.last);
  const W = 960;
  const rowH = 12;
  const hasProof = optional<{ days: unknown[] }>("proof/log.json") !== null;
  const note = p.listed === "complementar" ? COMPLEMENTAR_NOTE : classNote(p);
  const eras = new Set(samples.era);
  const stale = daysBetween(p.latest.day, meta.counts.last_day) > STALE_WEEKS * 7;

  return (
    <Page current="">
      <p className="eyebrow">
        <Link href="/">Observatório</Link> / ponto de coleta
      </p>
      <h1>{pointTitle(p)}</h1>
      <p className="quote">
        Local, nas palavras do IMA-SC: “{p.location}”
      </p>
      {note && <p className="notice">{note}</p>}

      <div className="grid2" style={{ marginTop: "1.2rem" }}>
        <section className="card" aria-labelledby="oficial">
          <p className="eyebrow" id="oficial">Condição oficial · IMA-SC</p>
          {stale ? (
            <>
              <p style={{ fontSize: "1.2rem", margin: "0.3rem 0" }} className="muted">Sem coleta recente</p>
              <p className="muted" style={{ marginBottom: "0.4rem" }}>
                A última condição publicada foi <StatusBadge status={p.latest.status} />, com a coleta de {dateShort(p.latest.day)}. Desde então este ponto não aparece nas coletas, e a condição não é mostrada como atual.
              </p>
            </>
          ) : (
            <>
              <p style={{ fontSize: "1.5rem", margin: "0.3rem 0" }}>
                <StatusBadge status={p.latest.status} />
              </p>
              <p className="muted" style={{ marginBottom: "0.4rem" }}>
                Publicada com a coleta de {dateShort(p.latest.day)}. A condição resume as cinco coletas mais recentes; não é uma medição de hoje.
              </p>
            </>
          )}
          <p style={{ margin: 0 }}>
            <AgeClock day={p.latest.day} time={p.latest.time} />
          </p>
        </section>
        <section className="card" aria-labelledby="ultima">
          <p className="eyebrow" id="ultima">Última coleta</p>
          <p className="stat" style={{ margin: "0.3rem 0" }}>
            <span className="sw" style={{ background: CLASS_COLOR[p.latest.cls], width: 14, height: 14, marginRight: 10 }} />
            {countText(p.latest.raw)} <small>E. coli por 100 mL</small>
          </p>
          <p className="muted" style={{ margin: 0 }}>
            Limite por coleta na Resolução CONAMA 274/2000: {int(LIMIT)}. Uma única coleta acima de {int(LIMIT_LATEST)} torna o ponto impróprio.
          </p>
        </section>
      </div>

      <h2>O registro, semana a semana</h2>
      <p className="muted prose">
        Cada célula é uma coleta publicada: uma linha por ano, uma coluna por semana do ano. Semanas sem coleta ficam vazias. Fora da temporada a coleta é mensal.
      </p>
      <div className="scroll-x">
        <svg viewBox={`0 0 ${W} ${stripHeight(strip, rowH) + 4}`} style={{ width: "100%", minWidth: 620, height: "auto", fontFamily: "var(--mono)" }} role="img" aria-label={`Registro de ${int(p.n)} coletas de ${p.first.slice(0, 4)} a ${p.last.slice(0, 4)}: ${share(p.gt800, p.n)} acima de ${LIMIT}.`} dangerouslySetInnerHTML={{ __html: stripSvg(strip, 0, 2, W, rowH, { labels: true, fontSize: 10 }) }} />
      </div>
      <p className="legend" style={{ fontSize: "0.82rem" }}>
        <span><i className="sw" style={{ background: CLASS_COLOR[1] }} /> até {int(LIMIT)}</span>
        <span><i className="sw" style={{ background: CLASS_COLOR[2] }} /> acima de {int(LIMIT)}</span>
        <span><i className="sw" style={{ background: CLASS_COLOR[3] }} /> acima de {int(LIMIT_LATEST)}</span>
        <span><i className="sw" style={{ background: EMPTY_COLOR, border: "1px solid var(--line-2)" }} /> sem coleta</span>
      </p>
      {eras.size > 1 && (
        <p className="notice info">
          O método de laboratório mudou ao longo deste registro (os valores indicam trocas em outubro de 2011 e novembro de 2013). Diferenças entre esses períodos podem vir do método, não da água.
        </p>
      )}

      <h2>O que o registro deste ponto mostra</h2>
      <div className="grid2">
        <div className="card">
          <p className="eyebrow">Acima de {int(LIMIT)}</p>
          <p className="stat">{share(p.gt800, p.n)}</p>
          <p className="muted" style={{ margin: 0 }}>das coletas de {p.first.slice(0, 4)} a {p.last.slice(0, 4)}. Acima de {int(LIMIT_LATEST)}: {share(p.gt2000, p.n)}.</p>
        </div>
        <div className="card">
          <p className="eyebrow">Depois de uma condição PRÓPRIA</p>
          <p className="stat">{share(p.after_fit.gt800, p.after_fit.n)}</p>
          <p className="muted" style={{ margin: 0 }}>das coletas seguintes passaram de {int(LIMIT)}. A condição resume o passado recente; não prevê a próxima coleta.</p>
        </div>
        <div className="card">
          <p className="eyebrow">Chuva anotada na coleta</p>
          <dl className="kv" style={{ marginTop: "0.4rem" }}>
            <dt>Moderada ou intensa</dt>
            <dd className="num">{share(p.rain.wet_gt800, p.rain.wet_n)}</dd>
            <dt>Ausente</dt>
            <dd className="num">{share(p.rain.dry_gt800, p.rain.dry_n)}</dd>
          </dl>
          <p className="muted" style={{ margin: "0.5rem 0 0" }}>
            Coletas acima de {int(LIMIT)}, conforme a chuva que o coletor anotou. O IMA-SC orienta evitar o banho nas 24 a 48 horas depois de chuva forte.
          </p>
        </div>
      </div>

      <h2>Coletas</h2>
      <p className="muted prose">
        Cada linha aponta para o arquivo e a linha da exportação do IMA-SC de onde veio.
        {hasProof ? " O botão verificar confere, no seu navegador, que a linha faz parte do registro selado com carimbo do tempo." : " O registro de prova ainda não foi gerado para este conjunto de dados."}
      </p>
      <SampleRows pointId={p.id} initial={tail(samples, 12)} total={p.n} hasProof={hasProof} />

      <p className="dim" style={{ marginTop: "2rem" }}>
        {meta.synthetic ? "Dados sintéticos de teste." : "Fonte: exportação pública do Programa de Balneabilidade do IMA-SC."} Ver também a <Link href="/metodo/">página de método</Link> e a <Link href="/prova/">prova</Link>.
      </p>
    </Page>
  );
}
