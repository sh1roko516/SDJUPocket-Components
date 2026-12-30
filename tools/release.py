"""Offline, reproducible package build. Only verify can assemble a publishable snapshot."""
import argparse
import base64
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
SDK = Path(os.getenv("SDJU_COMPONENT_SDK", ROOT.parent / "SDJUPocket-SDK")).resolve()
PIN = "05a15d7af81ac7dc5f6ede5ec42ede6756312c39b8ec2337a0bd1fdebaa4cccd"
# The bundled catalog keeps its original identity even when tests substitute a future publisher.
BUNDLED_PIN = PIN
HOST_API = 8
METADATA = ROOT / "catalog.properties"
# Catalog 2 was distributed as a preview. 3 was reserved for an offline draft.
FIRST_RELEASE = 4


def require(ok, message):
    if not ok:
        raise ValueError(message)


def checked_sdk(repo):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args]).strip()
    revision = (ROOT / "sdk-revision").read_text().strip()
    require(git("rev-parse", "HEAD").decode() == revision, f"Expected SDK {revision}")
    require(not git("status", "--porcelain", "--", "sdk"), "SDK checkout has local edits")
    return repo / "sdk"


def component(sdk, path, out):
    args = [sys.executable, "-I", "-B", str(sdk / "sdplugin"), "build", str(path), "--out-dir", str(out)]
    return json.loads(subprocess.check_output(args))


def build(sdk, out):
    # This repository uses a strict key=value subset of Java properties.
    fields = {}
    for line in METADATA.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        require(sep and key not in fields and "\\" not in line, "Invalid metadata line")
        fields[key] = value
    sequence = int(fields["sequence"])
    require(FIRST_RELEASE <= sequence <= 2**31 - 1, "Sequences 1 through 3 are reserved")
    tag = f"catalog-{sequence}"
    packages = out / tag
    count = int(fields["entries"])
    require(1 <= count <= 64, "Expected 1–64 entries")
    packages.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as work:
        built = {}
        for n in range(1, count + 1):
            item = {k.split(".", 1)[1]: v for k, v in fields.items() if k.startswith(f"{n}.")}
            name = item["file"]
            version(item["version"])
            slug = name.removesuffix(f"-{item['version']}.sdplugin")
            require(slug != name and re.fullmatch("[a-z][a-z0-9-]*", slug), "Expected slug-version.sdplugin")
            # Stable and preview may reference identical bytes. Always check both sets of metadata.
            if name not in built:
                built[name] = component(sdk, ROOT / "components" / slug, work)
            info = built[name]
            require(info["source"] == fields["source"] and info["network"] == [], "Unexpected source or network")
            manifest = json.loads((ROOT / "components" / slug / "manifest.json").read_bytes())
            permissions = item["permissions"].split(",") if item["permissions"] else []
            require(manifest["name"] == item["name"] and info["permissions"] == permissions, "Check name or permissions")
            require(info["api"] == {"min": int(item["apiMin"]), "max": int(item["apiMax"])}, "API mismatch")
            for key in ("id", "version", "sha256"):
                require(info[key] == item[key], f"{slug} {key} mismatch: {info[key]}")
        for name, info in built.items():
            (packages / name).write_bytes(Path(info["output"]).read_bytes())
        reference = Path(work) / "unsigned.json"
        subprocess.run(["java", str(sdk / "catalog/SignCatalog.java"), str(METADATA), str(packages),
                        str(reference), "--unsigned"], stdout=subprocess.DEVNULL, check=True)
        return packages, json.loads(reference.read_bytes())


def unique(pairs):
    require(len(dict(pairs)) == len(pairs), "Duplicate JSON key")
    return dict(pairs)


def decode(value):
    decoded = base64.b64decode(value, validate=True)
    require(decoded and base64.b64encode(decoded).decode() == value, "Expected canonical Base64")
    return decoded


def parse(raw):
    require(0 < len(raw) <= 256 * 1024, "Unexpected catalog size")
    envelope = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    require(set(envelope) == {"payload", "signature"}, "Expected signed catalog")
    chunks = envelope["payload"]
    require(isinstance(chunks, list) and all(isinstance(s, str) and 0 < len(s) <= 512 for s in chunks),
            "Invalid catalog payload")
    require(all(len(s) == 512 for s in chunks[:-1]), "Invalid catalog chunk boundary")
    payload = decode("".join(chunks))
    body = json.loads(payload.decode("utf-8"), object_pairs_hook=unique)
    public = body.pop("publicKey")
    require(body.pop("retiredKeys") == [], "Unexpected key rotation")
    signatures = [envelope["signature"]] + [entry.pop("signature") for entry in body["entries"]]
    return body, (public, signatures, payload)


