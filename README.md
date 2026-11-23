# elt.Bot: creator dashboard for Yapp, Gank and Patreon

A local dashboard for a creator or their manager. Write a post once and send it to Yapp, Gank and Patreon, keep a backup of every post and product with its audience and sales, and see tiers, members, earnings and the schedule on one screen each.

The original Ganknow-to-Discord bot is parked in [legacy/ganknow-discord](legacy/ganknow-discord) and does not run; its features are coming back one at a time under Tools > Discord (below). The welcome picture's artwork and fonts are still read from that folder.

## Setup

```powershell
npm install
npx playwright install chromium
npm run gui
```

Open http://127.0.0.1:4173. `npm run stop` shuts the dashboard down, and so does the power button at the bottom left. On Windows, `elt.Bot Dashboard.exe` starts the same thing (build it with `npm run build-exe`; it is not in git). Press N anywhere to start a new post. If the dashboard stops, the page shows a "turned off" screen and reloads by itself when it is back.

## The dashboard

| Section | What it shows |
| --- | --- |
| Home | Revenue, memberships, pay per view, products, active members, what is scheduled, earnings by day or month, the newest posts |
| Posts | Every backed-up post with its audience, tiers or price, date, sales and revenue. Search and filter by audience. Click one to see it like a post |
| Products | Each shop product once, with its Yapp and Gank prices, sales and the links buyers receive |
| Schedule | A calendar and the queue of scheduled posts, drafts and posts already sent |
| Members | Each membership tier per platform with its price and members |
| Activity | What the bot did, for posts and previews |
| Settings | The platform logins and the backup tools |
| Tools > Discord | The Discord bot token and channel, with a test message (more of the old bot's features are coming back here) |

The Yapp, Gank and Patreon pills at the top of Home, Members and Products show or hide that platform. Every section fits one screen; long lists page with Previous and Next. Hints show on hover, in a small card.

## Connect the platforms

- **Yapp**: **Connect Yapp** opens a Yapp window; sign in with your email and it closes by itself. Google refuses sign-in inside that window, so Settings has a fallback (a script you run in your own browser, then upload the `yapp.json` it saves).
- **Gank**: **Connect Gank** does the same with a Gank window, with the same Google fallback (`gank.json`). See `docs/gank-knowledge.md`.
- **Patreon**: two things in Settings. The Creator's Access Token (patreon.com/portal) lets the app read your tiers and patrons. The `session_id` cookie from your browser's cookies for patreon.com lets it post; it expires, so paste it again when posting stops working. See `docs/patreon-knowledge.md`.

Sessions stay in `data/sessions` on this computer.

## Post

Choose **New post**. Write a title and, if you want, a caption. Yapp posts the title only; Gank and Patreon show both. Add photos or videos, pick Members only (tick the tiers), Pay per view (a rupiah price for Yapp and a dollar price for Gank and Patreon; type one and the other fills in at today's rate) or Public, choose the platforms under **Post to**, and Now or a time. **Preview** posts nothing. **Publish** sends it at once and the sheet stays open until it is done. Your title, caption and prices are kept as a draft in the browser while you type.

Limits: Patreon takes pictures and text only (no video, no schedule) and a tier always includes the tiers above it. Yapp publishes scheduled posts itself, even if this app is closed. Gank categories (several allowed) show when Gank is a target.

From a terminal: `npm run post -- Outbox/<folder>` is a dry run, add `--live --yes` to publish. A post folder holds `caption.txt`, `post.json` (visibility, tiers, price and `priceUsd`, `title`, `categories`, optional `publishAt`) and the media; see [src/hub/outbox.ts](src/hub/outbox.ts).

## Back up your posts and products

**Back up now** in Settings reads your posts from Yapp (published, drafts, scheduled) and Gank, and your Yapp and Gank products. Each post is a folder `Content/posts/<date> <Title>/` (for example `2026-11-22 I bought a new sports bra`) with `post.md`, `meta.json` (id, audience, tiers, price, dates, sales, and one record per platform) and its media. A post on both platforms is one folder with a record for each; a post on one platform is marked "Only on Yapp" or "Only on Gank". Running it again is quick: saved posts are matched by id, only missing media is downloaded and sales and audience are refreshed. Posts you delete on Yapp stay in `Content/`. It also runs after every post you send, so the new post shows up in the Library. Products go to `Content/products/<date> <Title>/` with price, sales, description, thumbnail and the links buyers get (Drive links are saved, not the files). Patreon has no backup; posts this app sent are marked from the ids it recorded.

`npm run rename-posts -- --apply` renames older folders to the readable form (stop the dashboard first); every rename is logged in `data/folder-renames.json` so it can be undone.

## Discord

Tools > Discord brings back the old bot's features. Paste the bot token and the ID of the channel it posts in (Developer Portal for the token; Discord's Developer Mode, then right-click the channel, Copy Channel ID); both are checked with Discord before they are saved in `data/sessions/discord.json`. Once connected, the page leads with the features and the connection shrinks to one row with Change.

- **New posts**: tells the channel about new Gank posts, oldest first, at most 10 per click, after a confirm box. Nothing is announced until you press Start from now, so the back catalogue is never posted; Skip them moves on without sending. Members and pay per view posts go out as a title and a link only, never their pictures.
- **Welcome new members**: logs the bot in and posts a welcome picture when someone joins. Needs Server Members Intent switched on in the Developer Portal (Bot, Privileged Gateway Intents). Preview draws a sample and sends nothing.
- **Forbidden channel**: off until you switch it on. Plain chat in the channel IDs you give deletes that member's last hour of messages and times them out for an hour; a message that mentions @everyone, @here or someone deletes all their messages and bans them. Staff and the server owner are never touched. The bot needs Ban Members, Moderate Members and Manage Messages and a role above the people it acts on. Try it on a throwaway server first.

## Patreon back-fill scripts

For copying saved posts and products to Patreon (they post for real, oldest first, with notifications off, and remember what is done): `npx ts-node src/hub/patreonBackfill.ts [count]`, `patreonProducts.ts [count]`, and `patreonReplace.ts` to put the full-size pictures on posts already made. Start with a count of 1 and check the result on Patreon.

## Layout

| Path | What |
| --- | --- |
| `src/guiServer.ts` | Dashboard server |
| `src/hub/` | Post package format, queue, library, publishers (Yapp, Gank, Patreon), backups, Patreon scripts, the Discord bot (`discord.ts`, `announce.ts`, `discordBot.ts`, `moderation.ts`, `welcomeBanner.ts`) |
| `public/` | The dashboard: `index.html`, `styles.css` and its scripts in load order (`core.js`, `shell.js`, `earnings.js`, `screens.js`, `forms.js`, `composer.js`, `boot.js`, `discord.js`), plus the browser scripts (backup, session export) |
| `Content/posts/`, `Content/products/` | Your backup, one folder per post or product (local only) |
| `Outbox/`, `data/` | Drafts, sessions, caches, records of what was posted (local only) |
| `docs/` | What each platform's docs and live app do: `yapp-knowledge.md`, `gank-knowledge.md`, `gank-posting-plan.md`, `patreon-knowledge.md` |
| `launcher/` | Windows launcher for the dashboard (its build output and the exe are not in git) |
| `legacy/ganknow-discord/` | The parked Ganknow and Discord bot |

Tests: `npm test`.
