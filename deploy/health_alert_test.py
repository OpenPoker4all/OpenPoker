"""Offline tests for health_alert.py: no network, no real host files."""
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import health_alert as ha

NOW = datetime(2026, 12, 27, 6, 0, tzinfo=timezone.utc)
HOUR = 3600


def report(hours_ago=1, ok=True, anomalies=()):
    checked = (NOW - timedelta(hours=hours_ago)).isoformat().replace('+00:00', 'Z')
    return json.dumps({'ok': ok, 'checkedAt': checked, 'anomalies': list(anomalies)}, indent=2)


class Case(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.log = self.dir / 'daily-audit.log'
        self.state = self.dir / 'state.json'
        self.sent = []

    def backup(self, folder, hours_ago, name='backup-20261227-041500.db.cms'):
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        path.write_text('x')
        stamp = NOW.timestamp() - hours_ago * HOUR
        os.utime(path, (stamp, stamp))

    def send(self, message):
        self.sent.append(message)
        return True

    def notify(self, problems, now=NOW, send=None):
        return ha.notify(problems, self.state, now, send or self.send)


class AuditTest(Case):
    def check(self):
        return ha.audit_problems(self.log, NOW)

    def test_a_recent_clean_report_is_healthy(self):
        self.log.write_text(report(25, ok=False) + '\n' + report(1) + '\n')
        self.assertEqual(self.check(), {})

    def test_the_latest_failed_report_is_named(self):
        anomalies = [{'code': 'zombie_rotation_covers', 'severity': 'error', 'detail': '3 events running.'}]
        self.log.write_text(report(25) + '\n' + report(1, ok=False, anomalies=anomalies) + '\n')
        [text] = self.check().values()
        self.assertIn('zombie_rotation_covers', text)

    def test_warnings_alone_are_reported(self):
        self.log.write_text(report(1, anomalies=[{'code': 'stuck_running_tournament', 'severity': 'warn', 'detail': 'x'}]))
        self.assertEqual(len(self.check()), 1)

    def test_a_check_that_stopped_running_is_reported(self):
        self.log.write_text(report(30) + '\nError response from daemon: container is not running\n')
        self.assertIn('has not finished', self.check()['audit-late'])

    def test_a_missing_or_unreadable_log_is_reported(self):
        self.assertIn('audit-late', self.check())
        self.log.write_text('{\n  "ok": tru')
        self.assertIn('audit-late', self.check())


class BackupTest(Case):
    def test_fresh_backups_are_healthy(self):
        self.backup(self.dir, 2)
        self.backup(self.dir / 'hourly', 0.5)
        self.assertEqual(ha.backup_problems(self.dir, NOW, disk_percent=60), {})

    def test_late_daily_and_hourly_backups_are_reported(self):
        self.backup(self.dir, 40)
        self.backup(self.dir / 'hourly', 5)
        self.assertEqual(set(ha.backup_problems(self.dir, NOW, disk_percent=60)), {'daily-backup-late', 'hourly-backup-late'})

    def test_missing_backups_and_a_nearly_full_disk_are_reported(self):
        self.assertEqual(set(ha.backup_problems(self.dir / 'gone', NOW, disk_percent=91)),
                         {'daily-backup-late', 'hourly-backup-late', 'backup-disk-full'})

    def test_an_unfinished_backup_does_not_count(self):
        self.backup(self.dir, 1, 'backup-20261227-041500.db.partial')
        self.assertIn('daily-backup-late', ha.backup_problems(self.dir, NOW, disk_percent=60))

    def test_the_off_site_copy_is_judged_by_its_last_verified_pull(self):
        self.backup(self.dir, 2)
        marker = self.dir / '.last-verified'
        self.assertEqual(set(ha.offsite_problems(self.dir, NOW)), {'offsite-backup-late'})
        marker.write_text('x')
        os.utime(marker, (NOW.timestamp() - HOUR,) * 2)
        self.assertEqual(ha.offsite_problems(self.dir, NOW), {})
        os.utime(marker, (NOW.timestamp() - 30 * HOUR,) * 2)
        self.assertEqual(set(ha.offsite_problems(self.dir, NOW)), {'offsite-backup-late'})

    def test_a_good_pull_that_brings_no_new_backup_is_reported(self):
        marker = self.dir / '.last-verified'
        marker.write_text('x')
        os.utime(marker, (NOW.timestamp() - HOUR,) * 2)
        self.assertEqual(set(ha.offsite_problems(self.dir, NOW)), {'offsite-snapshot-old'})
        self.backup(self.dir, 50)
        self.assertEqual(set(ha.offsite_problems(self.dir, NOW)), {'offsite-snapshot-old'})

    def test_the_pull_script_writes_the_marker_only_after_a_good_pull(self):
        script = (Path(__file__).parent / 'nano-backup-pull.sh').read_text()
        self.assertIn(ha.OFFSITE_MARKER, script)
        self.assertGreater(script.index('mv "$tmp/manifest" ' + ha.OFFSITE_MARKER), script.index('sha256sum --quiet -c'))


class NotifyTest(Case):
    def test_a_problem_is_sent_once_then_daily_then_cleared(self):
        self.notify({'a': 'Late.'})
        self.notify({'a': 'Late.'}, NOW + timedelta(hours=1))
        self.assertEqual(len(self.sent), 1)
        self.notify({'a': 'Late.'}, NOW + timedelta(hours=25))
        self.assertEqual(len(self.sent), 2)
        self.notify({}, NOW + timedelta(hours=26))
        self.assertIn('OK', self.sent[-1])
        self.notify({}, NOW + timedelta(hours=27))
        self.assertEqual(len(self.sent), 3)

    def test_a_new_problem_is_sent_while_another_is_open(self):
        self.notify({'a': 'First.'})
        self.notify({'a': 'First.', 'b': 'Second.'}, NOW + timedelta(hours=1))
        self.assertIn('Second.', self.sent[-1])

    def test_a_problem_that_returns_is_sent_again_while_another_stays_open(self):
        self.notify({'a': 'First.', 'b': 'Second.'})
        self.notify({'b': 'Second.'}, NOW + timedelta(hours=1))
        self.assertEqual(len(self.sent), 1)
        self.notify({'a': 'First.', 'b': 'Second.'}, NOW + timedelta(hours=2))
        self.assertEqual(len(self.sent), 2)
        self.assertIn('First.', self.sent[-1])
        self.assertNotIn('Second.', self.sent[-1])

    def test_a_failed_send_is_tried_again(self):
        self.assertFalse(self.notify({'a': 'Late.'}, send=lambda message: False))
        self.notify({'a': 'Late.'}, NOW + timedelta(hours=1))
        self.assertEqual(len(self.sent), 1)

    def test_an_empty_or_unwritable_state_still_alerts(self):
        self.state.write_text('')
        self.notify({'a': 'Late.'})
        self.state = self.dir / 'missing-folder' / 'state.json'
        self.notify({'a': 'Late.'})
        self.assertEqual(len(self.sent), 2)

    def test_a_healthy_first_run_is_silent(self):
        self.notify({})
        self.assertEqual(self.sent, [])

    def test_messages_fit_discord(self):
        self.notify({str(i): 'x' * 300 for i in range(20)})
        self.assertLessEqual(len(self.sent[0]), 2000)


if __name__ == '__main__':
    unittest.main()
