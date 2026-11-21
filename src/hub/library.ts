import * as fs from 'fs';
import * as path from 'path';
import { audienceText, MEDIA_FILE, Visibility } from './outbox';
import { matchingTitle } from './merge';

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
export function movePostsIntoFolder(contentDir: string): number {
  if (!fs.existsSync(contentDir)) return 0;
  const postsDir = path.join(contentDir, 'posts');
  let moved = 0;
  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'posts' || entry.name === 'products') continue;
    const metaFile = path.join(contentDir, entry.name, 'meta.json');
    if (!fs.existsSync(metaFile)) continue;
    try {
      if (!JSON.parse(fs.readFileSync(metaFile, 'utf8')).id) continue;
      const target = path.join(postsDir, entry.name);
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(postsDir, { recursive: true });
      fs.renameSync(path.join(contentDir, entry.name), target);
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
    const metaFile = path.join(postsDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (!meta.removedFromYapp || (meta.platforms?.gank && !meta.platforms.gank.removedAt)) continue; // still on Gank: stays
      const target = path.join(removedDir, entry.name);
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(removedDir, { recursive: true });
      fs.renameSync(path.join(postsDir, entry.name), target);
      moved++;
    } catch { /* unreadable or locked: left where it is */ }
  }
  return moved;
}

// One saved post for the preview: its caption (from post.md, which is "# title", the audience line, then the caption)
// and the media files that exist on disk. Folder names are checked by the caller.
export function readPost(contentDir: string, dir: string): { caption: string; files: string[] } | null {
  const folder = path.join(contentDir, dir);
  const metaFile = path.join(folder, 'meta.json');
  if (!fs.existsSync(metaFile)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const files = (Array.isArray(meta.files) ? meta.files : []).filter((file: unknown) => typeof file === 'string' && MEDIA_FILE.test(file) && fs.existsSync(path.join(folder, file)));
    const postFile = path.join(folder, 'post.md');
    const caption = fs.existsSync(postFile) ? fs.readFileSync(postFile, 'utf8').split('\n\n').slice(2).join('\n\n').trim() : '';
    return { caption, files };
  } catch {
    return null;
  }
}

// The title to show for a saved post: for a post on both platforms, the part Yapp's caption and Gank's title agree on;
// for one only on Gank, Gank's title; otherwise the first line of the caption.
function headingOf(meta: any): string {
  const gankTitle = typeof meta.platforms?.gank?.title === 'string' ? meta.platforms.gank.title.trim() : '';
  const onYapp = meta.platforms ? !!meta.platforms.yapp : true;
  if (!gankTitle) return meta.title || 'Untitled';
  return onYapp ? matchingTitle(String(meta.title ?? ''), gankTitle) || 'Untitled' : gankTitle;
}

export function listLibrary(contentDir: string): { items: LibraryItem[]; legacy: number } {
  const items: LibraryItem[] = [];
  let legacy = 0;
  if (!fs.existsSync(contentDir)) return { items, legacy };

  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    const metaFile = path.join(contentDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (!meta.id) { legacy++; continue; }
      const names: string[] = Array.isArray(meta.files) ? meta.files.filter((file: unknown) => typeof file === 'string') : [];
      const cover = names.find(file => IMAGE_FILE.test(file)) || names.find(file => MEDIA_FILE.test(file)) || null;
      items.push({
        dir: entry.name,
        id: meta.id,
        title: meta.title || 'Untitled',
        heading: headingOf(meta),
        type: meta.type || 'published',
        visibility: meta.visibility,
        audience: audienceText(meta.visibility, meta.tiers, meta.price),
        tiers: Array.isArray(meta.tiers) ? meta.tiers.filter((tier: unknown) => typeof tier === 'string') : [],
        price: meta.price ?? null,
        createdAt: meta.createdAt || '',
        files: Array.isArray(meta.files) ? meta.files.length : 0,
        cover,
        currency: meta.currency === 'USD' ? 'USD' : 'IDR',
        yapp: (meta.platforms ? !!meta.platforms.yapp : true) && !meta.removedFromYapp, // a post saved before platforms existed is a Yapp post
        gank: !!meta.platforms?.gank && !meta.platforms.gank.removedAt,
        needsReview: !!meta.needsReview,
        gankAudience: meta.platforms?.gank && ['public', 'members', 'ppv'].includes(meta.platforms.gank.visibility) ? { visibility: meta.platforms.gank.visibility, tiers: Array.isArray(meta.platforms.gank.tiers) ? meta.platforms.gank.tiers : [], price: typeof meta.platforms.gank.price === 'number' ? meta.platforms.gank.price : null } : null,
        differs: Array.isArray(meta.platforms?.gank?.differs) ? meta.platforms.gank.differs.filter((text: unknown) => typeof text === 'string') : [],
        removed: typeof meta.removedFromYapp === 'string' ? meta.removedFromYapp : null,
        sales: typeof meta.sales === 'number' ? meta.sales : null,
        revenue: typeof meta.revenue === 'number' ? meta.revenue : null
      });
    } catch {
      // an unreadable meta.json is skipped rather than breaking the list
    }
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, legacy };
}
