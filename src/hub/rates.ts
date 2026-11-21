import * as fs from 'fs';
import * as path from 'path';

// US dollars to rupiah, for the Both view of Home, which adds Gank's dollars to Yapp's rupiah. The rate is an estimate
// (a mid-market rate from a public service, open.er-api.com, no key and nothing about you is sent), cached in
// data/fx-rate.json and refreshed when it is over 6 hours old. Without a rate the Both view shows the two amounts
// separately and adds nothing.

const FILE = path.join(__dirname, '..', '..', 'data', 'fx-rate.json');
export const RATE_MAX_AGE_MS = 6 * 3_600_000;

export interface Rate { idrPerUsd: number; fetchedAt: string }

// The rate from the service's answer, or null when it does not look right (rupiah per dollar is in the thousands).
export function rateFromResponse(body: any): number | null {
  const rate = body?.result === 'success' ? Number(body?.rates?.IDR) : NaN;
  return Number.isFinite(rate) && rate > 1_000 && rate < 100_000 ? rate : null;
}

export function readCachedRate(): Rate | null {
  try {
    const cached = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Number.isFinite(cached.idrPerUsd) && typeof cached.fetchedAt === 'string' ? cached : null;
  } catch { return null; }
}

export const rateIsStale = (rate: Rate | null, now = new Date()): boolean => !rate || now.getTime() - new Date(rate.fetchedAt).getTime() > RATE_MAX_AGE_MS;

export async function fetchUsdIdr(now = new Date()): Promise<Rate> {
  const response = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`The exchange rate service answered ${response.status}`);
  const idrPerUsd = rateFromResponse(await response.json());
  if (idrPerUsd === null) throw new Error('The exchange rate service did not return a usable rate');
  const rate = { idrPerUsd, fetchedAt: now.toISOString() };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(rate));
  return rate;
}
