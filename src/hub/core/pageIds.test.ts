import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

// Two elements with one id: the page only ever updates the first, so the second silently keeps its starting text.
const html = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'public', 'index.html'), 'utf8');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
const repeated = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
assert.deepStrictEqual(repeated, [], `ids used twice in index.html: ${repeated.join(', ')}`);
console.log('page id tests passed');
