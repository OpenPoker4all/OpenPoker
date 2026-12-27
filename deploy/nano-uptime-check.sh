#!/bin/bash
# nano-uptime-check.sh — runs on Nano, checks openplayers.live from outside Dexter.
#
# The watchdog on Dexter can restart a hung container, but it cannot report a dead
# droplet, a broken Traefik route or an expired certificate. This runs on the other
# droplet, so it still notices when Dexter is unreachable.
#
# Alerts only on state changes (down -> up, up -> down) to avoid spam. It also
# alerts when /healthz warnings change (stale tournament rooms, disk >= 90% used);
# that needs python3 on Nano, otherwise the uptime check still runs. The Discord
# webhook is read from the existing ~/droplet-discord-alert.sh on this host rather
# than being duplicated here.
#
# Install on Nano:
#   scp deploy/nano-uptime-check.sh nano:~/danggro-uptime-check.sh
#   ssh nano 'chmod +x ~/danggro-uptime-check.sh'
#   crontab: */5 * * * * ~/danggro-uptime-check.sh >/dev/null 2>&1
set -uo pipefail

URL="${DANGGRO_URL:-https://openplayers.live/healthz}"
STATE="${DANGGRO_STATE:-$HOME/.danggro-uptime-state}"
LOG="${DANGGRO_LOG:-$HOME/danggro-uptime.log}"
DRY_RUN="${DANGGRO_DRY_RUN:-0}"

# Keep the log bounded.
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 524288 ]; then
  tail -c 131072 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# No temporary file: with a full disk here, a healthy site would look down.
answer="$(curl -s -w '\n%{http_code}' --max-time 15 "$URL" 2>/dev/null)" || answer=$'\n000'
code="${answer##*$'\n'}"
body="${answer%$'\n'*}"
prev="$(cat "$STATE" 2>/dev/null || true)"
prev="${prev:-unknown}" # A full disk leaves an empty state file.

# Save a state. A value of the same length is written over the old one, which works on a full disk.
save() {
  local old; old="$(cat "$1" 2>/dev/null || true)"
  [ "$old" = "$2" ] && return 0
  if [ "${#old}" = "${#2}" ]; then { printf '%s\n' "$2" 1<>"$1"; } 2>/dev/null; else { printf '%s\n' "$2" > "$1"; } 2>/dev/null; fi
  [ "$(cat "$1" 2>/dev/null)" = "$2" ]
}

# True in one of the twelve checks an hour, for alerts that cannot remember they were sent.
hourly() { [ "$((10#${DANGGRO_MINUTE:-$(date +%M)}))" -lt 5 ]; }

alert() {
  local message="$1"
  echo "$(date -Is) ALERT $message"
  [ "$DRY_RUN" = "1" ] && { echo "(dry run, not sent)"; return 0; }
  local hook
  hook="$(grep -oE 'https://discord\.com/api/webhooks/[A-Za-z0-9/_-]+' "$HOME/droplet-discord-alert.sh" 2>/dev/null | head -1)"
  if [ -n "$hook" ]; then
    curl -s -H 'content-type: application/json' \
      -d "{\"content\":\"[openplayers.live] $message\"}" "$hook" >/dev/null 2>&1 \
      && echo "$(date -Is) alert sent" || echo "$(date -Is) alert send failed"
  else
    echo "$(date -Is) no webhook found; alert only logged"
  fi
}

# Report a change once. When it cannot be saved it would repeat at every check, so then only hourly.
report_change() {
  if save "$1" "$2"; then
    [ -z "$3" ] || alert "$3"
  elif hourly; then
    alert "${3:-WARN} (the uptime check cannot save its state, so this repeats hourly)"
  fi
}

if [ "$code" = "200" ]; then
  if [ "$prev" != "200" ]; then
    message="RECOVERED — $URL is answering again"
    [ "$prev" = "unknown" ] && message=""
    report_change "$STATE" 200 "$message"
  fi
  warnings="$(printf '%s' "$body" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("; ".join(d.get("warnings") or []))' 2>/dev/null || true)"
  # Only a checksum of fixed length is kept; zeros mean no warnings.
  none=0000000000
  mark="$none"
  [ -z "$warnings" ] || mark="$(printf '%010d' "$(printf '%s' "$warnings" | cksum | cut -d' ' -f1)")"
  prev_mark="$(cat "$STATE.warn" 2>/dev/null || true)"
  if [ "$mark" != "${prev_mark:-$none}" ]; then
    message="WARN — $warnings"
    [ -n "$warnings" ] || message="OK — warnings cleared"
    report_change "$STATE.warn" "$mark" "$message"
  fi
  exit 0
fi

{ echo "$(date -Is) code=$code prev=$prev" >> "$LOG"; } 2>/dev/null
if [ "$prev" = "200" ] || [ "$prev" = "unknown" ]; then
  # An outage is reported even when it cannot be saved: repeats are better than silence.
  save "$STATE" "$code"
  alert "DOWN — $URL returned $code"
else
  save "$STATE" "$code"
fi
exit 1
