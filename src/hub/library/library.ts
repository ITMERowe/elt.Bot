import { moveSidecar, sidecar } from './sidecar';
import * as fs from 'fs';
import * as path from 'path';
import { audienceText, MEDIA_FILE, Visibility } from '../posting/outbox';
import { matchingTitle, yappIdOf } from './merge';
import { sameBytes } from './sameBytes';
import { humanFolder, uniqueName } from './folderNames';

const IMAGE_FILE = /\.(jpe?g|jfif|png|gif|webp|bmp)$/i;

// The library is the Content folder written by the backup script (public/yapp-scraper.js). Each post has a folder
// with meta.json: id, title, type (published, draft or scheduled), visibility, tiers, price, createdAt and the files.
// Folders from the first version of the backup have no id and no audience, so they are counted but not listed.
export interface LibraryItem {
  dir: string;
  id: string;
  title: string; // the first line of the caption (on Yapp that is "title - text")
  heading: string; // just the title: Gank keeps it apart from the text, so a post on Gank shows Gank's title; otherwise the same as title
  type: string;
  visibility: Visibility;
  audience: string;
  tiers: string[]; // names of the tiers that can see a members-only post
  price: number | null;
  createdAt: string;
  files: number;
  currency: 'IDR' | 'USD'; // what price is in: rupiah for a post saved from Yapp, dollars for one that is only on Gank
  yapp: boolean; // live on Yapp (it has a Yapp record and Yapp still lists it)
  gank: boolean; // live on Gank
  gankId: string | null; // the post's id on Gank (its link is ganknow.com/post/<id>)
  gankPinned: boolean;
  patreon: boolean; // posted to Patreon by this app (see patreonLinks.ts)
  needsReview: boolean; // a Gank post that could be one of several saved posts
  gankAudience: { visibility: Visibility; tiers: string[]; price: number | null } | null; // the audience on Gank, which can differ from the Yapp one above (members on one, pay per view on the other)
  differs: string[]; // how the Gank copy differs from the saved post (audience, number of files), when they are the same post uploaded differently
  removed: string | null; // when the backup noticed Yapp no longer lists it (deleted there); the saved copy is kept
  cover: string | null; // file shown as the post's thumbnail: the first image, else the first video
  sales: number | null; // null when the backup did not record sales
  revenue: number | null; // rupiah
}

// Content/ holds posts/ and products/. Post folders sitting directly in Content/ (earlier backups, or the browser
// script's zips unzipped there) are moved into posts/. A folder only moves if its meta.json has a post id and
// nothing of that name is already in posts/. Returns how many moved.
function yappIdsIn(postsDir: string): Set<string> {
  const ids = new Set<string>();
  if (!fs.existsSync(postsDir)) return ids;
  for (const dir of fs.readdirSync(postsDir)) {
    try { const id = yappIdOf(JSON.parse(fs.readFileSync(sidecar(postsDir, dir, 'meta.json'), 'utf8'))); if (id) ids.add(id); } catch { /* not a saved post */ }
  }
  return ids;
}

export function movePostsIntoFolder(contentDir: string): number {
  if (!fs.existsSync(contentDir)) return 0;
  const postsDir = path.join(contentDir, 'posts');
  let moved = 0;
  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'posts' || entry.name === 'products') continue;
    const metaFile = sidecar(contentDir, entry.name, 'meta.json');
    if (!fs.existsSync(metaFile)) continue;
    try {
      if (!JSON.parse(fs.readFileSync(metaFile, 'utf8')).id) continue;
      const target = path.join(postsDir, entry.name);
      if (fs.existsSync(target)) continue;
      // the same Yapp post under another folder name (after a rename) is already there: a second copy would hide or shadow it
      const id = yappIdOf(JSON.parse(fs.readFileSync(metaFile, 'utf8')));
      if (id && yappIdsIn(postsDir).has(id)) continue;
      fs.mkdirSync(postsDir, { recursive: true });
      fs.renameSync(path.join(contentDir, entry.name), target);
      moveSidecar(path.join(contentDir, entry.name), target);
      moved++;
    } catch { /* unreadable or locked: left where it is */ }
  }
  return moved;
}

