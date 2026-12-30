// Builds the downloadable player app for macOS into desktop/out. See README.md.
//   --adhoc     a test build for this machine; never distribute it
//   --sign      Developer ID signature, disk image and update archive
//   --notarize  --sign, then sends both to Apple and staples the tickets
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { packager } from '@electron/packager';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';
import { verifyApp } from './verify.mjs';

const HERE = import.meta.dirname;
const ROOT = path.join(HERE, '..');
const OUT = path.join(HERE, 'out');
// Name, site, bundle identifier and certificate. Another operator points this at a file of their own.
const operatorFile = path.resolve(process.env.OPENPOKER_DESKTOP_OPERATOR || path.join(HERE, 'operator.json'));
const operator = JSON.parse(fs.readFileSync(operatorFile, 'utf8'));
const { name: productName } = operator;
// A renewed certificate has the same name as the old one, so its SHA-1 fingerprint can be given instead.
const signingIdentity = process.env.OPENPOKER_SIGNING_IDENTITY || operator.signingIdentity;
const { version, devDependencies } = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8'));

const { values: options } = parseArgs({
  options: {
    adhoc: { type: 'boolean', default: false },
    sign: { type: 'boolean', default: false },
    notarize: { type: 'boolean', default: false },
    arch: { type: 'string', default: 'universal' },
  },
});
const signed = options.sign || options.notarize;
const fail = (message) => { console.error(message); process.exit(1); };
if (signed === options.adhoc) fail('usage: node build.mjs (--adhoc | --sign | --notarize) [--arch universal|arm64|x64]');
if (process.platform !== 'darwin') fail('The Mac app can only be built and signed on macOS.');

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
const read = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();

// The build names the commit it was made from, so that commit must be all there is to it.
if (signed && read('git', ['-C', ROOT, 'status', '--porcelain'])) fail('Commit or remove local changes before a signed build.');
const commit = read('git', ['-C', ROOT, 'rev-parse', 'HEAD']);

const notaryProfile = process.env.OPENPOKER_NOTARY_PROFILE;
if (options.notarize) {
  if (!notaryProfile) fail('--notarize needs OPENPOKER_NOTARY_PROFILE, the name of a notarytool keychain profile.');
  try {
    read('xcrun', ['notarytool', 'history', '--keychain-profile', notaryProfile]);
  } catch {
    fail(`The notary profile ${notaryProfile} does not work. Nothing was built.`);
  }
}

/** Only the shell goes in: no game server, no demo accounts and no packages. */
function stageApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'player-app-'));
  fs.cpSync(path.join(ROOT, 'app/electron'), path.join(dir, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'openpoker-player', productName, version, main: 'electron/main.cjs', license: 'AGPL-3.0-only',
    desktopRelease: { commit, serverUrl: operator.serverUrl, updateFeed: operator.updateFeed, sourceRepository: operator.sourceRepository },
  }, null, 2));
  return dir;
}

/** Electron's own licences ship inside the app; packager leaves them beside it. */
function runtimeNotices() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'player-app-notices-')), 'legal');
  fs.mkdirSync(dir);
  const electron = path.join(HERE, 'node_modules/electron');
  run(process.execPath, [path.join(electron, 'install.js')]);
  fs.copyFileSync(path.join(electron, 'dist/LICENSE'), path.join(dir, 'Electron-LICENSE.txt'));
  fs.copyFileSync(path.join(electron, 'dist/LICENSES.chromium.html'), path.join(dir, 'Chromium-LICENSES.html'));
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(dir, 'LICENSE'));
  fs.copyFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.txt'), path.join(dir, 'THIRD-PARTY-NOTICES.txt'));
  fs.cpSync(path.join(ROOT, 'LICENSES'), path.join(dir, 'LICENSES'), { recursive: true });
  return dir;
}

/** Switches off every way to run other code with this app's signature. */
const lockDown = ({ buildPath }) => flipFuses(path.join(buildPath, 'Electron.app'), {
  version: FuseVersion.V1,
  strictlyRequireAllFuses: true,
  // The finished app is signed as a whole; signing one half here would stop the halves from merging.
  resetAdHocDarwinSignature: false,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  [FuseV1Options.WasmTrapHandlers]: true,
});

/** Electron declares camera, microphone, Bluetooth and plain-HTTP use for every app; this one has none. */
function trimPlist(app) {
  const plist = path.join(app, 'Contents/Info.plist');
  const keys = Object.keys(JSON.parse(read('plutil', ['-convert', 'json', '-o', '-', plist])));
  for (const key of keys.filter((name) => name.endsWith('UsageDescription') || name === 'NSAppTransportSecurity')) {
    run('plutil', ['-remove', key, plist]);
  }
}

