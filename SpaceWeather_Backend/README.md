# Space Weather Python Backend

The web backend is in **main.py**, with the live outlook in **outlook.py**; **train_model.py** trains the forecasting model offline. The package includes your corrected workbook, a validated CSV, its quality manifest, tests and Vercel configuration. No frontend is needed to run and inspect the API.

## Run on Windows

Install Python 3.12. Extract the ZIP, open the `SpaceWeather_Backend` folder in VS Code, then open Terminal > New Terminal in that folder.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000/docs. Expand an endpoint, choose **Try it out**, then **Execute**. Keep the terminal open. Stop with Ctrl+C.

On macOS/Linux, use `python3.12 -m venv .venv`, then `.venv/bin/python` instead of `.venv\Scripts\python` in the commands above.

## API routes

| Route | Output |
| --- | --- |
| `/api/health` | Service status and historical row count |
| `/api/history` | Historical records, summary, monthly rates, histogram, observed storm-level runs and solar-wind group summaries |
| `/api/history?start=2026-01-01&end=2026-01-31` | The same results for January; both dates inclusive |
| `/api/history/export?start=2026-01-01&end=2026-01-31` | Selected records as a downloadable CSV |
| `/api/quality` | Counts, gaps, source links, cleaning rules and file checksums |
| `/api/live` | NOAA estimated Kp, recent records, summary, histogram, cleaning counts, timestamps and freshness |
| `/api/aurora` | NOAA OVATION aurora forecast: percent chance of visible aurora on a 1° grid (360 × 181), forecast and observation times, hemisphere summary, cleaning counts and freshness |
| `/api/model/metrics` | Model comparison: MAE, RMSE, uncertainty ranges, storm hits, misses and false alarms, dates, sample counts and limitations |
| `/api/model/backtest?split=test` | Actual, persistence and predicted Kp for each interval; `split` is `test` (default), `validation` or `all` |
| `/api/outlook` | Live outlook: our model's prediction for the current three-hour period, recent Kp, NOAA's 3-day and 27-day forecasts, and expected storm days for the next 12 months |

All timestamps are UTC. Historical data cover 1 November 2025–31 October 2026: 2,920 intervals, no failed NASA timestamp matches, 132 missing wind means, and 125 missing Bz means. These gaps are retained because a mean requires all three valid hourly measurements. Every GFZ value in this snapshot has status `def`.

## Connect your frontend later

```javascript
const response = await fetch(
  'http://127.0.0.1:8000/api/history?start=2026-01-01&end=2026-01-31'
);
if (!response.ok) throw new Error('Historical request failed');
const result = await response.json();
console.log(result.summary, result.rows);
```

CORS allows `http://localhost:3000` and `http://127.0.0.1:3000`. For direct browser requests from a deployed frontend, set the backend environment variable `ALLOWED_ORIGINS` to the frontend's exact HTTPS origin. Separate several origins with commas. If Next.js proxies requests through its own server, browser CORS is not required for that server-to-server connection. This is a public-data, read-only API; CORS is not authentication.

## Live-data behaviour

- Python fetches https://services.swpc.noaa.gov/json/planetary_k_index_1m.json on request. It uses fractional `estimated_kp`, not integer `kp_index`.
- The cleaner parses UTC timestamps, removes identical source records, quarantines conflicting timestamps, and preserves invalid numerical estimates as null gaps. It excludes missing/invalid times and observations more than two minutes in the future.
- The API caches requests for 55 seconds per process. The later frontend should poll approximately every 60 seconds while open. There is no permanent background polling loop.
- Check `state`: `current`, `stale`, `cached_after_error`, or `unavailable`. Show the observation time `latest.time_utc`, retrieval time `retrieved_at_utc`, and `age_seconds` separately. These are estimates of a three-hour index, updated frequently; each minute is not a separate physical storm.
- A latest valid observation older than 600 seconds (10 minutes) is stale. If `latest_record_missing` is true, the newest source record lacks an estimate; `latest` contains an older valid observation and must be labelled accordingly.
- During a NOAA failure, previously cached values keep their original timestamps. With no cached values, the endpoint returns HTTP 200 with `state: unavailable`, `latest: null`, and empty rows. The frontend must inspect the state. Missing data must not become zero or calm.
- Memory cache is lost when the process restarts and is not shared across Vercel instances. Persistent fallback or continuous archiving requires separate storage and scheduling.
- Historical and live data stay separate. NOAA estimates are never silently appended to the fixed historical study.