// Posts marked removedFromYapp (deleted on Yapp, see markRemoved in backup.ts) move from posts/ to removed/, a sibling
// the Library does not read. Nothing is deleted: moving a folder back into posts/ restores it. A name already in
// removed/ is left where it is. Returns how many moved.
export function moveRemovedPosts(contentDir: string): number {
  const postsDir = path.join(contentDir, 'posts');
  const removedDir = path.join(contentDir, 'removed');
  if (!fs.existsSync(postsDir)) return 0;
  let moved = 0;
  for (const entry of fs.readdirSync(postsDir, { withFileTypes: true })) {
    const metaFile = sidecar(postsDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (!meta.removedFromYapp || (meta.platforms?.gank && !meta.platforms.gank.removedAt)) continue; // still on Gank: stays
      const target = path.join(removedDir, entry.name);
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(removedDir, { recursive: true });
      fs.renameSync(path.join(postsDir, entry.name), target);
      moveSidecar(path.join(postsDir, entry.name), target);
      moved++;
    } catch { /* unreadable or locked: left where it is */ }
  }
  return moved;
}

// One saved post for the preview: its caption (from post.md, which is "# title", the audience line, then the caption)
// and the media files that exist on disk. Folder names are checked by the caller.
export function readPost(contentDir: string, dir: string): { caption: string; files: string[] } | null {
  const folder = path.join(contentDir, dir);
  const metaFile = sidecar(folder, 'meta.json');
  if (!fs.existsSync(metaFile)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const files = (Array.isArray(meta.files) ? meta.files : []).filter((file: unknown) => typeof file === 'string' && MEDIA_FILE.test(file) && fs.existsSync(path.join(folder, file)));
    const postFile = sidecar(folder, 'post.md');
    const caption = fs.existsSync(postFile) ? fs.readFileSync(postFile, 'utf8').split('\n\n').slice(2).join('\n\n').trim() : '';
    return { caption, files };
  } catch {
    return null;
  }
}

// A post's file list can name the small copy (media-1.jpeg, ~50 KB) while the full size one sits beside it under the same name
// (media-1.jpg, ~4 MB; upgradePictures.ts saved it, a later sync put the small name back in meta.json). For each listed picture this
// returns the largest picture with that name, so Patreon gets the full size. Videos and pictures with no larger sibling stay as listed.
// The same number does not always mean the same picture: a sibling that is byte for byte the file of another number was saved
// under the wrong one, so it is not taken.
const PICTURE = /\.(jpe?g|jfif|png|gif|webp)$/i;
const VIDEO = /\.(mp4|mov|m4v|mpg|webm)$/i;
const stemOf = (name: string): string => name.replace(/\.[^.]+$/, '');
export function fullSizeFiles(folder: string, files: string[]): string[] {
  let present: string[];
  try { present = fs.readdirSync(folder).filter(name => PICTURE.test(name)); } catch { return files; } // an unreadable folder: keep the list as it is
  const size = (name: string) => fs.statSync(path.join(folder, name)).size;
  return files.map(file => {
    if (!PICTURE.test(file)) return file;
    const others = present.filter(name => stemOf(name) !== stemOf(file)).map(name => path.join(folder, name));
    const siblings = present.filter(name => stemOf(name) === stemOf(file)).sort((a, b) => size(b) - size(a));
    return siblings.find(name => name === file || !sameBytes(path.join(folder, name), others)) ?? file;
  });
}

// The saved file to use instead of downloading `wanted`, or null when it really is missing. A picture or video already saved
// under that name's number counts whatever its extension, because a platform's copy can be a worse one under another extension
// and must never replace or sit in the list instead of ours. `listed` is the post's current file list: its choice is the start.
export function savedFile(folder: string, wanted: string, listed: string[] = []): string | null {
  let present: string[];
  try { present = fs.readdirSync(folder); } catch { return null; }
  const kind = (name: string) => (PICTURE.test(name) || /\.bmp$/i.test(name) ? 'picture' : VIDEO.test(name) ? 'video' : /\.bin$/i.test(name) ? 'unknown' : null);
  const mine = kind(wanted);
  const candidates = present.filter(name => {
    const theirs = kind(name);
    const same = mine && theirs ? stemOf(name) === stemOf(wanted) && (mine === theirs || mine === 'unknown' || theirs === 'unknown') : name === wanted;
    try { return same && fs.statSync(path.join(folder, name)).size > 0; } catch { return false; }
  });
  if (!candidates.length) return null;
  const start = listed.find(name => candidates.includes(name)) ?? (candidates.includes(wanted) ? wanted : candidates[0]);
  return fullSizeFiles(folder, [start])[0];
}

