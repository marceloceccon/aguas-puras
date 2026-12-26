# AguasPuras
### Clean water. Open data. Starts in Floripa.
[Versão em português](README-br.md) · [Developing](DEVELOPING.md) · [Security](SECURITY.md)

---

> **Correction, 26 December 2026.** In April 2026 I published here, in two days, the prototype of a blockchain registry for water samples. The text around it described plans as if they were facts: a foundation, a laboratory, partners, results. I have removed what did not exist. When I went to measure the data, I found that the State has collected and published these samples since 2003. Proof was not missing. Reading was. The project has changed to that.
>
> What was removed, and why, is listed [below](#what-was-removed-on-26-december-2026). The Git history is intact.

## Status: what exists and what does not

**Exists, in this repository.** A prototype, written mostly on 17 and 18 April 2026, that runs on a developer's machine:

| Part | What it is |
|---|---|
| Contracts | Two Solidity 0.8.24 contracts. `WaterSampleRegistry`: a laboratory publishes a sample and a second person reviews it, with the separation of duties enforced by OpenZeppelin `AccessControl`. `FieldAgentRegistry`: collectors register with personal data encrypted to a data owner's key. Foundry unit, fuzz and invariant tests. |
| Capture app | A Next.js 15 phone app for collectors: photo, GPS, form, and a signed envelope sent to a laboratory inbox. |
| Dashboard and lab tools | A Next.js 15 site: map, charts, sample pages, and wallet-gated pages to publish, review and write studies. |
| Indexer | A Ponder 0.9 workspace that indexes the two contracts. |
| Shared package | The ABIs, types and codec that both apps use. |
| CI | GitHub Actions runs the contract tests, the type checks, three Vitest suites and the dashboard build on every push and pull request to `main`. |

**Does not exist.**

- No deployment. The contracts are on no network and no site is hosted.
- No samples. Nothing has been collected, analysed or published by this project.
- No foundation, no CNPJ, no laboratory, no equipment, no staff.
- No signed partnership with any person, company, university or public body.
- No model. There is no machine-learning code in this repository.
- No external audit.

**Known gaps in the prototype**, found by reading the code against its own documentation:

- Nothing calls the Ethereum Attestation Service. The "attestation UID" is a hash computed in the browser.
- The contract does not store sampling time or coordinates, so a published sample cannot appear on the dashboard map.
- The collector's signature is checked only off-chain, and the signed envelope is deleted when the laboratory publishes.
- The laboratory inbox does not check that the readings it stores are the ones the collector signed.
- One role can replace a sample's readings after it has been reviewed.
- The photo of each sample carries the collector's name and exact coordinates, and registration asks for a CPF.

These are reasons not to deploy it as it stands. They are also part of why the direction changed.

## What changed

The state environment agency, IMA-SC, publishes its bathing-water results for Florianópolis back to 2003, sample by sample, with the laboratory count, at [balneabilidade.ima.sc.gov.br](https://balneabilidade.ima.sc.gov.br/). The measurements this project set out to create already exist in public. What is hard is reading them: seeing 24 years of one sampling point at a glance, knowing how old the latest sample is, understanding what the official status says and what it does not.

So the project turns around. The next version is a public observatory of that record:

1. **The record, made legible.** A 3D scene and a plain 2D view of Florianópolis in which every mark is a published sample that can be traced to its source row. The official status always comes first.
2. **An audit before a forecast.** What the record can show about change over time and about where sampling effort pays, read by a scientist before it is stated in public.
3. **Forecasting as an honest experiment.** Forecasts sealed in advance, scored in public after the fact against simple rules, and shown ahead of time only if they earn it over a full season.
4. **AI as a measured reviewer.** A model that can block or downgrade a finding, never write one, and whose own error rate is published.
5. **A ledger as a notary, nothing more.** One fingerprint a day, so that anyone can check that data and forecasts were not changed afterwards. No per-sample contracts, no wallets for volunteers, no personal data on a public ledger.
6. **Own sampling, later and small.** Independent samples on the days the official programme rarely covers, analysed by an accredited laboratory, in step with the agency.

The agency and independent scientists will see this work before it is public. Nothing here replaces the official classification.

The contracts, the indexer and the capture app stay in the repository as a prototype. They are not the product.

## What was removed on 26 December 2026

- An example study that reported readings nobody had measured.
- Three mock-up screenshots that showed invented samples.
- The names of people and organisations, because no agreement with any of them is signed.
- Statements about the causes of pollution at named places, for which I have no evidence.
- Projected benefits, returns and case counts that had no source.
- The description of a foundation, a laboratory, a DAO, a treasury and a custody arrangement as if they existed.
- A dated plan for 2026 that did not happen.

## Standards this work refers to

- [CONAMA Resolution 274/2000](https://conama.mma.gov.br/?option=com_sisconama&task=arquivo.download&id=272), which sets the criteria for bathing water in Brazil.
- Portaria GM/MS 888/2021, which sets the standard for drinking water.

## Run the prototype

See [`DEVELOPING.md`](DEVELOPING.md). Parts of it still describe an earlier version of the contracts.

## How to help

- **If you work in environmental health, sanitary engineering or oceanography:** read the method when it is ready and tell me what is wrong with it.
- **If you work at a public body that produces or uses this data:** I would like to show you the work before anyone else sees it.
- **If you build software:** issues and pull requests are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Who is behind this

Right now it is just me, Marcelo Ceccon.

I'm not here to make money. I'm here to make this real.

[My full story](who-en.md)

---

Water belongs to everyone. Starts in Floripa.
