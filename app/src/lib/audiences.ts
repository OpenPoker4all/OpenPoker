// SPDX-License-Identifier: AGPL-3.0-only
/** Who a promotion or a message is for, as the admin forms name it. The server's list is in campaign-rules.js. */
import type { Audience } from './campaigns-api';

export const AUDIENCES: [Audience, string][] = [['everyone', 'Everyone'], ['new', 'New players'], ['returning', 'Players who stopped playing'], ['active', 'Active players'], ['players', 'Listed players']];
export const DAYS_LABEL: Partial<Record<Audience, string>> = { new: 'Account made within this many days before the start, or later', returning: 'No hand for this many days before the start', active: 'Played within this many days before the start' };
export const audienceName = (audience: Audience): string => AUDIENCES.find(([key]) => key === audience)?.[1] ?? audience;
