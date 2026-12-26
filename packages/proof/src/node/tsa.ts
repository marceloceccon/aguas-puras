// RFC 3161 timestamps through public authorities, checked with OpenSSL.
//
// A timestamp token proves one thing: the hash it covers existed when the
// authority signed it. It supports "not backdated". It does not support "not
// cherry-picked": nothing stops someone from stamping twenty manifests and
// showing one. That second claim needs the chained, enumerable log.
//
// Only a SHA-256 hash is sent to an authority. No data leaves the machine.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SYSTEM_STORE = "/etc/ssl/certs/ca-certificates.crt";

export type Authority = { name: string; url: string; caFile: string; note: string };

/** Authorities are independent of each other. A manifest is anchored when at
 *  least one token verifies; asking two guards against one being down. */
export const AUTHORITIES: Record<string, Authority> = {
  freetsa: {
    name: "freetsa",
    url: "https://freetsa.org/tsr",
    caFile: join(HERE, "..", "..", "tsa", "freetsa-cacert.pem"),
    note: "Free TSA. Its root certificate is pinned in this package."
  },
  digicert: {
    name: "digicert",
    url: "http://timestamp.digicert.com",
    caFile: SYSTEM_STORE,
    note: "DigiCert. Verified against the operating system's certificate store."
  },
  sectigo: {
    name: "sectigo",
    url: "http://timestamp.sectigo.com",
    caFile: SYSTEM_STORE,
    note: "Sectigo. Verified against the operating system's certificate store."
  }
};

function openssl(args: string[]): { ok: boolean; out: string } {
  try {
    const out = execFileSync("openssl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` || e.message };
  }
}

export function opensslAvailable(): boolean {
  return openssl(["version"]).ok;
}

/** Ask an authority to timestamp a SHA-256 hash. Returns the raw response bytes. */
export async function requestToken(hashHex: string, authority: Authority, timeoutMs = 30_000): Promise<Uint8Array> {
  if (!/^[0-9a-f]{64}$/.test(hashHex)) throw new Error("expected a SHA-256 hash in hex");
  const dir = mkdtempSync(join(tmpdir(), "aguas-tsq-"));
  try {
    const query = join(dir, "q.tsq");
    const made = openssl(["ts", "-query", "-digest", hashHex, "-sha256", "-cert", "-out", query]);
    if (!made.ok) throw new Error(`openssl could not build the query: ${made.out.trim()}`);
    const res = await fetch(authority.url, {
      method: "POST",
      headers: { "Content-Type": "application/timestamp-query" },
      body: readFileSync(query),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`${authority.name} answered HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Check a token's signature and that it covers `hashHex`. This is the real check. */
export function verifyToken(tsr: Uint8Array, hashHex: string, authority: Authority): { ok: boolean; detail: string } {
  const dir = mkdtempSync(join(tmpdir(), "aguas-tsr-"));
  try {
    const file = join(dir, "r.tsr");
    writeFileSync(file, tsr);
    const res = openssl(["ts", "-verify", "-digest", hashHex, "-in", file, "-CAfile", authority.caFile]);
    const ok = res.ok && /Verification: OK/.test(res.out);
    const why = res.out.split("\n").filter((l) => /error|FAILED/i.test(l) && !/openssl\.conf\.d/.test(l)).join(" ").trim();
    return { ok, detail: ok ? "openssl ts -verify: OK" : why || "openssl ts -verify failed" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
