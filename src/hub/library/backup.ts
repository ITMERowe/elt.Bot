import { sidecar } from './sidecar';
import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { chromium, Page } from 'playwright';
import { SESSION_FILE, hasYappSession } from '../publishers/yapp';
import { indexProducts, saveGankProducts, saveProduct } from './products';
import { movePostsIntoFolder, stampPostDates } from './library';
import { linkPatreonPosts } from './patreonLinks';
import { freshFolder, humanFolder } from './folderNames';
import { fetchGankPosts, fetchGankProducts, gankFileSize, hasGankSession } from '../platforms/gank';
import { backupGank, GankBackupProgress } from './gankBackup';
import { backupPatreon, emptyPatreon, PatreonBackupProgress } from './patreonBackup';
import { fetchPatreonPosts, hasPatreonSession, readCachedPatreon } from '../platforms/patreon';
import { hasPatreonWeb, webCall } from '../platforms/patreonWeb';
import { yappIdOf, yappRecord } from './merge';
import { savedFile } from './library';

// Backs up every Yapp post into Content/<date>-<title>-<id8>/ (post.md, meta.json, media-N.ext) using the saved Yapp
// session. It keeps track of what is already saved: a post whose folder exists (found by the id in meta.json) only has
// its missing media downloaded and its details (sales, audience, type) refreshed, so running it again is quick.
// Posts deleted on Yapp stay in Content. The mapping code is shared with the browser script (public/yapp-scraper.js).

const API = 'https://api.yapp.ink/api/v1/posts/my/posts';
const TYPES = ['published', 'draft', 'scheduled'];
const STATE_FILE = path.join(__dirname, '..', '..', '..', 'data', 'backup.json');

interface Mapping {
  postMeta: (post: any, type: string) => any;
  folderName: (meta: any) => string;
  extensionOf: (url: string) => string;
  decodeText: (text: unknown) => string;
}

let mapping: Mapping | null = null;
function loadMapping(): Mapping {
  if (mapping) return mapping;
  const script = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'public', 'yapp-scraper.js'), 'utf8');
  const afterStart = script.split('// meta:start')[1];
  const code = afterStart.slice(afterStart.indexOf('\n')).split('// meta:end')[0];
  mapping = new Function(code + '; return { postMeta, folderName, extensionOf, decodeText };')() as Mapping;
  return mapping;
}

export type Download = (url: string, dest: string) => Promise<void>;

// post id -> folder name, for every folder in Content that has a meta.json with an id
export function indexBackups(contentDir: string): Map<string, string> {
  const known = new Map<string, string>();
  if (!fs.existsSync(contentDir)) return known;
  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    const metaFile = sidecar(contentDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try {
      const id = yappIdOf(JSON.parse(fs.readFileSync(metaFile, 'utf8')));
      if (id) known.set(id, entry.name);
    } catch { /* unreadable meta.json: treated as not backed up */ }
  }
  return known;
}

