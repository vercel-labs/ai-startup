// A two-row wordmark for the banner at the top of a command. Each glyph is the
// top and the bottom half of a letter drawn with half-blocks, so a five-row
// figlet font fits in two lines and still reads as type.
//
// Only the letters this CLI puts in a banner are here. Anything else returns
// null and the caller prints the title as ordinary bold text, which is also
// what happens on a terminal that cannot draw the blocks at all.

import { unicodeEnabled } from "./ansi.ts";

const GLYPHS: Record<string, readonly [string, string]> = {
  " ": ["  ", "  "],
  "-": ["▄▄▄", "   "],
  a: ["▄▀█", "█▀█"],
  e: ["█▀▀", "██▄"],
  i: ["█", "█"],
  l: ["█ ", "█▄"],
  p: ["█▀█", "█▀▀"],
  r: ["█▀█", "█▀▄"],
  s: ["█▀", "▄█"],
  t: ["▀█▀", " █ "],
  u: ["█ █", "█▄█"],
};

/** The two rows to draw, or null if this title cannot be drawn as blocks. */
export function wordmark(title: string): [string, string] | null {
  if (!unicodeEnabled) return null;
  const top: string[] = [];
  const bottom: string[] = [];
  for (const character of title.toLowerCase()) {
    const letter = GLYPHS[character];
    if (!letter) return null;
    top.push(letter[0]);
    bottom.push(letter[1]);
  }
  return [top.join(" "), bottom.join(" ")];
}
