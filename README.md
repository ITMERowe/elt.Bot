# elt.Bot

**Post once. Show up on Yapp, Gank and Patreon.**

elt.Bot is a private dashboard that runs on your own computer. It saves you the copy-and-paste of posting the same thing in three places, keeps a backup of everything you've made, and shows your tiers, members and earnings on one screen each. Your logins and files never leave your computer.

## What you get

- **One post, three platforms.** Write it once, pick the platforms and when it goes out. Preview first; nothing is sent until you press Publish.
- **A backup that's yours.** Every post and product is saved to a folder on your computer, with its full-quality pictures and videos. Back up from Yapp, Gank or Patreon, or all of them, and keep the folder on another drive if you like.
- **Fill in what's missing.** Started on one platform? The **Backup** page also has **Backfill to Yapp, Gank or Patreon**, which copies the posts that platform doesn't have yet, oldest first, after you confirm.
- **Your numbers in one place.** Earnings, members, memberships, pay per view and your schedule.
- **Smooth to watch.** The dashboard shows lighter copies of pictures and videos, so it stays quick. Posting always sends your originals.
- **Discord helpers.** Announce new posts, welcome new members and keep a channel tidy.
- **Heads-up bell.** It tells you when a login has run out or a post needs a second look.

## Get started

1. Install [Node.js](https://nodejs.org) and download this project.
2. Open a terminal in the project folder and run:

```powershell
npm install
npm run gui
```

3. Open **http://127.0.0.1:4173** in your browser. On Windows you can also double-click `elt.Bot Dashboard.exe` if you have it.

Press **N** anywhere to start a new post. The power button at the bottom left turns the dashboard off.

## Connect your accounts

Sign in to Yapp, Gank, Patreon and turbo.cr in the browser you normally use, then press the matching **Connect** button in the **ELT Bot Connect** add-on. It reads your login only when you press the button and sends it only to the dashboard on your own computer.

**Get the add-on:** [the `addon` branch](https://github.com/ITMERowe/elt.Bot/tree/addon) holds just the add-on. Press **Code > Download ZIP** and unzip it. Works in Firefox and Zen.

Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `addon/manifest.json`. Firefox removes it when it closes. To keep it permanently it has to be signed by Mozilla; see [the developer notes](docs/developer.md).

For Patreon, also paste your Creator's Access Token in Settings (patreon.com/portal) so the dashboard can read your tiers and members.

## Good to know

- Patreon takes pictures and text only (no video, no scheduling). Videos go to turbo.cr and the post carries the link.
- Yapp publishes scheduled posts itself, even when this app is closed.
- Logins run out now and then. When posting stops working, press Connect again.
- elt.Bot is free software under the [GPL-3.0](LICENSE). FFmpeg comes with the app and is GPL software too, so if you pass the app on, share it under the same licence.

## For developers

Setup details, the command-line tools, the file layout and tests are in [docs/developer.md](docs/developer.md).
