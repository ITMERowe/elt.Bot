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
import { linkPatreonPosts } from './hub/patreonLinks';
import { fetchYappAnalytics, readCachedAnalytics, monthlyEarnings, dailyEarnings } from './hub/analytics';
import { listProducts, productEntries } from './hub/products';
import { fetchPatreonEarnings, fetchPatreonSummary, hasPatreonSession, readCachedPatreon, savePatreonToken } from './hub/patreon';
import { hasPatreonWeb, savePatreonWeb } from './hub/patreonWeb';
import { fetchGankSummary, fetchGankRange, fetchGankCategories, hasGankSession, readCachedGank, GANK_SESSION_FILE } from './hub/gank';
import { rangeRows } from './hub/analytics';
import { daysBetween, granularityFor, isDate } from './hub/range';
import { fetchUsdIdr, rateIsStale, readCachedRate } from './hub/rates';
import { startLogin, cancelLogin, getLoginState } from './hub/yappLogin';
import { gankSessionFromStorage } from './hub/gank';
import { startGankLogin, cancelGankLogin, getGankLoginState } from './hub/gankLogin';
import { isInside, isLocalHost, isTrusted } from './hub/guard';
import { writeFileAtomic } from './hub/atomic';
import { hasDiscord, readDiscord, saveDiscord, sendDiscordEmbed, sendDiscordText } from './hub/discord';
import { announceNew, pendingState, skipPending } from './hub/announce';
import { botState, botWanted, previewBanner, readModeration, setModeration, setWelcome, startBot, stopBot } from './hub/discordBot';
import { parseChannelIds } from './hub/moderation';
import { createHash, randomBytes } from 'crypto';

const PORT = Number(process.env.GUI_PORT || '4173');
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const OUTBOX_DIR = path.resolve(process.cwd(), 'Outbox');
const SESSION_DIR = path.resolve(process.cwd(), 'data', 'sessions');
const PUBLISHED_FILE = path.resolve(process.cwd(), 'data', 'published.json');
const CONTENT_DIR = path.resolve(process.cwd(), 'Content');
const POSTS_DIR = path.join(CONTENT_DIR, 'posts'); // posts and products are siblings: Content/posts, Content/products
const THUMB_DIR = path.resolve(process.cwd(), 'data', 'thumbs');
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

const MAX_BODY_BYTES = 1_000_000; // the largest JSON body is a Yapp session (200 KB); files go through the upload route
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('That request is too large');
    chunks.push(Buffer.from(chunk));
  }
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

// Patreon: read-only (its API cannot create posts), with the Creator's Access Token saved from Settings.
let patreonRefreshing = false;
let patreonError = '';
const patreonState = () => ({ ready: hasPatreonSession(), canPost: hasPatreonWeb(),refreshing: patreonRefreshing, error: patreonError, summary: readCachedPatreon() });
async function refreshPatreon(): Promise<void> {
  if (patreonRefreshing || !hasPatreonSession()) return;
  patreonRefreshing = true;
  try {
    await fetchPatreonSummary();
    patreonError = '';
  } catch (error) {
    patreonError = error instanceof Error ? error.message : 'Could not read Patreon';
    appendLog(`[GUI] ${patreonError}`);
  } finally {
    patreonRefreshing = false;
  }
}

function getStatus() {
  const yappReady = hasYappSession();
  return {
    running: activeProcess !== null,
    logs,
    login: getLoginState(),
    gankLogin: getGankLoginState(),
    backup: getBackupState(),
    analytics: analyticsSummary(),
    gank: gankState(),
    patreon: patreonState(),
    discord: { ready: hasDiscord(), channel: readDiscord()?.channelName ?? '', welcome: botState() },
    rate: readCachedRate(),
    // Only Yapp's tiers and readiness are read from here; Gank and Patreon readiness come from `gank` and `patreon` above.
    posting: [
      { id: 'yapp', name: 'Yapp', ready: yappReady, note: yappReady ? 'Ready' : 'Needs your session', tiers: readCachedTiers(), tierInfo: readCachedTierInfo() }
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
    // A post that went out is not in the library until a backup reads it (it is quick: only what is new is saved), so run one now.
    if (args.includes('--live')) { try { startBackup(CONTENT_DIR); } catch { /* no Yapp or Gank login to back up from */ } }
  });
  activeProcess.on('error', error => appendLog(`[GUI] Failed to start job: ${error.message}`));
}

