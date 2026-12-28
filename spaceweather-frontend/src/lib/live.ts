import type { LiveResponse } from "./types";

export type LiveKind = "loading" | "live" | "old" | "unavailable";

export interface LiveStatus {
  kind: LiveKind;
  label: string;
  /** Why the reading is not current (shown next to the badge). */
  reason: string | null;
  kp: number | null;
  observedAt: string | null;
  ageSeconds: number | null;
}

/**
 * Combines the backend `state`, the client-side age of the observation and any
 * failure to reach the backend. Missing data never becomes "calm": without a
 * valid estimate, Kp is null and the UI says so.
 */
export function liveStatus(data: LiveResponse | undefined, fetchFailed: boolean, now: number): LiveStatus {
  if (!data) {
    return fetchFailed
      ? { kind: "unavailable", label: "Unavailable", reason: "The backend could not be reached.", kp: null, observedAt: null, ageSeconds: null }
      : { kind: "loading", label: "Connecting", reason: null, kp: null, observedAt: null, ageSeconds: null };
  }
  if (data.state === "unavailable" || !data.latest) {
    return {
      kind: "unavailable",
      label: "Unavailable",
      reason: data.error ?? "NOAA has not supplied a valid estimate.",
      kp: null,
      observedAt: null,
      ageSeconds: null,
    };
  }
  const observedMs = Date.parse(data.latest.time_utc);
  const ageSeconds = now > 0 ? Math.max(0, (now - observedMs) / 1000) : data.age_seconds ?? null;
  const tooOld = ageSeconds !== null && ageSeconds > data.stale_after_seconds;
  let reason: string | null = null;
  if (data.state === "cached_after_error") reason = "NOAA retrieval failed. Showing the last good reading with its original time.";
  else if (fetchFailed) reason = "The backend stopped responding. Showing the last reading received.";
  else if (data.state === "stale" || tooOld) reason = `The newest estimate is more than ${Math.round(data.stale_after_seconds / 60)} minutes old.`;
  const old = data.state !== "current" || tooOld || fetchFailed;
  return {
    kind: old ? "old" : "live",
    label: old ? "Old data" : "Live",
    reason,
    kp: data.latest.kp_estimate,
    observedAt: data.latest.time_utc,
    ageSeconds,
  };
}
