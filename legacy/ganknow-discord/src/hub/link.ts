// Pairs the same post across two platforms. Posts have no shared id, so titles are the key.
export interface SourcePost {
  id: string;
  title: string;
  order: number; // position in the feed, newest first
}

export interface Link {
  a: SourcePost;
  b: SourcePost;
  match: 'exact' | 'prefix';
}

export function normalizeTitle(title: string): string {
  const text = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return text || title.replace(/[\s️]+/g, ''); // emoji-only titles compare as typed
}

function byTitle(posts: SourcePost[]): Map<string, SourcePost[]> {
  const groups = new Map<string, SourcePost[]>();
  for (const post of [...posts].sort((x, y) => x.order - y.order)) {
    const key = normalizeTitle(post.title);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  return groups;
}

export function linkPosts(a: SourcePost[], b: SourcePost[]): { links: Link[]; onlyA: SourcePost[]; onlyB: SourcePost[] } {
  const links: Link[] = [];
  const linkedA = new Set<SourcePost>();
  const linkedB = new Set<SourcePost>();
  const add = (x: SourcePost, y: SourcePost, match: Link['match']) => {
    links.push({ a: x, b: y, match });
    linkedA.add(x);
    linkedB.add(y);
  };

  // Pass 1: identical titles. Repeated titles pair up by feed position (both feeds are newest first).
  const groupsB = byTitle(b);
  for (const [key, postsA] of byTitle(a)) {
    const postsB = groupsB.get(key) ?? [];
    postsA.slice(0, postsB.length).forEach((x, i) => add(x, postsB[i], 'exact'));
  }

  // Pass 2: one title is the start of the other ("Minipack - X" vs "Minipack - X - long caption").
  // shortcut: only unambiguous pairs are linked, anything with two candidates stays unlinked, review by hand.
  const restA = a.filter(x => !linkedA.has(x) && normalizeTitle(x.title));
  const restB = b.filter(y => !linkedB.has(y) && normalizeTitle(y.title));
  const related = (x: SourcePost, y: SourcePost) => {
    const [nx, ny] = [normalizeTitle(x.title), normalizeTitle(y.title)];
    return Math.min(nx.length, ny.length) >= 8 && (nx.startsWith(ny) || ny.startsWith(nx));
  };
  for (const x of restA) {
    const candidates = restB.filter(y => related(x, y));
    if (candidates.length === 1 && restA.filter(other => related(other, candidates[0])).length === 1) {
      add(x, candidates[0], 'prefix');
    }
  }

  return { links, onlyA: a.filter(x => !linkedA.has(x)), onlyB: b.filter(y => !linkedB.has(y)) };
}
