#!/usr/bin/env bash
# Deploy one CI-green commit of main to Dexter and prove it is running.
#
#   deploy/deploy.sh [<sha>]        # default: public OpenPoker main
#   deploy/deploy.sh --dry-run [<sha>]
#   deploy/deploy.sh --staging [<sha>]     # rehearse it on staging first; required before a release
#   deploy/deploy.sh --allow-older <sha>   # deliberate rollback to a commit older than the live one
#   deploy/deploy.sh --skip-rehearsal [<sha>]   # urgent release that never ran on staging
#
# Runs on the operator's Mac. Ships exactly the committed tree (git archive), never the
# working copy, and keeps Git and GitHub credentials off the shared host.
set -euo pipefail

HOST="${DANGG_DEPLOY_HOST:-dexter}"
STAGING_ROOT="${DANGG_STAGING_ROOT:-~/openplayers-staging}"
STAGING_HEALTH_URL="${DANGG_STAGING_HEALTH_URL:-https://staging.openplayers.live/healthz}"
CI_WORKFLOW="ci.yml"
HEALTH_TIMEOUT_SEC=180
LIVE_COMMIT_TIMEOUT_SEC=10

DRY_RUN=0
ALLOW_OLDER=0
IS_ROLLBACK=0
SKIP_REHEARSAL=0
TARGET=production
while [[ "${1:-}" == --* ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --allow-older) ALLOW_OLDER=1 ;;
    --skip-rehearsal) SKIP_REHEARSAL=1 ;;
    --staging) TARGET=staging ;;
    *) echo "deploy: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

if [[ $TARGET == staging ]]; then
  REMOTE_ROOT="$STAGING_ROOT"
  HEALTH_URL="$STAGING_HEALTH_URL"
else
  REMOTE_ROOT="${DANGG_REMOTE_ROOT:-~/dangro}"
  HEALTH_URL="${DANGG_HEALTH_URL:-https://openplayers.live/healthz}"
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"
# Remote names differ between OpenPlayers and contributor clones. Pin the release authority.
PUBLIC_REPO="OpenPoker4all/OpenPoker"
PUBLIC_REF="refs/remotes/openpoker-release/main"
git fetch --quiet "https://github.com/$PUBLIC_REPO.git" "main:$PUBLIC_REF"
sha="$(git rev-parse --verify "${1:-$PUBLIC_REF}^{commit}")"
short="${sha:0:12}"
echo "deploy: commit $short"

if ! git merge-base --is-ancestor "$sha" "$PUBLIC_REF"; then
  echo "deploy: refusing, $short is not on $PUBLIC_REPO main" >&2
  exit 1
fi

conclusion="$(gh run list --repo "$PUBLIC_REPO" --branch main --event push --workflow "$CI_WORKFLOW" --commit "$sha" --limit 1 --json conclusion --jq '.[0].conclusion // ""')"
if [[ "$conclusion" != success ]]; then
  echo "deploy: refusing, latest $CI_WORKFLOW push run for $short is ${conclusion:-missing or unfinished}" >&2
  exit 1
fi
echo "deploy: CI green for $short"

# The commit a site reports, or nothing when its health URL does not answer or names none.
site_commit() { # site_commit <health url>
  local body commit_field='"commit"[[:space:]]*:[[:space:]]*"([0-9a-f]{7,40})"'
  body="$(curl -fsS --max-time "$LIVE_COMMIT_TIMEOUT_SEC" "$1")" || return 0
  if [[ "$body" =~ $commit_field ]]; then echo "${BASH_REMATCH[1]}"; fi
}

# Host settings (deploy/.env) outlive a rollout, so a commit older than the live one can meet
# settings it does not understand and stop at startup. Never downgrade the site by accident.
# A site that is down reports no commit and stays deployable: a deploy is how it is fixed.
live_commit='' # what the site ran before this rollout, when it says so
refuse_older_than_live() {
  local reported live
  reported="$(site_commit "$HEALTH_URL")"
  live_commit="$(git rev-parse --verify --quiet "$reported^{commit}" 2>/dev/null || true)"
  if [[ -z "$reported" ]]; then
    echo "deploy: warning, $HEALTH_URL reports no running commit; not checked that $short is at least as new as the live one" >&2
    return 0
  fi
  if ! live="$(git rev-parse --verify --quiet "$reported^{commit}" 2>/dev/null)" ||
     ! git merge-base --is-ancestor "$live" "$PUBLIC_REF"; then
    echo "deploy: warning, live commit ${reported:0:12} is not on $PUBLIC_REPO main; not checked that $short is at least as new" >&2
    return 0
  fi
  if [[ "$live" == "$sha" ]]; then
    echo "deploy: $short is the live commit; deploying it again"
    return 0
  fi
  if git merge-base --is-ancestor "$live" "$sha"; then
    echo "deploy: $short contains the live commit ${live:0:12}"
    return 0
  fi
  if [[ $ALLOW_OLDER == 1 ]]; then
    IS_ROLLBACK=1
    echo "deploy: warning, --allow-older: $short is older than the live commit ${live:0:12} (it does not contain it)" >&2
    return 0
  fi
  echo "deploy: refusing, $short is older than the live commit ${live:0:12} (it does not contain it)" >&2
  echo "deploy: deploy a commit that contains ${live:0:12}, or pass --allow-older for a deliberate rollback" >&2
  exit 1
}

