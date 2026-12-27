"""Staging shares the Docker host and the Traefik edge with production; it must never collide with it."""
import pathlib
import re
import unittest

DEPLOY = pathlib.Path(__file__).parent
PRODUCTION = (DEPLOY / 'compose.yml').read_text(encoding='utf-8')
STAGING = (DEPLOY / 'compose.staging.yml').read_text(encoding='utf-8')

PROJECT_NAME = re.compile(r'^name:\s*(\S+)', re.MULTILINE)
TRAEFIK_NAME = re.compile(r'traefik\.http\.(?:routers|middlewares|services)\.([A-Za-z0-9-]+)\.')
HOST_PORT = re.compile(r'"127\.0\.0\.1:(\d+):\d+"')
# `!Host(...)` is a rule that leaves an address out, so it is not routed there.
ROUTED_HOST = re.compile(r'(?<!!)Host\(`([^`]+)`\)')
ENV_FILE = re.compile(r'env_file:\s*\n\s*-\s*(\S+)')
DATA_VOLUME = re.compile(r'^\s*-\s*([a-z0-9-]+):/data\s*$', re.MULTILINE)


class StagingIsolationTest(unittest.TestCase):
    def assert_nothing_shared(self, pattern: re.Pattern[str]) -> None:
        production = set(pattern.findall(PRODUCTION))
        staging = set(pattern.findall(STAGING))

        self.assertTrue(production, 'pattern no longer matches compose.yml')
        self.assertTrue(staging, 'pattern no longer matches compose.staging.yml')
        self.assertEqual(production & staging, set())

    def test_staging_is_its_own_compose_project(self) -> None:
        self.assert_nothing_shared(PROJECT_NAME)

    def test_traefik_router_middleware_and_service_names_are_not_reused(self) -> None:
        self.assert_nothing_shared(TRAEFIK_NAME)

    def test_host_ports_are_not_reused(self) -> None:
        self.assert_nothing_shared(HOST_PORT)

    def test_no_hostname_is_routed_to_both(self) -> None:
        self.assert_nothing_shared(ROUTED_HOST)

    def test_staging_address_is_set_in_one_place(self) -> None:
        addresses = set(re.findall(r'\$\{STAGING_HOST:-([^}]+)\}', STAGING))

        self.assertEqual(addresses, {'staging.openplayers.live'})
        self.assertNotRegex(re.sub(r'\$\{STAGING_HOST:-[^}]+\}|^\s*#.*$', '', STAGING, flags=re.MULTILINE), r'staging\.openplayers\.live')

    def test_staging_reads_its_own_settings_file(self) -> None:
        self.assert_nothing_shared(ENV_FILE)

    def test_staging_keeps_its_own_data_volume(self) -> None:
        self.assert_nothing_shared(DATA_VOLUME)


if __name__ == '__main__':
    unittest.main()
