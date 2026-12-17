"""Regression tests for pregame feature integrity."""
import unittest
import pandas as pd

from training.preprocessing.features import _schedule_rest_days, feature_columns


class FeatureIntegrityTests(unittest.TestCase):
    def test_rest_days_uses_real_calendar_dates(self):
        schedule = pd.DataFrame([
            {"gameday": "2026-09-01", "home_team": "BUF", "away_team": "NYJ"},
            {"gameday": "2026-09-08", "home_team": "MIA", "away_team": "BUF"},
            {"gameday": "2026-09-22", "home_team": "BUF", "away_team": "NE"},
        ])
        self.assertEqual(_schedule_rest_days(schedule, "BUF", "2026-09-22"), 14.0)

    def test_missing_rates_are_not_fabricated_as_features(self):
        cols = feature_columns()
        self.assertNotIn("diff_L4_success_rate", cols)
        self.assertNotIn("diff_L4_third_down", cols)
        self.assertNotIn("diff_L4_red_zone_td", cols)


if __name__ == "__main__":
    unittest.main()
