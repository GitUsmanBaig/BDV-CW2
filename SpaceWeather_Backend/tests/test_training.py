"""Leakage, split and scoring checks for train_model.py (needs requirements-train.txt)."""
import unittest

import numpy as np
import pandas as pd

from main import load_history

try:
    import train_model as tm
except ModuleNotFoundError as exc:
    if exc.name not in {"sklearn", "joblib"}:
        raise
    tm = None


@unittest.skipIf(tm is None, "scikit-learn is not installed")
class TrainingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.long_kp, cls.history = tm.load_long_kp(), load_history()
        cls.table = tm.build_table(cls.long_kp, cls.history)
        cls.study = cls.table[cls.table.target_time >= tm.STUDY]

    def test_timing_of_inputs_and_target(self):
        kp = self.history.set_index("time_utc").kp
        row = self.table[self.table.target_time == pd.Timestamp("2026-03-10T09:00Z")].iloc[0]
        self.assertEqual(row.target, kp["2026-03-10T09:00Z"])
        self.assertEqual(row.kp_now, kp["2026-03-10T06:00Z"])
        self.assertEqual(row.kp_lag3, kp["2026-03-09T21:00Z"])
        self.assertEqual(row.kp_27d, kp["2026-02-11T09:00Z"])
        self.assertEqual(row.wind, self.history.set_index("time_utc").wind_speed_kms["2026-03-10T06:00Z"])

    def test_inputs_ignore_everything_from_the_target_onwards(self):
        cut = pd.Timestamp("2026-04-15T12:00Z")
        changed = self.history.copy()
        future = changed.time_utc >= cut
        changed.loc[future, ["kp", "wind_speed_kms", "bz_gsm_nt"]] = [9.0, 1500.0, -60.0]
        other = tm.build_table(self.long_kp, changed)
        inputs = [c for c in self.table if c not in {"target", "target_time"}]
        keep = self.table.target_time <= cut
        pd.testing.assert_frame_equal(self.table.loc[keep, inputs], other.loc[other.target_time <= cut, inputs])
        # The same change must be visible one step later, or this test proves nothing.
        after = cut + tm.STEP
        self.assertEqual(other[other.target_time == after].kp_now.iloc[0], 9.0)

    def test_periods_do_not_overlap(self):
        self.assertLess(self.long_kp.time_utc.max(), tm.STUDY)
        for (_, end), (start, _) in zip(tm.BLOCKS, tm.BLOCKS[1:]):
            self.assertEqual(end, start)
        self.assertEqual(tm.BLOCKS[-1][1], tm.TEST[0])
        self.assertEqual(len(self.study), 2920)
        self.assertEqual(int((self.study.target_time >= tm.TEST[0]).sum()), 488)

    def test_long_history_rejects_gaps_and_study_dates(self):
        with self.assertRaisesRegex(ValueError, "gaps"):
            tm.check_long_kp(self.long_kp.drop(index=100))
        extra = pd.DataFrame({"time_utc": [tm.STUDY], "kp": [1.0]})
        with self.assertRaisesRegex(ValueError, "study period"):
            tm.check_long_kp(pd.concat([self.long_kp, extra], ignore_index=True))

    def test_predictions_do_not_use_target_values_of_new_rows(self):
        rows = self.study.assign(stage1=self.study.kp_now).copy()
        train, new = rows.iloc[:600], rows.iloc[600:640]
        for name in ("ridge_kp_solar", "two_stage_ridge"):
            normal = tm.fit_predict(name, train, new)[0]
            np.testing.assert_allclose(normal, tm.fit_predict(name, train, new.assign(target=9.0))[0])

    def test_storm_scores(self):
        s = tm.storm_scores([5, 5, 6, 2, 2], [5, 3, 4.5, 5, 1], [2, 5, 4, 2, 2], 4.5)
        self.assertEqual((s["hits"], s["misses"], s["false_alarms"], s["correct_quiet"]), (2, 1, 1, 1))
        self.assertEqual((s["storm_starts"], s["storm_starts_caught"]), (2, 2))
        self.assertEqual(s["critical_success_index"], 0.5)

    def test_persistence_never_catches_a_storm_start(self):
        s = tm.storm_scores(self.study.target, self.study.kp_now, self.study.kp_now, 5.0)
        self.assertGreater(s["storm_starts"], 0)
        self.assertEqual(s["storm_starts_caught"], 0)


if __name__ == "__main__":
    unittest.main()
