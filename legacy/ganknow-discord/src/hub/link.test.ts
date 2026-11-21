import * as assert from 'assert';
import { linkPosts, normalizeTitle, SourcePost } from './link';

const post = (id: string, title: string, order: number): SourcePost => ({ id, title, order });

assert.strictEqual(normalizeTitle('Hows my gym progress?!'), 'hows my gym progress');

// Exact titles link; repeated titles pair by feed position.
let result = linkPosts(
  [post('g1', 'Front or back?', 0), post('g2', 'front or back', 5), post('g3', 'only here', 6)],
  [post('y1', 'front or back?', 0), post('y2', 'Front or back?', 9), post('y3', 'only there', 10)]
);
assert.deepStrictEqual(result.links.map(l => [l.a.id, l.b.id, l.match]), [['g1', 'y1', 'exact'], ['g2', 'y2', 'exact']]);
assert.deepStrictEqual(result.onlyA.map(p => p.id), ['g3']);
assert.deepStrictEqual(result.onlyB.map(p => p.id), ['y3']);

// A title that is the start of a longer one links; an ambiguous one does not.
result = linkPosts(
  [post('g1', 'Minipack - Spicy Rover', 0), post('g2', 'Minipack - Latex', 1)],
  [post('y1', 'Minipack - Spicy Rover - shot in my bedroom', 0), post('y2', 'Minipack - Latex Tied Up', 1), post('y3', 'Minipack - Latex Maid', 2)]
);
assert.deepStrictEqual(result.links.map(l => [l.a.id, l.b.id, l.match]), [['g1', 'y1', 'prefix']]);
assert.deepStrictEqual(result.onlyA.map(p => p.id), ['g2']);

// Emoji-only titles link when they are the same emoji.
assert.strictEqual(linkPosts([post('g1', '✌️', 0)], [post('y1', '✌', 0)]).links.length, 1);
assert.strictEqual(linkPosts([post('g1', '✌️', 0)], [post('y1', '😛', 0)]).links.length, 0);

// Empty titles never link.
assert.strictEqual(linkPosts([post('g1', '', 0)], [post('y1', '', 0)]).links.length, 0);

console.log('link tests passed');
