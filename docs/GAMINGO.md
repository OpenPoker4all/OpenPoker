# Gamingo for the OpenPoker organizer marketplace

Status: OpenPoker-side product contract, readiness API and signed sandbox client
implemented; paid gameplay, wallet callbacks and commercial activation are pending.
Based on the Gamingo Operator Welcome Pack dated 20 November 2026. This document
adapts the proposed integration to OpenPoker; it is not a supplier agreement or
a claim that Gamingo has accepted these terms.

The supplier's live OpenAPI 1.54.0 and signing guide were also checked on
11 December 2026: <https://rgs.gamingo.partners/b2b/openapi.json> and
<https://rgs.gamingo.partners/docs>. These document aggregator keys, operator IDs
and brand skins. They also document `mode: fun`, using provider-held currency `G`,
with no operator wallet calls and exclusion from GGR. These are technical features,
not confirmation of our contractual rights to operate or resell them.

## Product and responsibilities

`gamingo-casino-manager` is a separate optional organizer product. It does not
replace the existing simulated casino or poker engines. An organizer subscribes
to OpenPoker's organizer membership and obtains the plugin for their community.
Players join an enabled organizer experience without buying a management plugin.
The catalog entry remains coming soon and cannot be sold or manually activated
as an implemented management feature.

Gamingo hosts its games, RNG, outcomes and round records. OpenPoker supplies the
connector, organizer-scoped account mapping, wallet integration and access policy.
The contracted operator supplies the identity, age/location, payment and
responsible-gambling controls required for its use case. OpenPoker membership,
plugin approval and the supplier's integration certification are separate from
permission to operate in a market. Existing identity/demo UI is not evidence of
production verification; this integration does not add a KYC purchase requirement
to the existing OpenPoker product.

## Commercial model

| Relationship | OpenPoker rule |
| --- | --- |
| Organizer → OpenPoker service | Existing organizer membership and service credits; no invented Gamingo tariff |
| Organizer → plugin publisher | A configured plugin offer, with verified payment directly to the publisher through NervixPay |
| Publisher → marketplace | 20% of eligible plugin-sale receipts, deducted from prepaid publisher commission credits using existing commerce rounding |
| Player → plugin | No management-plugin purchase |
| Operator → Gamingo | Supplier charges separately agreed; no assumed rate, minimum or revenue share |

For a $100 eligible plugin sale the publisher receives the $100 payment directly;
the marketplace debits $20 from that publisher's prepaid commission balance.
Payment-provider fees are separate. This is not a 20% deduction from player wins,
stakes, balances or Gamingo GGR. If a future Gamingo supplier agreement includes
GGR billing, record it separately rather than silently changing marketplace fees.
No automatic checkout or supplier settlement is added by this change.

Publisher-credit exhaustion prevents new sales under the existing commerce
reservation rules. The Gamingo launch policy also requires a positive available
commission balance for new sessions. A funding pause must not revoke a paid term,
delete sessions, prevent exit or block settlement of existing liabilities. Do not
apply this Gamingo-specific launch rule to unrelated products.

## Balance boundaries

| Balance | Allowed purpose | Gamingo mapping |
| --- | --- | --- |
| Free Play Money | Free preview with no cash value | Gamingo `fun` mode uses provider-held `G`; it never reads or changes OpenPoker balances |
| Organizer Cash Chips | Gameplay within the owning organizer's scope | Only after explicit supplier approval of this balance model and the settlement mechanism |
| Organizer service credits | Membership and platform services | Never a game-wallet balance |
| Publisher commission credits | Marketplace commission | Never a game-wallet balance |
| Diamonds, tickets, gems and reward balances | Their existing product purposes | No implicit conversion or Gamingo funding |

Do not relabel Cash Chips as EUR/USD or use currency-looking historical play-money
fields as proof of cash value. Confirm currency identifiers, precision and bet
ladders with Gamingo. No automatic conversion, cross-organizer transfer, player
deposit, withdrawal or cash-out capability is created by this connector.

Local and Play Money development remains free. Gamingo's own sandbox simulator
(described as starting each test player at 1,000.00) can validate their API before
our wallet is connected. Those are supplier test funds, not minted OpenPoker chips.
The simulator is not implemented or impersonated by this change. The signed
catalog CLI does not create sessions. The separately configured free-play route may launch supplier-held fun/G previews; it never debits an OpenPlayers wallet.

### Free supplier sandbox test

`app/server/gamingo-provider.js` implements the exact documented HMAC scheme:
SHA-256 of the secret as the HMAC key, exact body hash, method, path/query,
timestamp and a fresh nonce. Tests include the supplier's published signature
vector. Operator and aggregator credentials are supported. The outbound origin
is fixed to Gamingo, redirects are refused and requests are not automatically
retried. The client never calls a wallet or transfer endpoint.

