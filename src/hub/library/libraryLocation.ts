import * as crypto from 'crypto';
import * as fs from 'fs';
import { migrateSidecars } from './sidecar';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';

// Where the library (posts, products and what the backup sets aside) lives. It is the project's Content folder unless you chose
// another one, for example on another drive; the choice is kept in data/settings.json.
// A chosen folder carries a marker file. Without it the library counts as unavailable (a drive that is not plugged in), and nothing
// is allowed to create an empty one in its place: a backup would then fetch every post again, from Yapp's smaller copies.
const ROOT = path.join(__dirname, '..', '..', '..');
export const SETTINGS_FILE = path.join(ROOT, 'data', 'settings.json');
export const DEFAULT_CONTENT = path.join(ROOT, 'Content');
export const MARKER = '.elt-library';
const COPYING = '.elt-copying';

const samePath = (a: string, b: string): boolean => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase(); // Windows ignores case
const within = (parent: string, child: string): boolean => path.resolve(child).toLowerCase().startsWith(path.resolve(parent).toLowerCase().replace(/[\\/]$/, '') + path.sep);

export function configuredContent(settingsFile = SETTINGS_FILE): string {
  if (!fs.existsSync(settingsFile)) return DEFAULT_CONTENT;
  // a damaged settings file must not read as "the default folder": that could start a second, empty library
  const chosen = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).contentDir;
  return typeof chosen === 'string' && chosen ? chosen : DEFAULT_CONTENT;
}
export const isAvailable = (dir: string): boolean => samePath(dir, DEFAULT_CONTENT) || fs.existsSync(path.join(dir, MARKER));

// For the command-line tools: the library's folder, or a clear stop when its drive is missing.
export function contentDir(): string {
  const dir = configuredContent();
  if (!isAvailable(dir)) throw new Error(`The library folder ${dir} is not there. Plug its drive in, or choose the folder again in Settings.`);
  migrateSidecars(dir); // details files still in the library move to the app's data folder
  return dir;
}

export function saveContentDir(dir: string, settingsFile = SETTINGS_FILE): void {
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsFile)) settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  writeFileAtomic(settingsFile, JSON.stringify({ ...settings, contentDir: path.resolve(dir) }, null, 2));
}

const holdsPosts = (dir: string): boolean => {
  try { return fs.readdirSync(path.join(dir, 'posts'), { withFileTypes: true }).some(entry => entry.isDirectory()); } catch { return false; }
};

// What choosing `target` would do: copy the library into an empty folder, or use a library that is already there.
export function inspectTarget(current: string, target: string, projectRoot = ROOT): { mode: 'copy' | 'use' } {
  if (!target || !path.isAbsolute(target)) throw new Error('Give the full path of a folder, such as D:\\ELT Library');
  const wanted = path.resolve(target);
  if (samePath(wanted, current)) throw new Error('That is the folder the library is in now');
  if (within(current, wanted) || within(wanted, current)) throw new Error('Choose a folder that is not inside the current library, and does not contain it');
  if (path.parse(wanted).root.toLowerCase() === wanted.toLowerCase()) throw new Error('Choose a folder, not a whole drive');
  const isDefault = samePath(wanted, path.join(projectRoot, 'Content'));
  if (!isDefault && (samePath(wanted, projectRoot) || within(wanted, projectRoot) || within(projectRoot, wanted))) throw new Error("Choose a folder outside the app's own folder");
  if (!fs.existsSync(wanted)) return { mode: 'copy' };
  if (!fs.statSync(wanted).isDirectory()) throw new Error('That is a file, not a folder');
  if (fs.existsSync(path.join(wanted, COPYING))) throw new Error('A copy into that folder did not finish. Choose another empty folder, or delete that one first.');
  if (fs.existsSync(path.join(wanted, MARKER)) || holdsPosts(wanted)) return { mode: 'use' };
  if (fs.readdirSync(wanted).length) throw new Error('That folder has other files in it. Choose an empty folder or a new one.');
  return { mode: 'copy' };
}

function filesIn(dir: string, base = ''): string[] {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(base, entry.name);
    return entry.isDirectory() ? filesIn(dir, relative) : [relative];
  });
}
const hashOf = (file: string): Promise<string> => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fs.createReadStream(file).on('error', reject).on('data', chunk => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
});

// Copies every file, reads each copy back and compares it, and only then marks the new folder as the library. Nothing is
// written over, and the old folder is left as it is.
export async function copyLibrary(from: string, to: string, onProgress: (done: number, total: number) => void = () => undefined): Promise<number> {
  if (inspectTarget(from, to).mode !== 'copy') throw new Error('That folder already holds a library');
  const files = filesIn(from).filter(file => file !== MARKER);
  fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(path.join(to, COPYING), 'A copy is under way. If this file stays, the copy did not finish.');
  for (const [index, file] of files.entries()) {
    const source = path.join(from, file), copy = path.join(to, file);
    await fs.promises.mkdir(path.dirname(copy), { recursive: true });
    await fs.promises.copyFile(source, copy, fs.constants.COPYFILE_EXCL);
    if (await hashOf(source) !== await hashOf(copy)) throw new Error(`The copy of ${file} does not match the original. Nothing was switched.`);
    const times = await fs.promises.stat(source);
    await fs.promises.utimes(copy, times.atime, times.mtime);
    onProgress(index + 1, files.length);
  }
  markLibrary(to);
  fs.rmSync(path.join(to, COPYING));
  return files.length;
}
export const markLibrary = (dir: string): void => fs.writeFileSync(path.join(dir, MARKER), 'ELT Bot library. Keep this file: the app uses it to know the folder is really there.\n');
