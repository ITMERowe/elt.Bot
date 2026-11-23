import assert from 'assert';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createWelcomeBanner, HEIGHT, WIDTH } from './welcomeBanner';

(async () => {
  const avatar = createCanvas(64, 64);
  const paint = avatar.getContext('2d');
  paint.fillStyle = '#fc9fb8';
  paint.fillRect(0, 0, 64, 64);
  // a very long name still draws (the title shrinks to fit) and the picture is 900x280
  for (const name of ['Mia', 'A very long display name that does not fit beside the avatar at all']) {
    const png = await createWelcomeBanner({ name, avatar: avatar.toBuffer('image/png'), guildName: 'Test Server', memberCount: 1234 });
    assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
    const image = await loadImage(png);
    assert.deepStrictEqual([image.width, image.height], [WIDTH, HEIGHT]);
  }
  await assert.rejects(createWelcomeBanner({ name: 'x', avatar: Buffer.from('not a picture'), guildName: 'g', memberCount: 1 })); // a bad avatar fails loudly, the caller decides
  console.log('welcome banner tests passed');
})();
