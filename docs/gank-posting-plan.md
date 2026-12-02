# Plan: post to Gank from the composer

**Status 2026-11-23: built and in use.** `publishers/gank.ts` and `gankPlan.ts` post from the composer and `publish.ts` (members, public, pay per view, several categories, scheduling not sent live); the sections below are the original plan and the notes from capturing Gank's editor. Patreon followed the same way (see patreon-knowledge.md).

Goal: one composer post goes to Yapp, Gank and Patreon.

## 1. Find Gank's create-post call (about 30 min, needs the Claude browser)
- Sign in to the Gank dashboard in the built-in browser (session in `data/sessions/gank.json`).
- Create one throwaway post by hand (cheapest audience, e.g. members) while recording network requests.
- Write down in `docs/gank-knowledge.md`: the create endpoint and body, how media is uploaded (presigned URL or multipart), how audience maps (public / members + tier / PPV + price), whether scheduling exists, and how to delete the test post.
- Stop and ask if it needs anything beyond the Bearer token (captcha, signed requests).

### Step 1 progress (2026-11-21)
- The built-in browser pane is still signed in to Gank (token in local storage).
- The editor page is `https://ganknow.com/edit-post/:id?` (no id = new post); the post page is `/post/:id`; the list is `/manage/my-posts`. It loads `GET api.ganknow.com/v1/posts/undefined` when new.
- Reading the minified JS found only `POST /posts/seen`, `POST|PATCH /posts/pinned-post`, `GET /posts/likes/summary`; the create call is in a lazy chunk and did not turn up by search. Reading code is a dead end.
- The posting page is `https://ganknow.com/post?type=public` (the `type` is the audience; Indonesian UI). Form: title (`create-service_title`), content (`create-service_content`, max 10,000 characters), media upload (JPG, JPEG, PNG, MP4 or GIF, up to 300 MB; 1 GB with Boost), a YouTube or Vimeo URL, "Who can see this?" (Public by default), category, "Schedule post" (so Gank does support scheduling), and Publish. The 119 MB video fits.
- Audience is switched in the page's "Siapa yang bisa melihat ini?" dropdown (not by the URL): Publik (everyone), Hanya untuk subscribers (members; then pick tiers), Bayar per view (price). These match `accessType` `public`, `private`, `payPerView` in the read API.
- **Next: submit one throwaway post from the editor with network recording on** (`read_network_requests`, filter `api`), then delete it. That posts on the live account, so it needs the user's yes first: use the cheapest audience (members only), no real media (a tiny image), delete straight after.

## 2. Publisher (about 1 hour)
- `src/hub/publishers/gank.ts`, same shape as `publishers/yapp.ts`: `publish(post) -> { id, url }`, plain `fetch` with the Bearer token, no Playwright.
- Audience mapping: composer audience to Gank type. A Yapp tier name has no Gank equivalent; use `data/gank-summary` tiers by name, otherwise fail with a clear message.
- Currency: PPV price is rupiah on Yapp and dollars on Gank. Convert with `data/fx-rate.json` and show the converted price in the composer before posting.
- Remove `ganknow` from `NOT_BUILT`; keep `patreon`.

## 3. Composer (about 30 min)
- Platform checkboxes follow the header pills (`mode()`), at least one on; disabled with a hint if a platform is not connected.
- Scheduling: only if step 1 finds Gank supports it; otherwise Gank posts publish at once and the composer says so.

## 4. Record and merge (about 30 min)
- After a successful post, write the folder in `Content/posts` with `meta.platforms.yapp` and `meta.platforms.gank` records, so the next backup matches them (the existing merge keys on caption, media and audience).
- The outbox (`src/hub/posting/outbox.ts`) tracks each platform separately: one can fail and retry without posting twice on the other.

## 5. Tests and docs
- Unit test the audience and price mapping and the partial-failure outbox case (`ts-node`, add to `npm test`).
- One real post on each platform, then check the library shows it once with Y and G badges.
- CHANGELOG and README.

## Risks
- A real post is public or sold to members: test with a throwaway, delete it, and confirm with the user before each live post.
- Gank is region-blocked here, so only the built-in browser with the saved session works.
- Large videos (100 MB+) may need chunked upload.
