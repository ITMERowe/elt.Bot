import assert from 'assert';
import { decide, parseChannelIds } from './moderation';

const base = { authorIsBot: false, forbidden: true, mentionsOthers: false, isStaff: false };
assert.strictEqual(decide(base), 'timeout'); // plain chat
assert.strictEqual(decide({ ...base, mentionsOthers: true }), 'ban'); // @everyone, @here or a user
assert.strictEqual(decide({ ...base, forbidden: false }), 'ignore'); // any other channel
assert.strictEqual(decide({ ...base, authorIsBot: true }), 'ignore'); // bots, including this one
assert.strictEqual(decide({ ...base, isStaff: true }), 'ignore'); // staff are never touched
assert.strictEqual(decide({ ...base, isStaff: true, mentionsOthers: true }), 'ignore');

assert.deepStrictEqual(parseChannelIds('123456789012345678, 123456789012345679  123456789012345678'), ['123456789012345678', '123456789012345679']);
assert.deepStrictEqual(parseChannelIds('12345, abc, '), []);
assert.deepStrictEqual(parseChannelIds(undefined), []);
assert.strictEqual(parseChannelIds(Array.from({ length: 9 }, (_, i) => `12345678901234567${i}`).join(',')).length, 5);
console.log('moderation tests passed');
