# elt.Bot developer notes

The full technical reference. The short guide for everyday use is the [README](../README.md).

A local dashboard for a creator or their manager. Write a post once and send it to Yapp, Gank and Patreon, keep a backup of every post and product with its audience and sales, and see tiers, members, earnings and the schedule on one screen each.

The original Ganknow-to-Discord bot was removed from the repo (it is in the git history before 2026-12-02); its features are coming back one at a time under Tools > Discord (below). The welcome picture's artwork and fonts are in `assets/welcome/`.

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

- **Yapp, Gank, Patreon posting and turbo.cr**: sign in with your normal browser (Firefox or Zen; Google sign-in works there), then press **Connect Yapp**, **Connect Gank**, **Connect Patreon** or **Connect turbo.cr** in the **ELT Bot Connect** add-on (`addon/`, see below). The dashboard must be running on its default port. Settings > **Other ways to connect** keeps the email sign-in window and the session-script upload. See `docs/gank-knowledge.md`.
- **Patreon**: two things in Settings. The Creator's Access Token (patreon.com/portal) lets the app read your tiers and patrons. To let it post, press **Connect Patreon** in the add-on (or paste the `session_id` cookie in Settings); it expires, so connect again when posting stops working. See `docs/patreon-knowledge.md`.

Sessions stay in `data/sessions` on this computer.

## The library folder

Backups are saved in `Content/` unless you choose another folder (Backup page > **Change folder…**), for example on another drive. An empty folder gets a checked copy of your library, and the old one is left for you to delete. A folder that already holds a library is used as it is. If that drive is missing, backups stay off. **Open folder** shows the library in Explorer; a post's own **Open folder** button is at the bottom of its preview.

The dashboard shows smaller pictures, and a smaller copy of each video (made the first time you play it, with the FFmpeg that comes with the app; until it is ready the original plays). These copies are kept in `data/` on this computer. Posting always sends the originals. FFmpeg is GPL software: if you hand the app to others with it included, you must follow that licence.

### Install the add-on

The add-on reads a login only when you press its button, and sends it only to `127.0.0.1`.

