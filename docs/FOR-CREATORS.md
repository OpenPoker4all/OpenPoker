# Creator guide

Creators build games, themes and tools for OpenPoker. Building, testing and contributing are free.
If you want an official marketplace listing, your work goes through a review, and you can then
offer it to organizers.

![Creator Studio with a Submit a plugin button and the release requirements](images/creator-workspace.webp)

## Choose your path

| | Open-source contribution | Marketplace listing |
| --- | --- | --- |
| Cost | Free | $9 a month Creator membership |
| Needs | A pull request, DCO sign-off and the CLA | All of that, plus an approved publisher profile |
| Result | Your work ships in OpenPoker | A listing under your name that you can offer for sale |

Good first projects are a slot game, a table theme, a small organizer tool or a calculator like the
open-source Rake Lab.

## Build and submit a plugin

In Creator Studio, select the submission you want to track. Check its pull request, release registration and listing separately. A published free listing does not automatically approve a paid offer.

### 1. Run OpenPoker locally

```sh
git clone https://github.com/OpenPoker4all/OpenPoker.git
cd OpenPoker
node openpoker.mjs doctor
node openpoker.mjs setup
node openpoker.mjs sandbox
```

The [sandbox](CONTRIBUTOR_SANDBOX.md) uses temporary Play Money data on your computer.

### 2. Build it and register it

Add your plugin to
[`app/server/contributor-plugins.js`](../app/server/contributor-plugins.js), with a `playPath` that
lets people try it free in Play Money:

```js
{
  id: 'my-slot-game',
  name: 'Neon Reels Slot',
  summary: '5-reel retro slot machine with free Play Money preview.',
  version: '1.0.0',
  prNumber: 450,
  playPath: '/casino?game=my-slot-game',
}
```

Test input validation, chip conservation, disconnecting and rejoining, and recovery after a
restart.

**Slot games** can use the slot SDK in `app/server/slot-plugin-sdk.js`. Describe the symbols,
weights, paylines and payouts, then check the result with
`verifySlotPluginRtp(manifest, { spins: 100000 })`. The simulated return to player must be between
88% and 97%. `emerald-orbit-slots` is a complete example.

### 3. Open a pull request

Open it against `main` in
[OpenPoker4all/OpenPoker](https://github.com/OpenPoker4all/OpenPoker). Sign off each commit with
`git commit -s`, accept the [CLA](CLA.md), and use only work you own or that has a compatible
license. All automated checks must pass. [CONTRIBUTING.md](../CONTRIBUTING.md) has the details.

An open-source contribution is complete once it is merged. Continue only if you want a listing.

### 4. Request a listing

1. In **Creator Studio**, activate the $9 a month Creator membership.
2. Register a publisher profile and wait for approval.
3. Submit the plugin ID, the pull request link and your testing notes. If the code changes, let the
   checks pass and submit the new version.
4. The team confirms you are the author and reviews that exact version. Once it is merged and
   running on the service, they publish a free listing.

## Sell a plugin

A paid offer is separate from the listing: the team confirms its price and owner with you.

- **You are paid directly.** The organizer pays your NervixPay merchant account. OpenPlayers does
  not hold the money.
- **The commission is 20%,** taken from royalty credits you add in advance and rounded up to the
  next cent.
- **Low credits pause new sales.** They resume when you add credits. Customers who have already
  paid are not affected.

| Example | Amount |
| --- | --- |
| Organizer pays you | $25.00 |
| Commission from your royalty credits | −$5.00 |
| You keep, before payment-provider fees | $20.00 |

Approval, publication and sales are separate, and none of them guarantees income. Publishing makes
you an independent publisher; it does not give you equity or voting rights in OpenPlayers.

## Original casino games by `DansiDanutz`

Free Play Money plugins, each with its own art, motion and sound. A club shows or hides each one.

| Game | Plugin ID |
| :--- | :--- |
| Blackjack | `casino-blackjack` |
| Roulette | `casino-roulette` |
| Baccarat | `casino-baccarat` |
| Dragon Tiger | `casino-dragontiger` |
| Sic Bo | `casino-sicbo` |
| Crash | `casino-crash` |
| Olympus Gold | `slot-olympus-gold` |
| Disco Cat | `slot-disco-cat` |
| Robo Rush | `slot-robo-rush` |
| Clover Cash | `slot-clover-cash` |
| Seven Samurai | `slot-seven-samurai` |
| Wild Jungle | `slot-wild-jungle` |

The credit comes from `server/casino-marketplace-plugins.js`. From there it reaches the Marketplace, the
ecosystem registry (`/api/marketplace/ecosystem`), the public Creators page (`/creators`), club pages and
each game's own screen. Accounts cannot claim it by choosing the same nickname.

## Next steps

- See how listings and payments work in the [marketplace guide](MARKETPLACE-GUIDE.md).
- Read the [open-source guide](OPENPOKER-OPENSOURCE.md) for the technical specification.
- Read [licensing](LICENSING.md) before choosing terms for a plugin.
