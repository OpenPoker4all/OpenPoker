# Private CI runtime staging

This route stages the verified CI build for the local private Play Money preview.
It does not publish private code, install dependencies, restart the preview, or
deploy to OpenPlayers.live or DanGG.live.

The private CI build packages the same runtime directories used by
`deploy/Dockerfile`: `app/server`, `app/dist`, `app/public`, the package manifest
and lockfile. The manifest binds every regular file to its path, size, mode and
SHA-256. Tracked runtime sources must match the exact commit; the generated
build's source offer must name that commit in the private repository.

Only a private-main push uploads `private-preview-runtime-<full SHA>`. Upload
alone is insufficient: admission requires the entire exact main-push CI run to
have succeeded and the requested commit to remain current private main. The
GitHub artifact identity, repository IDs, size and digest are checked before
download, and authority is rechecked afterward.

With an existing authenticated `gh` session, an existing release directory and
adequate storage, stage a successful run using:

```sh
python3 deploy/private-preview-admit.py \
  --commit FULL_MAIN_COMMIT_SHA \
  --run-id SUCCESSFUL_MAIN_PUSH_CI_RUN_ID \
  --releases-root /Volumes/XS1000/Sandbox/dangg-private-staging/releases
```

The resulting `releases/<short SHA>/app` has no `node_modules` or data directory.
The command refuses an existing release destination and discards temporary
downloads after completion or failure. Archive paths, links, special files,
duplicate or unmanifested members, size excesses and altered contents fail
validation. No credentials or runtime database are included.

Before a separate preview restart, verify dependency/lockfile compatibility,
allow active tournaments to finish, preserve a consistent database backup and
use the existing preview deployment checks to compare saved hands, transactions,
wallets and tickets before and after the change. This staging command does not
authorize or perform that restart. Production retains its public-main release
workflow and approval requirements.

Focused checks:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s deploy -p '*_test.py'
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s research/private-preview -p 'test_*.py'
```
