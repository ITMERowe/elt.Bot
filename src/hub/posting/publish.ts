import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import * as path from 'path';
import * as readline from 'readline/promises';
import { readPackage, describeAudience, DOCS_PPV_MINIMUM, PostPackage } from './outbox';
import { readPublished } from './queue';
import { hasYappSession, publishToYapp } from '../publishers/yapp';
import { gankPlanFor, gankReady, publishToGank } from '../publishers/gank';
import { patreonCannotPost, patreonPlanProblem, patreonReady, publishToPatreon } from '../publishers/patreon';
import { PATREON_IMAGE, VIDEO_COLLECTION, videoHere } from '../publishers/patreonPlan';
import { turboLinkFor, turboReady } from '../platforms/turbo';
import { squareVideo, videoThumbnail } from '../library/videoThumb';
import { UnclearSend } from './unclearSend';
import { clearFailure, recordFailure } from '../core/notifications';

// npm run post -- Outbox/my-post [--to=yapp] [--live] [--force]
// Without --live nothing is posted: it only shows what would go where.
// A post with "publishAt" in post.json is scheduled on the platform instead of posted now.
const PUBLISHED_FILE = path.join(__dirname, '..', '..', '..', 'data', 'published.json');
const MIN_SCHEDULE_LEAD_MS = 5 * 60_000; // a slot that is about to pass can expire while the browser is working

interface Platform {
  ready: () => string | null; // null when ready, otherwise what is missing
  publish: (pkg: PostPackage) => Promise<string | void>; // the platform's own id for the new post, when it gives one
}

const platforms: Record<string, Platform> = {
  yapp: {
    ready: () => (hasYappSession() ? null : 'no session, put the exported file at data/sessions/yapp.json'),
    publish: publishToYapp
  },
  ganknow: { ready: gankReady, publish: publishToGank },
  // Patreon's own API cannot post, so this uses the signed-in site session (text posts only for now, see publishers/patreonPlan.ts)
  patreon: { ready: patreonReady, publish: async pkg => publishToPatreon(await withTurboLinks(pkg)) }
};

