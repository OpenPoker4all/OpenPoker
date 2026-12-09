#!/usr/bin/env python3
"""Build and safely stage the private-preview runtime artifact."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from typing import BinaryIO, Iterable


SCHEMA = "dangg.private-preview.runtime.v1"
CANONICAL_REPOSITORY = "https://github.com/DansiDanutz/DanGG"
DEFAULT_MAX_BYTES = 200 * 1024 * 1024
DEFAULT_MAX_FILES = 5000
TAR_HEADER_ALLOWANCE_PER_FILE = 4096
TAR_STREAM_PADDING_ALLOWANCE = 10240
MANIFEST_NAME = "manifest.json"
SOURCE_PATHS = ("app/server", "app/public", "app/package.json", "app/pnpm-lock.yaml")
DIST_PATH = "app/dist"
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
HASH_RE = re.compile(r"^[0-9a-f]{64}$")
MODE_RE = re.compile(r"^0[0-7]{3}$")


class BundleError(ValueError):
    """The bundle or its requested operation violates the preview contract."""


def canonical_json(value: object) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode("utf-8")


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _run_git(root: Path, *args: str, text: bool = True):
    try:
        result = subprocess.run(
            ["git", *args], cwd=root, check=True, capture_output=True, text=text,
        )
    except (OSError, subprocess.CalledProcessError) as error:
        detail = getattr(error, "stderr", "") or str(error)
        if isinstance(detail, bytes):
            detail = detail.decode("utf-8", "replace")
        raise BundleError(f"git verification failed: {detail.strip()}") from error
    return result.stdout


def _identity(commit: str, repository: str) -> tuple[str, str]:
    commit = commit.strip().lower()
    repository = repository.rstrip("/")
    if not SHA_RE.fullmatch(commit):
        raise BundleError("commit must be a full 40-character lowercase Git SHA")
    if repository != CANONICAL_REPOSITORY:
        raise BundleError(f"repository must be {CANONICAL_REPOSITORY}")
    return commit, repository


def _safe_path(name: str, *, allow_manifest: bool = False) -> PurePosixPath:
    if not isinstance(name, str) or not name or "\\" in name or "\x00" in name:
        raise BundleError(f"unsafe archive path: {name!r}")
    path = PurePosixPath(name)
    if path.is_absolute() or str(path) != name or any(part in ("", ".", "..") for part in path.parts):
        raise BundleError(f"unsafe archive path: {name!r}")
    if len(name.encode("utf-8")) > 512:
        raise BundleError("archive path exceeds 512 UTF-8 bytes")
    if allow_manifest and name == MANIFEST_NAME:
        return path
    if not (name.startswith("app/server/") or name.startswith("app/public/") or name.startswith("app/dist/") or name in SOURCE_PATHS[2:]):
        raise BundleError(f"path is outside the runtime allowlist: {name}")
    return path


def _regular_files(root: Path, relatives: Iterable[str]) -> dict[str, Path]:
    files: dict[str, Path] = {}
    for relative in relatives:
        target = root / relative
        if target.is_symlink():
            raise BundleError(f"symlink is not allowed: {relative}")
        if target.is_dir():
            for directory, dirnames, filenames in os.walk(target, followlinks=False):
                base = Path(directory)
                for dirname in dirnames:
                    child = base / dirname
                    if child.is_symlink():
                        raise BundleError(f"symlink is not allowed: {child.relative_to(root)}")
                for filename in filenames:
                    child = base / filename
                    rel = child.relative_to(root).as_posix()
                    info = child.lstat()
                    if not stat.S_ISREG(info.st_mode):
                        raise BundleError(f"special file is not allowed: {rel}")
                    files[rel] = child
        else:
            try:
                info = target.lstat()
            except FileNotFoundError as error:
                raise BundleError(f"required runtime path is missing: {relative}") from error
            if not stat.S_ISREG(info.st_mode):
                raise BundleError(f"required runtime path is not a regular file: {relative}")
            files[relative] = target
    return files


def _verify_source(root: Path, commit: str) -> dict[str, Path]:
    resolved = _run_git(root, "rev-parse", "--verify", f"{commit}^{{commit}}").strip().lower()
    if resolved != commit:
        raise BundleError("requested commit did not resolve exactly")
    tracked_raw = _run_git(root, "ls-tree", "-r", "-z", commit, "--", *SOURCE_PATHS, text=False)
    tracked: dict[str, str] = {}
    for item in tracked_raw.split(b"\0"):
        if not item:
            continue
        metadata, raw_path = item.split(b"\t", 1)
        mode, kind, _object_id = metadata.decode("ascii").split(" ")
        if kind != "blob" or mode not in ("100644", "100755"):
            raise BundleError(f"included Git source is not a regular blob: {raw_path!r}")
        tracked[raw_path.decode("utf-8")] = mode
    actual = _regular_files(root, SOURCE_PATHS)
    if set(actual) != set(tracked):
        added = sorted(set(actual) - set(tracked))
        missing = sorted(set(tracked) - set(actual))
        raise BundleError(f"included source does not match exact commit (extra={added[:3]}, missing={missing[:3]})")
    for relative, path in actual.items():
        expected_mode = 0o755 if tracked[relative] == "100755" else 0o644
        if stat.S_IMODE(path.stat().st_mode) != expected_mode:
            raise BundleError(f"included source mode does not match exact commit: {relative}")
    diff = subprocess.run(
        ["git", "diff", "--quiet", "--no-ext-diff", commit, "--", *SOURCE_PATHS], cwd=root,
    )
    if diff.returncode == 1:
        raise BundleError("included source does not match exact commit")
    if diff.returncode != 0:
        raise BundleError("git could not compare included source to the exact commit")
    return actual


def _record(relative: str, path: Path) -> dict[str, object]:
    mode = stat.S_IMODE(path.stat().st_mode)
    if mode & ~0o777:
        raise BundleError(f"unsafe file mode for {relative}")
    return {
        "path": relative,
        "size": path.stat().st_size,
        "sha256": _sha256_file(path),
        "mode": f"0{mode:03o}",
    }


def _validate_version(path: Path, commit: str, repository: str) -> None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise BundleError("app/dist/version.json is not valid UTF-8 JSON") from error
    if not isinstance(value, dict) or value.get("commit") != commit or value.get("source") != f"{repository}/tree/{commit}":
        raise BundleError("app/dist/version.json does not match the requested commit and repository")


def pack_bundle(repo_root: Path | str, output: Path | str, commit: str, repository: str) -> dict[str, object]:
    root = Path(repo_root).resolve()
    requested_output = Path(output).absolute()
    if os.path.lexists(requested_output):
        raise BundleError(f"output already exists: {requested_output}")
    output = requested_output.resolve()
    commit, repository = _identity(commit, repository)
    if output.exists():
        raise BundleError(f"output already exists: {output}")
    source = _verify_source(root, commit)
    dist = _regular_files(root, (DIST_PATH,))
    version_path = dist.get("app/dist/version.json")
    if version_path is None:
        raise BundleError("app/dist/version.json is missing")
    _validate_version(version_path, commit, repository)
    files = {**source, **dist}
    records = [_record(relative, files[relative]) for relative in sorted(files)]
    lock_hash = next(item["sha256"] for item in records if item["path"] == "app/pnpm-lock.yaml")
    manifest: dict[str, object] = {
        "schema": SCHEMA,
        "repository": repository,
        "commit": commit,
        "lockfile_sha256": lock_hash,
        "files": records,
    }
    manifest_bytes = canonical_json(manifest)
    if len(records) + 1 > DEFAULT_MAX_FILES:
        raise BundleError("runtime bundle exceeds the file limit")
    if sum(int(item["size"]) for item in records) + len(manifest_bytes) > DEFAULT_MAX_BYTES:
        raise BundleError("runtime bundle exceeds the byte limit")
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = tempfile.NamedTemporaryFile(prefix=f".{output.name}.", suffix=".tmp", dir=output.parent, delete=False)
    temporary_path = Path(temporary.name)
    temporary.close()
    try:
        with temporary_path.open("wb") as raw:
            with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
                with tarfile.open(fileobj=compressed, mode="w", format=tarfile.PAX_FORMAT) as archive:
                    _add_bytes(archive, MANIFEST_NAME, manifest_bytes, 0o644)
                    for record in records:
                        relative = str(record["path"])
                        _add_file(archive, relative, files[relative], int(str(record["mode"]), 8))
        if output.exists():
            raise BundleError(f"output already exists: {output}")
        os.rename(temporary_path, output)
    except Exception:
        temporary_path.unlink(missing_ok=True)
        raise
    try:
        if validate_bundle(output, commit, repository) != manifest:
            raise BundleError("packed bundle did not reproduce its manifest")
    except Exception:
        output.unlink(missing_ok=True)
        raise
    return manifest


def _tar_info(name: str, size: int, mode: int) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name)
    info.size = size
    info.mode = mode
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    info.mtime = 0
    return info


def _add_bytes(archive: tarfile.TarFile, name: str, data: bytes, mode: int) -> None:
    import io
    archive.addfile(_tar_info(name, len(data), mode), io.BytesIO(data))


def _add_file(archive: tarfile.TarFile, name: str, path: Path, mode: int) -> None:
    with path.open("rb") as handle:
        archive.addfile(_tar_info(name, path.stat().st_size, mode), handle)


def _manifest(value: bytes, commit: str, repository: str) -> tuple[dict[str, object], dict[str, dict[str, object]]]:
    try:
        document = json.loads(value.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise BundleError("manifest.json is not valid UTF-8 JSON") from error
    if not isinstance(document, dict) or set(document) != {"schema", "repository", "commit", "lockfile_sha256", "files"}:
        raise BundleError("manifest.json has an invalid shape")
    if document["schema"] != SCHEMA or document["commit"] != commit or document["repository"] != repository:
        raise BundleError("manifest identity does not match the expected release")
    if not isinstance(document["lockfile_sha256"], str) or not HASH_RE.fullmatch(document["lockfile_sha256"]):
        raise BundleError("manifest lockfile hash is invalid")
    if not isinstance(document["files"], list) or not document["files"]:
        raise BundleError("manifest files must be a non-empty list")
    records: dict[str, dict[str, object]] = {}
    ordered: list[str] = []
    for item in document["files"]:
        if not isinstance(item, dict) or set(item) != {"path", "size", "sha256", "mode"}:
            raise BundleError("manifest file record has an invalid shape")
        path = str(item.get("path", ""))
        _safe_path(path)
        if path in records:
            raise BundleError(f"duplicate manifest path: {path}")
        if not isinstance(item["size"], int) or isinstance(item["size"], bool) or item["size"] < 0:
            raise BundleError(f"invalid manifest size for {path}")
        if not isinstance(item["sha256"], str) or not HASH_RE.fullmatch(item["sha256"]):
            raise BundleError(f"invalid manifest hash for {path}")
        if not isinstance(item["mode"], str) or not MODE_RE.fullmatch(item["mode"]):
            raise BundleError(f"invalid manifest mode for {path}")
        records[path] = item
        ordered.append(path)
    if ordered != sorted(ordered):
        raise BundleError("manifest files are not sorted")
    lock = records.get("app/pnpm-lock.yaml")
    if lock is None or lock["sha256"] != document["lockfile_sha256"]:
        raise BundleError("manifest lockfile hash does not match its file record")
    if "app/dist/version.json" not in records:
        raise BundleError("manifest is missing app/dist/version.json")
    return document, records


def _copy_member(source: BinaryIO, target: BinaryIO | None, expected_size: int) -> str:
    digest = hashlib.sha256()
    remaining = expected_size
    while remaining:
        chunk = source.read(min(1024 * 1024, remaining))
        if not chunk:
            raise BundleError("archive member ended before its declared size")
        digest.update(chunk)
        if target is not None:
            target.write(chunk)
        remaining -= len(chunk)
    if source.read(1):
        raise BundleError("archive member exceeds its declared size")
    return digest.hexdigest()


class _ExpandedReader:
    """Count gzip-expanded tar bytes, including headers tarfile consumes internally."""

    def __init__(self, source: BinaryIO, limit: int):
        self.source = source
        self.limit = limit
        self.total = 0

    def read(self, size: int = -1) -> bytes:
        remaining = self.limit - self.total
        request = remaining + 1 if size is None or size < 0 else min(size, remaining + 1)
        data = self.source.read(request)
        self.total += len(data)
        if self.total > self.limit:
            raise BundleError("archive exceeds the gzip-expanded byte limit")
        return data


def _inspect_bundle(
    archive_path: Path, commit: str, repository: str, max_bytes: int, max_files: int, stage: Path | None,
) -> dict[str, object]:
    if max_bytes <= 0 or max_files <= 0:
        raise BundleError("file and byte limits must be positive")
    if max_bytes > DEFAULT_MAX_BYTES or max_files > DEFAULT_MAX_FILES:
        raise BundleError("file and byte limits cannot exceed the private-preview maximum")
    if not archive_path.is_file() or archive_path.is_symlink():
        raise BundleError("bundle must be a regular file")
    seen: dict[str, tuple[int, str, str]] = {}
    manifest_bytes: bytes | None = None
    version_bytes: bytes | None = None
    total = 0
    count = 0
    expanded_limit = max_bytes + max_files * TAR_HEADER_ALLOWANCE_PER_FILE + TAR_STREAM_PADDING_ALLOWANCE
    try:
        with archive_path.open("rb") as raw:
            with gzip.GzipFile(fileobj=raw, mode="rb") as compressed:
                counted = _ExpandedReader(compressed, expanded_limit)
                with tarfile.open(fileobj=counted, mode="r|") as archive:
                    try:
                        for member in archive:
                            count += 1
                            if count > max_files:
                                raise BundleError("archive exceeds the file limit")
                            _safe_path(member.name, allow_manifest=True)
                            if member.name in seen:
                                raise BundleError(f"duplicate archive member: {member.name}")
                            if not member.isfile():
                                raise BundleError(f"archive member is not a regular file: {member.name}")
                            if member.size < 0:
                                raise BundleError(f"archive member has a negative size: {member.name}")
                            total += member.size
                            if total > max_bytes:
                                raise BundleError("archive exceeds the byte limit")
                            if member.mode & ~0o777:
                                raise BundleError(f"archive member has an unsafe mode: {member.name}")
                            mode = stat.S_IMODE(member.mode)
                            source = archive.extractfile(member)
                            if source is None:
                                raise BundleError(f"archive member cannot be read: {member.name}")
                            capture = io_target = None
                            if member.name in (MANIFEST_NAME, "app/dist/version.json"):
                                import io
                                capture = io.BytesIO()
                                io_target = capture
                            output_handle = None
                            if stage is not None:
                                output_path = stage.joinpath(*PurePosixPath(member.name).parts)
                                output_path.parent.mkdir(parents=True, exist_ok=True)
                                output_handle = output_path.open("xb")
                                io_target = _DualWriter(io_target, output_handle)
                            try:
                                digest = _copy_member(source, io_target, member.size)
                            finally:
                                if output_handle is not None:
                                    output_handle.close()
                            if stage is not None:
                                os.chmod(stage.joinpath(*PurePosixPath(member.name).parts), mode)
                            if capture is not None:
                                if member.name == MANIFEST_NAME:
                                    manifest_bytes = capture.getvalue()
                                else:
                                    version_bytes = capture.getvalue()
                            seen[member.name] = (member.size, digest, f"0{mode:03o}")
                    except (OSError, tarfile.TarError) as error:
                        raise BundleError(f"archive read failed: {error}") from error
    except BundleError:
        raise
    except (OSError, EOFError, tarfile.TarError) as error:
        raise BundleError("bundle is not a readable bounded gzip tar archive") from error
    if manifest_bytes is None:
        raise BundleError("archive is missing manifest.json")
    document, records = _manifest(manifest_bytes, commit, repository)
    expected_names = {MANIFEST_NAME, *records}
    if set(seen) != expected_names:
        extra = sorted(set(seen) - expected_names)
        missing = sorted(expected_names - set(seen))
        raise BundleError(f"archive members do not match manifest (extra={extra[:3]}, missing={missing[:3]})")
    for path, record in records.items():
        size, digest, mode = seen[path]
        if (size, digest, mode) != (record["size"], record["sha256"], record["mode"]):
            raise BundleError(f"archive metadata or content does not match manifest: {path}")
    if version_bytes is None:
        raise BundleError("archive is missing app/dist/version.json")
    try:
        version = json.loads(version_bytes.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise BundleError("bundled app/dist/version.json is invalid") from error
    if not isinstance(version, dict) or version.get("commit") != commit or version.get("source") != f"{repository}/tree/{commit}":
        raise BundleError("bundled app/dist/version.json does not match the expected release")
    return document


class _DualWriter:
    def __init__(self, first: BinaryIO | None, second: BinaryIO):
        self.first = first
        self.second = second

    def write(self, data: bytes) -> int:
        if self.first is not None:
            self.first.write(data)
        return self.second.write(data)


def validate_bundle(
    archive: Path | str, expected_commit: str, expected_repository: str,
    *, max_bytes: int = DEFAULT_MAX_BYTES, max_files: int = DEFAULT_MAX_FILES,
) -> dict[str, object]:
    commit, repository = _identity(expected_commit, expected_repository)
    requested_archive = Path(archive).absolute()
    if requested_archive.is_symlink():
        raise BundleError("bundle must not be a symlink")
    return _inspect_bundle(requested_archive.resolve(), commit, repository, max_bytes, max_files, None)


def extract_bundle(
    archive: Path | str, destination: Path | str, expected_commit: str, expected_repository: str,
    *, max_bytes: int = DEFAULT_MAX_BYTES, max_files: int = DEFAULT_MAX_FILES,
) -> dict[str, object]:
    commit, repository = _identity(expected_commit, expected_repository)
    requested_archive = Path(archive).absolute()
    if requested_archive.is_symlink():
        raise BundleError("bundle must not be a symlink")
    requested_destination = Path(destination).absolute()
    if os.path.lexists(requested_destination):
        raise BundleError(f"destination already exists: {requested_destination}")
    destination = requested_destination.resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=f".{destination.name}.stage-", dir=destination.parent))
    try:
        document = _inspect_bundle(requested_archive.resolve(), commit, repository, max_bytes, max_files, stage)
        if destination.exists() or destination.is_symlink():
            raise BundleError(f"destination already exists: {destination}")
        os.rename(stage, destination)
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    return document


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    pack = commands.add_parser("pack", help="build a verified runtime-bundle.tar.gz")
    pack.add_argument("--repo-root", type=Path, required=True)
    pack.add_argument("--output", type=Path, required=True)
    pack.add_argument("--commit", required=True)
    pack.add_argument("--repository", required=True)
    for name in ("validate", "extract"):
        command = commands.add_parser(name, help=f"{name} a verified runtime bundle")
        command.add_argument("--bundle", type=Path, required=True)
        command.add_argument("--expected-commit", required=True)
        command.add_argument("--expected-repository", required=True)
        command.add_argument("--max-bytes", type=int, default=DEFAULT_MAX_BYTES)
        command.add_argument("--max-files", type=int, default=DEFAULT_MAX_FILES)
        if name == "extract":
            command.add_argument("--destination", type=Path, required=True, help="new release root; creates app/ and manifest.json beneath it")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.command == "pack":
            result = pack_bundle(args.repo_root, args.output, args.commit, args.repository)
        elif args.command == "validate":
            result = validate_bundle(args.bundle, args.expected_commit, args.expected_repository, max_bytes=args.max_bytes, max_files=args.max_files)
        else:
            result = extract_bundle(args.bundle, args.destination, args.expected_commit, args.expected_repository, max_bytes=args.max_bytes, max_files=args.max_files)
    except BundleError as error:
        print(f"private-preview bundle rejected: {error}", file=sys.stderr)
        return 2
    print(json.dumps({"schema": result["schema"], "repository": result["repository"], "commit": result["commit"], "files": len(result["files"])}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
