import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { fetchGankPosts } from '../hub/platforms/gank';
import { writeFileAtomic } from '../hub/core/atomic';
import { sizeOfImage } from '../hub/library/imageSize';
import { fullSizeUrl, normalizeGankPost } from '../hub/library/merge';

// npx ts-node src/tools/upgradePictures.ts
// Some saved pictures are small copies (Yapp's, or Gank's 340 px ones). Gank serves the original when "=s0" is added to a picture's
// address. For each saved post that is on Gank, each picture is compared with Gank's original and replaced when the original has
// more pixels. The small file is moved to Content/duplicates/<post>/ (never deleted). A post is left alone when Gank's picture count
// differs from the saved one, or a picture's shape differs (a sign the order is not the same).
const POSTS = path.join(contentDir(), 'posts');
const MOVED = path.join(contentDir(), 'duplicates');
const IMAGE = /\.(jpe?g|jfif|png|webp|gif)$/i;
const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

async function main() {
  const gankMedia = new Map((await fetchGankPosts()).map(normalizeGankPost).map(post => [post.id, post.media.filter(item => item.type === 'image').map(item => item.url)]));
  let upgraded = 0, kept = 0, skipped = 0;
  for (const dir of fs.readdirSync(POSTS)) {
    const metaFile = sidecar(POSTS, dir, 'meta.json');
    if (!fs.existsSync(metaFile)) continue;
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const files: string[] = Array.isArray(meta.files) ? meta.files : [];
    const urls = gankMedia.get(meta.platforms?.gank?.id);
    if (!urls || !files.length || !files.every(file => IMAGE.test(file))) continue; // not on Gank, or has video: left alone
    if (urls.length !== files.length) { console.log(`skip ${dir}: Gank lists ${urls.length} pictures, ${files.length} are saved`); skipped++; continue; }

    const fetched: { name: string; bytes: Buffer }[] = [];
    let better = false, mismatch = '', failed = '';
    for (const [index, url] of urls.entries()) {
      const response = await fetch(fullSizeUrl(url), { signal: AbortSignal.timeout(120_000) });
      const ext = EXT[(response.headers.get('content-type') ?? '').split(';')[0]];
      if (!response.ok || !ext) { failed = `picture ${index + 1} did not download (${response.status})`; break; }
      const bytes = Buffer.from(await response.arrayBuffer());
      const local = fs.readFileSync(path.join(POSTS, dir, files[index]));
      const a = sizeOfImage(local), b = sizeOfImage(bytes);
      if (a && b && Math.abs(a.w / a.h - b.w / b.h) > 0.03) mismatch = `picture ${index + 1} is ${a.w}x${a.h} here, ${b.w}x${b.h} on Gank`;
      const bigger = a && b ? b.w * b.h > a.w * a.h : bytes.length > local.length;
      if (bigger) better = true;
      fetched.push({ name: path.basename(files[index], path.extname(files[index])) + ext, bytes: bigger ? bytes : local });
    }
    if (failed) { console.log(`skip ${dir}: ${failed}`); skipped++; continue; }
    if (mismatch) { console.log(`skip ${dir}: ${mismatch}`); skipped++; continue; }
    if (!better) { kept++; continue; }
    const taken = fetched.find((item, index) => item.name !== files[index] && fs.existsSync(path.join(POSTS, dir, item.name)));
    if (taken) { console.log(`skip ${dir}: ${taken.name} is already saved and is not written over`); skipped++; continue; }

    // replace the small ones, keeping the old files in duplicates; the folder is changed only after every download worked
    const aside = path.join(MOVED, dir);
    fs.mkdirSync(aside, { recursive: true });
    const names = fetched.map((item, index) => {
      const old = path.join(POSTS, dir, files[index]);
      if (fs.readFileSync(old).equals(item.bytes)) return files[index]; // this one was already the larger
      fs.renameSync(old, path.join(aside, `small-${files[index]}`));
      writeFileAtomic(path.join(POSTS, dir, item.name), item.bytes);
      return item.name;
    });
    meta.files = names;
    writeFileAtomic(metaFile, JSON.stringify(meta, null, 2) + '\n');
    console.log(`upgraded ${dir}`);
    upgraded++;
  }
  console.log(`${upgraded} posts upgraded, ${kept} already full size, ${skipped} skipped`);
}

if (require.main === module) main().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
