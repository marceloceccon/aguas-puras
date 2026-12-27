// Week arithmetic shared by the page and the scene. Week 0 starts on the
// Monday named in meta.week0; the pipeline uses the same rule.

import { dayUtc } from "./format.ts";

export function weekStartDay(week0: string, week: number): string {
  return new Date(dayUtc(week0) + week * 7 * 86_400_000).toISOString().slice(0, 10);
}

export function weekOfDay(week0: string, day: string): number {
  return Math.floor((dayUtc(day) - dayUtc(week0)) / (7 * 86_400_000));
}

/** Weeks in which a laboratory period starts (inferred from the values; to be confirmed by the agency). */
export const ERA_STARTS = ["2011-10-01", "2013-11-01"];

/** Unpack one byte of grid.bin. */
export function gridCell(b: number): { cls: number; status: number; censored: boolean; era: number; several: boolean } {
  return { cls: b & 3, status: (b >> 2) & 3, censored: (b & 16) !== 0, era: (b >> 5) & 3, several: (b & 128) !== 0 };
}

/** Unpack one byte of state.bin: the status in force that week and the age, in weeks, of the sample behind it. */
export function stateCell(b: number): { status: number; age: number } {
  return { status: b & 3, age: b >> 2 };
}

/** A status is shown as current only while the sample behind it is recent.
 *  Off-season sampling is monthly, so a gap of up to eight weeks is normal;
 *  beyond that the point is shown as having no recent sample, because the
 *  agency's own bulletin no longer counts it either. */
export const STALE_WEEKS = 8;
