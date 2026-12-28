"use client";

import { useMemo } from "react";
import { useAurora, useLive } from "@/lib/api";
import { useNow } from "@/lib/hooks";
import { liveStatus } from "@/lib/live";
import { auroraStatus, gridBytes } from "@/lib/aurora";

/** Live Kp estimate plus its Live / Old / Unavailable status (SWR shares one request). */
export function useLiveStatus() {
  const { data, error } = useLive();
  const now = useNow();
  return { status: liveStatus(data, !!error, now), data };
}

/** NOAA OVATION aurora map, its status, and the grid as bytes for the globe. */
export function useAuroraMap() {
  const { data, error } = useAurora();
  const now = useNow();
  const status = auroraStatus(data, !!error, now);
  const grid = data?.grid;
  const bytes = useMemo(() => (grid ? gridBytes(grid) : null), [grid]);
  const mode: "forecast" | "illustration" | "loading" = bytes ? "forecast" : status.kind === "loading" ? "loading" : "illustration";
  return { data, status, bytes, mode };
}
