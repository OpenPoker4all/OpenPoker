"""Offline tests of host_helper.py with stand-ins for Docker, the backup script and the site."""
import http.server
import json
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from subprocess import CompletedProcess

import host_helper
from host_helper import Host, Refused, iso

OLD, NEW, NEXT = 'a' * 40, 'b' * 40, 'c' * 40
NOW = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)


class FakeSite:
    """Images by tag, the running commit and the files in the data volume."""
    def __init__(self, deploy):
        self.deploy, self.calls = Path(deploy), []
        self.tags = {'dangro-game:latest': NEW, 'dangro-game:rollback-1': OLD}
        self.running, self.files, self.broken = NEW, {}, set()
        self.up_fails, self.used = set(), []  # used: the images of all containers
        self.backup_fails = self.keeps_pending = False

    def health(self, _url):
        return {'ok': True, 'commit': self.running} if self.running else None

    def run(self, args, data=None, timeout=None, env=None, cwd=None):
        self.calls.append(' '.join(args))
        code, out = self.answer(args, data)
        return CompletedProcess(args, code, out, '' if code == 0 else 'stand-in refused')

    def answer(self, args, data):
        line = ' '.join(args)
        if args[:2] == ['docker', 'tag']:
            if args[2] not in self.tags:
                return 1, ''
            self.tags[args[3]] = self.tags[args[2]]
        elif args[:3] == ['docker', 'image', 'ls']:
            return 0, ''.join(f'{name.split(":")[1]} {image}\n' for name, image in self.tags.items() if name.startswith(args[-1] + ':'))
        elif args[:3] == ['docker', 'image', 'rm']:
            return (0, '') if self.tags.pop(args[-1], None) else (1, '')
        elif args[:3] == ['docker', 'ps', '--all']:
            return 0, ''.join(f'container{i}\n' for i in range(len(self.used)))
        elif args[:3] == ['docker', 'inspect', '--format'] and args[3] == '{{.Image}}':
            return 0, '\n'.join(self.used)
        elif args[:3] == ['docker', 'image', 'inspect']:
            return (0, 'id') if args[-1] in self.tags else (1, '')
        elif line.startswith('docker compose up -d --no-build') or line == 'docker compose restart game':
            commit = self.tags['dangro-game:latest']
            if commit in self.up_fails:
                self.running = None
                return 1, ''
            self.running = None if commit in self.broken else commit
            if not self.keeps_pending:
                self.files.pop(host_helper.PENDING_RESTORE, None)
        elif args[:2] == ['bash', './backup.sh']:
            if self.backup_fails:
                return 1, ''
            (self.deploy / 'backups/hourly').mkdir(parents=True, exist_ok=True)
            (self.deploy / 'backups/hourly/backup-20261228-120000.db.cms').write_text('x')
        elif 'test -f' in line:
            return (0 if args[-1] in self.files else 1), ''
        elif 'head -c' in line:
            return 0, self.files.get(host_helper.REQUEST_FILE, '')
        elif 'cat > ' in line:
            self.files[host_helper.STATE_FILE] = data
        elif 'stat -c' in line:
            return 0, f'{getattr(self, "size", 1000)}\n'
        elif args[:2] == ['docker', 'exec']:
            return (0, json.dumps({'users': 0 if 'empty' in self.broken else 1200, 'hands': 34000})) if 'copy' not in self.broken else (1, '')
        return 0, ''


class HostHelperTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.site, self.time = FakeSite(folder.name), NOW
        self.host = Host('production', folder.name, run=self.site.run, health=self.site.health, now=lambda: self.time, sleep=lambda _s: None)

    def deploy(self, sha=NEW, before=OLD, image='dangro-game:rollback-1', result='ok', **extra):
        self.host.record({'sha': sha, 'previousSha': before, 'by': 'dan', 'changes': ['One change'], **extra}, result, image)

    def ask(self, action, number=1, **extra):
        request = {'id': f'{number:032x}', 'action': action, 'at': iso(self.time), 'actor': 'admin', **extra}
        self.site.files[host_helper.REQUEST_FILE] = json.dumps(request)
        self.host.round()
        return self.shown()['request']

    def shown(self):
        return json.loads(self.site.files[host_helper.STATE_FILE])

    def restarted(self):
        return [call for call in self.site.calls if 'up -d' in call or 'restart' in call]

    def test_first_recorded_rollout_can_be_rolled_back(self):
        self.deploy()
        self.host.round()
        state = self.shown()
        self.assertEqual((state['running'], state['previous']), (NEW, OLD))
        self.assertEqual([(entry['sha'], entry['kind']) for entry in state['releases']], [(NEW, 'release'), (OLD, 'earlier')])
        self.assertEqual(state['releases'][0]['changes'], ['One change'])

    def released(self, count):
        """`count` rollouts, each with the two names a real one leaves behind."""
        self.site.tags, shas = {}, [f'{n:040x}' for n in range(0xa1, 0xa1 + count)]
        for n, sha in enumerate(shas):
            sha = sha[::-1]
            if n:
                self.site.tags[f'dangro-game:rollback-20261228-12{n:02d}'] = shas[n - 1][::-1]
            self.site.tags['dangro-game:latest'] = sha
            self.deploy(sha, shas[n - 1][::-1] if n else '', '')
        return [sha[::-1] for sha in shas]

    def test_only_the_newest_releases_keep_their_image(self):
        shas = self.released(6)
        self.site.tags['dangro-game:by-hand'] = 'kept by the operator'
        self.site.tags['openplayers-staging-game:release-000000000000'] = 'staging'
        self.host.drop_old_images()
        self.assertEqual(set(self.site.tags.values()), {*shas[-3:], 'kept by the operator', 'staging'})
        self.assertIn('dangro-game:rollback-20261228-1205', self.site.tags)
        self.assertTrue(self.host.has_image(self.host.release_image(shas[-2])), 'the step back still works')
        self.assertFalse([call for call in self.site.calls if 'rm' in call.split() and ('--force' in call or '-f' in call.split())])

    def test_an_image_in_use_is_kept(self):
        shas = self.released(6)
        self.site.used = [shas[0], shas[-1]]
        self.host.drop_old_images()
        self.assertEqual(set(self.site.tags.values()), {shas[0], *shas[-3:]})

    def test_few_releases_are_all_kept(self):
        self.released(3)
        before = dict(self.site.tags)
        self.host.drop_old_images()
        self.assertEqual(self.site.tags, before)

    def test_the_way_back_survives_failed_rollouts(self):
        shas = self.released(5)
        for n in range(3):
            self.site.tags[f'dangro-game:rollback-20261229-000{n}'] = shas[-1]
            self.deploy(f'{n:040d}', shas[-1], '', 'failed')
        self.host.drop_old_images()
        self.assertEqual(set(self.site.tags.values()), set(shas[-3:]))

    def test_rollback_backs_up_first_and_happens_once(self):
        self.deploy()
        answer = self.ask('rollback', target=OLD, current=NEW)
        self.assertEqual((answer['status'], self.site.running), ('done', OLD))
        backup = next(i for i, call in enumerate(self.site.calls) if 'backup.sh' in call)
        self.assertLess(backup, next(i for i, call in enumerate(self.site.calls) if 'up -d' in call))
        self.assertIsNone(self.shown()['previous'], 'a second step back starts from the Mac')
        self.assertEqual(self.ask('rollback', 2, target=NEW, current=OLD)['status'], 'refused')
        self.assertEqual(self.site.running, OLD)

    def test_an_answered_request_is_not_carried_out_twice(self):
        self.deploy()
        self.ask('backup_now')
        count = sum('backup.sh' in call for call in self.site.calls)
        self.host.round()
        self.assertEqual(sum('backup.sh' in call for call in self.site.calls), count)

    def test_a_release_that_does_not_start_brings_the_running_one_back(self):
        self.deploy()
        self.site.broken.add(OLD)
        answer = self.ask('rollback', target=OLD, current=NEW)
        self.assertEqual((answer['status'], self.site.running), ('failed', NEW))
        self.assertIn('is running again', answer['message'])
        self.assertEqual(self.shown()['previous'], OLD)

    def test_rollback_is_refused_when_the_page_was_old_or_the_backup_failed(self):
        self.deploy()
        self.assertEqual(self.ask('rollback', 1, target=NEXT, current=NEW)['status'], 'refused')
        self.assertEqual(self.ask('rollback', 2, target=OLD, current=NEXT)['status'], 'refused')
        self.site.backup_fails = True
        self.assertEqual(self.ask('rollback', 3, target=OLD, current=NEW)['status'], 'failed')
        self.assertEqual((self.site.running, self.restarted()), (NEW, []))

    def test_a_running_deploy_blocks_a_rollback(self):
        self.deploy()
        with self.host.maintenance():
            self.assertEqual(self.ask('rollback', target=OLD, current=NEW)['status'], 'refused')
        self.assertEqual(self.restarted(), [])

    def test_failed_rollouts_are_listed_but_never_a_target(self):
        self.deploy()
        self.deploy(sha=NEXT, before=NEW, image='', result='failed')
        self.host.round()
        self.assertEqual(self.shown()['releases'][0]['result'], 'failed')
        self.assertEqual(self.shown()['previous'], OLD)

    def test_only_known_and_recent_requests_are_carried_out(self):
        for text in ('not json', '[]', json.dumps({'id': 'x', 'action': 'backup_now', 'at': iso(NOW)}), 'x' * 5000,
                     json.dumps({'id': '1' * 32, 'action': 'run_command', 'at': iso(NOW)}),
                     json.dumps({'id': '1' * 32, 'action': 'record', 'at': iso(NOW)})):
            self.site.files[host_helper.REQUEST_FILE] = text
            self.host.round()
            self.assertIsNone(self.shown()['request'], text[:40])
        self.site.files[host_helper.REQUEST_FILE] = json.dumps({'id': '2' * 32, 'action': 'backup_now', 'at': iso(NOW - timedelta(minutes=11))})
        self.host.round()
        self.assertEqual(self.shown()['request']['status'], 'refused')
        self.assertFalse(any('backup.sh' in call for call in self.site.calls))

    def test_a_queued_restore_is_applied_after_a_backup(self):
        self.assertEqual(self.ask('apply_restore')['status'], 'refused')
        self.site.files[host_helper.PENDING_RESTORE] = 'db'
        self.assertEqual(self.ask('apply_restore', 2)['status'], 'done')
        self.site.files[host_helper.PENDING_RESTORE] = 'db'
        self.site.keeps_pending = True
        self.assertIn('did not accept', self.ask('apply_restore', 3)['message'])

    def test_restore_test_reports_what_it_found_and_cleans_up(self):
        self.assertEqual(self.ask('test_restore')['message'], 'The site started from a copy with 1,200 accounts and 34,000 hands.')
        self.site.broken.add('copy')
        self.time += timedelta(hours=2)
        self.assertEqual(self.ask('test_restore', 2)['status'], 'failed')
        self.site.broken = {'empty'}
        self.time += timedelta(hours=2)
        self.assertIn('no accounts', self.ask('test_restore', 3)['message'])
        self.assertEqual([test['ok'] for test in self.shown()['restoreTests']], [False, False, True])
        started = [call for call in self.site.calls if call.startswith('docker run -d')]
        self.assertTrue(all('--network none' in call for call in started))
        self.assertTrue(self.site.calls[-1].startswith('docker') and any(call == 'docker rm -f openplayers-restore-test-production' for call in self.site.calls[-6:]))

    def test_restore_test_runs_by_itself_once_a_week_at_night(self):
        self.host.round()
        self.assertEqual(self.shown()['restoreTests'], [])
        self.time = NOW.replace(hour=3)
        self.host.round()
        self.time += timedelta(minutes=1)
        self.host.round()
        self.assertEqual(len(self.shown()['restoreTests']), 1)
        self.time += timedelta(days=7)
        self.host.round()
        self.assertEqual(len(self.shown()['restoreTests']), 2)

    def test_an_interrupted_request_is_reported(self):
        self.host.remember(request={'id': '3' * 32, 'action': 'rollback', 'status': 'running', 'message': ''}, busySince=iso(NOW))
        self.deploy()
        self.site.tags['dangro-game:latest'] = OLD  # Stopped after the name moved and before the restart.
        self.host.round()
        self.assertEqual((self.shown()['request']['status'], self.shown()['busySince']), ('failed', None))
        self.assertEqual(self.site.tags['dangro-game:latest'], NEW, 'the next restart must not bring the old release')

    def test_an_interrupted_step_back_that_left_the_site_down_is_repaired_after_a_deploy(self):
        self.host.remember(request={'id': '3' * 32, 'action': 'rollback', 'status': 'running', 'message': ''}, busySince=iso(NOW))
        self.deploy()
        self.site.tags['dangro-game:latest'], self.site.running = OLD, None
        with self.host.maintenance():
            self.host.round()
            self.assertEqual(self.site.tags['dangro-game:latest'], OLD, 'a running deploy is left alone')
        self.host.round()
        self.assertEqual((self.site.running, self.shown()['request']['status']), (NEW, 'failed'))

    def test_a_restore_removed_during_the_backup_does_not_restart_the_site(self):
        self.site.files[host_helper.PENDING_RESTORE] = 'db'
        back_up = self.host.back_up
        self.host.back_up = lambda **options: (back_up(**options), self.site.files.pop(host_helper.PENDING_RESTORE))
        self.assertEqual(self.ask('apply_restore')['status'], 'refused')
        self.assertEqual(self.restarted(), [])

    def test_a_failing_start_command_also_brings_the_running_release_back(self):
        self.deploy()
        self.site.up_fails.add(OLD)
        answer = self.ask('rollback', target=OLD, current=NEW)
        self.assertEqual((answer['status'], self.site.running, self.site.tags['dangro-game:latest']), ('failed', NEW, NEW))
        self.assertEqual(self.shown()['releases'][0]['result'], 'failed')

    def test_repeated_backups_and_tests_are_refused(self):
        self.time = datetime.now(timezone.utc)
        self.assertEqual(self.ask('backup_now', 1)['status'], 'done')
        self.assertEqual(self.ask('backup_now', 2)['status'], 'refused')
        self.assertEqual(self.ask('test_restore', 3)['status'], 'done')
        self.assertEqual(self.ask('test_restore', 4)['status'], 'refused')

    def test_a_full_disk_refuses_a_backup(self):
        self.site.size = 10 ** 15
        self.assertEqual(self.ask('backup_now')['status'], 'refused')

    def test_both_sites_use_their_own_test_container(self):
        other = Host('staging', self.site.deploy)
        self.assertNotEqual(other.test_name, self.host.test_name)

    def test_offsite_receipt_and_damaged_files(self):
        folder = self.site.deploy / 'backups'
        folder.mkdir()
        (folder / '.offsite.json').write_text('{"at":"2026-12-28T05:00:00Z","newest":"backup-1.db.cms","count":30,"bytes":99}')
        (self.site.deploy / 'releases.jsonl').write_text('broken\n{"sha":"short"}\n')
        self.host.round()
        self.assertEqual((self.shown()['offsite']['count'], self.shown()['releases']), (30, []))
        (folder / '.offsite.json').write_text('{}')
        self.assertIsNone(self.host.offsite())

    def test_the_maintenance_lock_is_released(self):
        with self.host.maintenance():
            with self.assertRaises(Refused):
                with self.host.maintenance():
                    pass
        with self.host.maintenance():
            pass


class ReadHealth(unittest.TestCase):
    def test_names_the_address_the_site_knows_itself_by(self):
        """Staging answers on another host port, and the site refuses an address that is not its own."""
        class Site(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                is_own = self.headers['Host'] == '127.0.0.1:5198'
                self.send_response(200 if is_own else 403)
                self.end_headers()
                self.wfile.write(json.dumps({'ok': True} if is_own else {'error': 'bad origin'}).encode())

            def log_message(self, *_args):
                pass

        with http.server.HTTPServer(('127.0.0.1', 0), Site) as site:
            threading.Thread(target=site.serve_forever, daemon=True).start()
            self.assertEqual(host_helper.read_health(f'http://127.0.0.1:{site.server_port}/healthz'), {'ok': True})
            site.shutdown()


if __name__ == '__main__':
    unittest.main()
