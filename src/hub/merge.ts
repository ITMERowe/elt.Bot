// One post, several platforms. The same content is mostly on both Yapp and Gank, so a post is saved once (one folder,
// media once) with a record per platform in its meta.json:
//   meta.platforms = { yapp: { id, ... }, gank: { id, ... } }
// The flat fields (id, title, visibility, tiers, price, sales, files) stay as they were and describe the post as the
// first platform it was saved from. This file has the pure rules: reading the platform ids, turning a Gank post into
// the same shape as a saved one, and matching Gank posts to saved posts.
//
// Matching (measured on this account, 170 posts on each platform): dates are no use (Yapp dates many posts 2026-10-01,
// when the content was copied over). Yapp's caption is Gank's title and text joined ("<title> - <text>"), so a saved post
// and a Gank post are the same post when the caption fits, the number of media files is the same and the audience is
// the same. Two posts that look alike are told apart by the sizes of their files; if that cannot decide, the Gank post
// is left unmatched and flagged for review rather than guessed.

export type Audience = 'public' | 'members' | 'ppv';

export interface GankMedia { url: string; type: string; sort: number }
export interface GankPost {
  id: string;
  title: string;
  content: string; // text, entities decoded
  audience: Audience;
  tiers: string[];
  price: number | null; // US dollars
  createdAt: string;
  publishAt: string | null;
  pinned: boolean;
  categories: string[]; // Gank's post categories by name; a post can be in several
  likes: number;
  shares: number;
  comments: number;
  media: GankMedia[];
  sizes?: number[]; // bytes of each media file when known
}

export interface LocalPost {
  dir: string; // folder name, the unique key
  title: string;
  visibility: string;
  files: number;
  sizes?: number[];
  hasGank: boolean;
}

export const decodeHtml = (text: unknown): string => String(text ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export const textKey = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export const audienceOf = (accessType: unknown): Audience => accessType === 'payPerView' ? 'ppv' : accessType === 'private' ? 'members' : 'public';

// platform ids of a saved post; a post saved before platforms existed is a Yapp post
export const yappIdOf = (meta: any): string | undefined => (meta?.platforms ? meta.platforms.yapp?.id : meta?.id) || undefined;
export const gankIdOf = (meta: any): string | undefined => meta?.platforms?.gank?.id || undefined;

const num = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

// The Yapp half of a saved post, taken from its flat fields (rupiah).
export const yappRecord = (meta: any) => ({ id: meta.id, type: meta.type ?? 'published', visibility: meta.visibility, tiers: meta.tiers ?? [], price: meta.price ?? null, currency: 'IDR', sales: meta.sales ?? 0, revenue: meta.revenue ?? 0, createdAt: meta.createdAt });
// A post saved before platforms existed gets its Yapp record; one that has platforms is left as it is.
export function ensurePlatforms(meta: any): any {
  if (!meta.platforms) meta.platforms = { yapp: yappRecord(meta) };
  return meta;
}
// The Gank half of a saved post (dollars). `files` lists extra media only Gank has (a different copy of a file); null means Gank's files are the saved ones.
export const gankRecord = (post: GankPost, files: string[] | null, differs?: string[]) => ({ ...(differs?.length ? { differs } : {}), id: post.id, title: post.title, visibility: post.audience, tiers: post.tiers, price: post.price, currency: 'USD', createdAt: post.createdAt, publishAt: post.publishAt, pinned: post.pinned, categories: post.categories, likes: post.likes, shares: post.shares, comments: post.comments, files });

// Gank lists a picture's small copy (340 px); adding "=s0" to a googleusercontent address serves the original. Used for every picture
// the backup downloads, so a post is saved at full size the first time. Other addresses (videos) are left as they are.
export const fullSizeUrl = (url: string): string => (url.includes('googleusercontent.com') ? url.split('=')[0] + '=s0' : url);

// A post from Gank's /v1/posts, in the shape the rest of the bot uses.
export function normalizeGankPost(raw: any): GankPost {
  const media = [...(raw.postMedia ?? [])].filter((item: any) => item?.url).sort((a: any, b: any) => num(a.sort) - num(b.sort)).map((item: any) => ({ url: fullSizeUrl(String(item.url)), type: String(item.type ?? ''), sort: num(item.sort) }));
  const price = raw.postPrices && typeof raw.postPrices.price === 'number' ? raw.postPrices.price : null;
  return {
    id: String(raw.id),
    title: decodeHtml(raw.title).trim(),
    content: decodeHtml(raw.content).trim(),
    audience: audienceOf(raw.accessType),
    tiers: (raw.userMemberships ?? []).map((tier: any) => decodeHtml(tier?.title).trim()).filter(Boolean),
    price: audienceOf(raw.accessType) === 'ppv' ? price : null,
    createdAt: String(raw.createdAt ?? ''),
    publishAt: raw.publishAt ? String(raw.publishAt) : null,
    pinned: !!raw.isPinned,
    categories: (raw.postTags ?? []).map((tag: any) => decodeHtml(tag?.name).trim()).filter(Boolean),
    likes: num(raw.postSummary?.count_like),
    shares: num(raw.postSummary?.count_share),
    comments: num(raw.postSummary?.count_comment),
    media
  };
}

// Yapp has only a caption, Gank has a title and a text, and Yapp's caption is the two joined ("<title> - <text>"). The
// title to show is the part both agree on: the start Yapp's first line and Gank's title share (ignoring case), without
// the separator or punctuation that trails it. If they share less than three characters, Gank's title stands.
export function matchingTitle(yappLine: string, gankTitle: string): string {
  const yapp = decodeHtml(yappLine).trim();
  const gank = decodeHtml(gankTitle).trim();
  if (!gank) return yapp;
  if (!yapp) return gank;
  const a = Array.from(yapp);
  const b = Array.from(gank);
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared].toLowerCase() === b[shared].toLowerCase()) shared++;
  // one is the start of the other (Gank's title is the first part of Yapp's caption): that start is the title, as written
  if (shared === b.length || shared === a.length) return a.slice(0, shared).join('');
  // they stop agreeing part way ("front or back ??" and "front or back?"): the shared part without the separator or punctuation left hanging
  const common = a.slice(0, shared).join('').replace(/[\s\-–—:;,.!?|·]+$/u, '').trim();
  return Array.from(common).length >= 3 ? common : gank;
}

