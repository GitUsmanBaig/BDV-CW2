"""Live outlook: our model on live data, plus NOAA's own forecasts. Nothing is stored.

train_model.py builds its inputs with model_inputs() below, so the live model is fed exactly
what it was trained on. The trained model is saved as plain numbers (data/live_model.npz) and
evaluated with numpy, so the web server does not need scikit-learn.
"""
import asyncio
import json
import re
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
from pathlib import Path

import httpx
import numpy as np
import pandas as pd

DATA = Path(__file__).resolve().parent / "data"
STEP = pd.Timedelta(hours=3)
STORM = 5.0
KP_DAYS = 60  # the model looks back 54 days
RECENT_ROWS = 24  # three days
SIMILAR = 100
CACHE_SECONDS = 290
REFRESH_SECONDS = 300
L1_DISTANCE_KM = 1.5e6
MIN_MINUTES = 20  # valid minutes needed for an hourly mean
SPACECRAFT = ["SOLAR1", "IMAP", "ACE"]  # order used only where NOAA's active spacecraft has a gap
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

NOAA = "https://services.swpc.noaa.gov"
FEEDS = {
    "kp": "https://kp.gfz.de/app/json/",
    "wind": f"{NOAA}/json/rtsw/rtsw_wind_1m.json",
    "mag": f"{NOAA}/json/rtsw/rtsw_mag_1m.json",
    "noaa_3day": f"{NOAA}/products/noaa-planetary-k-index-forecast.json",
    "noaa_27day": f"{NOAA}/text/27-day-outlook.txt",
}
GFZ_UPDATED = "https://kp.gfz.de/app/files/Kp_ap_nowcast.txt"  # its Last-Modified time is GFZ's last update

LONG_FEATURES = ["kp_now"] + [f"kp_lag{i}" for i in range(1, 8)] + [
    "kp_mean_24h", "kp_max_24h", "kp_std_24h", "kp_mean_72h", "kp_27d", "kp_27d_mean", "kp_54d",
    "hour_sin", "hour_cos", "season_sin", "season_cos"]
SOLAR = ["wind", "bz", "drive", "drive_sqrt", "wind_change", "bz_change", "drive_lag1", "bz_lag1",
         "wind_lag1", "wind_missing", "bz_missing"]
STAGE2 = SOLAR + ["stage1", "kp_now", "kp_lag1"]


def iso(stamp):
    return pd.Timestamp(stamp).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------- model inputs, shared with train_model.py ----------

def model_inputs(d, lead=1):
    """Inputs for predicting the interval `lead` steps after each row, using that row and earlier ones."""
    if not d.time_utc.diff().dropna().eq(STEP).all():
        raise ValueError("The Kp series is not a continuous three-hour sequence.")
    kp, wind, bz = d.kp, d.wind_speed_kms, d.bz_gsm_nt
    x = pd.DataFrame({"target_time": d.time_utc + lead * STEP, "kp_now": kp})
    for i in range(1, 8):
        x[f"kp_lag{i}"] = kp.shift(i)
    x["kp_mean_24h"], x["kp_max_24h"] = kp.rolling(8).mean(), kp.rolling(8).max()
    x["kp_std_24h"], x["kp_mean_72h"] = kp.rolling(8).std(), kp.rolling(24).mean()
    # The Sun rotates about every 27 days (216 intervals), so activity tends to recur.
    x["kp_27d"], x["kp_54d"] = kp.shift(max(0, 216 - lead)), kp.shift(max(0, 432 - lead))
    x["kp_27d_mean"] = kp.shift(max(0, 215 - lead)).rolling(3).mean()
    hour = 2 * np.pi * x.target_time.dt.hour / 24
    season = 4 * np.pi * x.target_time.dt.dayofyear / 365.25  # two activity peaks a year
    x["hour_sin"], x["hour_cos"] = np.sin(hour), np.cos(hour)
    x["season_sin"], x["season_cos"] = np.sin(season), np.cos(season)
    drive = wind * (-bz).clip(lower=0) / 1000  # speed x southward Bz, in mV/m
    x["wind"], x["bz"], x["drive"], x["drive_sqrt"] = wind, bz, drive, np.sqrt(drive)
    x["wind_change"], x["bz_change"] = wind.diff(), bz.diff()
    x["drive_lag1"], x["bz_lag1"], x["wind_lag1"] = drive.shift(1), bz.shift(1), wind.shift(1)
    x["wind_missing"], x["bz_missing"] = wind.isna().astype(float), bz.isna().astype(float)
    return x


# ---------- the trained model, as plain numbers ----------

