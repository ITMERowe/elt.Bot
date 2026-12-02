import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../hub/core/atomic';
import { readPost } from '../hub/library/library';
import { postPackage } from './patreonBackfill';
import { patreonPostState, replacePatreonImages, resavePatreonPost } from '../hub/publishers/patreon';
import { PATREON_IMAGE } from '../hub/publishers/patreonPlan';
import { videoThumbnail } from '../hub/library/videoThumb';

// npx ts-node src/tools/patreonVideoThumbs.ts [post folder name]
// For video posts already on Patreon (data/patreon-backfill.json): a post with no picture gets the video's 30th frame as its
// thumbnail, and every video post goes into the "Videos" collection (a post that has pictures is only saved again for that).
// Run it after the backfill has finished, and for one post first. Remembered in data/patreon-video-fix.json so a rerun carries on.
const POSTS = path.join(contentDir(), 'posts');
const FIXED = path.resolve('data/patreon-video-fix.json');
const fixed: string[] = fs.existsSync(FIXED) ? JSON.parse(fs.readFileSync(FIXED, 'utf8')) : [];
const done: Record<string, string> = JSON.parse(fs.readFileSync(path.resolve('data/patreon-backfill.json'), 'utf8'));

(async () => {
  const only = process.argv[2];
  let changed = 0;
  for (const dir of fs.readdirSync(POSTS)) {
    if (only && dir !== only) continue;
    let meta: any; try { meta = JSON.parse(fs.readFileSync(sidecar(POSTS, dir, 'meta.json'), 'utf8')); } catch { continue; }
    const patreonId = done[meta.id];
    const saved = readPost(POSTS, dir);
    if (!patreonId || !saved?.files.some(file => !PATREON_IMAGE.test(file)) || fixed.includes(patreonId)) continue; // not a posted video post, or done
    const state = await patreonPostState(patreonId);
    if (state !== 'ok') { console.log(`skip ${dir}: ${state === 'gone' ? 'not on Patreon any more' : 'suspended by Patreon'}, left alone`); continue; }
    const built = postPackage(dir, meta);
    if (!built) continue;
    if (built.pkg.media.length) {
      await resavePatreonPost(patreonId, built.pkg, { priceUsd: built.priceUsd });
      console.log(`collection added: https://www.patreon.com/posts/${patreonId}`);
    } else {
      const thumb = await videoThumbnail(path.join(POSTS, dir, saved.files.find(file => !PATREON_IMAGE.test(file))!));
      await replacePatreonImages(patreonId, { ...built.pkg, media: [thumb] }, { priceUsd: built.priceUsd });
      console.log(`thumbnail and collection: https://www.patreon.com/posts/${patreonId}`);
    }
    fixed.push(patreonId); writeFileAtomic(FIXED, JSON.stringify(fixed, null, 1));
    changed++;
  }
  console.log(`${changed} video posts updated`);
})().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
