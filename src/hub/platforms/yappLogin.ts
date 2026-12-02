import { writeFileAtomic } from '../core/atomic';
import { Browser, chromium } from 'playwright';
import { SESSION_FILE } from '../publishers/yapp';

// "Connect Yapp": opens a Yapp sign-in window, waits until you are signed in, then saves the session. Google refuses
// sign-in inside automated browsers, so this is for Yapp's email sign-in. Nothing is typed for you: you sign in yourself.

const TIMEOUT_MS = 5 * 60_000;

export interface LoginState { state: 'idle' | 'waiting' | 'done' | 'error'; message: string }

let current: LoginState = { state: 'idle', message: '' };
let browser: Browser | null = null;
let cancelled = false;

export const getLoginState = (): LoginState => ({ ...current });

// A login saved another way makes the window's message (such as its time-out) out of date; a window still open is closed.
export async function dismissLogin(): Promise<void> {
  if (current.state === 'waiting') await cancelLogin();
  else current = { state: 'idle', message: '' };
}

export async function cancelLogin(): Promise<void> {
  cancelled = true;
  await browser?.close().catch(() => undefined);
}

export function startLogin(onConnected: () => void): void {
  if (current.state === 'waiting') return;
  cancelled = false;
  current = { state: 'waiting', message: 'A Yapp window opened. Sign in there; this closes by itself.' };
  run().then(onConnected).catch(error => {
    current = cancelled ? { state: 'idle', message: '' } : { state: 'error', message: error instanceof Error ? error.message : 'Could not connect' };
  });
}

async function run(): Promise<void> {
  browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('https://creators.yapp.ink/auth', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const deadline = Date.now() + TIMEOUT_MS;
    for (;;) {
      if (!browser.isConnected()) throw new Error('The Yapp window was closed before you signed in.');
      if (Date.now() > deadline) throw new Error('Timed out waiting for you to sign in. Try again.');
      const names = (await context.cookies()).map(cookie => cookie.name);
      if (names.includes('at') && names.includes('rt') && !page.url().includes('/auth')) break;
      await page.waitForTimeout(1000);
    }
    writeFileAtomic(SESSION_FILE, JSON.stringify(await context.storageState())); // whole or not at all: the page reads this file every second
    current = { state: 'done', message: 'Connected' };
  } finally {
    await browser.close().catch(() => undefined);
    browser = null;
  }
}
