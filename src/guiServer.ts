import http, { IncomingMessage, ServerResponse } from 'http';
import fs from 'fs/promises';
import path from 'path';
import readline from 'readline';
import { ChildProcess, spawn } from 'child_process';
import { createReadStream, createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { MEDIA_FILE } from './hub/outbox';
import { hasYappSession, readCachedTiers, readCachedTierInfo, fetchYappTiers } from './hub/publishers/yapp';
import { listQueue, readPublished } from './hub/queue';
import { listLibrary, movePostsIntoFolder, moveRemovedPosts, readPost } from './hub/library';
import { startBackup, stopBackup, getBackupState } from './hub/backup';
import { fetchYappAnalytics, readCachedAnalytics, monthlyEarnings, dailyEarnings } from './hub/analytics';
import { listProducts } from './hub/products';
import { fetchGankSummary, fetchGankRange, hasGankSession, readCachedGank, GANK_SESSION_FILE } from './hub/gank';
import { rangeRows } from './hub/analytics';
import { daysBetween, isDate } from './hub/range';
import { fetchUsdIdr, rateIsStale, readCachedRate } from './hub/rates';
import { startLogin, cancelLogin, getLoginState } from './hub/yappLogin';
import { startGankLogin, cancelGankLogin, getGankLoginState } from './hub/gankLogin';

const PORT = Number(process.env.GUI_PORT || '4173');
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const OUTBOX_DIR = path.resolve(process.cwd(), 'Outbox');
const SESSION_DIR = path.resolve(process.cwd(), 'data', 'sessions');
const PUBLISHED_FILE = path.resolve(process.cwd(), 'data', 'published.json');
const CONTENT_DIR = path.resolve(process.cwd(), 'Content');
const POSTS_DIR = path.join(CONTENT_DIR, 'posts'); // posts and products are siblings: Content/posts, Content/products
const MIN_SCHEDULE_LEAD_MS = 5 * 60_000;
const POST_NAME = /^[a-z0-9-]{1,80}$/;

let activeProcess: ChildProcess | null = null;
let logs: string[] = [];
let shuttingDown = false;
let shutdownPromptActive = false;

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function appendLog(value: string): void {
  logs.push(value);
  if (logs.length > 300) logs = logs.slice(-300);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

// Revenue as Yapp's Analytics page shows it, from the cache the refresh below writes.
let analyticsRefreshing = false;
let analyticsError = '';
function analyticsSummary() {
  const cached = readCachedAnalytics();
  return {
    refreshing: analyticsRefreshing,
    error: analyticsError,
    fetchedAt: cached?.fetchedAt ?? null,
    allTime: cached?.allTime ?? null,
    last30: cached?.last30 ?? null,
    months: cached ? monthlyEarnings(cached.daily, 6) : [],
    days: cached ? dailyEarnings(cached.daily) : []
  };
}
async function refreshAnalytics(): Promise<void> {
  if (analyticsRefreshing || !hasYappSession()) return;
  analyticsRefreshing = true;
  try {
    await fetchYappAnalytics();
    analyticsError = '';
  } catch (error) {
    analyticsError = error instanceof Error ? error.message : 'Could not read your earnings';
    appendLog(`[GUI] ${analyticsError}`);
  } finally {
    analyticsRefreshing = false;
  }
}

// Gank: the same idea as the Yapp earnings above, in US dollars, read with the saved Gank login token.
let gankRefreshing = false;
let gankError = '';
function gankState() {
  return { ready: hasGankSession(), refreshing: gankRefreshing, error: gankError, summary: readCachedGank() };
}
async function refreshGank(): Promise<void> {
  if (gankRefreshing || !hasGankSession()) return;
  gankRefreshing = true;
  try {
    await fetchGankSummary();
    gankError = '';
  } catch (error) {
    gankError = error instanceof Error ? error.message : 'Could not read Gank';
    appendLog(`[GUI] ${gankError}`);
  } finally {
    gankRefreshing = false;
  }
}

function getStatus() {
  return {
    running: activeProcess !== null,
    logs,
    login: getLoginState(),
    gankLogin: getGankLoginState(),
    backup: getBackupState(),
    analytics: analyticsSummary(),
    gank: gankState(),
    rate: readCachedRate(),
    // Yapp only for now. Patreon and Ganknow publishers are not built.
    posting: [
      { id: 'yapp', name: 'Yapp', ready: hasYappSession(), note: hasYappSession() ? 'Ready' : 'Needs your session', tiers: readCachedTiers(), tierInfo: readCachedTierInfo() }
    ]
  };
}

// args are built by the server from validated values only (post folder name, fixed flags).
function runPost(args: string[]): void {
  if (activeProcess) return;

  const isWindows = process.platform === 'win32';
  const command = isWindows ? 'cmd.exe' : 'npm';
  const commandArgs = isWindows
    ? ['/d', '/s', '/c', `npm.cmd run post -- ${args.join(' ')}`]
    : ['run', 'post', '--', ...args];
  logs = [`[GUI] Starting npm run post -- ${args.join(' ')}`];
  activeProcess = spawn(command, commandArgs, {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  activeProcess.stdout?.on('data', data => appendLog(String(data).trimEnd()));
  activeProcess.stderr?.on('data', data => appendLog(String(data).trimEnd()));
  activeProcess.on('close', code => {
    appendLog(`[GUI] post finished with exit code ${code ?? 'unknown'}`);
    activeProcess = null;
  });
  activeProcess.on('error', error => appendLog(`[GUI] Failed to start job: ${error.message}`));
}

// Posting and session endpoints. They write files and can publish, so they only accept requests that carry the
// dashboard's own header (a page on another site cannot send it without a CORS preflight, which is never answered)
// and a localhost Host header (blocks DNS rebinding).
function trustedRequest(request: IncomingMessage): boolean {
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host || '') && request.headers['x-elt-dashboard'] === '1';
}

async function handlePostApi(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/api/post/') && !url.pathname.startsWith('/api/queue') && !url.pathname.startsWith('/api/library') &&!url.pathname.startsWith('/api/session/') && !url.pathname.startsWith('/api/backup/') && !url.pathname.startsWith('/api/analytics/') && url.pathname !== '/api/products' && url.pathname !== '/api/earnings') return false;
  if (!trustedRequest(request)) {
    sendJson(response, 403, { error: 'Request not allowed' });
    return true;
  }

  try {
    if (url.pathname === '/api/post/draft' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { caption?: string; visibility?: string; tiers?: string[]; price?: number; publishAt?: string | null };
      const caption = (body.caption || '').trim();
      if (!caption || caption.length > 5000) throw new Error('Write a caption (up to 5000 characters)');
      let settings: Record<string, unknown>;
      if (body.visibility === 'public') {
        settings = { visibility: 'public' };
      } else if (body.visibility === 'members') {
        const known = readCachedTiers();
        const tiers = (body.tiers || []).filter(tier => known.includes(tier));
        if (!tiers.length) throw new Error('Pick at least one membership tier (use Refresh from Yapp if the list is empty)');
        settings = { visibility: 'members', tiers };
      } else if (body.visibility === 'ppv') {
        if (!Number.isInteger(body.price) || (body.price as number) < 1) throw new Error('Enter the price in rupiah');
        settings = { visibility: 'ppv', price: body.price };
      } else {
        throw new Error('Choose who can see the post');
      }
      if (body.publishAt) {
        const at = new Date(body.publishAt);
        if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + MIN_SCHEDULE_LEAD_MS) throw new Error('Pick a time at least 5 minutes from now');
        settings.publishAt = at.toISOString();
      }
      const slug = caption.split('\n')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'post';
      const name = `${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${slug}`;
      await fs.mkdir(path.join(OUTBOX_DIR, name), { recursive: true });
      await fs.writeFile(path.join(OUTBOX_DIR, name, 'caption.txt'), caption, 'utf8');
      await fs.writeFile(path.join(OUTBOX_DIR, name, 'post.json'), JSON.stringify(settings), 'utf8');
      sendJson(response, 200, { name });
      return true;
    }

    if (url.pathname === '/api/post/file' && request.method === 'PUT') {
      const name = url.searchParams.get('name') || '';
      const file = path.basename(url.searchParams.get('file') || '').replace(/[^\w.-]/g, '_');
      if (!POST_NAME.test(name) || !MEDIA_FILE.test(file)) throw new Error('Only image and video files can be added');
      if (Number(request.headers['content-length'] || 0) > 4e9) throw new Error('File is too large');
      await fs.access(path.join(OUTBOX_DIR, name));
      await pipeline(request, createWriteStream(path.join(OUTBOX_DIR, name, file)));
      sendJson(response, 200, { ok: true });
      return true;
    }

    if (url.pathname === '/api/post/publish' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { name?: string; live?: boolean; to?: string[] };
      if (activeProcess) {
        sendJson(response, 409, { error: 'Another job is already running' });
        return true;
      }
      if (!POST_NAME.test(body.name || '')) throw new Error('Unknown post');
      await fs.access(path.join(OUTBOX_DIR, body.name as string));
      const to = (body.to || []).filter(id => id === 'yapp');
      if (!to.length) throw new Error('Pick at least one platform that is ready');
      runPost([`Outbox/${body.name}`, `--to=${to.join(',')}`, ...(body.live ? ['--live', '--yes'] : [])]);
      sendJson(response, 202, { ok: true });
      return true;
    }

    if (url.pathname === '/api/library' && request.method === 'GET') {
      sendJson(response, 200, listLibrary(POSTS_DIR));
      return true;
    }

    if (url.pathname === '/api/library/post' && request.method === 'GET') {
      const dir = url.searchParams.get('dir') || '';
      const post = /^[a-z0-9-]{1,150}$/.test(dir) ? readPost(POSTS_DIR, dir) : null;
      if (!post) throw new Error('Unknown post');
      sendJson(response, 200, post);
      return true;
    }

    if (url.pathname === '/api/library/move-removed' && request.method === 'POST') {
      if (activeProcess || getBackupState().state === 'running') throw new Error('Wait for the running job to finish first');
      sendJson(response, 200, { moved: moveRemovedPosts(CONTENT_DIR) });
      return true;
    }

    if (url.pathname === '/api/products' && request.method === 'GET') {
      sendJson(response, 200, { items: listProducts(path.join(CONTENT_DIR, 'products')) });
      return true;
    }

    if (url.pathname === '/api/queue' && request.method === 'GET') {
      sendJson(response, 200, { items: listQueue(OUTBOX_DIR, readPublished(PUBLISHED_FILE)) });
      return true;
    }

    if (url.pathname === '/api/queue/remove' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { name?: string };
      if (!POST_NAME.test(body.name || '')) throw new Error('Unknown post');
      if (activeProcess) throw new Error('A post is being sent right now, try again in a moment');
      const item = listQueue(OUTBOX_DIR, readPublished(PUBLISHED_FILE)).find(entry => entry.name === body.name);
      if (!item) throw new Error('Unknown post');
      // Yapp holds the schedule, so removing our copy would not cancel it and we would lose track of it.
      if (item.state === 'scheduled') throw new Error("This post is scheduled on Yapp. Cancel it in Yapp's Scheduled tab first.");
      await fs.rm(path.join(OUTBOX_DIR, item.name), { recursive: true });
      sendJson(response, 200, { ok: true });
      return true;
    }

    if (url.pathname === '/api/post/tiers' && request.method === 'POST') {
      sendJson(response, 200, { tiers: await fetchYappTiers() });
      return true;
    }

    // One click: opens a Yapp window, saves the session when you are signed in, then loads the tiers.
    if (url.pathname === '/api/session/login' && request.method === 'POST') {
      startLogin(() => {
        appendLog('[GUI] Connected to Yapp');
        void refreshAnalytics();
        fetchYappTiers().catch(error => appendLog(`[GUI] Could not load membership tiers: ${error.message}`));
      });
      sendJson(response, 202, { ok: true });
      return true;
    }
    if (url.pathname === '/api/session/login/cancel' && request.method === 'POST') {
      await cancelLogin();
      sendJson(response, 200, { ok: true });
      return true;
    }

    // Earnings for any date range (Home's range bar): Yapp from its cached daily history, Gank from its dashboard calls.
    if (url.pathname === '/api/earnings' && request.method === 'GET') {
      const today = new Date().toISOString().slice(0, 10);
      const from = url.searchParams.get('from');
      let to = url.searchParams.get('to');
      if (!isDate(from) || !isDate(to) || from > to || daysBetween(from, to) > 4000) throw new Error('Pick a start and an end date');
      if (to > today) to = today;
      if (from > to) throw new Error('That period has not started yet');
      const cached = readCachedAnalytics();
      const yapp = cached ? rangeRows(cached.daily, from, to) : null;
      let gank = null;
      let gankError = '';
      if (hasGankSession()) {
        try { gank = await fetchGankRange(from, to); } catch (error) { gankError = error instanceof Error ? error.message : 'Could not read Gank'; }
      }
      const granularity = (yapp ?? gank)?.granularity ?? 'day';
      // a long range starts where the money starts, not at the first month of the range
      const earlier = [...(yapp?.rows.filter(row => row.total > 0).map(row => row.key) ?? []), ...(gank?.rows.filter(row => row.usd > 0).map(row => row.key) ?? [])].sort()[0];
      const keep = <T extends { key: string }>(rows: T[]) => granularity === 'month' && earlier ? rows.filter(row => row.key >= earlier) : rows;
      sendJson(response, 200, { from, to, granularity, yapp: yapp && { rows: keep(yapp.rows), totals: yapp.totals }, gank: gank && { rows: keep(gank.rows), totals: gank.totals }, gankError });
      return true;
    }

    if (url.pathname === '/api/gank/refresh' && request.method === 'POST') {
      if (!hasGankSession()) throw new Error('Connect Gank first');
      void refreshGank();
      sendJson(response, 202, { ok: true });
      return true;
    }
    // One click: opens a Gank sign-in window and saves the login when you are signed in, then reads tiers and earnings.
    if (url.pathname === '/api/session/gank/login' && request.method === 'POST') {
      startGankLogin(() => { appendLog('[GUI] Connected to Gank'); void refreshGank(); });
      sendJson(response, 202, { ok: true });
      return true;
    }
    if (url.pathname === '/api/session/gank/login/cancel' && request.method === 'POST') {
      await cancelGankLogin();
      sendJson(response, 200, { ok: true });
      return true;
    }
    if (url.pathname === '/api/session/gank' && request.method === 'PUT') {
      const text = await readBody(request);
      if (text.length > 20_000) throw new Error('That file is too large to be a Gank session');
      const file = JSON.parse(text) as { token?: unknown; expiresAt?: unknown };
      if (typeof file.token !== 'string' || !/^(Bearer )?[\w-]+\.[\w-]+\.[\w-]+$/.test(file.token)) throw new Error('That file has no Gank login token');
      await fs.mkdir(SESSION_DIR, { recursive: true });
      await fs.writeFile(GANK_SESSION_FILE, JSON.stringify({ token: file.token, expiresAt: typeof file.expiresAt === 'number' ? file.expiresAt : null, savedAt: new Date().toISOString() }), 'utf8');
      void refreshGank();
      sendJson(response, 200, { ok: true });
      return true;
    }
    if (url.pathname === '/api/analytics/refresh' && request.method === 'POST') {
      if (!hasYappSession()) throw new Error('Connect Yapp first');
      void refreshAnalytics();
      sendJson(response, 202, { ok: true });
      return true;
    }

    if (url.pathname === '/api/backup/start' && request.method === 'POST') {
      if (activeProcess) throw new Error('A post is being sent right now, try again in a moment');
      startBackup(CONTENT_DIR);
      sendJson(response, 202, { ok: true });
      return true;
    }
    if (url.pathname === '/api/backup/stop' && request.method === 'POST') {
      stopBackup();
      sendJson(response, 200, { ok: true });
      return true;
    }

    if (url.pathname === '/api/session/yapp' && request.method === 'PUT') {
      const text = await readBody(request);
      if (text.length > 200_000) throw new Error('That file is too large to be a session');
      const names = ((JSON.parse(text) as { cookies?: { name?: string }[] }).cookies || []).map(cookie => cookie.name);
      if (!names.includes('at') || !names.includes('rt')) throw new Error('That file has no Yapp login cookies (at, rt)');
      await fs.mkdir(SESSION_DIR, { recursive: true });
      await fs.writeFile(path.join(SESSION_DIR, 'yapp.json'), text, 'utf8');
      fetchYappTiers().catch(error => appendLog(`[GUI] Could not load membership tiers: ${error.message}`)); // in the background
      sendJson(response, 200, { ok: true });
      return true;
    }
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : 'Request failed' });
    return true;
  }

  sendJson(response, 404, { error: 'Not found' });
  return true;
}

