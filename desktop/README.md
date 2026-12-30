# Player app for macOS

A small app that players download. It opens the operator's site in its own windows, tiles tables, brings the table that
waits for you to the front, and updates itself. It holds no game server, database or accounts. It needs macOS 13 or later
and runs on Apple silicon and Intel.

`./package_app.sh` in the repository root is something else: a developer copy with its own local server. Do not
distribute that one.

## Your own site

The name, site address, bundle identifier, update address, icon and certificate are in `operator.json`. To build an app for
your own site, copy that file, change it and set `OPENPOKER_DESKTOP_OPERATOR` to its path. Choose the bundle
identifier once: installed apps only accept updates with the same identifier and certificate team.

## Build

Needs macOS, Node 26 and pnpm.

```sh
cd desktop
pnpm install --frozen-lockfile
node build.mjs --adhoc       # test build, for this Mac only
node smoke.mjs out/OpenPlayers-darwin-universal/OpenPlayers.app          # starts without a network
node smoke.mjs out/OpenPlayers-darwin-universal/OpenPlayers.app --live   # opens the site
```

Every build is checked before it is accepted: contents, licences, permissions, runtime switches and the
signature of every nested binary. Pull requests that touch the app build and start it on macOS.

## Release

1. Raise `version` in `package.json` and merge it.
2. Once per Mac, save the Apple login for notarization. The command asks for an
   [app-specific password](https://support.apple.com/102654) and keeps it in the keychain:

   ```sh
   xcrun notarytool store-credentials openpoker-notary --apple-id <Apple ID> --team-id <team ID>
   ```

3. From a clean checkout of main:

   ```sh
   OPENPOKER_NOTARY_PROFILE=openpoker-notary node build.mjs --notarize
   ```

   This signs the app, sends the app and the disk image to Apple, attaches Apple's tickets and checks that Gatekeeper
   accepts both. `--sign` does the same without Apple, to test the signature. If the keychain holds two certificates with
   the same name, set `OPENPOKER_SIGNING_IDENTITY` to the fingerprint of the right one, from
   `security find-identity -v -p codesigning`.
4. Publish `out/*.dmg`, `out/*.zip` and `out/SHA256SUMS.txt` as the GitHub release `desktop-v<version>`. Players download
   the `.dmg`; installed apps update from the `.zip`.
5. Download the published `.dmg` on another Mac and open it.
6. Copy `out/mac.json` to `updates/mac.json` and merge it. This offers the update to installed apps, so do it last.

To stop offering a version, revert `updates/mac.json`. Installed apps never go back to an older version: fix a bad
release with a higher number.
