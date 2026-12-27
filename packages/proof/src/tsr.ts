// Reading an RFC 3161 timestamp response without a library.
//
// This reads what a token says: which hash it covers and when it was issued.
// It does NOT check the authority's signature. The command-line verifier does
// that with OpenSSL; the page uses this reader to show that a token refers to
// the manifest on screen, and says plainly that the signature check is the
// command's job.

import { toHex } from "./hash.ts";

type Tlv = { tag: number; start: number; valueStart: number; end: number };

function readTlv(buf: Uint8Array, at: number): Tlv {
  if (at + 2 > buf.length) throw new Error("DER: truncated");
  const tag = buf[at]!;
  if ((tag & 0x1f) === 0x1f) throw new Error("DER: multi-byte tags are not expected here");
  let len = buf[at + 1]!;
  let valueStart = at + 2;
  if (len === 0x80) throw new Error("DER: indefinite length");
  if (len > 0x80) {
    const n = len & 0x7f;
    if (n > 4 || valueStart + n > buf.length) throw new Error("DER: bad length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[valueStart + i]!;
    valueStart += n;
  }
  const end = valueStart + len;
  if (end > buf.length) throw new Error("DER: value runs past the end");
  return { tag, start: at, valueStart, end };
}

function children(buf: Uint8Array, parent: Tlv): Tlv[] {
  const out: Tlv[] = [];
  let at = parent.valueStart;
  while (at < parent.end) {
    const t = readTlv(buf, at);
    out.push(t);
    at = t.end;
  }
  return out;
}

function oid(buf: Uint8Array, t: Tlv): string {
  if (t.tag !== 0x06) throw new Error("DER: expected an object identifier");
  const bytes = buf.subarray(t.valueStart, t.end);
  const first = bytes[0]!;
  const parts = [Math.floor(first / 40), first % 40];
  let v = 0;
  for (let i = 1; i < bytes.length; i++) {
    v = v * 128 + (bytes[i]! & 0x7f);
    if (!(bytes[i]! & 0x80)) {
      parts.push(v);
      v = 0;
    }
  }
  return parts.join(".");
}

const OID_SIGNED_DATA = "1.2.840.113549.1.7.2";
const OID_TST_INFO = "1.2.840.113549.1.9.16.1.4";
export const OID_SHA256 = "2.16.840.1.101.3.4.2.1";

export type TokenInfo = {
  /** PKIStatus: 0 granted, 1 granted with modifications. */
  status: number;
  hashAlgorithm: string;
  /** The hash the authority stamped, in hex. */
  imprint: string;
  /** When, as ISO 8601 UTC. */
  genTime: string;
  serial: string;
  policy: string;
};

function generalizedTime(text: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\.\d+)?Z$/.exec(text);
  if (!m) throw new Error(`DER: unexpected time ${text}`);
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ?? ""}Z`;
}

/** Parse a TimeStampResp (the bytes a timestamp authority returns). */
export function readTimestampResponse(der: Uint8Array): TokenInfo {
  const resp = readTlv(der, 0);
  const [statusInfo, token] = children(der, resp);
  if (!statusInfo || !token) throw new Error("timestamp response holds no token");
  const statusInt = children(der, statusInfo)[0]!;
  const status = der[statusInt.end - 1]!;

  const [contentType, content] = children(der, token);
  if (!contentType || !content || oid(der, contentType) !== OID_SIGNED_DATA) throw new Error("token is not CMS signed data");
  const signedData = children(der, content)[0]!;
  const encap = children(der, signedData)[2]!;
  const [eType, eContent] = children(der, encap);
  if (!eType || !eContent || oid(der, eType) !== OID_TST_INFO) throw new Error("token does not carry a TSTInfo");
  const octets = children(der, eContent)[0]!;
  if (octets.tag !== 0x04) throw new Error("TSTInfo is not a primitive octet string");

  const tst = readTlv(der, octets.valueStart);
  const [, policy, imprintSeq, serial, genTime] = children(der, tst);
  if (!policy || !imprintSeq || !serial || !genTime) throw new Error("TSTInfo is incomplete");
  const [alg, hashed] = children(der, imprintSeq);
  if (!alg || !hashed) throw new Error("message imprint is incomplete");
  return {
    status,
    hashAlgorithm: oid(der, children(der, alg)[0]!),
    imprint: toHex(der.subarray(hashed.valueStart, hashed.end)),
    genTime: generalizedTime(new TextDecoder().decode(der.subarray(genTime.valueStart, genTime.end))),
    serial: toHex(der.subarray(serial.valueStart, serial.end)),
    policy: oid(der, policy)
  };
}
