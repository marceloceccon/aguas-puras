import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/Frame.tsx";
import { STAGE } from "@/lib/base.ts";
import { getMeta } from "@/lib/server-data.ts";

export const metadata: Metadata = { title: "Sobre" };

const REPO = "https://github.com/marceloceccon/aguas-puras";

export default function AboutPage() {
  const meta = getMeta();
  return (
    <Page current="/sobre/">
      <p className="eyebrow">Sobre</p>
      <h1>Um registro público, lido com cuidado</h1>
      <p className="lead">
        O Estado de Santa Catarina coleta e publica a qualidade da água das praias de Florianópolis desde 2003. O Observatório AguasPuras não mede nada: ele lê esse registro inteiro e o mostra de um jeito que dá para ver, conferir e questionar.
      </p>

      <h2>O que este site é</h2>
      <ul className="prose">
        <li>Uma leitura independente da exportação pública do Programa de Balneabilidade do IMA-SC, ponto por ponto, coleta por coleta.</li>
        <li>Um lugar onde cada marca na tela é uma coleta publicada, com o arquivo e a linha de onde veio.</li>
        <li>Um experimento aberto: regras simples e modelos são comparados com o que a condição oficial já informa, com o critério de sucesso escrito antes.</li>
      </ul>

      <h2>O que este site não é</h2>
      <ul className="prose">
        <li><strong>Não é oficial.</strong> A condição de balneabilidade é a publicada pelo IMA-SC, e ela aparece primeiro em todas as telas.</li>
        <li><strong>Não diz se a água é segura.</strong> A E. coli é um indicador de contaminação fecal. Ela não explica sozinha um surto de doença, e uma coleta descreve um lugar e uma hora.</li>
        <li><strong>Não aponta culpados.</strong> O registro mostra onde e quando a contagem passou do limite. Não mostra a causa.</li>
        <li><strong>Não fala por praias inteiras.</strong> Um ponto na foz de um rio ou dentro de uma lagoa leva o nome de uma praia conhecida e não a representa.</li>
      </ul>

      <h2>Em que pé está</h2>
      {meta.synthetic ? (
        <p className="notice">Esta cópia usa dados sintéticos: nomes e valores inventados para testar o código. Nada aqui descreve um lugar real.</p>
      ) : STAGE !== "public" ? (
        <p className="notice">
          Versão privada. O IMA-SC ainda não foi consultado sobre o reuso dos dados nem sobre a leitura feita aqui, e nenhum cientista independente revisou as análises. Até lá, este site não deve ser divulgado, e o que aparece na página de auditoria são pistas, não conclusões.
        </p>
      ) : (
        <p className="prose">Versão pública.</p>
      )}
      <ul className="prose muted">
        <li>Construído: leitura dos dados, mapa em 3D e em 2D, página por ponto, registro de prova com carimbo do tempo, auditoria, revisor medido com erros plantados.</li>
        <li>Ainda não: coletas próprias, uma temporada inteira de previsões seladas, confirmação do histórico de métodos de laboratório pelo IMA-SC.</li>
      </ul>

      <h2>De onde veio</h2>
      <p className="prose">
        Em abril de 2026 este repositório recebeu, em dois dias, o protótipo de um registro de amostras em blockchain. O texto em volta descrevia planos como se fossem fatos: uma fundação, um laboratório, parceiros, resultados. Em 26 de dezembro de 2026 o que não existia foi retirado, com uma nota de correção datada no próprio repositório. Ao medir os dados, ficou claro que a prova não era o que faltava: o Estado já publica as coletas. Faltava leitura. O projeto mudou para isso.
      </p>

      <h2>Quem faz</h2>
      <p className="prose">
        Projeto independente de Marcelo Ceccon, sem vínculo com o IMA-SC, com o Corpo de Bombeiros Militar ou com qualquer laboratório. O código é aberto (licença MIT) em <a href={REPO}>github.com/marceloceccon/aguas-puras</a>.
      </p>

      <h2>Achou um erro?</h2>
      <p className="prose">
        Abra um relato em <a href={`${REPO}/issues`}>github.com/marceloceccon/aguas-puras/issues</a> com o ponto, a data e o que está errado. Correções entram com data e ficam visíveis no histórico. Se o erro estiver na fonte, o lugar certo é o IMA-SC; o site só repete o que a exportação traz.
      </p>

      <p className="dim" style={{ marginTop: "2rem" }}>
        Ver também: <Link href="/metodo/">método</Link>, <Link href="/prova/">prova</Link>, <Link href="/auditoria/">auditoria</Link> e <Link href="/experimento/">experimento</Link>.
      </p>
    </Page>
  );
}