For a manual test, securely supply `GAMINGO_OPERATOR_ID`, `GAMINGO_KEY_ID`,
`GAMINGO_KEY_SECRET`, and the assigned `GAMINGO_JURISDICTION` in the local server
environment. Aggregator keys also require `GAMINGO_AGGREGATOR_ID`. Do not put
values in source, browser bundles, shell history or the readiness metadata.

From `app/`, run `node tools/gamingo-sandbox.mjs` to list assigned sandbox games.
This CLI is catalog-only. It requires both sandbox and test-operator flags.
The CLI refuses game arguments. No game session or wallet call is available.

## Organizer isolation and supplier onboarding

Choose one supplier-approved arrangement per organizer:

1. Each organizer has an individual operator contract and operator ID; or
2. Gamingo contracts with the platform and explicitly supports its sub-operators.

Neither arrangement is established by the welcome pack. Agree brand ownership,
licence/market scope, liability, data responsibilities and invoicing first. Never
share one organizer's credentials, wallet or reports with another organizer by
falling back to a platform default.

Bind every future provider session to the organizer, contracted operator, player,
game, market, balance type, currency and reviewed limit snapshot on the server.
Players cannot choose these by submitting a wallet account or operator ID. Store
credentials in a vault, outside source and browser bundles. Configure outbound IPs,
HTTPS callback URL, approved embed domains, and organizer-specific lobby/cashier
URLs with Gamingo. Review CSP and desktop/PWA behavior when real URLs are known.

## Implemented endpoints

| Endpoint | Behavior |
| --- | --- |
| `GET /api/marketplace/gamingo` | Public product rules; no account, credentials or agreement references |
| `GET /api/marketplace/gamingo/me` | Authenticated organizer's readiness and explicit launch blockers |
| `GET /api/marketplace/gamingo/free-play` | Authenticated preview availability and enabled supplier games |
| `PUT /api/marketplace/gamingo/free-play` | Assigned active organizer installs or removes their optional preview |
| `POST /api/marketplace/gamingo/free-play/launch` | Authenticated fun/G launch only when the organizer preview or platform demo is configured |
| `POST /api/marketplace/gamingo/sessions` | Accepts a `gameId` only; returns 503 integration pending without changing balances or opening sessions |

The readiness service reads existing membership, verified paid access, publisher
review and available commission balance. It does not create a parallel commercial
ledger or grant an entitlement. It stays blocked in community/observe modes too.
Even complete supplier configuration cannot bypass the hard-coded pending wallet,
wallet certification and production-release gates. No provider wallet endpoint is
installed; arbitrary calls cannot mutate game balances.

Optional server configuration `GGPOKER_GAMINGO_CONNECTIONS` is a JSON object keyed by
organizer user ID. It records reviewed connection metadata only:

```json
{
  "123": {
    "enabled": false,
    "operator_id": "supplier-issued-operator-id",
    "balance_model": "organizer_cash_chips",
    "arrangement": "individual_operator",
    "evidence": {
      "operator_arrangement": "agreement-reference",
      "marketplace_distribution": "distribution-permission-reference",
      "balance_model": "balance-approval-reference",
      "markets_and_games": "market-approval-reference",
      "supplier_pricing": "commercial-schedule-reference",
      "source_distribution": "connector-rights-review-reference"
    }
  }
}
```

`play_money` and `platform_sub_operator` are the other supported metadata values.
Missing evidence is reported as a blocker. References are operator-recorded review
evidence, not independently verified supplier approval. No setting enables live
play. Unknown fields and attempted credential storage fail closed at startup.

## Wallet contract for the next integration stage

Use the retrieved OpenAPI and signed examples for the remaining wallet transport.
The signed outbound sandbox client is implemented, but inbound callbacks, durable
nonce tracking and wallet settlement are not. Do not reuse NervixPay's signature
envelope for Gamingo.

- Validate raw-body signatures, timestamp age and nonce reuse before parsing or
  wallet mutation; bind the verified operator to the stored organizer connection.
- Use bounded integers in the agreed smallest unit. Every mutation and result
  record must commit atomically. Persist idempotency results across restarts,
  scoped to operator/organizer and provider transaction. Reject conflicting retries.
- Preserve the first response for repeated transaction IDs. A rollback of an
  unknown debit succeeds and leaves a tombstone so a late debit cannot charge it.
- Reject new debits for insufficient funds, blocked players and applicable limits
  using Gamingo's documented codes. A membership, entitlement or funding pause
  stops new sessions/rounds; it cannot cancel an already accepted obligation.
