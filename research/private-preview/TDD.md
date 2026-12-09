# Private-preview bundle TDD evidence

Source plan: requirements were supplied directly for the private-preview CI
bundle; no separate plan file was used.

## Journeys

- A CI build can package only its exact committed runtime sources and matching
  generated web build into a deterministic, hash-bound artifact.
- An admission operator can validate or atomically stage a new release root
  without overwriting an existing release or creating partial state.
- A malformed or identity-mismatched archive is rejected before it can become a
  release, with bounded file count and expanded bytes.

## RED / GREEN

- RED: `python3 -m unittest research/private-preview/test_runtime_bundle.py`
  failed with `FileNotFoundError` for the intentionally absent
  `runtime_bundle.py`.
- GREEN: `python3 -m unittest discover -s research/private-preview -p
  'test_*.py' -v` passed after the minimal pack/validate/extract implementation.

## Guarantees

| Guarantee | Test |
| --- | --- |
| Clean deterministic CLI and module round trips preserve the allowlist and release-root layout | `test_clean_roundtrip_validates_and_stages_exact_allowlist`, `test_cli_pack_validate_and_extract_roundtrip` |
| Dirty/untracked source and mismatched build identity cannot be packed | `test_pack_rejects_dirty_or_untracked_included_source`, `test_pack_rejects_version_commit_or_repository_mismatch` |
| Manifest and bundled version identity are independently enforced | `test_validate_rejects_manifest_identity_and_lock_hash_mismatch`, `test_validate_rejects_bundled_version_identity_even_with_updated_manifest_hash` |
| Traversal, absolute paths, links, special files, duplicates, extras and omissions are rejected | adversarial `test_validate_*` cases |
| Size, hash, mode and configurable resource limits are enforced | `test_validate_rejects_size_hash_and_mode_mismatch`, `test_validate_enforces_configurable_file_and_byte_bounds` |
| Hidden PAX/GNU metadata and tar padding count against a streaming gzip-expanded bound while ordinary long paths round-trip | `test_validate_bounds_hidden_pax_metadata_before_member_is_yielded`, `test_clean_roundtrip_validates_and_stages_exact_allowlist` |
| Failed extraction leaves neither destination nor staging residue | `test_failed_extract_leaves_no_destination_or_staging_directory` |

No frontend build, deployment, dependency installation, restart, GitHub artifact
download, or target preview acceptance was performed locally.
