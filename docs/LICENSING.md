# OpenPoker licensing

OpenPoker is the upstream software project developed from OpenPlayers. OpenPlayers.live is its
first official implementation. The project name and the service name identify
different roles; this naming change preserves the existing authorship, license
history and third-party notices.

## New versions: AGPL-3.0-only

Copyright (c) 2026 Semenescu Dan and the respective contributors.
Versions containing this transition use GNU Affero General Public License version 3
only (`AGPL-3.0-only`), subject to retained MIT and third-party notices below.
The complete [LICENSE](../LICENSE) is unmodified, including its standard appendix;
the appendix's example does not grant an “or later” option for OpenPoker or the
OpenPlayers implementation.
The software comes without warranty as described in the license.

## Historical MIT rights

The public MIT baseline is
[`6024afeb9da6e0f6bb436442dec2c5cef4523c4c`](https://github.com/OpenPoker4all/OpenPoker/tree/6024afeb9da6e0f6bb436442dec2c5cef4523c4c).
Its exact LICENSE is preserved in [LICENSES/MIT-legacy.txt](../LICENSES/MIT-legacy.txt).
Previously published MIT code and versions remain MIT, including permission to use,
modify, distribute, sublicense and sell under its conditions. This transition does
not revoke those grants, rewrite history or relicense old releases. Retained MIT
material continues to carry that notice; the new combined version and future project
contributions use AGPL-3.0-only. Authors retain their copyright.

## Commercial hosting, forks and source

AGPL permits commercial use, paid hosting and competing forks that comply with it.
It does not require pull requests to OpenPoker. When conveying covered software, comply
with the applicable notice, license and source requirements, especially sections 4–6.
Under section 13, a modified version must prominently offer all users interacting
with it remotely over a computer network an opportunity to receive its Corresponding
Source without charge through a standard or customary means of copying software.
The license controls; an unrelated or older upstream source link is insufficient.

These requirements also apply to covered modifications used by OpenPlayers. Keeping a
deployment repository private does not remove an applicable source-offer obligation.
The offered source must match the deployed version, including its covered changes;
an OpenPoker upstream link is sufficient only when it provides that source.

The login footer links source and software license without an account or subscription.
`dist/version.json` records the full commit and source URL compiled into the client;
`/healthz` reports that commit. The official deployment ships a committed, CI-green
main tree and passes its full `GIT_SHA`. Source links identify that immutable commit.

Build from Git with `cd app`, `pnpm install --frozen-lockfile`, then `pnpm build`.
Git supplies the commit by default. Archive/container builds must supply the full
40-character `GIT_SHA`. Independent operators must publish their actual modified
source and set `SOURCE_REPOSITORY` to their public repository with `/tree/<commit>`
URLs, including for Docker Compose builds. Commit changes before building; do not
label a dirty tree with an upstream commit. Keep source accessible for the periods
required by the license.

Download the complete repository tree/archive at the displayed commit. It includes
application/server source, Electron code, lockfile, build and installation scripts,
deployment templates, asset generators and committed inputs. Dependencies retain
their licenses. Supply any additional Corresponding Source your distribution requires.
Never publish production `.env` files, signing keys, credentials, databases or user
data. Building the committed app does not require proprietary GGPoker asset extraction.

## Third-party notices and review scope

[THIRD-PARTY-NOTICES.txt](../THIRD-PARTY-NOTICES.txt) preserves the MIT notices for
React, React DOM, Scheduler and ws at the locked production versions. The build copies
these notices, AGPL and legacy MIT to `dist/legal/` for web, container and desktop
distribution. Preserve upstream notices with dependencies and Electron/Node binaries.
Development dependencies retain their own terms, not AGPL replacements.

This transition reviewed Git authors/history, tracked asset paths, generators,
manifests, the lockfile and locally installed dependency license declarations.
Git records Semenescu Dan, Dan Semenescu, OpenPlayers agent and David; those identities do
not establish exclusive ownership. Author history is unchanged and the compatible
historical MIT grant is retained. Installed declarations include MIT, ISC, BSD,
Apache-2.0, 0BSD, BlueOak-1.0.0 and MIT/CC0 alternatives. The build-time browser dataset
`caniuse-lite` declares CC-BY-4.0; retain its upstream license/attribution when
redistributing it. No concrete incompatible code license was identified in this
bounded review. This is not an exhaustive IP or transitive-license audit.

Current tooling generates OpenPlayers graphics/audio using committed voice takes. Logo/tab
artwork and later supplied artwork are also committed inputs; not everything is
regenerated by `setup_assets.sh`. No font binaries are tracked. Rendering depends on
local system fonts and some macOS tools. Historical reverse-engineering notes do not
grant permission to redistribute proprietary client assets. This review did not
independently establish every visual/recording's provenance; the top-level license
does not prove third-party clearance. Report concrete concerns with path and provenance
to the maintainer, preserving other parties' notices during review.

## Contributions and identity

See [CONTRIBUTING.md](../CONTRIBUTING.md), [DCO](../DCO) and
[TRADEMARKS.md](../TRADEMARKS.md). DCO certifies the right to contribute; it does not
assign copyright or grant proprietary relicensing rights. Separate commercial
licensing requires the relevant rights from all holders; paid AGPL hosting does not.
The brand policy concerns accurate affiliation, not restrictions on software freedoms.

References: [GNU AGPLv3](https://www.gnu.org/licenses/agpl-3.0.html),
[Open Source Guides](https://opensource.guide/legal/),
[official DCO](https://developercertificate.org/).
