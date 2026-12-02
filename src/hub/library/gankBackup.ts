import { moveSidecar, sidecar } from './sidecar';
import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import * as path from 'path';
import type { Download } from './backup';
import { savedFile } from './library';
import { sameBytes } from './sameBytes';
import { limited } from '../platforms/gank';
import { takenNames, uniqueName } from './folderNames';
import { ensurePlatforms, gankIdOf, gankRecord, GankPost, LocalPost, missingSizes, normalizeGankPost, planMatches } from './merge';

// Saves the creator's Gank posts into Content/posts, merged with the Yapp posts already there (see merge.ts):
//   - a Gank post that matches a saved post only adds its Gank record to that post's meta.json; its files are not saved a
//     second time when they have the same sizes as the saved ones (shortcut: equal size is taken as the same file);
//     different files are kept as gank-media-N next to the post;
//   - a Gank post with no match is saved as a new post (media-N, post.md, meta.json) that lives on Gank only;
//   - a Gank post that could be several saved posts is saved as a new post flagged needsReview with its candidates;
//   - saved posts whose Gank post is gone get platforms.gank.removedAt (never deleted).
// Running it again only refreshes the Gank records and downloads missing files.

export interface GankBackupProgress { done: number; total: number; matched: number; added: number; updated: number; skipped: number; review: number; removed: number; failed: number }
export interface GankBackupDeps {
  posts: () => Promise<any[]>;
  download: Download;
  sizeOf: (url: string) => Promise<number | undefined>;
  folderName: (meta: any) => string; // <date> <Title>
  extensionOf: (url: string) => string;
  now?: Date;
}

const readJson = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const sizeOfFile = (file: string): number | undefined => { try { return fs.statSync(file).size; } catch { return undefined; } };
// "gank-media-3.jpg" is the third file of the Gank post, index 2 (NaN for any other name)
const indexOfName = (name: string): number => Number(/^gank-media-(\d+)/.exec(name)?.[1]) - 1;

