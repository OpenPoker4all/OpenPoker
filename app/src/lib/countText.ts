import { appLocale } from './appLocale.ts';

/** "1 vote", "2 votes", "1,200 members". */
export const countText = (count: number, noun: string) => `${count.toLocaleString(appLocale())} ${noun}${count === 1 ? '' : 's'}`;
