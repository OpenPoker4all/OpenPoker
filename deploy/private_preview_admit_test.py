import copy
import hashlib
import importlib.util
import pathlib
import stat
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location('admit', pathlib.Path(__file__).with_name('private-preview-admit.py'))
admit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(admit)


class ProvenanceTests(unittest.TestCase):
    def setUp(self):
        self.sha = 'a' * 40
        self.repo = {'id': 42, 'full_name': 'DansiDanutz/DanGG', 'private': True, 'default_branch': 'main'}
        self.branch = {'commit': {'sha': self.sha}}
        self.run = {'id': 77, 'head_sha': self.sha, 'head_branch': 'main', 'event': 'push',
                    'path': '.github/workflows/ci.yml', 'status': 'completed', 'conclusion': 'success',
                    'repository': self.repo, 'head_repository': self.repo}
        self.artifact = {'id': 88, 'name': 'private-preview-runtime-' + self.sha,
                         'expired': False, 'size_in_bytes': 123, 'digest': 'sha256:' + 'b' * 64,
                         'workflow_run': {'id': 77, 'head_sha': self.sha, 'repository_id': 42, 'head_repository_id': 42}}

    def validate(self):
        return admit.validate_provenance(self.repo, self.branch, self.run, self.artifact, self.sha, 77)

    def test_exact_successful_private_main_push(self):
        self.assertEqual(self.validate(), 'b' * 64)

    def test_wrong_repository_branch_run_or_digest_is_rejected(self):
        mutations = [('repo', 'private', False), ('repo', 'full_name', 'other/repo'),
                     ('repo', 'default_branch', 'dev'), ('run', 'id', 76),
                     ('run', 'head_sha', 'c' * 40), ('run', 'head_branch', 'topic'),
                     ('run', 'event', 'pull_request'), ('run', 'path', '.github/workflows/other.yml'),
                     ('run', 'status', 'in_progress'), ('run', 'conclusion', 'failure'),
                     ('artifact', 'expired', True), ('artifact', 'digest', None),
                     ('artifact', 'size_in_bytes', admit.MAX_ZIP_BYTES + 1),
                     ('artifact', 'name', 'other')]
        originals = copy.deepcopy((self.repo, self.branch, self.run, self.artifact))
        for owner, key, value in mutations:
            with self.subTest(owner=owner, key=key):
                self.repo, self.branch, self.run, self.artifact = copy.deepcopy(originals)
                getattr(self, owner)[key] = value
                with self.assertRaises(ValueError):
                    self.validate()

    def test_stale_main_or_fork_artifact_is_rejected(self):
        self.branch['commit']['sha'] = 'c' * 40
        with self.assertRaises(ValueError):
            self.validate()
        self.branch['commit']['sha'] = self.sha
        self.artifact['workflow_run']['head_repository_id'] = 999
        with self.assertRaises(ValueError):
            self.validate()

    def test_artifact_from_another_run_is_rejected(self):
        self.artifact['workflow_run']['id'] = 76
        with self.assertRaises(ValueError):
            self.validate()


class ArtifactZipTests(unittest.TestCase):
    def test_symlink_member_is_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            archive = root / 'artifact.zip'
            member = zipfile.ZipInfo('runtime-bundle.tar.gz')
            member.create_system = 3
            member.external_attr = (stat.S_IFLNK | 0o777) << 16
            with zipfile.ZipFile(archive, 'w') as z:
                z.writestr(member, '/elsewhere')
            with self.assertRaises(ValueError):
                admit.unpack_artifact_zip(archive, root / 'out', hashlib.sha256(archive.read_bytes()).hexdigest(), archive.stat().st_size)
            self.assertFalse((root / 'out').exists())

    def test_exact_single_bundle_and_hash(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            archive = root / 'artifact.zip'
            with zipfile.ZipFile(archive, 'w') as z:
                z.writestr('runtime-bundle.tar.gz', b'fixture')
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            output = admit.unpack_artifact_zip(archive, root / 'bundle.tar.gz', digest, archive.stat().st_size)
            self.assertEqual(output.read_bytes(), b'fixture')
            with self.assertRaises(ValueError):
                admit.unpack_artifact_zip(archive, root / 'other.tar.gz', '0' * 64, archive.stat().st_size)

    def test_extra_traversal_duplicate_and_oversize_members_rejected(self):
        for names in [['../runtime-bundle.tar.gz'], ['runtime-bundle.tar.gz', 'extra'],
                      ['runtime-bundle.tar.gz', 'runtime-bundle.tar.gz']]:
            with self.subTest(names=names), tempfile.TemporaryDirectory() as td:
                root = pathlib.Path(td)
                archive = root / 'artifact.zip'
                with zipfile.ZipFile(archive, 'w') as z:
                    for name in names:
                        z.writestr(name, b'x')
                with self.assertRaises(ValueError):
                    admit.unpack_artifact_zip(archive, root / 'out', hashlib.sha256(archive.read_bytes()).hexdigest(), archive.stat().st_size)
                self.assertFalse((root / 'out').exists())
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            archive = root / 'artifact.zip'
            with zipfile.ZipFile(archive, 'w') as z:
                z.writestr('runtime-bundle.tar.gz', b'x' * 10)
            with self.assertRaises(ValueError):
                admit.unpack_artifact_zip(archive, root / 'out', hashlib.sha256(archive.read_bytes()).hexdigest(), archive.stat().st_size, max_bundle_bytes=9)


if __name__ == '__main__':
    unittest.main()
