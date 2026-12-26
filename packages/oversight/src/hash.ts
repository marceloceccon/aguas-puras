// Hashing and canonical JSON. Node only (the reviewer never runs in a page).

import { createHash } from "node:crypto";
import { REVIEWER_SYSTEM_PROMPT, REVIEWER_USER_PREFIX } from "./prompt.ts";

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Canonical JSON: keys sorted by UTF-16 code unit, no whitespace, integers
 * only. Python's `json.dumps(obj, sort_keys=True, separators=(",", ":"),
 * ensure_ascii=False)` writes the same bytes for the values allowed here.
 */
export function canonical(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError(`canonical JSON holds integers only, got ${value}`);
    }
    return String(value === 0 ? 0 : value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const v = record[key];
      if (v === undefined) continue;
      parts.push(JSON.stringify(key) + ":" + canonical(v));
    }
    return "{" + parts.join(",") + "}";
  }
  throw new TypeError(`canonical JSON cannot hold a ${typeof value}`);
}

/** The reviewer's identity besides the model: any edit to the prompt changes it. */
export const PROMPT_HASH =
  "sha256:" + sha256Hex(REVIEWER_SYSTEM_PROMPT + REVIEWER_USER_PREFIX);
