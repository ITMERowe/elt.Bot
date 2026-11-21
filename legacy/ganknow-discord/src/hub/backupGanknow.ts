import * as fs from 'fs';
import * as path from 'path';

// Backs up what the bot already knows about each Ganknow post into data/ganknow/<post id>/:
// meta.json (title, url, locked, pinned) and thumbnail.jpg. Safe to re-run, finished posts are skipped.
// shortcut: previews only. Ganknow currently blocks post pages and the feed in this region, so full media
// of open posts can't be fetched from here. Re-check from a network where ganknow.com loads.
const LEGACY = path.join(__dirname, '..', '..'); // legacy/ganknow-discord
const OUT_DIR = path.join(LEGACY, 'data', 'ganknow');
const STATE_FILE = path.join(LEGACY, 'data', 'state.json');

interface GanknowPost { id: string; url: string; title?: string; locked?: boolean; pinned?: boolean; thumbnail?: string }

async function main(): Promise<void> {
  const posts: GanknowPost[] = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).seenPosts;
  let saved = 0, skipped = 0, failed = 0;

  for (const post of posts) {
    const dir = path.join(OUT_DIR, post.id);
    const thumbnailFile = path.join(dir, 'thumbnail.jpg');
    if (fs.existsSync(thumbnailFile) || (!post.thumbnail && fs.existsSync(path.join(dir, 'meta.json')))) {
      skipped++;
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: post.id, url: post.url, title: post.title ?? '', locked: !!post.locked, pinned: !!post.pinned }, null, 2));
    if (!post.thumbnail) {
      saved++;
      continue;
    }
    const res = await fetch(post.thumbnail).catch(() => null);
    if (!res || !res.ok) {
      console.error(`thumbnail failed: ${post.title}`);
      failed++;
      continue;
    }
    fs.writeFileSync(thumbnailFile, Buffer.from(await res.arrayBuffer()));
    saved++;
  }
  console.log(`ganknow backup: ${saved} saved, ${skipped} already done, ${failed} failed -> ${OUT_DIR}`);
}

main();
