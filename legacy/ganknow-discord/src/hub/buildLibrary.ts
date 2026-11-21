import * as fs from 'fs';
import * as path from 'path';
import { linkPosts, SourcePost } from './link';

// Builds data/library.json: one entry per piece of content, with where it lives on each platform and in the backup.
const LEGACY = path.join(__dirname, '..', '..'); // legacy/ganknow-discord
const BACKUP_DIR = path.join(LEGACY, '..', '..', 'Content'); // the Yapp backup lives at the repo root
const GANKNOW_BACKUP_DIR = path.join(LEGACY, 'data', 'ganknow');
const STATE_FILE = path.join(LEGACY, 'data', 'state.json');
const LIBRARY_FILE = path.join(LEGACY, 'data', 'library.json');

interface YappBackup { dir: string; title: string; age: string; memberOnly: boolean; files: string[] }
interface GanknowPost { id: string; url: string; title?: string; locked?: boolean; pinned?: boolean }

// Yapp source: the folders the export script saved (Content/<NNN>-<title>/meta.json), newest first.
function readYappBackups(): YappBackup[] {
  return fs.readdirSync(BACKUP_DIR).sort().flatMap(dir => {
    const metaFile = path.join(BACKUP_DIR, dir, 'meta.json');
    if (!fs.existsSync(metaFile)) return [];
    return [{ dir, ...JSON.parse(fs.readFileSync(metaFile, 'utf8')) }];
  });
}

// Ganknow source: posts the bot already tracks. shortcut: reads stored state, run `npm run update-fetch` first for fresh posts.
function readGanknowPosts(): GanknowPost[] {
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).seenPosts;
}

function main(): void {
  const yapp = readYappBackups();
  const ganknow = readGanknowPosts();
  const { links, onlyA, onlyB } = linkPosts(
    ganknow.map((p, order): SourcePost => ({ id: p.id, title: p.title ?? '', order })),
    yapp.map((p, order): SourcePost => ({ id: p.dir, title: p.title, order }))
  );

  const ganknowById = new Map(ganknow.map(p => [p.id, p]));
  const yappByDir = new Map(yapp.map(p => [p.dir, p]));
  const yappEntry = (p: YappBackup) => ({ dir: p.dir, memberOnly: p.memberOnly, age: p.age, files: p.files.length });
  const ganknowEntry = (p: GanknowPost) => ({
    id: p.id,
    url: p.url,
    locked: !!p.locked,
    pinned: !!p.pinned,
    backedUp: fs.existsSync(path.join(GANKNOW_BACKUP_DIR, p.id, 'meta.json'))
  });

  const items = [
    ...links.map(l => ({ title: yappByDir.get(l.b.id)!.title, match: l.match, yapp: yappEntry(yappByDir.get(l.b.id)!), ganknow: ganknowEntry(ganknowById.get(l.a.id)!) })),
    ...onlyB.map(p => ({ title: p.title, yapp: yappEntry(yappByDir.get(p.id)!) })),
    ...onlyA.map(p => ({ title: p.title, ganknow: ganknowEntry(ganknowById.get(p.id)!) }))
  ];
  fs.writeFileSync(LIBRARY_FILE, JSON.stringify({ builtAt: new Date().toISOString(), items }, null, 2));

  const exact = links.filter(l => l.match === 'exact').length;
  console.log(`yapp backups: ${yapp.length} | ganknow posts: ${ganknow.length}`);
  console.log(`linked: ${links.length} (${exact} exact, ${links.length - exact} by title prefix)`);
  console.log(`only on ganknow: ${onlyA.length} | only on yapp: ${onlyB.length}`);
  console.log(`wrote ${LIBRARY_FILE}`);
}

main();
