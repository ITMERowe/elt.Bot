import { chromium, Page, Locator } from 'playwright';
import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import * as path from 'path';
import { PostPackage } from '../posting/outbox';
import { UnclearSend } from '../posting/unclearSend';
import { describeSlot } from './yappSchedule';

// Posts through the creator dashboard composer (creators.yapp.ink/feeds), reusing a session you exported from your
// own signed-in browser: Google refuses sign-in in automated browsers. See public/yapp-session-export.js.
// Selectors and labels come from the live composer (checked 2026-11-21); update them if Yapp changes its UI.
export const SESSION_FILE = path.join(__dirname, '..', '..', '..', 'data', 'sessions', 'yapp.json');
const FEED_URL = 'https://creators.yapp.ink/feeds';
const MEMBERSHIP_URL = 'https://creators.yapp.ink/membership';
export const TIERS_FILE = path.join(__dirname, '..', '..', '..', 'data', 'yapp-tiers.json');

export const hasYappSession = (): boolean => fs.existsSync(SESSION_FILE);

// Tiers differ per creator, so they are read from the signed-in account (the Membership page) instead of hardcoded.
export function readCachedTiers(): string[] {
  try {
    return JSON.parse(fs.readFileSync(TIERS_FILE, 'utf8')).tiers;
  } catch {
    return [];
  }
}

export interface TierDetail {
  name: string;
  members: number;
  activeMembers: number;
  sales: number; // rupiah, all time
  prices: { months: number; idr: number }[];
}

export function readCachedTierInfo(): { fetchedAt: string | null; details: TierDetail[] } {
  try {
    const cache = JSON.parse(fs.readFileSync(TIERS_FILE, 'utf8'));
    return { fetchedAt: cache.fetchedAt ?? null, details: cache.details ?? [] };
  } catch {
    return { fetchedAt: null, details: [] };
  }
}

// Yapp returns names HTML-escaped ("Melting &amp; Dripping").
export const decodeTierName = (name: string): string =>
  name.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').trim();

// Maps one tier from Yapp's tier-memberships list to what the Members screen shows.
export function tierDetail(tier: { name: string; memberCount?: number; activeMemberCount?: number; totalSales?: number; prices?: { durationMonth: number; priceIDR: number | null }[] }): TierDetail {
  return {
    name: decodeTierName(String(tier.name)),
    members: tier.memberCount ?? 0,
    activeMembers: tier.activeMemberCount ?? 0,
    sales: Math.round(tier.totalSales ?? 0),
    prices: (tier.prices ?? []).filter(price => price.priceIDR).map(price => ({ months: price.durationMonth, idr: price.priceIDR as number })).sort((a, b) => a.months - b.months)
  };
}