function stopJob(): void {
  if (!activeProcess) return;
  appendLog('[GUI] Stopping active job...');
  if (process.platform === 'win32' && activeProcess.pid) {
    spawn('taskkill', ['/pid', String(activeProcess.pid), '/t', '/f']);
  } else {
    activeProcess.kill();
  }
}

async function serveStatic(requestPath: string, response: ServerResponse): Promise<void> {
  const requested = requestPath === '/' ? '/index.html' : requestPath;
  const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const extension = path.extname(filePath);
    const contentType = extension === '.html' ? 'text/html; charset=utf-8'
      : extension === '.css' ? 'text/css; charset=utf-8'
        : 'application/javascript; charset=utf-8';
    response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
}

// Thumbnails for the Library: <img> and <video> cannot send the dashboard header, so this read-only route checks the
// localhost Host header and refuses cross-site requests instead. Only Content/<post folder>/<media file> is served.
const MEDIA_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jfif': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
async function serveMedia(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
  const deny = (status: number) => { response.writeHead(status); response.end(); };
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host || '') || request.headers['sec-fetch-site'] === 'cross-site') return deny(403);
  let parts: string[];
  try { parts = pathname.slice('/media/'.length).split('/').map(decodeURIComponent); } catch { return deny(404); }
  if (!(parts.length === 2 || (parts.length === 3 && parts[0] === 'products')) || parts.some(part => !part || part.startsWith('.') || /[\\/:]/.test(part))) return deny(404);
  const type = MEDIA_TYPES[path.extname(parts[parts.length - 1]).toLowerCase()];
  const file = parts[0] === 'products' && parts.length === 3 ? path.resolve(CONTENT_DIR, ...parts) : path.resolve(POSTS_DIR, ...parts);
  if (!type || !file.startsWith(CONTENT_DIR + path.sep)) return deny(404);
  try {
    const { size } = await fs.stat(file);
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || '');
    let start = 0;
    let end = size - 1;
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }); response.end(); return; }
    }
    response.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'private, max-age=3600', ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    createReadStream(file, { start, end }).on('error', () => response.destroy()).pipe(response);
  } catch {
    deny(404);
  }
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

  if (requestUrl.pathname === '/api/status' && request.method === 'GET') {
    sendJson(response, 200, getStatus());
    return;
  }

  if (requestUrl.pathname.startsWith('/media/') && request.method === 'GET') return serveMedia(request, response, requestUrl.pathname);

  if (await handlePostApi(request, response, requestUrl)) return;

  if (requestUrl.pathname === '/api/stop' && request.method === 'POST') {
    stopJob();
    sendJson(response, 200, { ok: true });
    return;
  }

  if (requestUrl.pathname === '/api/shutdown' && request.method === 'POST') {
    sendJson(response, 200, { ok: true });
    setTimeout(shutdown, 50);
    return;
  }

  await serveStatic(requestUrl.pathname, response);
});

