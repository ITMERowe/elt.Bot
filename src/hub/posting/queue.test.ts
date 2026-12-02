import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listQueue, queueState, readPublished, resolvePending } from './queue';

const now = new Date('2026-12-01T12:00:00Z');
const later = '2026-12-02T12:00:00.000Z';
const earlier = '2026-11-30T12:00:00.000Z';

assert.strictEqual(queueState(undefined, now), 'draft');
assert.strictEqual(queueState({ yapp: { at: earlier } }, now), 'posted');
assert.strictEqual(queueState({ yapp: { at: earlier, scheduledFor: later } }, now), 'scheduled');
assert.strictEqual(queueState({ yapp: { at: earlier, scheduledFor: earlier } }, now), 'posted'); // its time has passed
assert.strictEqual(queueState({ yapp: { at: earlier, pending: true } }, now), 'draft'); // never confirmed
assert.strictEqual(queueState({ yapp: { at: earlier, pending: true }, ganknow: { at: earlier, scheduledFor: later } }, now), 'scheduled');
// settling an unconfirmed send
const unsure = { a: { yapp: { at: earlier, pending: true }, patreon: { at: earlier } }, b: { yapp: { at: earlier, pending: true } } };
assert.deepStrictEqual(resolvePending(unsure, 'a', 'yapp', true).a, { patreon: { at: earlier }, yapp: { at: earlier } });
assert.deepStrictEqual(resolvePending(unsure, 'a', 'yapp', false).a, { patreon: { at: earlier } });
assert.deepStrictEqual(Object.keys(resolvePending(unsure, 'b', 'yapp', false)), ['a']);
assert.throws(() => resolvePending(unsure, 'a', 'patreon', false), /no unconfirmed send/); // a confirmed post cannot be wiped this way

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-'));
const makePost = (name: string, settings: object, caption = name) => {
  fs.mkdirSync(path.join(outbox, name));
  fs.writeFileSync(path.join(outbox, name, 'caption.txt'), caption);
  fs.writeFileSync(path.join(outbox, name, 'post.json'), JSON.stringify(settings));
};
makePost('20261101-old-posted', { visibility: 'public' });
makePost('20261120-draft', { visibility: 'ppv', price: 25000 });
makePost('20261125-later-slot', { visibility: 'members', tiers: ['Hot & Sticky'], publishAt: later });
makePost('20261126-sooner-slot', { visibility: 'public', publishAt: '2026-12-01T18:00:00.000Z' });
fs.mkdirSync(path.join(outbox, 'not-a-post')); // ignored

const queue = listQueue(outbox, {
  '20261101-old-posted': { yapp: { at: earlier } },
  '20261125-later-slot': { yapp: { at: earlier, scheduledFor: later } },
  '20261126-sooner-slot': { yapp: { at: earlier, scheduledFor: '2026-12-01T18:00:00.000Z' } }
}, now);
assert.deepStrictEqual(queue.map(item => [item.name, item.state]), [
  ['20261126-sooner-slot', 'scheduled'],
  ['20261125-later-slot', 'scheduled'],
  ['20261120-draft', 'draft'],
  ['20261101-old-posted', 'posted']
]);
assert.strictEqual(queue[2].audience, 'pay per view Rp25000');

// a damaged posted record is an error, never an empty record
const publishedFile = path.join(outbox, 'published.json');
assert.deepStrictEqual(readPublished(publishedFile), {});
fs.writeFileSync(publishedFile, '{"half": ');
assert.throws(() => readPublished(publishedFile), /published\.json cannot be read/);
fs.writeFileSync(publishedFile, '{"a":{"yapp":{"at":"x"}}}');
assert.deepStrictEqual(readPublished(publishedFile), { a: { yapp: { at: 'x' } } });
fs.rmSync(publishedFile);

fs.rmSync(outbox, { recursive: true });
console.log('queue tests passed');
