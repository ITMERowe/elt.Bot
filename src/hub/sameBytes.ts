import * as crypto from 'crypto';
import * as fs from 'fs';

const sizeOf = (file: string): number | undefined => { try { return fs.statSync(file).size; } catch { return undefined; } };

// The same picture saved twice is the same bytes. Sizes are compared first, so most files are never read.
export function sameBytes(file: string, others: string[]): boolean {
  const size = sizeOf(file);
  const candidates = size ? others.filter(other => other !== file && sizeOf(other) === size) : [];
  if (!candidates.length) return false;
  const hash = (name: string) => crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex');
  const mine = hash(file);
  return candidates.some(other => hash(other) === mine);
}
