import * as fs from 'fs';
import { writeFileAtomic } from './atomic';
import * as path from 'path';
import * as readline from 'readline/promises';
import { readPackage, describeAudience, DOCS_PPV_MINIMUM, PostPackage } from './outbox';
import { readPublished } from './queue';
import { hasYappSession, publishToYapp } from './publishers/yapp';
import { gankPlanFor, gankReady, publishToGank } from './publishers/gank';
import { patreonCannotPost, patreonReady, publishToPatreon } from './publishers/patreon';

// npm run post -- Outbox/my-post [--to=yapp] [--live] [--force]
// Without --live nothing is posted: it only shows what would go where.
// A post with "publishAt" in post.json is scheduled on the platform instead of posted now.
const PUBLISHED_FILE = path.join(__dirname, '..', '..', 'data', 'published.json');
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
  patreon: { ready: patreonReady, publish: pkg => publishToPatreon(pkg) }
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const folder = args.find(arg => !arg.startsWith('--'));
  if (!folder) throw new Error('Usage: npm run post -- <post folder> [--to=yapp,patreon] [--live] [--force]');
  const live = args.includes('--live');
  const force = args.includes('--force');
  const to = args.find(arg => arg.startsWith('--to='));
  const targets = to ? to.slice(5).split(',') : ['yapp']; // Gank only when asked for with --to=yapp,ganknow

  const pkg = readPackage(folder);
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

  const queue: string[] = [];
  for (const target of targets) {
    if (!platforms[target]) console.log(`  ${target}: unknown platform`);
    else if (published[pkg.name]?.[target] && !force) console.log(`  ${target}: ${published[pkg.name][target].pending ? 'a send started' : 'already posted'} at ${published[pkg.name][target].at}${published[pkg.name][target].pending ? ' and never finished: check the platform, then use --force' : ', use --force to post again'}`);
    else if (platforms[target].ready()) console.log(`  ${target}: not ready, ${platforms[target].ready()}`);
    else {
      if (target === 'patreon') { const blocked = patreonCannotPost(pkg); if (blocked) { console.log(`  patreon: cannot post this as it is, ${blocked}`); continue; } }
      if (target === 'ganknow') { try { gankPlanFor(pkg); } catch (error) { console.log(`  ganknow: cannot post this as it is, ${(error as Error).message}`); continue; } }
      console.log(`  ${target}: ${live ? (pkg.publishAt ? 'will schedule' : 'will post') : 'ready'}`);
      queue.push(target);
    }
  }
  if (!live || !queue.length) return;

  // --yes is for the dashboard, which asks for confirmation itself before it starts this.
  if (!args.includes('--yes')) {
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`${pkg.publishAt ? 'Schedule' : 'Post'} this ${audience} post to ${queue.join(', ')}${pkg.publishAt ? ` for ${new Date(pkg.publishAt).toLocaleString()}` : ' now'}? (yes/no) `);
    prompt.close();
    if (answer.trim().toLowerCase() !== 'yes') return console.log('Cancelled, nothing posted.');
  }

  // One platform failing must not stop the others, and a rerun skips what already went out (it is recorded per platform).
  const failed: string[] = [];
  for (const target of queue) {
    let platformId: string | void;
    // marked before sending: a run killed after the platform accepted the post but before the record below would otherwise let a rerun post twice
    const before = published[pkg.name]?.[target]; // with --force this is an earlier real post: put it back if this send fails
    published[pkg.name] = { ...published[pkg.name], [target]: { at: new Date().toISOString(), pending: true } };
    writeFileAtomic(PUBLISHED_FILE, JSON.stringify(published, null, 2));
    try { platformId = await platforms[target].publish(pkg); } catch (error) {
      const { [target]: _pending, ...rest } = published[pkg.name]; // a clean failure posted nothing: free it for a retry
      if (before) published[pkg.name] = { ...rest, [target]: before }; else if (Object.keys(rest).length) published[pkg.name] = rest; else delete published[pkg.name];
      writeFileAtomic(PUBLISHED_FILE, JSON.stringify(published, null, 2));
      console.log(`  ${target}: FAILED, ${(error as Error).message}`); failed.push(target); continue;
    }
    published[pkg.name] = { ...published[pkg.name], [target]: { at: new Date().toISOString(), ...(platformId ? { id: platformId } : {}), ...(pkg.publishAt ? { scheduledFor: pkg.publishAt } : {}) } };
    writeFileAtomic(PUBLISHED_FILE, JSON.stringify(published, null, 2)); // a job stopped mid-write must not leave a broken file that forgets what was posted
    console.log(`  ${target}: ${pkg.publishAt ? 'scheduled' : 'posted'}`);
  }
  if (failed.length) throw new Error(`Not posted to: ${failed.join(', ')}. Fix the reason above and run it again; what already went out is skipped.`);
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
