import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { readPost } from '../hub/library/library';
import { postPackage } from './patreonBackfill';
import { replacePatreonImages } from '../hub/publishers/patreon';
import { PATREON_IMAGE } from '../hub/publishers/patreonPlan';
import { blurredPicture, videoThumbnail } from '../hub/library/videoThumb';

// npx ts-node src/tools/patreonBlurred.ts <post folder name>   saves a post already on Patreon with blurred pictures, for a post Patreon
// suspended. A photo post shows the photos blurred and adds a Google Drive link to the unblurred ones at the end of the text (the
// link is looked up in data/drive-links.json, {"<post folder name>": "https://drive.google.com/..."}; the app cannot upload to Drive).
// A video post gets a blurred thumbnail (the video's 30th frame); its video link stays as it is. Run it one post at a time.
const POSTS = path.join(contentDir(), 'posts');
const done: Record<string, string> = JSON.parse(fs.readFileSync(path.resolve('data/patreon-backfill.json'), 'utf8'));
const DRIVE = path.resolve('data/drive-links.json');

(async () => {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: patreonBlurred.ts <post folder name>');
  const meta = JSON.parse(fs.readFileSync(sidecar(POSTS, dir, 'meta.json'), 'utf8'));
  const patreonId = done[meta.id];
  if (!patreonId) throw new Error(`${dir} is not on Patreon`);
  const built = postPackage(dir, meta);
  if (!built) return;
  const saved = readPost(POSTS, dir)!;
  const video = saved.files.find(file => !PATREON_IMAGE.test(file));
  let pkg = built.pkg;
  if (built.pkg.media.length) {
    const drive: Record<string, string> = fs.existsSync(DRIVE) ? JSON.parse(fs.readFileSync(DRIVE, 'utf8')) : {};
    if (!drive[dir]) throw new Error(`Add the Google Drive link for "${dir}" to data/drive-links.json first.`);
    const media: string[] = [];
    for (const picture of built.pkg.media) media.push(await blurredPicture(picture));
    pkg = { ...built.pkg, media, caption: [built.pkg.caption, `Full quality photos: ${drive[dir]}`].filter(Boolean).join('\n\n') };
  } else if (video) {
    pkg = { ...built.pkg, media: [await videoThumbnail(path.join(POSTS, dir, video), { blur: true })] };
  } else throw new Error(`${dir} has no pictures or video to blur.`);
  await replacePatreonImages(patreonId, pkg, { priceUsd: built.priceUsd });
  console.log(`saved with blurred ${built.pkg.media.length ? 'photos and the Drive link' : 'thumbnail'}: https://www.patreon.com/posts/${patreonId}`);
})().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
