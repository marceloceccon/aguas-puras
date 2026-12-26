import type { Metadata } from "next";
import { Page } from "@/components/Frame.tsx";
import { PointsTable } from "@/components/PointsTable.tsx";
import { int } from "@/lib/format.ts";
import { getMeta, getPoints } from "@/lib/server-data.ts";

export const metadata: Metadata = { title: "Todos os pontos" };

export default function TablePage() {
  const meta = getMeta();
  const points = getPoints();
  return (
    <Page current="/tabela/">
      <p className="eyebrow">Tabela</p>
      <h1>Todos os pontos de coleta</h1>
      <p className="lead">
        {int(meta.counts.points)} pontos, {int(meta.counts.samples)} coletas de {meta.counts.first_day.slice(0, 4)} a {meta.counts.last_day.slice(0, 4)}. A mesma informação do mapa, em uma tabela que funciona sem 3D e com leitor de tela.
      </p>
      <p className="muted prose">
        A condição oficial é a publicada pelo IMA-SC com a coleta mais recente. Uma coleta descreve o lugar onde o frasco foi enchido, não a praia inteira: alguns pontos ficam em foz de rio ou em lagoa sob o nome de uma praia conhecida.
      </p>
      <PointsTable points={points} lastDay={meta.counts.last_day} />
    </Page>
  );
}
