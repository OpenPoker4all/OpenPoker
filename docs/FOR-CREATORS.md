# OpenPlayers.live — Creator & Plugin Builder Guide

> **Build it. Test it in Play Money. Submit an exact verified release. Listing and paid offers are separate approvals.**

OpenPoker accepts ordinary open-source contributions under its published contribution and licence terms. OpenPlayers additionally supports official Marketplace listings and optional paid offers. These paths share source and tests, but a merged PR is not automatically a listing, deployment, paid offer, sale or guarantee of earnings.

---

## How Creator Earnings Work (Direct NervixPay + Royalty Credits)

1. **Zero Platform Custody — You Get Paid Directly**
   - Register your own **NervixPay merchant ID** in the Publisher Profile. Never paste passwords, API keys or private keys into the form.
   - When an Organizer licenses your plugin on the **OpenPlayers.live Marketplace**, their payment settles **directly into your NervixPay wallet** (Polygon USDC / BNB Chain USDT or USDC). OpenPlayers.live never holds your sales proceeds.

2. **Prepaid Royalty Credits (20% Platform Commission)**
   - A paid offer is optional and is configured only by a separate admin action after the free listing is published. Before eligible sales, top up **Royalty Credits** in your Creator account.
   - On every paid plugin order, OpenPlayers.live atomically reserves and deducts its **20% platform royalty** (rounded up to the next USD cent) from your prepaid Royalty Credit balance.
   - Example only: for an explicitly configured **$25 one-time offer**, a completed eligible checkout carries a **$5** (20%) platform commission, leaving **$20** before provider fees and taxes. The live offer shows its actual price and terms.

3. **Automatic Pause & Auto-Resume on Low Credits**
   - If your available Royalty Credit balance drops below the commission required for one sale of your plugin, OpenPlayers **automatically pauses new sales** (`paused_low_credits`) so you never accumulate debt.
   - **Existing paid Organizers are never disrupted mid-term** — their active license finishes cleanly until expiry.
   - The instant you top up your Royalty Credits, your Marketplace listings **automatically resume (`active`)** with zero manual review needed!

> **Important framing:** Approved Marketplace Creators are **independent revenue-sharing software publishers**. Publishing a plugin earns direct commercial licensing revenue from Organizers — it does not grant corporate equity shares, voting rights, or guaranteed sales.

---

## Step-by-Step: Launch Your First Plugin

1. **Clone OpenPoker & Build Locally (Free)**
   ```sh
   git clone https://github.com/OpenPoker4all/OpenPoker.git
   cd OpenPoker
   node openpoker.mjs doctor && node openpoker.mjs setup && node openpoker.mjs sandbox
   ```
   Test your slot game, poker feature, theme, or tool freely in **Play Money mode**.

2. **Register Your Plugin Descriptor**
   Add your plugin to [`app/server/contributor-plugins.js`](../app/server/contributor-plugins.js) with a working free Play Money `playPath`:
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
   Include automated unit tests for input validation, chip conservation, RTP bounds (for slots), disconnect/rejoin, and restart recovery.
   - **Tier-2 Declarative Slot Plugin SDK (`app/server/slot-plugin-sdk.js`):** Define a 5-reel manifest (symbols, weights, paylines, paytable) and verify it with `verifySlotPluginRtp(manifest, { spins: 100000 })`. Every published slot plugin must simulate strictly inside `88%–97%` RTP over 100,000 spins and conserve chips atomically. See **`emerald-orbit-slots`** as the first flagship reference slot plugin.

3. **Open a Pull Request on `OpenPoker4all/OpenPoker`**
   - Sign off every commit with DCO (`git commit -s`), confirming 100% original code/art or compatible open licenses.
   - Pass all automated CI checks (server tests, TypeScript check, build, source notices, and Chrome smoke tests).
   - Merge does not deploy automatically. A release operator must deploy source containing the matching plugin ID and PR registration; Creator Studio shows whether that registration is in the running release.

4. **Request an official free listing on OpenPlayers.live**
   - Activate the **$9/calendar-month Creator Membership** (not required for ordinary open-source PRs or local tests).
   - Register and receive approval for a **Publisher Profile** with your **NervixPay merchant ID**.
   - Submit the exact ready PR head after CI passes. Maintainers/admins separately own source review, merge, release deployment and listing publication.
   - Publication creates a free/quote listing only after the matching registration is in the running release.

5. **Optional paid offer**
   - Only after publication, an admin may explicitly record an eligible price and bind it to the publisher captured on the submission.
   - Royalty Credits cover the configured 20% platform commission. Insufficient credits pause new eligible sales; they do not erase existing settled access.
   - Approval, publication, paid-offer setup, sales and earnings are never guaranteed.

---

## Founding Creators & Live Reference Plugins

| Founding Creator | Role | First Shipped Plugins |
| :--- | :--- | :--- |
| **`DansiDanutz`** | Founder & Core Engine Creator | Cash Table Manager, Tournaments Manager, Spin & Go Manager, 3D Card Squeeze, Club Entry |
| **`NervixPay`** | Official Non-Custodial Commerce Creator | `nervixpay-commerce` — Direct P2P Crypto Checkout Plugin for OpenPlayers.live & Nervix World |
| **`Nervix World`** | Official 3D City Ecosystem Creator | `nervix-world-bridge` — 3D Business Salon (`bld_dangg`), Fountain Square Bridge & Unified Club Subscriptions |
| **`OpenPoker Community`** | Open-Source Reference | `rake-lab` (PR #224) — Interactive Rake & Cap Simulator |

See the complete **[Marketplace Guide](MARKETPLACE-GUIDE.md)** and **[OpenPoker Open-Source Guide](OPENPOKER-OPENSOURCE.md)** for full technical specs.
