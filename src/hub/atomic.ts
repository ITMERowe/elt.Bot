import * as fs from 'fs';
import * as path from 'path';

// Writes a file whole or not at all. The dashboard reads these files while jobs write them (every second for the login
// and the caches, every 15 seconds for each post's meta.json), and a plain write shows a half-written file for a moment:
// a login that looks missing, a tier list that empties, a post that drops out of the list.
export function writeFileAtomic(file: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, data);
  try {
    fs.renameSync(temp, file);
  } catch (error) {
    // Windows refuses to replace a file another process has open at that instant: write it in place instead (best effort). Anything else is a real failure.
    if (!['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    fs.writeFileSync(file, data);
    fs.rmSync(temp, { force: true });
  }
}
