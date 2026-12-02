import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { ffmpegPath } from './videoThumb';

// A smaller copy of a video for watching in the dashboard (H.264, at most 1280 px on the long side), kept in data/previews on
// this computer. The library's own file is only read: posting always sends the original.
const run = promisify(execFile);
const PREVIEWS = path.join(__dirname, '..', '..', '..', 'data', 'previews');
export const PREVIEW_FILTER = "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'";

export function previewPath(video: string, folder = PREVIEWS): string {
  const { size, mtimeMs } = fs.statSync(video);
  return path.join(folder, `${crypto.createHash('sha1').update(`${path.resolve(video)}|${size}|${mtimeMs}`).digest('hex')}.mp4`);
}

export async function makePreview(video: string, folder = PREVIEWS): Promise<string> {
  const out = previewPath(video, folder);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(folder, { recursive: true });
  const part = out.replace(/\.mp4$/, '.part.mp4');
  try {
    await run(ffmpegPath(), ['-y', '-v', 'error', '-i', video, '-vf', PREVIEW_FILTER, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', part], { timeout: 30 * 60_000, windowsHide: true });
    fs.renameSync(part, out);
  } finally { fs.rmSync(part, { force: true }); }
  return out;
}

// One at a time in the background, so watching never waits and the computer is not swamped.
const waiting = new Set<string>();
const failed = new Set<string>(); // not retried until the app restarts
let chain: Promise<unknown> = Promise.resolve();

// The preview if it is made, else null after queueing it.
export function previewOf(video: string, onError: (message: string) => void): string | null {
  const out = previewPath(video);
  if (fs.existsSync(out)) return out;
  if (!waiting.has(out) && !failed.has(out)) {
    waiting.add(out);
    chain = chain.then(() => makePreview(video)).catch(error => { failed.add(out); onError(`Could not make a preview of ${path.basename(path.dirname(video))}: ${(error as Error).message.split('\n')[0]}`); }).finally(() => waiting.delete(out));
  }
  return null;
}
