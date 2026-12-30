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