class LiveModel:
    """The tested two-stage model: boosted trees on Kp history, then a Ridge correction."""

    def __init__(self, path=DATA / "live_model.npz"):
        with np.load(path, allow_pickle=False) as f:
            self.p = {k: f[k] for k in f.files}
        if list(self.p["stage1_features"]) != LONG_FEATURES or list(self.p["stage2_features"]) != STAGE2:
            raise ValueError("The saved model expects different inputs; run train_model.py --export again.")
        self.alert_level = float(self.p["alert_level"])

    def stage1(self, x):
        # Rounding removes the tiny noise in rolling means, which depends on where the series starts
        # and could otherwise move the same period's prediction slightly between refreshes.
        values = np.round(x[LONG_FEATURES].to_numpy(float), 9)
        if np.isnan(values).any():
            raise ValueError("Kp history has a gap.")
        p, row = self.p, np.arange(len(values))[:, None]
        node = np.tile(p["roots"], (len(values), 1))
        while not p["is_leaf"][node].all():
            left = values[row, p["feature"][node]] <= p["threshold"][node]
            node = np.where(p["is_leaf"][node], node, np.where(left, p["left"][node], p["right"][node]))
        return np.clip(p["baseline"] + p["value"][node].sum(1), 0, 9)

    def predict(self, x):
        p, x = self.p, x.assign(stage1=self.stage1(x))
        values = x[STAGE2].to_numpy(float)
        values = np.where(np.isnan(values), p["medians"], values)
        gap = ((values - p["means"]) / p["scales"]) @ p["coef"] + p["intercept"]
        return np.clip(x.stage1.to_numpy() + gap, 0, 9)

    def similar(self, predicted):
        """What really happened after the past predictions closest to this one."""
        nearest = np.argsort(np.abs(self.p["past_predicted"] - predicted), kind="stable")[:SIMILAR]
        actual = self.p["past_actual"][nearest]
        low, high = np.percentile(actual, [10, 90])
        return {"count": len(actual), "low": float(low), "high": float(high), "storms": int((actual >= STORM).sum())}


@lru_cache(maxsize=1)
def live_model():
    return LiveModel()


@lru_cache(maxsize=1)
def reference():
    return json.loads((DATA / "outlook_reference.json").read_text(encoding="utf-8"))


# ---------- cleaning. Time filtering happens in build_outlook, so cached data ages correctly ----------

def clean_kp(payload, updated):
    """Completed intervals only. GFZ also lists the one in progress, whose value can still change."""
    d = pd.DataFrame({"time_utc": pd.to_datetime(payload["datetime"], utc=True), "kp": payload["Kp"]})
    d["kp"] = pd.to_numeric(d.kp, errors="coerce")
    d = d[d.kp.between(0, 9)].sort_values("time_utc").reset_index(drop=True)
    if d.time_utc.duplicated().any() or not d.time_utc.eq(d.time_utc.dt.floor("3h")).all():
        raise ValueError("GFZ returned repeated times or times off the three-hour grid.")
    d = d[d.time_utc + STEP <= updated]
    if d.empty:
        raise ValueError("GFZ returned no completed Kp values.")
    return d


def clean_minutes(payload, column, low, high):
    """One value a minute from NOAA's active spacecraft; the others only fill its gaps."""
    d = pd.DataFrame(payload)
    if not {"time_tag", "active", "source", "overall_quality", column}.issubset(d.columns):
        raise ValueError("Unsupported NOAA solar-wind format.")
    d["time"] = pd.to_datetime(d.time_tag, utc=True, errors="coerce")
    d["value"] = pd.to_numeric(d[column], errors="coerce")
    d = d[d.time.notna() & d.value.between(low, high) & d.overall_quality.eq(0)]
    rank = d.source.map({s: i + 1 for i, s in enumerate(SPACECRAFT)}).fillna(len(SPACECRAFT) + 1)
    d = d.assign(rank=rank.where(~d.active.astype(bool), 0)).sort_values(["time", "rank"])
    if d.empty:
        raise ValueError("NOAA returned no valid solar-wind values.")
    return d.drop_duplicates("time").set_index("time").value


def clean_noaa_3day(payload):
    d = pd.DataFrame(payload)
    d["time_utc"] = pd.to_datetime(d.time_tag, utc=True)
    d["kp"] = pd.to_numeric(d.kp, errors="coerce")
    d = d[d.kp.between(0, 9) & d.observed.isin(["estimated", "predicted"])].sort_values("time_utc")
    if d.empty or d.time_utc.duplicated().any():
        raise ValueError("NOAA returned no usable three-day forecast.")
    return d[["time_utc", "kp"]].reset_index(drop=True)


