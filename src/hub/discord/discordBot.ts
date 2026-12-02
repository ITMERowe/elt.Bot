import * as fs from 'fs';
import * as path from 'path';
import { ChannelType, Client, GatewayIntentBits } from 'discord.js';
import { writeFileAtomic } from '../core/atomic';
import { DiscordConfig, Fetcher, readDiscord } from './discord';
import { createWelcomeBanner } from './welcomeBanner';
import { moderate, parseChannelIds } from './moderation';

// The bot's live login (the old bot's "presence"). It exists only while Welcome or Moderation is switched on, because both
// need the gateway. It needs the Server Members intent (Developer Portal > Bot > Privileged Gateway Intents).
const DATA = path.join(__dirname, '..', '..', '..', 'data');
export const WELCOME_FILE = path.join(DATA, 'discord-welcome.json');
export const MODERATION_FILE = path.join(DATA, 'discord-moderation.json');
const readJson = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
export const welcomeIsOn = (): boolean => readJson(WELCOME_FILE).on === true;
export const readModeration = (): { on: boolean; channelIds: string[] } => { const file = readJson(MODERATION_FILE); return { on: file.on === true, channelIds: parseChannelIds((file.channelIds ?? []).join?.(' ')) }; };
export const botWanted = (): boolean => welcomeIsOn() || readModeration().on;

let client: Client | null = null;
let ready = false;
let error = '';
let lastAction = '';
export const botState = () => ({ on: welcomeIsOn(), running: client !== null, ready, error, moderation: { ...readModeration(), lastAction } });

export async function stopBot(): Promise<void> {
  const old = client;
  client = null;
  ready = false;
  if (old) await old.destroy();
}

const reason = (e: unknown): string => {
  const text = e instanceof Error ? e.message : 'The Discord login failed';
  return /disallowed intents/i.test(text) ? 'Turn on Server Members Intent in the Developer Portal (Bot, Privileged Gateway Intents), then try again.' : text;
};

export async function startBot(config: DiscordConfig | null = readDiscord()): Promise<void> {
  await stopBot();
  error = '';
  if (!config) throw new Error('Add the Discord bot token and channel first.');
  const bot = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages] });
  client = bot;
  bot.once('clientReady', () => { ready = true; });
  bot.on('error', e => { error = reason(e); });
  bot.on('messageCreate', async message => {
    const mod = readModeration(); // read each time, so a change in the page applies at once
    if (!mod.on || !mod.channelIds.includes(message.channelId)) return;
    const done = await moderate(message, mod.channelIds);
    if (done) { lastAction = done; console.info(`[GUI] ${done}`); }
  });
  bot.on('guildMemberAdd', async member => {
    if (member.user.bot || !welcomeIsOn()) return;
    try {
      const channel = await bot.channels.fetch(config.channelId);
      if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) return;
      const banner = await createWelcomeBanner({ name: member.user.displayName, avatar: member.user.displayAvatarURL({ extension: 'png', size: 256 }), guildName: member.guild.name, memberCount: member.guild.memberCount });
      const message = await channel.send({ files: [{ attachment: banner, name: 'welcome.png' }] });
      if (channel.type === ChannelType.GuildAnnouncement) await message.crosspost().catch(() => undefined); // an announcement channel also publishes it to followers
    } catch (e) { error = `Could not welcome ${member.user.tag}: ${reason(e)}`; }
  });
  try { await bot.login(config.token); } catch (e) { client = null; error = reason(e); throw new Error(error); }
}

// Runs the login if Welcome or Moderation wants it, stops it if neither does.
export const syncBot = (): Promise<void> => (botWanted() ? startBot() : stopBot());

// A switch is saved only once the login works with it, so a refused login never leaves it on.
async function setFlag(file: string, next: Record<string, unknown>): Promise<void> {
  const before = readJson(file);
  writeFileAtomic(file, JSON.stringify(next));
  try { await syncBot(); } catch (e) { writeFileAtomic(file, JSON.stringify(before)); await syncBot().catch(() => undefined); throw e; }
}
export const setWelcome = (on: boolean): Promise<void> => setFlag(WELCOME_FILE, { on });
export const setModeration = (on: boolean, channelIds: string[]): Promise<void> => {
  if (on && !channelIds.length) throw new Error('Add the ID of the forbidden channel first.');
  return setFlag(MODERATION_FILE, { on, channelIds });
};

// A sample banner without logging in: the bot's own name and picture, with the server's name and count read over REST.
export async function previewBanner(config: DiscordConfig | null = readDiscord(), fetcher: Fetcher = fetch): Promise<Buffer> {
  if (!config) throw new Error('Add the Discord bot token and channel first.');
  const get = async (route: string) => {
    const response = await fetcher(`https://discord.com/api/v10${route}`, { headers: { Authorization: `Bot ${config.token}`, 'User-Agent': 'elt-bot-dashboard/0.1' }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Discord refused the request (${response.status})`);
    return response.json() as Promise<any>;
  };
  const me = await get('/users/@me');
  const channel = await get(`/channels/${config.channelId}`);
  const guild = channel.guild_id ? await get(`/guilds/${channel.guild_id}?with_counts=true`) : { name: 'your server', approximate_member_count: 1 };
  const avatar = me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=256` : 'https://cdn.discordapp.com/embed/avatars/0.png';
  return createWelcomeBanner({ name: me.global_name || me.username, avatar, guildName: guild.name, memberCount: guild.approximate_member_count ?? 1 });
}