// The title to show for a saved post: for a post on both platforms, the part Yapp's caption and Gank's title agree on;
// for one only on Gank, Gank's title; otherwise the first line of the caption.
export function headingOf(meta: any): string {
  const gankTitle = typeof meta.platforms?.gank?.title === 'string' ? meta.platforms.gank.title.trim() : '';
  const onYapp = meta.platforms ? !!meta.platforms.yapp : true;
  if (!gankTitle) return meta.title || 'Untitled';
  return onYapp ? matchingTitle(String(meta.title ?? ''), gankTitle) || 'Untitled' : gankTitle;
}

// The date of a post. One that is on Gank takes Gank's date: it was first posted there, and Yapp, started months later, dates a copied post the day it was copied (157 of this library's posts say 2026-10-01).
export const postedOn = (meta: any): string => {
  const gank = meta.platforms?.gank?.createdAt;
  return typeof gank === 'string' && Number.isFinite(Date.parse(gank)) ? gank : meta.createdAt || '';
};

// meta.json path -> what it parsed to, kept while the file's modified time is the same ('legacy': no id, null: unreadable)
type Parsed ={ mtime: number; item: LibraryItem | 'legacy' | null };
let parsed = new Map<string, Parsed>();

function itemFrom(dir: string, metaFile: string): LibraryItem | 'legacy' | null {
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (!meta.id) return 'legacy';
    const names: string[] = Array.isArray(meta.files) ? meta.files.filter((file: unknown) => typeof file === 'string') : [];
    const cover = names.find(file => IMAGE_FILE.test(file)) || names.find(file => MEDIA_FILE.test(file)) || null;
    return {
      dir,
      id: meta.id,
      title: meta.title || 'Untitled',
      heading: headingOf(meta),
      type: meta.type || 'published',
      visibility: meta.visibility,
      audience: audienceText(meta.visibility, meta.tiers, meta.price),
      tiers: Array.isArray(meta.tiers) ? meta.tiers.filter((tier: unknown) => typeof tier === 'string') : [],
      price: meta.price ?? null,
      createdAt: postedOn(meta),
      files: Array.isArray(meta.files) ? meta.files.length : 0,
      cover,
      currency: meta.currency === 'USD' ? 'USD' : 'IDR',
      yapp: (meta.platforms ? !!meta.platforms.yapp : true) && !meta.removedFromYapp, // a post saved before platforms existed is a Yapp post
      gank: !!meta.platforms?.gank && !meta.platforms.gank.removedAt,
      gankId: typeof meta.platforms?.gank?.id === 'string' ? meta.platforms.gank.id : null,
      gankPinned: !!meta.platforms?.gank?.pinned,
      patreon: !!meta.platforms?.patreon?.id && !meta.platforms.patreon.removedAt,
      needsReview: !!meta.needsReview,
      gankAudience: meta.platforms?.gank && ['public', 'members', 'ppv'].includes(meta.platforms.gank.visibility) ? { visibility: meta.platforms.gank.visibility, tiers: Array.isArray(meta.platforms.gank.tiers) ? meta.platforms.gank.tiers : [], price: typeof meta.platforms.gank.price === 'number' ? meta.platforms.gank.price : null } : null,
      differs: Array.isArray(meta.platforms?.gank?.differs) ? meta.platforms.gank.differs.filter((text: unknown) => typeof text === 'string') : [],
      removed: typeof meta.removedFromYapp === 'string' ? meta.removedFromYapp : null,
      sales: typeof meta.sales === 'number' ? meta.sales : null,
      revenue: typeof meta.revenue === 'number' ? meta.revenue : null
    };
  } catch {
    return null; // an unreadable meta.json is skipped rather than breaking the list
  }
}

// The date at the start of a folder name ("2026-10-01-title-1a2b3c4d") is the post's date, so the folders sort the way the
// Library does. A folder is renamed when its meta.json gives another date (see postedOn); nothing is renamed over an existing
// folder, and a name that does not start with a date is left alone.
export interface FolderRename { from: string; to: string }
export function planDateRenames(postsDir: string): FolderRename[] {
  if (!fs.existsSync(postsDir)) return [];
  const taken = new Set(fs.readdirSync(postsDir));
  const plan: FolderRename[] = [];
  for (const entry of fs.readdirSync(postsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}-/.test(entry.name)) continue;
    let date: string;
    try { date = postedOn(JSON.parse(fs.readFileSync(sidecar(postsDir, entry.name, 'meta.json'), 'utf8'))).slice(0, 10); } catch { continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || entry.name.startsWith(date + '-')) continue;
    const to = date + entry.name.slice(10);
    if (taken.has(to)) continue;
    taken.add(to);
    plan.push({ from: entry.name, to });
  }
  return plan;
}

