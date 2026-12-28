"use client";

import useSWR from "swr";
import type { AuroraResponse, BacktestResponse, DateRange, HistoryResponse, LiveResponse, ModelMetrics, ModelSplit, OutlookResponse, QualityReport } from "./types";

// Same-origin by default (proxied by next.config.ts rewrites). Set
// NEXT_PUBLIC_API_BASE only if the browser should call the backend directly.
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "").replace(/\/+$/, "");

export const STUDY: DateRange = { start: "2025-11-01", end: "2026-10-31" };
export const STUDY_START_MS = Date.parse("2025-11-01T00:00:00Z");
export const STUDY_END_MS = Date.parse("2026-11-01T00:00:00Z"); // exclusive

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function fetchJson<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { cache: "no-store", headers: { Accept: "application/json" } });
  } catch {
    throw new ApiError("The backend could not be reached.", 0);
  }
  if (!response.ok) {
    let detail = `Request failed (HTTP ${response.status}).`;
    try {
      const body = await response.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      /* non-JSON error body: a proxy error usually means the backend is down */
      if (response.status >= 500) detail = "The backend could not be reached.";
    }
    throw new ApiError(detail, response.status);
  }
  return (await response.json()) as T;
}

export const historyPath = (r: DateRange) => `/api/history?start=${r.start}&end=${r.end}`;
export const exportUrl = (r: DateRange) => `${API_BASE}/api/history/export?start=${r.start}&end=${r.end}`;

export function useHistory(range: DateRange) {
  return useSWR<HistoryResponse, ApiError>(historyPath(range), fetchJson, {
    keepPreviousData: true,
    revalidateOnFocus: false,
    shouldRetryOnError: (err) => err.status !== 422,
  });
}

/** Polls roughly every 60 s while the page is open, as the backend README asks. */
export function useLive() {
  return useSWR<LiveResponse, ApiError>("/api/live", fetchJson, {
    refreshInterval: 60_000,
    revalidateOnFocus: true,
    dedupingInterval: 15_000,
    keepPreviousData: true,
  });
}

/** NOAA republishes the OVATION map every few minutes; every 2 minutes is plenty. */
export function useAurora() {
  return useSWR<AuroraResponse, ApiError>("/api/aurora", fetchJson, {
    refreshInterval: 120_000,
    revalidateOnFocus: true,
    dedupingInterval: 30_000,
    keepPreviousData: true,
  });
}

/** Model results only change when the model is retrained, so they load once, when first needed. */
export function useModelMetrics(enabled: boolean) {
  return useSWR<ModelMetrics, ApiError>(enabled ? "/api/model/metrics" : null, fetchJson, { revalidateOnFocus: false, revalidateIfStale: false });
}

export function useBacktest(split: ModelSplit, enabled: boolean) {
  return useSWR<BacktestResponse, ApiError>(enabled ? `/api/model/backtest?split=${split}` : null, fetchJson, {
    revalidateOnFocus: false,
    revalidateIfStale: false,
  });
}

/** A prediction covers three hours, so refreshing every 5 minutes is plenty. */
export function useOutlook(enabled: boolean) {
  return useSWR<OutlookResponse, ApiError>(enabled ? "/api/outlook" : null, fetchJson, {
    refreshInterval: 300_000,
    revalidateOnFocus: true,
    dedupingInterval: 60_000,
    keepPreviousData: true,
  });
}

export function useQuality() {
  return useSWR<QualityReport, ApiError>("/api/quality", fetchJson, { revalidateOnFocus: false });
}
