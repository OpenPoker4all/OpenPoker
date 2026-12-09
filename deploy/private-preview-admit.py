#!/usr/bin/env python3
"""Stage a verified private-main CI runtime. Never restart or modify a service."""
import argparse
import hashlib
import json
import os
import pathlib
import re
import stat
import subprocess
import sys
import tempfile
import threading
import zipfile

REPO = 'DansiDanutz/DanGG'
REPOSITORY = 'https://github.com/' + REPO
MAX_BUNDLE_BYTES = 200 * 1024 * 1024
MAX_ZIP_BYTES = 220 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_provenance(repo, branch, run, artifact, sha, run_id):
    require(bool(re.fullmatch('[a-f0-9]{40}', sha)), 'Expected full lowercase commit SHA')
    require(repo.get('private') is True and repo.get('full_name') == REPO,
            'Only the private DanGG repository is accepted')
    repo_id = repo.get('id')
    require(type(repo_id) is int and repo_id > 0 and repo.get('default_branch') == 'main',
            'Unexpected repository identity/default branch')
    require(branch.get('commit', {}).get('sha') == sha, 'Requested commit is not current private main')
    for key in ('repository', 'head_repository'):
        identity = run.get(key) or {}
        require(identity.get('id') == repo_id and identity.get('full_name') == REPO,
                'Workflow repository identity mismatch')
    require(run.get('id') == run_id and run.get('head_sha') == sha
            and run.get('head_branch') == 'main' and run.get('event') == 'push'
            and run.get('path') == '.github/workflows/ci.yml'
            and run.get('status') == 'completed' and run.get('conclusion') == 'success',
            'Require a successful exact-commit main-push CI run')
    require(artifact.get('name') == 'private-preview-runtime-' + sha
            and artifact.get('expired') is False, 'Artifact name or expiry mismatch')
    require(type(artifact.get('id')) is int and artifact['id'] > 0, 'Invalid artifact ID')
    size = artifact.get('size_in_bytes')
    require(type(size) is int and 0 < size <= MAX_ZIP_BYTES, 'Artifact size exceeds bound')
    identity = artifact.get('workflow_run') or {}
    require(identity.get('id') == run_id and identity.get('head_sha') == sha
            and identity.get('repository_id') == repo_id
            and identity.get('head_repository_id') == repo_id,
            'Artifact belongs to a different run, commit or repository')
    digest = artifact.get('digest')
    require(isinstance(digest, str) and bool(re.fullmatch('sha256:[a-f0-9]{64}', digest)),
            'A GitHub SHA-256 artifact digest is required')
    return digest[7:]


