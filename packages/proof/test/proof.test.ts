import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildTree, canonicalString, chainProblems, checkInclusion, fromHex, inclusionPath, leafHash, manifestHash,
  merkleRoot, proveRecord, recordLeaf, toHex, verifyInclusion, type Manifest, type ProofRecord
} from "../src/index.ts";
import { prove, readRecords, seal, verifyLog } from "../src/node/log.ts";

const FIX = new URL("./fixtures/", import.meta.url).pathname;

describe("canonical JSON", () => {
  it("sorts keys, drops whitespace and keeps non-ASCII text as UTF-8", () => {
    expect(canonicalString({ b: 1, a: "é", c: [true, null, -3] })).toBe('{"a":"é","b":1,"c":[true,null,-3]}');
  });
  it("escapes control characters the way JSON.stringify does", () => {
    expect(canonicalString({ t: "a\n\"b\"\u0001" })).toBe('{"t":"a\\n\\"b\\"\\u0001"}');
  });
  it("refuses floats, unsafe integers and lone surrogates", () => {
    expect(() => canonicalString({ p: 0.5 })).toThrow(/no floats/);
    expect(() => canonicalString({ p: 2 ** 53 })).toThrow(/safe integer/);
    expect(() => canonicalString({ p: "\ud800" })).toThrow(/surrogate/);
  });
  it("reproduces, byte for byte, the lines the Python pipeline writes", () => {
    const lines = readFileSync(join(FIX, "sample.jsonl"), "utf8").split("\n").filter(Boolean);
    expect(lines.length).toBe(40);
    for (const line of lines) expect(canonicalString(JSON.parse(line))).toBe(line);
  });
});

