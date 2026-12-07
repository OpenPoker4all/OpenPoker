/**
 * A designed stand-in for a Gamingo game that ships no cover art (or whose cover fails to load):
 * a monogram on a gradient whose hue is fixed by the game id, so each game keeps its own colour.
 */
export function fallbackArt(id: string, title: string): { hue: number; monogram: string } {
  let hash = 0;
  for (const ch of String(id)) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  const words = String(title).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const monogram = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase();
  return { hue: hash % 360, monogram };
}
