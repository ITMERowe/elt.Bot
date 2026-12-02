import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../hub/core/atomic';
import { readPost } from '../hub/library/library';
import { postPackage } from './patreonBackfill';
import { PATREON_IMAGE } from '../hub/publishers/patreonPlan';
import { patreonPostState, replacePatreonImages } from '../hub/publishers/patreon';

// npx ts-node src/tools/patreonReplace.ts <post folder name>   puts the saved (full size) pictures on that post's Patreon post.
// The Patreon post is found in data/patreon-backfill.json. Run it for one post and look at it before doing more.
const POSTS = path.join(contentDir(), 'posts');
const DONE = path.resolve('data/patreon-replaced.json');

// The record held folder names until 2026-12-02. An old name becomes its post's Patreon id; one that no longer matches is kept as it is.
export const toPatreonIds = (entries: string[], idOfDir: (dir: string) => string | undefined): string[] => [...new Set(entries.map(entry => (/^\d+$/.test(entry) ? entry : idOfDir(entry) ?? entry)))];

// true when the post now has the new pictures
async function one(dir: string, meta: any, patreonId: string): Promise<boolean> {
  const saved = readPost(POSTS, dir);
  if (!saved?.files.some(file => PATREON_IMAGE.test(file))) { console.log(`skip ${dir}: no pictures`); return true; } // a text or video post
  const state = await patreonPostState(patreonId);
  if (state !== 'ok') { console.log(`skip ${dir}: ${state === 'gone' ? 'not on Patreon any more' : 'suspended by Patreon'}, left alone`); return false; }
  // the same package posting builds (caption as Gank has it, video links, categories): the save rewrites the whole post, so anything left out would be lost
  const built = postPackage(dir, meta);
  if (!built) return false;
  const answer = await replacePatreonImages(patreonId, built.pkg, { priceUsd: built.priceUsd });
  console.log(`replaced on https://www.patreon.com/posts/${patreonId}`, JSON.stringify(answer?.data?.attributes?.post_metadata?.image_order));
  return true;
}

// with no argument: every post in the backfill record, remembered by Patreon id in data/patreon-replaced.json so a rerun carries on
async function main() {
  const done: Record<string, string> = JSON.parse(fs.readFileSync(path.resolve('data/patreon-backfill.json'), 'utf8'));
  const metaOf = (dir: string): any => { try { return JSON.parse(fs.readFileSync(sidecar(POSTS, dir, 'meta.json'), 'utf8')); } catch { return undefined; } };
  const replaced = toPatreonIds(fs.existsSync(DONE) ? JSON.parse(fs.readFileSync(DONE, 'utf8')) : [], dir => done[metaOf(dir)?.id]);
  const only = process.argv[2];
  if (only && !done[metaOf(only)?.id]) throw new Error(`${only} is not on Patreon yet`);
  for (const dir of only ? [only] : fs.readdirSync(POSTS)) {
    const meta = metaOf(dir);
    const patreonId = done[meta?.id];
    if (!patreonId || replaced.includes(patreonId)) continue;
    if (!(await one(dir, meta, patreonId))) continue;
    replaced.push(patreonId);
    writeFileAtomic(DONE, JSON.stringify(replaced, null, 1));
  }
  console.log(`${replaced.length} posts have their full size pictures`);
}

if (require.main === module) main().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
