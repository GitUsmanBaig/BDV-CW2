"""Saved model results and their API routes. Runs without scikit-learn, like the web server."""
import json
import math
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import main


class ModelApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        main.load_model_results.cache_clear()
        self.addCleanup(main.load_model_results.cache_clear)

    def test_metrics_match_backtest_rows(self):
        metrics = self.client.get("/api/model/metrics").json()
        for split in ("validation", "test"):
            rows = self.client.get(f"/api/model/backtest?split={split}").json()["rows"]
            self.assertEqual(len(rows), metrics[split]["predictions"])
            self.assertEqual(sum(r["actual"] >= 5 for r in rows), metrics[split]["storm_intervals"])
            for column, model in [("predicted", metrics["selected_model"]), ("persistence", "persistence")]:
                gaps = [r[column] - r["actual"] for r in rows]
                score = metrics[split]["scores"][model]
                self.assertAlmostEqual(sum(map(abs, gaps)) / len(gaps), score["mae"], places=3)
                self.assertAlmostEqual(math.sqrt(sum(g * g for g in gaps) / len(gaps)), score["rmse"], places=3)

    def test_actual_and_persistence_match_the_history(self):
        kp = main.load_history().set_index("time_utc").kp
        rows = self.client.get("/api/model/backtest?split=all").json()["rows"]
        self.assertEqual(len({r["time_utc"] for r in rows}), len(rows))
        for r in rows:
            t = main.pd.Timestamp(r["time_utc"])
            self.assertAlmostEqual(r["actual"], kp[t], places=3)
            self.assertAlmostEqual(r["persistence"], kp[t - main.pd.Timedelta(hours=3)], places=3)

    def test_default_is_the_final_test_period(self):
        body = self.client.get("/api/model/backtest").json()
        self.assertEqual((body["split"], body["count"]), ("test", 488))
        self.assertEqual(body["rows"][0]["time_utc"], "2026-09-01T00:00:00Z")
        self.assertEqual(body["rows"][-1]["time_utc"], "2026-10-31T21:00:00Z")

    def test_unknown_split_is_rejected(self):
        self.assertEqual(self.client.get("/api/model/backtest?split=future").status_code, 422)

    def test_results_from_another_dataset_are_refused(self):
        with patch.object(main, "quality_report", return_value={"csv_sha256": "different"}):
            for route in ("metrics", "backtest"):
                self.assertEqual(self.client.get(f"/api/model/{route}").status_code, 503)

    def test_metrics_are_valid_json_without_nan(self):
        json.loads((main.DATA / "model_metrics.json").read_text(encoding="utf-8"),
                   parse_constant=lambda x: self.fail(f"{x} in metrics"))


if __name__ == "__main__":
    unittest.main()
