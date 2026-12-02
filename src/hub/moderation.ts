import { Guild, Message, PermissionFlagsBits } from 'discord.js';

// The old bot's trap channel (legacy/ganknow-discord/src/discord/moderation.ts): anyone who posts in a forbidden channel is
// punished. Plain chat deletes that member's messages from the last hour and times them out for an hour; a message that
// mentions @everyone, @here or a user deletes all their messages the bot can reach and bans them. Added over the old bot: staff
// (Administrator or Moderate Members) and the server owner are never touched, so a moderator who slips is not punished.
export type Action = 'ignore' | 'timeout' | 'ban';
export const HOUR_MS = 60 * 60 * 1000;

export const decide = (m: { authorIsBot: boolean; forbidden: boolean; mentionsOthers: boolean; isStaff: boolean }): Action =>
  m.authorIsBot || !m.forbidden || m.isStaff ? 'ignore' : m.mentionsOthers ? 'ban' : 'timeout';

// Channel IDs typed as "123, 456": digits only, no repeats, at most 5.
export const parseChannelIds = (raw: unknown): string[] => [...new Set((typeof raw === 'string' ? raw.split(/[\s,]+/) : []).filter(id => /^\d{17,20}$/.test(id)))].slice(0, 5);

// Deletes the author's messages in every text channel the bot can read; maxAgeMs limits it to recent ones. Channels it cannot reach are skipped.
async function deleteMemberMessages(guild: Guild, authorId: string, maxAgeMs?: number): Promise<number> {
  const cutoff = maxAgeMs === undefined ? 0 : Date.now() - maxAgeMs;
  let deleted = 0;
  for (const channel of (await guild.channels.fetch()).values()) {
    if (!channel || !channel.isTextBased() || !('messages' in channel)) continue;
    try {
      let before: string | undefined;
      while (true) {
        const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
        for (const candidate of batch.values()) {
          if (candidate.author.id !== authorId || candidate.createdTimestamp < cutoff) continue;
          try { await candidate.delete(); deleted++; } catch { /* one message that cannot be deleted does not stop the rest */ }
        }
        const oldest = batch.last();
        if (!oldest || batch.size < 100 || oldest.createdTimestamp < cutoff) break;
        before = oldest.id;
      }
    } catch { /* a channel the bot cannot read */ }
  }
  return deleted;
}

const busy = new Set<string>();

// Returns what it did, for the dashboard to show, or null when it did nothing.
export async function moderate(message: Message, forbiddenIds: string[]): Promise<string | null> {
  const member = message.member;
  if (!message.guild || !member) return null;
  const isStaff = message.guild.ownerId === message.author.id || member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ModerateMembers);
  const action = decide({ authorIsBot: message.author.bot, forbidden: forbiddenIds.includes(message.channelId), mentionsOthers: message.mentions.everyone || message.mentions.users.size > 0, isStaff });
  if (action === 'ignore') return null;
  const key = `${message.guildId}:${message.author.id}`;
  if (busy.has(key)) return null;
  busy.add(key);
  const tag = message.author.tag;
  try {
    if (action === 'ban') {
      if (!member.bannable) return `Could not ban ${tag}: the bot's role is not above theirs`;
      await member.ban({ deleteMessageSeconds: 604_800, reason: 'Mentioned everyone or a user in a forbidden channel' }); // first: the search below takes a while
      const deleted = await deleteMemberMessages(message.guild, message.author.id); // what is older than the week the ban clears
      return `Banned ${tag} for a mention in a forbidden channel, deleted ${deleted} messages`;
    }
    if (!member.moderatable) return `Could not time out ${tag}: the bot's role is not above theirs`;
    await member.timeout(HOUR_MS, 'Chatted in a forbidden channel'); // first, so they cannot keep posting during the search
    const deleted = await deleteMemberMessages(message.guild, message.author.id, HOUR_MS);
    return `Timed out ${tag} for an hour for chatting in a forbidden channel, deleted ${deleted} recent messages`;
  } catch (e) {
    return `Could not act on ${tag}: ${e instanceof Error ? e.message : 'failed'}`;
  } finally { busy.delete(key); }
}
