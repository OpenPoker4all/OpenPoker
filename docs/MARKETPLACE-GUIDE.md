# OpenPlayers.live — Marketplace, Founding Creators & Launch Plugins Guide

The **OpenPlayers.live Marketplace** (`/marketplace` · API `GET /api/marketplace/ecosystem`) is the commercial heart connecting **OpenPoker** open-source contributors, **Founding Ecosystem Partners**, and **Club Organizers**.

Every plugin merged into `OpenPoker` can be tested **100% free in Play Money** before any Organizer pays a cent.

---

## Founding Creators

### 1. `DansiDanutz` — Founder & Core Engine Creator
- **Kind:** Individual · Verified Founding Creator
- **Owns:** `Cash Table Manager`, `Tournaments Manager`, `Spin & Go Manager`, `3D Card Squeeze`, `Club Entry`
- **Role:** Architect of the core OpenPoker engine and first-party club management suite.

### 2. `NervixPay` — Official Non-Custodial Commerce Creator
- **Kind:** Ecosystem Partner · Verified Founding Creator
- **Owns:** **`nervixpay-commerce`** (*NervixPay Direct P2P Commerce Plugin*)
- **Role:** Powers direct wallet-to-wallet crypto payments (Polygon USDC, BNB Chain USDT/USDC) across **both OpenPlayers.live and Nervix World**. Never custodies funds; operates on a `0.2%` (max `$2`) prepaid merchant fee-credit model.

### 3. `Nervix World` — Official 3D City & Salon Creator
- **Kind:** Ecosystem Partner · Verified Founding Creator
- **Owns:** **`nervix-world-bridge`** (*Nervix World 3D Salon & Bridge Plugin*)
- **Role:** Connects OpenPlayers.live Organizer Cards to 3D business salons in Fountain Square (`bld_dangg` / OpenPoker Salon), enabling unified Club Subscription Passes, cross-app quests, Founding 25 merchant showcases, and Fountain Square badges.

---

## First Launch Plugins & Assets Catalog

