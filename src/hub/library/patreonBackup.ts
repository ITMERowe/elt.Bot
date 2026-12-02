import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';
import { decodeHtml } from './merge';
import { humanFolder, uniqueName } from './folderNames';
import { savedFile } from './library';
import { sidecar } from './sidecar';

// Backup from Patreon: every post Patreon lists is matched to the saved post that has its Patreon id and that post's Patreon record is
// refreshed (title, audience, tiers, price, collections, date, likes). A post nobody has saved (the creator started on Patreon) is saved as
// a post of its own with its pictures, like a post that is only on Gank. Saved files are never replaced. A post that is the Patreon side
// of a shop product (Patreon has no products apart from pay per view posts) refreshes that product's record. A saved post Patreon no longer lists is marked removed and kept.
export interface PatreonDetail {
  id: string; title: string; text: string; url: string; publishedAt: string; type: string;
  visibility: 'public' | 'members' | 'ppv'; tiers: string[]; price: number | null; collections: string[];
  likes: number; comments: number; images: { url: string; name: string }[]; hasVideo: boolean;
}
export interface PatreonBackupProgress { done: number; total: number; matched: number; products: number; added: number; updated: number; skipped: number; removed: number; failed: number }
export const emptyPatreon = (): PatreonBackupProgress => ({ done: 0, total: 0, matched: 0, products: 0, added: 0, updated: 0, skipped: 0, removed: 0, failed: 0 });
export interface PatreonBackupDeps {
  ids: () => Promise<string[]>; // every post Patreon lists
  detail: (id: string) => Promise<any>; // GET /api/posts/<id>?include=images,access_rules,access_rules.tier,collections
  download: (url: string, dest: string) => Promise<void>;
}

const textOf = (html: string): string => decodeHtml(html.replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '')).trim();
const extensionOf = (name: string, url: string): string => (name.match(/\.[A-Za-z0-9]{2,5}$/) || url.split('?')[0].match(/\.[A-Za-z0-9]{2,5}$/) || ['.jpg'])[0].toLowerCase();

// What one post says, from Patreon's answer. Audience: a public rule is public, a tier rule is members only, pay per post is pay per view.
export function parsePatreonPost(raw: any): PatreonDetail {
  const a = raw?.data?.attributes ?? {};
  const included: any[] = raw?.included ?? [];
  const of = (type: string) => included.filter(item => item.type === type);
  const tierName = new Map(of('reward').map(item => [String(item.id), String(item.attributes?.title ?? '').trim()]));
  const rules = of('access-rule');
  const tiers = rules.flatMap(rule => { const id = rule.relationships?.tier?.data?.id; return id && tierName.get(String(id)) ? [tierName.get(String(id)) as string] : []; });
  const priceCents = Number(a.price_cents);
  const paid = priceCents > 0 || rules.some(rule => rule.attributes?.access_rule_type === 'post_otp');
  const visibility = paid ? 'ppv' : tiers.length || rules.some(rule => rule.attributes?.access_rule_type === 'tier') ? 'members' : 'public';
  const media = new Map(of('media').map(item => [String(item.id), item]));
  const related = (raw?.data?.relationships?.images?.data ?? []).map((item: any) => item.id);
  const order: string[] = (a.post_metadata?.image_order?.length ? a.post_metadata.image_order : related.length ? related : [...media.keys()]).map(String); // Patreon's picture order, else its list of pictures, else whatever came with the post
  const images = order.flatMap(id => {
    const item = media.get(id);
    const url = item?.attributes?.image_urls?.original || item?.attributes?.image_urls?.url;
    return url ? [{ url: String(url), name: String(item.attributes?.file_name ?? '') }] : [];
  });
  return {
    id: String(raw?.data?.id ?? ''), title: String(a.title ?? '').trim(), text: textOf(String(a.content ?? '')), url: String(a.url ?? ''),
    publishedAt: String(a.published_at ?? a.created_at ?? ''), type: String(a.post_type ?? ''), visibility,
    tiers: [...new Set(tiers)], price: paid && priceCents > 0 ? priceCents / 100 : null, collections: of('collection').map(item => String(item.attributes?.title ?? '').trim()).filter(Boolean),
    likes: Number(a.like_count) || 0, comments: Number(a.comment_count) || 0, images, hasVideo: /video/.test(String(a.post_type ?? ''))
  };
}

// The Patreon half of a saved post (dollars).
export const patreonRecord = (post: PatreonDetail) => ({ id: post.id, url: post.url, title: post.title, visibility: post.visibility, tiers: post.tiers, price: post.price, currency: 'USD', collections: post.collections, publishedAt: post.publishedAt, likes: post.likes, comments: post.comments });