describe("Merkle tree (RFC 6962)", () => {
  // The reference vectors of the Certificate Transparency implementation.
  const inputs = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"];
  const roots = [
    "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d",
    "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
    "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77",
    "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
    "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4",
    "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
    "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c",
    "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328"
  ];
  const leaves = inputs.map((h) => leafHash(fromHex(h)));

  it("matches the reference roots for 1 to 8 leaves", () => {
    roots.forEach((root, i) => expect(toHex(merkleRoot(leaves.slice(0, i + 1)))).toBe(root));
  });
  it("hashes the empty tree as the empty string", () => {
    expect(toHex(merkleRoot([]))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("proves and verifies every leaf of every size", () => {
    for (let n = 1; n <= 8; n++) {
      const part = leaves.slice(0, n);
      const root = merkleRoot(part);
      for (let i = 0; i < n; i++) {
        const path = inclusionPath(part, i);
        expect(verifyInclusion(part[i]!, i, n, path, root)).toBe(true);
        expect(verifyInclusion(part[i]!, (i + 1) % n, n, path, root)).toBe(n === 1);
        // A path that is too short or too long never reaches the root.
        if (path.length) expect(verifyInclusion(part[i]!, i, n, path.slice(1), root)).toBe(false);
        expect(verifyInclusion(part[i]!, i, n, [...path, root], root)).toBe(false);
      }
    }
  });
  it("gives different roots to a list and to the same list with its last leaf repeated", () => {
    expect(toHex(merkleRoot(leaves.slice(0, 3)))).not.toBe(toHex(merkleRoot([...leaves.slice(0, 3), leaves[2]!])));
  });
});

describe("records and trees", () => {
  const records = readRecords(join(FIX, "sample.jsonl"));
  it("does not depend on the order of the records in the file", () => {
    expect(buildTree("sample", [...records].reverse()).root).toBe(buildTree("sample", records).root);
  });
  it("separates trees by type", () => {
    const r = records[0]!;
    expect(toHex(recordLeaf(r))).not.toBe(toHex(recordLeaf({ ...r, type: "forecast" })));
    expect(() => buildTree("forecast", records)).toThrow(/sample in the forecast tree/);
    expect(() => recordLeaf({ ...r, type: "other" })).toThrow(/unknown record type/);
  });
  it("changes the root when one character of one record changes", () => {
    const edited = records.map((r, i) => (i === 7 ? { ...r, raw: String(r.raw) + "0" } : r));
    expect(buildTree("sample", edited).root).not.toBe(buildTree("sample", records).root);
  });
});

function fixtureRecords(dir: string, extra: ProofRecord[] = []): void {
  writeFileSync(join(dir, "sample.jsonl"), readFileSync(join(FIX, "sample.jsonl")));
  writeFileSync(join(dir, "snapshot.jsonl"), readFileSync(join(FIX, "snapshot.jsonl")));
  writeFileSync(join(dir, "forecast.jsonl"), extra.map((r) => canonicalString(r) + "\n").join(""));
}

const FORECAST: ProofRecord = { type: "forecast", point: "01-praia-ficticia-do-norte", target: "2026-12-28", issued: "2026-12-26T20:00Z", model: "sha256:00", inputs: "sha256:11", p800_pm: 212, p2000_pm: 90 };

describe("the log on disk", () => {
  it("seals two days into a chain and verifies it without a timestamp", async () => {
    const records = mkdtempSync(join(tmpdir(), "aguas-rec-"));
    const log = mkdtempSync(join(tmpdir(), "aguas-log-"));
    fixtureRecords(records);
    const day1 = await seal({ recordsDir: records, logDir: log, day: "2026-12-26", kind: "synthetic", createdAt: "2026-12-26T20:00:00Z", code: "test" });
    expect(day1.manifest.seq).toBe(0);
    expect(day1.manifest.prev).toBeNull();
    expect(day1.manifest.trees.sample.n).toBe(40);

    fixtureRecords(records, [FORECAST]);
    const day2 = await seal({ recordsDir: records, logDir: log, day: "2026-12-27", kind: "synthetic", createdAt: "2026-12-27T20:00:00Z", code: "test" });
    expect(day2.manifest.prev).toBe(day1.hash);
    expect(chainProblems([day1.manifest, day2.manifest])).toEqual([]);

    const steps = verifyLog({ logDir: log, recordsDir: records, tokens: false });
    const failed = steps.filter((s) => !s.ok).map((s) => s.name);
    // Unanchored days are reported as such, and nothing else may fail.
    expect(failed).toEqual(["2026-12-26 timestamp", "2026-12-27 timestamp"]);
    // A run that is offline on purpose may accept that, and the report still says so.
    const offline = verifyLog({ logDir: log, recordsDir: records, tokens: false, allowUnanchored: true });
    expect(offline.every((s) => s.ok)).toBe(true);
    expect(offline.filter((s) => /NOT anchored/.test(s.detail)).length).toBe(2);

    const again = await seal({ recordsDir: records, logDir: log, day: "2026-12-27", kind: "synthetic" });
    expect(again.already).toBe(true);
    await expect(seal({ recordsDir: records, logDir: log, day: "2026-12-26", kind: "synthetic" })).rejects.toThrow(/cannot be rewritten/);
    fixtureRecords(records, [{ ...FORECAST, p800_pm: 900 }]);
    await expect(seal({ recordsDir: records, logDir: log, day: "2026-12-27", kind: "synthetic" })).rejects.toThrow(/cannot be rewritten/);
    await expect(seal({ recordsDir: records, logDir: log, day: "2026-12-28", kind: "real" })).rejects.toThrow(/refusing to add real/);
  });

  it("proves one sample row and one forecast, and rejects an edited record", async () => {
    const records = mkdtempSync(join(tmpdir(), "aguas-rec-"));
    const log = mkdtempSync(join(tmpdir(), "aguas-log-"));
    fixtureRecords(records, [FORECAST]);
    const { manifest } = await seal({ recordsDir: records, logDir: log, day: "2026-12-26", kind: "synthetic", code: "test" });

    const row = readRecords(join(records, "sample.jsonl"))[5]!;
    const sample = prove({ logDir: log, recordsDir: records, day: "2026-12-26", type: "sample", match: { src: row.src! } });
    expect(checkInclusion(sample, manifest).every((s) => s.ok)).toBe(true);

    const forecast = prove({ logDir: log, recordsDir: records, day: "2026-12-26", type: "forecast", match: { point: FORECAST.point!, target: "2026-12-28" } });
    expect(checkInclusion(forecast, manifest).every((s) => s.ok)).toBe(true);

    const forged = { ...forecast, record: { ...forecast.record, p800_pm: 10 } };
    expect(checkInclusion(forged, manifest).find((s) => s.name === "path")!.ok).toBe(false);
    expect(() => proveRecord({ ...FORECAST, p800_pm: 10 }, [], manifest)).toThrow(/not in the day's tree/);
  });

  it("detects a manifest edited after the fact", async () => {
    const records = mkdtempSync(join(tmpdir(), "aguas-rec-"));
    const log = mkdtempSync(join(tmpdir(), "aguas-log-"));
    fixtureRecords(records);
    await seal({ recordsDir: records, logDir: log, day: "2026-12-26", kind: "synthetic", code: "test" });
    const file = join(log, "days", "2026-12-26", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8")) as Manifest;
    m.trees.sample.n += 1;
    writeFileSync(file, canonicalString(m as never));
    expect(manifestHash(m)).not.toBe(JSON.parse(readFileSync(join(log, "log.json"), "utf8")).days[0].hash);
    const failed = verifyLog({ logDir: log, tokens: false }).filter((s) => !s.ok).map((s) => s.name);
    expect(failed).toContain("2026-12-26 manifest");
    expect(failed).toContain("2026-12-26 sample tree");
  });
});