## Aurora-map behaviour

- Python fetches https://services.swpc.noaa.gov/json/ovation_aurora_latest.json on request. It comes from NOAA's OVATION Prime model, a short-range forecast (about 30–90 minutes ahead) driven by solar wind measured upstream of Earth. It is a model output, not an observation.
- Each `[longitude, latitude, value]` cell must be a finite number on the integer 1° grid (longitude 0–359 or −180–179, latitude −90–90), with a value from 0 to 100%. Invalid cells are counted and dropped. Identical repeats are removed, and cells listed with different values are left missing rather than guessed. A map with under 90% valid cells is rejected. The observation time must not be in the future, and the forecast time must not precede it.
- `grid.values` lists the cells row by row from latitude −90 to 90, with longitude 0 to 359 in each row; invalid cells are `null`. `summary` gives each hemisphere's highest chance and the lowest latitude where the chance reaches 10%.
- The cache, states (`current`, `stale`, `cached_after_error`, `unavailable`) and the 600-second staleness rule match `/api/live`. Age is measured from the OVATION observation time. NOAA republishes the map roughly every three minutes.
- Responses over 1 KB are gzip-compressed. The aurora grid shrinks from about 134 KB to about 3 KB.

## Refresh your historical workbook later

Refresh Power Query, save Excel, then replace `inputs/Historical_Combined.xlsx` locally. Run:

```powershell
.venv\Scripts\python main.py --prepare inputs/Historical_Combined.xlsx
```

The script reads the worksheet `Historical_Combined`. Required columns are `DateTimeUTC`, `Kp`, `KpStatus`, `WindSpeed_kms`, `BzGSM_nT`, `WindValidHours`, `BzValidHours`, `HoursInBin`, and `UniqueHours`. `StormLevel` is recalculated from Kp >= 5. The study period is fixed in the `START` and `END` constants.

The preparation fails on DST shifts, duplicates, incomplete timestamp coverage, bad numeric values or inconsistent hourly counts. It does not automatically repair or impute these. Restart the API after preparation, because historical data are cached. Commit `data/historical.csv` and `data/quality.json` together.

## Tests

```powershell
.venv\Scripts\python -m unittest discover -s tests -v
```

The 48 tests cover the forecasting model (input timing, leakage, split dates, storm scores, saved results), the live outlook (exported model, unfinished periods, solar-wind timing, late data, outages), the real dataset, date filtering, CSV export, UTC boundaries, failed joins, malformed live data, duplicates, outages, staleness, CORS, and the aurora grid's cleaning, rejection rules, outage fallback and compression. Synthetic records are confined to tests and never used as research observations.

## Forecasting model

**Question:** can recent Kp, solar-wind speed and Bz predict the next three-hour Kp more accurately than persistence (assuming Kp stays the same)?

```powershell
.venv\Scripts\python -m pip install -r requirements-train.txt
.venv\Scripts\python train_model.py            # validation only
.venv\Scripts\python train_model.py --final    # also runs the final test and saves results
```

- **Timing:** the row labelled 06:00 is complete at 09:00 and predicts the row labelled 09:00.
- **Stage 1** learns how Kp behaves from GFZ definitive Kp, 1995 to October 2025 (89,664 examples, 2,436 storm-level). It is gradient boosting, chosen over Ridge on November 2022 - October 2025. All of this precedes the study year.
- **Stage 2** is a Ridge regression that corrects stage 1 using the study year's wind speed, Bz, wind speed x southward Bz, recent changes and missing-data flags. Gaps are filled with training-data medians.
- **Validation:** three two-month blocks, March-August 2026, each predicted from earlier data only. July-August alone was unsuitable because it holds most of the missing solar-wind data.
- **Selection rule:** lowest mean RMSE over the blocks; if a simpler model is statistically tied, use the simpler one. The storm alert level (predicted Kp >= 4.1) maximises hits / (hits + misses + false alarms) on the same blocks.
- **Final test:** September-October 2026, not used to choose the model, settings or alert level.

| Final test, 488 predictions | MAE | RMSE |
| --- | --- | --- |
| Persistence | 0.658 | 0.882 |
| Stage 1 only (Kp history) | 0.613 | 0.806 |
| **Two-stage (selected)** | **0.592** | **0.783** |

