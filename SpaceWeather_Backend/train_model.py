"""Train and evaluate the next-interval Kp model. Runs offline, never on the web server.

  python train_model.py --download   Refresh training/gfz_kp_1995_2025.csv.gz from GFZ
  python train_model.py              Compare models on the validation blocks only
  python train_model.py --final      Also run the final test and save the results for the API
  python train_model.py --export     Rebuild only the live outlook's files from the saved model

Timing: a row labelled 06:00 covers 06:00-09:00, so it is complete at 09:00 and is used to
predict the row labelled 09:00. Every input comes from that latest row or an earlier one.
"""
import argparse
import gzip
import hashlib
import json

import httpx
import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from main import DATA, ROOT, START, load_history, now_utc, quality_report
from outlook import LONG_FEATURES, SOLAR, STAGE2, STEP, STORM, model_inputs

TRAINING = ROOT / "training"
LONG_KP = TRAINING / "gfz_kp_1995_2025.csv.gz"
STUDY = pd.Timestamp(START)
STAGE1_VALIDATION = pd.Timestamp("2022-11-01", tz="UTC")
BLOCKS = [tuple(pd.Timestamp(x, tz="UTC") for x in pair) for pair in
          [("2026-03-01", "2026-05-01"), ("2026-05-01", "2026-07-01"), ("2026-07-01", "2026-09-01")]]
TEST = (pd.Timestamp("2026-09-01", tz="UTC"), pd.Timestamp("2026-11-01", tz="UTC"))
ALERT_LEVELS = [round(3.5 + 0.1 * i, 1) for i in range(16)]  # 3.5 to 5.0
SEED = 0

RECENT_KP = ["kp_now", "kp_lag1", "kp_lag2", "kp_lag3"]

# Simplest first: the selection rule prefers the earliest model that ties with the best.
MODELS = {
    "ridge_kp": ("Ridge, recent Kp only", "study year"),
    "ridge_kp_solar": ("Ridge, recent Kp + solar wind", "study year"),
    "forest_kp": ("Random forest, recent Kp only", "study year"),
    "forest_kp_solar": ("Random forest, recent Kp + solar wind", "study year"),
    "long_kp": ("Stage 1 only: long Kp history", "GFZ Kp 1995-2025"),
    "two_stage_ridge": ("Two-stage: long Kp history + solar-wind Ridge", "GFZ Kp 1995-2025 + study year"),
    "two_stage_blend": ("Two-stage: Ridge and extra-trees average", "GFZ Kp 1995-2025 + study year"),
}


# ---------- data ----------

def download_long_kp():
    """Definitive GFZ Kp (CC BY 4.0) from 1995 up to the day before the study period."""
    parts = []
    for a, b in [("1995-01-01", "2004-12-31"), ("2005-01-01", "2014-12-31"), ("2015-01-01", "2025-10-31")]:
        r = httpx.get("https://kp.gfz.de/app/json/", timeout=90, params={
            "start": f"{a}T00:00:00Z", "end": f"{b}T21:00:00Z", "index": "Kp", "status": "def"})
        r.raise_for_status()
        body = r.json()
        parts.append(pd.DataFrame({"time_utc": body["datetime"], "kp": body["Kp"]}))
    frame = pd.concat(parts, ignore_index=True)
    check_long_kp(frame.assign(time_utc=pd.to_datetime(frame.time_utc, utc=True)))
    TRAINING.mkdir(exist_ok=True)
    LONG_KP.write_bytes(gzip.compress(frame.to_csv(index=False, lineterminator="\n").encode(), mtime=0))
    return len(frame)


def check_long_kp(frame):
    grid = pd.date_range("1995-01-01T00:00:00Z", STUDY, freq="3h", inclusive="left")
    if not pd.DatetimeIndex(frame.time_utc).equals(grid):
        raise ValueError("Long Kp history has gaps, duplicates or dates inside the study period.")
    if not frame.kp.between(0, 9).all():
        raise ValueError("Long Kp history has missing or out-of-range values.")
    return frame


def load_long_kp():
    return check_long_kp(pd.read_csv(LONG_KP, parse_dates=["time_utc"]))


def build_table(long_kp, history):
    """One row per prediction. Inputs use only rows up to the latest completed interval."""
    columns = ["time_utc", "kp", "wind_speed_kms", "bz_gsm_nt"]
    d = pd.concat([long_kp, history[columns]], ignore_index=True)
    x = model_inputs(d)
    x.insert(1, "target", d.kp.shift(-1))
    # Drops only the first 54 days of 1995 (no lags yet) and the last row (no target).
    return x[x[LONG_FEATURES].notna().all(axis=1) & x.target.notna()].reset_index(drop=True)


