# elt.Bot: Yapp creator dashboard

A local dashboard for a Yapp creator or their manager. Write a post once, post it or schedule it on Yapp, keep a backup of every post with its audience and sales, and see tiers, members and the schedule on one screen each.

The original Ganknow-to-Discord bot is parked in [legacy/ganknow-discord](legacy/ganknow-discord). It does not run with the dashboard.

## Setup

```powershell
npm install
npx playwright install chromium
npm run gui
```

Open http://127.0.0.1:4173. `npm run stop` shuts the dashboard down. On Windows, `elt.Bot Dashboard.exe` starts the same thing. Press N anywhere to start a new post.

## The dashboard

| Section | What it shows |
| --- | --- |
| Home | Setup progress, revenue, sales, active members, what is scheduled, how your posts perform, earnings by month |
| Posts | Every backed-up post with its audience, tiers or price, date, sales and revenue. Search and filter by audience |
| Schedule | A calendar and the queue of scheduled posts, drafts and posts already sent |
| Members | Each membership tier with its price, active members, all members and sales |
| Activity | What the bot did, for posts and previews |
| Settings | Your Yapp login and the backup tools |

Every section fits one screen. Long lists page with Previous and Next. Below 900 pixels wide or 540 tall the layout stacks and the page scrolls.

## Connect Yapp

Choose **Connect Yapp** (Settings, or the setup banner on Home). A Yapp window opens; sign in there with your email and the window closes by itself. The session is kept in `data/sessions`, your membership tiers load, and from then on the app can back up and post for you. Google refuses sign-in inside this window; if you use Google, Settings has a fallback (a script you run in your own browser, then upload the `yapp.json` it saves).

## Post to Yapp

Choose **New post**. Write the caption, add photos or videos (drop them on the dialog), pick Members only (with tiers), Pay per view (with a price) or Public, and choose Now or a time on Yapp. **Preview** posts nothing. **Post now** or **Schedule** asks you to confirm. Yapp publishes scheduled posts itself, even if this app is closed; to cancel or move one, use Yapp's Scheduled tab.

From a terminal: `npm run post -- Outbox/<folder>` is a dry run, add `--live` to publish. A post folder holds `caption.txt`, `post.json` and the media; see [src/hub/outbox.ts](src/hub/outbox.ts) for the format, including the optional `publishAt`.

## Back up your Yapp posts

Once Yapp is connected, choose **Back up now** in Settings (or the setup banner). It reads your posts from Yapp (published, drafts and scheduled) and saves each as a folder `Content/posts/<date>-<title>-<id>/` with `post.md`, `meta.json` (audience, tiers, price, dates, sales, revenue) and its media. It keeps track of what is saved: a post already in `Content/posts/` (matched by the id in `meta.json`) is skipped, only its missing media is downloaded and its sales and audience are refreshed, so running it again is quick. Posts you delete on Yapp stay in `Content/`. The Library fills in by itself. The browser script (copy it from Settings) still works but does not skip saved posts. Backups from the first version have no id or audience; run the backup again and delete the old numbered folders.

## Gank

Gank is connected with its login token instead of a sign-in window (see `docs/gank-knowledge.md`): in Settings, copy the Gank session script, run it in the console on ganknow.com while signed in, and upload the `gank.json` it saves. The Yapp | Gank switch on Home and Members then shows Gank's earnings in dollars and your tiers. **Back up now** saves your Gank posts into the same `Content/posts/` as Yapp's: a post on both platforms is one folder with a record for each (photos saved once; a different copy on Gank is kept as `gank-media-N`), a post on one platform only is marked "Only on Yapp" or "Only on Gank", and a post with another audience on each platform shows both pills.

## Products

**Back up now** also saves your Yapp products to `Content/products/`: price, discount, slots, sales, revenue, description, thumbnail and the links buyers receive. Yapp's digital downloads are usually Google Drive links, so the link is saved, not the files behind it. The Products page lists them. Home's revenue is the all-time total from Yapp's Analytics page (memberships, products, pay per view, tips), refreshed every 15 minutes.

## Layout

| Path | What |
| --- | --- |
| `src/guiServer.ts` | Dashboard server |
| `src/hub/` | Post package format, queue, library, publisher, Yapp automation |
| `public/` | The dashboard, plus the browser scripts (backup, session) |
| `Content/posts/`, `Content/products/` | Your Yapp backup, one folder per post or product (local only). Post folders that land directly in `Content/` are moved into `posts/` automatically |
| `Outbox/`, `data/` | Drafts, sessions, caches (local only) |
| `docs/yapp-knowledge.md` | What Yapp's docs say, summarized, and what the live app does |
| `launcher/` | Windows launcher for the dashboard |
| `legacy/ganknow-discord/` | The parked Ganknow and Discord bot |

Tests: `npm test`.