// Compares tier names ignoring emoji, case and punctuation.
export const tierKey = (name: string): string => decodeTierName(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// shortcut: first page only (10 tiers), which is what the Membership page itself loads.
export async function fetchYappTiers(): Promise<string[]> {
  if (!hasYappSession()) throw new Error('Add your Yapp session first');
  const browser = await chromium.launch({ headless: true });
  try {
    // Same time zone as this computer, so a scheduled time means what the dashboard showed.
    const context = await browser.newContext({ storageState: SESSION_FILE, timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
    const page = await context.newPage();
    const response = page.waitForResponse(r => r.url().includes('/api/v1/tier-memberships') && r.ok(), { timeout: 30_000 });
    response.catch(() => undefined); // avoid an unhandled rejection when we throw before awaiting it
    await page.goto(MEMBERSHIP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (page.url().includes('/auth')) throw new Error('Yapp session expired. Export a fresh one with public/yapp-session-export.js.');

    const body = await (await response).json();
    const active = (body.data?.data ?? []).filter((tier: { isActive?: boolean }) => tier.isActive !== false);
    const details: TierDetail[] = active.map(tierDetail).filter((tier: TierDetail) => tier.name);
    const tiers = details.map(tier => tier.name);
    writeFileAtomic(TIERS_FILE, JSON.stringify({ fetchedAt: new Date().toISOString(), tiers, details }, null, 2));
    return tiers;
  } finally {
    await browser.close();
  }
}

// After a tier or price dialog is confirmed, Yapp leaves the audience menu open (checked 2026-11-22), and while it is open the composer's own
// buttons cannot be read. Escape closes the menu and keeps the composer.
async function closeAudienceMenu(page: Page): Promise<void> {
  if (await page.getByRole('menu').isVisible().catch(() => false)) {
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
  }
}

async function chooseVisibility(page: Page, composer: Locator, pkg: PostPackage): Promise<void> {
  if (pkg.visibility === 'public') {
    await composer.getByRole('button', { name: 'Public', exact: true }).waitFor({ timeout: 10_000 });
    return;
  }
  await composer.getByRole('button', { name: 'Public', exact: true }).click();
  const menu = page.getByRole('menu');

  if (pkg.visibility === 'members') {
    await menu.getByText('Member only', { exact: true }).click();
    const tierDialog = page.getByRole('dialog').filter({ hasText: 'Select Membership Tier' });
    const boxes = tierDialog.getByRole('checkbox');
    const wanted = pkg.tiers.map(tierKey);
    let ticked = 0;
    for (let i = 0; i < (await boxes.count()); i++) {
      const row = tierKey(await boxes.nth(i).evaluate(el => el.closest('div')?.innerText ?? ''));
      if (wanted.includes(row)) {
        await boxes.nth(i).click();
        ticked++;
      }
    }
    if (ticked !== wanted.length) throw new Error(`Could not find every tier on Yapp: ${pkg.tiers.join(', ')}`);
    await tierDialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await tierDialog.waitFor({ state: 'hidden', timeout: 10_000 });
    await closeAudienceMenu(page);
    // The composer button reads "Member only" once tiers are set.
    await composer.getByRole('button', { name: 'Member only', exact: true }).waitFor({ timeout: 10_000 });
    return;
  }

  await menu.getByText('Pay per view', { exact: true }).click();
  const priceDialog = page.getByRole('dialog').filter({ hasText: 'Pay per view price' });
  await priceDialog.getByRole('textbox').pressSequentially(String(pkg.price));
  try {
    await priceDialog.getByRole('button', { name: /^Confirm Rp/ }).click({ timeout: 10_000 });
  } catch {
    throw new Error(`Yapp would not accept the price Rp${pkg.price}. It may be below your account's minimum (Yapp's docs list Rp20,000).`);
  }
  await priceDialog.waitFor({ state: 'hidden', timeout: 10_000 });
  await closeAudienceMenu(page);
  // The composer button reads "Exclusive Rp<price>" (thousands separators vary, so compare digits).
  const label = await composer.getByRole('button', { name: /Exclusive/ }).innerText({ timeout: 10_000 });
  if (label.replace(/\D/g, '') !== String(pkg.price)) throw new Error(`Yapp shows "${label.replace(/\s+/g, ' ')}", expected Rp${pkg.price}`);
}

// Yapp's schedule picker, mapped from the live composer (2026-11-21): the Schedule action is an icon-only toolbar
// button with the tooltip "Schedule". It opens a calendar with day buttons, two-digit hour and minute boxes (they need
// real key presses) and an AM/PM choice. There is no confirm button: the composer shows "Posting on <date>, <time>"
// and its submit button becomes "Schedule Post". A scheduled item never uses the plain Post button, and every step
// is checked, so anything unexpected stops with nothing posted.
async function scheduleInComposer(page: Page, composer: Locator, when: Date): Promise<void> {
  const slot = describeSlot(when);
  const stop = (what: string) => new Error(`${what}. Nothing was posted.`);

  const trigger = composer.locator('button:has(svg[class~="size-5.5"])').first();
  await trigger.hover();
  await page.getByRole('tooltip').filter({ hasText: 'Schedule' }).first().waitFor({ timeout: 5_000 }).catch(() => { throw stop("Could not find Yapp's Schedule button in the composer"); });
  await trigger.click();

  const picker = page.getByRole('dialog').filter({ has: page.locator('#minutes') });
  await picker.waitFor({ timeout: 10_000 }).catch(() => { throw stop("Yapp's schedule picker did not open"); });

  // Day buttons are named like "Wednesday, December 2nd, 2026"; page forward until the month shows.
  const day = picker.getByRole('button', { name: new RegExp(`^${slot.dayLabel}`) });
  for (let i = 0; i < 24 && !(await day.count()); i++) await picker.getByRole('button', { name: 'Go to the Next Month' }).click();
  if (!(await day.count())) throw stop(`Yapp's calendar has no ${slot.dayLabel}`);
  await day.click({ timeout: 10_000 }).catch(() => { throw stop(`Yapp would not let ${slot.dayLabel} be picked (too soon or in the past?)`); });

  for (const [box, digits] of [['#datetime-picker-hour-input', slot.hour], ['#minutes', slot.minutes]] as const) {
    await picker.locator(box).click();
    for (const digit of digits) await page.keyboard.press(digit);
  }
  const meridiem = picker.getByRole('combobox');
  if ((await meridiem.innerText()).trim() !== slot.meridiem) {
    await meridiem.click();
    await page.getByRole('option', { name: slot.meridiem, exact: true }).click();
  }

  await composer.getByText(`Posting on ${slot.chip}`).waitFor({ timeout: 10_000 }).catch(() => { throw stop(`Yapp did not show "Posting on ${slot.chip}"`); });
  await composer.getByPlaceholder('Post something here...').click(); // clicking away closes the picker
  const label = await composer.locator('button[type=submit]').innerText({ timeout: 10_000 });
  if (!/schedule post/i.test(label)) throw stop(`Yapp's submit button reads "${label.trim()}", not "Schedule Post"`);
}

// The submit button has been pressed by now, so a composer that stays open does not prove nothing went out.
const closedAfterSubmit = (composer: Locator) => composer.waitFor({ state: 'hidden', timeout: 2 * 60_000 })
  .catch(error => { throw new UnclearSend(`Yapp's composer did not close after submitting (${error.message.split('\n')[0]})`); });

export async function publishToYapp(pkg: PostPackage): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: SESSION_FILE });
    const page = await context.newPage();
    await page.goto(FEED_URL, { waitUntil: 'networkidle', timeout: 60_000 });
    if (page.url().includes('/auth')) throw new Error('Yapp session expired. Export a fresh one with public/yapp-session-export.js.');

    await page.getByText('Post something here...').first().click();
    const composer = page.getByRole('dialog').filter({ hasText: 'Create Post' });
    await composer.getByPlaceholder('Post something here...').fill(pkg.yappCaption ?? pkg.caption);
    if (pkg.media.length) await composer.locator('input[type=file]').setInputFiles(pkg.media);

    // Throws before posting if the visibility, tiers or price did not take effect.
    await chooseVisibility(page, composer, pkg);

    if (pkg.publishAt) {
      await scheduleInComposer(page, composer, new Date(pkg.publishAt));
      // click() waits until the button is enabled, which is when uploads have finished.
      await composer.locator('button[type=submit]').click({ timeout: 10 * 60_000 });
      await closedAfterSubmit(composer);
      // A scheduled post is listed under the Scheduled tab, not Published. Not seeing it is a warning, not a failure:
      // the post may well be scheduled, and failing here would make a retry schedule it twice.
      const listed = await page.getByRole('tab', { name: 'Scheduled' }).click().then(() => page.getByText(pkg.title, { exact: false }).first().waitFor({ timeout: 15_000 })).then(() => true, () => false);
      if (!listed) console.warn("  note: could not see the post in Yapp's Scheduled tab yet. Check it there before scheduling again.");
      return;
    }

    // click() waits until the Post button is enabled, which is when uploads have finished.
    await composer.getByRole('button', { name: 'Post', exact: true }).click({ timeout: 10 * 60_000 });
    await closedAfterSubmit(composer);
    const seen = await page.getByText(pkg.title, { exact: false }).first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
    if (!seen) console.warn("  note: could not see the post in Yapp's feed yet. Check it there before posting again.");
  } finally {
    await browser.close();
  }
}