def clean_noaa_27day(text):
    issued = re.search(r"^:Issued: (\d{4}) (\w{3}) (\d{1,2}) (\d{2})(\d{2}) UTC", text, re.M)
    rows = re.findall(r"^(\d{4}) (\w{3}) (\d{2})\s+\d+\s+(\d+)\s+(\d)\s*$", text, re.M)
    if not issued or not rows:
        raise ValueError("Unsupported NOAA 27-day outlook format.")
    d = pd.DataFrame({"date": [pd.Timestamp(int(y), MONTHS.index(m) + 1, int(day), tz="UTC") for y, m, day, _, _ in rows],
                      "a_index": [int(a) for *_, a, _ in rows], "kp": [int(k) for *_, k in rows]})
    if not d.date.diff().dropna().eq(pd.Timedelta(days=1)).all():
        raise ValueError("NOAA's 27-day outlook has repeated or missing days.")
    y, m, day, hour, minute = issued.groups()
    return {"issued": pd.Timestamp(int(y), MONTHS.index(m) + 1, int(day), int(hour), int(minute), tz="UTC"), "days": d}


CLEANERS = {
    "wind": lambda p: clean_minutes(p, "proton_speed", 150, 3000),
    "mag": lambda p: clean_minutes(p, "bz_gsm", -200, 200),
    "noaa_3day": clean_noaa_3day,
    "noaa_27day": clean_noaa_27day,
}


def three_hour_wind(wind, bz):
    """Three-hour means by arrival time at Earth, as in NASA's hourly OMNI data the model learned from."""
    out = {}
    for name, series in [("wind_speed_kms", wind), ("bz_gsm_nt", bz)]:
        speed = wind.reindex(wind.index.union(series.index)).interpolate("time").ffill().bfill()[series.index]
        arrival = series.index + pd.to_timedelta(L1_DISTANCE_KM / speed.to_numpy(), unit="s")
        hours = series.groupby(arrival.floor("h")).agg(["mean", "count"])
        hourly = hours["mean"].where(hours["count"] >= MIN_MINUTES).dropna()
        bins = hourly.groupby(hourly.index.floor("3h")).agg(["mean", "count"])
        out[name] = bins["mean"].where(bins["count"] == 3)  # same rule as the study: all three hours valid
    return pd.DataFrame(out)


# ---------- putting it together ----------

def part_state(saved, errors, *names):
    """State shared by every part of the response that depends on these feeds."""
    error = next((errors[n] for n in names if errors.get(n)), None)
    missing = any(n not in saved for n in names)
    times = [saved[n][1] for n in names if n in saved]
    return {"state": "unavailable" if missing else "cached_after_error" if error else "current", "error": error,
            "retrieved_at_utc": min(times) if times else None}


def predict_now(saved, errors, now):
    """Predict the period that follows the last completed one, and recalculate the last few."""
    part = part_state(saved, errors, "kp")
    if "kp" not in saved:
        return part, []
    kp = saved["kp"][0]
    grid = pd.date_range(kp.time_utc.iloc[0], kp.time_utc.iloc[-1], freq=STEP)
    d = kp.set_index("time_utc").reindex(grid).rename_axis("time_utc")
    solar = three_hour_wind(saved["wind"][0], saved["mag"][0]) if {"wind", "mag"} <= saved.keys() else None
    for column in ["wind_speed_kms", "bz_gsm_nt"]:
        d[column] = np.nan if solar is None else solar[column].reindex(grid)
    d = d.reset_index()
    x = model_inputs(d)

    usable = x[LONG_FEATURES].notna().all(axis=1)
    predicted = pd.Series(np.nan, index=x.index)
    if usable.any():
        predicted[usable] = live_model().predict(x[usable])
    # Past predictions are shown only if the wind and Bz they needed are still in the 24-hour feed.
    complete = x[["wind", "bz", "wind_lag1", "bz_lag1"]].notna().all(axis=1)
    earlier = predicted.where(complete).shift(1)
    recent = [{"time_utc": iso(r.time_utc), "kp": round(r.kp, 3) if pd.notna(r.kp) else None,
               "recalculated": round(earlier[i], 3) if pd.notna(earlier[i]) else None}
              for i, r in d.tail(RECENT_ROWS).iterrows()]

    last, inputs, value = d.iloc[-1], x.iloc[-1], predicted.iloc[-1]
    if pd.isna(value):
        return {**part, "state": "unavailable", "error": "GFZ's recent Kp history has a gap, so the model cannot run."}, recent
    start = inputs.target_time
    late = start + STEP <= now
    model = live_model()
    number = lambda v, digits: round(float(v), digits) if pd.notna(v) else None
    return {**part, "state": "stale" if late else part["state"],
            "error": "GFZ has not finished the newest Kp value yet, so this prediction is for a period that has ended."
            if late else part["error"],
            "target_start_utc": iso(start), "target_end_utc": iso(start + STEP), "predicted": round(float(value), 3),
            "alert": bool(value >= model.alert_level), "alert_level": model.alert_level,
            "similar": model.similar(value),
            "inputs": {"period_start_utc": iso(last.time_utc), "kp": number(last.kp, 3),
                       "wind_speed_kms": number(last.wind_speed_kms, 0), "bz_gsm_nt": number(last.bz_gsm_nt, 1),
                       "kp_27_days_earlier": number(inputs.kp_27d, 3), "solar_wind_complete": bool(complete.iloc[-1])}}, recent