export async function savePost(contentDir: string, known: Map<string, string>, post: any, type: string, download: Download): Promise<{ result: 'added' | 'updated' | 'skipped'; failed: number }> {
  const { postMeta, extensionOf, decodeText } = loadMapping();
  const meta = postMeta(post, type);
  const existing = known.get(meta.id);
  const dir = path.join(contentDir, existing ?? freshFolder(contentDir, meta.createdAt, meta.title));
  fs.mkdirSync(dir, { recursive: true });

  let previous: any = null;
  try { previous = JSON.parse(fs.readFileSync(sidecar(dir, 'meta.json'), 'utf8')); } catch { /* a new post */ }
  const listed: string[] = Array.isArray(previous?.files) ? previous.files : [];

  const files: string[] = [];
  let downloaded = 0;
  let failed = 0;
  const assets = [...(post.assets || [])].sort((a: any, b: any) => a.order - b.order);
  for (const [i, asset] of assets.entries()) {
    const name = `media-${i + 1}${extensionOf(asset.url)}`;
    const dest = path.join(dir, name);
    const saved = savedFile(dir, name, listed);
    if (saved) { files.push(saved); continue; } // never fetched again: Yapp's copy can be worse than ours
    try { await download(asset.url, dest); files.push(name); downloaded++; } catch { failed++; } // a failed file is retried next run
  }
  // a saved file Yapp no longer offers stays in the list: the library never loses what it has
  const stem = (name: string) => name.replace(/\.[^.]+$/, '');
  const numbers = new Set(assets.map((_, i) => `media-${i + 1}`));
  meta.files = [...files, ...listed.filter(name => !numbers.has(stem(name)) && fs.existsSync(path.join(dir, name)))];
  // the post's other platforms (Gank) keep their records; the Yapp record is refreshed from this post
  meta.platforms = { ...(previous?.platforms ?? {}), yapp: yappRecord(meta) };
  if (previous?.turbo) meta.turbo = previous.turbo; // the videos' turbo.cr links are ours: Yapp has no copy to rebuild them from

  const metaText = JSON.stringify(meta, null, 2);
  const audience = `${meta.type}, ${meta.visibility}${meta.tiers.length ? ` (${meta.tiers.join(', ')})` : ''}${meta.price ? `, Rp${meta.price}` : ''}`;
  const postText = `# ${meta.title}\n\n${audience}\n\n${decodeText(post.content).trim()}\n`;
  const write = (file: string, text: string): boolean => {
    const target = sidecar(dir, file);
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === text) return false;
    writeFileAtomic(target, text);
    return true;
  };
  const metaChanged = write('meta.json', metaText);
  write('post.md', postText);
  known.set(meta.id, path.basename(dir));
  return { result: !existing ? 'added' : downloaded || metaChanged ? 'updated' : 'skipped', failed };
}

// A saved post that Yapp no longer lists was deleted there. It is marked in its meta.json (removedFromYapp) and kept:
// a backup never deletes. If it comes back, the next save rewrites meta.json and the mark goes. An empty list, or one
// that would mark over half of what is saved, is more likely a failed read than a mass deletion, so nothing is marked.
export function markRemoved(postsDir: string, known: Map<string, string>, seen: Set<string>, now = new Date()): { marked: number; missing: number } {
  const missing = [...known].filter(([id]) => !seen.has(id));
  if (!seen.size || missing.length > known.size / 2) return { marked: 0, missing: 0 };
  let marked = 0;
  for (const [, dir] of missing) {
    const file = sidecar(postsDir, dir, 'meta.json');
    try {
      const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (meta.removedFromYapp) continue;
      meta.removedFromYapp = now.toISOString();
      writeFileAtomic(file, JSON.stringify(meta, null, 2));
      marked++;
    } catch { /* unreadable: left alone */ }
  }
  return { marked, missing: missing.length };
}

// Saves to name.part first, so a stopped download never looks like a saved file.
export const downloadFile: Download = async (url, dest) => {
  // shortcut: a flat 30 minute cap per file so a stalled connection cannot hang the backup; upgrade to an idle timeout if single files take longer
  const response = await fetch(url, { signal: AbortSignal.timeout(30 * 60_000) });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const partial = `${dest}.part`;
  await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(partial));
  fs.renameSync(partial, dest);
};

export interface BackupState {
  state: 'idle' | 'running' | 'done' | 'error';
  message: string;
  done: number;
  total: number;
  added: number;
  updated: number;
  skipped: number;
  failed: number;
  removed: number; // saved posts that Yapp no longer lists
  gank: GankBackupProgress;
  patreon: PatreonBackupProgress;
  products: { total: number; added: number; updated: number; skipped: number };
  gankProducts: { total: number; added: number; updated: number; skipped: number; matched: number };
  lastRun: string | null;
}