| Plugin / Asset | Creator | Play Money Trial | Layer 1: Creator Earnings | Layer 2: Platform Runtime Meter (100% OpenPlayers.live) |
| :--- | :--- | :---: | :--- | :--- |
| **Cash Table Manager** (`cash-games-manager`) | `DansiDanutz` | Free | `$10` table setup | First-Card-Dealt hourly (`$5→$1/hr`) + `$2` Table Edit (New Table ID) |
| **Tournaments Manager** (`tournaments-manager`) | `DansiDanutz` | Free | `$5` fixed per tournament | `$0.35` per registered player (`$0.25` at `100+` players) |
| **Spin & Go Manager** (`spin-and-go-manager`) | `DansiDanutz` | Free | `$3` per Spin lobby | `$0.50` per Spin table launched |
| **NervixPay Direct P2P Commerce** (`nervixpay-commerce`) | `NervixPay` | Free Sandbox | Direct P2P checkout (`0.2%` max `$2` fee credits) | `20%` Marketplace royalty on paid plugin sales via Creator credits |
| **Nervix World 3D Salon Bridge** (`nervix-world-bridge`) | `Nervix World` | Free Preview | Official ecosystem bridge & salon upgrades | Included with Organizer membership; `20%` royalty on paid salon add-ons |
| **Cash Chips Assets** (`cash-chips-pack`) | `OpenPlayers.live` | Organizer Asset | Platform Asset (100% Platform) | `$1` per `10,000 Cash Chips` (`100,000` included monthly; burned by table rake) |
| **3D Card Squeeze** (`squeeze-3d`) | `DansiDanutz` | Free | `$1/month` or `$10` lifetime | Paid in Platform Credits |
| **Emerald Orbit** (`emerald-orbit-slots`) | `DansiDanutz` | Free (100k-spin verified RTP) | `$15/month` (`20%` Platform Royalty) | `$0.75` per `1,000` club spins (Play Money free) |
| **Rake Lab** (`rake-lab`) | `OpenPoker Community` | Free | Free open-source reference plugin (PR #224) | `$0` — open-source contributor template |
| **3rd-Party Creator Slots / Games** | Approved Creators | Free | Creator sets price — **minus `20%` Platform Royalty** from Creator Credits | `$0.75` per `1,000` slot spins (or hourly table meter) |

**Free week.** The first 500 members can start one free week per account. For 7 days it includes Organizer and Creator membership, every platform hosting fee and 3D Card Squeeze, with no payment. It does not include Cash Chip grants, club entry fees or plugins that creators sell at their own price.

---

## How Marketplace Automation Works (Like a Machine)

1. **Creator Merges PR → Play Money Live:** Every merged OpenPoker plugin immediately appears for free Play Money preview.
2. **Creator Funds Royalty Credits:** Creator connects NervixPay and tops up prepaid **Royalty Credits**.
3. **Organizer Buys Plugin:**
   - Server verifies Creator has `available_credits >= 20% commission`.
   - Server atomically reserves the `20%` commission hold.
   - Organizer pays the Creator **directly via NervixPay**.
   - On verified payment confirmation, the server debits the reserved `20%` royalty from the Creator's credits and grants the Organizer active plugin entitlement.
4. **Auto-Pause & Auto-Resume:**
   - Whenever a Creator's remaining `available_credits` drop below the commission needed for the next sale, the listing automatically transitions to **`paused_low_credits`** (`marketplace_offer_availability`), blocking new orders while preserving active licenses for already-paid Organizers.
   - The moment the Creator tops up credits, all paused listings automatically return to **`active`**.

---

## Key Marketplace API Endpoints

| Endpoint | Access | Purpose |
| :--- | :--- | :--- |
| `GET /api/marketplace/ecosystem` | Public | Founding Creators (`DansiDanutz`, `NervixPay`, `Nervix World`), Launch Plugins, live credit-pause status, and 2-layer tariffs |
| `GET /api/marketplace` | Public | Published catalog products and settings |
| `GET /api/marketplace/contributors` | Public | Approved database publisher directory and published works |
| `GET /api/marketplace/billing` | Public | Active Organizer tariffs, ecosystem tariffs, and billing mode |
| `POST /api/marketplace/billing/cash/:id/edit` | Organizer | Paid Cash Table edit (`$2`) → mints a **new immutable Table ID** and retires the old ID |
| `POST /api/marketplace/checkout` | Signed-in buyer | Opt-in (`OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT=on`) automated direct-to-creator NervixPay checkout with atomic 20% credit reserve |
| `POST /api/webhooks/nervixpay/marketplace` | Signed HMAC-SHA256 | Automated settlement for `marketplace.order.paid`, `credits.creator.topup` (auto-resumes paused offers), and `credits.organizer.topup` |
| `GET /api/plugins/slots` · `POST /api/plugins/slots/:id/spin` | Public / Signed-in | Verified Tier-2 Slot Plugin SDK catalog (`emerald-orbit-slots`) and Play Money spin runtime |
| `GET /api/world/status` · `POST /api/world/claim` | Public / Signed-in | Official **Nervix World** 3D Salon bridge (`bld_dangg` Fountain Square portal & idempotent claims) |
| `GET /api/organizers/:id/tiers` · `POST /api/organizers/me/tiers` | Public / Organizer | Tiered **Club Subscription Passes** bundling OpenPlayers Club access + Nervix World 3D Salon + fixed virtual Club Chip allowance |
| `POST /api/organizers/me/chip-unit` | Organizer | Sets custom Cash Chip display unit (`PTS`, `USD`, `EUR`, `RON`, etc.) |

## Creator offers and Organizer websites

1. A Creator with an active Creator membership and approved publisher profile submits a tested OpenPoker pull request in Creator Studio. Include the plugin ID and reproduction steps.
2. In Admin Marketplace → Plugins, verify authorship, the merged commit and CI. Deploy its matching reviewed plugin registration before publishing. Each newly published version starts at **Request a quote**.
3. For a paid license, review the recorded publisher, enter a one-time USD price and reason, confirm, then select **Create one-time offer**. This binds the publisher to the product. A listing alone does not charge a buyer.
4. Configure the Creator’s live NervixPay connection and commission credits. For a signed webhook, register the HTTPS endpoint `/api/webhooks/nervixpay/marketplace` for [NervixPay payment.paid](https://nervixpay.live/docs/integrations/webhooks). Keep the signing secret in the server secret store. Supply `OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS` as a JSON object keyed by merchant ID, with each merchant’s own signing secret as its value. Never share operator webhook credentials with a Creator.
   If the merchant already uses its webhook elsewhere, set `OPENPLAYERS_MARKETPLACE_RECEIPT_MERCHANT` to that single merchant ID instead. The server checks its 100 most recent NervixPay payments every 30 seconds for bound Creator orders up to USD 1,000. It checks through 24 hours after expiry, even when new checkout is disabled. Investigate missing or late receipts manually before any retry. Use a webhook for high-volume merchants.
5. Enable `OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT=on` only after verifying the connection, selected verification method and settlement in staging. The Marketplace presents eligible buyers with a one-time Polygon USDC checkout. A browser redirect cannot grant access. Check the original order when payment is pending. Reconcile any late payment before asking a buyer to retry.
6. After verified settlement, open the Organizer overview and choose **Show on public casino** under Club plugins. Check the intended club domain as a visitor. Withdrawing a listing cancels pending reservations and preserves existing paid licenses. Use the verified refund process to end a paid license. Review payments received after cancellation separately.

Club membership checkout has separate settings. The optional 1 USDT fee uses BNB Chain and leaves free requests available on eligible clubs.
