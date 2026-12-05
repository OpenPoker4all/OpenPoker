# Mobile Profile and contributor marketplace verification

18 November 2026. Local implementation only.

## Journeys

- Open DanGG on a phone, log in, open the top-right Profile and reach Contributor,
  Organizer or Marketplace without buying anything.
- Browse approved contributors publicly and follow their published products in
  both directions without leaving the marketplace route.
- See Cash Table, Tournaments and Spin & Go as separate existing products, ahead
  of planned offers. Include other published plugins, such as Rake Lab.
- Understand OpenPoker attribution, free Play Money, paid services and creator
  participation without promises of equity or automatic royalties.

## Regression evidence

| Guarantee | RED evidence | GREEN evidence |
|---|---|---|
| Public approved contributors and private-data exclusion | New directory route returned 404 | Two integration tests pass; suspended publishers, planned products and revoked submissions excluded |
| DanGG installed identity and accurate creator credit | Old shared name/credit failed new assertions | Five creator/news checks pass |
| Sandbox login unaffected by retained production bundle | `/api/version` returned an old dist build and browser login reloaded | Four sandbox checks pass; browser performs real login without token injection |
| Visible mobile workspace tabs | Account button reset removed borders at 320px | Four-width browser checks pass after reducing reset specificity |
| Available plugins precede planned offers | First card was planned hosting | Browser asserts first three cards: Cash Table, Tournaments, Spin & Go |

The local Rake Lab fixture matches publication defaults (extension category,
unfeatured, sort order 100); it does not inherit hosting-card metadata.

## Validation run

- Full Node server suite: 1,380 passed, zero failures or skips. The subsequent
  sandbox-only repair was covered by its four passing targeted tests.
- Focused marketplace, management and contributor suites: 30 passed.
- TypeScript check and production Vite build passed. Vite reports the existing
  large application chunk warning. Distributed source/notices are checked against
  the local build identity before delivery.
- Existing Contributor browser smoke passed: avatar persistence, role access,
  no-charge rejection, Play Money table creation, Rake Lab and administrator queue.
- New `app/tools/mobile-launch-browser-smoke.mjs` passed with no page errors or
  skipped checks at widths 320, 360, 390 and 430. It tests an empty public directory,
  then disposable approved DansiDanutz/product fixtures, two-way attribution
  navigation, workspace active states, wallet/back access and installed labels.
  Captures include lobby, Profile, both workspaces, catalog, contributor directory,
  cash-table spectator and tournament details.

The new browser script accepts no target URL and always creates a loopback sandbox.
Installed mode is simulated with `navigator.standalone`; it is not OS installation
certification. Sandbox processes and temporary data are removed on normal completion.
Existing production memberships, balances, publisher approvals and prices are untouched.

## Limits

No repository-wide coverage percentage or lint result is claimed; the inspected
app package has no such scripts. No new dependency or checkout was created.
Real-device cold start/update, every live hand/transition/error frame and paid
production activation remain release gates. Local test fixtures do not establish
production ownership bindings. Follow the existing public approval, commercial
publication and operator deployment procedures before releasing.
