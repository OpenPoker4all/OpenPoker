#!/usr/bin/env python3
"""Tell Discord when the daily integrity check fails or a database backup is late.

    health_alert.py server     on the game host: daily check, backups and the backup disk
    health_alert.py offsite    on the backup host: the last verified pull and the newest off-site copy
    add --dry-run to print the message instead of sending it

Runs hourly from cron. A problem is sent when it starts, once a day while it lasts, and once when
everything is well again. The webhook is read from the host's own ~/droplet-discord-alert.sh, as
nano-uptime-check.sh does, so it is not copied here.
"""
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HOME = Path.home()
APP = HOME / 'dangro'
WEBHOOK_SOURCE = HOME / 'droplet-discord-alert.sh'
STATE = HOME / '.openplayers-health-alert.json'
OFFSITE = HOME / 'dangro-backups'
OFFSITE_MARKER = '.last-verified'

# The daily jobs run once in 24 hours; allow two hours for a slow or delayed run.
DAILY_LIMIT = timedelta(hours=26)
HOURLY_LIMIT = timedelta(hours=3)
REMIND_AFTER = timedelta(hours=24)
DISK_LIMIT_PERCENT = 85
DISCORD_LIMIT = 2000
MAX_ANOMALIES = 5
MAX_DETAIL = 160


def modified(path):
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)


def latest_report(log):
    """The last complete JSON report in the log, which also holds plain error lines."""
    text = log.read_text(errors='replace')
    decoder = json.JSONDecoder()
    for match in reversed(list(re.finditer(r'^\{', text, re.M))):
        try:
            report, _ = decoder.raw_decode(text, match.start())
        except ValueError:
            continue
        if isinstance(report, dict) and 'checkedAt' in report:
            return report
    return None


def audit_problems(log, now):
    try:
        report = latest_report(log)
        checked = datetime.fromisoformat(report['checkedAt'].replace('Z', '+00:00')) if report else None
    except (OSError, ValueError):
        report = checked = None
    if checked is None or now - checked > DAILY_LIMIT:
        last = f'{checked:%Y-%m-%d %H:%M} UTC' if checked else 'unknown'
        return {'audit-late': f'The daily integrity check has not finished in the last 26 hours. Last result: {last}.'}
    anomalies = report.get('anomalies') or []
    if report.get('ok') is True and not anomalies:
        return {}
    lines = [f"- {a.get('code')}: {str(a.get('detail'))[:MAX_DETAIL]}" for a in anomalies[:MAX_ANOMALIES]]
    if len(anomalies) > MAX_ANOMALIES:
        lines.append(f'- and {len(anomalies) - MAX_ANOMALIES} more')
    # Keyed by day, so each day's failed check is sent.
    return {f'audit-{checked:%Y-%m-%d}': '\n'.join([f'The daily integrity check found {len(anomalies)} problem(s).', *lines])}


def late(folder, limit, now):
    """None when the newest finished backup is recent, otherwise when it was made."""
    times = [modified(path) for path in folder.glob('backup-*.db.cms')]
    if times and now - max(times) <= limit:
        return None
    return f'{max(times):%Y-%m-%d %H:%M} UTC' if times else 'none found'


def disk_percent_used(folder):
    try:
        usage = shutil.disk_usage(folder)
    except OSError:
        return 0
    return 100 * usage.used / (usage.used + usage.free)


def backup_problems(folder, now, disk_percent):
    problems = {}
    daily = late(folder, DAILY_LIMIT, now)
    if daily:
        problems['daily-backup-late'] = f'The daily database backup is late. Newest: {daily}.'
    hourly = late(folder / 'hourly', HOURLY_LIMIT, now)
    if hourly:
        problems['hourly-backup-late'] = f'The hourly database backup is late. Newest: {hourly}.'
    if disk_percent >= DISK_LIMIT_PERCENT:
        problems['backup-disk-full'] = f'The backup disk is {disk_percent:.0f}% full. New backups stop when it is full.'
    return problems


def offsite_problems(folder, now):
    problems = {}
    try:
        verified = modified(folder / OFFSITE_MARKER)
    except OSError:
        verified = None
    if verified is None or now - verified > DAILY_LIMIT:
        last = f'{verified:%Y-%m-%d %H:%M} UTC' if verified else 'unknown'
        problems['offsite-backup-late'] = f'The off-site backup copy is late. Last verified copy: {last}.'
    # A pull can succeed while the game host has stopped making backups.
    snapshot = late(folder, DAILY_LIMIT, now)
    if snapshot:
        problems['offsite-snapshot-old'] = f'The off-site copies hold no recent backup. Newest: {snapshot}.'
    return problems


def read_state(path):
    """Problems already sent, with the time of each. An unreadable state counts as empty."""
    try:
        return {key: datetime.fromisoformat(value) for key, value in json.loads(path.read_text()).items()}
    except (OSError, ValueError, AttributeError, TypeError):
        return {}


def write_state(path, state):
    try:
        with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False) as file:
            json.dump({key: value.isoformat() for key, value in state.items()}, file)
        os.replace(file.name, path)
    except OSError as error:
        print(f'health_alert: could not save {path}: {error}', file=sys.stderr)


def notify(problems, state_path, now, send):
    """Send what is new or due for a reminder. Returns False when Discord did not take the message."""
    known = read_state(state_path)
    due = [key for key in problems if key not in known or now - known[key] >= REMIND_AFTER]
    if due:
        message = '⚠️ **OpenPlayers**\n' + '\n'.join(problems[key] for key in due)
    elif known and not problems:
        message = '✅ **OpenPlayers** OK: daily check and backups are well again.'
    else:
        # Forget what is over, so it is sent again if it comes back.
        if known.keys() - problems.keys():
            write_state(state_path, {key: sent for key, sent in known.items() if key in problems})
        return True
    if not send(message[:DISCORD_LIMIT]):
        return False  # The state is left alone, so the next run tries again.
    write_state(state_path, {key: now if key in due else known[key] for key in problems})
    return True


def send_to_discord(message):
    try:
        hook = re.search(r'https://discord\.com/api/webhooks/[A-Za-z0-9/_-]+', WEBHOOK_SOURCE.read_text())
        if not hook:
            raise ValueError('no webhook found')
        body = json.dumps({'content': message, 'allowed_mentions': {'parse': []}}).encode()
        request = urllib.request.Request(hook.group(), body, {
            'content-type': 'application/json',
            'user-agent': 'OpenPlayersHealthAlert/1.0',  # Discord refuses Python's default one.
        })
        with urllib.request.urlopen(request, timeout=15):
            return True
    except (OSError, ValueError) as error:
        # Never print the error's URL: it holds the webhook secret.
        print(f'health_alert: Discord message not sent ({type(error).__name__})', file=sys.stderr)
        return False


def main(args):
    dry_run = '--dry-run' in args
    modes = [arg for arg in args if arg != '--dry-run']
    now = datetime.now(timezone.utc)
    if modes == ['server']:
        backups = APP / 'deploy' / 'backups'
        problems = {**audit_problems(APP / 'logs' / 'daily-audit.log', now),
                    **backup_problems(backups, now, disk_percent_used(backups))}
    elif modes == ['offsite']:
        problems = offsite_problems(OFFSITE, now)
    else:
        print(__doc__, file=sys.stderr)
        return 2
    if dry_run:
        print('\n'.join(problems.values()) or 'healthy: nothing to send')
        return 0
    return 0 if notify(problems, STATE, now, send_to_discord) else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