export async function backupGank(postsDir: string, deps: GankBackupDeps, progress: GankBackupProgress, shouldStop: () => boolean): Promise<void> {
  const now = deps.now ?? new Date();
  const posts = (await deps.posts()).map(normalizeGankPost);
  progress.total = posts.length;
  fs.mkdirSync(postsDir, { recursive: true });

  // what is saved
  const metas = new Map<string, any>();
  for (const entry of fs.readdirSync(postsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const meta = readJson(sidecar(postsDir, entry.name, 'meta.json'));
    if (meta?.id) metas.set(entry.name, meta);
  }
  const knownGank = new Map<string, string>(); // gank post id -> folder
  for (const [dir, meta] of metas) { const id = gankIdOf(meta); if (id) knownGank.set(id, dir); }

  const writeMeta = (dir: string, meta: any): boolean => {
    const file = sidecar(postsDir, dir, 'meta.json');
    const text = JSON.stringify(meta, null, 2);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
    writeFileAtomic(file, text);
    return true;
  };
  // the post's own saved pictures (not the Gank copies), to tell whether a Gank file is one the post already has
  const savedMedia = (dir: string, meta: any): string[] => (Array.isArray(meta.files) ? meta.files as string[] : []).filter(name => !/^gank-media-/.test(name)).map(name => path.join(postsDir, dir, name));
  const fetchFiles = async (dir: string, post: GankPost, prefix: string, only?: number[], sameAs: string[] = []): Promise<string[]> => {
    const names: string[] = [];
    for (const [i, media] of post.media.entries()) {
      if (only && !only.includes(i)) continue;
      const name = `${prefix}-${i + 1}${deps.extensionOf(media.url)}`;
      const dest = path.join(postsDir, dir, name);
      const saved = savedFile(path.join(postsDir, dir), name, metas.get(dir)?.files ?? []);
      if (saved) { names.push(saved); continue; } // already saved, perhaps under another extension
      try {
        await deps.download(media.url, dest);
        // a file we just downloaded that is the same bytes as a picture the post already has is not kept (the sizes were unknown, so it looked new)
        if (sameAs.length && sameBytes(dest, sameAs)) { fs.rmSync(dest, { force: true }); continue; }
        names.push(name);
      } catch { progress.failed++; } // retried next run
    }
    return names;
  };
  // Gank copies of pictures the post already has, saved by an earlier run, are moved aside to duplicates/<post>/, never deleted. The extra files the post record lists stay.
  const tidyDuplicates = (dir: string, meta: any, keep: string[]): void => {
    const saved = savedMedia(dir, meta);
    for (const name of fs.readdirSync(path.join(postsDir, dir))) {
      if (!/^gank-media-\d+/.test(name) || keep.includes(name) || !sameBytes(path.join(postsDir, dir, name), saved)) continue;
      const aside = path.join(path.dirname(postsDir), 'duplicates', dir);
      if (fs.existsSync(path.join(aside, name))) continue;
      fs.mkdirSync(aside, { recursive: true });
      fs.renameSync(path.join(postsDir, dir, name), path.join(aside, name));
    }
  };
  const audience = (post: GankPost) => `published, ${post.audience}${post.tiers.length ? ` (${post.tiers.join(', ')})` : ''}${post.price ? `, $${post.price}` : ''}`;

  // sizes of the files of Gank posts not saved yet, to match look-alikes and to skip files already saved
  // posts not saved yet, and posts saved on their own (Gank only) that a Yapp post may have appeared for since
  const ownFolder = (id: string): boolean => { const dir = knownGank.get(id); return !!dir && !metas.get(dir)?.platforms?.yapp; };
  const fresh = posts.filter(post => !knownGank.has(post.id) || ownFolder(post.id));
  await limited(fresh, 6, async post => {
    const sizes = await Promise.all(post.media.map(media => deps.sizeOf(media.url)));
    post.sizes = sizes.every((size): size is number => size !== undefined) ? sizes : undefined;
  });

  const locals: LocalPost[] = [...metas].map(([dir, meta]) => {
    const files: string[] = Array.isArray(meta.files) ? meta.files : [];
    const sizes = files.map(file => sizeOfFile(path.join(postsDir, dir, file)));
    return { dir, title: String(meta.title ?? ''), visibility: String(meta.visibility ?? ''), files: files.length, sizes: sizes.every((size): size is number => size !== undefined) ? sizes : undefined, hasGank: !!gankIdOf(meta) };
  });
  const plan = planMatches(locals, fresh);
  const byId = new Map(posts.map(post => [post.id, post]));

  const weigh = (dir: string, meta: any) => {
    const sizes = (Array.isArray(meta.files) ? meta.files as string[] : []).map(name => sizeOfFile(path.join(postsDir, dir, name)) ?? 0).filter(size => size > 0);
    return { count: sizes.length, bytes: sizes.reduce((sum, size) => sum + size, 0) };
  };
  // a folder that another one replaces is moved to Content/merged, never deleted
  const moveAside = (dir: string): void => {
    const aside = path.join(path.dirname(postsDir), 'merged');
    fs.mkdirSync(aside, { recursive: true });
    if (!fs.existsSync(path.join(aside, dir))) { fs.renameSync(path.join(postsDir, dir), path.join(aside, dir)); moveSidecar(path.join(postsDir, dir), path.join(aside, dir)); }
  };

  // posts already saved from Gank: refresh the record, fetch files that are missing
  const mergedNow = new Set(plan.matched.map(pair => pair.gank));
  for (const post of posts) {
    const dir = knownGank.get(post.id);
    if (!dir || mergedNow.has(post.id)) continue;
    if (shouldStop()) return;
    const meta = ensurePlatforms(metas.get(dir));
    const own = !meta.platforms.yapp; // a post that lives on Gank only keeps its own media-N files
    const extra = own ? null : (meta.platforms.gank.files as string[] | null);
    if (own) { const names = await fetchFiles(dir, post, 'media'); meta.files = names.length ? names : meta.files; }
    else if (extra?.length) await fetchFiles(dir, post, 'gank-media', extra.map(indexOfName), savedMedia(dir, meta)); // only the extra files, not every file of the Gank post
    if (!own) tidyDuplicates(dir, meta, extra ?? []);
    meta.platforms.gank = gankRecord(post, own ? null : extra, meta.platforms.gank.differs); // keeps what was noted as different; drops removedAt, the post is listed again
    progress[writeMeta(dir, meta) ? 'updated' : 'skipped']++;
    progress.done++;
  }

  // matched: the post gets its Gank record; only files that are not the saved ones are downloaded
  for (const { local, gank, differs } of plan.matched) {
    if (shouldStop()) return;
    const post = byId.get(gank)!;
    const meta = ensurePlatforms(metas.get(local));
    const own = knownGank.get(post.id);
    if (own && own !== local) {
      const kept = metas.get(own);
      // Ours stays when it has every file the new match has and at least as much in them. Gank serves originals and many older
      // Yapp copies are small, so a saved Gank copy must not give way to them.
      if (kept && weigh(own, kept).count >= weigh(local, meta).count && weigh(own, kept).bytes >= weigh(local, meta).bytes) {
        const turbo = { ...meta.turbo, ...kept.turbo };
        const joined: any = { ...kept, ...meta, files: kept.files, platforms: { ...kept.platforms, ...meta.platforms, gank: gankRecord(post, null, differs) } };
        if (Object.keys(turbo).length) joined.turbo = turbo;
        delete joined.needsReview;
        writeMeta(own, joined);
        moveAside(local);
        progress.matched++;
        progress.done++;
        continue;
      }
      // the saved post is the better one: it takes over what only the copy knew
      if (kept?.platforms?.patreon && !meta.platforms.patreon) meta.platforms.patreon = kept.platforms.patreon;
    }
    const missing = missingSizes(post.media.length, locals.find(item => item.dir === local)?.sizes, post.sizes); // only files the saved post does not have
    const fetched = missing.length ? await fetchFiles(local, post, 'gank-media', missing, savedMedia(local, meta)) : [];
    const extra = fetched.length ? fetched : null;
    meta.platforms.gank = gankRecord(post, extra, differs);
    delete meta.needsReview;
    writeMeta(local, meta);
    // a copy saved on its own earlier is now part of this post: moved aside, not deleted
    if (own && own !== local) moveAside(own);
    progress.matched++;
    progress.done++;
  }

  // not on Yapp, or not sure which post it is: saved as a post of its own
  for (const id of [...plan.gankOnly, ...plan.ambiguous.map(item => item.gank)]) {
    if (shouldStop()) return;
    if (knownGank.has(id)) continue; // already saved on its own and still unmatched: handled above
    const post = byId.get(id)!;
    const candidates = plan.ambiguous.find(item => item.gank === id)?.candidates;
    const title = post.title || post.content.split('\n')[0] || 'Untitled';
    const dir = uniqueName(deps.folderName({ id: post.id, title, createdAt: post.createdAt }), takenNames(postsDir)); // two posts with one title on one day get (2), (3)
    fs.mkdirSync(path.join(postsDir, dir), { recursive: true });
    const files = await fetchFiles(dir, post, 'media');
    const meta: any = { id: post.id, title, type: post.publishAt && new Date(post.publishAt) > now ? 'scheduled' : 'published', visibility: post.audience, tiers: post.tiers, price: post.price, currency: 'USD', createdAt: post.createdAt, scheduledAt: post.publishAt, pinned: post.pinned, sales: null, revenue: null, files, platforms: { gank: gankRecord(post, null) } };
    if (candidates) meta.needsReview = { reason: 'could be one of these saved posts', candidates };
    writeFileAtomic(sidecar(postsDir, dir, 'post.md'), `# ${title}\n\n${audience(post)}\n\n${post.content}\n`);
    writeMeta(dir, meta);
    progress[candidates ? 'review' : 'added']++;
    progress.done++;
  }

  // saved Gank posts that Gank no longer lists were deleted there: marked, kept. An empty list, or one that would mark
  // over half of what is saved, is more likely a failed read than a mass deletion, so nothing is marked.
  const seen = new Set(posts.map(post => post.id));
  const missing = [...knownGank].filter(([id]) => !seen.has(id));
  if (seen.size && missing.length <= knownGank.size / 2) {
    for (const [, dir] of missing) {
      const meta = metas.get(dir);
      if (!meta?.platforms?.gank || meta.platforms.gank.removedAt) continue;
      meta.platforms.gank.removedAt = now.toISOString();
      writeMeta(dir, meta);
    }
    progress.removed = missing.length;
  }
}
