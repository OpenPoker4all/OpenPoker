# Marketplace guide

The [marketplace](https://openplayers.live/marketplace) is where creators' work meets organizers'
clubs. Creators submit games and tools, the OpenPlayers team reviews them, and organizers choose
what to add. Anyone can browse it without an account.

![Marketplace catalog with categories, search, and cards for cash table, card squeeze and tournament tools](images/marketplace.webp)

## Who does what

| Role | What they do | Guide |
| --- | --- | --- |
| **Creator** | Builds a plugin, tests it and submits it for review | [Creator guide](FOR-CREATORS.md) |
| **Organizer** | Chooses plugins and services for a club | [Organizer guide](FOR-ORGANIZERS.md) |
| **OpenPlayers** | Reviews each version, publishes listings and runs the service | [Operator reference](MARKETPLACE.md) |

## What you can find

| Category | Examples |
| --- | --- |
| Organizer tools | Cash Games Manager, Tournaments Manager, Spin & Go Manager |
| Customization | 3D Card Squeeze: free in Play Money, $1 a month or $10 for life on paid tables |
| Extensions | Free Play Money games such as Blackjack and Roulette, and the open-source Rake Lab |
| Hosting | Managed club hosting, marked *coming soon* |

Each listing shows its creator, price and availability. **Request a quote** means there is no fixed
price yet. Sending a request does not charge you.

## Founding creators

| Creator | Work |
| --- | --- |
| **DansiDanutz** | The OpenPoker engine, Cash Games, Tournaments and Spin & Go managers, 3D Card Squeeze, Emerald Orbit slots, Club Entry |
| **NervixPay** | Direct wallet-to-wallet payments between buyers and sellers |
| **Nervix World** | A bridge from a club to a 3D salon in Nervix World |

## From idea to club

1. **Build.** A creator develops a plugin locally with Play Money.
2. **Review.** It goes through a public pull request, automated checks and a review of the exact
   version submitted.
3. **Publish.** Once that version is live, the team publishes a free listing.
4. **Price, optionally.** A paid offer is a separate step that the team confirms with a set price
   and owner.
5. **Use.** An organizer adds the plugin and chooses whether to show it on the club page.

## How a paid sale works

- The organizer pays the creator directly through NervixPay. OpenPlayers does not hold the money.
- OpenPlayers takes a 20% commission from credits the creator has prepaid. On a $25 sale that is
  $5, leaving the creator $20 before payment-provider fees.
- Access starts only after the payment has been verified.
- If a creator's prepaid credits cannot cover the commission, new sales pause. Organizers who have
  already paid keep their access.

Online checkout is optional and off by default. Where it is off, the team records each sale after
checking the payment. A listing never guarantees sales or income.

## For developers and operators

These public endpoints need no account:

| Endpoint | Returns |
| --- | --- |
| `GET /api/marketplace` | Published listings |
| `GET /api/marketplace/contributors` | Approved creators and their published work |
| `GET /api/marketplace/ecosystem` | Founding creators, launch plugins and listed prices |
| `GET /api/marketplace/billing` | Organizer prices and billing mode |

The price list also contains a per-table Spin & Go fee and a slot-spin fee. The server does not
charge either one today.

### Turn on online checkout

1. Publish the plugin's reviewed version. In **Admin → Marketplace → Plugins**, enter a one-time
   USD price and reason, confirm, and select **Create one-time offer**.
2. Set up the creator's live NervixPay connection and commission credits.
3. Choose how payments are verified:
   - **Webhook (recommended for busy merchants).** Register the HTTPS endpoint
     `/api/webhooks/nervixpay/marketplace` for
     [NervixPay `payment.paid`](https://nervixpay.live/docs/integrations/webhooks). Set
     `OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS` to a JSON object that maps each merchant ID to its
     own signing secret, and keep it in the server's secret store. Never share operator webhook
     credentials with a creator.
   - **Receipt checks.** If the merchant already uses its webhook elsewhere, set
     `OPENPLAYERS_MARKETPLACE_RECEIPT_MERCHANT` to that single merchant ID. Every 30 seconds the
     server checks its 100 most recent payments for creator orders up to $1,000, until 24 hours
     after an order expires. This continues even when new checkout is off.
4. Test the connection and settlement in staging, then set
   `OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT=on`. Buyers see a one-time Polygon USDC checkout.

Returning from checkout never grants access. If a payment is pending or late, check the original
order before asking the buyer to pay again. Withdrawing a listing cancels pending reservations and
keeps licenses already paid for; use the verified refund process to end a paid license.

See the [marketplace reference](MARKETPLACE.md) for administration, data and access rules, and
[licensing](LICENSING.md) for how the AGPL applies to plugins.