function notarize(file) {
  // A rejected submission still exits 0, so the status is read rather than trusted.
  const answer = JSON.parse(read('xcrun', ['notarytool', 'submit', file, '--keychain-profile', notaryProfile, '--wait', '--timeout', '45m', '--output-format', 'json']));
  if (answer.status !== 'Accepted') {
    fail(`Apple answered "${answer.status}". Read why with:\n  xcrun notarytool log ${answer.id} --keychain-profile ${notaryProfile}`);
  }
}

function staple(target) {
  run('xcrun', ['stapler', 'staple', target]);
  run('xcrun', ['stapler', 'validate', target]);
}

fs.rmSync(OUT, { recursive: true, force: true });
const [folder] = await packager({
  dir: stageApp(),
  out: OUT,
  name: productName,
  platform: 'darwin',
  arch: options.arch,
  electronVersion: devDependencies.electron,
  prune: false,
  asar: true,
  icon: path.resolve(path.dirname(operatorFile), operator.icon),
  appBundleId: operator.bundleId,
  appVersion: version,
  buildVersion: version,
  appCategoryType: 'public.app-category.card-games',
  appCopyright: 'Free software under the GNU AGPL v3',
  extendInfo: { ElectronSquirrelPreventDowngrades: true },
  extraResource: [runtimeNotices()],
  afterExtract: [lockDown, ({ buildPath }) => trimPlist(path.join(buildPath, 'Electron.app'))],
  osxSign: {
    identity: signed ? signingIdentity : '-',
    identityValidation: signed,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    continueOnError: false,
    // Language packs are data, sealed by the framework's signature; signing each one is 100s of needless calls.
    ignore: (file) => file.endsWith('.pak'),
    // JavaScript compilation is all the app may do beyond the hardened runtime. A test build has no
    // team, so it must also be allowed to load its own framework.
    optionsForFile: () => ({
      hardenedRuntime: true,
      entitlements: path.join(HERE, signed ? 'entitlements.plist' : 'entitlements.unsigned.plist'),
      ...(signed ? {} : { timestamp: 'none' }),
    }),
  },
});
const app = path.join(folder, `${productName}.app`);
await verifyApp(app, operator, { version, commit, signed, arch: options.arch });

if (options.notarize) {
  const upload = path.join(OUT, 'upload.zip');
  run('ditto', ['-c', '-k', '--keepParent', app, upload]);
  notarize(upload);
  fs.rmSync(upload);
  staple(app);
  run('spctl', ['--assess', '--type', 'execute', '--verbose=2', app]);
}

if (signed) {
  // The archive is what installed apps download to update; the disk image is what players download.
  const zip = path.join(OUT, `${productName}-${version}-mac.zip`);
  const dmg = path.join(OUT, `${productName}-${version}-mac.dmg`);
  run('ditto', ['-c', '-k', '--keepParent', app, zip]);
  const volume = fs.mkdtempSync(path.join(os.tmpdir(), 'player-app-dmg-'));
  run('ditto', [app, path.join(volume, `${productName}.app`)]);
  fs.symlinkSync('/Applications', path.join(volume, 'Applications'));
  run('hdiutil', ['create', '-volname', productName, '-srcfolder', volume, '-fs', 'HFS+', '-format', 'ULMO', '-ov', dmg]);
  run('codesign', ['--sign', signingIdentity, '--timestamp', dmg]);
  if (options.notarize) {
    notarize(dmg);
    staple(dmg);
    run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg]);
  }
  const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(path.join(OUT, 'SHA256SUMS.txt'), [dmg, zip].map((file) => `${sha256(file)}  ${path.basename(file)}\n`).join(''));
  if (options.notarize) {
    // Copied to desktop/updates/mac.json once the release is public; see README.md.
    fs.writeFileSync(path.join(OUT, 'mac.json'), `${JSON.stringify({
      currentRelease: version,
      releases: [{
        version,
        updateTo: {
          version,
          name: version,
          pub_date: new Date().toISOString(),
          url: `${operator.sourceRepository}/releases/download/desktop-v${version}/${path.basename(zip)}`,
          sha256: sha256(zip),
          size: fs.statSync(zip).size,
        },
      }],
    }, null, 2)}\n`);
  } else {
    console.log('Signed but NOT notarized: macOS will warn players who download this build.');
  }
}
console.log(`Built ${app}`);