**Where to get it:** the add-on lives on its own branch, [`addon`](https://github.com/ITMERowe/elt.Bot/tree/addon), which holds only the add-on. Download it with **Code > Download ZIP** on that branch (or `git clone -b addon https://github.com/ITMERowe/elt.Bot.git`), unzip it, and follow the steps below.

The add-on supports Firefox and Zen (127 or newer). Chrome and Edge are not supported yet.

- **To try it in Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `addon/manifest.json`. Firefox removes it when you close the browser.
- **To keep it in Firefox, or give it to someone else:** Firefox only keeps add-ons that Mozilla has signed. Zip the files inside `addon/` (not the folder itself), submit the zip at addons.mozilla.org as **On your own** (unlisted, free, needs a Mozilla account), and download the signed `.xpi`. Whoever uses it opens that file in Firefox and chooses **Add**.

## Post

Choose **New post**. Write a title and, if you want, a caption. Yapp has one text, so it gets the title, a blank line and the caption; Gank and Patreon show them apart. Add photos or videos, pick Members only (tick the tiers), Pay per view (a rupiah price for Yapp and a dollar price for Gank and Patreon; type one and the other fills in at today's rate) or Public, choose the platforms under **Post to**, and Now or a time. **Preview** posts nothing. **Publish** sends it at once and the sheet stays open until it is done. Your title, caption and prices are kept as a draft in the browser while you type.

Limits: Patreon takes pictures and text only (no video, no schedule) and a tier always includes the tiers above it. Yapp publishes scheduled posts itself, even if this app is closed. Gank categories (several allowed) show when Gank is a target.

From a terminal: `npm run post -- Outbox/<folder>` is a dry run, add `--live --yes` to publish. A post folder holds `caption.txt`, `post.json` (visibility, tiers, price and `priceUsd`, `title`, `categories`, optional `publishAt`) and the media; see [src/hub/posting/outbox.ts](../src/hub/posting/outbox.ts).

## Back up your posts and products

**Back up** (the Backup page, under Tools) reads your posts from Yapp (published, drafts, scheduled), Gank and Patreon, and your Yapp and Gank products. Each post is a folder `<library>/posts/<date> <Title>/` (for example `2026-11-22 I bought a new sports bra`) holding only its pictures and videos. Its details (`post.md`, `meta.json`: id, audience, tiers, price, dates, sales, and one record per platform) are the app's and live in `data/library-data/posts/<same folder name>/` (`src/hub/library/sidecar.ts`), so the library folder is ready to re-upload or send as it is. A post on both platforms is one folder with a record for each; a post on one platform is marked "Only on Yapp" or "Only on Gank". Running it again is quick: saved posts are matched by id, only missing media is downloaded and sales and audience are refreshed. Posts you delete on Yapp stay in `Content/`. It also runs after every post you send, so the new post shows up in the Library. Products go to `Content/products/<date> <Title>/` with price, sales, description, thumbnail and the links buyers get (Drive links are saved, not the files). Patreon is read too (`patreonBackup.ts`): each Patreon post is matched to the saved post with its Patreon id and only that post's Patreon record (audience, tiers, price, collections, date, likes) is refreshed, with no file touched; a Patreon post nobody saved is saved on its own with its pictures; a post that is the Patreon side of a shop product refreshes the product's record (Patreon has no products apart from pay per view posts); a saved post Patreon no longer lists is marked removed and kept.

`npm run rename-posts -- --apply` renames older folders to the readable form (stop the dashboard first); every rename is logged in `data/folder-renames.json` so it can be undone.

## Discord

Tools > Discord brings back the old bot's features. Paste the bot token and the ID of the channel it posts in (Developer Portal for the token; Discord's Developer Mode, then right-click the channel, Copy Channel ID); both are checked with Discord before they are saved in `data/sessions/discord.json`. Once connected, the page leads with the features and the connection shrinks to one row with Change.

- **New posts**: tells the channel about new Gank posts, oldest first, at most 10 per click, after a confirm box. Nothing is announced until you press Start from now, so the back catalogue is never posted; Skip them moves on without sending. Members and pay per view posts go out as a title and a link only, never their pictures.
- **Welcome new members**: logs the bot in and posts a welcome picture when someone joins. Needs Server Members Intent switched on in the Developer Portal (Bot, Privileged Gateway Intents). Preview draws a sample and sends nothing.
- **Forbidden channel**: off until you switch it on. Plain chat in the channel IDs you give deletes that member's last hour of messages and times them out for an hour; a message that mentions @everyone, @here or someone deletes all their messages and bans them. Staff and the server owner are never touched. The bot needs Ban Members, Moderate Members and Manage Messages and a role above the people it acts on. Try it on a throwaway server first.

## Patreon back-fill scripts

In the dashboard, the Backup page (sidebar > Tools) has one row per platform with **Back up from Yapp / Gank / Patreon** and **Backfill to Yapp / Gank / Patreon**, and **Back up from all**. Backfill first runs the tool below as a dry run to count what would go out, asks you to confirm, then runs it for real (`src/hub/posting/backfillRun.ts`); **Stop after this post** writes `data/backfill.stop`, which the tools check between posts. The scripts can still be run by hand:

For copying saved posts and products to Patreon (oldest first, with notifications off, remembering what is done): `npx ts-node src/tools/patreonBackfill.ts [count|all] [--live]` (posts and products together; without `--live` it only prints what it would do). `patreonReplace.ts [folder]` puts the full-size pictures on posts already made; it edits them for real. Start with a count of 1 and check the result on Patreon.

Fixes for posts already on Patreon, each skipping any post Patreon suspended or you deleted: `patreonLinkify.ts [id | --videos]` saves posts again from the saved data (captions, clickable links, collections), `patreonVideoThumbs.ts [folder]` gives video posts their thumbnail and the Videos collection, and `patreonBlurred.ts <folder>` re-saves a suspended post with blurred pictures and a Google Drive link (links in `data/drive-links.json`). Videos go to turbo.cr (Settings > turbo.cr) and the post carries the link.

## Yapp and Gank back-fill

For copying saved posts to the platform that does not have them: `npx ts-node src/tools/backfill.ts yapp [count]` posts the ones only on Gank to Yapp, and `backfill.ts gank [count]` posts the ones only on Yapp to Gank. It is a dry run that only prints what it would post; add `--live` to post for real, oldest first. A post deleted on a platform on purpose is not posted back. Prices are converted at the saved rate (nearest 1,000 rupiah, or cents), members posts need a tier with the same name on the other platform (otherwise they are skipped with the reason), and Yapp gets one text, the title, a blank line and the caption (or the title alone). Done posts are remembered in `data/backfill-<yapp|gank>.json`; run Back up now afterwards so the library shows them. Start with a count of 1 and check the result.

## Layout

| Path | What |
| --- | --- |
| `src/guiServer.ts` | Dashboard server |
| `src/hub/posting/` | A post: its package format (`outbox.ts`), the queue, publishing to the platforms, and the check for a send whose result is unknown |
| `src/hub/library/` | The backup folder and what is in it: listing, backups from Yapp and Gank, products, matching a post across platforms, the library folder choice, the details files kept in `data/library-data` (`sidecar.ts`), video previews |
| `src/hub/platforms/` | Talking to each platform: Gank, Patreon (API and web), turbo.cr, the Yapp and Gank sign-ins, and Yapp analytics |
| `src/hub/publishers/` | One file per platform that sends a post: Yapp, Gank and Patreon, with their plans and tests |
| `src/hub/discord/` | The Discord bot: announcing posts, the welcome picture, the forbidden-channel moderation |
| `src/hub/core/` | Small shared helpers: atomic file writes, the request guard, read retries, exchange rates, date ranges, the notification bell, the folder picker |
| `src/tools/` | Command-line scripts you run by hand: the Patreon copy and fix scripts (`patreonBackfill.ts`, `patreonReplace.ts`, `patreonLinkify.ts`, `patreonVideoThumbs.ts`, `patreonBlurred.ts`), the Yapp and Gank back-fill (`backfill.ts`), `upgradePictures.ts`, `renamePosts.ts`, `stampPosts.ts`, `gankCategories.ts`, and the console capture scripts for Patreon's editor |
| `public/` | The dashboard: `index.html`, `styles.css` and its scripts in load order (`core.js`, `shell.js`, `earnings.js`, `screens.js`, `forms.js`, `composer.js`, `boot.js`, `discord.js`), plus the browser scripts (backup, session export) |
| `Content/posts/`, `Content/products/` | Your backup, one folder per post or product (local only) |
| `Outbox/`, `data/` | Drafts, sessions, caches, records of what was posted (local only) |
| `docs/` | What each platform's docs and live app do: `yapp-knowledge.md`, `gank-knowledge.md`, `gank-posting-plan.md`, `patreon-knowledge.md` |
| `launcher/` | Windows launcher for the dashboard (its build output and the exe are not in git) |
| `assets/welcome/` | The welcome picture's background, foreground and fonts |

Tests: `npm test`.
