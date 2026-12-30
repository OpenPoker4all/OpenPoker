# OpenPlayers network release checks

A new self-service Organizer subscription creates a club with free requests and a unique casino URL. Existing configured prices survive renewal. A club profile enforces approved membership at private Cash Chip tables. Before rollout, identify legacy organizers who have private tables without a profile and plan their transition before they renew.

An Organizer can select **Club overview → Show on public casino** for a currently available Marketplace product they have access to. This publishes its listing. It does not install code, activate billing or grant players a license. New access after revocation requires a new selection.

## Optional membership

Free approval works without payment configuration. Keep the optional checkout off unless the operator has approved paid admission, its terms and its recipient. Use the existing club merchant, token and approved Club Entry publisher configuration. Set `DANGG_FREE_CLUB_USDT_LINK` only to a dedicated live NervixPay embed link ID with a fixed 1 USDC price on Polygon. The setting keeps its old name. An older link that also lists 1 USDT on BNB Chain still works, but checkout asks for USDC on Polygon. Never put credentials into Git. Existing paid-only club links remain separate.

Confirm that a signed-in nonmember sees both choices on a free club. Verify the free request can be approved independently. On a disposable provider fixture, check that a redirect alone grants nothing, wrong-asset receipts fail, a matching receipt admits once and a declined or already-approved application routes a late payment to refund review. This fee does not buy chips or establish cash eligibility.

## Release and rollback

Use the approved public release workflow with a verified database backup. Confirm tenant DNS and TLS, direct casino links, directory access, guest seating, tournament registration, demo spins and the commission example on desktop and a physical phone. Confirm that online counts reflect measured presence.

To stop new optional checkouts, unset the dedicated link and restart using the existing supervisor. Keep verification and refund handling available for outstanding orders. The ledger adds nullable expected-asset columns. Older code uses positional inserts and cannot safely write this migrated ledger. Roll back using a compatible build or a rehearsed database recovery with reconciliation of all post-backup orders. Never overwrite live payments with an older snapshot.