RMSE is 0.099 lower than persistence (95% range 0.061 to 0.132). Adding solar wind lowers it by 0.023 (0.004 to 0.043). The test has only 8 storm-level intervals, so its storm scores are indicative only: 4 hits and 8 false alarms at the 4.1 alert level, against 2 and 6 for persistence.

Results are saved in `data/model_metrics.json` and `data/model_backtest.csv`. The server only reads these files, so scikit-learn is not deployed. If `historical.csv` changes, the model routes return 503 until you run `--final` again. These scores come from past data; the live outlook below uses the same model. GFZ Kp is licensed CC BY 4.0.

## Live outlook

`/api/outlook` needs no database. On request it fetches five public feeds together, caches them for about five minutes per process, and calculates everything from them.

- **Our prediction** uses the model from the final test, unchanged. `train_model.py --export` (also run by `--final`) writes it to `data/live_model.npz` as plain numbers, and `outlook.py` evaluates it with numpy. Training and the live route build their inputs with the same function, `model_inputs()`.
- **It covers the three-hour period in progress**, because the model predicts the period after the last completed one. GFZ also lists the unfinished period, and its files are not updated continuously. A value counts only if GFZ's last update came after the period ended. Until then, `state` is `stale` and the previous prediction is shown.
- **Solar wind** comes from NOAA's one-minute feed (last 24 hours). NOAA's active spacecraft is used first; the others fill its gaps. Each minute is shifted by the travel time to Earth (1.5 million km / speed), because NASA's hourly data is also shifted before averaging. An hour needs 20 valid minutes, and a three-hour mean needs all three hours. Missing means are flagged and filled with training medians, as in training.
- **Likely range and storm risk** come from what really happened after the 100 most similar predictions of March-October 2026.
- **Recalculated predictions** for the last day are worked out from today's data. They were not stored at the time.
- **Monthly storm days** (`data/outlook_reference.json`): each month's average count of days reaching Kp 5 since 1995, multiplied by a factor halfway between 1 and (last 12 months / long-run average). Estimating each period only from earlier data, 3 to 14 months ahead, the error averaged 1.9 days, against 2.3 for the plain monthly average; 83% of months fell inside the range. These are counts, never dates.
- **States:** each part has its own `state` (`current`, `stale`, `cached_after_error`, `unavailable`) and `error`, so one failing feed does not hide the others.

Rolling means carry tiny rounding noise that can tip a tree split, so live inputs are rounded to 9 decimals. On the final test this gives RMSE 0.784 instead of 0.783. Live accuracy may be lower than in the test: the feeds are preliminary and less thoroughly checked than NASA's processed data.

## Deploy on Vercel when ready

1. Push this folder to a Git repository, including `main.py`, `outlook.py`, `requirements.txt`, `.python-version`, `vercel.json`, and `data/`. Keep `.venv`, local `inputs`, and secrets out of Git.
2. Import the repository in Vercel. Select this backend directory as **Root Directory** if it is inside a larger repository. Use the **FastAPI** framework preset; the supplied configuration declares it.
3. Set `ALLOWED_ORIGINS` to the eventual frontend origin if browsers will call Python directly.
4. Deploy and check `/api/health`, `/docs`, `/api/history`, `/api/live` and `/api/outlook`. Ensure deployment access settings allow the intended frontend to reach it.
5. Use the deployed HTTPS backend URL in your frontend. The included CSV travels with the backend; Vercel cannot read a file path on your laptop.

Deployment has not been performed. Official deployment documentation: https://vercel.com/docs/frameworks/backend/fastapi

## Meaning and limits

Kp >= 5 identifies storm-level intervals. A run is consecutive observed threshold intervals, not an independently validated physical event. Filter boundaries can truncate runs; inspect `boundary_note`. Kp is nonlinear, so its mean is descriptive only. Histograms use [0,1), [1,2), …, [8,9), and a final bin for 9. Wind and Bz group summaries include valid sample counts and quartiles. These are descriptive associations, not causal estimates, forecasts or operational warnings. Three-hour averaging can hide shorter disturbances.

Keep your genuine Power Query screenshots and development log. Review and acknowledge AI assistance as required by the coursework. This package does not invent personal development evidence.

Sources: https://kp.gfz.de/en/data ; https://omniweb.gsfc.nasa.gov/html/ow_data.html ; https://www.swpc.noaa.gov/products/planetary-k-index
