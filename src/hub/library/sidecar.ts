import * as fs from 'fs';
import * as path from 'path';

// The details of a post or product (meta.json, post.md, product.md) are the app's, so they live in data/library-data/<posts|products>/<folder>/,
// not in the backup folder, which holds only the pictures and videos. The key is the kind and the folder name, so choosing another
// folder (or drive) for the library keeps every post's details.
const DEFAULT_ROOT = path.join(__dirname, '..', '..', '..', 'data', 'library-data');
let root = process.env.ELT_SIDECAR_ROOT || DEFAULT_ROOT;
export const sidecarRoot = (): string => process.env.ELT_SIDECAR_ROOT || root;
export function useSidecarRoot(dir: string): void { process.env.ELT_SIDECAR_ROOT = dir; }

export const SIDECAR_FILES = ['meta.json', 'post.md', 'product.md'];

// Same arguments as path.join(folder..., file): the folder is everything before the last argument. Its parent's name says posts or products.
export function sidecar(...parts: string[]): string {
  const file = parts[parts.length - 1];
  const folder = path.join(...parts.slice(0, -1));
  const target = path.join(sidecarRoot(), path.basename(path.dirname(folder)), path.basename(folder), file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  return target;
}

// A folder moved or renamed in the library takes its details with it. Nothing is overwritten.
export function moveSidecar(from: string, to: string): void {
  const source = path.join(sidecarRoot(), path.basename(path.dirname(from)), path.basename(from));
  const dest = path.join(sidecarRoot(), path.basename(path.dirname(to)), path.basename(to));
  if (source === dest || !fs.existsSync(source) || fs.existsSync(dest)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(source, dest);
}

// One-time move of details still sitting in the library folders. The originals are copied to a backup folder first, every copy is checked,
// and only then is the file removed from the library. Safe to run again. Returns how many files moved.
export function migrateSidecars(library: string, backupRoot = path.join(__dirname, '..', '..', '..', 'data', 'backups', 'library-details-before-move')): number {
  let moved = 0;
  for (const kind of ['posts', 'products']) {
    const kindDir = path.join(library, kind);
    let folders: fs.Dirent[];
    try { folders = fs.readdirSync(kindDir, { withFileTypes: true }).filter(entry => entry.isDirectory()); } catch { continue; }
    for (const folder of folders) {
      for (const name of SIDECAR_FILES) {
        const source = path.join(kindDir, folder.name, name);
        if (!fs.existsSync(source)) continue;
        const bytes = fs.readFileSync(source);
        let saved = path.join(backupRoot, kind, folder.name, name);
        fs.mkdirSync(path.dirname(saved), { recursive: true });
        for (let n = 1; fs.existsSync(saved) && !fs.readFileSync(saved).equals(bytes); n++) saved = path.join(backupRoot, kind, folder.name, `${name}.${n}`); // a different earlier copy is kept too
        if (!fs.existsSync(saved)) fs.writeFileSync(saved, bytes);
        const target = sidecar(kindDir, folder.name, name);
        if (!fs.existsSync(target)) fs.writeFileSync(target, bytes); // an existing one is the app's newer copy
        if (!fs.readFileSync(saved).equals(bytes) || !fs.existsSync(target)) throw new Error(`Could not copy ${source} safely; nothing was removed`);
        fs.rmSync(source);
        moved++;
      }
    }
  }
  return moved;
}
