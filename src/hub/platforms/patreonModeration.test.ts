import * as assert from 'assert';
import { isSuspended, unlisted } from './patreonModeration';

// Patreon's moderation statuses, as read 2026-11-24: only the two "suspended" ones are flagged
assert.strictEqual(isSuspended('suspended'), true);
assert.strictEqual(isSuspended('suspended_in_review'), true);
assert.strictEqual(isSuspended('not_being_reviewed'), false);
assert.strictEqual(isSuspended(null), false);
// the posts to look at are the recorded ones missing from Patreon's published list, once each
assert.deepStrictEqual(unlisted(['1', '2', '3', '2'], new Set(['1', '3'])), ['2']);
assert.deepStrictEqual(unlisted([], new Set(['1'])), []);
console.log('patreonModeration tests passed');
