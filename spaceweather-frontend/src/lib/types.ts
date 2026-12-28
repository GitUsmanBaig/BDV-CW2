// Shapes returned by the FastAPI backend (main.py). Keep in step with the API.

export interface HistoryRow {
  time_utc: string;
  kp: number;
  kp_status: string;
  wind_speed_kms: number | null;
  bz_gsm_nt: number | null;
  wind_valid_hours: number;
  bz_valid_hours: number;
  hours_in_bin: number;
  unique_hours: number;
  storm_level: boolean;
}

export interface StormRun {
  start_utc: string;
  end_exclusive_utc: string;
  intervals: number;
  observed_hours: number;
  peak_kp: number;
  boundary_note: string;
}

export interface MonthlyRate {
  month: string; // YYYY-MM
  intervals: number;
  storm_intervals: number;
  storm_pct: number;
  peak_kp: number;
}

export interface HistogramBin {
  bin: string;
  count: number;
}

export interface Quartiles {
  n: number;
  median: number | null;
  q1: number | null;
  q3: number | null;
}

export interface ContextGroup {
  group: string; // "Below 5" | "Kp >= 5"
  intervals: number;
  wind: Quartiles;
  bz: Quartiles;
}

export interface HistorySummary {
  intervals: number;
  valid_kp: number;
  peak_kp: number;
  median_kp: number;
  storm_intervals: number;
  storm_pct: number;
  observed_storm_hours: number;
  run_count: number;
  longest_run_hours: number;
  wind_complete: number;
  bz_complete: number;
  both_complete: number;
}

export interface HistoryResponse {
  selection: { start: string; end: string; timezone: string; end_date_inclusive: boolean };
  summary: HistorySummary;
  rows: HistoryRow[];
  monthly: MonthlyRate[];
  histogram: HistogramBin[];
  runs: StormRun[];
  context: ContextGroup[];
}

export type LiveState = "current" | "stale" | "cached_after_error" | "unavailable";

export interface LiveRow {
  time_utc: string;
  kp_estimate: number | null;
}

export interface LiveResponse {
  source: string;
  checked_at_utc: string | null;
  generated_at_utc: string;
  refresh_seconds: number;
  stale_after_seconds: number;
  error: string | null;
  cache_scope: string;
  state: LiveState;
  latest: { time_utc: string; kp_estimate: number } | null;
  rows: LiveRow[];
  retrieved_at_utc: string | null;
  is_stale: boolean;
  cleaning?: {
    raw_rows: number;
    exact_duplicates_removed: number;
    invalid_or_future_timestamp_rows: number;
    conflicting_timestamp_rows: number;
    retained_rows: number;
    invalid_or_missing_kp: number;
    valid_estimates: number;
  };
  latest_record_utc?: string;
  latest_record_missing?: boolean;
  age_seconds?: number;
  summary?: { count: number; minimum: number; maximum: number; mean: number };
  histogram?: HistogramBin[];
}

export interface AuroraHemisphere {
  max_percent: number;
  /** Lowest absolute latitude where the chance reaches `reach_percent`; null if nowhere. */
  equatorward_lat_at_reach_percent: number | null;
}

export interface AuroraGrid {
  width: number; // 360 (longitude 0..359)
  height: number; // 181 (latitude -90..90)
  lon_start: number;
  lat_start: number;
  step_deg: number;
  order: string;
  units: string;
  /** Row-major by latitude; percent chance of visible aurora, null where the cell was invalid. */
  values: (number | null)[];
}

/** NOAA OVATION aurora map: a short-range model forecast, not an observation. */
export interface AuroraResponse {
  source: string;
  model: string;
  checked_at_utc: string | null;
  generated_at_utc: string;
  refresh_seconds: number;
  stale_after_seconds: number;
  error: string | null;
  cache_scope: string;
  state: LiveState;
  observation_time_utc: string | null;
  forecast_time_utc: string | null;
  retrieved_at_utc: string | null;
  is_stale: boolean;
  grid: AuroraGrid | null;
  summary: { max_percent: number; reach_percent: number; north: AuroraHemisphere; south: AuroraHemisphere } | null;
  lead_minutes?: number;
  age_seconds?: number;
  cleaning?: {
    raw_cells: number;
    invalid_cells: number;
    exact_duplicates_removed: number;
    conflicting_cell_rows: number;
    valid_cells: number;
    missing_cells: number;
  };
}