// The readable name every folder should have, "<date> <Title>" (see folderNames.ts). `describe` says what a folder's meta.json calls its date and
// title: for a post the Library's own date and heading, for a product Gank's release date and title. A folder that has no readable name yet, or
// whose date or title changed (a Gank copy was merged in), is planned for a rename; names stay unique, and nothing is renamed over another folder.
export function planHumanRenames(folder: string, describe: (meta: any) => { date: string; title: string }): FolderRename[] {
  if (!fs.existsSync(folder)) return [];
  const taken = new Set(fs.readdirSync(folder).map(name => name.toLowerCase()));
  const plan: FolderRename[] = [];
  const entries: { name: string; want: string }[] = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const { date, title } = describe(JSON.parse(fs.readFileSync(sidecar(folder, entry.name, 'meta.json'), 'utf8')));
      if (/^\d{4}-\d{2}-\d{2}$/.test(date.slice(0, 10))) entries.push({ name: entry.name, want: humanFolder(date, title) });
    } catch { continue; } // no usable meta.json: left alone
  }
  for (const { name, want } of entries.sort((a, b) => a.want.localeCompare(b.want))) {
    // already right: the wanted name, or the wanted name with a (2), (3) after it
    if (name === want || (name.startsWith(want + ' (') && /^\(\d+\)$/.test(name.slice(want.length + 1)))) continue;
    taken.delete(name.toLowerCase());
    const to = uniqueName(want, taken);
    taken.add(to.toLowerCase());
    plan.push({ from: name, to });
  }
  return plan;
}

// Sets each post folder's modified time to the post's date (with the time of day), so sorting the folders by "Date modified" in
// Explorer gives the same order as the Library. Windows moves a folder's modified time to now whenever something is added or
// renamed inside it, which a backup does, so this runs again at the end of every backup. Returns how many folders it changed.
export function stampPostDates(postsDir: string): number {
  if (!fs.existsSync(postsDir)) return 0;
  let stamped = 0;
  for (const entry of fs.readdirSync(postsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(postsDir, entry.name);
    try {
      const when = new Date(postedOn(JSON.parse(fs.readFileSync(sidecar(folder, 'meta.json'), 'utf8'))));
      if (Number.isNaN(when.getTime()) || Math.abs(fs.statSync(folder).mtimeMs - when.getTime()) < 2000) continue;
      fs.utimesSync(folder, when, when);
      stamped++;
    } catch { /* no usable meta.json or date: left as it is */ }
  }
  return stamped;
}

// Renames what the plan lists. One that fails (a file open in another program, say) is reported and the rest carry on.
export function applyDateRenames(postsDir: string, plan: FolderRename[]): { done: FolderRename[]; failed: { from: string; error: string }[] } {
  const done: FolderRename[] = [];
  const failed: { from: string; error: string }[] = [];
  for (const rename of plan) {
    try {
      if (fs.existsSync(path.join(postsDir, rename.to))) throw new Error('a folder with the new name already exists');
      fs.renameSync(path.join(postsDir, rename.from), path.join(postsDir, rename.to));
      moveSidecar(path.join(postsDir, rename.from), path.join(postsDir, rename.to));
      done.push(rename);
    } catch (error) { failed.push({ from: rename.from, error: error instanceof Error ? error.message : String(error) }); }
  }
  return { done, failed };
}

export function listLibrary(contentDir: string): { items: LibraryItem[]; legacy: number } {
  const items: LibraryItem[] = [];
  let legacy = 0;
  if (!fs.existsSync(contentDir)) return { items, legacy };

  const next = new Map<string, Parsed>();
  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const metaFile = sidecar(contentDir, entry.name, 'meta.json');
    let mtime: number;
    try { mtime = fs.statSync(metaFile).mtimeMs; } catch { continue; } // no meta.json
    const known = parsed.get(metaFile);
    const hit = known?.mtime === mtime ? known : { mtime, item: itemFrom(entry.name, metaFile) };
    next.set(metaFile, hit);
    if (hit.item === 'legacy') legacy++; else if (hit.item) items.push(hit.item);
  }
  parsed = next; // folders that are gone drop out
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, legacy };
}
