import Link from "next/link";
import type { ReactNode } from "react";
import { STAGE } from "@/lib/base.ts";
import { getMeta } from "@/lib/server-data.ts";
import { NavMenu } from "./NavMenu.tsx";

const NAV = [
  ["/", "Agora"],
  ["/tabela/", "Tabela"],
  ["/auditoria/", "Auditoria"],
  ["/experimento/", "Experimento"],
  ["/prova/", "Prova"],
  ["/metodo/", "Método"],
  ["/sobre/", "Sobre"]
] as const;

export function Banners() {
  const meta = getMeta();
  return (
    <>
      {/* Each banner has a wording that fits one line of a phone. Only one of the two is ever displayed. */}
      {meta.synthetic && (
        <div className="banner synthetic">
          <span className="wide">DADOS SINTÉTICOS · nomes e valores inventados para teste · nada aqui descreve um lugar real</span>
          <span className="narrow">DADOS SINTÉTICOS · nada aqui é um lugar real</span>
        </div>
      )}
      {!meta.synthetic && STAGE !== "public" && (
        <div className="banner private">
          <span className="wide">Versão privada. Ainda não revisada pelo IMA-SC nem por um cientista. Não divulgar.</span>
          <span className="narrow">Versão privada, ainda sem revisão. Não divulgar.</span>
        </div>
      )}
    </>
  );
}

export function Top({ current }: { current: string }) {
  return (
    <header className="top">
      <Link href="/" className="brand">
        Observatório AguasPuras <small>Florianópolis</small>
      </Link>
      <nav className="nav" aria-label="Seções">
        {NAV.map(([href, label]) => (
          <Link key={href} href={href} aria-current={current === href ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {/* On a narrow screen the list above gives way to this button. */}
      <NavMenu items={NAV} current={current} />
    </header>
  );
}

export function Foot() {
  const meta = getMeta();
  return (
    <footer className="foot">
      <p>
        Dados: {meta.synthetic ? "dados sintéticos de teste, no formato da exportação do " : ""}
        <a href="https://balneabilidade.ima.sc.gov.br/">Programa de Balneabilidade do IMA-SC</a>, com coletas do Corpo de Bombeiros Militar de Santa Catarina. Dados até {meta.counts.last_day.split("-").reverse().join("/")}.
      </p>
      <p>
        Este site não é oficial. Ele não substitui a condição de balneabilidade publicada pelo IMA-SC e não diz se a água é segura. Mostra um indicador bacteriano (E. coli), que não explica sozinho surtos de doença.
      </p>
      <p>Relevo: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 e © Airbus Defence and Space GmbH 2014-2018, fornecido sob o COPERNICUS pela União Europeia e ESA. Código aberto (MIT).</p>
    </footer>
  );
}

export function Page({ current, children }: { current: string; children: ReactNode }) {
  return (
    <>
      <Banners />
      <Top current={current} />
      <main className="page">{children}</main>
      <Foot />
    </>
  );
}
