// Canonical JSON for proof records.
//
// A record must hash to the same bytes in Python, in Node and in a browser.
// The rule that makes this easy is a restriction, not cleverness: a record may
// hold strings, integers, booleans, null, arrays and objects, and nothing
// else. With no floats there is no number formatting to disagree about.
//
// The byte form is the JSON Canonicalization Scheme (RFC 8785) restricted to
// that subset: object keys sorted by UTF-16 code unit, no whitespace, strings
// escaped the way ECMAScript's JSON.stringify escapes them, UTF-8 output.

import { utf8 } from "./hash.ts";

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0; // UTF-16 code units, as RFC 8785 requires
}

export function canonicalString(value: Json, path = "$"): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "string":
      if (LONE_SURROGATE.test(value)) throw new Error(`${path}: string holds a lone surrogate`);
      return JSON.stringify(value);
    case "number":
      if (!Number.isSafeInteger(value)) throw new Error(`${path}: ${value} is not a safe integer; records hold no floats`);
      return Object.is(value, -0) ? "0" : String(value);
    case "object": {
      if (Array.isArray(value)) {
        return "[" + value.map((v, i) => canonicalString(v, `${path}[${i}]`)).join(",") + "]";
      }
      const keys = Object.keys(value).sort(compareKeys);
      const parts: string[] = [];
      for (const k of keys) {
        const v = (value as { [key: string]: Json | undefined })[k];
        if (v === undefined) throw new Error(`${path}.${k}: undefined is not JSON`);
        parts.push(JSON.stringify(k) + ":" + canonicalString(v, `${path}.${k}`));
      }
      return "{" + parts.join(",") + "}";
    }
    default:
      throw new Error(`${path}: ${typeof value} is not JSON`);
  }
}

export function canonicalBytes(value: Json): Uint8Array {
  return utf8(canonicalString(value));
}