def check_signatures(public, signatures, payload, fingerprint, assets=()):
    if not assets:
        # The previous index alone authenticates its complete, durable revocation history.
        signatures = signatures[:1]
    for value in [public, *signatures]:
        decode(value)
    with tempfile.TemporaryDirectory() as tmp:
        message = Path(tmp) / "payload"
        message.write_bytes(payload)
        result = subprocess.run(["java", str(ROOT / "tools/Verify.java"), fingerprint, str(message), *assets],
                                input="\n".join([public, *signatures]).encode("ascii"), stderr=subprocess.PIPE)
        if result.returncode:
            raise ValueError("Signature verification failed: " + result.stderr.decode(errors="replace").splitlines()[0])


def check_snapshot(body, proof, packages, reference, fingerprint):
    """Match the signed metadata and every archive, including for historical rebuilds."""
    issued, expires = int(body["issuedAtMillis"]), int(body["expiresAtMillis"])
    lifetime = int(reference["expiresAtMillis"]) - int(reference["issuedAtMillis"])
    require(expires - issued == lifetime, "Invalid catalog lifetime")
    require(all(int(e["updatedAtMillis"]) <= issued for e in body["entries"]), "Entry newer than catalog")
    expected = dict(reference, issuedAtMillis=str(issued), expiresAtMillis=str(expires))
    require(json.dumps(body, sort_keys=True) == json.dumps(expected, sort_keys=True), "Catalog does not match source")
    assets = [str(packages / e["file"]) for e in reference["entries"]]
    check_signatures(*proof, fingerprint, assets)


def verify(raw, packages, reference, fingerprint=PIN):
    body, proof = parse(raw)
    now = time.time_ns() // 1_000_000
    require(int(body["issuedAtMillis"]) <= now < int(body["expiresAtMillis"]), "Catalog is not current")
    check_snapshot(body, proof, packages, reference, fingerprint)
    return body


def sdk_preflight(sdk, packages, raw, reference):
    """Re-read the staged archives with the public SDK before assembling a current release."""
    # The SDK resolves package names relative to the index, including when CI used stdin.
    with tempfile.NamedTemporaryFile(dir=packages, suffix=".json", delete=False) as file:
        file.write(raw)
    try:
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(sdk / "sdplugin"), "preflight", file.name,
             "--fingerprint", PIN, "--host-api", str(HOST_API), "--json"],
            capture_output=True, encoding="utf-8", timeout=120,
        )
    finally:
        Path(file.name).unlink()
    require(result.returncode == 0, f"SDK preflight failed: {result.stderr.strip()}")
    report = json.loads(result.stdout, object_pairs_hook=unique)
    require(report["signed"] and report["pinned"] and report["fingerprint"] == PIN,
            "SDK did not confirm the official signing identity")
    require(report["compatible"] and report["hostApi"] == HOST_API,
            "SDK did not confirm host compatibility")
    require(report["source"] == reference["source"] and report["sequence"] == reference["sequence"],
            "SDK checked a different catalog")
    fields = ("id", "channel", "version", "file", "sha256")
    expected = [{key: row[key] for key in fields} for row in reference["entries"]]
    actual = [{key: row[key] for key in fields} for row in report["entries"]]
    require(actual == expected, "SDK checked different packages")


def previous_catalog(sequence, previous):
    require(sequence >= FIRST_RELEASE, "Expected a release sequence")
    if sequence == FIRST_RELEASE:
        require(previous is None, "Catalog 4 uses the bundled preview baseline")
        raw = (ROOT / "compat/catalog-2.json").read_bytes()
        require(hashlib.sha256(raw).hexdigest() == "2d05aa852391a18a27f043e45aef2739589c0156aae0b774e3499d7015f07972",
                "Changed preview baseline")
        tag = "catalog-2"
    else:
        require(previous is not None, "A signed previous Release index is required")
        tag = previous.stem
        require(re.fullmatch(r"catalog-[1-9][0-9]*", tag), "Expected catalog-<sequence>.json")
        with previous.open("rb") as file:
            raw = file.read(256 * 1024 + 1)
    old, proof = parse(raw)
    check_signatures(*proof, BUNDLED_PIN if sequence == FIRST_RELEASE else PIN)
    # Expiry disallows new installs. It never erases restrictions on the next release.
    require(old["schema"] == 1 and tag == f"catalog-{old['sequence']}", "Previous tag/index mismatch")
    if sequence > FIRST_RELEASE:
        require(FIRST_RELEASE <= old["sequence"] < sequence, "Expected an earlier release, not a preview or draft")
    return old


