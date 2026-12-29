# Original casino tile art

The Casino tab tiles in `app/public/assets/ui/casino-games/` are original artwork.
The project owner generated them with ChatGPT (owner's subscription) on 2026-11-29 to raise the tiles to premium quality.
They contain no third-party logos, text, characters or screenshots.
Game names stay live text in the UI.

The source PNGs are 1536x1024. They were converted with `cwebp -q 86 -m 6 -resize 1200 800`.
Every prompt shared one brief:

- subject on the right
- dark, empty left 40% for the label
- purple, black and gold palette with one accent per game
- no text, no people

| File | Subject (accent) |
| --- | --- |
| `casino-roulette.webp` | Gold and ruby roulette wheel with chip stacks (red) |
| `casino-blackjack.webp` | Ace of spades and king of hearts floating over a green felt rail with chips (emerald) |
| `casino-baccarat.webp` | Four cards on a jewelled purple pedestal with sapphire chips (blue) |
| `casino-sicbo.webp` | Three red dice tumbling from an engraved gold shaker (ruby) |
| `casino-dragontiger.webp` | Gold dragon facing a tiger over two cards (green and gold) |
| `casino-crash.webp` | Gold rocket climbing on a cyan trail (cyan) |
| `casino-slots.webp` | Jewelled gold slot machine showing 777 with gem coins (magenta) |
| `casino-holdem.webp` | Fanned royal cards over gold and black chip stacks (gold) |

`tools/original-assets/casino-tiles.mjs` generated the earlier geometric tiles. It is superseded and must not be re-run over this art.

## In-game art, December 2026

The project owner's ChatGPT subscription generated the game art on 2026-12-27.
It contains no third-party logos, characters or screenshots.

| Files | Content |
| --- | --- |
| `app/public/assets/slots/<game>/cover.webp`, `scene.webp` | The tile and the background of each slot |
| `app/public/assets/slots/<game>/<symbol>.webp` | Eight symbols for each slot, cut out on transparency |
| `app/public/assets/ui/casino-games/props/` | Rocket, dragon, tiger, shoe, dice cup, coin, explosion, crown and two scenes |

`tools/original-assets/casino-art.py` cuts, trims and compresses the source PNGs.

## Casino sounds

The files in `app/public/assets/sounds/casino/` are synthesized by `tools/original-assets/casino-sounds.mjs`.
They use no samples, recordings or voices.