# A release goes live only after this exact commit started and answered on staging. A deliberate
# rollback already ran on the live site.
require_rehearsal() {
  local rehearsed
  if [[ $SKIP_REHEARSAL == 1 ]]; then
    echo "deploy: warning, --skip-rehearsal: $short was not checked on staging" >&2
    return 0
  fi
  if [[ $IS_ROLLBACK == 1 ]]; then return 0; fi
  rehearsed="$(site_commit "$STAGING_HEALTH_URL")"
  if [[ "$rehearsed" == "$sha" ]]; then
    echo "deploy: staging runs $short"
    return 0
  fi
  echo "deploy: refusing, staging runs ${rehearsed:-nothing that answers}, not $short" >&2
  echo "deploy: rehearse it with deploy/deploy.sh --staging $short, or pass --skip-rehearsal when it cannot wait" >&2
  exit 1
}
if [[ $TARGET == production ]]; then
  refuse_older_than_live
  if [[ $DRY_RUN == 0 ]]; then require_rehearsal; fi
else
  live_commit="$(git rev-parse --verify --quiet "$(site_commit "$HEALTH_URL")^{commit}" 2>/dev/null || true)"
fi

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
git archive "$sha" app tools deploy LICENSE LICENSES THIRD-PARTY-NOTICES.txt | tar -x -C "$stage"

# Mirror app/ and tools/ exactly, so files deleted from Git also leave the host. Protect what is
# generated on the host and never committed: local data and build output. Client assets are
# committed, so anything under public/ that is not in Git (old extracted files) is removed.
rsync_opts=(-az --delete
  --filter='P /server/data/**' --filter='P /node_modules/**' --filter='P /dist/**')
if [[ $DRY_RUN == 1 ]]; then
  rsync "${rsync_opts[@]}" --dry-run --itemize-changes "$stage/app/" "$HOST:$REMOTE_ROOT/app/"
  echo "deploy: dry run only; nothing changed on $HOST"
  exit 0
fi

# What the admin's Updates page shows about this rollout; host_helper.py on the host keeps it.
kind=release rehearsal=passed
if [[ $IS_ROLLBACK == 1 ]]; then kind=rollback rehearsal='not needed'; fi
if [[ $SKIP_REHEARSAL == 1 ]]; then rehearsal=skipped; fi
if [[ $TARGET == staging ]]; then kind=rehearsal rehearsal=''; fi
who="$(git config user.name 2>/dev/null || id -un)"
{ if [[ -n "$live_commit" && $IS_ROLLBACK == 0 ]]; then git log --first-parent --format='%s%x1f%b%x1e' "$live_commit..$sha" 2>/dev/null || true; fi; } |
  python3 "$(dirname "${BASH_SOURCE[0]}")/../tools/release-record.py" "$sha" "$live_commit" "$kind" "$rehearsal" "$who" > "$stage/release.json"

