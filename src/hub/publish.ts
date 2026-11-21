import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline/promises';
import { readPackage, describeAudience, DOCS_PPV_MINIMUM, PostPackage } from './outbox';
import { readPublished } from './queue';
import { hasYappSession, publishToYapp } from './publishers/yapp';
import { gankPlanFor, gankReady, publishToGank } from './publishers/gank';

// npm run post -- Outbox/my-post [--to=yapp] [--live] [--force]
// Without --live nothing is posted: it only shows what would go where.
// A post with "publishAt" in post.json is scheduled on the platform instead of posted now.
const PUBLISHED_FILE = path.join(__dirname, '..', '..', 'data', 'published.json');
const MIN_SCHEDULE_LEAD_MS = 5 * 60_000; // a slot that is about to pass can expire while the browser is working

interface Platform {
  ready: () => string | null; // null when ready, otherwise what is missing
  publish: (pkg: PostPackage) => Promise<void>;
}

const platforms: Record<string, Platform> = {
  yapp: {
    ready: () => (hasYappSession() ? null : 'no session, put the exported file at data/sessions/yapp.json'),
    publish: publishToYapp
  },
  ganknow: { ready: gankReady, publish: publishToGank }
};
// Patreon has no API for creating posts, so it has no publisher yet.
const NOT_BUILT = ['patreon'];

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
    if (NOT_BUILT.includes(target)) console.log(`  ${target}: not built yet`);
    else if (!platforms[target]) console.log(`  ${target}: unknown platform`);
    else if (published[pkg.name]?.[target] && !force) console.log(`  ${target}: already posted at ${published[pkg.name][target].at}, use --force to post again`);
    else if (platforms[target].ready()) console.log(`  ${target}: not ready, ${platforms[target].ready()}`);
    else {
      let why = '';
      if (target === 'ganknow') { try { gankPlanFor(pkg); } catch (error) { console.log(`  ganknow: cannot post this as it is, ${(error as Error).message}`); continue; } why = ' (Gank posting is not connected yet, so a live run stops before sending)'; }
      console.log(`  ${target}: ${live ? (pkg.publishAt ? 'will schedule' : 'will post') : 'ready'}${why}`);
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

  for (const target of queue) {
    await platforms[target].publish(pkg);
    published[pkg.name] = { ...published[pkg.name], [target]: { at: new Date().toISOString(), ...(pkg.publishAt ? { scheduledFor: pkg.publishAt } : {}) } };
    fs.mkdirSync(path.dirname(PUBLISHED_FILE), { recursive: true });
    fs.writeFileSync(PUBLISHED_FILE, JSON.stringify(published, null, 2));
    console.log(`  ${target}: ${pkg.publishAt ? 'scheduled' : 'posted'}`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
