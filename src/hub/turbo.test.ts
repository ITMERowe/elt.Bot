import * as assert from 'assert';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { cookieFrom, parseUploadPage, uploadToTurbo } from './turbo';

// the cookie paste and the upload page (shape read from turbo.cr on 2026-11-24)
assert.strictEqual(cookieFrom('Cookie: a=b; c=d'), 'a=b; c=d');
assert.strictEqual(cookieFrom('abcdefghijklmnop1234'), null); // a bare value: the cookie name is unknown
assert.strictEqual(cookieFrom('a=b\nc=d'), null);
assert.deepStrictEqual(parseUploadPage('<script>\n  const token = "154a70f46f798ad25a6a59479cb441b8"\n  const CDN_SERVERS = ["api-v2", "api-v2"];</script>'), { token: '154a70f46f798ad25a6a59479cb441b8', apiBase: 'https://api-v2.turbo.cr' });
assert.strictEqual(parseUploadPage('<html>sign in</html>'), null);

// the chunked upload against a stand-in server: 10 bytes in chunks of 4 (3 parts, 2 at a time), the finish call answers "processing" once
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'turbo-'));
const video = path.join(folder, 'clip.mp4');
fs.writeFileSync(video, '0123456789');
const parts: Record<number, string> = {};
let finishCalls = 0;
const server = http.createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', chunk => chunks.push(chunk));
  request.on('end', () => {
    const body = Buffer.concat(chunks);
    const reply = (status: number, json: object) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(json)); };
    if (request.headers.authorization !== 'Bearer good') return reply(401, { success: false, message: 'unauthorized' });
    if (request.url === '/api/file/upload/init') {
      const asked = JSON.parse(body.toString());
      assert.deepStrictEqual([asked.filename, asked.size], ['clip.mp4', 10]);
      return reply(200, { success: true, id: 'up1', chunk_size: 4, total_chunks: 3, parallel: 2 });
    }
    if (request.url === '/api/file/upload/chunk') {
      assert.strictEqual(request.headers['x-upload-id'], 'up1');
      parts[Number(request.headers['x-chunk-index'])] = body.toString();
      return reply(200, { success: true });
    }
    if (request.url === '/api/file/upload/finish') return ++finishCalls === 1 ? reply(202, {}) : reply(200, { success: true, enc_id: 'AbC123', embed_url: 'https://turbo.cr/embed/AbC123' });
    reply(404, {});
  });
});

server.listen(0, '127.0.0.1', async () => {
  try {
    const apiBase = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const result = await uploadToTurbo(video, { token: 'good', apiBase }, { pollMs: 1 });
    assert.deepStrictEqual(result, { id: 'AbC123', url: 'https://turbo.cr/embed/AbC123' });
    assert.strictEqual(parts[0] + parts[1] + parts[2], '0123456789'); // every part arrived, in order by index
    assert.strictEqual(finishCalls, 2);
    await assert.rejects(uploadToTurbo(video, { token: 'bad', apiBase }), /refused the upload.*401.*unauthorized/);
    fs.writeFileSync(path.join(folder, 'photo.jpg'), 'x');
    await assert.rejects(uploadToTurbo(path.join(folder, 'photo.jpg'), { token: 'good', apiBase }), /not a video/);
    console.log('turbo tests passed');
  } catch (error) { console.error(error); process.exitCode = 1; } finally { server.close(); }
});
