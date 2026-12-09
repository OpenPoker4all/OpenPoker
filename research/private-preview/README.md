# Private-preview runtime bundle

This utility packages the already-built private application for a separately
authorized preview host. CI only stages an artifact; it does not deploy, restart,
or authorize a release.

## CLI

From the repository root:

```sh
python3 research/private-preview/runtime_bundle.py pack \
  --repo-root . \
  --commit "$GITHUB_SHA" \
  --repository https://github.com/DansiDanutz/DanGG \
  --output "$RUNNER_TEMP/runtime-bundle.tar.gz"

python3 research/private-preview/runtime_bundle.py validate \
  --bundle runtime-bundle.tar.gz \
  --expected-commit "$SHA" \
  --expected-repository https://github.com/DansiDanutz/DanGG

python3 research/private-preview/runtime_bundle.py extract \
  --bundle runtime-bundle.tar.gz \
  --destination /preview/releases/${SHA:0:7} \
  --expected-commit "$SHA" \
  --expected-repository https://github.com/DansiDanutz/DanGG
```

`extract` requires a new release-root destination. A successful extraction
creates `manifest.json` and `app/` beneath that root using a sibling temporary
directory followed by an atomic rename. It never creates dependency symlinks,
changes a current-release pointer, or restarts a service.

The default validation limits are 5,000 archive files and 200 MiB of declared
uncompressed content. A streaming gzip reader also bounds tar headers, padding,
and PAX/GNU metadata to that content budget plus 4 KiB per permitted member and
10 KiB terminal padding. Tests may lower the content/file bounds with
`--max-files` and `--max-bytes`; callers cannot raise them above the defaults.

## Manifest v1

The archive contains one `manifest.json` plus the regular files named by the
manifest. Its canonical JSON shape is:

```json
{
  "schema": "dangg.private-preview.runtime.v1",
  "repository": "https://github.com/DansiDanutz/DanGG",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "lockfile_sha256": "64 lowercase hex characters",
  "files": [
    {
      "path": "app/package.json",
      "size": 123,
      "sha256": "64 lowercase hex characters",
      "mode": "0644"
    }
  ]
}
```

Files are sorted by path. The allowlist is exactly the tracked `app/server/`,
tracked `app/public/`, tracked `app/package.json`, tracked
`app/pnpm-lock.yaml`, and generated `app/dist/`. The tracked inputs must match
the requested Git commit with no included untracked files. `dist/version.json`
must name the same full commit and the corresponding source URL.

Validation rejects absolute/traversing or non-canonical paths, duplicates,
links and special files, extra or missing members, unsafe modes, invalid
manifest/version identity, and size/hash/mode mismatches. Successful validation
does not establish GitHub workflow provenance or grant preview-release authority;
the admission layer and operator remain separate gates.
