// The cost ledger: an append-only file of every call, and two caps that are
// checked BEFORE a call is made.
//
// A call may start only if its worst-case cost still fits under the cap for
// this run and under the cap for the calendar month (UTC). The worst case is
// reserved while the call is in flight, so calls running side by side cannot
// overshoot together. When a cap is reached the caller stops reviewing and
// what is left stays unreviewed: no review, no new finding.
//
// One process writes a ledger at a time. Two processes sharing one file could
// overshoot between them; share a ledger only across runs, not across
// simultaneous runs.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { VerdictUsage } from "./schema.ts";

export interface LedgerEntry {
  schema: 1;
  at: string;
  run: string;
  purpose: string;
  finding_id: string;
  cache_key: string;
  reviewer: string;
  model: string;
  outcome: string;
  usage: VerdictUsage;
  /** Measured cost. Zero when the call failed before any usage was reported. */
  cost_usd_micro: number;
  /**
   * Set when the call failed without reporting usage (a timeout, a dropped
   * connection). It may still have been billed, so the caps count the whole
   * reservation for it.
   */
  unmeasured_usd_micro?: number;
}

export interface Reservation {
  id: number;
  micro: number;
}

export interface LedgerOptions {
  runCapMicro: number;
  monthCapMicro: number;
  run: string;
  now?: () => Date;
}

export type Refusal = { ok: false; cap: "run" | "month"; headroomMicro: number };
export type Granted = { ok: true; reservation: Reservation };

const monthOf = (iso: string): string => iso.slice(0, 7);
const forCaps = (e: LedgerEntry): number => e.cost_usd_micro + (e.unmeasured_usd_micro ?? 0);

export class Ledger {
  readonly path: string;
  readonly run: string;
  readonly runCapMicro: number;
  readonly monthCapMicro: number;
  private readonly now: () => Date;
  private entries: LedgerEntry[] = [];
  private reserved = new Map<number, number>();
  private nextId = 1;

  constructor(path: string, options: LedgerOptions) {
    this.path = path;
    this.run = options.run;
    this.runCapMicro = options.runCapMicro;
    this.monthCapMicro = options.monthCapMicro;
    this.now = options.now ?? (() => new Date());
    if (existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (line.trim()) this.entries.push(JSON.parse(line) as LedgerEntry);
      }
    }
  }

  private inFlight(): number {
    let sum = 0;
    for (const v of this.reserved.values()) sum += v;
    return sum;
  }

  /** Measured spending of this run. */
  runSpentMicro(): number {
    return this.entries.filter((e) => e.run === this.run).reduce((s, e) => s + e.cost_usd_micro, 0);
  }

  /** Measured spending of the current calendar month (UTC), all runs. */
  monthSpentMicro(): number {
    const month = monthOf(this.now().toISOString());
    return this.entries.filter((e) => monthOf(e.at) === month).reduce((s, e) => s + e.cost_usd_micro, 0);
  }

  /** Calls of this run that failed without reporting usage. */
  runUnmeasuredCalls(): number {
    return this.entries.filter((e) => e.run === this.run && e.unmeasured_usd_micro).length;
  }

  runCalls(): number {
    return this.entries.filter((e) => e.run === this.run).length;
  }

  private committed(scope: "run" | "month"): number {
    const month = monthOf(this.now().toISOString());
    const mine = this.entries.filter((e) => (scope === "run" ? e.run === this.run : monthOf(e.at) === month));
    return mine.reduce((s, e) => s + forCaps(e), 0) + this.inFlight();
  }

  /** Ask to make one call that can cost at most `worstMicro`. */
  reserve(worstMicro: number): Granted | Refusal {
    const runHeadroom = this.runCapMicro - this.committed("run");
    if (worstMicro > runHeadroom) return { ok: false, cap: "run", headroomMicro: runHeadroom };
    const monthHeadroom = this.monthCapMicro - this.committed("month");
    if (worstMicro > monthHeadroom) return { ok: false, cap: "month", headroomMicro: monthHeadroom };
    const reservation = { id: this.nextId++, micro: worstMicro };
    this.reserved.set(reservation.id, worstMicro);
    return { ok: true, reservation };
  }

  /** The call finished (or failed): write what it cost and free the reservation. */
  settle(
    reservation: Reservation,
    entry: Omit<LedgerEntry, "schema" | "at" | "run" | "unmeasured_usd_micro">,
    measured: boolean,
  ): LedgerEntry {
    this.reserved.delete(reservation.id);
    const full: LedgerEntry = {
      schema: 1,
      at: this.now().toISOString(),
      run: this.run,
      ...entry,
      ...(measured ? {} : { unmeasured_usd_micro: reservation.micro }),
    };
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, JSON.stringify(full) + "\n");
    this.entries.push(full);
    return full;
  }

  /** The call was never made. */
  release(reservation: Reservation): void {
    this.reserved.delete(reservation.id);
  }
}
