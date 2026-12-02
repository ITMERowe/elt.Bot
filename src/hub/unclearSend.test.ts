import * as assert from 'assert';
import { sendFinal, UnclearSend } from './unclearSend';

const answer = (status: number) => async () => new Response('x', { status });

(async () => {
  // no answer, a timeout or a server error: the post may be live
  await assert.rejects(sendFinal(async () => { throw new Error('timeout'); }), UnclearSend);
  await assert.rejects(sendFinal(answer(502)), UnclearSend);
  await assert.rejects(sendFinal(answer(408)), UnclearSend);
  // a success or a refusal is a clear answer, left for the caller to judge
  assert.strictEqual((await sendFinal(answer(200))).status, 200);
  assert.strictEqual((await sendFinal(answer(422))).status, 422);
  console.log('unclear send tests passed');
})().catch(error => { console.error(error); process.exit(1); });
