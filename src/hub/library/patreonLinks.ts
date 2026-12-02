import { sidecar } from './sidecar';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';

// Patreon has no backup of its own, so the library learns which saved posts are on Patreon from what this app posted:
//   data/patreon-backfill.json  { saved post id: Patreon post id }   (the backfill)
//   data/patreon-products.json  { saved product id: Patreon post id } (products posted as pay per post)
//   data/published.json         { Outbox name: { ganknow: { id }, patreon: { id } } }  (posts made from the composer: tied to
//                                the saved post through its Gank id, because the saved copy only exists once a backup has read it)
// Each match is written into that post's meta.json as platforms.patreon = { id, url }. Returns how many files changed.
export interface LinkFiles { backfill: string; products: string; published: string }
const DATA = path.resolve('data');
export const defaultLinkFiles = (): LinkFiles => ({ backfill: path.join(DATA, 'patreon-backfill.json'), products: path.join(DATA, 'patreon-products.json'), published: path.join(DATA, 'published.json') });

const readJson = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };

function linkFolder(folder: string, wanted: (meta: any) => string | undefined): number {
  if (!fs.existsSync(folder)) return 0;
  let changed = 0;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = sidecar(folder, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(file)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
      const id = wanted(meta);
      if (!id || meta.platforms?.patreon?.id === id) continue;
      meta.platforms = { ...(meta.platforms ?? {}), patreon: { id, url: `https://www.patreon.com/posts/${id}` } };
      writeFileAtomic(file, JSON.stringify(meta, null, 2));
      changed++;
    } catch { /* an unreadable meta.json is left alone */ }
  }
  return changed;
}

export function linkPatreonPosts(contentDir: string, files: LinkFiles = defaultLinkFiles()): number {
  const backfill = readJson(files.backfill);
  const products = readJson(files.products);
  const byGank = new Map<string, string>();
  for (const entry of Object.values<any>(readJson(files.published))) if (entry?.ganknow?.id && entry?.patreon?.id) byGank.set(String(entry.ganknow.id), String(entry.patreon.id));
  const ids = (meta: any): string[] => [meta.id, meta.platforms?.yapp?.id, meta.platforms?.gank?.id].filter((id): id is string => typeof id === 'string');
  return linkFolder(path.join(contentDir, 'posts'), meta => {
    for (const id of ids(meta)) if (backfill[id] || byGank.get(id)) return String(backfill[id] ?? byGank.get(id));
    return undefined;
  }) + linkFolder(path.join(contentDir, 'products'), meta => {
    for (const id of ids(meta)) if (products[id]) return String(products[id]);
    return undefined;
  });
}
