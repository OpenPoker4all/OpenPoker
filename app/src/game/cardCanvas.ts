// The drawn poker cards on a canvas, for the peel. Same shapes and positions as components/CardArt.tsx.
import { cornerOf, isPipDown, pipsOf, SUIT_SHAPES } from '../casino/logic/cardFace.ts';
import { cardLookOf, type CardLook } from '../components/cardFronts.ts';

const SANS = 'Arial, Helvetica, sans-serif';
const COURT = Object.freeze({ paper: '#f8efd9', edge: '#c9a04e' });
/** The corner index of a peeled card: the suit under the rank, both centred here. */
const PEEL = Object.freeze({ x: 22, baseline: 42, size: 45, width: 32, suitY: 57, suitSize: 25 });

/** The look of this card in the design and colours the player picked. */
export function peelLook(card: string): CardLook {
  let front = 'official';
  let fourColor = false;
  try {
    front = localStorage.getItem('ggpoker.cardFront') || front;
    fourColor = localStorage.getItem('ggpoker.fourcolor') === '1';
  } catch { /* storage off: the default design */ }
  return cardLookOf(card[1], front, fourColor);
}

function drawSuit(ctx: CanvasRenderingContext2D, suit: string, x: number, y: number, size: number, down = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  if (down) ctx.rotate(Math.PI);
  ctx.translate(-12, -12);
  ctx.fill(new Path2D(SUIT_SHAPES[suit]));
  ctx.restore();
}

/** Text no wider than `max`; only the 10 ever needs narrowing. */
function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, align: CanvasTextAlign, max?: number) {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y, max);
}

export function drawPeelIndex(ctx: CanvasRenderingContext2D, card: string, look: CardLook) {
  ctx.fillStyle = look.mark;
  drawText(ctx, cornerOf(card[0]), PEEL.x, PEEL.baseline, `800 ${PEEL.size}px ${SANS}`, 'center', PEEL.width);
  drawSuit(ctx, card[1], PEEL.x, PEEL.suitY, PEEL.suitSize);
}

function drawPips(ctx: CanvasRenderingContext2D, rank: string, suit: string) {
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COURT.edge;
  if (rank === 'A') {
    ctx.beginPath();
    ctx.arc(62, 88, 30, 0, Math.PI * 2);
    ctx.stroke();
    drawSuit(ctx, suit, 62, 88, 38);
    return;
  }
  if ('JQK'.includes(rank)) {
    const ink = ctx.fillStyle;
    ctx.beginPath();
    ctx.roundRect(43, 10, 49, 120, 5);
    ctx.fillStyle = COURT.paper;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink;
    drawText(ctx, rank, 67.5, 72, "700 46px Georgia, 'Times New Roman', serif", 'center');
    drawSuit(ctx, suit, 67.5, 99, 30);
    return;
  }
  for (const pip of pipsOf(rank)) drawSuit(ctx, suit, 66 + (pip.x - 50) * 1.25, 70 + (pip.y - 70) * 1.2, 20, isPipDown(pip));
}

/** A whole card face in a 100 by 140 space. */
export function drawCardFace(ctx: CanvasRenderingContext2D, card: string, look = peelLook(card)) {
  const [rank, suit] = card;
  ctx.fillStyle = look.paper;
  ctx.fillRect(0, 0, 100, 140);
  ctx.fillStyle = look.mark;
  ctx.save(); // half the table size: the lifted corner has room for the rank and its suit
  ctx.translate(4, 4);
  ctx.scale(.5, .5);
  drawText(ctx, cornerOf(rank), 19, 34, `800 43px ${SANS}`, 'center', 40);
  drawSuit(ctx, suit, 19, 54, 27);
  ctx.restore();
  if (look.layout === 'simple') drawSuit(ctx, suit, 67, 107, 52);
  if (look.layout === 'pips') drawPips(ctx, rank, suit);
  if (look.layout === 'filled') drawText(ctx, cornerOf(rank), 93, 128, `800 62px ${SANS}`, 'right', 62);
}
