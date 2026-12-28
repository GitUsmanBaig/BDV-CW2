# Space weather dashboard: Next.js frontend

The interactive dashboard for CW2. It reads everything from the FastAPI backend in `../SpaceWeather_Backend`. It keeps the verified historical study (GFZ Kp + NASA OMNI, 1 Nov 2025 – 31 Oct 2026) separate from NOAA's live estimated Kp and live aurora forecast. It also tests a model that predicts the next three-hour Kp on past data, and runs that model on live data beside NOAA's own forecasts.

## Run locally (Windows)

Start the backend first, in its own terminal:

```powershell
cd ..\SpaceWeather_Backend
.venv\Scripts\python -m uvicorn main:app --reload --port 8000
```

Then the frontend:

```powershell
cd ..\spaceweather-frontend
npm install
npm run dev
```

Open http://localhost:3000. Requests to `/api/*` are proxied to `http://127.0.0.1:8000` (see `next.config.ts`), so the browser never needs CORS.

Checks: `npx tsc --noEmit` (types), `npm run lint`, `npm run build`.

## Layout

Five tabs, each a dashboard grid: headline numbers on top, charts below, exact values in tooltips and data tables. The tab is in the URL (`#live`, `#outlook`, `#past-year`, `#prediction`, `#methods`), so links and the back button work.

A floating navbar stays on screen: the five tabs, the live status with the current Kp, and an **Explore storms** button that jumps to the storms panel. It narrows once the page is scrolled. Below 1024 px the tabs move into a menu; the button is in the bar from 1280 px and in the menu below 1024 px.

| Tab | Endpoints | What it shows |
| --- | --- | --- |
| Live now | `/api/live` (every 60 s), `/api/aurora` (every 2 min), `/api/history` | A plain-language intro to Kp. Four headline cards: Kp now, storm level, highest chance of aurora, and how today compares with the past year. A rotating globe showing **NOAA's OVATION aurora forecast**: brightness = chance of aurora, colour = current Kp level. The recent Kp line with a Kp scale bar showing where "now" sits. "What this means" for satellites, power grids and radio, paraphrased from the NOAA G-scale. Readings count as old after 600 s (backend `stale` / `cached_after_error`, client-side age, or backend unreachable). Missing data is shown as missing, never as calm. If the aurora map is unavailable, the globe falls back to an illustrative ring sized by Kp, labelled as an illustration. |
| Live outlook | `/api/outlook` (every 5 min) | Our model's prediction for the current three-hour period, with its likely range and storm risk. Observed Kp for the last three days beside NOAA's three-day forecast. NOAA's highest Kp for each of the next 27 days. How quickly predictions lose accuracy further ahead. Expected storm days for each of the next 12 months, over one dot per past year. Late, missing or saved data is always announced; missing data is never shown as calm. |
| Past 12 months | `/api/history?start&end`, `/api/history/export` | One filter row (presets, months or custom UTC dates) that scopes every chart on the tab, plus Download CSV. Five headline cards. A calendar of daily highest Kp with a day-detail panel. Monthly storm share and the Kp distribution. **Storms**: a filterable list (strength, length, month, sort) with a replay of the selected storm (Kp, wind and Bz on one time axis) and an optional side-by-side comparison on shared scales. **Solar wind**: wind speed against Bz coloured by Kp, with brushing, a storm vs no-storm medians table and a linked Kp histogram. |
| Prediction evaluation | `/api/model/metrics`, `/api/model/backtest?split` | Compares a trained model with persistence (Kp stays the same). One switch scopes the tab: the final test (Sep–Oct 2026) or the development months (Mar–Aug 2026). Five headline scores. Actual, predicted and persistence Kp in a movable time window. RMSE improvement for every model with 95% ranges. Storm-level hits, storm starts and false alarms. Predicted against actual Kp. How the model works, and its limits. Every score comes from the backend. |
| Data & methods | `/api/quality`, `/api/live`, `/api/aurora` | A sources table, the cleaning pipeline and backend validation rules, one quality-checks table covering the verified file, the live Kp feed and the aurora map, missing-measurement gaps, limits, and the visualisation principles used. |

