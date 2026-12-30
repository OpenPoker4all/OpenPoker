// Checks a finished app bundle: identity, licences, contents, locked-down runtime and signature.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const read = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();

/** Every file codesign treats as code. */
function machOFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => read('file', ['-b', file]).startsWith('Mach-O'));
}

export async function verifyApp(app, operator, { version, commit, signed, arch }) {
  const contents = path.join(app, 'Contents');
  const info = JSON.parse(read('plutil', ['-convert', 'json', '-o', '-', path.join(contents, 'Info.plist')]));
  assert.equal(info.CFBundleIdentifier, operator.bundleId);
  assert.equal(info.CFBundleExecutable, operator.name);
  assert.equal(info.ElectronSquirrelPreventDowngrades, true);
  assert.deepEqual([info.CFBundleShortVersionString, info.CFBundleVersion], [version, version]);
  assert.deepEqual(Object.keys(info).filter((key) => key.endsWith('UsageDescription') || key === 'NSAppTransportSecurity'), []);

  const asar = path.join(contents, 'Resources/app.asar');
  const files = listPackage(asar).map((file) => file.replace(/^\//, ''));
  const strangers = files.filter((file) => file !== 'package.json' && file !== 'electron' && !/^electron\/[a-z]+\.(cjs|html)$/.test(file));
  assert.deepEqual(strangers, [], 'only the shell belongs in the app');
  const manifest = JSON.parse(extractFile(asar, 'package.json').toString());
  assert.deepEqual([manifest.desktopRelease.commit, manifest.desktopRelease.serverUrl], [commit, operator.serverUrl]);
  for (const notice of ['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'Electron-LICENSE.txt', 'Chromium-LICENSES.html']) {
    assert.ok(fs.statSync(path.join(contents, 'Resources/legal', notice)).size > 0, notice);
  }

  const fuses = await getCurrentFuseWire(app);
  for (const [name, on] of Object.entries({
    RunAsNode: false, EnableCookieEncryption: true, EnableNodeOptionsEnvironmentVariable: false, EnableNodeCliInspectArguments: false,
    EnableEmbeddedAsarIntegrityValidation: true, OnlyLoadAppFromAsar: true, GrantFileProtocolExtraPrivileges: false,
  })) assert.equal(fuses[FuseV1Options[name]], on ? FuseState.ENABLE : FuseState.DISABLE, name);

  // Apple rejects an upload when any one nested binary lacks these, so look at each.
  read('codesign', ['--verify', '--deep', '--strict', app]);
  const binaries = machOFiles(contents);
  assert.ok(binaries.length > 5, 'expected the app, its helpers and its frameworks');
  for (const file of binaries) {
    const signature = spawnSync('codesign', ['-dvv', file], { encoding: 'utf8' }).stderr;
    if (fs.statSync(file).mode & 0o111 && /Mach-O.*executable/.test(read('file', ['-b', file]))) {
      assert.match(signature, /flags=0x[0-9a-f]+\([^)]*runtime/, `hardened runtime: ${file}`);
    }
    if (signed) {
      assert.match(signature, new RegExp(`TeamIdentifier=${operator.teamId}`), file);
      assert.match(signature, /Authority=Developer ID Application/, file);
      assert.match(signature, /^Timestamp=/m, `secure timestamp: ${file}`);
    }
  }
  const slices = read('lipo', ['-archs', path.join(contents, 'MacOS', operator.name)]).split(' ').sort();
  assert.deepEqual(slices, arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'x64' ? 'x86_64' : arch]);
  console.log(`Verified ${path.basename(app)} ${info.CFBundleShortVersionString}: ${binaries.length} binaries, ${slices.join(' + ')}, ${signed ? `Developer ID ${operator.teamId}` : 'test signature'}.`);
}