// Does a saved post's first line fit a Gank post's caption (its title, or its title and text)?
export function captionMatches(localTitle: string, gank: Pick<GankPost, 'title' | 'content'>): boolean {
  const local = textKey(localTitle);
  const title = textKey(gank.title);
  const full = textKey(gank.title + gank.content);
  return local === title || (title.length >= 3 && local.startsWith(title)) || (local.length >= 3 && full.startsWith(local));
}

// The same files have the same sizes (in any order). Unknown sizes are never "the same".
export function sameSizes(a?: number[], b?: number[]): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((size, i) => size === y[i]);
}

// Which of a Gank post's files are not among the saved post's files, by size (by index). Unknown sizes mean all of them.
export function missingSizes(count: number, local?: number[], gank?: number[]): number[] {
  if (!local || !gank) return Array.from({ length: count }, (_, i) => i);
  const pool = [...local];
  const missing: number[] = [];
  for (let i = 0; i < count; i++) {
    const at = pool.indexOf(gank[i]);
    if (at >= 0) pool.splice(at, 1); else missing.push(i);
  }
  return missing;
}

export interface MatchPlan {
  matched: { local: string; gank: string; differs?: string[] }[];
  gankOnly: string[];
  ambiguous: { gank: string; candidates: string[] }[];
}

export function planMatches(locals: LocalPost[], ganks: GankPost[]): MatchPlan {
  const free = locals.filter(local => !local.hasGank);
  const edges = new Map<string, string[]>();
  for (const gank of ganks) {
    let candidates = free.filter(local => local.visibility === gank.audience && local.files === gank.media.length && captionMatches(local.title, gank));
    if (candidates.length > 1) {
      const exact = candidates.filter(local => sameSizes(local.sizes, gank.sizes));
      if (exact.length) candidates = exact;
    }
    edges.set(gank.id, candidates.map(local => local.dir));
  }

  const matched: { local: string; gank: string; differs?: string[] }[] = [];
  const claimed = new Set<string>();
  const done = new Set<string>();
  const take = (gank: string, local: string) => { matched.push({ local, gank }); claimed.add(local); done.add(gank); };

  // a Gank post with one candidate nobody else wants is a match; repeat, since each match can settle another
  for (let changed = true; changed;) {
    changed = false;
    for (const gank of ganks) {
      if (done.has(gank.id)) continue;
      const open = edges.get(gank.id)!.filter(local => !claimed.has(local));
      if (open.length !== 1) continue;
      const rivals = ganks.some(other => other.id !== gank.id && !done.has(other.id) && edges.get(other.id)!.includes(open[0]));
      if (!rivals) { take(gank.id, open[0]); changed = true; }
    }
  }

  // look-alikes whose files are all the same size are interchangeable: pairing them in order cannot attach anything wrong
  for (const gank of ganks) {
    if (done.has(gank.id)) continue;
    const open = edges.get(gank.id)!.filter(local => !claimed.has(local));
    if (open.length && gank.sizes && open.every(dir => sameSizes(locals.find(local => local.dir === dir)?.sizes, gank.sizes))) take(gank.id, open[0]);
  }

  // second pass, for what is left: the same caption but one more or fewer file, or another audience on each platform
  // (the creator edits a post on one side). If a saved post and a Gank post only fit each other, they are the same post,
  // and what differs is recorded with the match.
  const loose = new Map<string, string[]>();
  for (const gank of ganks) {
    if (done.has(gank.id) || edges.get(gank.id)!.some(local => !claimed.has(local))) continue;
    loose.set(gank.id, free.filter(local => !claimed.has(local.dir) && captionMatches(local.title, gank) && Math.abs(local.files - gank.media.length) <= 1).map(local => local.dir));
  }
  for (const [gankId, candidates] of loose) {
    const open = candidates.filter(dir => !claimed.has(dir));
    if (open.length !== 1) continue;
    const rivals = [...loose].some(([other, theirs]) => other !== gankId && !done.has(other) && theirs.includes(open[0]));
    if (rivals) continue;
    const gank = ganks.find(post => post.id === gankId)!;
    const local = locals.find(item => item.dir === open[0])!;
    const differs: string[] = [];
    if (local.visibility !== gank.audience) differs.push(`audience: Yapp ${local.visibility}, Gank ${gank.audience}`);
    if (local.files !== gank.media.length) differs.push(`files: Yapp ${local.files}, Gank ${gank.media.length}`);
    matched.push({ local: open[0], gank: gankId, differs });
    claimed.add(open[0]);
    done.add(gankId);
  }

  const gankOnly: string[] = [];
  const ambiguous: { gank: string; candidates: string[] }[] = [];
  for (const gank of ganks) {
    if (done.has(gank.id)) continue;
    const open = edges.get(gank.id)!.filter(local => !claimed.has(local));
    if (open.length) ambiguous.push({ gank: gank.id, candidates: open }); else gankOnly.push(gank.id);
  }
  return { matched, gankOnly, ambiguous };
}