// Posting and session endpoints. They write files and can publish, so they only accept requests that carry the
// dashboard's own header (a page on another site cannot send it without a CORS preflight, which is never answered)
// and a localhost Host header (blocks DNS rebinding).
const localHost = (request: IncomingMessage): boolean => isLocalHost(request.headers.host);
const trustedRequest = (request: IncomingMessage): boolean => isTrusted(request.headers.host, request.headers['x-elt-dashboard']);

async function handlePostApi(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  // every /api route is handled here except the two job controls below; the default-deny check in the request handler has already run
  if (!url.pathname.startsWith('/api/') || url.pathname === '/api/stop' || url.pathname === '/api/shutdown') return false;
  try {
    if (url.pathname === '/api/post/draft' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { caption?: string; visibility?: string; tiers?: string[]; price?: number; publishAt?: string | null; categories?: string[]; title?: string; priceUsd?: number };
      const caption = (body.caption || '').trim();
      const title = (body.title || '').trim();
      if (!title && !caption) throw new Error('Write a title first');
      if (title.length > 200 || caption.length > 5000) throw new Error('The title can be 200 characters and the caption 5000');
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
        const usd = body.priceUsd;
        if (typeof usd !== 'number' || !(usd >= 0.01) || Math.abs(usd * 100 - Math.round(usd * 100)) > 1e-6) throw new Error('Enter the price in dollars, up to two decimals');
        settings = { visibility: 'ppv', price: body.price, priceUsd: usd }; // Yapp posts the rupiah, Gank and Patreon the dollars
      } else {
        throw new Error('Choose who can see the post');
      }
      const categories = [...new Set((Array.isArray(body.categories) ? body.categories : []).filter((name): name is string => typeof name === 'string').map(name => name.trim().slice(0, 60)).filter(Boolean))].slice(0, 10);
      if (categories.length) settings.categories = categories;
      if (title) settings.title = title;
      if (body.publishAt) {
        const at = new Date(body.publishAt);
        if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + MIN_SCHEDULE_LEAD_MS) throw new Error('Pick a time at least 5 minutes from now');
        settings.publishAt = at.toISOString();
      }
      const slug = (title || caption).split('\n')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'post';
      // the random tail keeps two drafts with the same first line in the same second apart, and mkdir without recursive refuses a folder that exists
      const name = `${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${slug}-${randomBytes(2).toString('hex')}`;
      await fs.mkdir(OUTBOX_DIR, { recursive: true });
      await fs.mkdir(path.join(OUTBOX_DIR, name));
      await fs.writeFile(path.join(OUTBOX_DIR, name, 'caption.txt'), caption, 'utf8');
      await fs.writeFile(path.join(OUTBOX_DIR, name, 'post.json'), JSON.stringify(settings), 'utf8');
      sendJson(response, 200, { name });
      return true;
    }

    if (url.pathname === '/api/post/file' && request.method === 'PUT') {
      const name = url.searchParams.get('name') || '';
      const file = path.basename(url.searchParams.get('file') || '').replace(/[^\w.-]/g, '_');
      if (!POST_NAME.test(name) || !MEDIA_FILE.test(file)) throw new Error('Only image and video files can be added');
      // a declared length bounds the upload (without one the body could be any size)
      const length = Number(request.headers['content-length'] || 0);
      if (!length) throw new Error('The file has no size, so it cannot be added');
      if (length > 4e9) throw new Error('File is too large');
      await fs.access(path.join(OUTBOX_DIR, name));
      const target = path.join(OUTBOX_DIR, name, file);
      try {
        await pipeline(request, createWriteStream(`${target}.part`)); // an upload that stops half way never looks like a media file
        await fs.rename(`${target}.part`, target);
      } catch (error) {
        await fs.rm(`${target}.part`, { force: true });
        throw error;
      }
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
      const to = (body.to || []).filter(id => id === 'yapp' || id === 'ganknow' || id === 'patreon');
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
      const post = dir.length <= 200 && !dir.startsWith('.') && !/[\\/:*?"<>|]/.test(dir) ? readPost(POSTS_DIR, dir) : null; // a folder name is readable text now, but never a path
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
      sendJson(response, 200, { items: productEntries(listProducts(path.join(CONTENT_DIR, 'products')), readCachedGank()?.products) });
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

    // Gank's post categories for the composer's picker.
    if (url.pathname === '/api/post/categories' && request.method === 'POST') {
      sendJson(response, 200, { categories: await fetchGankCategories() });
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
      // the day after today in UTC: it is already "today" east of UTC (Jakarta between midnight and 07:00), and the dashboard sends its own local date
      const today = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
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
      const granularity = (yapp ?? gank)?.granularity ?? granularityFor(from, to);
      let patreon = null; // an estimate from members' last charges (see fetchPatreonEarnings)
      if (hasPatreonSession() && readCachedPatreon()) {
        try { patreon = await fetchPatreonEarnings(from, to, granularity); } catch { /* Home shows Yapp and Gank without it */ }
      }
      // a long range starts where the money starts, not at the first month of the range
      const earlier = [...(yapp?.rows.filter(row => row.total > 0).map(row => row.key) ?? []), ...(gank?.rows.filter(row => row.usd > 0).map(row => row.key) ?? []), ...(patreon?.rows.filter(row => row.usd > 0).map(row => row.key) ?? [])].sort()[0];
      const keep = <T extends { key: string }>(rows: T[]) => granularity === 'month' && earlier ? rows.filter(row => row.key >= earlier) : rows;
      sendJson(response, 200, { from, to, granularity, yapp: yapp && { rows: keep(yapp.rows), totals: yapp.totals }, gank: gank && { rows: keep(gank.rows), totals: gank.totals }, patreon: patreon && { rows: keep(patreon.rows), totals: patreon.totals }, gankError });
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
      const session = gankSessionFromStorage(file.token, file.expiresAt);
      if (!session) throw new Error('That file has no Gank login token');
      writeFileAtomic(GANK_SESSION_FILE, JSON.stringify({ ...session, savedAt: new Date().toISOString() }));
      void refreshGank();
      sendJson(response, 200, { ok: true });
      return true;
    }
    // The token is checked against Patreon before it is saved, so a wrong one is refused with the reason.
    if (url.pathname === '/api/session/patreon' && request.method === 'PUT') {
      const text = await readBody(request);
      if (text.length > 2_000) throw new Error('That is too long to be a Patreon token');
      await savePatreonToken((JSON.parse(text || '{}') as { accessToken?: unknown }).accessToken);
      patreonError = '';
      sendJson(response, 200, { ok: true });
      return true;
    }
    // The session cookie that lets the app post to Patreon (its API cannot). Checked against Patreon before it is saved.
    if (url.pathname === '/api/session/patreon-web' && request.method === 'PUT') {
      const text = await readBody(request);
      if (text.length > 9_000) throw new Error('That is too long to be a Patreon cookie');
      await savePatreonWeb((JSON.parse(text || '{}') as { cookie?: unknown }).cookie);
      sendJson(response, 200, { ok: true });
      return true;
    }
    // The Discord bot token and channel, checked against Discord before they are saved.
    if (url.pathname === '/api/session/discord' && request.method === 'PUT') {
      const text = await readBody(request);
      if (text.length > 2_000) throw new Error('That is too long to be a Discord token');
      const body = JSON.parse(text || '{}') as { token?: unknown; channelId?: unknown };
      const channel = await saveDiscord(body.token, body.channelId);
      if (botWanted()) startBot().catch(error => appendLog(`[GUI] Discord: ${error.message}`)); // the new login replaces the old one
      sendJson(response, 200, { channel });
      return true;
    }
    // Welcome new members: logs the bot in (it needs the Server Members intent) and posts a banner when someone joins.
    if (url.pathname === '/api/discord/welcome' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { on?: unknown };
      if (!hasDiscord()) throw new Error('Connect Discord first');
      await setWelcome(body.on === true);
      sendJson(response, 200, botState());
      return true;
    }
    // The forbidden channel: the bot punishes anyone who posts there (see hub/moderation.ts). Off until switched on here.
    if (url.pathname === '/api/discord/moderation' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { on?: unknown; channelIds?: unknown };
      if (!hasDiscord()) throw new Error('Connect Discord first');
      await setModeration(body.on === true, parseChannelIds(body.channelIds));
      sendJson(response, 200, botState());
      return true;
    }
    // The old bot's warning, posted in the first forbidden channel so people know before they are punished.
    if (url.pathname === '/api/discord/warning' && request.method === 'POST') {
      const [channelId] = readModeration().channelIds;
      if (!channelId) throw new Error('Add the ID of the forbidden channel first.');
      await sendDiscordText('\u26a0\ufe0f **Warning:** This channel is not for chatting. Please do not post messages here. Messages in this channel may result in an automatic ban.', channelId);
      sendJson(response, 200, { ok: true });
      return true;
    }
    // A sample banner, drawn here and shown in the page; nothing is sent to Discord.
    if (url.pathname === '/api/discord/welcome/preview' && request.method === 'POST') {
      sendJson(response, 200, { image: `data:image/png;base64,${(await previewBanner()).toString('base64')}` });
      return true;
    }
    if (url.pathname === '/api/discord/pending' && request.method === 'GET') {
      sendJson(response, 200, pendingState(listLibrary(POSTS_DIR).items));
      return true;
    }
    // "skip" also starts the checkpoint (nothing is announced before it exists); "send" posts the pending Gank posts, oldest first.
    if (url.pathname === '/api/discord/announce' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request) || '{}') as { action?: string };
      if (!hasDiscord()) throw new Error('Connect Discord first');
      const items = listLibrary(POSTS_DIR).items;
      if (body.action === 'skip') { skipPending(items); sendJson(response, 200, { sent: 0, left: 0 }); return true; }
      if (body.action !== 'send') throw new Error('Unknown action');
      sendJson(response, 200, await announceNew(items, POSTS_DIR));
      return true;
    }
    if (url.pathname === '/api/discord/test' && request.method === 'POST') {
      await sendDiscordEmbed({ title: 'elt.Bot is connected', description: 'A test message from the dashboard.' });
      sendJson(response, 200, { ok: true });
      return true;
    }
    if (url.pathname === '/api/patreon/refresh' && request.method === 'POST') {
      if (!hasPatreonSession()) throw new Error('Add your Patreon token first');
      void refreshPatreon();
      sendJson(response, 202, { ok: true });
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
      writeFileAtomic(path.join(SESSION_DIR, 'yapp.json'), text);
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
  if (!isInside(PUBLIC_DIR, filePath)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const extension = path.extname(filePath);
    const contentType = extension === '.html' ? 'text/html; charset=utf-8'
      : extension === '.css' ? 'text/css; charset=utf-8'
        : extension === '.ico' ? 'image/x-icon'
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
// The list covers are 44px boxes, but the saved pictures are full size (3 to 5 MB, up to 4500 px wide). With ?w=<pixels> an image is served
// as a small JPEG made once and kept in data/thumbs, so a page of rows loads in kilobytes instead of tens of megabytes.
async function thumbnailOf(file: string, width: number): Promise<string> {
  const { mtimeMs, size } = await fs.stat(file);
  const cached = path.join(THUMB_DIR, `${createHash('sha1').update(`${file}|${mtimeMs}|${size}|${width}`).digest('hex')}.jpg`);
  try { await fs.access(cached); return cached; } catch { /* not made yet */ }
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const image = await loadImage(file);
  const scale = Math.min(1, width / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  await fs.mkdir(THUMB_DIR, { recursive: true });
  await fs.writeFile(cached, canvas.toBuffer('image/jpeg', 80));
  return cached;
}
async function serveMedia(request: IncomingMessage, response: ServerResponse, pathname: string, query: URLSearchParams): Promise<void> {
  const deny = (status: number) => { response.writeHead(status); response.end(); };
  if (!localHost(request) || request.headers['sec-fetch-site'] === 'cross-site') return deny(403);
  let parts: string[];
  try { parts = pathname.slice('/media/'.length).split('/').map(decodeURIComponent); } catch { return deny(404); }
  if (!(parts.length === 2 || (parts.length === 3 && parts[0] === 'products')) || parts.some(part => !part || part.startsWith('.') || /[\\/:]/.test(part))) return deny(404);
  const type = MEDIA_TYPES[path.extname(parts[parts.length - 1]).toLowerCase()];
  const file = parts[0] === 'products' && parts.length === 3 ? path.resolve(CONTENT_DIR, ...parts) : path.resolve(POSTS_DIR, ...parts);
  if (!type || !isInside(CONTENT_DIR, file)) return deny(404);
  const width = Number(query.get('w'));
  if (width >= 16 && width <= 1600 && type.startsWith('image/') && type !== 'image/gif') {
    try {
      const small = await thumbnailOf(file, Math.round(width));
      response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
      createReadStream(small).on('error', () => response.destroy()).pipe(response);
      return;
    } catch { /* a picture that cannot be shrunk is served as it is, below */ }
  }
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
    if (!localHost(request)) return sendJson(response, 403, { error: 'Request not allowed' }); // blocks DNS rebinding
    sendJson(response, 200, getStatus());
    return;
  }

  // Default deny: every other /api route needs the dashboard header, so a route added later cannot be left open.
  if (requestUrl.pathname.startsWith('/api/') && !trustedRequest(request)) return sendJson(response, 403, { error: 'Request not allowed' });

  if (requestUrl.pathname.startsWith('/media/') && request.method === 'GET') return serveMedia(request, response, requestUrl.pathname, requestUrl.searchParams);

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
try { linkPatreonPosts(CONTENT_DIR); } catch { /* the Patreon badges are filled in by the next backup */ }
if (movedPosts) console.info(`[GUI] Moved ${movedPosts} post folders into Content/posts`);
const refreshGankIfStale = () => {
  const cached = readCachedGank();
  if (!cached || Date.now() - new Date(cached.fetchedAt).getTime() > ANALYTICS_MAX_AGE_MS) void refreshGank();
};
const refreshPatreonIfStale = () => {
  const cached = readCachedPatreon();
  if (!cached || Date.now() - new Date(cached.fetchedAt).getTime() > ANALYTICS_MAX_AGE_MS) void refreshPatreon();
};
// dollars to rupiah for the Both view (only needed once Gank is connected); a failed fetch keeps the last rate
const refreshRateIfStale = () => {
  if (!hasGankSession() || !rateIsStale(readCachedRate())) return;
  fetchUsdIdr().catch(error => appendLog(`[GUI] ${error instanceof Error ? error.message : 'Could not read the exchange rate'}`));
};
if (botWanted() && hasDiscord()) startBot().catch(error => appendLog(`[GUI] Discord: ${error.message}`));
refreshAnalyticsIfStale();
refreshGankIfStale();
refreshRateIfStale();
setInterval(refreshRateIfStale, ANALYTICS_MAX_AGE_MS).unref();
setInterval(refreshAnalyticsIfStale, ANALYTICS_MAX_AGE_MS).unref();
setInterval(refreshGankIfStale, ANALYTICS_MAX_AGE_MS).unref();
setInterval(refreshPatreonIfStale, ANALYTICS_MAX_AGE_MS).unref();

server.listen(PORT, '127.0.0.1', () => {
  console.info(`[GUI] Dashboard running at http://127.0.0.1:${PORT}`);
});

function shutdown(): void {
  shuttingDown = true;
  stopJob();
  void stopBot();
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