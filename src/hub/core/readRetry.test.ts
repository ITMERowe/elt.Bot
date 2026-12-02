import * as assert from 'assert';
import { readRetry, waitFor } from './readRetry';

(async () => {
  const answers = (...list: (number | Error)[]) => { let calls = 0; return { calls: () => calls, read: async () => { const next = list[calls++]; if (next instanceof Error) throw next; return new Response('', { status: next }); } }; };
  for (const [list, status, calls] of [[[200], 200, 1], [[503, 200], 200, 2], [[new Error('reset'), 200], 200, 2], [[429, 429, 200], 429, 2], [[401, 200], 401, 1]] as [(number | Error)[], number, number][]) {
    const fake = answers(...list);
    assert.deepStrictEqual([(await readRetry(fake.read, 1)).status, fake.calls()], [status, calls]);
  }
  await assert.rejects(readRetry(answers(new Error('a'), new Error('b')).read, 1), /b/); // twice is enough
  assert.deepStrictEqual([waitFor('3', 100), waitFor('999', 100), waitFor(null, 100)], [3000, 30000, 100]);
  console.log('read retry tests passed');
})().catch(error => { console.error(error); process.exit(1); });
