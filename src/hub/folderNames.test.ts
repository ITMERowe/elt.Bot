import { sidecar, useSidecarRoot } from './sidecar';
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { humanFolder, humanTitle, uniqueName } from './folderNames';
useSidecarRoot(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'elt-sidecar-')));
import { planHumanRenames } from './library';

// readable names: emoji and characters Windows refuses are dropped, the first letter is a capital, a long title ends on a whole word
assert.strictEqual(humanTitle('💖 Sensei, is this enough?'), 'Sensei, is this enough');
assert.strictEqual(humanTitle('a/b: "c" <d>'), 'A b c d');
assert.strictEqual(humanTitle('   '), 'Untitled');
assert.strictEqual(humanTitle('word '.repeat(30)).length <= 60, true);
assert.ok(!humanTitle('word '.repeat(30)).endsWith(' '));
assert.strictEqual(humanFolder('2026-11-22T10:00:00Z', 'i bought a new sports bra'), '2026-11-22 I bought a new sports bra');
// the same title on the same day: (2), (3); Windows ignores case, so the check does too
assert.strictEqual(uniqueName('2026-01-01 Hi', new Set(['2026-01-01 hi'])), '2026-01-01 Hi (2)');
assert.strictEqual(uniqueName('2026-01-01 Hi', new Set(['2026-01-01 hi', '2026-01-01 hi (2)'])), '2026-01-01 Hi (3)');

// the plan: folders without a readable name are renamed, ones that already have it (or its (2)) are left, equal names stay apart
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-names-'));
const make = (name: string, meta: object) => { fs.mkdirSync(path.join(root, name)); fs.writeFileSync(sidecar(root, name, 'meta.json'), JSON.stringify(meta)); };
make('2026-01-01-old-style-a1b2c3d4', { createdAt: '2026-01-01T00:00:00Z', title: 'Old style' });
make('2026-01-02 Already right', { createdAt: '2026-01-02T00:00:00Z', title: 'Already right' });
make('2026-01-03-twin-aaaa', { createdAt: '2026-01-03T00:00:00Z', title: 'Twin' });
make('2026-01-03-twin-bbbb', { createdAt: '2026-01-03T00:00:00Z', title: 'Twin' });
make('no-meta-folder', {});
const plan = planHumanRenames(root, meta => ({ date: meta.createdAt ?? '', title: meta.title ?? '' }));
assert.deepStrictEqual(plan.map(rename => rename.to).sort(), ['2026-01-01 Old style', '2026-01-03 Twin', '2026-01-03 Twin (2)']);
console.log('folderNames tests passed');
