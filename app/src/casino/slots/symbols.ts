// The eight symbols of each slot. The keys are the server's; the names and art belong to the game.

export const SYMBOL_KEYS = Object.freeze(['wild', 'seven', 'clover', 'diamond', 'star', 'bell', 'lemon', 'cherry'] as const);
export type SymbolKey = typeof SYMBOL_KEYS[number];
type Names = Readonly<Record<SymbolKey, string>>;

export const SYMBOL_NAMES: Readonly<Record<string, Names>> = Object.freeze({
  'olympus-gold': { wild: 'Thunder god', seven: 'Thunderbolt', clover: 'Gorgon shield', diamond: 'Sapphire owl', star: 'Winged sandal', bell: 'Golden lyre', lemon: 'Laurel wreath', cherry: 'Amphora' },
  'disco-cat': { wild: 'Disco Cat', seven: 'Mirror ball', clover: 'Roller skate', diamond: 'Violet diamond', star: 'Star shades', bell: 'Vinyl', lemon: 'Headphones', cherry: 'Mixtape' },
  'robo-rush': { wild: 'Robo', seven: 'Reactor core', clover: 'Jetpack', diamond: 'Energy crystal', star: 'Power coil', bell: 'Plasma cell', lemon: 'Cog', cherry: 'Bolt' },
  'clover-cash': { wild: 'Sly fox', seven: 'Pot of gold', clover: 'Four-leaf clover', diamond: 'Emerald', star: 'Harp', bell: 'Toadstool', lemon: 'Ladybird', cherry: 'Horseshoe' },
  'seven-samurai': { wild: 'Oni mask', seven: 'War helmet', clover: 'Crossed katanas', diamond: 'Jade talisman', star: 'Koi', bell: 'Golden fan', lemon: 'Lantern', cherry: 'Cherry blossom' },
  'wild-jungle': { wild: 'Jaguar', seven: 'Emerald snake', clover: 'Temple idol', diamond: 'Amber', star: 'Morpho butterfly', bell: 'Toucan', lemon: 'Papaya', cherry: 'Hibiscus' },
});

export const symbolName = (game: string, key: string): string => SYMBOL_NAMES[game]?.[key as SymbolKey] ?? key;
export const symbolArt = (game: string, key: string): string => `/assets/slots/${game}/${key}.webp`;