def version(text):
    parts = text.split(".")
    require(len(parts) == 3 and all(re.fullmatch("0|[1-9][0-9]*", p) and int(p) <= 2**31 - 1 for p in parts),
            "Expected three nonnegative version numbers")
    return tuple(map(int, parts))


@dataclass(frozen=True)
class Restrictions:
    minimum: str
    revoked: frozenset[str]

    def block(self, number):
        if number in self.revoked:
            return "revoked"
        if version(number) < version(self.minimum):
            return "below-minimum"
        return None


def check_history(old, current):
    """Mirror the host's cross-channel blocks and successor checks."""
    require(old["source"] == current["source"], "Source changed")
    require(current["sequence"] > old["sequence"] and
            int(current["issuedAtMillis"]) >= int(old["issuedAtMillis"]), "Catalog rollback")
    authors, releases, entries, policies = {}, {}, {}, {}
    for row in current["entries"]:
        slug, number = row["id"], row["version"]
        version(number)
        key = (slug, row["channel"])
        require(key not in entries, f"Duplicate release channel: {slug} {row['channel']}")
        entries[key] = row
        require(authors.setdefault(slug, row["author"]) == row["author"], f"Author conflict: {slug}")
        require(releases.setdefault((slug, number), row["sha256"]) == row["sha256"],
                f"Version conflict: {slug} {number}")
        prior_policy = policies.get(slug, Restrictions("0.0.0", frozenset()))
        minimum = max(prior_policy.minimum, row["minSafeVersion"], key=version)
        for removed in row["revokedVersions"]:
            version(removed)
        revoked = prior_policy.revoked.union(row["revokedVersions"])
        if row["status"] == "revoked":
            revoked = revoked.union([number])
        policies[slug] = Restrictions(minimum, revoked)

    for row in current["entries"]:
        require(row["status"] != "active" or not policies[row["id"]].block(row["version"]),
                f"Blocked active version: {row['id']} {row['version']}")
    for prior in old["entries"]:
        slug, number = prior["id"], prior["version"]
        row = entries.get((slug, prior["channel"]))
        context = f"{slug} {prior['channel']} {number}"
        require(row and row["author"] == prior["author"], f"Missing channel or changed author: {context}")
        require(version(row["version"]) >= version(number) and
                releases.get((slug, number), prior["sha256"]) == prior["sha256"],
                f"Downgrade or changed content: {context}")
        history = set(prior["revokedVersions"])
        if prior["status"] == "revoked":
            history.add(number)
        require(version(row["minSafeVersion"]) >= version(prior["minSafeVersion"]) and
                all(policies[slug].block(v) for v in history), f"Lost revocation history: {context}")
    return policies


def changes(old, current, bundled):
    """Compute release consequences only after applying the same checks as verify."""
    policies = check_history(old, current)
    if bundled is not old:
        check_history(bundled, current)
    prior = {(row["id"], row["channel"]): row for row in old["entries"]}
    statuses = {(row["id"], row["channel"]): row["status"] for row in current["entries"]}
    changeset = []
    for row in current["entries"]:
        slug, channel = row["id"], row["channel"]
        policy = policies[slug]
        before = prior.get((slug, channel), {})
        number = before.get("version")
        action = "add"
        if before:
            action = "keep" if number == row["version"] else "upgrade"
        rollback = None
        if before:
            rollback = policy.block(number)
            if not rollback and action == "upgrade" and row["status"] == "active":
                rollback = "eligible"
        permissions, previous = set(row["permissions"]), set(before.get("permissions", []))
        changeset.append({
            "id": slug, "channel": channel, "file": row["file"], "sha256": row["sha256"],
            "action": action, "fromVersion": number, "version": row["version"],
            "fromStatus": before.get("status"), "status": row["status"], "reason": row.get("reason"),
            "fromApiMin": before.get("apiMin"), "apiMin": row["apiMin"],
            "addedPermissions": sorted(permissions - previous), "removedPermissions": sorted(previous - permissions),
            "minSafeVersion": policy.minimum, "revokedVersions": sorted(policy.revoked, key=version),
            "rollback": rollback,
        })
    bundled_versions = []
    for row in bundled["entries"]:
        # BundledOfficial.restriction also requires an active entry for the bundled channel.
        state = statuses[row["id"], row["channel"]]
        restriction = policies[row["id"]].block(row["version"])
        if not restriction and state != "active":
            restriction = "channel-" + state
        bundled_versions.append({"id": row["id"], "version": row["version"], "restriction": restriction})
    return {"source": current["source"], "fromSequence": old["sequence"], "sequence": current["sequence"],
            "entries": changeset, "bundled": bundled_versions}