const emptyGank = (): GankBackupProgress => ({ done: 0, total: 0, matched: 0, added: 0, updated: 0, skipped: 0, review: 0, removed: 0, failed: 0 });
let current: BackupState = { state: 'idle', message: '', done: 0, total: 0, added: 0, updated: 0, skipped: 0, failed: 0, removed: 0, gank: emptyGank(), patreon: emptyPatreon(), products: { total: 0, added: 0, updated: 0, skipped: 0 }, gankProducts: { total: 0, added: 0, updated: 0, skipped: 0, matched: 0 }, lastRun: null };
let stopRequested = false;
try { current.lastRun = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).lastRun ?? null; } catch { /* no earlier run */ }

export const getBackupState = (): BackupState => ({ ...current });
export const stopBackup = (): void => { stopRequested = true; };

export type BackupFrom = 'all' | 'yapp' | 'gank' | 'patreon';
const canReadPatreon = (): boolean => hasPatreonSession() && hasPatreonWeb(); // the list needs the token, the pictures and audience the posting login
export function startBackup(contentDir: string, onFinished?: () => void, from: BackupFrom = 'all'): void {
  if (current.state === 'running') return;
  if (from === 'yapp' && !hasYappSession()) throw new Error('Connect Yapp first');
  if (from === 'gank' && !hasGankSession()) throw new Error('Connect Gank first');
  if (from === 'patreon' && !canReadPatreon()) throw new Error('Connect Patreon first: the access token and the posting login (the add-on)');
  if (!hasYappSession() && !hasGankSession() && !canReadPatreon()) throw new Error('Connect Yapp, Gank or Patreon first');
  stopRequested = false;
  current = { ...current, state: 'running', message: 'Reading your posts', done: 0, total: 0, added: 0, updated: 0, skipped: 0, failed: 0, removed: 0, gank: emptyGank(), patreon: emptyPatreon(), products: { total: 0, added: 0, updated: 0, skipped: 0 }, gankProducts: { total: 0, added: 0, updated: 0, skipped: 0, matched: 0 } };
  run(contentDir, from).catch(error => {
    current = { ...current, state: 'error', message: error instanceof Error ? error.message : 'Backup failed' };
  }).finally(() => {
    // a backup adds files to folders, which moves their modified time to now: put each post's date back (see stampPostDates)
    try { stampPostDates(path.join(contentDir, 'posts')); } catch { /* the dates are only for sorting in Explorer */ }
    try { linkPatreonPosts(contentDir); } catch { /* the Patreon badges are filled in on the next run */ }
    onFinished?.();
  });
}

async function run(contentDir: string, from: BackupFrom): Promise<void> {
  movePostsIntoFolder(contentDir); // e.g. the browser script's zips unzipped straight into Content
  const yapp = (from === 'all' || from === 'yapp') && hasYappSession();
  let yappError = ''; // an expired Yapp login must not stop the Gank backup
  if (yapp) {
    try { if (await runYapp(contentDir)) return; } catch (error) {
      if (from === 'yapp' || (!hasGankSession() && !canReadPatreon())) throw error;
      yappError = error instanceof Error ? error.message : 'The Yapp backup failed';
    }
  }
  const gank = (from === 'all' || from === 'gank') && hasGankSession();
  if (gank && await runGank(path.join(contentDir, 'posts'))) return;
  const patreon = (from === 'all' || from === 'patreon') && canReadPatreon();
  if (patreon && await runPatreon(path.join(contentDir, 'posts'))) return;

  const { added, updated, skipped, failed, products, removed, gank: g } = current;
  const parts = [
    gank && current.gankProducts.total ? `Gank products: ${current.gankProducts.matched} matched to Yapp products, ${current.gankProducts.added} only on Gank.` : '',
    yapp && !yappError ? `Yapp posts: ${added} new, ${updated} updated, ${skipped} already saved. Products: ${products.added} new, ${products.updated} updated, ${products.skipped} already saved.` : '',
    gank ? `Gank posts: ${g.matched} matched to Yapp posts, ${g.added} only on Gank, ${g.updated + g.skipped} already saved${g.review ? `, ${g.review} to review` : ''}.` : '',
    patreon ? `Patreon posts: ${current.patreon.matched} matched, ${current.patreon.added} only on Patreon, ${current.patreon.updated + current.patreon.skipped} already saved.` : '',
    removed ? `${removed} saved post${removed === 1 ? ' is' : 's are'} no longer on Yapp.` : '',
    g.removed ? `${g.removed} saved post${g.removed === 1 ? ' is' : 's are'} no longer on Gank.` : '',
    current.patreon.removed ? `${current.patreon.removed} saved post${current.patreon.removed === 1 ? ' is' : 's are'} no longer on Patreon.` : '',
    failed ? `${failed} files failed (run it again to retry).` : ''
  ].filter(Boolean);
  current = { ...current, state: yappError ? 'error' : 'done', message: yappError ? `${yappError} The Gank backup still ran. ${parts.join(' ')}` : `Done. ${parts.join(' ')}` };
  finish();
}

