import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import * as path from 'path';
import { Browser, chromium } from 'playwright';
import { GANK_SESSION_FILE, gankSessionFromStorage } from './gank';

// "Connect Gank": opens Gank's sign-in page in a window, waits until you are signed in, then saves the login token the
// site keeps in the page (the same token the console script exports). Nothing is typed for you: you sign in yourself.
// Google refuses sign-in inside automated browsers, so Google sign-in still goes through the console script.

const TIMEOUT_MS = 5 * 60_000;

export interface GankLoginState { state: 'idle' | 'waiting' | 'done' | 'error'; message: string }

let current: GankLoginState = { state: 'idle', message: '' };
let browser: Browser | null = null;
let cancelled = false;

export const getGankLoginState = (): GankLoginState => ({ ...current });

// The same for Gank as dismissLogin in yappLogin.ts.
export async function dismissGankLogin(): Promise<void> {
  if (current.state === 'waiting') await cancelGankLogin();
  else current = { state: 'idle', message: '' };
}

export async function cancelGankLogin(): Promise<void> {
  cancelled = true;
  await browser?.close().catch(() => undefined);
}

export function startGankLogin(onConnected: () => void): void {
  if (current.state === 'waiting') return;
  cancelled = false;
  current = { state: 'waiting', message: 'A Gank window opened. Sign in there; this closes by itself.' };
  run().then(onConnected).catch(error => {
    current = cancelled ? { state: 'idle', message: '' } : { state: 'error', message: error instanceof Error ? error.message : 'Could not connect' };
  });
}

async function run(): Promise<void> {
  browser = await chromium.launch({ headless: false });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto('https://ganknow.com/login', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const deadline = Date.now() + TIMEOUT_MS;
    for (;;) {
      if (!browser.isConnected()) throw new Error('The Gank window was closed before you signed in.');
      if (Date.now() > deadline) throw new Error('Timed out waiting for you to sign in. Try again.');
      // the page navigates while you sign in, which makes a read fail now and then: just try again
      const stored = await page.evaluate(() => [localStorage.getItem('auth._token.local'), localStorage.getItem('auth._token_expiration.local')]).catch(() => null);
      const session = stored && gankSessionFromStorage(stored[0], stored[1]);
      if (session) {
        writeFileAtomic(GANK_SESSION_FILE, JSON.stringify({ ...session, savedAt: new Date().toISOString() }));
        break;
      }
      await page.waitForTimeout(1000);
    }
    current = { state: 'done', message: 'Connected' };
  } finally {
    await browser.close().catch(() => undefined);
    browser = null;
  }
}
