import assert from 'assert';
import { announceable, pendingPosts, postMessage } from './announce';
import { LibraryItem } from '../library/library';

const item = (id: string, createdAt: string, extra: Partial<LibraryItem> = {}) => ({ dir: id, id, title: id, heading: id, visibility: 'public', createdAt, gank: true, gankId: `g${id}`, gankPinned: false, cover: 'media-1.jpg', ...extra }) as LibraryItem;
const items = [item('c', '2026-03-01'), item('a', '2026-01-01'), item('b', '2026-02-01'), item('pin', '2025-01-01', { gankPinned: true }), item('y', '2026-04-01', { gank: false, gankId: null }), item('d', '2026-05-01', { gankId: null })];

assert.deepStrictEqual(announceable(items).map(i => i.id), ['a', 'b', 'c']); // oldest first; pinned, not-on-Gank and id-less ones left out
assert.deepStrictEqual(pendingPosts(items, null), []); // no checkpoint, nothing is announced
assert.deepStrictEqual(pendingPosts(items, '2026-02-01').map(i => i.id), ['c']); // only newer than the checkpoint
assert.deepStrictEqual(pendingPosts(items, '2026-03-01'), []);

const open = postMessage(item('a', '2026-01-01'), '/posts');
assert.strictEqual(open.embed.title, 'New Post: a');
assert.strictEqual(open.embed.url, 'https://ganknow.com/post/ga');
assert.ok(open.extras.image?.replace(/\\/g, '/').endsWith('/posts/a/media-1.jpg'));
assert.strictEqual(postMessage(item('a', '2026-01-01', { gankAudience: { visibility: 'members', tiers: [], price: null } }), '/posts').extras.image, undefined); // public on Yapp, locked on Gank
for (const visibility of ['members', 'ppv'] as const) assert.strictEqual(postMessage(item('a', '2026-01-01', { visibility }), '/posts').extras.image, undefined); // paid pictures never go out
console.log('announce tests passed');