def check_candidate(current, previous):
    # Fail before requesting a signature. Historical reproductions never enter this path.
    for row in current["entries"]:
        require(row["status"] != "active" or row["apiMin"] <= HOST_API,
                f"{row['id']} requires API {row['apiMin']}, target host supports API {HOST_API}")
    old = previous_catalog(current["sequence"], previous)
    bundled = old if current["sequence"] == FIRST_RELEASE else previous_catalog(FIRST_RELEASE, None)
    return changes(old, current, bundled)


def plan(sdk, previous=None):
    with tempfile.TemporaryDirectory() as tmp:
        _, current = build(sdk, Path(tmp))
        return check_candidate(current, previous)


def describe(report):
    labels = {"eligible": "允许保留旧包回退", "below-minimum": "低于安全下限", "revoked": "已撤回",
              "channel-delisted": "所在渠道已下架", "channel-revoked": "所在渠道已撤回"}
    states = {"active": "上架", "delisted": "下架", "revoked": "撤回"}
    print(f"{report['source']} · 目录 {report['fromSequence']} → {report['sequence']} · 签名前演练")
    for item in report["entries"]:
        state = states[item["status"]]
        if item["fromStatus"] and item["fromStatus"] != item["status"]:
            state = f"{states[item['fromStatus']]} → {state}"
        print(f"{item['id']} [{item['channel']}] {item['fromVersion'] or '新增'} → {item['version']} · {state}")
        if item["reason"]:
            print(f"  原因 {item['reason']}")
        print(f"  最低 API {item['fromApiMin'] or '—'} → {item['apiMin']} · 安全下限 {item['minSafeVersion']}"
              f" · 撤回 {', '.join(item['revokedVersions']) or '无'}")
        for label, key in [("新增权限", "addedPermissions"), ("移除权限", "removedPermissions")]:
            if item[key]:
                print(f"  {label} {', '.join(item[key])}")
        if item["rollback"]:
            print(f"  上一版本 {item['fromVersion']} · {labels[item['rollback']]}")
        print(f"  {item['file']} · SHA-256 {item['sha256']}")
    for item in report["bundled"]:
        print(f"内置 {item['id']} {item['version']} · {labels.get(item['restriction'], '未受目录限制')}")


def assemble(sdk, out, raw=None, previous=None):
    """Validate in isolation before touching any existing release assets."""
    with tempfile.TemporaryDirectory() as tmp:
        folder, reference = build(sdk, Path(tmp))
        target = out / folder.name
        index = target / "index.json"
        if index.exists():
            existing = index.read_bytes()
            require(raw is None or raw == existing, "Cannot replace a signed index in place")
            raw = existing
        if raw is None and previous is not None and previous.name == f"{folder.name}.json":
            # A docs-only push may rebuild the latest release. Authenticate every byte
            # even after expiry, but never copy this historical index into the output.
            with previous.open("rb") as file:
                check_snapshot(*parse(file.read(256 * 1024 + 1)), folder, reference, PIN)
        else:
            current = reference if raw is None else verify(raw, folder, reference, fingerprint=PIN)
            check_candidate(current, previous)
            if raw is not None:
                sdk_preflight(sdk, folder, raw, reference)

        target.mkdir(parents=True, exist_ok=True)
        assets = {path.name: path for path in folder.iterdir()}
        for path in target.iterdir():
            if path != index:
                require(path.name in assets and path.is_file(), "Unexpected release asset")
                require(path.read_bytes() == assets[path.name].read_bytes(), "Conflicting release asset")
        for name, path in assets.items():
            if not (target / name).exists():
                with (target / name).open("xb") as file:
                    file.write(path.read_bytes())
        if raw is not None and not index.exists():
            with index.open("xb") as file:
                file.write(raw)
        return target


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("command", choices=["plan", "build", "verify"])
    cli.add_argument("--json", action="store_true", help="machine-readable plan")
    cli.add_argument("--sdk", type=Path, default=SDK)
    cli.add_argument("--index", type=Path, help="signed catalog, or - for stdin")
    cli.add_argument("--previous", type=Path, help="latest released catalog-<sequence>.json")
    args = cli.parse_args()
    require((args.command == "verify") == (args.index is not None), "Only verify requires --index")
    require(not args.json or args.command == "plan", "Only plan accepts --json")
    if args.command == "plan":
        report = plan(checked_sdk(args.sdk.resolve()), args.previous)
        if args.json:
            print(json.dumps(report, sort_keys=True))
        else:
            describe(report)
        return
    raw = None
    if args.index is not None:
        raw = sys.stdin.buffer.read() if str(args.index) == "-" else args.index.read_bytes()
    folder = assemble(checked_sdk(args.sdk.resolve()), ROOT / "dist", raw, args.previous)
    print(folder.name)


if __name__ == "__main__":
    main()