// Gank posts, merged with the saved Yapp posts (see gankBackup.ts and merge.ts). Returns true when stopped.
async function runGank(postsDir: string): Promise<boolean> {
  const { postMeta: _unused, ...mapping } = loadMapping() as any;
  current.message = 'Reading your posts from Gank';
  const timer = setInterval(() => { current.message = `Saving Gank posts ${current.gank.done} of ${current.gank.total}`; }, 400);
  try {
    await backupGank(postsDir, { posts: fetchGankPosts, download: downloadFile, sizeOf: gankFileSize, folderName: meta => humanFolder(meta.createdAt, meta.title), extensionOf: mapping.extensionOf }, current.gank, () => stopRequested);
  } finally {
    clearInterval(timer);
  }
  current.failed += current.gank.failed;
  if (!stopRequested) {
    // the digital products (details, thumbnail and the link buyers get), saved like Yapp's into Content/products
    current.message = 'Reading your products from Gank';
    try {
      const list = await fetchGankProducts();
      const { failed, ...counts } = await saveGankProducts(path.join(path.dirname(postsDir), 'products'), list, downloadFile);
      current.gankProducts = { total: list.length, ...counts };
      current.failed += failed;
    } catch { current.failed++; } // a product list Gank would not give is retried next run
  }
  if (!stopRequested) return false;
  current = { ...current, state: 'done', message: 'Stopped. Run it again to continue where it left off.' };
  finish();
  return true;
}

// Patreon posts: matched to the saved posts by their Patreon id, or saved on their own (see patreonBackup.ts). Returns true when stopped.
async function runPatreon(postsDir: string): Promise<boolean> {
  current.message = 'Reading your posts from Patreon';
  // posts this app sent to Patreon are linked first, so a post just made here is not saved again as one only on Patreon
  try { linkPatreonPosts(path.dirname(postsDir)); } catch { /* matched by the next run */ }
  const timer = setInterval(() => { current.message = `Reading Patreon posts ${current.patreon.done} of ${current.patreon.total}`; }, 400);
  try {
    const campaign = readCachedPatreon()?.campaign.id;
    if (!campaign) throw new Error('Patreon has not been read yet. Press Refresh now on Patreon, then try again.');
    await backupPatreon(postsDir, {
      ids: async () => (await fetchPatreonPosts(campaign)).map(post => post.id),
      detail: id => webCall('GET', `/api/posts/${id}?include=images,access_rules,access_rules.tier,collections&json-api-version=1.0`),
      download: downloadFile
    }, current.patreon, () => stopRequested, 250);
  } finally {
    clearInterval(timer);
  }
  current.failed += current.patreon.failed;
  if (!stopRequested) return false;
  current = { ...current, state: 'done', message: 'Stopped. Run it again to continue where it left off.' };
  finish();
  return true;
}

