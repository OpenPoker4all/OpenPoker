# Organizer workspace

Every signed-in registered player can open **Organizer**. An active membership
is required for organizer services; browsing the workspace does not purchase one.
Guests see a sign-in prompt.

| Section | What the organizer can do |
| --- | --- |
| Overview | Follow the prominent Start Here checklist, see progress and open the next required control. |
| Guide | Read the longer first-game explanation and understand service credits, Organizer Cash Chips, Play Money, tickets, rake and prepaid hours. |
| Transfers | Use the existing organizer-scoped wallets, Cash Chip transfers, ticket transfers and any cash-out requests made before they were closed. Drafts survive section changes. |
| Payments | Open configured service-credit top-ups, read receipt-verification instructions and inspect the service-credit ledger. |
| Membership | Check membership, expiry and balance; explicitly activate or renew and navigate to club/game management. |
| Games | Choose free testing or paid hosting before setup, review authoritative charges, and manage games, schedules, cash sessions and permitted rake settings. |
| Members | Edit the public poker club, set its existing entry policy, share its link and approve/reject pending member requests. |

The selected section is stored in the URL, for example
`#/organiser?tab=my-tables`. Unknown sections fall back to Overview.
A public club link uses `#/organizers?club=<owner ID>`.

## Payment and chip boundaries

Service credits pay platform fees. Organizer Cash Chips are separate wallets for
each organizer; Play Money is separate again. The workspace reuses the existing
server validation, permissions and idempotency keys. It does not create a new
payment or settlement implementation.

NervixPay service-credit funding remains operator-verified. Returning from a
checkout never credits an account. Players cannot buy Cash Chips or cash them out unless
the operator sets `GGPOKER_PLAYER_CHIP_SALES=on`. Disabled or unconfigured payment services are
identified in the interface. Club profile changes and member approval do not
transfer chips or purchase tickets.

“My Casino” currently means the organizer's poker club. Slots, roulette, merchant
onboarding, automatic player withdrawals and new casino games are outside this
release. Paid club entry is off unless the operator sets `GGPOKER_PAID_CLUB_ENTRY=on`,
and it still requires server configuration and verified payment.

## Free test lifecycle and cleanup

The host dialog makes **Free Play Money test** and **Paid Organizer hosting** an
explicit choice. A newly created free cash test opens watch-only, so merely creating
it does not seat the creator account or seed practice bots. If a person later takes a
seat, the normal practice-bot fill may add synthetic bot seats.

Games lists every funded seat and stack. **Resolve funded seats** is available only
for free Play Money cash tests. It first rejects without mutation if a hand is active or
another human remains seated; other players must leave and cash out themselves. After
explicit confirmation it returns the organizer's remaining stack, reports and removes
synthetic bot chips (which have no wallet), and keeps the table configuration until the
organizer separately deletes it. Paid, Organizer Cash Chip, Spin and tournament tables
cannot use this shortcut; their existing settlement and reconciliation controls remain
authoritative. No setup, prepaid-hour or rescheduling fee is silently refunded.

## Verification

Run from `app/`:

```sh
node tools/organizer-workspace-browser-smoke.mjs
```

The test starts the existing disposable sandbox. It covers the six sections at
1280, 390 and 320 pixels, URL persistence, transfer draft preservation, club profile
saving, free membership approval, public club deep links and the guest gate. It
checks that browsing and club management leave service credits and their ledger
unchanged. Its active membership is inserted only into the disposable database;
no real checkout, production account or payment provider is used.

Screenshots and the JSON result are written to `artifacts/organizer-workspace/`
(or `ARTIFACTS_DIR`). Existing organizer billing/chip tests remain responsible for
financial settlement and authorization regressions. A physical-phone check and
production deployment are separate release steps.