- Accept and reconcile legitimate credits and rollbacks after access expiry,
  self-exclusion or a publisher pause. Do not require an active membership to pay
  an existing win. Authentication, tenant matching and transaction integrity still
  apply. Never expose credit/rollback as browser-callable gameplay operations.
- For Cash Chips, use the existing organizer journal and a funded casino liability
  reserve. Agree maximum-win exposure with Gamingo before bets are enabled; do not
  mint chips, let balances go negative or advertise unlimited wins from an unfunded
  wallet. Define underfunded-liability recovery before certification. Session-credit
  restrictions must remain enforced; the connector cannot bypass funding locks.
- Deduplicate `round.settled` events; do not credit twice from both wallet callbacks
  and round notifications. Keep free-round awards and game settlement separate
  from paid plugin-sale receipts and marketplace commission.
- Meet the pack's 1.5-second wallet response deadline (median below 500 ms), verify
  recovery after timeouts/restarts, and reconcile provider reports against ledgers.

## Supplier questions and release gates

Request written acceptance of this organizer marketplace, each proposed balance
model, operator/sub-operator arrangement, embedded-game distribution and public
AGPL connector source. Request prices, supported markets/games, certification
evidence, exact protocol, sandbox credentials and maximum exposure rules.
The source connector can be public; supplier credentials and hosted game assets
remain outside it. A separate API does not itself establish distribution rights.

After agreement: test the implemented signed client with supplier credentials,
build the wallet against disposable data, pass Gamingo's certification, validate
tenant isolation/recovery/reconciliation, configure the reviewed publisher offer,
then submit the complete feature for maintainer review. Merge and production
deployment follow the existing private repository → OpenPoker release workflow. The coming-soon
listing must not be advertised as a live or certified supplier integration until
those gates have actually passed.

The organizer setup panel reads the unfiltered sandbox catalog on the server. Bind the sandbox credentials to one OpenPlayers user ID with server-only GAMINGO_CATALOG_ORGANIZER_ID. Only the assigned account with a currently active organizer membership can read it. The browser receives only game IDs, titles and availability; listing a game does not enable playing it.

## Club prices and Gamingo settlement

Club prices, session credit and buybacks below apply only where the operator sets
`GGPOKER_PLAYER_CHIP_SALES=on`. It is off by default.

A club credit in the poker cashier is one Cash Chip in that organizer's existing
ledger. An active organizer sets their own USD retail price per credit in Organizer workspace → Transfers
or under Cashier → Club credits;
approved members see the rate and total before requesting chips. New requests
retain their quoted total across later price changes. Unpriced clubs can continue
to negotiate each offer. NervixPay checkout remains subject to the existing $1,000
per-offer cap. Direct transfers, session credit and negotiated buybacks keep their
existing rules. Publishing a price does not authorize Gamingo play.

Gamingo Operator Guide 1.12 §7 describes reconciliation by wallet transaction ID
and currency, and monthly signed invoices. The public OpenAPI Invoice schema
identifies the operator, billing currency, period, due date, totals and payment
reference. A club's retail chip price is not the supplier exchange rate, revenue
share or invoice amount. The cashier does not pay Gamingo.

Before enabling paid play, obtain the commercial schedule for operator dang:
who is invoiced, whether independent clubs are permitted, how club rounds are
attributed, fee basis and rate, currency/FX, taxes, adjustments, payment method
and deadlines. If Gamingo invoices dang centrally, reconcile wallet entries to
rounds and allocate the verified invoice to clubs under their agreements. If
each organizer contracts directly, use separate operator credentials and invoices.
Neither arrangement is established by a sandbox dashboard or an admin role.

### Monthly club statement (reporting only)

Use the actual /b2b/v1/reports/ggr JSON for operator dang. Its rows carry
brand_id, game, currency, platform and UTC day; rounds and sessions also expose
brand_id. A brand is a reporting label, not legal permission to run a sub-operator.
For any future approved paid sessions, bind the supplier-assigned brand on the
server from the selected organizer, and retain session, round and wallet tx IDs.
Never accept a player-selected supplier brand or reuse one between clubs in a period.

From app/, run:
    node tools/gamingo-club-statement.mjs report.json assignments.json

Assignments are a reviewed period snapshot, for example:
    {"operator_id":"dang","from":"2026-10-01","to":"2026-10-31","brands":[{"brand_id":"example-brand","organizer_id":46}]}

