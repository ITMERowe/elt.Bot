import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';

// turbo.cr video hosting. Patreon cannot take our videos, so a video goes to turbo.cr and the post carries its link.
// Connecting: the signed-in /upload page holds the account's upload token and the upload server (read 2026-11-24), so the app
// is given your cookies once, reads the token from that page and keeps only the token. Uploading is turbo.cr's own chunked API
// (static/js/chunked-upload.js): init, PUT each chunk with the upload id, then finish (poll while it answers 202).
const SITE = 'https://turbo.cr';
export const TURBO_FILE = path.join(__dirname, '..', '..', '..', 'data', 'sessions', 'turbo.json');
const UPLOADS_FILE = path.join(__dirname, '..', '..', '..', 'data', 'turbo-uploads.json');
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0';
export const TURBO_MAX_BYTES = 750 * 1024 * 1024;
export const TURBO_VIDEO = /\.(mp4|mov|m4v|mpg)$/i;

export interface TurboSession { token: string; apiBase: string }

// The Cookie header copied from the browser ("a=b; c=d"). A bare value is refused: turbo.cr's cookie name is not guessed.
export const cookieFrom = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/^cookie:\s*/i, '');
  return text && text.length <= 8000 && !/[\r\n]/.test(text) && text.includes('=') ? text : null;
};

// The upload token and the upload server out of the /upload page's script.
export function parseUploadPage(html: string): TurboSession | null {
  const token = html.match(/const token\s*=\s*"([0-9a-f]{16,64})"/i)?.[1];
  if (!token) return null;
  const servers = [...(html.match(/CDN_SERVERS\s*=\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/"([\w-]+)"/g)].map(found => found[1]);
  return { token, apiBase: `https://${servers[0] ?? 'api-v2'}.turbo.cr` };
}

export function readTurbo(): TurboSession | null {
  try {
    const file = JSON.parse(fs.readFileSync(TURBO_FILE, 'utf8'));
    return typeof file.token === 'string' && typeof file.apiBase === 'string' ? { token: file.token, apiBase: file.apiBase } : null;
  } catch { return null; }
}
export const hasTurbo = (): boolean => !!readTurbo();
export const turboReady = (): string | null => (hasTurbo() ? null : 'not connected, add your turbo.cr cookies in Settings');

// Saved only after turbo.cr shows the signed-in upload page for the cookies, so a wrong paste is never stored. The cookies are not kept.
export async function saveTurbo(raw: unknown): Promise<void> {
  const cookie = cookieFrom(raw);
  if (!cookie) throw new Error('That does not look like turbo.cr cookies. Copy the whole Cookie header from your browser (Network tab, any turbo.cr request).');
  const response = await fetch(`${SITE}/upload`, { headers: { Cookie: cookie, 'User-Agent': BROWSER_UA, Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  if (response.status !== 200) throw new Error(`turbo.cr did not show the upload page (${response.status}). Sign in on turbo.cr and copy the cookies again.`);
  const session = parseUploadPage(await response.text());
  if (!session) throw new Error('turbo.cr showed a page with no upload token. Are you signed in on turbo.cr?');
  writeFileAtomic(TURBO_FILE, JSON.stringify({ ...session, savedAt: new Date().toISOString() }));
}

const retryable = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function request(session: TurboSession, method: string, route: string, headers: Record<string, string>, body?: BodyInit, tries = 5): Promise<{ status: number; json: any }> {
  for (let attempt = 1; ; attempt++) {
    let status = 0; let json: any = null;
    try {
      const response = await fetch(session.apiBase + route, { method, headers: { Authorization: `Bearer ${session.token}`, ...headers }, body, signal: AbortSignal.timeout(10 * 60_000) });
      status = response.status;
      try { json = JSON.parse(await response.text()); } catch { json = null; }
    } catch { status = 0; }
    if (!retryable(status) || attempt >= tries) return { status, json };
    await sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)));
  }
}

// Uploads one video and returns its public embed link. Files up to 750 MB; the file is read a chunk at a time.
export async function uploadToTurbo(file: string, session: TurboSession | null = readTurbo(), options: { pollMs?: number } = {}): Promise<{ id: string; url: string }> {
  if (!session) throw new Error('Connect turbo.cr in Settings first.');
  const name = path.basename(file);
  const size = fs.statSync(file).size;
  if (!TURBO_VIDEO.test(name)) throw new Error(`${name} is not a video turbo.cr takes (mp4, mov, m4v, mpg).`);
  if (size > TURBO_MAX_BYTES) throw new Error(`${name} is ${Math.round(size / 1048576)} MB and turbo.cr takes up to 750 MB.`);
  const init = await request(session, 'POST', '/api/file/upload/init', { 'Content-Type': 'application/json' }, JSON.stringify({ filename: name, size, album: 0 }));
  const plan = init.json;
  if (init.status !== 200 || !plan?.success) throw new Error(`turbo.cr refused the upload of ${name} (${init.status}): ${plan?.message ?? 'no answer'}. If this says unauthorized, add your turbo.cr cookies in Settings again.`);

  const fd = fs.openSync(file, 'r');
  try {
    const sendChunks = async (indexes: number[]) => {
      let next = 0;
      const worker = async () => {
        for (;;) {
          const index = indexes[next++];
          if (index === undefined) return;
          const start = index * plan.chunk_size, length = Math.min(plan.chunk_size, size - start);
          const bytes = Buffer.alloc(length);
          fs.readSync(fd, bytes, 0, length, start);
          const sent = await request(session, 'PUT', '/api/file/upload/chunk', { 'X-Upload-Id': plan.id, 'X-Chunk-Index': String(index), 'Content-Type': 'application/octet-stream' }, bytes);
          if (sent.status !== 200 || !sent.json?.success) throw new Error(`turbo.cr refused part ${index + 1} of ${plan.total_chunks} of ${name} (${sent.status}): ${sent.json?.message ?? 'no answer'}`);
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(plan.parallel || 1, indexes.length)) }, worker));
    };
    await sendChunks(Array.from({ length: plan.total_chunks }, (_, index) => index));

    for (let round = 0, polls = 0; ; round++) {
      const done = await request(session, 'POST', '/api/file/upload/finish', { 'X-Upload-Id': plan.id });
      if (done.status === 200 && done.json?.success) return { id: String(done.json.enc_id), url: String(done.json.embed_url || `${SITE}/embed/${done.json.enc_id}`) };
      if (done.status === 202 && ++polls < 1200) { await sleep(options.pollMs ?? 1500); continue; } // still processing
      if (done.status === 409 && done.json?.error === 'incomplete' && done.json.missing?.length && round < 30) { await sendChunks(done.json.missing); continue; }
      throw new Error(`turbo.cr could not finish ${name} (${done.status}): ${done.json?.message ?? 'no answer'}`);
    }
  } finally { fs.closeSync(fd); }
}

// The link for a video: the one from an earlier upload of the same file (by path and size), else a new upload. Remembered in
// data/turbo-uploads.json so a rerun after a failure never uploads a video twice.
export async function turboLinkFor(file: string): Promise<string> {
  const uploads: Record<string, string> = fs.existsSync(UPLOADS_FILE) ? JSON.parse(fs.readFileSync(UPLOADS_FILE, 'utf8')) : {};
  const key = `${path.resolve(file)}|${fs.statSync(file).size}`;
  if (uploads[key]) return uploads[key];
  const { url } = await uploadToTurbo(file);
  uploads[key] = url;
  writeFileAtomic(UPLOADS_FILE, JSON.stringify(uploads, null, 1));
  return url;
}
