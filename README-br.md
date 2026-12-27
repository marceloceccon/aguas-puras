# AguasPuras
### Água limpa. Dados abertos. Começa em Floripa.
[English version](README.md) · [Desenvolvimento](DEVELOPING.md) · [Segurança](SECURITY.md)

---

> **Correção, 26 de dezembro de 2026.** Em abril de 2026 publiquei aqui, em dois dias, o protótipo de um registro de amostras de água em blockchain. O texto em volta descrevia planos como se fossem fatos: uma fundação, um laboratório, parceiros, resultados. Retirei o que não existia. Quando fui medir os dados, descobri que o Estado coleta e publica essas amostras desde 2003. Não faltava prova. Faltava leitura. O projeto mudou para isso.
>
> O que foi retirado, e por quê, está listado [mais abaixo](#o-que-foi-retirado-em-26-de-dezembro-de-2026). O histórico do Git está intacto.

## Situação: o que existe e o que não existe

**Existe, neste repositório.** Um protótipo, escrito quase todo em 17 e 18 de abril de 2026, que roda na máquina de quem desenvolve:

| Parte | O que é |
|---|---|
| Contratos | Dois contratos em Solidity 0.8.24. `WaterSampleRegistry`: um laboratório publica uma amostra e uma segunda pessoa revisa, com a separação de funções garantida pelo `AccessControl` da OpenZeppelin. `FieldAgentRegistry`: coletores se registram com dados pessoais cifrados para a chave de um responsável pelos dados. Testes unitários, de fuzz e de invariantes em Foundry. |
| App de coleta | Um app Next.js 15 para o celular do coletor: foto, GPS, formulário e um envelope assinado enviado à caixa de entrada do laboratório. |
| Painel e ferramentas de laboratório | Um site Next.js 15: mapa, gráficos, páginas de amostra e páginas protegidas por carteira para publicar, revisar e escrever estudos. |
| Indexador | Um workspace Ponder 0.9 que indexa os dois contratos. |
| Pacote compartilhado | As ABIs, os tipos e o codec usados pelos dois apps. |
| CI | O GitHub Actions roda os testes dos contratos, a checagem de tipos, as suítes de teste e o build do painel a cada push e pull request para a `main`. |

**Em construção: o observatório.** O rumo descrito em [O que mudou](#o-que-mudou), escrito em dezembro de 2026. Roda na máquina de quem desenvolve e não está implantado:

| Parte | O que é |
|---|---|
| Pipeline (`pipeline/`) | Python. Lê a exportação pública para um único contrato de dados, monta os dados do site, roda a auditoria e o experimento de previsão e grava as entradas que o registro de prova sela. |
| Prova (`packages/proof/`) | Registros canônicos, árvores de Merkle, manifestos diários encadeados e carimbos do tempo RFC 3161, com um único verificador para a linha de comando e para a página. |
| Supervisão (`packages/oversight/`) | Um revisor que pode barrar ou rebaixar uma frase e nunca escrever uma, sob um teto de gasto, com uma bancada de testes que o mede contra erros plantados. |
| Observatório (`apps/observatorio/`) | Um site estático: uma cena 3D e um mapa 2D do registro, uma tabela, uma página por ponto de coleta e páginas para a auditoria, o experimento, a prova e o método. |

Os dados do órgão ambiental não estão neste repositório: não há licença declarada para eles, e o órgão ainda não foi consultado. Nada calculado a partir deles está aqui, com exceção de três medições preliminares das ferramentas do próprio projeto, descritas no próximo parágrafo. O CI roda a cadeia inteira sobre um conjunto de dados inventados. O desenho e suas regras estão em [`docs/observatorio/DESIGN.md`](docs/observatorio/DESIGN.md).

**O que já foi medido** está em [`docs/evals`](docs/evals/README.md): o revisor testado com erros plantados, a cadeia inteira sobre os dados inventados e, da rodada sobre o registro real, impressões digitais (hashes e datas) e três resultados marcados como preliminares: a margem do modelo sobre a regra simples mais forte, as respostas do experimento da chuva e quantos achados o revisor manteve, rebaixou e reteve. Eles não foram lidos pelo órgão ambiental nem por um cientista, e nenhum deles fala de um lugar.

**Não existe.**

- Nenhuma implantação. Os contratos não estão em rede alguma e não há site no ar.
- Nenhuma amostra. Este projeto não coletou, analisou nem publicou nada.
- Nenhuma fundação, CNPJ, laboratório, equipamento ou equipe.
- Nenhuma parceria assinada com pessoa, empresa, universidade ou órgão público.
- Nenhum resultado de previsão que conte. Existe um modelo estatístico como experimento, com a regra de aprovação escrita de antemão; nenhuma temporada de previsões seladas foi avaliada. Um teste retrospectivo sobre anos passados está em [`docs/evals`](docs/evals/README.md), marcado como preliminar: nele o modelo não alcança a primeira exigência dessa regra.
- Nenhuma revisão do observatório pelo órgão ambiental nem por cientista independente. Até que ambos o vejam, o site e tudo o que ele diz sobre um lugar continuam privados, e o que ele calcula são pistas, não achados.
- Nenhuma auditoria externa.

**Lacunas conhecidas do protótipo**, encontradas ao ler o código contra a própria documentação:

- Nada chama o Ethereum Attestation Service. O "UID de atestação" é um hash calculado no navegador.
- O contrato não guarda a hora nem as coordenadas da coleta, então uma amostra publicada não consegue aparecer no mapa do painel.
- A assinatura do coletor só é conferida fora da cadeia, e o envelope assinado é apagado quando o laboratório publica.
- A caixa de entrada do laboratório não confere se as leituras que guarda são as que o coletor assinou.
- Um dos papéis pode substituir as leituras de uma amostra depois da revisão.
- A foto de cada amostra leva o nome do coletor e as coordenadas exatas, e o cadastro pede CPF.

São motivos para não implantar o protótipo como está. Também são parte do motivo da mudança de rumo.

## O que mudou

O órgão ambiental do Estado, o IMA-SC, publica os resultados de balneabilidade de Florianópolis desde 2003, amostra por amostra, com a contagem do laboratório, em [balneabilidade.ima.sc.gov.br](https://balneabilidade.ima.sc.gov.br/). As medições que este projeto queria criar já existem e são públicas. O difícil é ler: enxergar 24 anos de um ponto de coleta de uma vez, saber a idade da última amostra, entender o que a condição oficial diz e o que ela não diz.

Então o projeto se inverte. A próxima versão é um observatório público desse registro:

1. **O registro, legível.** Uma cena 3D e uma visão 2D simples de Florianópolis em que cada marca é uma amostra publicada, rastreável até a linha de origem. A condição oficial vem sempre primeiro.
2. **Uma auditoria antes de uma previsão.** O que o registro consegue mostrar sobre mudança ao longo do tempo e sobre onde o esforço de coleta rende mais, lido por um cientista antes de ser dito em público.
3. **Previsão como experimento honesto.** Previsões seladas com antecedência, avaliadas em público depois do fato contra regras simples, e mostradas de antemão só se fizerem por merecer ao longo de uma temporada inteira.
4. **IA como revisora medida.** Um modelo que pode barrar ou rebaixar um achado, nunca escrever um, e cuja própria taxa de erro é publicada.
5. **Um livro-razão como cartório, e só.** Uma impressão digital por dia, para que qualquer pessoa confira que dados e previsões não foram alterados depois. Sem contratos por amostra, sem carteiras para voluntários, sem dados pessoais em registro público.
6. **Coleta própria, mais tarde e pequena.** Amostras independentes nos dias que o programa oficial raramente cobre, analisadas por laboratório acreditado, em sintonia com o órgão ambiental.

O órgão ambiental e cientistas independentes verão este trabalho antes de ele ser público. Nada aqui substitui a classificação oficial.

Os contratos, o indexador e o app de coleta continuam no repositório como protótipo. Não são o produto.

## O que foi retirado em 26 de dezembro de 2026

- Um estudo de exemplo que relatava leituras que ninguém mediu.
- Três telas de maquete que mostravam amostras inventadas.
- Os nomes de pessoas e organizações, porque não há acordo assinado com nenhuma delas.
- Afirmações sobre as causas da poluição em lugares citados pelo nome, para as quais não tenho evidência.
- Benefícios projetados, retornos e contagens de casos sem fonte.
- A descrição de uma fundação, um laboratório, uma DAO, uma tesouraria e um arranjo de custódia como se existissem.
- Um cronograma para 2026 que não aconteceu.

## Normas a que este trabalho se refere

- [Resolução CONAMA 274/2000](https://conama.mma.gov.br/?option=com_sisconama&task=arquivo.download&id=272), que define os critérios de balneabilidade no Brasil.
- Portaria GM/MS 888/2021, que define o padrão de potabilidade da água.

## Rodar o observatório

Com dados inventados, sem baixar dados do órgão ambiental, sem chave e sem custo:

```bash
pnpm install
AGUAS_NO_TSA=1 scripts/nightly.sh synthetic   # contrato, auditoria, revisão simulada, dia selado, site
pnpm --filter @aguas/observatorio dev         # http://localhost:3002
```

Precisa de Node 22.18 ou mais novo, pnpm, Python 3.13 com numpy e OpenSSL. Cada parte tem o seu README: [`pipeline/`](pipeline/README.md), [`packages/proof/`](packages/proof/README.md), [`packages/oversight/`](packages/oversight/README.md) e [`apps/observatorio/`](apps/observatorio/README.md).

## Rodar o protótipo

Veja [`DEVELOPING.md`](DEVELOPING.md). Partes dele ainda descrevem uma versão anterior dos contratos.

## Como ajudar

- **Se você trabalha com saúde ambiental, engenharia sanitária ou oceanografia:** leia o método quando estiver pronto e me diga o que está errado.
- **Se você trabalha em um órgão público que produz ou usa esses dados:** quero mostrar o trabalho a você antes de qualquer outra pessoa.
- **Se você desenvolve software:** issues e pull requests são bem-vindos. Veja [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Quem está por trás

Por enquanto sou só eu, Marcelo Ceccon.

Não estou aqui para ganhar dinheiro. Estou aqui para tornar isso real.

[Minha história completa](who-br.md)

---

A água é de todos. Começa em Floripa.