# Stage privately before taking the host lock. No live files change during upload.
# Use the remote login directory for ~/ paths without evaluating shell input.
root=${REMOTE_ROOT#\~\/}
remote_cd="cd -- $(printf '%q' "$root")"
incoming="$(ssh "$HOST" "$remote_cd && mktemp -d .rollout.XXXXXXXX")"
[[ "$incoming" =~ ^\.rollout\.[[:alnum:]]{8}$ ]] || { echo 'deploy: invalid staging directory' >&2; exit 1; }
cleanup() {
  rm -rf "$stage"
  ssh "$HOST" "$remote_cd && rm -r -- $incoming" </dev/null || echo "deploy: staging cleanup failed: $incoming" >&2
}
trap cleanup EXIT
# The watchdog is host policy, not an artifact from the public release archive.
git show HEAD:deploy/keepalive.sh > "$stage/expected-keepalive"
rsync -az --link-dest=.. "$stage/" "$HOST:$REMOTE_ROOT/$incoming/"

ssh "$HOST" "$remote_cd && bash -s -- $incoming $sha $(printf '%q' "$HEALTH_URL") $HEALTH_TIMEOUT_SEC https://github.com/$PUBLIC_REPO $TARGET" <<'ROLLOUT'
set -euo pipefail
incoming=$1 sha=$2 health_url=$3 timeout=$4 source_repository=$5 target=$6
if [[ $target == staging ]]; then
  compose_file=compose.staging.yml compose=(docker compose -f compose.staging.yml)
else
  compose_file=compose.yml compose=(docker compose)
fi
command -v python3 >/dev/null || { echo "deploy: python3 required on host for health verification" >&2; exit 1; }
exec 9>>deploy/.maintenance.lock
flock -n 9 || { echo 'deploy: cannot acquire maintenance lock; retry later' >&2; exit 1; }
# The watchdog looks after production only.
if [[ $target == production ]]; then
  cmp -s "$incoming/expected-keepalive" deploy/keepalive.sh || {
    echo 'deploy: install the matching OpenPlayers keepalive.sh before rollout (see ALWAYS-ON.md)' >&2
    exit 1
  }
fi
# Only releases that mount the operator certificates need them.
if grep -Fq '/etc/dangg/operator-tls:/run/operator-tls:ro' "$incoming/deploy/$compose_file"; then
  bash "$incoming/deploy/operator-tls-preflight.sh" /etc/dangg/operator-tls
fi
recovery='rehearse the previous commit again'
if [[ $target == production ]]; then
  rollback="dangro-game:rollback-$(date +%Y%m%d-%H%M)"
  docker tag dangro-game:latest "$rollback"
  recovery="rollback image: $rollback"
  echo "deploy: $recovery"
elif docker image inspect openplayers-staging-game:latest >/dev/null 2>&1; then
  rollback="openplayers-staging-game:rollback-$(date +%Y%m%d-%H%M)" # lets the admin rehearse going back
  docker tag openplayers-staging-game:latest "$rollback"
fi
rsync -a --delete --filter='P /server/data/**' --filter='P /node_modules/**' --filter='P /dist/**' "$incoming/app/" app/
rsync -a --delete "$incoming/tools/" tools/
rsync -a --exclude=/.env --exclude=/.env.staging --exclude=/keepalive.sh --exclude=/.maintenance.lock "$incoming/deploy/" deploy/
rsync -a "$incoming/LICENSE" "$incoming/THIRD-PARTY-NOTICES.txt" ./
rsync -a "$incoming/LICENSES/" LICENSES/
if [[ $target == staging ]]; then echo "$sha" > STAGING_COMMIT; fi
cd deploy
recorded=''
record() { # record ok|failed: a rollout never fails because it could not be written down
  recorded=1
  python3 host_helper.py "$target" record "../$incoming/release.json" "$1" "${rollback:-}" ||
    echo 'deploy: warning, this rollout is missing from the Updates page' >&2
}
trap '[[ -n "$recorded" ]] || record failed' EXIT
GIT_SHA=$sha SOURCE_REPOSITORY=$source_repository "${compose[@]}" build game
"${compose[@]}" up -d game

# A rehearsal says less about a feature that is off on staging and on for players. These settings
# are switches, not secrets. A difference is reported, never changed.
compare_switches() {
  local name live staged
  for name in DANGG_PLAY_ROTATION DANGG_PLAY_ROTATION_FORMATS GGPOKER_FLIP_LIVE_ENABLED \
    GGPOKER_DIAMONDS GGPOKER_MARKETPLACE_ENFORCEMENT GGPOKER_ORGANIZER_CHIPS GGPOKER_PAID_CLUB_ENTRY GGPOKER_PLAYER_CHIP_SALES GGPOKER_SHOWCASE_TOURNAMENTS GGPOKER_USAGE_BILLING; do
    live="$(docker exec dangro-game-1 printenv "$name" </dev/null || true)"
    staged="$("${compose[@]}" exec -T game printenv "$name" </dev/null || true)"
    [[ "$live" == "$staged" ]] || echo "deploy: note, $name is '${staged}' on staging and '${live}' on the live site"
  done
}

deadline=$((SECONDS + timeout))
while (( SECONDS < deadline )); do
  running="$(curl -fsS --max-time 5 "$health_url" 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("commit", ""))' 2>/dev/null || true)"
  if [[ "$running" == "$sha" ]]; then
    echo "deploy: $health_url reports ${sha:0:12}. Done."
    record ok
    if [[ $target == staging ]]; then compare_switches; fi
    exit 0
  fi
  sleep 5
done
echo "deploy: $health_url did not report ${sha:0:12} within ${timeout}s (last: ${running:-none}); $recovery" >&2
exit 1
ROLLOUT
