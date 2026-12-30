"""Exercise the actual week-view project with the public SDK and synthetic data."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import release


class WeekViewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sdk = release.checked_sdk(release.SDK)

    def preview(self, scenes, settings=None):
        with tempfile.TemporaryDirectory() as tmp:
            command = [sys.executable, "-I", "-B", str(self.sdk / "sdplugin"), "dev",
                       str(release.ROOT / "components/week-view"), "--replay", scenes, "--out-dir", tmp]
            if settings is not None:
                options = Path(tmp) / "settings.json"
                options.write_text(json.dumps(settings), encoding="utf-8")
                command += ["--settings", str(options)]
            result = json.loads(subprocess.check_output(command))
            return result, Path(result["output"]).read_text(encoding="utf-8")

    def test_week_is_the_only_reader_and_uses_the_local_cache(self):
        result, html = self.preview("week-current,week-empty,week-partial,week-overflow,offline,source-unavailable")
        self.assertEqual({"schedule.week": ">=1.0.0 <2.0.0"}, result["requires"])
        self.assertEqual(["schedule.week.read"], result["permissions"])
        self.assertEqual([], result["network"])
        self.assertEqual(["week"], result["cards"])
        self.assertEqual(["timetable"], result["pages"])
        self.assertEqual({"week": 1}, result["settingsVersions"])
        self.assertNotIn("课前准备", html)
        current, empty, partial, overflow, offline, missing = result["frames"]
        self.assertEqual(7, len(current["week"]))
        self.assertEqual(current["week"], offline["week"])
        self.assertEqual("empty", empty["weekResult"])
        self.assertEqual("partial", partial["weekResult"])
        self.assertFalse(partial["week"][3]["known"])
        self.assertEqual(2, overflow["week"][0]["omitted"])
        self.assertEqual("unavailable", missing["weekResult"])
        self.assertNotIn("week", missing)

    def test_note_is_optional_and_independent_between_overview_and_page(self):
        settings = {"cards": {"week": {"memo": "on", "note": "实验课带护目镜"}},
                    "pages": {"timetable": {"week": {"note": "带好小组报告"}}}}
        _, html = self.preview("week-current", settings)
        self.assertIn("实验课带护目镜", html)
        self.assertNotIn("带好小组报告", html)
        settings["cards"]["week"]["memo"] = "off"
        settings["pages"]["timetable"]["week"]["memo"] = "on"
        _, html = self.preview("week-current", settings)
        self.assertNotIn("实验课带护目镜", html)
        self.assertIn("带好小组报告", html)
        result, html = self.preview("revoked", settings)
        self.assertEqual("denied", result["frames"][0]["weekResult"])
        self.assertNotIn("week", result["frames"][0])
        self.assertNotIn("带好小组报告", html)
