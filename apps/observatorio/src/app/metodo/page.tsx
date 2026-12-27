import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/Frame.tsx";
import { CLASS_COLOR } from "@/lib/strip.ts";
import { dateShort, int, LIMIT, LIMIT_LATEST, share } from "@/lib/format.ts";
import { getMeta, getPoints } from "@/lib/server-data.ts";
import { ERA_STARTS, STALE_WEEKS } from "@/lib/weeks.ts";

export const metadata: Metadata = { title: "Método" };

const CLASS_LABEL: Record<string, string> = {
  praia: "Praia: o texto de localização não cita rio, lagoa nem estrutura",
  foz: "Foz: na saída de um rio, de um córrego ou de um canal",
  lagoa: "Lagoa: dentro de uma lagoa ou na saída dela",
  estrutura: "Estrutura: junto a uma galeria, um emissário ou uma estação"
};

export default function MethodPage() {
  const meta = getMeta();
  const points = getPoints();
  const c = meta.counts;
  const byClass = new Map<string, number>();
  for (const p of points) byClass.set(p.cls, (byClass.get(p.cls) ?? 0) + 1);

  return (
    <Page current="/metodo/">
      <p className="eyebrow">Método</p>
      <h1>Como uma linha do arquivo vira uma marca na tela</h1>
      <p className="lead">
        Tudo o que este site mostra sai de um único lugar do código, o contrato de dados. Esta página descreve as regras desse contrato, o que elas deixam de fora e onde elas podem estar erradas.
      </p>

      <h2>A fonte</h2>
      <p className="prose">
        {meta.synthetic ? "Nesta cópia, dados sintéticos no mesmo formato da fonte real. A fonte real é a " : "A "}
        exportação pública do <a href="https://balneabilidade.ima.sc.gov.br/">Programa de Balneabilidade do IMA-SC</a>: um arquivo por ano, uma linha por coleta, com data, hora, contagem de E. coli por 100 mL, condição do ponto e as anotações do coletor (chuva, maré, vento). As coletas são feitas com o Corpo de Bombeiros Militar de Santa Catarina.
      </p>
      <div className="grid2">
        <div className="card">
          <p className="eyebrow">Coletas lidas</p>
          <p className="stat">{int(c.samples)}</p>
          <p className="muted" style={{ margin: 0 }}>de {dateShort(c.first_day)} a {dateShort(c.last_day)}</p>
        </div>
        <div className="card">
          <p className="eyebrow">Pontos</p>
          <p className="stat">{int(c.points)}</p>
          <p className="muted" style={{ margin: 0 }}>{int(c.points_main)} na lista de locais de banho, {int(c.points_complementar)} complementares</p>
        </div>
        <div className="card">
          <p className="eyebrow">Acima de {int(LIMIT)}</p>
          <p className="stat">{share(c.gt800, c.with_count)}</p>
          <p className="muted" style={{ margin: 0 }}>das coletas com contagem. Acima de {int(LIMIT_LATEST)}: {share(c.gt2000, c.with_count)}</p>
        </div>
      </div>
      <p className="muted prose" style={{ marginTop: "0.8rem" }}>
        Cada arquivo baixado tem tamanho e SHA-256 registrados, e cada coleta guarda o arquivo e a linha de onde veio. Uma linha que não pôde ser lida é contada e listada, não descartada em silêncio.
      </p>

      <h2>A regra oficial</h2>
      <p className="prose">
        A condição do ponto segue a Resolução CONAMA 274/2000. Com E. coli, o ponto é <strong>impróprio</strong> quando mais de uma das cinco coletas mais recentes passa de {int(LIMIT)} por 100 mL, ou quando a coleta mais recente passa de {int(LIMIT_LATEST)}. A condição resume, portanto, até cinco semanas de passado; fora da temporada, quando a coleta é mensal, resume até cinco meses.
      </p>
      <p className="prose">
        O site mostra a condição exatamente como o IMA-SC publicou junto de cada coleta. Ele não recalcula a condição nem a substitui. Quando um ponto fica mais de {STALE_WEEKS} semanas sem coleta, a última condição deixa de ser mostrada como atual e passa a aparecer como “sem coleta recente”.
      </p>

      <h2>As cores</h2>
      <p className="prose">A cor de uma coleta depende só da contagem dela, nunca de um cálculo nosso:</p>
      <ul className="prose" style={{ listStyle: "none", paddingLeft: 0 }}>
        <li><i className="sw" style={{ background: CLASS_COLOR[1] }} /> até {int(LIMIT)} E. coli por 100 mL</li>
        <li><i className="sw" style={{ background: CLASS_COLOR[2] }} /> acima de {int(LIMIT)}</li>
        <li><i className="sw" style={{ background: CLASS_COLOR[3] }} /> acima de {int(LIMIT_LATEST)}</li>
        <li><i className="sw" style={{ background: CLASS_COLOR[0] }} /> coleta sem contagem publicada</li>
      </ul>
      <p className="muted prose">
        As três cores foram escolhidas para continuar distintas para quem tem daltonismo, e o marcador de cada ponto muda também de forma: círculo para PRÓPRIA, losango para IMPRÓPRIA, anel vazio quando não há condição atual. “Acima de {int(LIMIT)}” é lido como a resolução escreve (maior que {int(LIMIT)}). A leitura inclusiva ({int(LIMIT)} ou mais) é calculada em paralelo na auditoria, porque em parte do registro ela reproduz melhor as condições publicadas.
      </p>

      <h2>Pontos, não praias</h2>
      <p className="prose">
        Uma coleta descreve o lugar onde o frasco foi enchido. O texto de localização do IMA-SC é mostrado como o órgão escreveu, e cada ponto recebe uma classe a partir desse texto:
      </p>
      <ul className="prose">
        {[...byClass.entries()].sort((a, b) => b[1] - a[1]).map(([cls, n]) => (
          <li key={cls}>{CLASS_LABEL[cls] ?? cls} ({int(n)} {n === 1 ? "ponto" : "pontos"})</li>
        ))}
      </ul>
      <p className="muted prose">
        A classe é atribuída por palavras do texto de localização e pode errar. Ela serve para avisar que um ponto não representa a praia inteira; não muda nenhum número. Os pontos complementares são monitorados pelo IMA-SC fora da lista de locais de banho e aparecem com marcador tracejado.
      </p>

      <h2>Três períodos de laboratório</h2>
      <p className="prose">
        Os valores publicados mudam de feição duas vezes: o menor e o maior valor possível e a quantidade de valores distintos mudam em {dateShort(ERA_STARTS[0]!)} e em {dateShort(ERA_STARTS[1]!)}. Isso indica troca de método de análise. As datas foram <strong>inferidas dos valores</strong> e ainda não foram confirmadas pelo IMA-SC.
      </p>
      <p className="notice info">
        Consequência: uma diferença entre antes e depois de uma dessas datas pode vir do método, não da água. Por isso a linha do tempo marca as duas datas, e a auditoria só compara períodos dentro do mesmo método, ou avisa quando não consegue.
      </p>

      <h2>Valores no limite do método</h2>
      <p className="prose">
        Parte das contagens é um piso ou um teto: “&lt;10” quer dizer “abaixo do que o método detecta”, e “&gt;24.196”, “acima do que ele conta”. O sinal publicado é mantido. Há também valores no piso sem sinal algum; eles são marcados como piso <em>inferido</em> ou <em>possível</em>, e não tratados como medição exata. Nenhuma média é calculada sobre esses valores: o site trabalha com a pergunta “passou ou não do limite”, que não depende deles.
      </p>

      <h2>Níveis de evidência</h2>
      <ul className="prose">
        <li><strong>T0</strong>: laboratório oficial, publicado pelo IMA-SC. É tudo o que existe hoje neste site.</li>
        <li><strong>T1</strong>: coleta própria analisada em laboratório acreditado. Ainda não há.</li>
        <li><strong>T2</strong>: triagem própria em campo. Ainda não há.</li>
        <li><strong>T3</strong>: saída de modelo. Aparece só na página do <Link href="/experimento/">experimento</Link>, nunca no mapa.</li>
      </ul>

      <h2>O que o registro não tem</h2>
      <ul className="prose">
        <li><strong>Fins de semana e tardes.</strong> {share(c.weekend, c.samples)} das coletas caíram em sábado ou domingo. O registro descreve manhãs de dias úteis.</li>
        <li><strong>O dia de hoje.</strong> O resultado sai dias depois da coleta. Toda página mostra há quantos dias foi a última.</li>
        <li><strong>A causa.</strong> Chuva, maré e vento são anotações do coletor no momento da coleta. Nada no arquivo diz de onde veio a contaminação.</li>
        <li><strong>Outros indicadores.</strong> Só E. coli. Vírus, algas e poluição química não aparecem aqui.</li>
      </ul>

      <h2>Relevo e fundo do mar</h2>
      <p className="prose muted">
        O relevo vem do Copernicus DEM GLO-30, com exagero vertical de 2,5 vezes. O fundo do mar é desenhado a partir de faixas de profundidade publicadas pelo município e serve só de cenário: não é carta náutica e nenhum dado de água depende dele. Na cena, a câmera e a luz se movem; os elementos de dados só mudam quando o dado muda.
      </p>

      <p className="dim" style={{ marginTop: "2rem" }}>
        O contrato de dados está em <span className="mono">pipeline/aguas/contract.py</span>, com testes. Ver também a <Link href="/auditoria/">auditoria</Link> e a <Link href="/prova/">prova</Link>.
      </p>
    </Page>
  );
}
