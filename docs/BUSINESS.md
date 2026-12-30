# How this ecosystem makes money

OpenPoker is open source (AGPL-3.0-only) and its hosted platform,
[OpenPlayers.live](https://openplayers.live), is a business. This page explains
the money flows in plain terms — for contributors, creators and organizers, so
everyone can decide with open eyes.

## The one-screen version

Players play free. Organizers pay a monthly membership for club tools.
Creators sell plugins and keep ~80% of every sale, paid directly to their own
wallet. OpenPlayers operates the marketplace and hosting, and keeps a 20%
royalty on paid plugin orders plus membership revenue. Nobody's sale proceeds
ever sit in our custody.

## Money flows

### Organizer membership (recurring revenue)

Organizers activate a monthly membership and receive their **Organizer Card**:
club management, Cash Chips, Marketplace access, immutable Table IDs and the
tournament tooling. Memberships are the platform's predictable revenue anchor.

### Marketplace royalty (transaction revenue)

When an organizer pays for a plugin:

1. The payment settles **directly into the creator's NervixPay merchant wallet**
   (USDC on Polygon). OpenPlayers never holds the money.
2. OpenPlayers deducts its **20% platform royalty** from the creator's prepaid
   **Royalty Credits**, rounded up to the next cent.
3. If credits drop below one sale's commission, new sales auto-pause
   (`paused_low_credits`); existing paid organizers finish their term, and
   listings auto-resume on top-up.

Creators are independent publishers: revenue does not imply equity, votes or
guaranteed sales.

### Founding plugins

`DansiDanutz`, `NervixPay` and `Nervix World` are the founding publishers.
They anchor the catalog and demonstrate every pricing model: monthly
subscription, request-a-quote services, and per-access club entry
(off by default, see `GGPOKER_PAID_CLUB_ENTRY`).

## Why open source is the strategy, not the threat

- **AGPL** means any hosted fork must offer its modified source to its own
  network users — nobody can take the engine proprietary. Forks are not
  required to send changes upstream, so the shared engine stays the most visible,
  curated version of everyone's improvements.
- **The hosted platform** competes on what a clone can't copy: the approved
  catalog, creator balances, organizer history, payment rails and production
  operations.
- **Commercial licensing**: companies that want to embed the engine in a closed
  product can buy an exemption; see [CLA](CLA.md).

## Contributor economics

Code contributions and free local testing cost nothing and earn nothing
directly. The earning path is the Marketplace: build a plugin, get it approved,
price it, keep 80%. See [FOR-CREATORS](FOR-CREATORS.md).
