import { sidecar, useSidecarRoot } from '../library/sidecar';
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
useSidecarRoot(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'elt-sidecar-')));
import * as path from 'path';

// everything the module saves goes under ./data of the current folder, so the test works in a temporary one
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'notifications-'));
process.chdir(work);
fs.mkdirSync(path.join(work, 'data'));
const n = require('./notifications') as typeof import('./notifications');

// members and sales: changes between two snapshots
const before: import('./notifications').Snapshot = { gank: { members: 14, membership: 100, ppv: 10, products: 5, tips: 0 }, patreon: { members: 3 }, yapp: { membership: 1000, ppv: 50000, products: 0, tips: 0 } };
const after: import('./notifications').Snapshot = { gank: { members: 16, membership: 100, ppv: 22.5, products: 5, tips: 0 }, patreon: { members: 2 }, yapp: { membership: 1000, ppv: 125000, products: 0, tips: 0 } };
const changes = n.changesBetween(before, after, '2026-11-25T10:00:00Z');
assert.deepStrictEqual(changes.map(change => change.title), ['Gank: 2 new members', 'Gank: Pay per view +$12.50', 'Patreon: 1 member left', 'Yapp: Pay per view +Rp75,000']);
assert.deepStrictEqual(changes.map(change => change.level), ['info', 'info', 'warn', 'info']); // a member leaving is a warning
assert.deepStrictEqual(n.changesBetween(before, before, 'x'), []);
assert.deepStrictEqual(n.snapshotFrom({ gank: { subscriptions: 14, allTime: { membership: 100, ppv: 10, products: 5, tips: 0 } }, patreon: { campaign: { patronCount: 3 } } }), { gank: { members: 14, membership: 100, ppv: 10, products: 5, tips: 0 }, patreon: { members: 3 } });

// the first look only remembers; the next one reports what changed, and an event is kept for a week
n.detectChanges(before, new Date('2026-11-25T09:00:00Z'));
assert.deepStrictEqual(n.collectNotifications({ errors: [], flagged: [], published: {}, now: new Date('2026-11-25T09:01:00Z') }), []);
n.detectChanges(after, new Date('2026-11-25T10:00:00Z'));
const listed = n.collectNotifications({ errors: [], flagged: [], published: {}, now: new Date('2026-11-25T10:01:00Z') });
assert.strictEqual(listed.length, 4);
assert.strictEqual(n.collectNotifications({ errors: [], flagged: [], published: {}, now: new Date('2026-12-05T10:00:00Z') }).length, 0); // older than a week: gone

// sends that did not go out: a failure stays until a retry clears it; a send that never finished shows after 15 minutes
const now = new Date('2026-11-25T12:00:00Z');
n.recordFailure('my-post', 'patreon', 'Patreon refused it');
const problems = n.sendProblems({ 'a-post': { yapp: { at: '2026-11-25T11:40:00Z', pending: true } }, 'b-post': { yapp: { at: '2026-11-25T11:58:00Z', pending: true } }, 'c-post': { yapp: { at: '2026-11-25T11:00:00Z' } } }, now);
assert.deepStrictEqual(problems.map(problem => problem.title), ['Not posted to Patreon: my-post', 'Check Yapp: a-post']); // b-post is still sending, c-post is done
n.clearFailure('my-post', 'patreon');
assert.strictEqual(n.sendProblems({}, now).length, 0);

// the order: connection problems, send problems, suspended posts, events, housekeeping
const all = n.collectNotifications({ errors: [{ platform: 'Gank', message: 'Gank login expired' }, { platform: 'Yapp', message: '' }], flagged: [{ id: '9', title: 'Bouncy', status: 'suspended', url: 'https://p/9' }], published: { 'a-post': { yapp: { at: '2026-11-25T11:40:00Z', pending: true } } }, now });
assert.deepStrictEqual(all.map(item => item.kind).slice(0, 3), ['connection', 'post', 'status']);
assert.strictEqual(all[0].detail, 'Gank login expired'); // an empty error is no notification

// housekeeping: a video post with no link, and a post whose picture is under 900 px
const posts = path.join(work, 'posts');
const post = (dir: string, meta: object, files: Record<string, Buffer>) => {
  fs.mkdirSync(path.join(posts, dir), { recursive: true });
  fs.writeFileSync(sidecar(posts, dir, 'meta.json'), JSON.stringify({ type: 'published', ...meta }));
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(posts, dir, name), bytes);
};
const jpeg = (side: number) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 0x11, 8, side >> 8, side & 255, side >> 8, side & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
post('video-no-link', { files: ['media-1.mp4'] }, { 'media-1.mp4': Buffer.from('v') });
post('video-linked', { files: ['media-1.mp4'], turbo: { 'media-1.mp4': 'https://turbo.cr/embed/x' } }, { 'media-1.mp4': Buffer.from('v') });
post('video-on-patreon', { files: ['media-1.mp4'], platforms: { patreon: { id: '1' } } }, { 'media-1.mp4': Buffer.from('v') }); // its link is on Patreon
post('small-picture', { files: ['media-1.jpg'] }, { 'media-1.jpg': jpeg(256) });
post('big-picture', { files: ['media-1.jpg'] }, { 'media-1.jpg': jpeg(2000) });
const house = n.housekeepingFor(posts);
assert.deepStrictEqual(house.map(item => item.title), ['1 video post has no turbo.cr link', '1 post has a picture under 900 px']);
assert.deepStrictEqual(house.map(item => item.detail), ['video-no-link', 'small-picture']);
console.log('notifications tests passed');
