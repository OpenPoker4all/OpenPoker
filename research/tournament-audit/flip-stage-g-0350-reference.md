# PLAYGG Stage G table 3 — 1 December 2026, 03:50 EET

Phone: Samsung SM-S926B, PLAYGG RO, spectator only. Mac account not opened;
no reference purchase, registration, discard or wager submitted. Samsung Game
Booster's idle touch lock was cleared by going Home and resuming the same app.

Four saved native hands were inspected after the final live heads-up runout:
TM6731001586, TM6731001593, TM6731001596, TM6731001600.
Clockwise seat keys: 0 Bozhang_782, 1 Masakari2022, 2 xspell,
3 MisterEP2001, 4 Law_1811, 5 vinacho, 6 CTlucky999.

| Hand | Contested chips | Uncalled return | Surviving stacks |
| --- | ---: | --- | --- |
| 1586 | 28,000 | none | 0:14,000; 2:7,500; 3:6,500 |
| 1593 | 21,500 | 0:6,500 | 0:6,500; 2:11,750; 3:9,750 |
| 1596 | 26,000 | 2:2,000 | 2:15,000; 3:13,000 |
| 1600 | 26,000 | 2:2,000 | 2:28,000 |

Every board recipient and amount, surviving stack, contested pot and return
matches the DanGG resolver. Dealer seats progress 2 → 3 → 0 → 2. Opening
forced pots are 475, 375, 375 and 350; heads-up dealer is the small blind.
The final one-board runout is Kd Qc 4h 8h 2h, Qs Jc beats 4d 3d.
The live qualifier screen explicitly shows xspell with 28,000 chips.

Opening stacks 5,000/5,000/5,000/2,000/1,000/5,000/5,000 are reconstructed
from the native actions and side-pot eligibility, not independently captured
purchase receipts. Later stacks and recipient awards are directly displayed.
This sample supports settlement/button movement, not the initial dealer-selection
algorithm, arbitrary payout ladders, or complete tournament/account parity.
Live equity percentages, discarded-card display and qualification waiting text
are further presentation details to compare; the 18-second DanGG hold remains
an approximation of the native sequence.

REA final saved-hand evidence:
ev_cb48b091de2af989d9e1226e624a7def7075ed5588f1c448ea424192ff8fbcb7;
PNG SHA-256 c0be5a46fe7bb96d8dcbf67786d7a0071bc960aae8b22eb87ee9e5f537d93b7a.
REA live-turn evidence:
ev_7f2d286021992566043c4c46066c4cba295646a3447fdba7e593cd3469e441c3;
PNG SHA-256 b6ab84f07ab128ad1c48249ffd1f9fc4cc9984bc1142101e6513be5acffc09f0.
Raw recording metadata and phone screenshot paths are retained in the private
working evidence directory under cycle0405-g-recording.json.

CI regression: app/server/flip-pot.test.js. It replays all four hands in order,
checks each board award and every uncalled return, and conserves 28,000 chips
through the final qualifier. It does not substitute a bot game for source evidence.