# ---------- models ----------

def ridge(alpha):
    return make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), StandardScaler(), Ridge(alpha))


def trees(kind, n, leaf, share):
    return make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True),
                         kind(n, min_samples_leaf=leaf, max_features=share, n_jobs=4, random_state=SEED))


def stage1_candidates():
    return {"ridge": ridge(1), "gradient_boosting": HistGradientBoostingRegressor(
        max_iter=300, learning_rate=0.04, max_leaf_nodes=15, min_samples_leaf=60,
        l2_regularization=5, early_stopping=False, random_state=SEED)}


def fit_stage1(pre):
    """Choose stage 1 on the three years before the study, then refit on all pre-study data."""
    fit, check = pre[pre.target_time < STAGE1_VALIDATION], pre[pre.target_time >= STAGE1_VALIDATION]
    scores = {"persistence": rmse(check.target, check.kp_now)}
    for name, model in stage1_candidates().items():
        scores[name] = rmse(check.target, model.fit(fit[LONG_FEATURES], fit.target).predict(check[LONG_FEATURES]))
    chosen = min((n for n in scores if n != "persistence"), key=scores.get)
    return stage1_candidates()[chosen].fit(pre[LONG_FEATURES], pre.target), chosen, scores


def fit_predict(name, train, new):
    """Fit one model on `train` only and predict `new`. Returns predictions and fitted parts."""
    if name == "long_kp":
        return new.stage1.to_numpy(), []
    if name.startswith("two_stage"):
        parts = [ridge(50)] + ([trees(ExtraTreesRegressor, 400, 5, 0.5)] if name == "two_stage_blend" else [])
        gap = train.target - train.stage1
        for p in parts:
            p.fit(train[STAGE2], gap)
        out = new.stage1.to_numpy() + np.mean([p.predict(new[STAGE2]) for p in parts], axis=0)
    else:
        features = RECENT_KP + (SOLAR if name.endswith("solar") else [])
        parts = [ridge(10) if name.startswith("ridge") else trees(RandomForestRegressor, 300, 8, 0.4)]
        out = parts[0].fit(train[features], train.target).predict(new[features])
    return np.clip(out, 0, 9), parts


# ---------- scores ----------

def rmse(actual, predicted):
    return float(np.sqrt(np.mean((np.asarray(predicted) - np.asarray(actual)) ** 2)))


def errors(actual, predicted):
    return {"mae": float(np.mean(np.abs(np.asarray(predicted) - np.asarray(actual)))), "rmse": rmse(actual, predicted)}


def storm_scores(actual, predicted, latest, level):
    """An alert is prediction >= level. A storm start follows an interval below Kp 5."""
    storm, alert = np.asarray(actual) >= STORM, np.asarray(predicted) >= level
    start = storm & (np.asarray(latest) < STORM)
    hits, false = int((storm & alert).sum()), int((~storm & alert).sum())
    misses = int(storm.sum()) - hits
    any_event = hits + misses + false
    return {"alert_level": level, "hits": hits, "misses": misses, "false_alarms": false,
            "correct_quiet": int((~storm & ~alert).sum()), "storm_starts": int(start.sum()),
            "storm_starts_caught": int((start & alert).sum()),
            "critical_success_index": hits / any_event if any_event else None}


