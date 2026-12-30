"""Exercise the distributed exam card with the public SDK and synthetic data only."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import release


class ExamSummaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sdk = release.checked_sdk(release.SDK)
        project = release.ROOT / "components/exam-summary"
        fixtures = ("exams-next", "exam-summary-three", "exam-summary-compact", "exams-empty",
                    "exam-summary-pending", "exam-summary-hidden", "exam-summary-loading",
                    "exam-summary-refreshing", "offline", "source-unavailable", "revoked")
        with tempfile.TemporaryDirectory() as tmp:
            cls.result = json.loads(subprocess.check_output(
                [sys.executable, "-I", "-B", str(sdk / "sdplugin"), "dev", str(project),
                 "--replay", ",".join(fixtures), "--out-dir", tmp],
            ))
            cls.html = Path(cls.result["output"]).read_text(encoding="utf-8")
        cls.frames = {frame["fixture"]: frame for frame in cls.result["frames"]}
        cls.card = json.loads((project / "views/summary.json").read_bytes())

    def test_uses_host_exam_options_and_a_separate_permission(self):
        self.assertEqual({"academic.exams.summary": ">=1.0.0 <2.0.0"}, self.result["requires"])
        self.assertEqual(["academic.exams.summary.read"], self.result["permissions"])
        self.assertEqual([], self.result["network"])
        self.assertEqual(["summary"], self.result["cards"])
        self.assertNotIn("settingsVersions", self.result)
        self.assertEqual({"type": "examSummary", "details": [["place", "seat"], ["type", "count"]]}, self.card)
        for frame in self.frames.values():
            self.assertNotIn("exam", frame)

    def test_summary_shows_one_or_three_without_leaking_hidden_seats(self):
        first = self.frames["exams-next"]["examSummary"]["items"]
        self.assertEqual(1, len(first))
        self.assertNotIn("seat", first[0])
        for fixture in ("exam-summary-three", "exam-summary-compact"):
            summary = self.frames[fixture]["examSummary"]
            self.assertEqual(3, len(summary["items"]))
            self.assertGreaterEqual(summary["count"], 3)
            self.assertTrue(any(item.get("seat") for item in summary["items"]))
            for exam in summary["items"]:
                self.assertIn(exam["title"], self.html)
                self.assertIn(exam["time"], self.html)

    def test_unpublished_details_and_hidden_options(self):
        pending = self.frames["exam-summary-pending"]["examSummary"]["items"][0]
        self.assertEqual("时间待公布", pending["time"])
        self.assertEqual("地点待公布", pending["place"])
        self.assertNotIn("seat", pending)
        self.assertNotIn("type", pending)
        hidden = self.frames["exam-summary-hidden"]["examSummary"]
        self.assertEqual(3, len(hidden["items"]))
        self.assertTrue(all(set(exam) == {"title", "time"} for exam in hidden["items"]))

    def test_empty_loading_refreshing_and_denied_are_distinct(self):
        self.assertEqual("empty", self.frames["exams-empty"]["examSummaryResult"])
        self.assertIn("暂无待参加的考试", self.html)
        self.assertEqual("loading", self.frames["exam-summary-loading"]["examSummaryResult"])
        self.assertNotIn("examSummary", self.frames["exam-summary-loading"])
        for fixture, expected in (("exam-summary-refreshing", "refreshing"), ("offline", "stale")):
            self.assertEqual(expected, self.frames[fixture]["examSummaryResult"])
            self.assertEqual(self.frames["exams-next"]["examSummary"], self.frames[fixture]["examSummary"])
        for fixture, expected in (("revoked", "denied"), ("source-unavailable", "unavailable")):
            self.assertEqual(expected, self.frames[fixture]["examSummaryResult"])
            self.assertNotIn("examSummary", self.frames[fixture])
