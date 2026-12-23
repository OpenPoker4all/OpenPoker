# OpenPlayers.live — Creator & Plugin Builder Guide

> **Build it. Test it in Play Money. Merge to OpenPoker. Earn directly via NervixPay.**

OpenPlayers.live turns open-source game development into a direct, self-running creator economy. Whether you build a **new slot game**, a **poker variant**, a **tournament manager**, a **custom table theme / 3D animation**, or an **ecosystem integration** like **NervixPay** or **Nervix World**, you keep direct payment ownership of your work.

---

## How Creator Earnings Work (Direct NervixPay + Royalty Credits)

1. **Zero Platform Custody — You Get Paid Directly**
   - Connect your own **NervixPay** merchant account (`Cashier → NervixPay`) using device authorization.
   - When an Organizer licenses your plugin on the **OpenPlayers.live Marketplace**, their payment settles **directly into your NervixPay wallet** (Polygon USDC / BNB Chain USDT or USDC). OpenPlayers.live never holds your sales proceeds.

2. **Prepaid Royalty Credits (20% Platform Commission)**
   - Before publishing paid offers, top up **Royalty Credits** in your Creator account.
   - On every paid plugin order, OpenPlayers.live atomically reserves and deducts its **20% platform royalty** (rounded up to the next USD cent) from your prepaid Royalty Credit balance.
   - Example: You sell a **$25/month** slot plugin to an Organizer → Organizer pays **$25** directly to your NervixPay wallet → OpenPlayers deducts **$5** from your Royalty Credits → You keep **$20 net** (minus NervixPay's 0.2% network/merchant fee).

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
   - Once OpenPoker maintainers merge your PR to `main`, it deploys to **OpenPlayers.live** and goes **live immediately in Play Money preview** so Organizers can test it!

4. **Activate Commercial Listing on OpenPlayers.live**
   - Activate the **$9/month Creator Membership** (not required for ordinary open-source PRs — only for commercial Marketplace listings).
   - Register and get your **Publisher Profile** approved with your **NervixPay merchant ID**.
   - Submit the plugin ID, public OpenPoker PR link and testing notes in the Creator workspace. If the commit changes, rerun CI and submit the new version.
   - An administrator checks the author and publisher, approves the version and publishes the registered listing. Creating a paid offer requires separate confirmation of its price and owner.
   - Fund **Royalty Credits** before selling. If the balance cannot cover the commission, check the funding status and replenish credits before accepting another order.

---

## Founding Creators & Live Reference Plugins

| Founding Creator | Role | First Shipped Plugins |
| :--- | :--- | :--- |
| **`DansiDanutz`** | Founder & Core Engine Creator | Cash Table Manager, Tournaments Manager, Spin & Go Manager, 3D Card Squeeze, Club Entry |
| **`NervixPay`** | Official Non-Custodial Commerce Creator | `nervixpay-commerce` — Direct P2P Crypto Checkout Plugin for OpenPlayers.live & Nervix World |
| **`Nervix World`** | Official 3D City Ecosystem Creator | `nervix-world-bridge` — 3D Business Salon (`bld_dangg`), Fountain Square Bridge & Unified Club Subscriptions |
| **`OpenPoker Community`** | Open-Source Reference | `rake-lab` (PR #224) — Interactive Rake & Cap Simulator |

See the complete **[Marketplace Guide](MARKETPLACE-GUIDE.md)** and **[OpenPoker Open-Source Guide](OPENPOKER-OPENSOURCE.md)** for full technical specs.
