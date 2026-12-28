import type { AuroraGrid, AuroraResponse } from "./types";

/**
 * How a cell's chance of aurora becomes brightness on the globe. The globe shader
 * and the legend both read these, so the legend always matches what is drawn.
 * Below FLOOR the model's background noise is not drawn; at FULL and above a
 * cell is fully bright; GAMMA < 1 keeps low chances visible on a dark globe.
 */
export const AURORA_FLOOR = 3;
export const AURORA_FULL = 70;
export const AURORA_GAMMA = 0.6;

export function auroraBrightness(percent: number): number {
  const t = Math.min(1, Math.max(0, (percent - AURORA_FLOOR) / (AURORA_FULL - AURORA_FLOOR)));
  return Math.pow(t, AURORA_GAMMA);
}

/** Percent values as bytes in the backend's row order, ready for a GPU texture. */
export function gridBytes(grid: AuroraGrid): Uint8Array {
  const out = new Uint8Array(grid.width * grid.height);
  const n = Math.min(out.length, grid.values.length);
  for (let i = 0; i < n; i++) {
    const v = grid.values[i];
    out[i] = v === null ? 0 : Math.round(Math.min(100, Math.max(0, v)));
  }
  return out;
}

export type AuroraKind = "loading" | "current" | "old" | "unavailable";

export interface AuroraStatus {
  kind: AuroraKind;
  reason: string | null;
  observedAt: string | null;
  forecastAt: string | null;
  ageSeconds: number | null;
}

/** Same rules as the live Kp badge: backend state, client-side age, and reachability. */
export function auroraStatus(data: AuroraResponse | undefined, fetchFailed: boolean, now: number): AuroraStatus {
  const none = { observedAt: null, forecastAt: null, ageSeconds: null };
  if (!data) {
    return fetchFailed ? { kind: "unavailable", reason: "The backend could not be reached.", ...none } : { kind: "loading", reason: null, ...none };
  }
  if (data.state === "unavailable" || !data.grid || !data.observation_time_utc) {
    return { kind: "unavailable", reason: data.error ?? "NOAA has not supplied a valid aurora map.", ...none };
  }
  const ageSeconds = now > 0 ? Math.max(0, (now - Date.parse(data.observation_time_utc)) / 1000) : data.age_seconds ?? null;
  const tooOld = ageSeconds !== null && ageSeconds > data.stale_after_seconds;
  let reason: string | null = null;
  if (data.state === "cached_after_error") reason = "NOAA's aurora map could not be refreshed. Showing the last good map.";
  else if (fetchFailed) reason = "The backend stopped responding. Showing the last map received.";
  else if (data.state === "stale" || tooOld) reason = `The aurora map is more than ${Math.round(data.stale_after_seconds / 60)} minutes old.`;
  const old = data.state !== "current" || tooOld || fetchFailed;
  return {
    kind: old ? "old" : "current",
    reason,
    observedAt: data.observation_time_utc,
    forecastAt: data.forecast_time_utc,
    ageSeconds,
  };
}
