"""Build from the pinned SDK. Exercise verification with an ephemeral, never-trusted signer."""
import base64
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import release


class ComponentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.sdk = release.checked_sdk(release.SDK)
        cls.preview = release.previous_catalog(4, None)
        cls.folder, cls.reference = release.build(cls.sdk, cls.root)
        cls.index = cls.root / "demo.json"
        subprocess.run(["java", str(cls.sdk / "catalog/SignCatalog.java"), str(release.METADATA),
                        str(cls.folder), str(cls.index), "--demo"], check=True, stdout=subprocess.DEVNULL)
        cls.demo = cls.index.read_bytes()
        cls.body = json.loads(base64.b64decode("".join(json.loads(cls.demo)["payload"])))
        cls.fingerprint = hashlib.sha256(base64.b64decode(cls.body["publicKey"])).hexdigest()

    def test_previous_package_reproducible_and_permissions_stable(self):
        baseline = release.component(self.sdk, release.ROOT / "compat/study-day-0.1.1", self.root)
        self.assertEqual(baseline["sha256"], "8b80cd4d19d10f76306c58b9033379d2cb6ab94c9865b7dc7520b3faec4123e5")
        current = next(e for e in self.reference["entries"] if e["id"] == baseline["id"])
        self.assertEqual(current["permissions"], baseline["permissions"])
        self.assertEqual(current["apiMin"], 5)
        self.assertEqual("0.1.2", current["version"])
        self.assertEqual(2695, current["size"])
        self.assertEqual("b1b45899403b80f62d2352d754f722e0f670152fc050e2ef0ad6e5c1403065e8", current["sha256"])

    def test_plan_rebuilds_unsigned_files_in_isolation_and_rejects_reused_sequence(self):
        with patch.object(release, "assemble", side_effect=AssertionError("must not touch dist")):
            report = release.plan(self.sdk)
        self.assertEqual((2, 4), (report["fromSequence"], report["sequence"]))
        day, week, exams = report["entries"]
        self.assertEqual(("upgrade", "0.1.1", "eligible"), (day["action"], day["fromVersion"], day["rollback"]))
        self.assertEqual([], day["addedPermissions"])
        self.assertEqual(("add", 6, ["schedule.week.read"]), (week["action"], week["apiMin"], week["addedPermissions"]))
        self.assertEqual(self.reference["entries"][1]["sha256"], week["sha256"])
        self.assertEqual(("add", 7, ["academic.exams.summary.read"]),
                         (exams["action"], exams["apiMin"], exams["addedPermissions"]))
        self.assertEqual(self.reference["entries"][2]["sha256"], exams["sha256"])
        self.assertIsNone(report["bundled"][0]["restriction"])
        with self.assertRaisesRegex(ValueError, "bundled preview"):
            release.check_candidate(self.reference, self.root / "catalog-4.json")

    def test_channels_share_one_asset_but_each_requires_review(self):
        count = len(self.reference["entries"])
        content = release.METADATA.read_text(encoding="utf-8").replace(f"entries={count}", f"entries={count + 1}")
        preview = "\n".join(f"{count + 1}." + line[2:] for line in content.splitlines() if line.startswith("1."))
        preview = preview.replace("channel=stable", "channel=preview")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "channels.properties"
            path.write_text(content + "\n" + preview, encoding="utf-8")
            with patch.object(release, "METADATA", path):
                folder, candidate = release.build(self.sdk, Path(tmp))
                report = release.changes(self.preview, candidate, self.preview)
                self.assertEqual(count, len(list(folder.iterdir())))
                self.assertEqual("preview", report["entries"][-1]["channel"])
                self.assertEqual(report["entries"][0]["file"], report["entries"][-1]["file"])
                path.write_text(content + "\n" + preview.replace(".apiMin=5", ".apiMin=6"), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "API mismatch"):
                    release.plan(self.sdk)

    def test_independent_packages_and_permissions(self):
        day, week, exams = self.reference["entries"]
        self.assertEqual("pocket.components.studyday", day["id"])
        self.assertEqual("pocket.components.weekview", week["id"])
        self.assertEqual(("一周课程", "0.1.0", "week-view-0.1.0.sdplugin"),
                         (week["name"], week["version"], week["file"]))
        self.assertEqual((6, 6), (week["apiMin"], week["apiMax"]))
        self.assertEqual(["schedule.week.read"], week["permissions"])
        self.assertEqual("d524e44a42527aa1ec4e8bd62083540591dc2907dd8e23deec408f752e264c04", week["sha256"])
        self.assertEqual("pocket.components.exams", exams["id"])
        self.assertEqual(("考试摘要", "0.1.0", "exam-summary-0.1.0.sdplugin"),
                         (exams["name"], exams["version"], exams["file"]))
        self.assertEqual((7, 7), (exams["apiMin"], exams["apiMax"]))
        self.assertEqual(["academic.exams.summary.read"], exams["permissions"])
        rows = self.reference["entries"]
        permissions = [permission for row in rows for permission in row["permissions"]]
        self.assertEqual(len(permissions), len(set(permissions)))
        self.assertEqual({row["file"] for row in rows}, {path.name for path in self.folder.iterdir()})
        for row in rows:
            package = (self.folder / row["file"]).read_bytes()
            self.assertEqual(row["size"], len(package))
            self.assertEqual(row["sha256"], hashlib.sha256(package).hexdigest())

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
        current = release.verify(self.demo, self.folder, self.reference, self.fingerprint)
        release.check_history(self.preview, current)

    def test_newer_build_requires_the_matching_signed_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            sequence = self.reference["sequence"]
            path = Path(tmp) / f"catalog-{sequence}.json"
            path.write_bytes(self.demo)
            metadata = Path(tmp) / "next.properties"
            content = release.METADATA.read_text(encoding="utf-8")
            metadata.write_text(content.replace(f"sequence={sequence}", f"sequence={sequence + 1}"), encoding="utf-8")
            with patch.object(release, "METADATA", metadata), patch.object(release, "PIN", self.fingerprint):
                with self.assertRaisesRegex(ValueError, "previous Release index is required"):
                    release.assemble(self.sdk, Path(tmp))
                target = release.assemble(self.sdk, Path(tmp), previous=path)
            self.assertEqual(f"catalog-{sequence + 1}", target.name)
            self.assertEqual({row["file"] for row in self.reference["entries"]}, {p.name for p in target.iterdir()})

    def test_published_snapshot_can_only_be_rebuilt_unchanged_without_an_index(self):
        source = release.METADATA.read_text(encoding="utf-8")
        for sequence in (4, 5):
            with self.subTest(sequence=sequence), tempfile.TemporaryDirectory() as tmp:
                metadata = Path(tmp) / "published.properties"
                content = source.replace(f"sequence={self.reference['sequence']}", f"sequence={sequence}")
                metadata.write_text(content, encoding="utf-8")
                previous = Path(tmp) / f"catalog-{sequence}.json"
                subprocess.run(["java", str(self.sdk / "catalog/SignCatalog.java"), str(metadata),
                                str(self.folder), str(previous), "--demo"], check=True, stdout=subprocess.DEVNULL)
                raw = previous.read_bytes()
                body, proof = release.parse(raw)
                pin = hashlib.sha256(release.decode(proof[0])).hexdigest()
                with patch.object(release, "METADATA", metadata), patch.object(release, "PIN", pin):
                    expired = int(body["expiresAtMillis"]) * 1_000_000
                    with (patch.object(release.time, "time_ns", return_value=expired),
                          patch.object(release, "HOST_API", 6),
                          patch.object(release, "sdk_preflight", side_effect=AssertionError("historical rebuild"))):
                        target = release.assemble(self.sdk, Path(tmp), previous=previous)
                    self.assertEqual({row["file"] for row in body["entries"]}, {p.name for p in target.iterdir()})

                    # Even a current, properly signed index cannot be published again.
                    with self.assertRaisesRegex(ValueError, "bundled preview|earlier release"):
                        release.assemble(self.sdk, Path(tmp), raw, previous)
                    self.assertFalse((target / "index.json").exists())

                    metadata.write_text(content.replace("review=", "review=changed "), encoding="utf-8")
                    with self.assertRaisesRegex(ValueError, "does not match source"):
                        release.assemble(self.sdk, Path(tmp), previous=previous)

    def test_next_release_checks_each_component_by_identity_not_position(self):
        sequence = self.reference["sequence"]
        path = self.root / f"catalog-{sequence}.json"
        path.write_bytes(self.demo)
        with patch.object(release, "PIN", self.fingerprint):
            previous = release.previous_catalog(sequence + 1, path)
        rows = list(reversed(previous["entries"]))
        current = dict(previous, sequence=sequence + 1, entries=rows)
        release.check_history(previous, current)
        for i, row in enumerate(rows):
            with self.subTest(id=row["id"]), self.assertRaisesRegex(ValueError, "Missing channel"):
                release.check_history(previous, dict(current, entries=rows[:i] + rows[i + 1:]))
            changed = rows.copy()
            changed[i] = dict(rows[i], sha256="0" * 64)
            with self.subTest(id=rows[i]["id"]), self.assertRaisesRegex(ValueError, "changed content"):
                release.check_history(previous, dict(current, entries=changed))

    def test_wrong_sequence_and_split_payload(self):
        with self.assertRaisesRegex(ValueError, "does not match"):
            release.verify(self.demo, self.folder, dict(self.reference, sequence=0), self.fingerprint)
        reversed_rows = list(reversed(self.reference["entries"]))
        with self.assertRaisesRegex(ValueError, "does not match"):
            release.verify(self.demo, self.folder, dict(self.reference, entries=reversed_rows), self.fingerprint)
        changed = json.loads(self.demo)
        payload = changed["payload"]
        payload[:1] = [payload[0][:1], payload[0][1:]]
        with self.assertRaisesRegex(ValueError, "chunk boundary"):
            release.verify(json.dumps(changed).encode(), self.folder, self.reference, self.fingerprint)

    def test_changed_archive_is_rejected_in_any_position(self):
        with tempfile.TemporaryDirectory() as tmp:
            rows = self.reference["entries"]
            for changed in rows:
                for row in rows:
                    data = (self.folder / row["file"]).read_bytes()
                    (Path(tmp) / row["file"]).write_bytes(data + b"x" if row == changed else data)
                with self.subTest(id=changed["id"]), self.assertRaisesRegex(ValueError, "Signature verification"):
                    release.verify(self.demo, Path(tmp), self.reference, self.fingerprint)

    def test_existing_index_prevents_mixed_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / self.folder.name
            folder.mkdir()
            previous = (release.ROOT / "compat/catalog-2.json").read_bytes()
            (folder / "index.json").write_bytes(previous)
            with self.assertRaises(ValueError):
                release.assemble(self.sdk, Path(tmp))
            self.assertEqual({"index.json": previous}, {p.name: p.read_bytes() for p in folder.iterdir()})

    def test_assemble_writes_only_verified_assets_and_rechecks_existing_index(self):
        # Use the verified preview as a fixed history fixture, even when the live sequence advances.
        with (tempfile.TemporaryDirectory() as tmp, patch.object(release, "PIN", self.fingerprint),
              patch.object(release, "verify", wraps=release.verify) as verify,
              patch.object(release, "sdk_preflight", wraps=release.sdk_preflight) as preflight,
              patch.object(release, "previous_catalog", return_value=self.preview)):
            target = release.assemble(self.sdk, Path(tmp), self.demo)
            preflight.assert_called_once()
            self.assertEqual(self.demo, preflight.call_args.args[2])
            expected = {path.name: path.read_bytes() for path in self.folder.iterdir()}
            expected["index.json"] = self.demo
            self.assertEqual(expected, {path.name: path.read_bytes() for path in target.iterdir()})
            self.assertEqual(target, release.assemble(self.sdk, Path(tmp)))
            self.assertEqual(2, preflight.call_count)
            with patch.object(release.time, "time_ns", return_value=int(self.body["expiresAtMillis"]) * 1_000_000):
                with self.assertRaisesRegex(ValueError, "not current"):
                    release.assemble(self.sdk, Path(tmp))
            self.assertEqual(3, verify.call_count)
            self.assertEqual(expected, {path.name: path.read_bytes() for path in target.iterdir()})

    def test_sdk_rejects_untrusted_publisher_and_wrong_staged_bytes(self):
        with self.assertRaisesRegex(ValueError, "SDK preflight failed"):
            release.sdk_preflight(self.sdk, self.folder, self.demo, self.reference)
        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "PIN", self.fingerprint):
            for path in self.folder.iterdir():
                (Path(tmp) / path.name).write_bytes(path.read_bytes())
            changed = self.reference["entries"][-1]["file"]
            (Path(tmp) / changed).write_bytes(b"wrong archive")
            with self.assertRaisesRegex(ValueError, "SDK preflight failed"):
                release.sdk_preflight(self.sdk, Path(tmp), self.demo, self.reference)
            self.assertEqual({p.name for p in self.folder.iterdir()}, {p.name for p in Path(tmp).iterdir()})

    def test_api_six_retains_access_to_both_older_components(self):
        # This mixed catalog must not require earlier hosts to update to see the older packages.
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp) / "index.json"
            index.write_bytes(self.demo)
            for path in self.folder.iterdir():
                (index.parent / path.name).write_bytes(path.read_bytes())
            result = subprocess.run(
                [sys.executable, "-I", "-B", str(self.sdk / "sdplugin"), "preflight", str(index),
                 "--host-api", "6", "--fingerprint", self.fingerprint, "--json"],
                capture_output=True, encoding="utf-8", timeout=120,
            )
            self.assertEqual(1, result.returncode)
            report = json.loads(result.stdout)
            self.assertTrue(report["pinned"])
            self.assertFalse(report["compatible"])
            self.assertEqual({"pocket.components.exams": False, "pocket.components.studyday": True,
                              "pocket.components.weekview": True},
                             {row["id"]: row["installable"] for row in report["entries"]})

    def test_host_without_exam_summary_cannot_write_release_assets(self):
        with (tempfile.TemporaryDirectory() as tmp, patch.object(release, "PIN", self.fingerprint),
              patch.object(release, "HOST_API", 6)):
            for raw in (None, self.demo):
                with self.subTest(signed=raw is not None), self.assertRaisesRegex(ValueError, "exams requires API 7"):
                    release.assemble(self.sdk, Path(tmp), raw)
                self.assertEqual([], list(Path(tmp).iterdir()))
            # Independent SDK post-signature checks must also reject incompatible active packages.
            with patch.object(release, "HOST_API", 5), self.assertRaisesRegex(ValueError, "SDK preflight failed"):
                release.sdk_preflight(self.sdk, self.folder, self.demo, self.reference)

    def test_retired_entry_does_not_require_a_new_host(self):
        entries = self.reference["entries"]
        with patch.object(release, "HOST_API", 6):
            for status in ("revoked", "delisted"):
                rows = [dict(row, status=status) if row["apiMin"] == 7 else row for row in entries]
                with self.subTest(status=status):
                    report = release.check_candidate(dict(self.reference, entries=rows), None)
                    self.assertEqual(status, report["entries"][-1]["status"])

    def test_conflicting_or_extra_asset_cannot_be_overwritten_or_shipped(self):
        for name in ("obsolete.sdplugin", self.reference["entries"][1]["file"]):
            with (self.subTest(name=name), tempfile.TemporaryDirectory() as tmp,
                  patch.object(release, "previous_catalog", return_value=self.preview)):
                target = Path(tmp) / self.folder.name
                target.mkdir()
                (target / name).write_bytes(b"old package")
                with self.assertRaisesRegex(ValueError, "release asset"):
                    release.assemble(self.sdk, Path(tmp))
                self.assertEqual({name: b"old package"}, {p.name: p.read_bytes() for p in target.iterdir()})