def file_hash(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def unpack_artifact_zip(archive, output, digest, expected_size, max_bundle_bytes=MAX_BUNDLE_BYTES):
    archive, output = pathlib.Path(archive), pathlib.Path(output)
    require(archive.stat().st_size == expected_size <= MAX_ZIP_BYTES, 'Downloaded artifact size mismatch')
    require(file_hash(archive) == digest, 'Downloaded artifact digest mismatch')
    with zipfile.ZipFile(archive) as zipped:
        members = zipped.infolist()
        require(len(members) == 1 and members[0].filename == 'runtime-bundle.tar.gz',
                'Artifact must contain exactly one runtime-bundle.tar.gz')
        member = members[0]
        mode = member.external_attr >> 16
        require(not member.is_dir() and not member.flag_bits & 1
                and (stat.S_IFMT(mode) == 0 or stat.S_ISREG(mode)), 'Unsupported ZIP member type')
        require(0 < member.file_size <= max_bundle_bytes, 'Bundle exceeds size bound')
        created = False
        try:
            with output.open('xb') as target:
                created = True
                total = 0
                with zipped.open(member) as source:
                    while chunk := source.read(1024 * 1024):
                        total += len(chunk)
                        require(total <= member.file_size <= max_bundle_bytes, 'ZIP expansion exceeds bound')
                        target.write(chunk)
                require(total == member.file_size, 'Truncated ZIP member')
        except BaseException:
            if created:
                output.unlink(missing_ok=True)
            raise
    return output


def gh_json(endpoint):
    result = subprocess.run(['gh', 'api', endpoint], check=True, capture_output=True,
                            text=True, timeout=30)
    return json.loads(result.stdout)


def provenance(sha, run_id, artifact_id=None):
    repo = gh_json('repos/' + REPO)
    branch = gh_json('repos/' + REPO + '/branches/main')
    run = gh_json(f'repos/{REPO}/actions/runs/{run_id}')
    if artifact_id is None:
        # A workflow with more than 100 artifacts is deliberately not admitted.
        listing = gh_json(f'repos/{REPO}/actions/runs/{run_id}/artifacts?per_page=100')
        require(listing.get('total_count', 0) <= 100, 'Too many workflow artifacts')
        candidates = [a for a in listing.get('artifacts', [])
                      if a.get('name') == 'private-preview-runtime-' + sha]
        require(len(candidates) == 1, 'Expected one exact-commit runtime artifact')
        artifact_id = candidates[0]['id']
    artifact = gh_json(f'repos/{REPO}/actions/artifacts/{artifact_id}')
    digest = validate_provenance(repo, branch, run, artifact, sha, run_id)
    return artifact, digest


def download_artifact(artifact_id, output, expected_size):
    # Stream to a caller-owned temporary file; gh owns authentication and redirects.
    with output.open('xb') as target:
        child = subprocess.Popen(['gh', 'api', f'repos/{REPO}/actions/artifacts/{artifact_id}/zip'],
                                 stdout=subprocess.PIPE)
        deadline = threading.Timer(120, child.kill)
        deadline.daemon = True
        deadline.start()
        try:
            count = 0
            while chunk := child.stdout.read(1024 * 1024):
                count += len(chunk)
                require(count <= expected_size <= MAX_ZIP_BYTES, 'Download exceeds declared size')
                target.write(chunk)
            require(child.wait(timeout=30) == 0, 'GitHub artifact download failed')
            require(count == expected_size, 'Truncated artifact download')
        finally:
            deadline.cancel()
            child.stdout.close()
            if child.poll() is None:
                child.kill()
                child.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--run-id', required=True, type=int)
    parser.add_argument('--releases-root', required=True, type=pathlib.Path)
    parser.add_argument('--bundle-tool', type=pathlib.Path,
                        default=pathlib.Path(__file__).resolve().parents[1] / 'research/private-preview/runtime_bundle.py')
    args = parser.parse_args()
    require(args.releases_root.is_absolute() and args.releases_root.is_dir(), 'Use an existing absolute release root')
    artifact, digest = provenance(args.commit, args.run_id)
    destination = args.releases_root / args.commit[:7]
    require(not os.path.lexists(destination), 'Release destination already exists')
    require(args.bundle_tool.is_file(), 'Trusted bundle validation tool is missing')
    with tempfile.TemporaryDirectory(prefix='.ci-admission-', dir=args.releases_root) as temporary:
        temporary = pathlib.Path(temporary)
        archive = temporary / 'artifact.zip'
        download_artifact(artifact['id'], archive, artifact['size_in_bytes'])
        bundle = unpack_artifact_zip(archive, temporary / 'runtime-bundle.tar.gz', digest,
                                     artifact['size_in_bytes'])
        # Re-read authority after download; a newer main or changed artifact stops admission.
        fresh, fresh_digest = provenance(args.commit, args.run_id, artifact['id'])
        require(fresh_digest == digest and fresh['size_in_bytes'] == artifact['size_in_bytes'],
                'Artifact metadata changed during download')
        command = [sys.executable, str(args.bundle_tool), 'extract', '--bundle', str(bundle),
                   '--expected-commit', args.commit, '--expected-repository', REPOSITORY,
                   '--destination', str(destination)]
        subprocess.run(command, check=True)
    print(json.dumps({'staged': str(destination), 'commit': args.commit, 'run_id': args.run_id,
                      'artifact_id': artifact['id'], 'artifact_zip_sha256': digest,
                      'service_restarted': False}))


if __name__ == '__main__':
    main()
