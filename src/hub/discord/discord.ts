import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';

// Discord for the dashboard, over its REST API: a bot token and the channel the bot posts in, saved by hand as
// data/sessions/discord.json (never in git). No gateway login and no discord.js: sending needs only these calls.
// The old Ganknow-to-Discord bot logged in with discord.js (it is in the git history before the legacy folder was removed); its features come back here one at a time.
const API = 'https://discord.com/api/v10';
export const DISCORD_FILE = path.join(__dirname, '..', '..', '..', 'data', 'sessions', 'discord.json');

export interface DiscordConfig { token: string; channelId: string; channelName?: string }
export type Fetcher = typeof fetch;

export function readDiscord(): DiscordConfig | null {
  try {
    const file = JSON.parse(fs.readFileSync(DISCORD_FILE, 'utf8'));
    return typeof file.token === 'string' && file.token && typeof file.channelId === 'string' && file.channelId ? file : null;
  } catch { return null; }
}
export const hasDiscord = (): boolean => !!readDiscord();

export const cleanChannelId = (raw: unknown): string | null => (typeof raw === 'string' && /^\d{17,20}$/.test(raw.trim()) ? raw.trim() : null);
export const cleanToken = (raw: unknown): string | null => {
  const text = typeof raw === 'string' ? raw.trim().replace(/^Bot\s+/i, '') : '';
  return /^[\w.-]{40,120}$/.test(text) ? text : null;
};

async function call(method: string, route: string, token: string, body?: unknown, fetcher: Fetcher = fetch): Promise<any> {
  const response = await fetcher(API + route, {
    method,
    headers: { Authorization: `Bot ${token}`, 'User-Agent': 'elt-bot-dashboard/0.1', ...(body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  });
  if (response.status === 401) throw new Error('Discord refused the bot token. Copy it again from the Developer Portal (Bot, Reset Token).');
  if (response.status === 403) throw new Error('The bot cannot use that channel. Invite it to the server and give it View Channel and Send Messages there.');
  if (response.status === 404) throw new Error('Discord has no channel with that ID. Turn on Developer Mode, then right-click the channel and Copy Channel ID.');
  if (response.status === 429) throw new Error('Discord rate limit hit. Wait a moment and try again.');
  if (!response.ok) throw new Error(`Discord refused the request (${response.status})`);
  return response.status === 204 ? null : response.json();
}

// Saved only after Discord shows the bot can see the channel, so a wrong paste is never stored. Returns the channel's name.
export async function saveDiscord(rawToken: unknown, rawChannel: unknown, fetcher: Fetcher = fetch): Promise<string> {
  const token = cleanToken(rawToken);
  const channelId = cleanChannelId(rawChannel);
  if (!token) throw new Error('That does not look like a bot token.');
  if (!channelId) throw new Error('A channel ID is 17 to 20 digits.');
  const channel = await call('GET', `/channels/${channelId}`, token, undefined, fetcher);
  const channelName = typeof channel?.name === 'string' ? channel.name : channelId;
  writeFileAtomic(DISCORD_FILE, JSON.stringify({ token, channelId, channelName, savedAt: new Date().toISOString() }));
  return channelName;
}

export interface DiscordEmbed { title: string; description?: string; url?: string; color?: number }
export interface DiscordExtras { image?: string; button?: { label: string; url: string } } // image: a local file, sent as an attachment under the embed

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // Discord's limit for a bot's upload; a bigger picture is left off, the link still goes out

// One message with one embed (and a link button) in the saved channel.
export async function sendDiscordEmbed(embed: DiscordEmbed, config: DiscordConfig | null = readDiscord(), fetcher: Fetcher = fetch, extras: DiscordExtras = {}): Promise<void> {
  if (!config) throw new Error('Add the Discord bot token and channel first.');
  const photo = extras.image && fs.existsSync(extras.image) && fs.statSync(extras.image).size <= MAX_IMAGE_BYTES ? extras.image : null;
  const name = photo ? `picture${path.extname(photo).toLowerCase()}` : '';
  const message = {
    embeds: [{ color: 0x1f385b, ...embed, ...(photo ? { image: { url: `attachment://${name}` } } : {}) }],
    ...(extras.button ? { components: [{ type: 1, components: [{ type: 2, style: 5, label: extras.button.label, url: extras.button.url }] }] } : {})
  };
  let body: unknown = message;
  if (photo) { // a picture goes as a multipart upload next to the JSON
    const form = new FormData();
    form.append('payload_json', JSON.stringify(message));
    form.append('files[0]', new Blob([fs.readFileSync(photo)]), name);
    body = form;
  }
  await call('POST', `/channels/${config.channelId}/messages`, config.token, body, fetcher);
}

// Plain text in any channel the bot can write to (the forbidden channel's warning).
export async function sendDiscordText(text: string, channelId: string, config: DiscordConfig | null = readDiscord(), fetcher: Fetcher = fetch): Promise<void> {
  if (!config) throw new Error('Add the Discord bot token and channel first.');
  await call('POST', `/channels/${channelId}/messages`, config.token, { content: text }, fetcher);
}
