#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Shows the admin which releases and backups the game host has, and carries out four requests.

    host_helper.py production|staging             one round, from cron every minute
    host_helper.py production|staging record <release.json> ok|failed [<rollback image>]
                                                  called by deploy.sh after a rollout
    host_helper.py production|staging copy-tested <json>
                                                  called by tools/backup-restore-test.sh

The game container never controls the host. It can only leave one small request file in its own data
volume; this script reads it, and does nothing but the four actions below, each with its own checks:
back up now, test a restore, apply a restore that is already queued, go back one release.
"""
import fcntl
import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

TARGETS = {
    'production': {'compose': 'compose.yml', 'image': 'dangro-game', 'health': 'http://127.0.0.1:5198/healthz'},
    'staging': {'compose': 'compose.staging.yml', 'image': 'openplayers-staging-game', 'health': 'http://127.0.0.1:5298/healthz'},
}
ACTIONS = ('backup_now', 'test_restore', 'apply_restore', 'rollback')
SITE_ADDRESS = '127.0.0.1:5198'  # What the site calls itself. Staging is published on another host port, which it would refuse.
REQUEST_FILE = '/data/host/request.json'
STATE_FILE = '/data/host/state.json'
PENDING_RESTORE = '/data/restore-pending.db'
TEST_COPY = '/data/restore-test.db'

REQUEST_BYTES = 4096
REQUEST_LIFE = timedelta(minutes=10)  # A request that waited longer is refused, never carried out late.
HEALTH_SECONDS = 180
RESTORE_SECONDS = 900  # A restored database is checked in full before the site starts.
BACKUP_SECONDS = 1800
COPY_SECONDS = 1800
BACKUP_PAUSE = timedelta(minutes=10)  # Each copy is kept for a day, so asking again and again would fill the disk.
TEST_PAUSE = timedelta(hours=1)
ROOM_LEFT = 2_000_000_000
TEST_EVERY = timedelta(days=7)
TEST_HOUR = 3  # UTC: quiet, and before the daily backup.
MAX_RELEASES = 40
KEPT_VERSIONS = 5  # Saved site versions besides the running one. Each release adds about 1 GB.
MAX_BACKUPS = 40
MAX_TESTS = 12
MAX_CHANGES = 60
MAX_TEXT = 300

SHA = re.compile(r'[0-9a-f]{40}')
OWN_VERSION = re.compile(r'release-[0-9a-f]{12}|rollback-\d{8}-\d{4}')
REQUEST_ID = re.compile(r'[0-9a-f]{32}')


class Refused(Exception):
    """The request is not carried out; the text is shown in the admin."""


def iso(moment):
    return moment.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def parse_time(text):
    try:
        return datetime.fromisoformat(str(text).replace('Z', '+00:00')).astimezone(timezone.utc)
    except ValueError:
        return None


def run_command(args, *, data=None, timeout=120, env=None, cwd=None):
    return subprocess.run(args, input=data, capture_output=True, encoding='utf-8', errors='replace', timeout=timeout, env=env, cwd=cwd, check=False)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """The game answers itself; it may not send this script elsewhere."""
    def redirect_request(self, *_args):
        return None


def read_health(url):
    try:
        request = urllib.request.Request(url, headers={'Host': SITE_ADDRESS})
        with urllib.request.build_opener(NoRedirect).open(request, timeout=5) as answer:
            body = json.loads(answer.read(100_000))
        return body if isinstance(body, dict) else None
    except (OSError, ValueError, http.client.HTTPException):
        return None


class Host:
    def __init__(self, target, deploy, run=run_command, health=read_health, now=lambda: datetime.now(timezone.utc), sleep=time.sleep):
        config = TARGETS[target]
        self.test_name = f'openplayers-restore-test-{target}'  # Both sites run on one host.
        self.deploy, self.image, self.health_url = Path(deploy), config['image'], config['health']
        self.env = {**os.environ, 'COMPOSE_FILE': config['compose']}
        self.run, self.read_health, self.now, self.sleep = run, health, now, sleep
        self.log = self.deploy / 'releases.jsonl'
        self.memory = self.deploy / '.host-helper.json'

    # ---------- commands ----------
    def call(self, *args, data=None, timeout=120):
        result = self.run(list(args), data=data, timeout=timeout, env=self.env, cwd=str(self.deploy))
        if result.returncode != 0:
            raise RuntimeError(f'{" ".join(args[:3])} failed: {(result.stderr or result.stdout).strip()[-MAX_TEXT:]}')
        return result.stdout

    def in_game(self, *args, **options):
        return self.call('docker', 'compose', 'exec', '-T', 'game', *args, **options)

    def running_commit(self):
        commit = str((self.read_health(self.health_url) or {}).get('commit'))
        return commit if SHA.fullmatch(commit) else None

    def wait_for(self, commit=None, seconds=HEALTH_SECONDS):
        """True once the site answers, with this commit when one is given."""
        for _ in range(seconds // 5):
            answer = self.read_health(self.health_url)
            if answer and answer.get('ok') and (commit is None or answer.get('commit') == commit):
                return True
            self.sleep(5)
        return False

    @contextmanager
    def maintenance(self):
        """The lock deploy.sh and keepalive.sh use, so nothing else restarts the game meanwhile."""
        with open(self.deploy / '.maintenance.lock', 'a') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Refused('A deploy or restart is running. Try again when it has finished.') from None
            yield

    # ---------- what is remembered on the host ----------
    def remembered(self):
        try:
            data = json.loads(self.memory.read_text())
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def remember(self, **changes):
        self.update(lambda _data: changes)

    def update(self, change):
        """Change what is remembered. A deploy or the Mac's report can write at the same moment."""
        with open(f'{self.memory}.lock', 'a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            data = self.remembered()
            with tempfile.NamedTemporaryFile('w', dir=self.deploy, delete=False) as file:
                json.dump({**data, **change(data)}, file)
            os.replace(file.name, self.memory)

    def releases(self):
        """Every recorded rollout, oldest first. A damaged line is skipped."""
        try:
            lines = self.log.read_text().splitlines()
        except OSError:
            return []
        entries = []
        for line in lines:
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if isinstance(entry, dict) and SHA.fullmatch(str(entry.get('sha'))):
                entries.append(entry)
        return entries

    def add_release(self, entry):
        with open(self.log, 'a') as file:
            file.write(json.dumps(entry) + '\n')

    def release_image(self, sha):
        return f'{self.image}:release-{sha[:12]}'

    def has_image(self, name):
        try:
            self.call('docker', 'image', 'inspect', '--format', '{{.Id}}', name)
            return True
        except RuntimeError:
            return False

    def record(self, meta, result, rollback_image=''):
        """After a rollout: keep its image under its commit, and write down what happened."""
        sha, before = str(meta.get('sha')), str(meta.get('previousSha') or '')
        if not SHA.fullmatch(sha):
            raise ValueError('release.json names no commit')
        known = {entry['sha'] for entry in self.releases() if entry.get('result') == 'ok'}
        if SHA.fullmatch(before) and before != sha and before not in known and rollback_image:
            # The first rollout with this script: the version before it is known only from its rollback image.
            self.call('docker', 'tag', rollback_image, self.release_image(before))
            self.add_release({'sha': before, 'at': None, 'kind': 'earlier', 'result': 'ok'})
        if result == 'ok':
            self.call('docker', 'tag', f'{self.image}:latest', self.release_image(sha))
        text = lambda key: str(meta.get(key) or '')[:MAX_TEXT]
        changes = [str(change)[:MAX_TEXT] for change in (meta.get('changes') or [])[:MAX_CHANGES]]
        self.add_release({'sha': sha, 'at': iso(self.now()), 'kind': text('kind') or 'release', 'result': result, 'by': text('by'),
                          'previousSha': before or None, 'rehearsal': text('rehearsal'), 'changes': changes})

    def remove_old_versions(self):
        """After a good rollout: keep the running version and the newest few, so releases never fill the disk.

        Only names this site gave its own versions are removed, and never by force. Whatever a container
        uses, running or stopped, stays. Backups and volumes are not touched."""
        ids = lambda text: [line for line in text.split() if line]
        rows = [line.split() for line in self.call('docker', 'image', 'ls', '--no-trunc', '--format', '{{.ID}} {{.Tag}}', self.image).splitlines()]
        rows = [(row[0], row[1]) for row in rows if len(row) == 2]
        latest = [image for image, tag in rows if tag == 'latest']
        if not latest:
            return []  # Without the running version's name nothing here is certain.
        containers = ids(self.call('docker', 'ps', '-aq', '--no-trunc'))
        used = ids(self.call('docker', 'inspect', '--format', '{{.Image}}', *containers)) if containers else []
        others = [image for image in dict.fromkeys(image for image, _tag in rows) if image not in latest]  # Docker lists the newest first.
        kept = {*latest, *used, *others[:KEPT_VERSIONS]}
        running = self.running_commit()
        before = self.previous(running) if running else None
        if before:
            kept.add(self.call('docker', 'image', 'inspect', '--format', '{{.Id}}', self.release_image(before)).strip())
        old = [f'{self.image}:{tag}' for image, tag in rows if image not in kept and OWN_VERSION.fullmatch(tag)]
        for name in old:
            self.call('docker', 'image', 'rm', name)
        return old

    def previous(self, running):
        """The release the admin may go back to: the one before the running one, once."""
        good = [entry for entry in self.releases() if entry.get('result') == 'ok']
        if not good or good[-1]['sha'] != running or good[-1].get('kind') == 'rollback':
            return None
        for entry in reversed(good):
            if entry['sha'] != running:
                return entry['sha'] if self.has_image(self.release_image(entry['sha'])) else None
        return None

    # ---------- what the admin sees ----------
    def backups(self, folder):
        files = []
        for path in (self.deploy / folder).glob('backup-*.db.cms'):
            try:
                stat = path.stat()
            except OSError:
                continue
            files.append({'name': path.name, 'size': stat.st_size, 'at': iso(datetime.fromtimestamp(stat.st_mtime, timezone.utc))})
        return sorted(files, key=lambda file: file['at'], reverse=True)[:MAX_BACKUPS]

    def offsite(self):
        """The receipt nano-backup-pull.sh leaves after each finished copy."""
        try:
            data = json.loads((self.deploy / 'backups' / '.offsite.json').read_text())
            return {'at': str(data['at'])[:40], 'newest': str(data['newest'])[:80], 'count': int(data['count']), 'bytes': int(data['bytes'])}
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def state(self):
        running, memory = self.running_commit(), self.remembered()
        disk = shutil.disk_usage(self.deploy)
        return {'version': 1, 'at': iso(self.now()), 'running': running, 'previous': self.previous(running),
                'releases': self.releases()[-MAX_RELEASES:][::-1],
                'backups': {'daily': self.backups('backups'), 'hourly': self.backups('backups/hourly')},
                'offsite': self.offsite(), 'restoreTests': memory.get('restoreTests', []),
                'disk': {'free': disk.free, 'total': disk.total}, 'request': memory.get('request'), 'busySince': memory.get('busySince')}

    def show(self):
        script = f'umask 077; mkdir -p /data/host && cat > {STATE_FILE}.tmp && mv {STATE_FILE}.tmp {STATE_FILE}'
        self.in_game('sh', '-c', script, data=json.dumps(self.state()))

    # ---------- the four actions ----------
    def need_room(self, copies, spare=ROOM_LEFT):
        size = int(self.in_game('stat', '-c', '%s', '/data/ggpoker.db'))
        if shutil.disk_usage(self.deploy).free < copies * size + spare:
            raise Refused('There is not enough free disk space on the server.')

    def back_up(self, spare=ROOM_LEFT):
        """`spare` is what must stay free; an urgent step only needs room for the backup itself."""
        self.need_room(3, spare)  # The copy in the data volume, the one beside it, and the compressed one.
        self.call('bash', './backup.sh', '--hourly', timeout=BACKUP_SECONDS)
        newest = self.backups('backups/hourly')
        if not newest:
            raise RuntimeError('backup.sh finished, but there is no backup')
        return f'Backup saved: {newest[0]["name"]}'

    def backup_now(self, _request):
        newest = self.backups('backups/hourly')
        if newest and self.now() - parse_time(newest[0]['at']) < BACKUP_PAUSE:
            raise Refused(f'The newest backup is only minutes old: {newest[0]["name"]}.')
        return self.back_up()

    def add_test(self, kind, ok, message):
        test = {'at': iso(self.now()), 'kind': kind, 'ok': ok, 'message': message[:MAX_TEXT]}
        self.update(lambda data: {'restoreTests': [test, *data.get('restoreTests', [])][:MAX_TESTS]})

    def test_restore(self, request):
        """Start the running release on a fresh copy of the database, without a network, and look at the result."""
        last = self.last_test()
        if request and last and self.now() - last < TEST_PAUSE:
            raise Refused('The last restore test ran less than an hour ago.')
        try:
            message = self.start_on_copy()
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            self.add_test('start', False, str(error))
            raise
        self.add_test('start', True, message)
        return message

    def remove_test(self):
        for args in (('docker', 'rm', '-f', self.test_name), ('docker', 'volume', 'rm', '-f', self.test_name),
                     ('docker', 'compose', 'exec', '-T', 'game', 'rm', '-f', TEST_COPY)):
            try:
                self.call(*args)
            except (RuntimeError, subprocess.TimeoutExpired) as error:
                print(f'host_helper: {error}', file=sys.stderr)

    def start_on_copy(self):
        self.need_room(3)
        volume = self.call('docker', 'inspect', '--format', '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}',
                           self.call('docker', 'compose', 'ps', '-q', 'game').strip()).strip()
        image = f'{self.image}:latest'
        self.remove_test()
        try:
            self.in_game('node', '--input-type=module', '-e',
                         "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/data/ggpoker.db', { readOnly: true }); "
                         f"db.exec(\"VACUUM INTO '{TEST_COPY}'\"); db.close();", timeout=COPY_SECONDS)
            self.call('docker', 'run', '--rm', '--network', 'none', '-v', f'{volume}:/from:ro', '-v', f'{self.test_name}:/data',
                      '--entrypoint', 'cp', image, '/from/restore-test.db', '/data/ggpoker.db', timeout=COPY_SECONDS)
            self.call('docker', 'run', '-d', '--name', self.test_name, '--network', 'none', '--memory', '768m', '--cpus', '0.5',
                      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '-e', 'NODE_ENV=restore-test',
                      '-e', 'GGPOKER_SEED_DEMO=0', '-e', 'GGPOKER_BIND=127.0.0.1', '-v', f'{self.test_name}:/data', image)
            question = ("fetch('http://127.0.0.1:5198/healthz').then((r) => r.json()).then(async (h) => { if (!h.ok) process.exit(1); "
                        "const { DatabaseSync } = await import('node:sqlite'); const db = new DatabaseSync('/data/ggpoker.db', { readOnly: true }); "
                        "const n = (t) => db.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n; "
                        "console.log(JSON.stringify({ users: n('users'), hands: n('hands') })); }).catch(() => process.exit(1))")
            for _ in range(HEALTH_SECONDS // 5):
                try:
                    found = json.loads(self.call('docker', 'exec', self.test_name, 'node', '-e', question, timeout=60))
                except RuntimeError:
                    self.sleep(5)
                    continue
                if not found['users']:
                    raise RuntimeError('The site started from the copy, but it holds no accounts.')
                return f'The site started from a copy with {found["users"]:,} accounts and {found["hands"]:,} hands.'
            raise RuntimeError('The site did not start from the copy.')
        finally:
            self.remove_test()

    def has_pending_restore(self):
        return self.run(['docker', 'compose', 'exec', '-T', 'game', 'test', '-f', PENDING_RESTORE], env=self.env, cwd=str(self.deploy)).returncode == 0

    def apply_restore(self, _request):
        if not self.has_pending_restore():
            raise Refused('No restore is waiting.')
        self.back_up(spare=0)
        with self.maintenance():
            if not self.has_pending_restore():  # Removing the file is the way to stop this until now.
                raise Refused('The queued file was removed meanwhile, so nothing was restarted.')
            self.call('docker', 'compose', 'restart', 'game', timeout=HEALTH_SECONDS)
            if not self.wait_for(seconds=RESTORE_SECONDS):
                raise RuntimeError('The site did not answer after the restart. Check it now.')
        if self.has_pending_restore():
            raise RuntimeError('The site restarted, but did not accept the queued file. The database is unchanged.')
        return 'The restore is applied. A backup was made first.'

    def switch_to(self, image, commit):
        try:
            self.call('docker', 'tag', image, f'{self.image}:latest')
            self.call('docker', 'compose', 'up', '-d', '--no-build', 'game', timeout=HEALTH_SECONDS)
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            print(f'host_helper: starting {commit[:12]}: {error}', file=sys.stderr)
            return False
        return self.wait_for(commit)

    def rollback(self, request):
        running = self.running_commit()
        target = self.previous(running)
        if not target or request.get('target') != target or request.get('current') != running:
            raise Refused('The releases have changed since the page was opened. Load it again.')
        if not self.has_image(self.release_image(running)):
            raise Refused('The running release was not kept on the server, so a failed step back could not be undone.')
        self.back_up(spare=0)
        with self.maintenance():
            if self.running_commit() != running:
                raise Refused('Another release went live meanwhile.')
            meta = {'sha': target, 'previousSha': running, 'kind': 'rollback', 'by': str(request.get('actor') or '')}
            if self.switch_to(self.release_image(target), target):
                self.record(meta, 'ok')
                return f'The site runs {target[:12]} again. A backup was made first.'
            self.record(meta, 'failed')
            if self.switch_to(self.release_image(running), running):
                raise RuntimeError(f'{target[:12]} did not start, so {running[:12]} is running again.')
            raise RuntimeError(f'{target[:12]} did not start, and {running[:12]} does not answer either. Check the site now.')

    # ---------- one round ----------
    def request(self):
        """The request file, or None. Everything in it is checked: the game container writes it."""
        try:
            text = self.in_game('sh', '-c', f'[ ! -f {REQUEST_FILE} ] || head -c {REQUEST_BYTES + 1} {REQUEST_FILE}')
        except (RuntimeError, subprocess.TimeoutExpired):
            return None
        if not text or len(text) > REQUEST_BYTES:
            return None
        try:
            request = json.loads(text)
        except ValueError:
            return None
        if not isinstance(request, dict) or not REQUEST_ID.fullmatch(str(request.get('id'))) or request.get('action') not in ACTIONS:
            return None
        return None if request['id'] == (self.remembered().get('request') or {}).get('id') else request

    def carry_out(self, request):
        progress = {'id': request['id'], 'action': request['action'], 'startedAt': iso(self.now())}
        self.remember(request={**progress, 'status': 'running', 'message': ''}, busySince=progress['startedAt'])
        try:
            self.show()
            asked = parse_time(request.get('at'))
            if asked is None or not timedelta(minutes=-1) <= self.now() - asked <= REQUEST_LIFE:
                raise Refused('The request waited too long, so it was not carried out. Ask again.')
            status, message = 'done', getattr(self, request['action'])(request)
        except Refused as refusal:
            status, message = 'refused', str(refusal)
        except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as error:
            print(f'host_helper: {request["action"]}: {error}', file=sys.stderr)
            status, message = 'failed', str(error)[-MAX_TEXT:]
        self.remember(request={**progress, 'status': status, 'message': message, 'finishedAt': iso(self.now())}, busySince=None)

    def last_test(self):
        return next((parse_time(test.get('at')) for test in self.remembered().get('restoreTests', []) if test.get('kind') == 'start'), None)

    def is_test_due(self):
        last = self.last_test()
        return self.now().hour == TEST_HOUR and (last is None or self.now() - last >= TEST_EVERY)

    def repair_latest(self):
        """A step back that was stopped halfway may have moved only the name that the next restart uses."""
        with self.maintenance():
            good = [entry['sha'] for entry in self.releases() if entry.get('result') == 'ok']
            wanted = self.running_commit() or (good[-1] if good else None)  # Down: the release that ran before.
            if wanted and self.has_image(self.release_image(wanted)):
                self.call('docker', 'tag', self.release_image(wanted), f'{self.image}:latest')
                if self.running_commit() is None:
                    self.call('docker', 'compose', 'up', '-d', '--no-build', 'game', timeout=HEALTH_SECONDS)

    def clean_up_interrupted(self):
        """Only one round runs at a time, so whatever is still marked as busy was stopped halfway."""
        memory = self.remembered()
        if not memory.get('busySince'):
            return
        self.remove_test()
        request = memory.get('request') or {}
        if request.get('action') == 'rollback' and request.get('status') == 'running':
            try:
                self.repair_latest()
            except Refused:
                return  # A deploy or restart is running; look again in a minute.
        if request.get('status') == 'running':
            request = {**request, 'status': 'failed', 'message': 'It was interrupted. Check the site before asking again.', 'finishedAt': iso(self.now())}
        self.remember(request=request or None, busySince=None)

    def round(self):
        self.clean_up_interrupted()
        request = self.request()
        if request:
            self.carry_out(request)
        elif self.is_test_due():
            self.remember(busySince=iso(self.now()))
            try:
                self.show()
                self.test_restore(None)
            except Refused as refusal:
                self.add_test('start', False, str(refusal))
            except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as error:
                print(f'host_helper: weekly restore test: {error}', file=sys.stderr)
            self.remember(busySince=None)
        self.show()


def main(args):
    if not args or args[0] not in TARGETS:
        print(__doc__, file=sys.stderr)
        return 2
    host = Host(args[0], Path(__file__).resolve().parent)
    if len(args) >= 4 and args[1] == 'record' and args[3] in ('ok', 'failed'):
        host.record(json.loads(Path(args[2]).read_text()), args[3], args[4] if len(args) > 4 else '')
        if args[3] == 'ok':
            try:
                removed = host.remove_old_versions()
                print(f'deploy: removed {len(removed)} old saved version names')
            except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
                print(f'deploy: warning, old saved versions were not removed: {error}', file=sys.stderr)
        return 0
    if len(args) == 3 and args[1] == 'copy-tested':
        result = json.loads(args[2])
        host.add_test('copy', result['ok'] is True, str(result['message']))
        return 0
    if len(args) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    with open(host.deploy / '.host-helper.lock', 'a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0  # The round before this one is still busy.
        try:
            host.round()
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            print(f'host_helper: {error}', file=sys.stderr)
            return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