const readJson = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const patreonIds = (dir: string): Map<string, string> => {
  const ids = new Map<string, string>();
  try { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const id = readJson(sidecar(dir, entry.name, 'meta.json'))?.platforms?.patreon?.id; if (entry.isDirectory() && id) ids.set(String(id), entry.name); } } catch { /* no such folder yet */ }
  return ids;
};

export async function backupPatreon(postsDir: string, deps: PatreonBackupDeps, progress: PatreonBackupProgress, shouldStop: () => boolean = () => false, pause = 0): Promise<void> {
  const productsDir = path.join(path.dirname(postsDir), 'products');
  const ids = await deps.ids();
  progress.total = ids.length;
  const saved = patreonIds(postsDir), products = patreonIds(productsDir);
  const taken = (): Set<string> => { try { return new Set(fs.readdirSync(postsDir).map(name => name.toLowerCase())); } catch { return new Set(); } };

  for (const id of ids) {
    if (shouldStop()) return;
    progress.done++;
    let post: PatreonDetail;
    try { post = parsePatreonPost(await deps.detail(id)); } catch { progress.failed++; continue; } // retried next run
    if (pause) await new Promise(resolve => setTimeout(resolve, pause));
    // Patreon has no products apart from pay per view posts: one that is saved as a shop product (Yapp, Gank) is that product's Patreon post
    const productDir = products.get(id);
    const dir = saved.get(id) ?? productDir;
    if (dir) { // already saved: only its Patreon record is refreshed, no file is touched
      const file = sidecar(productDir && !saved.has(id) ? productsDir : postsDir, dir, 'meta.json');
      const meta = readJson(file);
      if (!meta) { progress.failed++; continue; }
      const record = patreonRecord(post);
      if (productDir && !saved.has(id)) progress.products++; else progress.matched++;
      if (JSON.stringify(meta.platforms?.patreon) === JSON.stringify(record)) { progress.skipped++; continue; }
      meta.platforms = { ...(meta.platforms ?? {}), patreon: record };
      writeFileAtomic(file, JSON.stringify(meta, null, 2));
      progress.updated++;
      continue;
    }
    // nobody has this post saved: it is saved on its own, with the pictures Patreon holds
    const title = post.title || post.text.split('\n')[0] || 'Untitled';
    const folder = uniqueName(humanFolder(post.publishedAt, title), taken());
    const target = path.join(postsDir, folder);
    fs.mkdirSync(target, { recursive: true });
    const files: string[] = [];
    for (const [i, image] of post.images.entries()) {
      const name = `media-${i + 1}${extensionOf(image.name, image.url)}`;
      const have = savedFile(target, name);
      if (have) { files.push(have); continue; }
      try { await deps.download(image.url, path.join(target, name)); files.push(name); } catch { progress.failed++; }
    }
    const audience = `published, ${post.visibility}${post.tiers.length ? ` (${post.tiers.join(', ')})` : ''}${post.price ? `, $${post.price}` : ''}`;
    const meta = { id: `patreon-${post.id}`, title, type: 'published', visibility: post.visibility, tiers: post.tiers, price: post.price, currency: 'USD', createdAt: post.publishedAt, scheduledAt: null, pinned: false, sales: null, revenue: null, files, platforms: { patreon: patreonRecord(post) } };
    writeFileAtomic(sidecar(postsDir, folder, 'post.md'), `# ${title}\n\n${audience}\n\n${post.text}\n`);
    writeFileAtomic(sidecar(postsDir, folder, 'meta.json'), JSON.stringify(meta, null, 2));
    saved.set(id, folder);
    progress.added++;
  }

  // saved posts Patreon no longer lists were deleted there: marked, kept. An empty list, or one that would mark over half of what
  // is saved, is more likely a failed read than a mass deletion, so nothing is marked.
  const seen = new Set(ids);
  const missing = [...saved].filter(([id]) => !seen.has(id));
  if (seen.size && missing.length <= saved.size / 2) {
    for (const [, dir] of missing) {
      const file = sidecar(postsDir, dir, 'meta.json');
      const meta = readJson(file);
      if (!meta?.platforms?.patreon || meta.platforms.patreon.removedAt) continue;
      meta.platforms.patreon.removedAt = new Date().toISOString();
      writeFileAtomic(file, JSON.stringify(meta, null, 2));
      progress.removed++;
    }
  }
}
