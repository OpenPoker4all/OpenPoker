# Per-user NervixPay connections

Any permanent signed-in OpenPoker user may connect one NervixPay merchant account. This connection is optional and is never required for free Play Money, ordinary Play Money top-ups, or joining free games.

## Device approval

The server requests the documented NervixPay device flow with a merchant ID, an explicit `test` or `live` choice, the fixed client name `OpenPlayers / OpenPoker`, and only these scopes:

- `payment_links:write` (NervixPay adds `payment_links:read`)
- `payments:read`
- `integrations:verify`

The browser receives only the user code, `https://nervixpay.live/integrations`, expiry, mode, merchant ID and safe status text. The device code and bearer credential never enter browser state. Polling is limited to NervixPay's five-second interval. Live access requires explicit confirmation in NervixPay; test credentials can create only non-payable drafts.

After exchange, the server stores the one-time bearer token before verification so a temporary verification outage is recoverable. It then verifies the exact merchant, requested mode, required scopes, onboarding state, block state and credential expiry. A mismatch is revoked and discarded. Ordinary credentials expire after seven days and require the user to reconnect.

## Automatic renewal

The connection form asks NervixPay for a renewable approval unless the user clears that choice. NervixPay shows its own separate consent for unattended renewal. The server creates the access key and refresh secret, stores them encrypted in `nervixpay_renewals`, and sends only their SHA-256 hashes.

From four days before expiry the server checks every five minutes and swaps the key with `POST /api/agent/renew`. The successor key is saved before the request, so a crash or lost reply repeats the same request. A temporary failure is retried after ten minutes and a refusal after six hours; the current key keeps working until it expires. A connection that NervixPay reports as revoked is closed. NervixPay ends every renewable connection 90 days after its approval, and the owner must disconnect and approve again.

Disconnect deletes the renewal secrets at once and revokes the whole credential family, including a successor whose reply was lost. Revocations that could not be delivered are retried every five minutes. If the access key had already expired, NervixPay cannot accept its revocation; the connection can no longer be used from here, but it may stay listed in NervixPay Agents until it is removed there.

## Club entry

Paid club entry and the optional verified membership use the connection of the approved Club Entry publisher's owner (`DANGG_CLUB_ENTRY_PUBLISHER_ID`) when it belongs to `NERVIXPAY_CLUB_MERCHANT_ID`. `NERVIXPAY_CLUB_TOKEN` is the operator's own fallback whenever that connection is missing, disconnected or refused by NervixPay; remove it to make the owner's Disconnect stop club payments. Through the owner's connection, the payment link for a club's price is created at the first checkout and reused; nobody needs to list it. The merchant needs a verified BNB receiving wallet (Polygon is added when it has one too). One club can open five new prices in 30 days, and when NervixPay refuses a link, clubs without one stop offering paid entry for ten minutes and the server log says why. A link in `DANGG_VERIFIED_CLUB_LINKS` still wins for its price, and an unreadable setting or invalid link closes paid entry. With only the environment token, each price needs a link there.

### Refunding a club entry

NervixPay cannot send money back. In **Admin → NervixPay → Orders & Reviews**, open **Refund…** on a settled club order, send the shown amount from the merchant's own wallet, then record the refund transaction. The order shows as refunded, the player loses that club's access unless another payment made since that access began still stands, a club subscription is running, or the access was given without a payment, the creator share leaves the earnings totals, an unused coupon from the same payment is voided, and the organizer's unspent fee credit is taken back. Credit the organizer already used stays used and is shown. Bonus chips granted by entries from before fee credit are kept and shown. If the player spends the coupon after the money was sent, the difference is shown as overpaid, so record the refund right after sending it. The one-time first-paid-player reward is kept. Payment history is never changed, a refund cannot be undone, and one transaction can refund only one order. Entries paid by coupon have no money to send back. Payments that arrived too late or for an existing member stay in the review list and are resolved there.

## Encryption and operations

Set `NERVIXPAY_CONNECTION_KEY` to exactly 32 random bytes encoded as base64. Back it up in the operator's secret manager: losing it makes saved credentials unreadable. Rotate it only with a migration that decrypts every row under the old key and re-encrypts under the new key; changing the environment value alone disconnects users.

AES-256-GCM protects device codes and bearer tokens with per-value random nonces and account-bound authenticated data. Database rows contain ciphertext, tags and non-secret metadata only. Never log request bodies, provider authorization headers or decrypted values, and ensure database backups are encrypted independently.

Disconnect disables the local connection before contacting NervixPay. If remote revocation cannot be confirmed, the row stays locally disabled with encrypted material retained only so a later Disconnect retry can revoke it. A token issued after its attempt was disconnected or replaced goes into a separate encrypted revocation queue; it never overwrites the newer connection and Disconnect retries the queue. If ciphertext cannot be opened, preserve it for recovery with the correct key or manual revocation in NervixPay Agents rather than deleting the only revocation evidence. An explicit disabled row must suppress any legacy environment-configured fallback for that user.

Source contract verified against `DansiDanutz/NervixPay` commit `d3f194f2e882db7e8a2a1c393910bd087fc71eab`: `docs/integrations.md`, `lib/agent-auth-core.ts`, `app/api/agent/device/{request,token,approve}/route.ts`, and `app/api/v1/{verify,credential}/route.ts`.