// Earnings are read when the dashboard starts if the saved copy is over 15 minutes old, then every 15 minutes while it runs.
const ANALYTICS_MAX_AGE_MS = 15 * 60_000;
const refreshAnalyticsIfStale = () => {
  const cached = readCachedAnalytics();
  if (!cached || Date.now() - new Date(cached.fetchedAt).getTime() > ANALYTICS_MAX_AGE_MS) void refreshAnalytics();
};
const movedPosts = movePostsIntoFolder(CONTENT_DIR); // tidy loose post folders (earlier backups) into Content/posts
if (movedPosts) console.info(`[GUI] Moved ${movedPosts} post folders into Content/posts`);
const refreshGankIfStale = () => {
  const cached = readCachedGank();
  if (!cached || Date.now() - new Date(cached.fetchedAt).getTime() > ANALYTICS_MAX_AGE_MS) void refreshGank();
};
// dollars to rupiah for the Both view (only needed once Gank is connected); a failed fetch keeps the last rate
const refreshRateIfStale = () => {
  if (!hasGankSession() || !rateIsStale(readCachedRate())) return;
  fetchUsdIdr().catch(error => appendLog(`[GUI] ${error instanceof Error ? error.message : 'Could not read the exchange rate'}`));
};
refreshAnalyticsIfStale();
refreshGankIfStale();
refreshRateIfStale();
setInterval(refreshRateIfStale, ANALYTICS_MAX_AGE_MS).unref();
setInterval(refreshAnalyticsIfStale, ANALYTICS_MAX_AGE_MS).unref();
setInterval(refreshGankIfStale, ANALYTICS_MAX_AGE_MS).unref();

server.listen(PORT, '127.0.0.1', () => {
  console.info(`[GUI] Dashboard running at http://127.0.0.1:${PORT}`);
});

function shutdown(): void {
  shuttingDown = true;
  stopJob();
  server.close();
  setTimeout(() => process.exit(0), 250);
}

process.once('SIGINT', () => {
  if (shutdownPromptActive || shuttingDown) return;
  shutdownPromptActive = true;
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  prompt.question('\nTurn off the bot and close the GUI? (y/n) ', answer => {
    prompt.close();
    shutdownPromptActive = false;
    if (answer.trim().toLowerCase() === 'y') shutdown();
    else console.info('[GUI] Shutdown cancelled. Bot and GUI are still running.');
  });
});
process.once('SIGTERM', shutdown);