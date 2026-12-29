#!/usr/bin/env bash
# deploy.sh must not put a commit older than the live one on the site, or one that never ran on
# staging, unless told to.
# Offline: a throwaway release repository stands in for GitHub (real Git decides ancestry), and
# curl, gh, ssh and rsync are stubs on PATH that record their calls.
set -euo pipefail
deploy="$(cd "$(dirname "$0")" && pwd)/deploy.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
public="$work/public" operator="$work/operator" bin="$work/bin" calls="$work/calls"

# Keep the machine's own Git settings (signing, hooks, URL rewrites) out of the fixture.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.invalid
# Names that resolve nowhere, in case a stub is ever bypassed.
export DANGG_DEPLOY_HOST=host.invalid DANGG_HEALTH_URL=https://health.invalid/healthz
export DANGG_STAGING_HEALTH_URL=https://staging.invalid/healthz

# Public main: older <- live <- newer. Every commit carries the paths deploy.sh archives.
mkdir -p "$public/app" "$public/tools" "$public/deploy" "$public/LICENSES" "$bin"
git -C "$public" init -q
git -C "$public" symbolic-ref HEAD refs/heads/main
for file in tools/file deploy/keepalive.sh LICENSE LICENSES/file THIRD-PARTY-NOTICES.txt; do
  echo fixture > "$public/$file"
done
commit() { # commit <repository> <content>: prints the new commit
  echo "$2" > "$1/app/file"
  git -C "$1" add -A
  git -C "$1" commit -q -m "$2"
  git -C "$1" rev-parse HEAD
}
older="$(commit "$public" older)"
live="$(commit "$public" live)"
newer="$(commit "$public" newer)"

# The operator's clone fetches "GitHub" from the fixture, and has one commit that was never published.
git clone -q "$public" "$operator"
git -C "$operator" config "url.$public.insteadOf" https://github.com/OpenPoker4all/OpenPoker.git
unpublished="$(commit "$operator" unpublished)"
unknown=ffffffffffffffffffffffffffffffffffffffff

stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$bin/$1"; chmod +x "$bin/$1"; }
stub curl 'echo "curl $*" >> "$CALLS"; case "$*" in *staging.invalid*) printf "%s" "${STAGING_BODY:-}"; exit 0 ;; esac; [[ -z "${HEALTH_DOWN:-}" ]] || exit 7; printf "%s" "${HEALTH_BODY:-}"'
stub gh 'echo success'
stub rsync 'echo "rsync $*" >> "$CALLS"'
stub ssh 'echo "ssh $*" >> "$CALLS"; case "$*" in *"mktemp -d"*) echo .rollout.abcdefgh ;; esac'

health() { printf '{"ok":true,"service":"dangro-game","commit":"%s","uptimeSec":5}' "$1"; }
staged='' # what staging answers; empty: it runs the commit being released
run() { # run <health body, or DOWN> [deploy.sh arguments]: sets $status and $out
  local body="$1" down=''
  shift
  if [[ "$body" == DOWN ]]; then body='' down=1; fi
  : > "$calls"
  local staging="${staged:-$(health "$(git -C "$operator" rev-parse --verify --quiet "${@: -1}^{commit}" || echo "$newer")")}"
  set +e
  out="$(cd "$operator" && PATH="$bin:$PATH" CALLS="$calls" HEALTH_BODY="$body" HEALTH_DOWN="$down" STAGING_BODY="$staging" \
    bash "$deploy" "$@" 2>&1)"
  status=$?
  set -e
}
fail() {
  { echo "FAIL: $1"; echo "--- exit $status, output:"; echo "$out"; echo '--- calls:'; cat "$calls"; } >&2
  exit 1
}
says() { grep -Fq -- "$1" <<< "$out" || fail "$2: output does not say '$1'"; }
asked_health_once() {
  [[ "$(grep -c "^curl .*$DANGG_HEALTH_URL\$" "$calls")" == 1 ]] && grep -q "^curl .*$DANGG_HEALTH_URL\$" "$calls" ||
    fail "$1: expected one read of the health URL"
}
refused() {
  [[ $status == 1 ]] || fail "$1: expected a refusal"
  asked_health_once "$1"
  if grep -Eq '^(rsync|ssh) ' "$calls"; then fail "$1: reached the host"; fi
}
allowed_dry_run() {
  [[ $status == 0 ]] || fail "$1: expected the dry run to pass"
  asked_health_once "$1"
  grep -q '^rsync .*--dry-run' "$calls" || fail "$1: never reached the dry-run transfer"
  if grep -q '^ssh ' "$calls"; then fail "$1: a dry run opened a host session"; fi
}
rolled_out() { # rolled_out <case> <commit>
  [[ $status == 0 ]] || fail "$1: expected the rollout to pass"
  asked_health_once "$1"
  grep -q "^ssh .*bash -s -- .rollout.abcdefgh $2 " "$calls" || fail "$1: never started the rollout of $2"
}
names_both() { says "${older:0:12}" "$1"; says "${live:0:12}" "$1"; }

