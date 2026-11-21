# Patreon API v2: what we know

Source: https://docs.patreon.com/ (sections OAuth, APIv2: OAuth, Posts, Media, Members, Rate limits, Webhooks), read 2026-11-21 through a summarizing model, so check an exact field or limit in the docs before relying on it. The v1 retirement date below was not verified.

## Bottom line
The public API cannot create posts or upload media. Back-filling our content onto Patreon needs browser automation (like Yapp, with a saved session) or manual work. The API is still useful for reading: campaign, tiers, members, posts, and for webhooks.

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

## Gaps and the back-fill plan
Needs the browser (Playwright with a saved login, like `data/sessions/yapp.json`) or manual: create post, upload images and video, set tiers or public, keep the original publish date (unverified), edit or delete.
- Match the existing model: add `meta.platforms.patreon` per post folder; the merge in `src/hub/merge.ts` already handles several platforms.
- Back-fill carefully: dozens of posts to a live account. Dry run first, one real post for approval, a throttle, a log of what was posted (so a rerun never doubles), and the user logs in themselves.
- v1 API reportedly retires 2026-10-07; use v2 only.

## Next steps
1. Register a client at patreon.com/portal, copy the Creator's Access Token.
2. Read-only first: campaign, tiers, members, posts into the cache, same as Gank (`src/hub/patreon.ts`).
3. Then map the Patreon "create post" screen in the browser (like `docs/yapp-knowledge.md`) before writing the back-fill publisher.
