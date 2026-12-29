"""Build from the pinned SDK. Exercise verification with an ephemeral, never-trusted signer."""
import hashlib
import base64
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import release


class ComponentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.sdk = release.checked_sdk(release.SDK)
        cls.folder, cls.reference = release.build(cls.sdk, cls.root)
        cls.index = cls.root / "demo.json"
        subprocess.run(["java", str(cls.sdk / "catalog/SignCatalog.java"), str(release.METADATA),
                        str(cls.folder), str(cls.index), "--demo"], check=True)
        cls.demo = cls.index.read_bytes()
        cls.body = json.loads(base64.b64decode("".join(json.loads(cls.demo)["payload"])))
        cls.fingerprint = hashlib.sha256(base64.b64decode(cls.body["publicKey"])).hexdigest()

    def test_previous_package_reproducible_and_permissions_stable(self):
        baseline = release.component(self.sdk, release.ROOT / "compat/study-day-0.1.1", self.root)
        self.assertEqual(baseline["sha256"], "8b80cd4d19d10f76306c58b9033379d2cb6ab94c9865b7dc7520b3faec4123e5")
        current = next(e for e in self.reference["entries"] if e["id"] == baseline["id"])
        self.assertEqual(current["permissions"], baseline["permissions"])
        self.assertEqual(current["apiMin"], 5)

    def test_existing_card_choices_migrate_without_user_review(self):
        def settings(project):
            manifest = json.loads((release.ROOT / project / "manifest.json").read_bytes())
            return next(card["settings"] for card in manifest["cards"] if card["id"] == "day")

        old = settings("compat/study-day-0.1.1")
        new = settings("components/study-day")
        self.assertGreater(new["version"], old["version"])
        fields = {field["id"]: field for field in new["fields"]}
        for field in old["fields"]:
            self.assertEqual(field, fields[field["id"]])
        self.assertEqual("off", fields["compact"]["default"])

    def test_only_selected_summary_is_requested_when_compact(self):
        source = release.ROOT / "components/study-day"
        for first in ("course", "assignment"):
            settings = self.root / "preview.json"
            # An overview and its page have separate settings. Test both together.
            options = {"day": {"first": first, "compact": "on"}}
            settings.write_text(json.dumps({"cards": options, "pages": {"plan": options}}))
            result = subprocess.check_output([sys.executable, "-I", "-B", str(self.sdk / "sdplugin"),
                                             "dev", str(source), "--settings", str(settings), "--out-dir",
                                             str(self.root), "--fixture", "assignments-next"])
            frame = json.loads(result)["frames"][0]
            self.assertEqual("course" in frame, first == "course")
            self.assertEqual("assignment" in frame, first == "assignment")

    def test_requires_official_identity(self):
        # Only the test path pins the ephemeral public key.
        with self.assertRaisesRegex(ValueError, "Signature verification failed"):
            release.verify(self.demo, self.folder, self.reference)
        release.verify(self.demo, self.folder, self.reference, self.fingerprint)

    def test_wrong_sequence_and_split_payload(self):
        with self.assertRaisesRegex(ValueError, "does not match"):
            release.verify(self.demo, self.folder, dict(self.reference, sequence=0), self.fingerprint)
        changed = json.loads(self.demo)
        payload = changed["payload"]
        payload[:1] = [payload[0][:1], payload[0][1:]]
        with self.assertRaisesRegex(ValueError, "chunk boundary"):
            release.verify(json.dumps(changed).encode(), self.folder, self.reference, self.fingerprint)

    def test_changed_archive_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            for row in self.reference["entries"]:
                (Path(tmp) / row["file"]).write_bytes((self.folder / row["file"]).read_bytes() + b"x")
            with self.assertRaisesRegex(ValueError, "Signature verification failed"):
                release.verify(self.demo, Path(tmp), self.reference, self.fingerprint)
