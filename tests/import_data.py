"""Run with python3 -m unittest discover -s tests -p 'import_data.py'."""
import csv
import unittest

from update_data import OUT, PHASE_ONE_FINAL_RUN, PHASE_TWO_FINAL_RUN, phase_two_rows


class Histories(unittest.TestCase):
    def test_end_with_the_final_runs(self):
        for path, final in [(OUT, PHASE_ONE_FINAL_RUN), (OUT.with_name("phase-two.csv"), PHASE_TWO_FINAL_RUN)]:
            with path.open() as f:
                self.assertEqual(max(row["snapshot_ts"] for row in csv.DictReader(f)), final)


class PhaseTwoImport(unittest.TestCase):
    def test_provisional_zero_and_missing_scores(self):
        # A provisional team has real zeroes; a pending team has no scores.
        snapshot = {
            "generatedAt": "2026-11-29T17:18:45.019Z",  # First published run.
            "maximumScore": 100,  # Judge's composite-score scale.
            "teams": [{
                "owner": "scored", "repository": "scored/teleport-contest",
                "commit": "revision", "rankEligible": True,
                "composite": 0,  # Zero is a score, not an absent evaluation.
                "correctness": {"score": 0, "status": "complete", "components": [{
                    "id": "livesnap", "points": 25,  # Each component is out of 25.
                    "pointsEarned": 0, "passing": 0, "cases": 161,  # First run's case count.
                    "status": "complete",
                }]},
                "maintainability": {"score": 75, "status": "provisional",
                                    "diffReadabilityPoints": 25},  # Assumed readability points.
                "readability": {"score": None, "status": "pending"},
            }, {"owner": "pending", "rankEligible": False}],
        }
        scored, pending = phase_two_rows(snapshot, "upstream-commit", {})
        self.assertEqual(scored["snapshot_ts"], snapshot["generatedAt"])
        self.assertEqual(scored["fork"], snapshot["teams"][0]["repository"])
        self.assertEqual(scored["revision"], snapshot["teams"][0]["commit"])
        self.assertEqual(scored["composite"], 0)  # Preserve a measured zero.
        self.assertEqual(scored["livesnap_points"], 0)  # Preserve component zeroes too.
        self.assertEqual(scored["readability"], "")
        self.assertEqual(scored["maintainability_status"], "provisional")
        self.assertEqual(scored["rank_eligible"], "true")
        self.assertEqual(pending["composite"], "")
        self.assertEqual(pending["correctness"], "")
        self.assertEqual(pending["rank_eligible"], "false")
