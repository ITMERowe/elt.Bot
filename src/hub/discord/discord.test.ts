import assert from 'assert';
import { cleanChannelId, cleanToken, sendDiscordEmbed } from './discord';

const token = 'MTAyNDU2Nzg5MDEyMzQ1Njc4.GabcDE.' + 'x'.repeat(30);
assert.strictEqual(cleanChannelId(' 123456789012345678 '), '123456789012345678');
assert.strictEqual(cleanChannelId('12345'), null);
assert.strictEqual(cleanChannelId('12345678901234567x'), null);
assert.strictEqual(cleanChannelId(undefined), null);
assert.strictEqual(cleanToken(`Bot ${token}`), token);
assert.strictEqual(cleanToken('short'), null);
assert.strictEqual(cleanToken('has space ' + token), null);

(async () => {
  // a fake Discord: the call goes to the channel's messages route with the bot header and one embed
  const seen: { url: string; auth: string; body: any }[] = [];
  const ok = (async (url: any, init: any) => { seen.push({ url: String(url), auth: init.headers.Authorization, body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); }) as typeof fetch;
  await sendDiscordEmbed({ title: 'Hello' }, { token, channelId: '123456789012345678' }, ok);
  assert.strictEqual(seen[0].url, 'https://discord.com/api/v10/channels/123456789012345678/messages');
  assert.strictEqual(seen[0].auth, `Bot ${token}`);
  assert.strictEqual(seen[0].body.embeds[0].title, 'Hello');

  // each refusal says what to do
  const status = (code: number) => (async () => new Response('', { status: code })) as unknown as typeof fetch;
  for (const [code, words] of [[401, /bot token/], [403, /cannot use that channel/], [404, /no channel/], [429, /rate limit/]] as const) {
    await assert.rejects(sendDiscordEmbed({ title: 'x' }, { token, channelId: '123456789012345678' }, status(code)), words);
  }
  await assert.rejects(sendDiscordEmbed({ title: 'x' }, null), /token and channel/);
  console.log('discord tests passed');
})();
