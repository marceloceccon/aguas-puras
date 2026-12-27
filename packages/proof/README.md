# @aguas/proof

Canonical records, Merkle trees, chained day manifests and timestamp tokens,
with one verifier for the command line and for the page.

## What it proves, and what it does not

| Claim | What supports it | State |
|---|---|---|
| A record is part of a day's log | An inclusion proof from the record to the day's manifest | Built |
| A day's log was not written later than it says | An RFC 3161 timestamp token over the manifest hash, signature checked with OpenSSL | Built |
| Days were not rewritten | Each manifest names the hash of the one before | Built |
| Only one set of forecasts was written | One identified writer publishing each day's chain head where anyone can list it | **Not built.** A timestamp cannot show this: twenty sets can be stamped and one shown. |

Until the last row is on, the only claim made is "not backdated".

## How a record becomes a root

1. A record is a JSON object holding strings, integers, booleans, null, arrays
   and objects. **No floats**, so every language produces the same bytes.
2. Its byte form is canonical JSON (RFC 8785 restricted to that subset): keys
   sorted, no whitespace, UTF-8.
3. Its leaf is `SHA-256(0x00 ‖ type byte ‖ canonical JSON)`. Type bytes:
   snapshot `01`, sample `02`, forecast `03`, review `04`.
4. A day has one tree per type, built as in Certificate Transparency
   (RFC 6962): inner nodes are `SHA-256(0x01 ‖ left ‖ right)`, and an odd node
   is promoted, never duplicated. Leaves are sorted by the bytes hashed, so the
   root depends on the set of records and not on their order in a file.
5. The day manifest holds the four roots and counts, the day, a sequence
   number, the code commit and the hash of the previous manifest. It is written
   in canonical form, so `sha256sum manifest.json` prints the manifest hash.
6. That hash, and nothing else, is sent to timestamp authorities.

## Commands

```bash
# close a day (asks two authorities for a token and verifies both)
node src/cli.ts seal --records ../../data/synthetic/records --log ../../data/synthetic/proof \
  --day 2026-12-26 --kind synthetic

# check the whole log: chain, trees rebuilt from records, token signatures
node src/cli.ts verify --log ../../data/synthetic/proof --records ../../data/synthetic/records

# prove one row, then check the proof as a stranger would
node src/cli.ts prove --log LOG --records RECORDS --day 2026-12-26 --type sample \
  --match '{"src":"historico_exemplo_2010.csv#L87"}' --out proof.json
node src/cli.ts check --log LOG --proof proof.json
```

Node 22.18 or later runs the TypeScript sources directly. `seal` and `verify`
need `openssl` on the path; `check` does not.

## Timestamp authorities

| Name | Trust anchor |
|---|---|
| `freetsa` | The Free TSA root, pinned in `tsa/freetsa-cacert.pem` (SHA-256 fingerprint `A6:37:9E:7C:EC:C0:5F:AA:3C:BF:07:60:13:D7:45:E3:27:BB:BA:A3:8C:0B:9A:F2:24:69:D4:70:1D:18:AA:BC`, as served on 26 December 2026) |
| `digicert` | The operating system's certificate store |
| `sectigo` | The operating system's certificate store |

A day counts as anchored when at least one token verifies. `verify` fails on a
day that has no token; `--allow-unanchored` states it as a note instead, for a
run that is offline on purpose (CI on the invented fixture). The default asks
two authorities so that one being down does not leave a day without a token.

## In the page

`src/index.ts` exports only code that runs in a browser. The page rebuilds a
record's leaf, walks its path to the root, compares the root with the manifest
and the manifest hash with the hash inside the token. It reads the token; it
does not check the authority's signature. That check is the command's job, and
the page says so.
