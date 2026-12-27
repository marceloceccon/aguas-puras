import type { Metadata } from "next";
import { Page } from "@/components/Frame.tsx";
import { withBase } from "@/lib/base.ts";
import { dateShort, int } from "@/lib/format.ts";
import { getMeta, optional } from "@/lib/server-data.ts";

export const metadata: Metadata = { title: "Prova" };

type Log = { log: string; kind: string; days: { seq: number; day: string; hash: string; anchors: number }[] };
type Tree = { n: number; root: string };
type DayManifest = { seq: number; day: string; created_at: string; code: string; prev: string | null; trees: Record<"snapshot" | "sample" | "forecast" | "review", Tree> };
type Anchor = { authority: string; url: string; file: string; imprint: string; gen_time: string; verified: boolean };

const TREES: [keyof DayManifest["trees"], string][] = [
  ["snapshot", "Arquivos da fonte (nome, tamanho e SHA-256 de cada arquivo baixado)"],
  ["sample", "Coletas (uma por linha da exportação)"],
  ["forecast", "Previsões (escritas antes do dia a que se referem)"],
  ["review", "Vereditos do revisor"]
];

const short = (hex: string) => `${hex.slice(0, 12)}…${hex.slice(-8)}`;
const stamp = (iso: string) => `${dateShort(iso.slice(0, 10))} ${iso.slice(11, 19)} UTC`;

