"""Space Weather API: verified historical observations and separate NOAA estimates.

Run: python -m uvicorn main:app --reload --port 8000
Prepare a newly saved Power Query export: python main.py --prepare inputs/Historical_Combined.xlsx
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import math
import os
import re
import time
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal

import httpx
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response

from outlook import OutlookService

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
START = "2025-11-01T00:00:00Z"
END = "2026-11-01T00:00:00Z"  # Exclusive upper boundary.
NOAA_URL = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json"
CACHE_SECONDS = 55
STALE_SECONDS = 600
OVATION_URL = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json"
AURORA_CACHE_SECONDS = 55
AURORA_STALE_SECONDS = STALE_SECONDS  # same 10-minute rule; NOAA republishes roughly every 3 minutes
AURORA_W, AURORA_H = 360, 181  # 1-degree cells: longitude 0..359, latitude -90..90
AURORA_MIN_COVERAGE = 0.9
AURORA_REACH_PERCENT = 10
FIELDS = {
    "DateTimeUTC": "time_utc", "Kp": "kp", "KpStatus": "kp_status",
    "WindSpeed_kms": "wind_speed_kms", "BzGSM_nT": "bz_gsm_nt",
    "WindValidHours": "wind_valid_hours", "BzValidHours": "bz_valid_hours",
    "HoursInBin": "hours_in_bin", "UniqueHours": "unique_hours",
}


def now_utc():
    return datetime.now(timezone.utc)


def validate_history(frame, exported=False):
    """Reject broken merges instead of silently dropping rows or shifting dates."""
    if frame.columns.duplicated().any():
        raise ValueError("Duplicate column names.")
    required = set(FIELDS.values() if exported else FIELDS)
    if not required.issubset(frame.columns):
        raise ValueError(f"Missing columns: {sorted(required - set(frame.columns))}")
    out = frame[list(FIELDS.values())].copy() if exported else frame[list(FIELDS)].rename(columns=FIELDS)
    # The Excel values are already UTC; do not convert them through local time.
    out["time_utc"] = pd.to_datetime(out.time_utc, utc=True, errors="raise")
    if out.time_utc.isna().any() or out.time_utc.duplicated().any():
        raise ValueError("Missing or duplicate interval timestamps.")
    out = out.sort_values("time_utc").reset_index(drop=True)
    grid = pd.date_range(START, END, freq="3h", inclusive="left")
    if not pd.DatetimeIndex(out.time_utc).equals(grid):
        raise ValueError("Expected all 2,920 three-hour UTC intervals. Check the merge key and DST shifts.")
    for name in set(FIELDS.values()) - {"time_utc", "kp_status"}:
        out[name] = pd.to_numeric(out[name], errors="raise")
        if not np.isfinite(out[name].dropna().to_numpy(dtype=float)).all():
            raise ValueError(f"Non-finite values in {name}.")
    if out.kp.isna().any() or not out.kp.between(0, 9).all():
        raise ValueError("Historical Kp must be present and between 0 and 9.")
    if out.kp_status.isna().any() or out.kp_status.astype(str).str.strip().eq("").any():
        raise ValueError("Missing GFZ status.")
    for name in ["hours_in_bin", "unique_hours"]:
        if not out[name].eq(3).all():
            raise ValueError("Every NASA interval must contain three distinct hourly rows.")
    for value, count in [("wind_speed_kms", "wind_valid_hours"), ("bz_gsm_nt", "bz_valid_hours")]:
        n = out[count]
        if n.isna().any() or not (n.between(0, 3) & n.mod(1).eq(0)).all():
            raise ValueError(f"Invalid hourly counts in {count}.")
        if not out[value].notna().equals(n.eq(3)):
            raise ValueError(f"{value}: a mean is allowed if and only if all three hours are valid.")
    if not out.wind_speed_kms.dropna().gt(0).all():
        raise ValueError("Non-positive solar-wind speed.")
    if out.wind_speed_kms.eq(9999).any() or out.bz_gsm_nt.eq(999.9).any():
        raise ValueError("Uncleaned NASA fill values.")
    out["storm_level"] = out.kp.ge(5)
    return out


def prepare_workbook(path):
    """Read saved worksheet values; Excel must refresh Power Query before saving."""
    path = Path(path)
    df = validate_history(pd.read_excel(path, sheet_name="Historical_Combined", engine="openpyxl"))
    csv = df.to_csv(index=False, date_format="%Y-%m-%dT%H:%M:%SZ")
    report = {
        "source_workbook": path.name,
        "source_workbook_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "csv_sha256": hashlib.sha256(csv.encode("utf-8")).hexdigest(),
        "prepared_at_utc": now_utc().isoformat(),
        "study_start_utc": START, "study_end_exclusive_utc": END,
        "rows": len(df), "duplicate_timestamps": 0, "off_grid_timestamps": 0,
        "unmatched_nasa_intervals": 0, "missing_kp": int(df.kp.isna().sum()),
        "missing_wind_means": int(df.wind_speed_kms.isna().sum()),
        "missing_bz_means": int(df.bz_gsm_nt.isna().sum()),
        "status_counts": df.kp_status.value_counts().to_dict(),
        "rules": ["UTC interval starts throughout the year; no local-time conversion.",
                  "Every GFZ interval retained by a left outer join.",
                  "NASA means require three distinct hourly rows and three valid values.",
                  "Keep missing measurements null; do not interpolate.",
                  "Kp >= 5 is a storm-level interval, not an independent storm event."],
        "sources": [
            {"name": "GFZ Kp", "url": "https://kp.gfz.de/en/data"},
            {"name": "NASA SPDF OMNI2", "url": "https://omniweb.gsfc.nasa.gov/html/ow_data.html"},
            {"name": "NOAA SWPC", "url": "https://www.swpc.noaa.gov/products/planetary-k-index"},
        ],
    }
    DATA.mkdir(exist_ok=True)
    (DATA / "historical.csv").write_text(csv, encoding="utf-8", newline="")
    (DATA / "quality.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    load_history.cache_clear()
    return report


def quality_report():
    return json.loads((DATA / "quality.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def load_history():
    path = DATA / "historical.csv"
    if hashlib.sha256(path.read_bytes()).hexdigest() != quality_report()["csv_sha256"]:
        raise ValueError("CSV and quality manifest do not match; prepare the workbook again.")
    return validate_history(pd.read_csv(path), exported=True)


@lru_cache(maxsize=1)
def load_model_results():
    """Saved output of train_model.py --final. Refuse results made from a different dataset."""
    metrics = json.loads((DATA / "model_metrics.json").read_text(encoding="utf-8"))
    path = DATA / "model_backtest.csv"
    if metrics["history_csv_sha256"] != quality_report()["csv_sha256"]:
        raise ValueError("Model results were made from a different dataset; run train_model.py --final again.")
    if metrics["backtest_sha256"] != hashlib.sha256(path.read_bytes()).hexdigest():
        raise ValueError("Model metrics and backtest do not match; run train_model.py --final again.")
    return metrics, pd.read_csv(path)


def model_results():
    try:
        return load_model_results()
    except (OSError, ValueError, KeyError) as exc:
        raise HTTPException(status_code=503, detail="Model results are missing or out of date.") from exc


def select_dates(frame, start, end):
    if not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", x) for x in [start, end]):
        raise ValueError("Dates must use YYYY-MM-DD.")
    try:
        a = pd.Timestamp(start, tz="UTC")
        b = pd.Timestamp(end, tz="UTC") + pd.Timedelta(days=1)
    except ValueError as exc:
        raise ValueError("Invalid calendar date.") from exc
    if a >= b:
        raise ValueError("Start date must be on or before end date.")
    if a < pd.Timestamp(START) or b > pd.Timestamp(END):
        raise ValueError("Dates must be within 2025-11-01 to 2026-10-31.")
    return frame.loc[(frame.time_utc >= a) & (frame.time_utc < b)].copy()


def storm_runs(df):
    """Consecutive observed threshold intervals; flag truncation by date filters."""
    df = df.sort_values("time_utc").reset_index(drop=True)
    result, current = [], []

    def finish():
        if current:
            first, last = current[0], current[-1]
            result.append({
                "start_utc": df.loc[first, "time_utc"].isoformat(),
                "end_exclusive_utc": (df.loc[last, "time_utc"] + pd.Timedelta(hours=3)).isoformat(),
                "intervals": len(current), "observed_hours": len(current) * 3,
                "peak_kp": float(df.loc[current, "kp"].max()),
                "boundary_note": "May extend beyond selected dates" if first == 0 or last == len(df)-1 else "Bounded within selection",
            })

    for i, row in df.iterrows():
        active = pd.notna(row.kp) and row.kp >= 5
        consecutive = bool(current) and row.time_utc - df.loc[current[-1], "time_utc"] == pd.Timedelta(hours=3)
        if current and (not active or not consecutive):
            finish()
            current = []
        if active:
            current.append(i)
    finish()
    return result


def histogram(values):
    counts = [0] * 10
    for value in values:
        counts[min(int(math.floor(value)), 9)] += 1
    return [{"bin": f"{i}–<{i+1}" if i < 9 else "9", "count": n} for i, n in enumerate(counts)]


def analyse(df, start, end):
    selected = select_dates(df, start, end)
    runs = storm_runs(selected)
    storms = int(selected.kp.ge(5).sum())
    monthly = []
    for month, part in selected.groupby(selected.time_utc.dt.strftime("%Y-%m"), sort=True):
        s = int(part.kp.ge(5).sum())
        monthly.append({"month": month, "intervals": len(part), "storm_intervals": s,
                        "storm_pct": 100 * s / len(part), "peak_kp": float(part.kp.max())})
    context = []
    for label, part in [("Below 5", selected.loc[selected.kp.lt(5)]), ("Kp >= 5", selected.loc[selected.kp.ge(5)])]:
        item = {"group": label, "intervals": len(part)}
        for column, short in [("wind_speed_kms", "wind"), ("bz_gsm_nt", "bz")]:
            values = part[column].dropna()
            item[short] = {"n": len(values), "median": float(values.median()) if len(values) else None,
                           "q1": float(values.quantile(.25)) if len(values) else None,
                           "q3": float(values.quantile(.75)) if len(values) else None}
        context.append(item)
    return {
        "selection": {"start": start, "end": end, "timezone": "UTC", "end_date_inclusive": True},
        "summary": {"intervals": len(selected), "valid_kp": int(selected.kp.notna().sum()),
                    "peak_kp": float(selected.kp.max()), "median_kp": float(selected.kp.median()),
                    "storm_intervals": storms, "storm_pct": 100 * storms / len(selected),
                    "observed_storm_hours": storms * 3, "run_count": len(runs),
                    "longest_run_hours": max((r["observed_hours"] for r in runs), default=0),
                    "wind_complete": int(selected.wind_speed_kms.notna().sum()),
                    "bz_complete": int(selected.bz_gsm_nt.notna().sum()),
                    "both_complete": int(selected[["wind_speed_kms", "bz_gsm_nt"]].notna().all(axis=1).sum())},
        "rows": json.loads(selected.to_json(orient="records", date_format="iso")),
        "monthly": monthly, "histogram": histogram(selected.kp), "runs": runs, "context": context,
    }


def clean_live(payload, now=None):
    """Use fractional estimated_kp. Conflicting source records are quarantined."""
    now = pd.Timestamp(now or now_utc())
    if now.tzinfo is None:
        now = now.tz_localize("UTC")
    if not isinstance(payload, list) or not payload:
        raise ValueError("NOAA returned an empty or unsupported response.")
    if isinstance(payload[0], list):
        df = pd.DataFrame(payload[1:], columns=payload[0])
    elif all(isinstance(x, dict) for x in payload):
        df = pd.DataFrame(payload)
    else:
        raise ValueError("Unsupported NOAA row format.")
    if not {"time_tag", "estimated_kp"}.issubset(df.columns):
        raise ValueError("Missing NOAA time_tag or estimated_kp.")
    total = len(df)
    identical = df.astype(str).duplicated()
    duplicate_count = int(identical.sum())
    df = df.loc[~identical].copy()
    df["time_utc"] = pd.to_datetime(df.time_tag, utc=True, errors="coerce", format="mixed")
    invalid = df.time_utc.isna() | df.time_utc.gt(now + pd.Timedelta(minutes=2))
    badtime = int(invalid.sum())
    df = df.loc[~invalid].copy()
    conflicting = df.time_utc.duplicated(keep=False)
    conflicts = int(conflicting.sum())
    df = df.loc[~conflicting].copy()
    kp = pd.to_numeric(df.estimated_kp, errors="coerce")
    df["kp_estimate"] = kp.where(kp.between(0, 9))
    df = df.sort_values("time_utc")
    if not df.kp_estimate.notna().any():
        raise ValueError("NOAA response contains no valid estimates.")
    stats = {"raw_rows": total, "exact_duplicates_removed": duplicate_count,
             "invalid_or_future_timestamp_rows": badtime, "conflicting_timestamp_rows": conflicts,
             "retained_rows": len(df), "invalid_or_missing_kp": int(df.kp_estimate.isna().sum()),
             "valid_estimates": int(df.kp_estimate.notna().sum())}
    assert total == duplicate_count + badtime + conflicts + len(df)
    rows = json.loads(df[["time_utc", "kp_estimate"]].to_json(orient="records", date_format="iso"))
    return rows, stats


def live_facts(rows, now=None):
    valid = [r for r in rows if r["kp_estimate"] is not None]
    latest = valid[-1]
    stamp = datetime.fromisoformat(latest["time_utc"].replace("Z", "+00:00"))
    age = max(0., ((now or now_utc()) - stamp).total_seconds())
    values = [r["kp_estimate"] for r in valid]
    return {"latest": latest, "latest_record_utc": rows[-1]["time_utc"],
            "latest_record_missing": rows[-1]["kp_estimate"] is None,
            "age_seconds": round(age), "is_stale": age > STALE_SECONDS,
            "summary": {"count": len(values), "minimum": min(values), "maximum": max(values), "mean": sum(values)/len(values)},
            "histogram": histogram(values)}


class LiveService:
    """Cache is per process, not persistent or shared across serverless instances."""
    def __init__(self):
        self.lock = asyncio.Lock()
        self.last_attempt = 0.
        self.checked_at = None
        self.saved = None
        self.error = None

    async def get(self):
        async with self.lock:
            if self.checked_at is None or time.monotonic() - self.last_attempt >= CACHE_SECONDS:
                self.last_attempt = time.monotonic()
                self.checked_at = now_utc().isoformat()
                try:
                    async with httpx.AsyncClient(timeout=12., follow_redirects=True) as client:
                        response = await client.get(NOAA_URL, headers={"User-Agent": "SpaceWeather-Coursework/2.0"})
                        response.raise_for_status()
                        rows, stats = clean_live(response.json())
                    self.saved = {"rows": rows, "cleaning": stats, "retrieved_at_utc": now_utc().isoformat()}
                    self.error = None
                except (httpx.HTTPError, ValueError, TypeError, KeyError, ImportError) as exc:
                    self.error = f"NOAA retrieval or validation failed ({type(exc).__name__})."
            common = {"source": NOAA_URL, "checked_at_utc": self.checked_at,
                      "generated_at_utc": now_utc().isoformat(), "refresh_seconds": 60,
                      "stale_after_seconds": STALE_SECONDS, "error": self.error,
                      "cache_scope": "process memory; lost on restart"}
            if self.saved is None:
                return {**common, "state": "unavailable", "latest": None, "rows": [],
                        "retrieved_at_utc": None, "is_stale": True}
            facts = live_facts(self.saved["rows"])
            state = "cached_after_error" if self.error else "stale" if facts["is_stale"] else "current"
            return {**common, **self.saved, **facts, "state": state}


def _number(value):
    """A finite JSON number (booleans are not numbers here)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("not a finite number")
    return float(value)


