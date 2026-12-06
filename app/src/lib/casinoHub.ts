// Casino hub counts and slot wording, taken from the real slot catalogue so the page never
// says "Six slots" over a section that reads "1 game".

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

/** "Six" for 6, "14" past twelve. */
export function numberWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** Games behind a list of hub cards: the Slots card stands for every slot in the catalogue. */
export function hubGameCount(keys: readonly string[], slotCount: number | null): number {
  return keys.reduce((sum, key) => sum + (key === 'slots' ? Math.max(slotCount ?? 1, 1) : 1), 0);
}

/** "1 game" / "14 games". */
export function gamesLabel(n: number): string {
  return `${n} ${n === 1 ? 'game' : 'games'}`;
}

/** The Slots card line and hero headline for the catalogue size; neutral until it loads. */
export function slotsWording(slotCount: number | null): { readonly desc: string; readonly title: string } {
  if (!slotCount) return { desc: 'OpenPlayers Originals', title: 'Original slots. One floor.' };
  const word = numberWord(slotCount);
  return slotCount === 1
    ? { desc: 'One OpenPlayers Original', title: 'One slot. One floor.' }
    : { desc: `${word} OpenPlayers Originals`, title: `${word} slots. One floor.` };
}