async function runYapp(contentDir: string): Promise<boolean> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: SESSION_FILE });
    const page = await context.newPage();
    await page.goto('https://creators.yapp.ink/feeds', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (page.url().includes('/auth')) throw new Error('Your Yapp login expired. Connect Yapp again.');

    // The list is read inside the signed-in page, the same way the browser script does it.
    const readPage = (type: string, number: number) => page.evaluate(async ({ api, type, number }) => {
      const token = document.cookie.split('; ').find(cookie => cookie.startsWith('at='))?.slice(3);
      if (!token) return { error: 'login' };
      const res = await fetch(`${api}?page=${number}&limit=50&type=${type}`, { headers: { Authorization: `Bearer ${token}` } });
      return res.ok ? (await res.json()).data : { error: res.status };
    }, { api: API, type, number });
    const read = async (type: string, number: number) => {
      const data = await readPage(type, number);
      if (data.error) throw new Error(data.error === 'login' || data.error === 401 ? 'Your Yapp login expired. Connect Yapp again.' : `Yapp refused the request (${data.error})`);
      return data;
    };

    const firstPages: Record<string, any> = {};
    for (const type of TYPES) {
      firstPages[type] = await read(type, 1);
      current.total += firstPages[type].totalResults ?? firstPages[type].data.length;
    }

    movePostsIntoFolder(contentDir); // e.g. the browser script's zips unzipped straight into Content
    const postsDir = path.join(contentDir, 'posts');
    const known = indexBackups(postsDir);
    const seen = new Set<string>(); // every post id Yapp lists this time
    for (const type of TYPES) {
      for (let number = 1; number <= firstPages[type].totalPages; number++) {
        const data = number === 1 ? firstPages[type] : await read(type, number); // signed media links expire, so each page is saved right after it is read
        for (const post of data.data) {
          if (stopRequested) { current = { ...current, state: 'done', message: 'Stopped. Run it again to continue where it left off.' }; finish(); return true; }
          seen.add(post.uuid);
          const { result, failed } = await savePost(postsDir, known, post, type, downloadFile);
          current[result]++;
          current.failed += failed;
          current.done++;
          current.message = `Saving posts ${current.done} of ${current.total}`;
        }
      }
    }
    current.removed = markRemoved(postsDir, known, seen).missing;

    // Products: details, thumbnails and links (the files behind the links are not Yapp's to download)
    current.message = 'Reading your products from Yapp';
    const details = await readProducts(page);
    current.products.total = details.length;
    const productsDir = path.join(contentDir, 'products');
    const knownProducts = indexProducts(productsDir);
    for (const detail of details) {
      if (stopRequested) { current = { ...current, state: 'done', message: 'Stopped. Run it again to continue where it left off.' }; finish(); return true; }
      const { result, failed } = await saveProduct(productsDir, knownProducts, detail, downloadFile);
      current.products[result]++;
      current.failed += failed;
      current.message = `Saving products ${current.products.added + current.products.updated + current.products.skipped} of ${details.length}`;
    }

    return false;
  } finally {
    await browser.close();
  }
}

// Every product (active, inactive, draft) with its detail record, read inside the signed-in page.
async function readProducts(page: Page): Promise<any[]> {
  const result = await page.evaluate(async () => {
    const token = document.cookie.split('; ').find(cookie => cookie.startsWith('at='))?.slice(3);
    if (!token) return { error: 'login' };
    const headers = { Authorization: `Bearer ${token}` };
    const details: any[] = [];
    for (const status of ['active', 'inactive', 'draft']) {
      for (let number = 1, pages = 1; number <= pages; number++) {
        const res = await fetch(`https://api.yapp.ink/api/v1/shop/products?page=${number}&limit=100&status=${status}`, { headers });
        if (!res.ok) return { error: res.status };
        const data = (await res.json()).data;
        pages = data.totalPages;
        for (const product of data.data) {
          const detail = await fetch(`https://api.yapp.ink/api/v1/shop/products/${product.uuid}`, { headers });
          if (!detail.ok) return { error: detail.status };
          details.push((await detail.json()).data);
        }
      }
    }
    return { details };
  });
  if ('error' in result) throw new Error(result.error === 'login' || result.error === 401 ? 'Your Yapp login expired. Connect Yapp again.' : `Yapp refused the request (${result.error})`);
  return result.details;
}

function finish(): void {
  current.lastRun = new Date().toISOString();
  writeFileAtomic(STATE_FILE, JSON.stringify({ lastRun: current.lastRun }));
}
