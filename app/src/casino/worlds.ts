// The look of each casino room: scene, colours, atmosphere and music.
import type { World } from './audio/casinoSound';
import type { Ambience } from './fx/FxCanvas';

export type WorldLook = Readonly<{ scene: string; accent: string; deep: string; glow: string; ambience: Ambience; words: readonly [string, string, string, string] }>;

const PROPS = '/assets/ui/casino-games/props';
const slotScene = (id: string) => `/assets/slots/${id}/scene.webp`;

/** `words`: what the banner says for a win, a great win, a big win and a mega win. */
export const WORLDS: Readonly<Record<World, WorldLook>> = Object.freeze({
  olympus: { scene: slotScene('olympus-gold'), accent: '#ffce5c', deep: '#1b1440', glow: '#7c6bff', ambience: { kind: 'dust', perSecond: 5, from: 'anywhere' }, words: ['Blessed!', 'Divine win!', 'Thunderous win!', 'Win of the gods!'] },
  disco: { scene: slotScene('disco-cat'), accent: '#ff6ad5', deep: '#2b0836', glow: '#3be8ff', ambience: { kind: 'star', perSecond: 2.5, from: 'anywhere' }, words: ['Groovy!', 'Dance floor win!', 'Purrfect win!', 'The house is dancing!'] },
  robo: { scene: slotScene('robo-rush'), accent: '#ffa03d', deep: '#0b1a22', glow: '#34d6f0', ambience: { kind: 'ember', perSecond: 6, from: 'anywhere' }, words: ['Powered up!', 'Overdrive!', 'Maximum power!', 'Reactor win!'] },
  clover: { scene: slotScene('clover-cash'), accent: '#ffd45e', deep: '#08291f', glow: '#5fe08a', ambience: { kind: 'firefly', perSecond: 4, from: 'anywhere' }, words: ['Lucky you!', 'Foxy win!', 'Pot of gold!', 'End of the rainbow!'] },
  samurai: { scene: slotScene('seven-samurai'), accent: '#ff7b6b', deep: '#101527', glow: '#ffb3cd', ambience: { kind: 'petal', perSecond: 2.4, from: 'top' }, words: ['Clean cut!', 'Honour won!', 'Master strike!', 'Legend of the blade!'] },
  jungle: { scene: slotScene('wild-jungle'), accent: '#ffb84a', deep: '#06281f', glow: '#43e0c0', ambience: { kind: 'leaf', perSecond: 1.6, from: 'top' }, words: ['Wild!', 'Temple treasure!', 'Jaguar win!', 'Lost city found!'] },
  salon: { scene: `${PROPS}/scene-salon.webp`, accent: '#e9c37a', deep: '#1a0f0a', glow: '#ff9d5c', ambience: { kind: 'dust', perSecond: 3, from: 'anywhere' }, words: ['You win!', 'Great win!', 'Big win!', 'Spectacular win!'] },
  orbit: { scene: `${PROPS}/scene-space.webp`, accent: '#ff9f5a', deep: '#070618', glow: '#54d8ff', ambience: { kind: 'dust', perSecond: 3, from: 'anywhere' }, words: ['Safe landing!', 'Great flight!', 'Stellar cash out!', 'Out of this world!'] },
});

export const SLOT_WORLD: Readonly<Record<string, World>> = Object.freeze({
  'olympus-gold': 'olympus', 'disco-cat': 'disco', 'robo-rush': 'robo', 'clover-cash': 'clover', 'seven-samurai': 'samurai', 'wild-jungle': 'jungle',
});
