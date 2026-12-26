# Platform overview

**OpenPoker** is the open-source software. **[OpenPlayers.live](https://openplayers.live)** is the
official service that runs it, with clubs and a marketplace on top.

| | OpenPoker | OpenPlayers.live |
| --- | --- | --- |
| **What it is** | Source code you can run, change and host | A hosted website and app |
| **Includes** | Poker, tournaments, casino games, club tools, plugin support | The same software, plus the official marketplace and support |
| **Cost** | Free, under [AGPL-3.0-only](../LICENSE) | Free to play. Hosting a club is paid |

## How it fits together

```mermaid
flowchart LR
  C["<b>Creators</b><br>build games and tools"] -->|submit a plugin| M["<b>Marketplace</b><br>reviews and lists it"]
  M -->|add it to a club| O["<b>Organizers</b><br>run the clubs"]
  O -->|host private games| P["<b>Players</b><br>join and play"]
```

- **Players** play free with Play Money and can join clubs. See the
  [player guide](FOR-PLAYERS.md).
- **Organizers** run a club with its own page, members, games and chips. See the
  [organizer guide](FOR-ORGANIZERS.md).
- **Creators** build plugins and can sell them to organizers. See the
  [creator guide](FOR-CREATORS.md).
- **The marketplace** is where creators' work is reviewed, listed and requested. See the
  [marketplace guide](MARKETPLACE-GUIDE.md).

## Four separate balances

Each balance has one job, and none of them converts into another.

| Balance | Who has it | What it is for |
| --- | --- | --- |
| **Play Money** | Every player | Free play. It has no value |
| **Cash Chips** | Members of one club | Games in that club only. They cannot be redeemed on OpenPlayers.live |
| **Service credits** | Organizers | Membership and hosting fees, prepaid in US dollars |
| **Commission credits** | Creators | The 20% commission on paid plugin sales, prepaid in US dollars |

## Who pays for what

- **Players** pay nothing for public games. A club may charge its own entry fee.
- **Organizers** pay OpenPlayers for membership and hosting. The current prices are in the
  [organizer guide](FOR-ORGANIZERS.md#what-it-costs).
- **Organizers pay creators directly** for paid plugins, through NervixPay. OpenPlayers does not
  hold that money and takes its commission from the creator's prepaid credits.

The [business model](BUSINESS.md) explains this in more detail.

## What OpenPlayers does not do

- It does not pay out players or hold money for real-money play.
- It does not carry out or guarantee payments between organizers and players.
- It does not give creators shares, votes or a guaranteed income. They are independent publishers.

## Related services

- **NervixPay** handles direct wallet-to-wallet payments.
- **Nervix World** is a 3D city where a club can have its own salon. Connecting one is optional.
