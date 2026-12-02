import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';

// The thumbnail of a video post on Patreon: the video's 30th frame, saved as a picture (data/video-thumbs/). Needs ffmpeg.
const run = promisify(execFile);
const THUMBS = path.join(__dirname, '..', '..', '..', 'data', 'video-thumbs');
const FRAME = 30;

// The copy that comes with the app (ffmpeg-static). Else ffmpeg on the PATH, or where winget puts it (a shell opened before the install has no PATH entry yet)
export function ffmpegPath(): string {
  try { const bundled: string | null = require('ffmpeg-static'); if (bundled && fs.existsSync(bundled)) return bundled; } catch { /* not installed: look on this computer */ }
  const packages = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const dir of fs.readdirSync(packages).filter(name => name.startsWith('Gyan.FFmpeg'))) {
      for (const build of fs.readdirSync(path.join(packages, dir)).filter(name => name.startsWith('ffmpeg'))) {
        const exe = path.join(packages, dir, build, 'bin', 'ffmpeg.exe');
        if (fs.existsSync(exe)) return exe;
      }
    }
  } catch { /* no winget install: fall back to the PATH */ }
  return 'ffmpeg';
}

// The blur scales with the picture (a sixtieth of its short side, two passes; the user picked it from three samples).
const BLUR = 'boxblur=min(w\\,h)/60:2'; // boxblur's own variables are w and h

// The picture for a video, made once per file (by path and size) and reused. A video shorter than 30 frames gives its first frame.
// blur: the same frame, heavily blurred (for a post Patreon will not take unblurred).
export async function videoThumbnail(video: string, options: { blur?: boolean } = {}): Promise<string> {
  const key = crypto.createHash('sha1').update(`${path.resolve(video)}|${fs.statSync(video).size}|${options.blur ? BLUR : ''}`).digest('hex').slice(0, 16);
  const out = path.join(THUMBS, `${key}.jpg`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(THUMBS, { recursive: true });
  const exe = ffmpegPath();
  const after = options.blur ? `,${BLUR}` : '';
  const grab = (filter: string) => run(exe, ['-y', '-v', 'error', '-i', video, '-vf', filter, '-frames:v', '1', '-q:v', '2', out], { timeout: 120_000 });
  try { await grab(`select=eq(n\\,${FRAME - 1})${after}`); } catch (error) { throw new Error(`ffmpeg could not read ${path.basename(video)}: ${(error as Error).message.split('\n')[0]}. Run npm install to restore the FFmpeg that comes with the app.`); }
  if (!fs.existsSync(out)) await grab(options.blur ? BLUR : 'null'); // fewer than 30 frames
  if (!fs.existsSync(out)) throw new Error(`ffmpeg made no picture from ${path.basename(video)}`);
  return out;
}

// A heavily blurred copy of a picture, made once per file and reused.
export async function blurredPicture(picture: string): Promise<string> {
  const key = crypto.createHash('sha1').update(`${path.resolve(picture)}|${fs.statSync(picture).size}|${BLUR}`).digest('hex').slice(0, 16);
  const out = path.join(THUMBS, `${key}.jpg`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(THUMBS, { recursive: true });
  try { await run(ffmpegPath(), ['-y', '-v', 'error', '-i', picture, '-vf', BLUR, '-frames:v', '1', '-q:v', '3', out], { timeout: 120_000 }); } catch (error) { throw new Error(`ffmpeg could not blur ${path.basename(picture)}: ${(error as Error).message.split('\n')[0]}`); }
  return out;
}