export interface QualityReport {
  source_workbook: string;
  source_workbook_sha256: string;
  csv_sha256: string;
  prepared_at_utc: string;
  study_start_utc: string;
  study_end_exclusive_utc: string;
  rows: number;
  duplicate_timestamps: number;
  off_grid_timestamps: number;
  unmatched_nasa_intervals: number;
  missing_kp: number;
  missing_wind_means: number;
  missing_bz_means: number;
  status_counts: Record<string, number>;
  rules: string[];
  sources: { name: string; url: string }[];
}

export type ModelSplit = "test" | "validation";

export interface StormScores {
  alert_level: number;
  hits: number;
  misses: number;
  false_alarms: number;
  correct_quiet: number;
  storm_starts: number;
  storm_starts_caught: number;
  critical_success_index: number | null;
}

/** 95% range for an RMSE difference; negative means the first model has the lower error. */
export interface RmseDifference {
  difference: number;
  low: number;
  high: number;
}

export interface ModelScore {
  mae: number;
  rmse: number;
  complete_inputs: { mae: number; rmse: number };
  storm_at_kp5: StormScores;
  storm_alert?: StormScores; // absent for persistence
  rmse_vs_persistence: RmseDifference | null; // null for persistence
}

export interface ModelPeriod {
  first_target_utc: string;
  last_target_utc: string;
  predictions: number;
  storm_intervals: number;
  missing_wind_or_bz: number;
}

/** Saved output of the backend's train_model.py. */
export interface ModelMetrics {
  question: string;
  selected_model: string;
  alert_level: number;
  storm_level: number;
  models: Record<string, { label: string; trained_on: string }>;
  stage1: { trained_on: { first_target_utc: string; last_target_utc: string; rows: number; storm_intervals: number } };
  development: ModelPeriod;
  validation: ModelPeriod & { scores: Record<string, ModelScore> };
  test: ModelPeriod & { scores: Record<string, ModelScore> };
  solar_wind_gain_validation: RmseDifference;
  solar_wind_gain_test: RmseDifference;
  trained_at_utc: string;
  limitations: string[];
}

export interface BacktestRow {
  time_utc: string; // start of the predicted interval
  split: ModelSplit;
  actual: number;
  persistence: number;
  predicted: number;
  kp_history_only: number;
  inputs_complete: boolean;
}

export interface BacktestResponse {
  split: ModelSplit | "all";
  model: string;
  alert_level: number;
  storm_level: number;
  count: number;
  rows: BacktestRow[];
}

/** State shared by each part of the live outlook; `unavailable` parts carry no values. */
export interface OutlookPart {
  state: LiveState;
  error: string | null;
  retrieved_at_utc: string | null;
}

export interface OutlookPrediction extends OutlookPart {
  target_start_utc?: string;
  target_end_utc?: string;
  predicted?: number;
  alert?: boolean;
  alert_level?: number;
  /** What happened after the most similar past predictions; low and high hold 8 in 10 of them. */
  similar?: { count: number; low: number; high: number; storms: number };
  inputs?: {
    period_start_utc: string;
    kp: number | null;
    wind_speed_kms: number | null;
    bz_gsm_nt: number | null;
    kp_27_days_earlier: number | null;
    solar_wind_complete: boolean;
  };
}

export interface OutlookMonth {
  month: string; // YYYY-MM
  expected: number;
  low: number;
  high: number;
  years_with_a_storm: number;
  history: { year: number; days: number }[];
}

export interface SkillLead {
  label: string;
  hours: number;
  better_than_average_pct: number;
  storm_periods: number;
  storm_periods_flagged: number;
}

/** Our model on live data, NOAA's own forecasts and a monthly estimate. Nothing is stored. */
export interface OutlookResponse {
  generated_at_utc: string;
  refresh_seconds: number;
  storm_level: number;
  prediction: OutlookPrediction;
  recent: { time_utc: string; kp: number | null; recalculated: number | null }[];
  noaa_3day: OutlookPart & { rows: { time_utc: string; kp: number }[] };
  noaa_27day: OutlookPart & { issued_utc: string | null; days: { date: string; kp: number; a_index: number }[] };
  monthly: {
    first_month: string;
    last_month: string;
    check: { estimates: number; first_month: string; mean_error_days: number; mean_error_days_usual: number; inside_range: number };
    months: OutlookMonth[];
  };
  skill: { trained_on: string; tested_on: string; alert_level: number; leads: SkillLead[] };
  solar_wind: OutlookPart;
}

/** A parsed three-hour interval used throughout the UI. */
export interface Interval {
  t: number; // start, epoch ms (UTC)
  kp: number;
  wind: number | null;
  bz: number | null;
  storm: boolean;
  day: string; // YYYY-MM-DD (UTC)
}

export interface DateRange {
  start: string; // YYYY-MM-DD inclusive
  end: string; // YYYY-MM-DD inclusive
}