def rmse_difference(actual, a, b, draws=4000, block=24):
    """95% range for RMSE(a) - RMSE(b), resampling 3-day blocks because errors are correlated."""
    ea, eb = (np.asarray(a) - np.asarray(actual)) ** 2, (np.asarray(b) - np.asarray(actual)) ** 2
    n, rng = len(ea), np.random.default_rng(SEED)
    index = (rng.integers(0, n - block + 1, (draws, n // block))[:, :, None] + np.arange(block)).reshape(draws, -1)
    diff = np.sqrt(ea[index].mean(1)) - np.sqrt(eb[index].mean(1))
    low, high = np.percentile(diff, [2.5, 97.5])
    return {"difference": float(np.sqrt(ea.mean()) - np.sqrt(eb.mean())), "low": float(low), "high": float(high)}


def score_all(frame, alert_level):
    complete = frame.inputs_complete
    out = {}
    for name in ["persistence", *MODELS]:
        p = frame[name]
        out[name] = {**errors(frame.target, p),
                     "complete_inputs": errors(frame.target[complete], p[complete]),
                     "storm_at_kp5": storm_scores(frame.target, p, frame.kp_now, STORM),
                     "rmse_vs_persistence": None if name == "persistence" else
                     rmse_difference(frame.target, p, frame.kp_now)}
        if name != "persistence":  # persistence already repeats observed Kp, so its level stays 5
            out[name]["storm_alert"] = storm_scores(frame.target, p, frame.kp_now, alert_level)
    return out


def predictions(train, new):
    out = new[["target_time", "target", "kp_now"]].copy()
    out["inputs_complete"] = new[["wind", "bz"]].notna().all(axis=1)
    out["persistence"] = new.kp_now
    for name in MODELS:
        out[name] = fit_predict(name, train, new)[0]
    return out


def choose_model(validation, block_rmse):
    """Lowest mean block RMSE; if a simpler model is statistically tied with it, use that one."""
    best = min(MODELS, key=lambda n: block_rmse[n])
    for name in MODELS:
        if name == best or rmse_difference(validation.target, validation[name], validation[best])["low"] <= 0:
            return name, best


def choose_alert_level(validation, name):
    def csi(level):
        return storm_scores(validation.target, validation[name], validation.kp_now, level)["critical_success_index"] or 0
    return max(reversed(ALERT_LEVELS), key=csi)  # ties go to the higher, more cautious level


# ---------- live outlook ----------

def export_live_model(fitted, backtest, level):
    """Write the tested model as plain numbers, so the web server does not need scikit-learn."""
    if fitted["selected_model"] != "two_stage_ridge":
        raise ValueError("outlook.py can only run the two_stage_ridge model.")
    trees_, impute, scale, linear = (fitted["stage1"], *(step for _, step in fitted["parts"][0].steps))
    nodes = [p[0].nodes for p in trees_._predictors]
    offset = np.cumsum([0] + [len(n) for n in nodes[:-1]])
    joined = np.concatenate(nodes)
    shift = np.repeat(offset, [len(n) for n in nodes])
    np.savez_compressed(
        DATA / "live_model.npz", selected_model=fitted["selected_model"], alert_level=level,
        stage1_features=fitted["stage1_features"], stage2_features=fitted["stage2_features"],
        roots=offset, baseline=float(trees_._baseline_prediction.item()), feature=joined["feature_idx"],
        threshold=joined["num_threshold"], left=joined["left"] + shift, right=joined["right"] + shift,
        value=joined["value"], is_leaf=joined["is_leaf"].astype(bool),
        medians=impute.statistics_, means=scale.mean_, scales=scale.scale_, coef=linear.coef_, intercept=linear.intercept_,
        past_predicted=backtest.predicted, past_actual=backtest.actual)


def monthly_outlook(kp):
    """Expected storm days in each calendar month: its usual count, scaled by how active the last year was."""
    daily = kp.groupby(kp.index.floor("D")).max()
    days = (daily >= STORM).groupby(daily.index.tz_localize(None).to_period("M")).sum().astype(float)

    def estimate(past, month):
        same = past[past.index.month == month]
        factor = (1 + past.tail(12).mean() / past.mean()) / 2  # halfway between a usual year and the last one
        return factor * same.mean(), *(factor * same.quantile([0.1, 0.9]))

    # Check it on the past: each year is estimated only from the years before it.
    test = []
    for end in range(120, len(days) - 14, 6):
        for i in range(end + 2, end + 14):  # 3 to 14 months ahead, as for a whole coming year
            past, month = days.iloc[:end], days.index[i].month
            expected, low, high = estimate(past, month)
            test.append((days.iloc[i], expected, past[past.index.month == month].mean(), round(low) <= days.iloc[i] <= round(high)))
    actual, expected, usual, inside = np.array(test, float).T
    months = []
    for month in range(1, 13):
        expected_days, low, high = estimate(days, month)
        same = days[days.index.month == month]
        months.append({"expected": round(expected_days, 1), "low": round(low), "high": round(high),
                       "years_with_a_storm": int((same > 0).sum()),
                       "history": [{"year": p.year, "days": int(v)} for p, v in same.items()]})
    return {"first_month": str(days.index[0]), "last_month": str(days.index[-1]), "months": months,
            "check": {"estimates": len(test), "first_month": str(days.index[122]), "mean_error_days": float(np.abs(actual - expected).mean()),
                      "mean_error_days_usual": float(np.abs(actual - usual).mean()), "inside_range": float(inside.mean())}}


def skill_by_lead(long_kp, level):
    """How much better than guessing the average Kp is, by how far ahead. Kp history only."""
    split, rows = pd.Timestamp("2019-01-01", tz="UTC"), []
    d = long_kp.assign(wind_speed_kms=np.nan, bz_gsm_nt=np.nan)
    for label, lead in [("3 hours", 1), ("12 hours", 4), ("1 day", 8), ("3 days", 24), ("1 week", 56),
                        ("27 days", 216), ("2 months", 480), ("6 months", 1440)]:
        x = model_inputs(d, lead).assign(target=d.kp.shift(-lead)).dropna(subset=[*LONG_FEATURES, "target"])
        train, test = x[x.target_time < split], x[x.target_time - lead * STEP >= split]
        p = stage1_candidates()["gradient_boosting"].fit(train[LONG_FEATURES], train.target).predict(test[LONG_FEATURES])
        average = rmse(test.target, np.full(len(test), train.target.mean()))
        storm = test.target >= STORM
        rows.append({"label": label, "hours": 3 * lead, "better_than_average_pct": 100 * (1 - rmse(test.target, p) / average),
                     "storm_periods": int(storm.sum()), "storm_periods_flagged": int((p[storm] >= level).sum())})
    return {"trained_on": "1995-2018", "tested_on": "2019-2025", "alert_level": level, "leads": rows}


def export_live(fitted, backtest, level):
    export_live_model(fitted, backtest, level)
    long_kp = load_long_kp()
    kp = pd.concat([long_kp, load_history()[["time_utc", "kp"]]]).set_index("time_utc").kp
    report = {"monthly": monthly_outlook(kp), "skill": skill_by_lead(long_kp, level)}
    (DATA / "outlook_reference.json").write_text(json.dumps(report, indent=1), encoding="utf-8", newline="\n")


# ---------- run ----------

def period(frame):
    return {"first_target_utc": frame.target_time.min().isoformat(),
            "last_target_utc": frame.target_time.max().isoformat(), "predictions": len(frame),
            "storm_intervals": int((frame.target >= STORM).sum()),
            "missing_wind_or_bz": int((~frame.inputs_complete).sum()) if "inputs_complete" in frame
            else int(frame[["wind", "bz"]].isna().any(axis=1).sum())}


def run(final=False):
    table = build_table(load_long_kp(), load_history())
    pre, study = table[table.target_time < STUDY], table[table.target_time >= STUDY].copy()
    stage1, stage1_name, stage1_scores = fit_stage1(pre)
    study["stage1"] = np.clip(stage1.predict(study[LONG_FEATURES]), 0, 9)
    development = study[study.target_time < TEST[0]]

    blocks = [predictions(development[development.target_time < a],
                          development[(development.target_time >= a) & (development.target_time < b)]) for a, b in BLOCKS]
    validation = pd.concat(blocks, ignore_index=True)
    block_rmse = {n: float(np.mean([rmse(b.target, b[n]) for b in blocks])) for n in ["persistence", *MODELS]}
    selected, best = choose_model(validation, block_rmse)
    level = choose_alert_level(validation, selected)
    scores = score_all(validation, level)
    for name, value in block_rmse.items():
        scores[name]["mean_block_rmse"] = value
    report = {
        "question": "Can recent Kp, solar-wind speed and Bz predict the next three-hour Kp better than persistence?",
        "selected_model": selected, "lowest_validation_rmse_model": best, "alert_level": level,
        "storm_level": STORM,
        "models": {"persistence": {"label": "Persistence (baseline)", "trained_on": "nothing"},
                   **{n: {"label": a, "trained_on": b} for n, (a, b) in MODELS.items()}},
        "stage1": {"chosen": stage1_name, "validation_rmse": stage1_scores, "trained_on": {
            "first_target_utc": pre.target_time.min().isoformat(), "last_target_utc": pre.target_time.max().isoformat(),
            "rows": len(pre), "storm_intervals": int((pre.target >= STORM).sum())}},
        "development": period(development),
        "validation": {**period(validation), "blocks": [
            [a.isoformat(), b.isoformat()] for a, b in BLOCKS], "scores": scores},
        "solar_wind_gain_validation": rmse_difference(validation.target, validation.two_stage_ridge, validation.long_kp),
    }
    if not final:
        return report, None, None

    test_rows = study[study.target_time >= TEST[0]]
    test = predictions(development, test_rows)
    report["test"] = {**period(test), "scores": score_all(test, level)}
    report["solar_wind_gain_test"] = rmse_difference(test.target, test.two_stage_ridge, test.long_kp)
    backtest = pd.concat([validation.assign(split="validation"), test.assign(split="test")], ignore_index=True)
    backtest = backtest.rename(columns={"target_time": "time_utc", "target": "actual"})
    backtest["predicted"], backtest["kp_history_only"] = backtest[selected], backtest["long_kp"]
    backtest = backtest[["time_utc", "split", "actual", "persistence", "predicted", "kp_history_only", "inputs_complete"]]
    fitted = {"selected_model": selected, "stage1": stage1, "stage1_features": LONG_FEATURES,
              "parts": fit_predict(selected, development, test_rows)[1], "stage2_features": STAGE2,
              "sklearn": sklearn.__version__}
    return report, backtest, fitted


def save(report, backtest, fitted):
    csv = backtest.round(4).to_csv(index=False, date_format="%Y-%m-%dT%H:%M:%SZ", lineterminator="\n")
    report |= {
        "trained_at_utc": now_utc().isoformat(), "scikit_learn": sklearn.__version__,
        "history_csv_sha256": quality_report()["csv_sha256"],
        "long_kp_sha256": hashlib.sha256(gzip.decompress(LONG_KP.read_bytes())).hexdigest(),
        "backtest_sha256": hashlib.sha256(csv.encode()).hexdigest(),
        "limitations": [
            "Historical experiment, not a live forecast: it uses definitive Kp and processed NASA OMNI data.",
            "The test months contain few storm-level intervals, so their storm scores are only indicative.",
            "The validation months were used to choose the model and alert level, so those scores are slightly optimistic.",
            "Solar wind that has not yet arrived cannot be known, which limits any model using only past measurements.",
            "Kp is a nonlinear index in steps of one third; predictions are continuous values.",
        ],
        "sources": [{"name": "GFZ Kp (CC BY 4.0)", "url": "https://kp.gfz.de/en/data"},
                    {"name": "NASA SPDF OMNI2", "url": "https://omniweb.gsfc.nasa.gov/html/ow_data.html"}]}
    (DATA / "model_backtest.csv").write_text(csv, encoding="utf-8", newline="")
    (DATA / "model_metrics.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    joblib.dump(fitted, TRAINING / "selected_model.joblib")
    export_live(fitted, backtest, report["alert_level"])


def show(report):
    for split in ("validation", "test"):
        if split not in report:
            continue
        s = report[split]
        print(f"\n{split.upper()}: {s['predictions']} predictions, {s['storm_intervals']} storm-level")
        print(f"{'model':18}{'MAE':>7}{'RMSE':>7}{'hit':>5}{'false':>7}   alert>={report['alert_level']}: hit false starts")
        for name, v in s["scores"].items():
            k, a = v["storm_at_kp5"], v.get("storm_alert", v["storm_at_kp5"])
            print(f"{name:18}{v['mae']:7.3f}{v['rmse']:7.3f}{k['hits']:5}{k['false_alarms']:7}"
                  f"{a['hits']:15}{a['false_alarms']:6}{a['storm_starts_caught']:4}/{a['storm_starts']}")
        v = s["scores"][report["selected_model"]]["rmse_vs_persistence"]
        print("selected minus persistence RMSE:", {k: round(x, 3) for k, x in v.items()})
    print("\nstage 1:", report["stage1"]["chosen"], "| selected:", report["selected_model"],
          "| lowest RMSE:", report["lowest_validation_rmse_model"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--download", action="store_true", help="refresh the long Kp history from GFZ")
    parser.add_argument("--final", action="store_true", help="run the final test and save results for the API")
    parser.add_argument("--export", action="store_true", help="rebuild the live outlook's files from the saved model")
    args = parser.parse_args()
    if args.download:
        print("Saved", download_long_kp(), "GFZ intervals")
    elif args.export:
        saved = json.loads((DATA / "model_metrics.json").read_text(encoding="utf-8"))
        export_live(joblib.load(TRAINING / "selected_model.joblib"), pd.read_csv(DATA / "model_backtest.csv"), saved["alert_level"])
        print("Saved data/live_model.npz and data/outlook_reference.json")
    else:
        result = run(final=args.final)
        if args.final:
            save(*result)
        show(result[0])
