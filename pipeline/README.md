# pipeline

Python, standard library plus numpy. Reads the state agency's public export
and produces everything the observatory shows.

```
python3 -m aguas fetch              # download the public exports that are missing
python3 -m aguas build              # data contract -> bundle + proof records, in ../data/real
python3 -m aguas build --synthetic  # the same from the made-up fixture, in ../data/synthetic
python3 -m unittest discover -s tests
```

Run from this folder. The agency's data and everything derived from it stay in
`../data/`, which Git ignores; see `docs/observatorio/DESIGN.md` for why.
`fixtures/synthetic/` is invented data in the layout of the source, so tests
and CI need neither the network nor the real exports. `snapshots/` holds the
SHA-256 of each source file as downloaded on a given day.
