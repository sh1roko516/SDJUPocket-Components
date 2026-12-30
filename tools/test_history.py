"""History is authenticated independently and survives expiry."""
from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import release


class HistoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with patch.object(release.time, "time_ns", return_value=2_000_000_000_000_000_000):
            cls.base = release.previous_catalog(4, None)
        assert cls.base["sequence"] == 2

    def setUp(self):
        self.old = deepcopy(self.base)
        self.new = dict(deepcopy(self.base), sequence=4)
        self.row = self.new["entries"][0]

    def test_expired_catalog_allows_resigning_unchanged_bytes(self):
        self.new.update(issuedAtMillis=self.old["expiresAtMillis"])
        release.check_history(self.old, self.new)

    def test_previous_release_must_be_signed_and_match_tag(self):
        with self.assertRaisesRegex(ValueError, "release sequence"):
            release.previous_catalog(3, None)
        with self.assertRaisesRegex(ValueError, "required"):
            release.previous_catalog(5, None)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog-4.json"
            raw = (release.ROOT / "compat/catalog-2.json").read_bytes()
            path.write_bytes(raw)
            with self.assertRaisesRegex(ValueError, "bundled preview"):
                release.previous_catalog(4, path)
            with self.assertRaisesRegex(ValueError, "tag/index"):
                release.previous_catalog(5, path)
            path.write_bytes(b'{"schema":1}')
            with self.assertRaisesRegex(ValueError, "signed"):
                release.previous_catalog(5, path)
            with self.assertRaisesRegex(ValueError, "earlier release"):
                release.previous_catalog(5, release.ROOT / "compat/catalog-2.json")

    def test_identity_and_version_are_monotonic(self):
        for fields in [{"sequence": 2}, {"source": "other"}, {"issuedAtMillis": "1000000000000"}, {"entries": []}]:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                release.check_history(self.old, dict(self.new, **fields))
        for fields in [{"author": "Other"}, {"channel": "preview"}, {"version": "0.1.0"},
                       {"sha256": "b" * 64}, {"minSafeVersion": "0.0.9"}]:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                release.check_history(self.old, dict(self.new, entries=[dict(self.row, **fields)]))

    def test_revoked_status_and_list_both_survive(self):
        self.old["entries"][0].update(status="revoked", revokedVersions=["0.1.0"])
        self.row.update(version="0.1.2", revokedVersions=["0.1.0"])
        with self.assertRaisesRegex(ValueError, "Lost revocation"):
            release.check_history(self.old, self.new)
        self.row.update(revokedVersions=["0.1.1"])
        with self.assertRaisesRegex(ValueError, "Lost revocation"):
            release.check_history(self.old, self.new)
        self.row.update(minSafeVersion="0.1.1")
        release.check_history(self.old, self.new)

    def test_new_channel_cannot_rewrite_history_or_revive_blocked_content(self):
        preview = dict(self.row, channel="preview")
        self.new["entries"].append(preview)
        self.row.update(version="0.1.2", sha256="c" * 64)
        preview.update(sha256="a" * 64)
        with self.assertRaisesRegex(ValueError, "changed content"):
            release.check_history(self.old, self.new)
        preview.update(sha256=self.old["entries"][0]["sha256"])
        self.row.update(revokedVersions=["0.1.1"])
        with self.assertRaisesRegex(ValueError, "Blocked active"):
            release.check_history(self.old, self.new)

    def test_plan_uses_strictest_cross_channel_restriction_for_rollback_and_bundled_recovery(self):
        self.row.update(version="0.1.2", sha256="c" * 64)
        preview = dict(self.row, channel="preview", version="0.1.3", minSafeVersion="0.1.2")
        self.new["entries"].insert(0, preview)
        for expected in ("below-minimum", "revoked"):
            with self.subTest(expected=expected):
                report = release.changes(self.old, self.new, self.old)
                self.assertEqual(expected, report["entries"][1]["rollback"])
                self.assertEqual(expected, report["bundled"][0]["restriction"])
                self.assertIsNone(report["entries"][0]["rollback"])
                self.assertEqual("0.1.2", report["entries"][1]["minSafeVersion"])
            preview["revokedVersions"] = ["0.1.1"]

    def test_plan_separates_prior_version_from_bundled_recovery(self):
        self.old["entries"][0].update(version="0.1.2", sha256="1" * 64)
        self.row.update(version="0.2.0", sha256="2" * 64, minSafeVersion="0.1.2", apiMin=6,
                        permissions=["schedule.week.read"])
        report = release.changes(self.old, self.new, self.base)
        change = report["entries"][0]
        self.assertEqual("eligible", change["rollback"])
        self.assertEqual("below-minimum", report["bundled"][0]["restriction"])
        self.assertEqual(["schedule.week.read"], change["addedPermissions"])
        self.assertEqual(sorted(self.old["entries"][0]["permissions"]), change["removedPermissions"])
        self.assertEqual((5, 6), (change["fromApiMin"], change["apiMin"]))

    def test_plan_distinguishes_delisting_from_revocation(self):
        self.row.update(status="delisted", reason="Maintenance")
        report = release.changes(self.old, self.new, self.old)
        self.assertEqual("channel-delisted", report["bundled"][0]["restriction"])
        self.assertIsNone(report["entries"][0]["rollback"])
        self.row.update(status="revoked")
        report = release.changes(self.old, self.new, self.old)
        self.assertEqual("revoked", report["bundled"][0]["restriction"])
        self.assertEqual("revoked", report["entries"][0]["rollback"])

    def test_invalid_versions_on_new_delisted_channel_are_rejected_before_signing(self):
        extra = dict(self.row, channel="preview", status="delisted", reason="Maintenance")
        for fields in [{"version": "0.01.0"}, {"revokedVersions": ["bad"]}]:
            self.new["entries"] = [self.row, dict(extra, **fields)]
            with self.subTest(fields=fields), self.assertRaisesRegex(ValueError, "version numbers"):
                release.changes(self.old, self.new, self.old)
