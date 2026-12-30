// SPDX-License-Identifier: AGPL-3.0-only
// Players play free by default: a club cannot sell or lend its Cash Chips for money, and players cannot
// cash them out. An operator who is licensed to do so can set GGPOKER_PLAYER_CHIP_SALES=on.
// What was agreed before the switch went off can still be paid, returned or cancelled.
export function playerChipSales(env = process.env) {
  const value = env.GGPOKER_PLAYER_CHIP_SALES || 'off';
  if (!['off', 'on'].includes(value)) throw new Error('GGPOKER_PLAYER_CHIP_SALES must be off or on');
  return value === 'on';
}

const REFUSED = {
  sale: 'Cash Chips are not sold to players here. Send them from your stack instead.',
  loan: 'Session credit is not offered here. Cash Chips can be sent for free.',
  cashOut: 'Cash Chips cannot be exchanged for money here.',
  pass: 'A paid club pass cannot include Cash Chips here. Set the included chips to 0.',
};

export function refusePlayerChipSale(kind) {
  throw Object.assign(new Error(REFUSED[kind]), { status: 409, code: 'player_chip_sales_off' });
}
