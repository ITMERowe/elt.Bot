# Patreon API v2: what we know

Source: https://docs.patreon.com/ (sections OAuth, APIv2: OAuth, Posts, Media, Members, Rate limits, Webhooks), read 2026-11-21 through a summarizing model, so check an exact field or limit in the docs before relying on it. The v1 retirement date below was not verified.

## Bottom line
The public API cannot create posts or upload media, but Patreon's own editor can, and this app does what the editor does: it posts through the site's internal calls with the creator's signed-in session cookie (section "Posting with the web session"). The official API is used for reading: campaign, tiers, members, posts. Both are unofficial or undocumented in places and may change.

## Auth
- Authorize: `GET https://www.patreon.com/oauth2/authorize` (`response_type=code`, `client_id`, `redirect_uri`, `scope`, `state`).
- Token: `POST https://www.patreon.com/api/oauth2/token`, form-encoded, server-side only. Returns `access_token`, `refresh_token`, `expires_in`, `scope`, `token_type`. Refresh with `grant_type=refresh_token`; a new refresh token comes back each time, so store it.
- Scopes: `identity`, `identity.memberships`, `campaigns`, `campaigns.members`, `campaigns.members[email]`, `campaigns.members.address`, `campaigns.posts`, `campaigns.lives`, `w:campaigns.lives`, `w:campaigns.webhook`. Ask for v2 scopes by name; the default is the v1 set.
- **Creator's Access Token**: given when you register a client; your own account, all v2 scopes. The right choice for this single-creator dashboard (no OAuth flow). Keep it in `data/sessions/`, never in git.

## Reading
- `GET /api/oauth2/v2/campaigns` and `/campaigns/{id}/members`, `/campaigns/{id}/posts`, `GET /api/oauth2/v2/posts/{id}`.
- Request fields explicitly: `fields[campaign]=...`, `include=tiers`, and so on.
- Campaign: `patron_count`, `currency`, `is_monthly`, `url`, `vanity`; tiers relation.
- Tier: `amount_cents`, `title`, `description`, `patron_count`, `published`.
- Member: `full_name`, `patron_status`, `currently_entitled_amount_cents`, `campaign_lifetime_support_cents`, `last_charge_date`, `last_charge_status`, `pledge_relationship_start`; `pledge_history` for payment events. There is no earnings field; derive it from members and pledge events.
- Post: `title`, `content` (HTML), `is_public`, `is_paid`, `published_at`, `tiers`, `url`.
- Paging: `page[count]` (max 1000, lower with many includes), `page[cursor]`; stop when `meta.pagination.cursors.next` is empty.

## Writing
- No create, edit or delete for posts. Media has `upload_url` fields, but no documented endpoint uses them.
- The only write endpoints are live streams and webhook management.

## Limits
- 100 requests per 2 seconds per client, 100 per minute per token; 429 with `retry_after_seconds`.
- Over 2,000 4xx responses in 10 minutes: blocked for 30 minutes.
- Send a `User-Agent`; a missing one can give 403.

## Webhooks
- `GET/POST /api/oauth2/v2/webhooks`, `PATCH/DELETE .../{id}` (scope `w:campaigns.webhook`). Needs a public URL; this dashboard runs on localhost, so polling is simpler.
- Headers `X-Patreon-Event`, `X-Patreon-Signature` (HMAC-MD5 of the body).
- Triggers: members create/update/delete, members pledge create/update/delete, posts publish/update/delete.

## Posting with the web session (mapped 2026-11-22, internal, may change)
Captured from the creator's own browser with console scripts (`src/tools/patreonConsole.js`, `patreonUploadConsole.js`: they block publishing and deleting while recording). Code: `patreonWeb.ts` (the calls), `publishers/patreonPlan.ts` (pure, tested), `publishers/patreon.ts`.
- **Auth**: cookie `session_id` (HttpOnly, copied by hand from DevTools, Storage, Cookies; expires) plus a header `x-csrf-signature` read fresh from `GET https://www.patreon.com/home` (the `csrfSignature` value in the page), `Content-Type: application/vnd.api+json`, and a normal browser User-Agent. A 401 or 403 means the cookie expired.
- **Read**: `GET /api/current_user?include=campaign&json-api-version=1.0` gives the campaign id; `GET /api/campaigns/<id>?include=access_rules,access_rules.tier&json-api-version=1.0` gives the access rules and tiers (called "rewards", titles carry an emoji and a trailing space, so match names ignoring them).
- **Create and save**: `POST /api/posts/new` (`post_type: text_only`, `post_visibility: public`) makes a draft; `PATCH /api/posts/<id>` saves it: attributes `title`, `content` (HTML), `content_json_string` (the editor's rich-text document), `post_type` (`text_only` or `image_file`), `is_monetized`, `price_cents`, `tags: { publish }` (true publishes, false is a draft), `post_metadata.image_order`; relationships `access_rules` and `access-rule` (the lowest chosen tier's rule); `meta: { auto_save, send_notifications }`. `send_notifications: false` keeps patrons from being emailed (used for the back-fill). `auto_save: true` on an already published post is refused (409 `CannotAutoSavePublishedPost`).
- **Access**: a free post uses the campaign's `public` rule. Members: Patreon access only goes upward, so ticking a tier also adds every higher tier's rule (the first one is `access-rule`). Pay per post: `is_monetized` plus `price_cents` (dollars) and an empty `access_rules`. The document of a paid post carries a `paywallBreakpoint` node: what is above it is the free preview, what is below is paid (the Drive link of a product sits below it).
- **Images**: `POST /api/media` (body guessed from the record it answers with: `state: pending_upload`, `file_name`, `size_bytes`, `owner_id` = post id, `owner_type: post`, `owner_relationship: main`) returns `upload_url` and `upload_parameters`; then a multipart `POST` of those parameters in order plus the `file` last to that S3 address (204); then `PATCH` `post_type: image_file`; the final `PATCH` lists the media ids in `post_metadata.image_order`. To swap pictures on a published post, upload new ones and save with the new `image_order`.
- **Not mapped**: video upload (large files may need multipart upload; the biggest saved video is 581 MB), collections (`relationships.collections`) and tags (`user_defined_tags`), scheduling and a past publish date (the editor has a "Set publish date" toggle), clickable links in the rich text, deleting a post, post views and insights. Drafts read back `content: null`; judge them in the editor.

## What the app does with it
- Back-fill (`patreonBackfill.ts`), products as pay-per-post (`patreonProducts.ts`), and picture replacement (`patreonReplace.ts`), each oldest first, notifications off, remembering what is done in `data/patreon-*.json`; `patreonLinks.ts` marks the matching saved posts and products with `platforms.patreon`.
- No earnings endpoint: the Home estimate counts each paid, active member once, on the day of their last charge, for their pledge. It is exact for the current month and understates earlier periods; pay-per-post sales and fees are not in it.
- The campaign's name for the post view comes from the page address (`vanity`), its picture from `image_small_url`; `creation_name` is only a tagline.
- v1 API reportedly retires 2026-10-07; use v2 only.
