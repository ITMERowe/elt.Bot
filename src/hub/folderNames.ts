import * as fs from 'fs';

// Folder names people can read in Explorer: "2026-11-22 I bought a new sports bra", not "2026-11-22-i-bought-a-new-sports-bra-0fab3fa1".
// The date first keeps them in order; the id is in meta.json, so nothing needs it in the name. Two posts with the same date and title
// get " (2)", " (3)".
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}️‍⃣]/gu;

export function humanTitle(text: string, max = 60): string {
  let title = String(text ?? '').replace(EMOJI, ' ').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim(); // what Windows and emoji-hostile tools choke on
  if (title.length > max) {
    title = title.slice(0, max);
    const cut = title.lastIndexOf(' ');
    if (cut > max / 2) title = title.slice(0, cut); // end on a whole word
  }
  title = title.trim().replace(/[. ]+$/, ''); // Windows drops a trailing dot or space
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : 'Untitled';
}

export const humanFolder = (date: string, title: string): string => `${String(date).slice(0, 10)} ${humanTitle(title)}`;

// A name no other folder has (Windows ignores case, so the comparison does too).
export function uniqueName(base: string, taken: Set<string>): string {
  const free = (name: string) => !taken.has(name.toLowerCase());
  if (free(base)) return base;
  for (let n = 2; ; n++) if (free(`${base} (${n})`)) return `${base} (${n})`;
}

export const takenNames = (folder: string): Set<string> => new Set(fs.existsSync(folder) ? fs.readdirSync(folder).map(name => name.toLowerCase()) : []);

// The folder name a new post or product gets inside `folder`.
export const freshFolder = (folder: string, date: string, title: string): string => uniqueName(humanFolder(date, title), takenNames(folder));
