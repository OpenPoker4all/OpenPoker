# Testing NervixPay payments

The payment scenarios start a real OpenPoker server with throwaway data and a simulated NervixPay on the same
computer. They need no account, key or internet connection, and no money can move.

## Run them

```bash
cd app
pnpm install --frozen-lockfile
node --test server/nervixpay-scenarios.test.js   # every scenario
node --test --test-name-pattern="^late" server/nervixpay-scenarios.test.js   # one group
```

They are also part of `pnpm test`. The groups are normal, twice, order, late, underpaid, overpaid, wrong coin,
signature, unknown reference, service down or slow, lost reply, two administrators, refund and restart.

## How it works

| File in `app/tools/nervixpay-sim` | Purpose |
| --- | --- |
| `service.mjs` | The simulated service: payment links, payments, signed notices, and ways to break it |
| `offline-guard.mjs` | Loaded before the server. Sends NervixPay requests to the simulator and refuses every other outside connection |
| `kit.mjs` | Starts the server with a club, a creator with one product and two administrators |

A new scenario is a few lines: open a checkout, pay it with the change you want to test, then check what OpenPoker
recorded. Payment settings on your own computer are cleared before the test server starts.

## What it cannot show

The simulator follows NervixPay's written guide. It cannot prove that the real service sends the same thing, that a
notice reaches a public address, or that a coin really arrives.

## Signed notices

`POST /api/webhooks/nervixpay/marketplace` accepts `X-NervixPay-Signature: t=<seconds>,v1=<hex>,v2=<hex>`.

- `v1` is the HMAC-SHA256 of `<t>.<body>`.
- `v2` is the HMAC-SHA256 of `<t>.<event>.<delivery>.<body>`, using the `X-NervixPay-Event` and `X-NervixPay-Delivery`
  headers. A proxy in front of OpenPoker must pass both on.
- Each of the two that is present must be correct, at least one is required, and `t` may be at most five minutes off.
- The older form with only `v1` still works.

## Using a real test mode later

`offline-guard.mjs` can send the requests to a test service instead of the simulator:

| Variable | Meaning |
| --- | --- |
| `NERVIXPAY_SIM_ORIGIN` | Address of the service that answers instead of NervixPay |
| `NERVIXPAY_SIM_TEST_MODE=on` | The service has a test mode: only credentials marked `test` are used |
| `NERVIXPAY_SIM_POLL_MS`, `NERVIXPAY_SIM_WAIT_MS` | How often payments are checked, and how long to wait for an answer |
| `NERVIXPAY_SIM_REFUSED` | File that lists the refused connections |

Test mode shows test payments to OpenPoker as if they were real, so use it only with a throwaway database.
Never load this file on a live server.
