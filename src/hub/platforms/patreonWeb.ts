import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';
import { readRetry } from '../core/readRetry';
import { sendFinal, UnclearSend } from '../posting/unclearSend';

// Patreon's website calls, for posting: Patreon's public API cannot create posts, so this sends the same requests the site's
// own editor does (captured 2026-11-22 with src/tools/patreonConsole.js). Auth is your logged-in session, pasted by hand in Settings:
// the session_id cookie from your browser (DevTools > Storage > Cookies > patreon.com). It expires, and Patreon may change these
// calls without notice, so every failure says what Patreon answered.
const SITE = 'https://www.patreon.com';
export const PATREON_WEB_FILE = path.join(__dirname, '..', '..', '..', 'data', 'sessions', 'patreon-web.json');
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0';

export interface PatreonWebSession { cookie: string }

// Accepts the bare session_id value or a whole "a=b; c=d" cookie string.
export const cookieFrom = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/^cookie:\s*/i, '');
  if (!text || text.length > 8000 || /[\r\n]/.test(text)) return null;
  return text.includes('=') ? text : /^[\w.%-]{16,}$/.test(text) ? `session_id=${text}` : null;
};

export function readPatreonWeb(): PatreonWebSession | null {
  try {
    const file = JSON.parse(fs.readFileSync(PATREON_WEB_FILE, 'utf8'));
    return typeof file.cookie === 'string' && file.cookie ? { cookie: file.cookie } : null;
  } catch { return null; }
}
export const hasPatreonWeb = (): boolean => !!readPatreonWeb();

// The anti-forgery signature the site sends as x-csrf-signature. It sits in the page's own script data, either as plain JSON
// ("csrfSignature":"…") or, since 2026-11-24, as JSON inside a string with escaped quotes (\"csrf_signature\":\"…\").
export function csrfFrom(html: string): string | null {
  const found = html.match(/csrf_?[sS]ignature\\*["']?\s*[:=]\s*\\*["']([^"'\\]{10,})\\*["']/);
  return found ? found[1] : null;
}

async function csrfFor(session: PatreonWebSession): Promise<string> {
  const response = await fetch(`${SITE}/home`, { headers: { Cookie: session.cookie, 'User-Agent': BROWSER_UA, Accept: 'text/html' }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Patreon refused the page that holds the sign-in check (${response.status}). Paste your session cookie again.`);
  const signature = csrfFrom(await response.text());
  if (!signature) throw new Error('Patreon did not show a signed-in page. Your session cookie may have expired: paste it again.');
  return signature;
}

// One call to Patreon's site API as the signed-in creator. Returns the parsed JSON (or null for an empty answer).
export async function webCall(method: string, route: string, body?: unknown, session: PatreonWebSession | null = readPatreonWeb(), publishes = false): Promise<any> {
  if (!session) throw new Error('Add your Patreon session cookie in Settings first.');
  const headers: Record<string, string> = { Cookie: session.cookie, 'User-Agent': BROWSER_UA, Accept: 'application/json' };
  if (method !== 'GET') {
    headers['x-csrf-signature'] = await csrfFor(session);
    if (body !== undefined) headers['Content-Type'] = 'application/vnd.api+json';
  }
  const send = () => fetch(SITE + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  // only a read is ever tried again
  const response = await (publishes ? sendFinal(send) : method === 'GET' ? readRetry(send) : send());
  if (response.status === 401 || response.status === 403) throw new Error(`Patreon refused ${method} ${route} (${response.status}). Your session cookie may have expired: paste it again.`);
  if (!response.ok) throw new Error(`Patreon refused ${method} ${route} (${response.status}): ${(await response.text()).slice(0, 300)}`);
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch (error) {
    throw publishes ? new UnclearSend(`the answer could not be read (${(error as Error).message})`) : error;
  }
}

// Saves the cookie only after Patreon shows a signed-in page for it, so a wrong paste is never stored.
// Why this signed-in Patreon account cannot post for a creator page, or null when it can.
export function notCreator(me: any): string | null {
  if ((me?.included ?? []).some((item: any) => item.type === 'campaign')) return null;
  const name = String(me?.data?.attributes?.full_name || me?.data?.attributes?.vanity || '').trim();
  return `Patreon is signed in as ${name || 'an account'} with no creator page. Sign in to your creator account on patreon.com, then press Connect Patreon again. The login you had is kept.`;
}

export async function savePatreonWeb(raw: unknown): Promise<void> {
  const cookie = cookieFrom(raw);
  if (!cookie) throw new Error('That does not look like a Patreon cookie. Copy the session_id value from your browser.');
  await csrfFor({ cookie });
  // a login for an account with no creator page cannot post: refused, so it never replaces the creator's working login
  const problem = notCreator(await webCall('GET', '/api/current_user?include=campaign&json-api-version=1.0', undefined, { cookie }));
  if (problem) throw new Error(problem);
  writeFileAtomic(PATREON_WEB_FILE, JSON.stringify({ cookie, savedAt: new Date().toISOString() }));
}