## Design decisions

- **Overview first, details on demand.** Headline numbers, then charts, then tooltips and data tables. Chart titles say what the chart shows.
- **One Kp colour scale everywhere**: 7 bands (Quiet 0–2, Unsettled 3, Active 4, G1, G2, G3, G4+), defined once in `src/lib/kp.ts`. Checked with a colour-vision validator: worst neighbouring-band ΔE 10.1 under protan/deutan simulation (target 8) and 16.0 for normal vision (floor 15). Colour is never the only channel: every coloured mark also has a number, label, tooltip and table view. Colour is reserved for data; the interface itself is neutral.
- **Model colours stay out of the Kp scale**: violet for the model, dashed grey for persistence, near-white for actual Kp. NOAA's forecast is a dashed near-white line, because blue was too close to the violet. Checked with the same validator (ΔE at least 18 between violet and either neutral).
- **No dual axes.** Kp, wind and Bz are small multiples on a shared time axis. Bars start at zero.
- **Gaps stay gaps.** Lines break at missing means, and missing live data is shown as missing.
- **Data type labelled on every panel**: observed, live measurement or estimate, official or model forecast, model prediction, or illustration.
- **Aurora brightness rule** (`src/lib/aurora.ts`), shared by the globe shader and its legend: chances below 3% are not drawn (scattered model background), and 70% or more is fully bright.
- **Accessible**: keyboard tabs (arrow keys), a data table behind every chart, text alternatives for charts, and `prefers-reduced-motion` support.
- **Browser-only rendering** (`use(browser())`, because of WebGL, the live clock and polling). The globe's three.js code loads in its own chunk and pauses when hidden or off-screen.

## Deploy on Vercel

Deploy the backend and the frontend as two Vercel projects from the same repository:

1. **Backend**: Root Directory `SpaceWeather_Backend`, FastAPI preset (see its README). Note its HTTPS URL.
2. **Frontend**: Root Directory `spaceweather-frontend`, Next.js preset. Under Environment Variables, set `BACKEND_URL` to the backend URL from step 1 (no trailing slash), then deploy. The rewrite is read at build time, so redeploy after changing it.
3. Because the frontend proxies `/api/*` server-side, the backend does not need `ALLOWED_ORIGINS` for it. If the backend project has Vercel Deployment Protection turned on, the proxy will be refused: allow public access to the backend or add a protection bypass.
4. Check the deployed site: the Live indicator, the aurora globe, a period change, the CSV download, the Live outlook and Prediction evaluation tabs, and `/api/health` through the frontend's domain.

## Structure

```
src/app/            layout, page (Suspense shell), global theme
src/components/     Dashboard (tabs), Header (floating navbar), Footer, BrandMark, state (tab, filters, selections), ui (panels, cards, controls, tables)
  globe/            Globe (three.js: dotted Earth, atmosphere, OVATION aurora shell, fallback Kp ring), GlobeView
  live/             LiveView, useLiveData (live Kp + aurora map status)
  outlook/          OutlookView, OutlookCharts (timeline, 27-day outlook, skill by lead time, monthly storm days)
  history/          PastYearView (filter bar, cards), YearCalendar, DayDetail, YearCharts
  storms/           StormsPanel (list, replay, comparison)
  explorer/         SolarWindExplorer
  model/            ModelView, BacktestChart (time window), ModelCharts (comparison, storm outcomes, scatter)
  methods/          MethodsView
  charts/           ReplayCharts, shared chart helpers
src/lib/            api (SWR hooks), kp (scale + impacts), aurora, derive, format, live, hooks, types
```

Land outlines come from Natural Earth via the `world-atlas` package. The fallback aurora ring is a simplified illustration centred on the geomagnetic pole; its size follows Kp, but it is not a physical model.