def _utc(value, name):
    stamp = pd.to_datetime(value, utc=True, errors="coerce") if isinstance(value, str) else pd.NaT
    if pd.isna(stamp):
        raise ValueError(f"Missing or invalid OVATION {name}.")
    return stamp


def clean_ovation(payload, now=None):
    """Validate NOAA's OVATION aurora grid: percent chance of visible aurora per 1-degree cell.

    Invalid cells are dropped and counted, identical repeats are removed, and cells that
    appear with different values are quarantined (left missing) rather than guessed.
    """
    now = pd.Timestamp(now or now_utc())
    if now.tzinfo is None:
        now = now.tz_localize("UTC")
    if not isinstance(payload, dict) or not isinstance(payload.get("coordinates"), list) or not payload["coordinates"]:
        raise ValueError("NOAA returned an empty or unsupported aurora response.")
    observed = _utc(payload.get("Observation Time"), "observation time")
    forecast = _utc(payload.get("Forecast Time"), "forecast time")
    if observed > now + pd.Timedelta(minutes=2):
        raise ValueError("OVATION observation time is in the future.")
    if forecast < observed:
        raise ValueError("OVATION forecast time is before its observation time.")

    seen, invalid = {}, 0
    for item in payload["coordinates"]:
        try:
            if not isinstance(item, (list, tuple)) or len(item) != 3:
                raise ValueError("not a [lon, lat, value] triple")
            lon, lat, value = (_number(x) for x in item)
            if not (lon.is_integer() and lat.is_integer() and -180 <= lon < 360 and -90 <= lat <= 90 and 0 <= value <= 100):
                raise ValueError("outside the 1-degree grid or 0-100 %")
        except ValueError:
            invalid += 1
            continue
        seen.setdefault((int(lon) % 360, int(lat)), []).append(int(value) if value.is_integer() else round(value, 1))

    values = [None] * (AURORA_W * AURORA_H)
    duplicates = conflicting = 0
    for (lon, lat), found in seen.items():
        if len(set(found)) > 1:
            conflicting += len(found)
            continue
        duplicates += len(found) - 1
        values[(lat + 90) * AURORA_W + lon] = found[0]
    valid = sum(v is not None for v in values)
    received = len(payload["coordinates"])
    assert received == invalid + duplicates + conflicting + valid
    if valid < AURORA_MIN_COVERAGE * AURORA_W * AURORA_H:
        raise ValueError("NOAA aurora grid is incomplete.")

    def hemisphere(sign):
        cells = [(abs(lat), v) for i, v in enumerate(values) if v is not None
                 for lat in [i // AURORA_W - 90] if lat * sign > 0]
        reach = [lat for lat, v in cells if v >= AURORA_REACH_PERCENT]
        return {"max_percent": max((v for _, v in cells), default=0),
                "equatorward_lat_at_reach_percent": min(reach) if reach else None}

    cleaning = {"raw_cells": received, "invalid_cells": invalid, "exact_duplicates_removed": duplicates,
                "conflicting_cell_rows": conflicting, "valid_cells": valid,
                "missing_cells": AURORA_W * AURORA_H - valid}
    return {
        "observation_time_utc": observed.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "forecast_time_utc": forecast.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lead_minutes": round((forecast - observed).total_seconds() / 60),
        "summary": {"max_percent": max(v for v in values if v is not None),
                    "reach_percent": AURORA_REACH_PERCENT,
                    "north": hemisphere(1), "south": hemisphere(-1)},
        "grid": {"width": AURORA_W, "height": AURORA_H, "lon_start": 0, "lat_start": -90, "step_deg": 1,
                 "order": "rows by latitude from -90 to 90; each row is longitude 0 to 359",
                 "units": "percent chance of visible aurora", "values": values},
        "cleaning": cleaning,
    }


def aurora_facts(saved, now=None):
    stamp = datetime.fromisoformat(saved["observation_time_utc"].replace("Z", "+00:00"))
    age = max(0., ((now or now_utc()) - stamp).total_seconds())
    return {"age_seconds": round(age), "is_stale": age > AURORA_STALE_SECONDS}


class AuroraService:
    """NOAA OVATION aurora map: a short-range model forecast, kept apart from the historical study.
    Cache is per process, like LiveService."""
    def __init__(self):
        self.lock = asyncio.Lock()
        self.last_attempt = 0.
        self.checked_at = None
        self.saved = None
        self.error = None

    async def get(self):
        async with self.lock:
            if self.checked_at is None or time.monotonic() - self.last_attempt >= AURORA_CACHE_SECONDS:
                self.last_attempt = time.monotonic()
                self.checked_at = now_utc().isoformat()
                try:
                    async with httpx.AsyncClient(timeout=20., follow_redirects=True) as client:
                        response = await client.get(OVATION_URL, headers={"User-Agent": "SpaceWeather-Coursework/2.0"})
                        response.raise_for_status()
                        cleaned = clean_ovation(response.json())
                    self.saved = {**cleaned, "retrieved_at_utc": now_utc().isoformat()}
                    self.error = None
                except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
                    self.error = f"NOAA aurora retrieval or validation failed ({type(exc).__name__})."
            common = {"source": OVATION_URL, "model": "NOAA SWPC OVATION Prime (short-range forecast)",
                      "checked_at_utc": self.checked_at, "generated_at_utc": now_utc().isoformat(),
                      "refresh_seconds": 120, "stale_after_seconds": AURORA_STALE_SECONDS, "error": self.error,
                      "cache_scope": "process memory; lost on restart"}
            if self.saved is None:
                return {**common, "state": "unavailable", "grid": None, "summary": None,
                        "observation_time_utc": None, "forecast_time_utc": None,
                        "retrieved_at_utc": None, "is_stale": True}
            facts = aurora_facts(self.saved)
            state = "cached_after_error" if self.error else "stale" if facts["is_stale"] else "current"
            return {**common, **self.saved, **facts, "state": state}


app = FastAPI(title="Space Weather Observatory API", version="2.1.0")
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(CORSMiddleware,
    allow_origins=[x.strip() for x in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if x.strip()],
    allow_methods=["GET"], allow_headers=["Accept", "Content-Type"], expose_headers=["Content-Disposition"])
live_service = LiveService()
aurora_service = AuroraService()
outlook_service = OutlookService()


@app.middleware("http")
async def response_headers(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/api/health")
def health():
    return {"status": "ok", "historical_rows": len(load_history()), "time_utc": now_utc().isoformat()}


@app.get("/api/history")
def history(start: str = "2025-11-01", end: str = "2026-10-31"):
    frame = load_history()
    try:
        return analyse(frame, start, end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/history/export")
def export(start: str = "2025-11-01", end: str = "2026-10-31"):
    frame = load_history()
    try:
        selected = select_dates(frame, start, end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return Response(selected.to_csv(index=False, date_format="%Y-%m-%dT%H:%M:%SZ"), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="space_weather_{start}_{end}.csv"'})


@app.get("/api/quality")
def quality():
    load_history()
    return quality_report()


@app.get("/api/model/metrics")
def model_metrics():
    return model_results()[0]


@app.get("/api/model/backtest")
def model_backtest(split: Literal["test", "validation", "all"] = "test"):
    metrics, frame = model_results()
    rows = frame if split == "all" else frame[frame.split == split]
    return {"split": split, "model": metrics["selected_model"], "alert_level": metrics["alert_level"],
            "storm_level": metrics["storm_level"], "count": len(rows), "rows": rows.to_dict("records")}


@app.get("/api/live")
async def live():
    return await live_service.get()


@app.get("/api/aurora")
async def aurora():
    return await aurora_service.get()


@app.get("/api/outlook")
async def outlook():
    return await outlook_service.get()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", metavar="WORKBOOK", help="Validate and export the saved historical workbook")
    args = parser.parse_args()
    if args.prepare:
        print(json.dumps(prepare_workbook(args.prepare), indent=2))
    else:
        parser.print_help()
