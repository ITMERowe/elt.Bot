import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { makePreview } from './videoPreview';
import { ffmpegPath } from './videoThumb';

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-preview-'));
  const video = path.join(dir, 'tall clip.mov');
  execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=10:duration=1', '-pix_fmt', 'yuv420p', video]);
  const before = fs.readFileSync(video);
  const preview = await makePreview(video, path.join(dir, 'previews'));
  const info = spawnSync(ffmpegPath(), ['-i', preview]).stderr.toString();
  assert.ok(/Video: h264.* 720x1280/.test(info), info); // the long side is 1280, the shape is kept
  assert.ok(fs.readFileSync(video).equals(before)); // the original is only read
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'previews')), [path.basename(preview)]); // no part file left
  assert.strictEqual(await makePreview(video, path.join(dir, 'previews')), preview); // made once
  fs.writeFileSync(path.join(dir, 'broken.mp4'), 'not a video');
  await assert.rejects(makePreview(path.join(dir, 'broken.mp4'), path.join(dir, 'previews')));
  assert.strictEqual(fs.readdirSync(path.join(dir, 'previews')).length, 1);
  fs.rmSync(dir, { recursive: true });
  console.log('video preview tests passed');
})().catch(error => { console.error(error); process.exit(1); });
