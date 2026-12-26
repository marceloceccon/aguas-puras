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
| CI | O GitHub Actions roda os testes dos contratos, a checagem de tipos, três suítes Vitest e o build do painel a cada push e pull request para a `main`. |

**Não existe.**

- Nenhuma implantação. Os contratos não estão em rede alguma e não há site no ar.
- Nenhuma amostra. Este projeto não coletou, analisou nem publicou nada.
- Nenhuma fundação, CNPJ, laboratório, equipamento ou equipe.
- Nenhuma parceria assinada com pessoa, empresa, universidade ou órgão público.
- Nenhum modelo. Não há código de aprendizado de máquina neste repositório.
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