// Patreon cannot take videos, so with turbo.cr connected each video goes there and the post carries its link at the end of the text.
// The package Patreon gets keeps only the pictures. Uploads are remembered, so a retry never sends a video twice.
const videosOf = (pkg: PostPackage) => pkg.media.filter(file => !PATREON_IMAGE.test(file));
async function withTurboLinks(pkg: PostPackage): Promise<PostPackage> {
  const videos = videosOf(pkg);
  if (!videos.length || turboReady()) return pkg;
  const links: string[] = [];
  for (const [index, video] of videos.entries()) {
    console.log(`  turbo.cr: uploading ${path.basename(video)} (${index + 1} of ${videos.length})`);
    links.push(await turboLinkFor(video));
  }
  const pictures = pkg.media.filter(file => PATREON_IMAGE.test(file));
  if (!pictures.length) pictures.push(await videoThumbnail(videos[0])); // a video post with no picture gets the video's 30th frame as its thumbnail
  return { ...pkg, categories: [...new Set([...(pkg.categories ?? []), VIDEO_COLLECTION])], media: pictures, caption: [pkg.caption, videoHere(links)].filter(Boolean).join('\n\n') };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const folder = args.find(arg => !arg.startsWith('--'));
  if (!folder) throw new Error('Usage: npm run post -- <post folder> [--to=yapp,patreon] [--live] [--force]');
  const live = args.includes('--live');
  const force = args.includes('--force');
  const to = args.find(arg => arg.startsWith('--to='));
  const targets = to ? to.slice(5).split(',') : ['yapp']; // Gank only when asked for with --to=yapp,ganknow

  const pkg = readPackage(folder);
  if (live) pkg.media = await Promise.all(pkg.media.map(file => PATREON_IMAGE.test(file) ? file : squareVideo(file))); // a video stored with non-square pixels is sent as a square-pixel copy
  if (pkg.publishAt && new Date(pkg.publishAt).getTime() < Date.now() + MIN_SCHEDULE_LEAD_MS) {
    throw new Error(`publishAt ${pkg.publishAt} is in the past or less than 5 minutes away. Pick a later time, or remove it to post now.`);
  }
  const published = readPublished(PUBLISHED_FILE);
  const audience = pkg.visibility === 'public' ? 'PUBLIC' : describeAudience(pkg); // capitals so a public post stands out
  const when = pkg.publishAt ? `SCHEDULED for ${new Date(pkg.publishAt).toLocaleString()}` : 'posts now';
  console.log(`${pkg.name}: "${pkg.title}" | ${audience} | ${pkg.media.length} media file(s) | ${when}${live ? '' : ' | DRY RUN'}`);
  if (pkg.visibility === 'ppv' && (pkg.price as number) < DOCS_PPV_MINIMUM) {
    console.log(`  note: Yapp's docs list a pay-per-view minimum of Rp${DOCS_PPV_MINIMUM}; Yapp will refuse a lower price if your account's minimum is higher.`);
  }

  // A platform that was asked for and cannot take the post counts as a failure, so a partial send never reads as success.
  const queue: string[] = [];
  const failed: string[] = [];
  const skip = (target: string, why: string) => { console.log(`  ${target}: ${why}`); failed.push(target); };
  for (const target of targets) {
    if (!platforms[target]) skip(target, 'unknown platform');
    else if (published[pkg.name]?.[target]?.pending && !force) skip(target, `a send started at ${published[pkg.name][target].at} and was never confirmed: check the platform, then use --force`);
    else if (published[pkg.name]?.[target] && !force) console.log(`  ${target}: already posted at ${published[pkg.name][target].at}, use --force to post again`);
    else if (platforms[target].ready()) skip(target, `not ready, ${platforms[target].ready()}`);
    else {
      if (target === 'patreon') {
        // with turbo.cr connected the videos become links, and the post joins the video collection
        const hasVideo = !turboReady() && videosOf(pkg).length > 0;
        const asPosted = turboReady() ? pkg : { ...pkg, media: pkg.media.filter(file => PATREON_IMAGE.test(file)), categories: hasVideo ? [...new Set([...(pkg.categories ?? []), VIDEO_COLLECTION])] : pkg.categories };
        const blocked = patreonCannotPost(asPosted) ?? await patreonPlanProblem(asPosted);
        if (blocked) { skip(target, `cannot post this as it is, ${blocked}`); continue; }
      }
      if (target === 'ganknow') { try { gankPlanFor(pkg); } catch (error) { skip(target, `cannot post this as it is, ${(error as Error).message}`); continue; } }
      console.log(`  ${target}: ${live ? (pkg.publishAt ? 'will schedule' : 'will post') : 'ready'}`);
      queue.push(target);
    }
  }
  const notPosted = () => new Error(`Not posted to: ${failed.join(', ')}. Fix the reason above and run it again; what already went out is skipped.`);
  if (!live || !queue.length) { if (failed.length) throw notPosted(); return; }

  // --yes is for the dashboard, which asks for confirmation itself before it starts this.
  if (!args.includes('--yes')) {
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`${pkg.publishAt ? 'Schedule' : 'Post'} this ${audience} post to ${queue.join(', ')}${pkg.publishAt ? ` for ${new Date(pkg.publishAt).toLocaleString()}` : ' now'}? (yes/no) `);
    prompt.close();
    if (answer.trim().toLowerCase() !== 'yes') return console.log('Cancelled, nothing posted.');
  }

  // One platform failing must not stop the others, and a rerun skips what already went out (it is recorded per platform).
  for (const target of queue) {
    let platformId: string | void;
    // marked before sending: a run killed after the platform accepted the post but before the record below would otherwise let a rerun post twice
    const before = published[pkg.name]?.[target]; // with --force this is an earlier real post: put it back if this send fails
    published[pkg.name] = { ...published[pkg.name], [target]: { at: new Date().toISOString(), pending: true } };
    writeFileAtomic(PUBLISHED_FILE, JSON.stringify(published, null, 2));
    try { platformId = await platforms[target].publish(pkg); } catch (error) {
      if (error instanceof UnclearSend) { // it may be live: the pending mark stays, so a rerun leaves it alone
        const message = `may have gone out, ${error.message}. Check the platform; if it is not there, run again with --force`;
        console.log(`  ${target}: ${message}`); failed.push(target);
        recordFailure(pkg.name, target, message);
        continue;
      }
      const { [target]: _pending, ...rest } = published[pkg.name]; // a clean failure posted nothing: free it for a retry
      if (before) published[pkg.name] = { ...rest, [target]: before }; else if (Object.keys(rest).length) published[pkg.name] = rest; else delete published[pkg.name];
      writeFileAtomic(PUBLISHED_FILE, JSON.stringify(published, null, 2));
      console.log(`  ${target}: FAILED, ${(error as Error).message}`); failed.push(target);
      recordFailure(pkg.name, target, (error as Error).message); // the dashboard's bell shows it until a retry goes out
      continue;
    }
    clearFailure(pkg.name, target);
    published[pkg.name] = { ...published[pkg.name], [target]: { at: new Date().toISOString(), ...(platformId ? { id: platformId } : {}), ...(pkg.publishAt ? { scheduledFor: pkg.publishAt } : {}) } };
    writeFileAtomic(PUBLISHED_FILE, JSON.stringify(published, null, 2)); // a job stopped mid-write must not leave a broken file that forgets what was posted
    console.log(`  ${target}: ${pkg.publishAt ? 'scheduled' : 'posted'}`);
  }
  if (failed.length) throw notPosted();
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
