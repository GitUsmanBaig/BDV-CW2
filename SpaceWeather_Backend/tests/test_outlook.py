"""Live outlook: the exported model, live-feed cleaning, timing and outages. Runs without scikit-learn."""
import asyncio
import unittest
from unittest.mock import patch

import httpx
import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

import main
import outlook as o

NOW = pd.Timestamp("2026-12-28T14:10:00Z")
OUTLOOK_TEXT = """:Issued: 2026 Dec 28 0739 UTC
#  Date       10.7 cm      A Index    Kp Index
2026 Dec 27     105           5          2
2026 Dec 28     105           5          2
2026 Dec 29     110          35          6
"""


def kp_payload(values=None, end="2026-12-28T12:00Z", n=480):
    """GFZ's format. The last interval is the one still in progress at NOW."""
    times = pd.date_range(end=end, periods=n, freq="3h")
    return {"datetime": [o.iso(t) for t in times], "Kp": list(values if values is not None else np.tile([1.0, 2.0, 3.0], n // 3))}


def minutes(column, value, start="2026-12-27T14:10Z", end=NOW, source="SOLAR1", active=True):
    return [{"time_tag": t.strftime("%Y-%m-%dT%H:%M:%S"), "active": active, "source": source, "overall_quality": 0, column: value}
            for t in pd.date_range(start, end, freq="1min")]


def feeds(updated=NOW, **changes):
    three = [{"time_tag": "2026-12-28T09:00:00", "kp": 1, "observed": "observed"},
             {"time_tag": "2026-12-28T12:00:00", "kp": 2, "observed": "estimated"},
             {"time_tag": "2026-12-28T15:00:00", "kp": 5.33, "observed": "predicted"}]
    raw = {"kp": kp_payload(), "wind": minutes("proton_speed", 500.0), "mag": minutes("bz_gsm", -4.0),
           "noaa_3day": three, "noaa_27day": OUTLOOK_TEXT, **changes}
    return {name: (o.clean_kp(value, updated) if name == "kp" else o.CLEANERS[name](value), o.iso(NOW))
            for name, value in raw.items() if value is not None}


class ModelTests(unittest.TestCase):
    def test_exported_model_matches_the_saved_final_test(self):
        history = main.load_history()
        inputs = o.model_inputs(history)
        saved = main.load_model_results()[1]
        saved = saved[saved.split == "test"]
        rows = inputs[inputs.target_time.isin(pd.to_datetime(saved.time_utc, utc=True))]
        self.assertEqual(len(rows), 488)
        live = o.live_model().predict(rows)
        error = lambda p: np.sqrt(np.mean((p - saved.actual.to_numpy()) ** 2))
        self.assertAlmostEqual(error(live), error(saved.predicted.to_numpy()), delta=0.002)
        self.assertLess(np.abs(live - saved.predicted.to_numpy()).max(), 0.1)  # rounding noise at tree splits
        # The same period gets the same prediction wherever the downloaded history starts.
        later = o.model_inputs(history.iloc[777:].reset_index(drop=True))
        np.testing.assert_array_equal(o.live_model().predict(later[later.target_time.isin(rows.target_time)]), live)
        self.assertEqual(o.live_model().alert_level, main.load_model_results()[0]["alert_level"])

    def test_similar_past_predictions(self):
        calm, stormy = o.live_model().similar(1.0), o.live_model().similar(6.0)
        self.assertEqual(calm["count"], 100)
        self.assertLess(calm["low"], calm["high"])
        self.assertLess(calm["storms"], stormy["storms"])

    def test_monthly_history_uses_the_dashboard_storm_level(self):
        daily = main.load_history().set_index("time_utc").kp.resample("D").max()
        for name, month in [("2026-01", 1), ("2026-10", 10)]:
            saved = next(h for h in o.reference()["monthly"]["months"][month - 1]["history"] if h["year"] == 2026)
            self.assertEqual(saved["days"], int((daily[name] >= 5).sum()))


class TimingTests(unittest.TestCase):
    def test_unfinished_period_is_never_used(self):
        body = o.build_outlook(feeds(), {}, NOW)
        p = body["prediction"]
        self.assertEqual((p["inputs"]["period_start_utc"], p["target_start_utc"]), ("2026-12-28T09:00:00Z", "2026-12-28T12:00:00Z"))
        values = kp_payload()["Kp"]
        values[-1] = 9.0  # the period in progress
        self.assertEqual(o.build_outlook(feeds(kp=kp_payload(values)), {}, NOW)["prediction"]["predicted"], p["predicted"])
        values[-2] = 9.0  # the last completed period must matter, or this test proves nothing
        self.assertGreater(o.build_outlook(feeds(kp=kp_payload(values)), {}, NOW)["prediction"]["predicted"], p["predicted"])

    def test_kp_counts_only_once_gfz_updates_after_the_period(self):
        # At 15:05 GFZ still lists the 12:00-15:00 value from its 14:15 update, which is half finished.
        after = pd.Timestamp("2026-12-28T15:05Z")
        waiting = o.build_outlook(feeds(updated=pd.Timestamp("2026-12-28T14:15Z")), {}, after)["prediction"]
        self.assertEqual((waiting["state"], waiting["target_start_utc"]), ("stale", "2026-12-28T12:00:00Z"))
        ready = o.build_outlook(feeds(updated=pd.Timestamp("2026-12-28T15:04Z")), {}, after)["prediction"]
        self.assertEqual((ready["state"], ready["target_start_utc"]), ("current", "2026-12-28T15:00:00Z"))

    def test_recalculated_predictions_ignore_later_values(self):
        before = o.build_outlook(feeds(), {}, NOW)["recent"]
        values = kp_payload()["Kp"]
        values[-2] = 9.0
        after = o.build_outlook(feeds(kp=kp_payload(values)), {}, NOW)["recent"]
        self.assertIsNotNone(before[-1]["recalculated"])
        self.assertEqual([r["recalculated"] for r in before], [r["recalculated"] for r in after])
        self.assertIsNone(before[0]["recalculated"])  # its solar wind has left the 24-hour feed

    def test_solar_wind_is_binned_by_arrival_at_earth(self):
        # At 500 km/s the trip takes 50 minutes: Bz measured from 08:10 to 11:10 arrives at 09:00-12:00.
        wind = o.clean_minutes(minutes("proton_speed", 500.0), "proton_speed", 150, 3000)
        mag = minutes("bz_gsm", 5.0, end="2026-12-28T08:09Z") + minutes("bz_gsm", -5.0, start="2026-12-28T08:10Z")
        bins = o.three_hour_wind(wind, o.clean_minutes(mag, "bz_gsm", -200, 200))
        self.assertEqual(bins.bz_gsm_nt[pd.Timestamp("2026-12-28T06:00Z")], 5)
        self.assertEqual(bins.bz_gsm_nt[pd.Timestamp("2026-12-28T09:00Z")], -5)

    def test_late_kp_is_marked_stale(self):
        p = o.build_outlook(feeds(), {}, NOW + pd.Timedelta(hours=6))["prediction"]
        self.assertEqual((p["state"], p["target_end_utc"]), ("stale", "2026-12-28T15:00:00Z"))

    def test_forecasts_drop_what_has_passed(self):
        body = o.build_outlook(feeds(), {}, NOW)
        self.assertEqual([r["time_utc"][11:13] for r in body["noaa_3day"]["rows"]], ["12", "15"])
        self.assertEqual([(d["date"], d["kp"]) for d in body["noaa_27day"]["days"]], [("2026-12-28", 2), ("2026-12-29", 6)])
        later = o.build_outlook(feeds(), {}, NOW + pd.Timedelta(days=5))
        self.assertEqual((later["noaa_3day"]["state"], later["noaa_27day"]["state"]), ("unavailable", "unavailable"))

    def test_next_twelve_months_cross_the_year(self):
        months = o.next_months(pd.Timestamp("2027-03-31T23:00Z"))
        self.assertEqual((months[0]["month"], months[-1]["month"], len(months)), ("2027-04", "2028-03", 12))
        self.assertEqual(months[0]["expected"], o.reference()["monthly"]["months"][3]["expected"])


class CleaningTests(unittest.TestCase):
    def test_active_spacecraft_first_and_others_fill_gaps(self):
        rows = minutes("bz_gsm", 1.0, start="2026-12-28T10:00Z", end="2026-12-28T10:01Z")
        rows += minutes("bz_gsm", 9.0, start="2026-12-28T10:00Z", end="2026-12-28T10:02Z", source="ACE", active=False)
        rows += minutes("bz_gsm", 3.0, start="2026-12-28T10:00Z", end="2026-12-28T10:02Z", source="IMAP", active=False)
        rows += [{**rows[0], "time_tag": "2026-12-28T10:03:00", "overall_quality": 1}]
        self.assertEqual(o.clean_minutes(rows, "bz_gsm", -200, 200).tolist(), [1.0, 1.0, 3.0])

    def test_missing_solar_wind_is_flagged_not_invented(self):
        for changed in [{"mag": None}, {"mag": minutes("bz_gsm", -4.0, end="2026-12-28T09:00Z")}]:
            p = o.build_outlook(feeds(**changed), {}, NOW)["prediction"]
            self.assertFalse(p["inputs"]["solar_wind_complete"])
            self.assertIsNone(p["inputs"]["bz_gsm_nt"])
            self.assertTrue(0 <= p["predicted"] <= 9)

    def test_gap_in_kp_history_stops_the_model(self):
        values = kp_payload()["Kp"]
        values[-5] = None
        body = o.build_outlook(feeds(kp=kp_payload(values)), {}, NOW)
        self.assertEqual(body["prediction"]["state"], "unavailable")
        self.assertNotIn("predicted", body["prediction"])
        self.assertIn(None, [r["kp"] for r in body["recent"]])

    def test_broken_feeds_are_rejected(self):
        twice = kp_payload()
        twice["datetime"][1] = twice["datetime"][0]
        for bad in [twice, {"datetime": [], "Kp": []}, {"error": "busy"}]:
            with self.subTest("kp"), self.assertRaises((ValueError, KeyError)):
                o.clean_kp(bad, NOW)
        for name, bad in [("wind", [{"time_tag": "x"}]), ("wind", []),
                          ("mag", minutes("bz_gsm", 9999.0)), ("noaa_3day", []), ("noaa_27day", "<html>error</html>"),
                          ("noaa_27day", OUTLOOK_TEXT.replace("Dec 28     ", "Dec 27     "))]:
            with self.subTest(name), self.assertRaises((ValueError, KeyError, AttributeError)):
                o.CLEANERS[name](bad)


class ServiceTests(unittest.TestCase):
    def run_service(self, service, failing=(), updated="Mon, 28 Dec 2026 14:05:00 GMT"):
        raw = {"kp": kp_payload(), "wind": minutes("proton_speed", 500.0), "mag": minutes("bz_gsm", -4.0),
               "noaa_3day": [{"time_tag": "2026-12-28T15:00:00", "kp": 2, "observed": "predicted"}], "noaa_27day": OUTLOOK_TEXT}
        names = {url: name for name, url in o.FEEDS.items()}

        async def get(_, url, **kwargs):
            name = names[url]
            if name in failing:
                raise httpx.ConnectError("offline")
            extra = {"text": raw[name]} if name == "noaa_27day" else {"json": raw[name]}
            return httpx.Response(200, request=httpx.Request("GET", url), **extra)

        async def head(_, url, **kwargs):
            return httpx.Response(200, request=httpx.Request("HEAD", url), headers={"last-modified": updated} if updated else {})

        with patch("outlook.httpx.AsyncClient.get", new=get), patch("outlook.httpx.AsyncClient.head", new=head):
            return asyncio.run(service.get(NOW))

    def test_one_failing_feed_does_not_hide_the_others(self):
        body = self.run_service(o.OutlookService(), failing=("kp", "noaa_27day"))
        self.assertEqual([body[k]["state"] for k in ("prediction", "noaa_3day", "noaa_27day")], ["unavailable", "current", "unavailable"])
        self.assertEqual((body["recent"], body["noaa_27day"]["days"], len(body["monthly"]["months"])), ([], [], 12))
        self.assertIn("GFZ", body["prediction"]["error"])

    def test_gfz_update_time_is_required(self):
        old = self.run_service(o.OutlookService(), updated="Mon, 28 Dec 2026 11:50:00 GMT")["prediction"]
        self.assertEqual((old["state"], old["target_start_utc"]), ("stale", "2026-12-28T09:00:00Z"))
        self.assertEqual(self.run_service(o.OutlookService(), updated=None)["prediction"]["state"], "unavailable")

    def test_cache_survives_an_outage(self):
        service = o.OutlookService()
        first = self.run_service(service)
        self.assertEqual(self.run_service(service, failing=o.FEEDS)["prediction"], first["prediction"])  # still cached
        service.last_attempt = None
        body = self.run_service(service, failing=o.FEEDS)
        self.assertEqual(body["prediction"]["state"], "cached_after_error")
        self.assertEqual(body["prediction"]["predicted"], first["prediction"]["predicted"])

    def test_total_outage_is_still_a_valid_response(self):
        async def offline(*args, **kwargs):
            raise httpx.ConnectError("offline")
        with patch.object(main, "outlook_service", o.OutlookService()), patch("outlook.httpx.AsyncClient.get", new=offline), \
                patch("outlook.httpx.AsyncClient.head", new=offline):
            response = TestClient(main.app).get("/api/outlook")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["prediction"]["state"], "unavailable")


if __name__ == "__main__":
    unittest.main()
