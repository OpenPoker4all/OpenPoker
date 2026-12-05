import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest


MODULE_PATH = Path(__file__).with_name("runtime_bundle.py")
SPEC = importlib.util.spec_from_file_location("runtime_bundle", MODULE_PATH)
bundle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bundle)

REPOSITORY = "https://github.com/DansiDanutz/DanGG"


def run(*args, cwd):
    return subprocess.run(args, cwd=cwd, check=True, text=True, capture_output=True).stdout.strip()


class RuntimeBundleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "repo"
        self.root.mkdir()
        run("git", "init", "-q", cwd=self.root)
        run("git", "config", "user.name", "Preview Test", cwd=self.root)
        run("git", "config", "user.email", "preview@example.invalid", cwd=self.root)
        self._write("app/server/index.js", "console.log('server');\n")
        self._write("app/public/index.html", "public\n")
        self.long_public_path = "app/public/" + "long-pax-segment-" * 7 + "/asset.txt"
        self._write(self.long_public_path, "pax path\n")
        self._write("app/package.json", '{"name":"preview-fixture"}\n')
        self._write("app/pnpm-lock.yaml", "lockfileVersion: '9.0'\n")
        run("git", "add", "app", cwd=self.root)
        run("git", "commit", "-qm", "fixture", cwd=self.root)
        self.commit = run("git", "rev-parse", "HEAD", cwd=self.root)
        self._write("app/dist/index.html", "built\n")
        self._write(
            "app/dist/version.json",
            json.dumps({"commit": self.commit, "source": f"{REPOSITORY}/tree/{self.commit}"}) + "\n",
        )
        self.archive = Path(self.temp.name) / "runtime-bundle.tar.gz"

    def tearDown(self):
        self.temp.cleanup()

    def _write(self, relative, contents):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents, encoding="utf-8")

    def _pack(self):
        return bundle.pack_bundle(self.root, self.archive, self.commit, REPOSITORY)

    def _members(self):
        with tarfile.open(self.archive, "r:gz") as tf:
            return [(member, tf.extractfile(member).read()) for member in tf if member.isfile()]

    def _rewrite(self, mutator):
        members = self._members()
        changed = Path(self.temp.name) / "changed.tar.gz"
        with tarfile.open(changed, "w:gz") as tf:
            for member, data in mutator(members):
                tf.addfile(member, io.BytesIO(data) if member.isfile() else None)
        return changed

    def test_clean_roundtrip_validates_and_stages_exact_allowlist(self):
        manifest = self._pack()
        second_archive = Path(self.temp.name) / "runtime-bundle-second.tar.gz"
        bundle.pack_bundle(self.root, second_archive, self.commit, REPOSITORY)
        self.assertEqual(self.archive.read_bytes(), second_archive.read_bytes())
        self.assertEqual(manifest["schema"], bundle.SCHEMA)
        self.assertEqual(manifest["commit"], self.commit)
        self.assertGreater(len(self.long_public_path), 100)
        self.assertIn(self.long_public_path, [item["path"] for item in manifest["files"]])
        self.assertEqual(
            manifest["lockfile_sha256"],
            hashlib.sha256((self.root / "app/pnpm-lock.yaml").read_bytes()).hexdigest(),
        )
        validated = bundle.validate_bundle(self.archive, self.commit, REPOSITORY)
        self.assertEqual(validated, manifest)
        destination = Path(self.temp.name) / "releases" / self.commit[:7]
        extracted = bundle.extract_bundle(self.archive, destination, self.commit, REPOSITORY)
        self.assertEqual(extracted, manifest)
        actual = sorted(str(path.relative_to(destination)) for path in destination.rglob("*") if path.is_file())
        self.assertEqual(actual, sorted(["manifest.json", *[item["path"] for item in manifest["files"]]]))
        with self.assertRaises(bundle.BundleError):
            bundle.extract_bundle(self.archive, destination, self.commit, REPOSITORY)

    def test_pack_rejects_dirty_or_untracked_included_source(self):
        for relative in ("app/server/index.js", "app/public/untracked.txt"):
            with self.subTest(relative=relative):
                if relative.endswith("index.js"):
                    self._write(relative, "dirty\n")
                else:
                    self._write(relative, "untracked\n")
                with self.assertRaisesRegex(bundle.BundleError, "exact commit"):
                    self._pack()
                if relative.endswith("index.js"):
                    run("git", "checkout", "--", relative, cwd=self.root)
                else:
                    (self.root / relative).unlink()
        source = self.root / "app/server/index.js"
        source.chmod(0o600)
        try:
            with self.assertRaisesRegex(bundle.BundleError, "exact commit"):
                self._pack()
        finally:
            source.chmod(0o644)

    def test_pack_rejects_version_commit_or_repository_mismatch(self):
        cases = [
            {"commit": "0" * 40, "source": f"{REPOSITORY}/tree/{self.commit}"},
            {"commit": self.commit, "source": f"https://github.com/attacker/repo/tree/{self.commit}"},
        ]
        for version in cases:
            with self.subTest(version=version):
                self._write("app/dist/version.json", json.dumps(version))
                with self.assertRaisesRegex(bundle.BundleError, "version.json"):
                    self._pack()

    def test_validate_rejects_manifest_identity_and_lock_hash_mismatch(self):
        self._pack()
        for field, value in (("commit", "f" * 40), ("repository", "https://github.com/other/repo"), ("lockfile_sha256", "0" * 64)):
            with self.subTest(field=field):
                def mutate(members):
                    for member, data in members:
                        if member.name == "manifest.json":
                            doc = json.loads(data)
                            doc[field] = value
                            data = bundle.canonical_json(doc)
                            member.size = len(data)
                        yield member, data
                changed = self._rewrite(mutate)
                with self.assertRaises(bundle.BundleError):
                    bundle.validate_bundle(changed, self.commit, REPOSITORY)

    def test_validate_rejects_bundled_version_identity_even_with_updated_manifest_hash(self):
        self._pack()
        bad_version = json.dumps({"commit": self.commit, "source": "https://github.com/other/repo/tree/" + self.commit}).encode()
        def mutate(members):
            document = json.loads(next(data for member, data in members if member.name == "manifest.json"))
            version_record = next(item for item in document["files"] if item["path"] == "app/dist/version.json")
            version_record["size"] = len(bad_version)
            version_record["sha256"] = hashlib.sha256(bad_version).hexdigest()
            for member, data in members:
                if member.name == "manifest.json":
                    data = bundle.canonical_json(document)
                    member.size = len(data)
                elif member.name == "app/dist/version.json":
                    data = bad_version
                    member.size = len(data)
                yield member, data
        with self.assertRaisesRegex(bundle.BundleError, "version.json"):
            bundle.validate_bundle(self._rewrite(mutate), self.commit, REPOSITORY)

    def test_cli_pack_validate_and_extract_roundtrip(self):
        archive = Path(self.temp.name) / "cli.tar.gz"
        destination = Path(self.temp.name) / "cli-release"
        common_env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
        packed = subprocess.run(
            [sys.executable, str(MODULE_PATH), "pack", "--repo-root", str(self.root), "--output", str(archive),
             "--commit", self.commit, "--repository", REPOSITORY],
            check=True, capture_output=True, text=True, env=common_env,
        )
        self.assertEqual(json.loads(packed.stdout)["commit"], self.commit)
        for command in (
            ["validate", "--bundle", str(archive)],
            ["extract", "--bundle", str(archive), "--destination", str(destination)],
        ):
            result = subprocess.run(
                [sys.executable, str(MODULE_PATH), *command, "--expected-commit", self.commit,
                 "--expected-repository", REPOSITORY],
                check=True, capture_output=True, text=True, env=common_env,
            )
            self.assertEqual(json.loads(result.stdout)["schema"], bundle.SCHEMA)
        self.assertTrue((destination / "manifest.json").is_file())
        self.assertTrue((destination / "app/server/index.js").is_file())

    def test_validate_rejects_absolute_and_traversal_paths(self):
        self._pack()
        for bad in ("/app/server/index.js", "app/dist/../../escape"):
            with self.subTest(path=bad):
                def mutate(members):
                    first = True
                    for member, data in members:
                        if member.name != "manifest.json" and first:
                            member.name = bad
                            first = False
                        yield member, data
                with self.assertRaisesRegex(bundle.BundleError, "path"):
                    bundle.validate_bundle(self._rewrite(mutate), self.commit, REPOSITORY)

    def test_validate_rejects_links_and_special_files(self):
        self._pack()
        for member_type in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.FIFOTYPE):
            with self.subTest(member_type=member_type):
                def mutate(members):
                    yield from members
                    member = tarfile.TarInfo("app/dist/unsafe")
                    member.type = member_type
                    member.linkname = "app/dist/index.html"
                    member.size = 0
                    yield member, b""
                with self.assertRaisesRegex(bundle.BundleError, "regular"):
                    bundle.validate_bundle(self._rewrite(mutate), self.commit, REPOSITORY)

    def test_validate_rejects_duplicate_extra_and_missing_members(self):
        self._pack()
        def duplicate(members):
            yield from members
            yield members[-1]
        def extra(members):
            yield from members
            member = tarfile.TarInfo("app/dist/extra.txt")
            member.size = 1
            member.mode = 0o644
            yield member, b"x"
        def missing(members):
            yield from members[:-1]
        for label, mutate in (("duplicate", duplicate), ("extra", extra), ("missing", missing)):
            with self.subTest(case=label):
                with self.assertRaises(bundle.BundleError):
                    bundle.validate_bundle(self._rewrite(mutate), self.commit, REPOSITORY)

    def test_validate_rejects_size_hash_and_mode_mismatch(self):
        self._pack()
        for field in ("size", "sha256", "mode"):
            with self.subTest(field=field):
                def mutate(members):
                    for member, data in members:
                        if member.name == "manifest.json":
                            doc = json.loads(data)
                            record = doc["files"][0]
                            record[field] = {"size": record["size"] + 1, "sha256": "0" * 64, "mode": "0600"}[field]
                            data = bundle.canonical_json(doc)
                            member.size = len(data)
                        yield member, data
                with self.assertRaises(bundle.BundleError):
                    bundle.validate_bundle(self._rewrite(mutate), self.commit, REPOSITORY)

    def test_failed_extract_leaves_no_destination_or_staging_directory(self):
        self._pack()
        def mutate(members):
            for member, data in members:
                if member.name == "app/dist/index.html":
                    data = b"wrong\n"
                    member.size = len(data)
                yield member, data
        changed = self._rewrite(mutate)
        destination = Path(self.temp.name) / "releases" / self.commit[:7]
        with self.assertRaises(bundle.BundleError):
            bundle.extract_bundle(changed, destination, self.commit, REPOSITORY)
        self.assertFalse(destination.exists())
        self.assertEqual(list(destination.parent.glob(f".{destination.name}.stage-*")), [])

    def test_bundle_and_destination_symlinks_are_rejected(self):
        self._pack()
        archive_link = Path(self.temp.name) / "bundle-link.tar.gz"
        archive_link.symlink_to(self.archive)
        with self.assertRaisesRegex(bundle.BundleError, "symlink"):
            bundle.validate_bundle(archive_link, self.commit, REPOSITORY)
        destination = Path(self.temp.name) / "release-link"
        destination.symlink_to(Path(self.temp.name) / "missing-release")
        with self.assertRaisesRegex(bundle.BundleError, "already exists"):
            bundle.extract_bundle(self.archive, destination, self.commit, REPOSITORY)

    def test_validate_enforces_configurable_file_and_byte_bounds(self):
        self._pack()
        with self.assertRaisesRegex(bundle.BundleError, "file limit"):
            bundle.validate_bundle(self.archive, self.commit, REPOSITORY, max_files=1)
        with self.assertRaisesRegex(bundle.BundleError, "byte limit"):
            bundle.validate_bundle(self.archive, self.commit, REPOSITORY, max_bytes=1)

    def test_validate_bounds_hidden_pax_metadata_before_member_is_yielded(self):
        malicious = Path(self.temp.name) / "pax-metadata.tar.gz"
        data = b"{}\n"
        with tarfile.open(malicious, "w:gz", format=tarfile.PAX_FORMAT) as archive:
            member = tarfile.TarInfo("manifest.json")
            member.mode = 0o644
            member.size = len(data)
            member.pax_headers = {"comment": "x" * 40000}
            archive.addfile(member, io.BytesIO(data))
        with self.assertRaisesRegex(bundle.BundleError, "gzip-expanded byte limit"):
            bundle.validate_bundle(malicious, self.commit, REPOSITORY, max_bytes=1024, max_files=2)


if __name__ == "__main__":
    unittest.main()