export default function ProofPage() {
  const meta = getMeta();
  const log = optional<Log>("proof/log.json");
  const days = (log?.days ?? []).map((d) => ({
    ...d,
    manifest: optional<DayManifest>(`proof/days/${d.day}/manifest.json`),
    anchors: optional<Anchor[]>(`proof/days/${d.day}/anchors.json`) ?? []
  }));
  const head = days[days.length - 1];

  return (
    <Page current="/prova/">
      <p className="eyebrow">Prova</p>
      <h1>O que dá para conferir sem confiar em nós</h1>
      <p className="lead">
        Cada dia de dados vira um conjunto de registros com uma única impressão digital. Essa impressão recebe um carimbo do tempo de autoridades independentes. Quem quiser pode refazer a conta.
      </p>

      <div className="grid2" style={{ marginTop: "1.2rem" }}>
        <section className="card">
          <p className="eyebrow">Afirmado hoje</p>
          <h3 style={{ marginTop: "0.3rem" }}>“Não foi escrito depois”</h3>
          <p className="muted" style={{ margin: 0 }}>
            Um registro selado existia, com esse conteúdo, no instante do carimbo. Vale para as coletas lidas, para as previsões e para os vereditos do revisor. Se um dia for reescrito, a cadeia de impressões deixa de fechar.
          </p>
        </section>
        <section className="card">
          <p className="eyebrow">Não afirmado</p>
          <h3 style={{ marginTop: "0.3rem" }}>“Só existiu uma versão”</h3>
          <p className="muted" style={{ margin: 0 }}>
            Um carimbo do tempo não mostra isso: alguém pode carimbar vinte conjuntos de previsões e exibir o melhor. Para afirmar que só houve um, é preciso um único autor identificado publicando a cabeça da cadeia, todos os dias, em um lugar que qualquer pessoa possa listar. Essa parte ainda não está ligada, e por isso nenhuma previsão conta para o placar.
          </p>
        </section>
      </div>

      <h2>O registro</h2>
      {!head ? (
        <p className="notice">O registro de prova ainda não foi gerado para este conjunto de dados.</p>
      ) : (
        <>
          <p className="muted prose">
            {int(days.length)} {days.length === 1 ? "dia selado" : "dias selados"}. Cabeça da cadeia: <span className="mono">{head.hash}</span> ({dateShort(head.day)}).
            {meta.synthetic ? " Este registro é de dados sintéticos de teste." : ""}
          </p>
          <div className="scroll-x">
            <table className="data">
              <thead>
                <tr>
                  <th className="num">Nº</th>
                  <th>Dia</th>
                  <th>Impressão do manifesto (SHA-256)</th>
                  <th>Carimbos do tempo</th>
                  <th>Arquivos</th>
                </tr>
              </thead>
              <tbody>
                {[...days].reverse().map((d) => (
                  <tr key={d.day}>
                    <td className="num">{d.seq}</td>
                    <td className="num">{dateShort(d.day)}</td>
                    <td className="mono" title={d.hash}>{short(d.hash)}</td>
                    <td>
                      {d.anchors.length === 0 && <span className="muted">nenhum</span>}
                      {d.anchors.map((a) => (
                        <div key={a.authority}>
                          <a href={withBase(`/data/proof/days/${d.day}/${a.file}`)}>{a.authority}</a>{" "}
                          <span className="muted num">{stamp(a.gen_time)}</span>{" "}
                          <span className={a.verified ? "tag" : "tag warn"}>{a.verified ? "assinatura conferida" : "não conferida"}</span>
                        </div>
                      ))}
                    </td>
                    <td>
                      <a href={withBase(`/data/proof/days/${d.day}/manifest.json`)}>manifesto</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {head.manifest && (
            <>
              <h3>O que o dia {dateShort(head.day)} compromete</h3>
              <div className="scroll-x">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Árvore</th>
                      <th className="num">Registros</th>
                      <th>Raiz</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TREES.map(([key, label]) => (
                      <tr key={key}>
                        <td>{label}</td>
                        <td className="num">{int(head.manifest!.trees[key].n)}</td>
                        <td className="mono" title={head.manifest!.trees[key].root}>{head.manifest!.trees[key].n ? short(head.manifest!.trees[key].root) : "vazia"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted prose" style={{ marginTop: "0.6rem" }}>
                Código usado: <span className="mono">{head.manifest.code}</span>. Manifesto anterior: <span className="mono">{head.manifest.prev ? short(head.manifest.prev) : "nenhum (primeiro dia)"}</span>.
              </p>
            </>
          )}
        </>
      )}

      <h2>Como conferir</h2>
      <div className="prose">
        <p>
          <strong>Na página.</strong> Em cada ponto, a tabela de coletas tem um botão “verificar”. O navegador refaz a impressão da linha, sobe a árvore até a raiz, compara com o manifesto e lê no carimbo qual impressão ele cobre. Nada é enviado a servidor algum.
        </p>
        <p>
          <strong>Na linha de comando.</strong> A página não confere a assinatura da autoridade do carimbo; isso se faz com OpenSSL:
        </p>
        <pre className="card mono" style={{ overflowX: "auto", fontSize: "0.82rem" }}>{`# a impressão do manifesto é o SHA-256 do próprio arquivo
sha256sum manifest.json

# a assinatura do carimbo cobre essa impressão
openssl ts -verify -digest <impressão> -in freetsa.tsr -CAfile freetsa-cacert.pem

# o registro inteiro: cadeia, árvores refeitas a partir dos registros, carimbos
node packages/proof/src/cli.ts verify --log <pasta do registro> --records <pasta dos registros>`}</pre>
        <p className="muted">
          Um registro é um objeto JSON sem números decimais, escrito em forma canônica (chaves ordenadas, sem espaços). A folha é SHA-256 de um byte de tipo mais esse texto; as árvores seguem a RFC 6962; os carimbos seguem a RFC 3161. O código está em <span className="mono">packages/proof</span>.
        </p>
      </div>

      <h2>O que isto não prova</h2>
      <ul className="prose muted">
        <li>Que a medição do laboratório está certa. A prova cobre a nossa leitura do arquivo público, não a coleta.</li>
        <li>Que lemos o arquivo corretamente. Para isso cada coleta aponta para o arquivo e a linha de origem, e o arquivo tem seu SHA-256 registrado.</li>
        <li>Que as previsões não foram escolhidas entre várias. Ver “Não afirmado”, acima.</li>
      </ul>
    </Page>
  );
}