def next_months(now):
    """The 12 calendar months after this one. The 27-day outlook covers the rest of this month."""
    months = reference()["monthly"]["months"]
    period = pd.Timestamp(now).tz_localize(None).to_period("M")
    return [{"month": str(period + i), **months[(period + i).month - 1]} for i in range(1, 13)]


def build_outlook(saved, errors, now):
    now = pd.Timestamp(now)
    prediction, recent = predict_now(saved, errors, now)

    three = part_state(saved, errors, "noaa_3day")
    rows = saved["noaa_3day"][0] if "noaa_3day" in saved else None
    rows = rows[rows.time_utc + STEP > now] if rows is not None else []
    three["rows"] = [{"time_utc": iso(r.time_utc), "kp": round(r.kp, 3)} for r in rows.itertuples()] if len(rows) else []

    month = {**part_state(saved, errors, "noaa_27day"), "issued_utc": None, "days": []}
    if "noaa_27day" in saved:
        outlook = saved["noaa_27day"][0]
        days = outlook["days"][outlook["days"].date >= now.floor("D")]
        month |= {"issued_utc": iso(outlook["issued"]), "days": [
            {"date": r.date.strftime("%Y-%m-%d"), "kp": r.kp, "a_index": r.a_index} for r in days.itertuples()]}
    for part, rows in [(three, three["rows"]), (month, month["days"])]:
        if part["state"] != "unavailable" and not rows:
            part |= {"state": "unavailable", "error": "NOAA's saved forecast has expired."}

    ref = reference()
    return {"generated_at_utc": now.isoformat(), "refresh_seconds": REFRESH_SECONDS, "storm_level": STORM,
            "prediction": prediction, "recent": recent, "noaa_3day": three, "noaa_27day": month,
            "monthly": {**ref["monthly"], "months": next_months(now)}, "skill": ref["skill"],
            "solar_wind": part_state(saved, errors, "wind", "mag"), "sources": FEEDS,
            "cache_scope": "process memory; lost on restart"}


class OutlookService:
    """Fetches the five feeds together. One failing feed does not hide the others."""

    def __init__(self):
        self.lock = asyncio.Lock()
        self.last_attempt = None
        self.saved, self.errors = {}, {}

    async def fetch(self, client, name, now):
        params = {"start": iso(now - pd.Timedelta(days=KP_DAYS)), "end": iso(now), "index": "Kp"} if name == "kp" else None
        headers = {"User-Agent": "SpaceWeather-Coursework/2.0"}
        try:
            if name == "kp":  # asked first, so the values below are at least this new
                stamp = await client.head(GFZ_UPDATED, headers=headers)
                stamp.raise_for_status()
                updated = pd.Timestamp(parsedate_to_datetime(stamp.headers["last-modified"]))
            response = await client.get(FEEDS[name], params=params, headers=headers)
            response.raise_for_status()
            cleaned = (clean_kp(response.json(), updated) if name == "kp" else
                       CLEANERS[name](response.text if name == "noaa_27day" else response.json()))
            self.saved[name], self.errors[name] = (cleaned, iso(now)), None
        except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError) as exc:
            host = "GFZ" if name == "kp" else "NOAA"
            self.errors[name] = f"{host} retrieval or validation failed ({type(exc).__name__})."

    async def get(self, now=None):
        now = pd.Timestamp(now or datetime.now(timezone.utc))
        async with self.lock:
            if self.last_attempt is None or time.monotonic() - self.last_attempt >= CACHE_SECONDS:
                self.last_attempt = time.monotonic()
                async with httpx.AsyncClient(timeout=15., follow_redirects=True) as client:
                    await asyncio.gather(*(self.fetch(client, name, now) for name in FEEDS))
            return build_outlook(self.saved, self.errors, now)
