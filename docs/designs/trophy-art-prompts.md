# Trophy Store art (generate in ChatGPT)

The Trophy Store and the trophy leaderboard draw each trophy as a small flat cup in code
(`TrophyCup`). Each prompt below makes one glossy 3D trophy. The 14 trophies climb from plain metal
to jewels to crowns, so a more valuable trophy must look more valuable at a glance, even at 84 px.

**Size for all 14: square 1024×1024.** The trophy stands upright in the centre and fills about 80%
of the height. Every trophy must have a different silhouette, so they can be told apart when small.

Shared ending (paste at the end of every prompt):

> Single trophy only, centred, upright, front three-quarter view, standing on its own base, filling
> about 80% of the image height. Plain dark navy-to-black radial background with a soft glow behind
> the trophy and a faint reflection under it. Octane-style 3D render, glossy materials, rim light,
> studio lighting, ultra detailed, premium mobile game reward look. No text, no letters, no numbers,
> no logos, no watermark, no people, no hands.

## 1. Classic Trophy → `trophy-classic.png`

A simple polished bronze two-handled cup on a short black stone base, clean and modest, warm copper
highlights. The entry-level trophy: no gems, no ornament.

## 2. Special Trophy → `trophy-special.png`

A brushed bronze cup with a slim neck and one small red enamel spade emblem on the front, on a
two-step dark wood base with a thin bronze band. Slightly taller than the Classic.

## 3. Silver Trophy → `trophy-silver.png`

A tall mirror-polished silver cup with elegant curved handles and engraved card-suit patterns around
the bowl, on a black marble base. Cool white and blue reflections.

## 4. Gold Trophy → `trophy-gold.png`

A gleaming solid gold cup with wide sweeping handles and a lid topped by a small gold poker chip,
on a black marble base with a gold rim. Rich warm gold light.

## 5. Emerald Trophy → `trophy-emerald.png`

A gold goblet-shaped trophy with a large faceted emerald set in the front of the bowl and smaller
emeralds around the rim, on a deep green malachite base. Green glints of light.

## 6. Sapphire Trophy → `trophy-sapphire.png`

A white-gold star-shaped trophy rising from a slender stem, a big deep-blue sapphire at its heart,
on a dark blue crystal base. Cool sapphire glow and sparkles.

## 7. Ruby Trophy → `trophy-ruby.png`

A rose-gold trophy shaped like a tall flame, its tip holding a large glowing ruby cut like a heart
suit, on a black obsidian base. Deep red glow, warm sparks.

## 8. Platinum Trophy → `trophy-platinum.png`

A sleek modern platinum trophy: a tall twisted spiral column ending in a polished platinum poker
chip, on a brushed steel base. Minimal, luxurious, silver-white light.

## 9. Diamond Trophy → `trophy-diamond.png`

A trophy carved entirely from clear crystal in the shape of a giant brilliant-cut diamond resting on
a platinum stand, light splitting into rainbow sparkles. Icy white and pale blue.

## 10. Royal Flush Trophy → `trophy-royal-flush.png`

A gold trophy holding a fanned royal flush of five glossy enamel playing cards (ten to ace of
spades, shown by suit symbols only, no letters or numbers on the cards), each card edged in gold, on
a royal purple velvet base with gold trim.

## 11. Champion Trophy → `trophy-champion.png`

A tall heavy gold championship cup like a sports final trophy, huge handles, a band of mixed gems
(ruby, sapphire, emerald) around the bowl, on a three-tier black and gold base. Spotlight from above.

## 12. Legend Trophy → `trophy-legend.png`

A majestic gold trophy: a jewelled cup held between two great golden wings that rise high above
it, on a white marble plinth. Heavenly golden light rays.

## 13. Crown Trophy → `trophy-crown.png`

A grand jewelled royal crown in gold, set with rubies, sapphires, emeralds and pearls, resting on a
red velvet cushion on a gold pedestal. Regal deep red and gold light.

## 14. DanGG Grand Trophy → `trophy-grand.png`

The ultimate trophy: a towering ornate cup of gold and platinum crowned with a small jewelled crown,
set with diamonds and every gem colour, a glowing turquoise ocean wave and a friendly whale tail
sculpted into the stem, on a stepped black-and-gold base. Radiant light, floating gold sparkles.

---

When the images arrive they ship as `app/public/assets/trophies/<id>.webp` (512×512), where `<id>` is
the trophy id in `app/server/trophies.js` (for example `royal-flush`), and replace `TrophyCup` in the
Trophy Store and the leaderboard.
