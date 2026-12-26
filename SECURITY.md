# Security policy

## Reporting a vulnerability

Please do not describe a vulnerability in a public issue, pull request or discussion.

1. Use [private vulnerability reporting](https://github.com/OpenPoker4all/OpenPoker/security/advisories/new)
   on GitHub.
2. If that page is unavailable, write to support@openplayers.live with the subject "Security report"
   and ask for a private channel. Leave the details out of the first message.

Include the affected version or commit, the steps to reproduce it, and what an attacker could gain.
Remove real passwords, tokens and personal data from anything you send.

## What to report

Reports about these areas matter most:

- seeing another player's cards, or predicting or influencing a deal, spin or payout
- creating, moving or losing chips, credits or Diamonds outside the ledger rules
- signing in as someone else, or gaining organizer, support or administrator access
- reading another account's or club's private data
- running code on the server or in another user's browser

Missing features, game balance and bots playing badly are ordinary
[issues](https://github.com/OpenPoker4all/OpenPoker/issues/new/choose).

## Testing safely

Test on your own copy. `node openpoker.mjs sandbox` starts the full app with temporary Play Money
data. On OpenPlayers.live, use only accounts you own, and do not disrupt the service, access other
people's data or run automated scans.

## Supported versions

Fixes land on `main`, which OpenPlayers.live is built from. Older releases do not receive separate
fixes, so operators should update to a current version. See [releases](docs/RELEASE.md).
