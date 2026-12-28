import type { HistoryRow, Interval, StormRun } from "./types";
import { isoDay } from "./format";
import { STORM_KP } from "./kp";

export const HOUR = 3_600_000;
export const STEP = 3 * HOUR;

export function parseRows(rows: HistoryRow[]): Interval[] {
  return rows.map((r) => {
    const t = Date.parse(r.time_utc);
    return {
      t,
      kp: r.kp,
      wind: r.wind_speed_kms,
      bz: r.bz_gsm_nt,
      storm: r.kp >= STORM_KP,
      day: isoDay(t),
    };
  });
}

export interface DayAggregate {
  day: string;
  t: number;
  maxKp: number;
  stormIntervals: number;
  intervals: Interval[];
  missingWind: number;
  missingBz: number;
}

export function dailyAggregates(intervals: Interval[]): Map<string, DayAggregate> {
  const map = new Map<string, DayAggregate>();
  for (const iv of intervals) {
    let d = map.get(iv.day);
    if (!d) {
      d = { day: iv.day, t: Date.parse(`${iv.day}T00:00:00Z`), maxKp: 0, stormIntervals: 0, intervals: [], missingWind: 0, missingBz: 0 };
      map.set(iv.day, d);
    }
    d.intervals.push(iv);
    d.maxKp = Math.max(d.maxKp, iv.kp);
    if (iv.storm) d.stormIntervals++;
    if (iv.wind === null) d.missingWind++;
    if (iv.bz === null) d.missingBz++;
  }
  return map;
}

export const runKey = (run: StormRun) => run.start_utc;
export const runStart = (run: StormRun) => Date.parse(run.start_utc);
export const runEnd = (run: StormRun) => Date.parse(run.end_exclusive_utc);

/** Index of the first interval with t >= ms (intervals are sorted). */
export function lowerBound(intervals: Interval[], ms: number): number {
  let lo = 0;
  let hi = intervals.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (intervals[mid].t < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function sliceTime(intervals: Interval[], fromMs: number, toMs: number): Interval[] {
  return intervals.slice(lowerBound(intervals, fromMs), lowerBound(intervals, toMs));
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface RunStats {
  rows: Interval[];
  medianWind: number | null;
  maxWind: number | null;
  minBz: number | null;
  medianBz: number | null;
  missingWind: number;
  missingBz: number;
}

export function runStats(run: StormRun, all: Interval[]): RunStats {
  const rows = sliceTime(all, runStart(run), runEnd(run));
  const winds = rows.map((r) => r.wind).filter((v): v is number => v !== null);
  const bzs = rows.map((r) => r.bz).filter((v): v is number => v !== null);
  return {
    rows,
    medianWind: median(winds),
    maxWind: winds.length ? Math.max(...winds) : null,
    minBz: bzs.length ? Math.min(...bzs) : null,
    medianBz: median(bzs),
    missingWind: rows.length - winds.length,
    missingBz: rows.length - bzs.length,
  };
}

/** Month keys in the study, in order. */
export const STUDY_MONTHS = [
  "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04",
  "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10",
];

export function lastDayOfMonth(key: string): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

/** Seeded PRNG so visuals are deterministic (and pure during render). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