The statement uses reported GGR and revenue share (including negative results),
checks currency totals and groups by club, game and currency. Unknown and null
brands remain unassigned. Never derive the supplier bill from chip sales, demo
rounds, a club's retail price, or a guessed percentage. Reconcile wallet calls by
tx_id and check round.brand_id on disputes. Check report lines against the
operator invoice's games and currencies. The report is an estimate: contract
bands, minimums, VAT, deductions and credit notes can change the actual bill.
Keep unexplained differences with the operator pending review. Do not socialize
a loss between clubs, convert one currency into another at a retail rate, or
automatically debit player chips to pay an operator invoice.

Gamingo issues the invoice to operator_id with issue/due dates, payment status
and payment reference. Verify the signed invoice and digests before booking.
The public contract does not specify dang's remittance instructions, actual rates,
or entitlement to run clubs as brands; those must come from dang's commercial
schedule or issued invoice. No settlement payment is initiated by this tool.

The organizer is the economic counterparty for their club, not a shared Gamingo
player identity. Keep one stable, club-scoped pseudonymous player ID per person
for round history, exclusions and limits. Never pool users under the owner's
player ID. For player settlement, use the existing poker cashier's session-credit
flow: agree the terms before play, return unused chips and invoice only the net
used amount under those terms. Prepaid credits are not billed a second time.
Handle cash-out separately under existing club buyback terms. The statement's
organizer_positions gives the owner their combined GGR and reported supplier
share per currency, separately from what individual players owe.

### Organiser month-end view

Cashier → Club credits → select your own club → Club settlement. The authenticated
organiser sees their outstanding closed session-credit debts (USD), separately
from supplier minor-unit statements in each currency. A funding offer is not
a player debt. Receivables reflect the current poker ledger; invoice balances
are snapshots at month end. The view cannot approve launches or transfer money.

Finance can mount a read-only JSON file and set DANGG_SETTLEMENT_PACKET to its
absolute path. This is a trusted finance publication interface, not an upload
for organisers. Use atomic replacement, archive each published file and its
signed source documents, restrict writes to finance, and do not store keys or
player data in the file. With no packet the cashier still shows receivables.
A malformed packet withholds all supplier results; missing figures are never
presented as zero. The program does not verify document signatures itself.
Finance must verify the supplier signature, digests, currency, invoice status,
contract, debtor and allocation evidence before marking a period reviewed.

Format: {"periods":[{"report":GgrReport,"assignment":BrandAssignments,"close":MonthClose}]}.
Omit close for a preview. A reviewed close contains reviewRef, organiserAgreement
(the executed 10% fee agreement), openingLosses (minor units keyed by "clubID:currency"
for the initial period), and invoices. Each invoice contains operator_id ("dang"),
kind (invoice or credit_note), unique number, verificationRef, currency, total and
allocations. For each allocation supply organizerId, debtor ("platform" or
"organiser"), cost and outstanding (signed minor units, after recorded payments).
Use only reconciled club costs chargeable under the contract. Supply an explicit
zero allocation for a reviewed zero-cost position. Do not silently allocate a
disputed amount. Negative credit-note amounts reduce cost. creatorEligible and
creatorBps default to zero; a nonzero rate requires creatorAgreement. Credit-note
reversals use creatorReversal, originalInvoice and creatorAgreement.
All allocation costs must sum exactly to the document total. Record later
adjustments in a subsequent close, never by editing an agreed statement.
The cumulative packet must include consecutive months per club/currency for
carryforward (include a zero activity row and reviewed allocation when applicable).
See app/server/club-settlement.test.js for runnable examples.

## Optional free supplier preview

Each launch checks the assigned sandbox games and maintenance flags, signs a
fun-mode request in provider-held G, and accepts only a fun/G launch on the
Gamingo games origin. Demo credits never enter OpenPlayers balances. No launch token
is persisted by the integration. There are no real-money launches or wallet
callbacks.

The lobby serves original game illustrations and the Emerald Orbit banner from OpenPlayers.
Each illustrated game has its own WebP keyed by catalog ID. Games play strictly inside
OpenPlayers: web sessions open inside an in-app `sandbox="allow-scripts allow-same-origin"`
iframe on allowed HTTPS origins, and desktop app sessions fall back to an isolated in-app
child window when `launchUrl` is returned, with per-session `lobby_url` and `cashier_url`
return targets and no external browser tabs or top-window redirects. For web browsers on
`openplayers.live` and club subdomains to receive `embedUrl` directly, Gamingo RGS staff
must list `https://openplayers.live` and `https://*.openplayers.live` under the operator's
`Embedding origins`. Web return navigation routes through `/api/marketplace/gamingo/return`
so the parent closes the framed player and navigates in-app without relaxing the sandbox.
The launch dialog fills the viewport; browsers that support native fullscreen are asked to
enter it on the player's tap.