# An older target is refused before anything reaches the host, in a dry run and in a real run.
run "$(health "$live")" --dry-run "$older"
refused 'older commit, dry run'; names_both 'older commit, dry run'; says '--allow-older' 'older commit, dry run'
run "$(health "$live")" "$older"
refused 'older commit'; names_both 'older commit'
# The server may report an abbreviated commit.
run "$(health "${live:0:12}")" --dry-run "$older"
refused 'older commit, abbreviated live commit'; names_both 'older commit, abbreviated live commit'

# The same commit can be deployed again.
run "$(health "$live")" --dry-run "$live"
allowed_dry_run 'same commit, dry run'
run "$(health "$live")" "$live"
rolled_out 'same commit' "$live"

# A newer target is allowed, named or as the default (public main).
run "$(health "$live")" --dry-run "$newer"
allowed_dry_run 'newer commit, dry run'
run "$(health "$live")"
rolled_out 'public main' "$newer"

# A site that is down must stay deployable: warn and go on.
run DOWN --dry-run "$older"
allowed_dry_run 'health URL down'; says 'warning' 'health URL down'
run '{"ok":true,"commit":null}' --dry-run "$older"
allowed_dry_run 'health without a commit'; says 'warning' 'health without a commit'
run DOWN "$older"
rolled_out 'health URL down' "$older"

# A live commit that public main does not contain cannot be compared: warn and go on.
run "$(health "$unpublished")" --dry-run "$older"
allowed_dry_run 'unpublished live commit'; says 'warning' 'unpublished live commit'
says "${unpublished:0:12}" 'unpublished live commit'
run "$(health "$unknown")" --dry-run "$older"
allowed_dry_run 'unknown live commit'; says 'warning' 'unknown live commit'

# The explicit override allows a deliberate rollback, and still says what it is doing.
run "$(health "$live")" --dry-run --allow-older "$older"
allowed_dry_run 'override, dry run'; names_both 'override, dry run'; says 'warning' 'override, dry run'
run "$(health "$live")" --allow-older --dry-run "$older"
allowed_dry_run 'override before --dry-run'
staged="$(health "$live")"
run "$(health "$live")" --allow-older "$older"
staged=''
rolled_out 'override' "$older"; names_both 'override'

# A release needs its own commit running on staging first; a dry run changes nothing and does not.
no_rehearsal() { # no_rehearsal <case>
  [[ $status == 1 ]] || fail "$1: expected a refusal"
  says '--staging' "$1"
  if grep -Eq '^(rsync|ssh) ' "$calls"; then fail "$1: reached the host"; fi
}
staged="$(health "$live")"
run "$(health "$live")" "$newer"
no_rehearsal 'staging runs another commit'
run "$(health "$live")" --allow-older "$newer"
no_rehearsal 'the rollback option on a commit that is not older'
run "$(health "$live")" --dry-run "$newer"
allowed_dry_run 'not rehearsed, dry run'
run "$(health "$live")" --skip-rehearsal "$newer"
rolled_out 'urgent release' "$newer"; says 'warning' 'urgent release'
staged='{}'
run "$(health "$live")" "$newer"
no_rehearsal 'staging does not answer'

# A rehearsal goes to staging's own folder and never asks for, or touches, the live site.
run "$(health "$live")" --staging "$newer"
[[ $status == 0 ]] || fail 'rehearsal: expected it to pass'
grep -q "^ssh .*cd -- openplayers-staging && bash -s -- .rollout.abcdefgh $newer .*staging.invalid.* staging\$" "$calls" || fail 'rehearsal: wrong target'
if grep -Eq 'dangro|health\.invalid' "$calls"; then fail 'rehearsal: reached for the live site'; fi
staged=''
run "$(health "$live")" "$newer"
grep -q "^ssh .*cd -- dangro && bash -s -- .* production\$" "$calls" || fail 'release: wrong target'

# A mistyped option must not be taken for a commit or silently dropped.
run "$(health "$live")" --allow-old "$older"
[[ $status == 2 ]] || fail 'unknown option: expected a usage error'
[[ ! -s "$calls" ]] || fail 'unknown option: something ran'
