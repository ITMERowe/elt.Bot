import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { fetchGankPosts } from '../hub/platforms/gank';
import { writeFileAtomic } from '../hub/core/atomic';
import { normalizeGankPost } from '../hub/library/merge';

// npx ts-node src/tools/gankCategories.ts  writes each Gank post's categories into platforms.gank.categories of its saved meta.json.
// Reads Gank only; touches nothing else in the file.
const POSTS = path.join(contentDir(), 'posts');
(async () => {
  const byId = new Map((await fetchGankPosts()).map(normalizeGankPost).map(post => [post.id, post.categories]));
  let changed = 0;
  for (const dir of fs.readdirSync(POSTS)) {
    const file = sidecar(POSTS, dir, 'meta.json');
    if (!fs.existsSync(file)) continue;
    const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    const categories = byId.get(meta.platforms?.gank?.id);
    if (!categories || JSON.stringify(meta.platforms.gank.categories) === JSON.stringify(categories)) continue;
    meta.platforms.gank.categories = categories;
    writeFileAtomic(file, JSON.stringify(meta, null, 2) + '\n');
    changed++;
  }
  console.log(`${changed} posts updated`);
})().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
