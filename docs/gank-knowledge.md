# Gank (ganknow.com): what the bot knows

Written 2026-11-21 from Gank's docs (docs.ganknow.com) and from the calls Gank's own signed-in dashboard makes. The calls below are internal, not documented, and may change.

## Access
- The public creator page (`ganknow.com/Karamelt`) answers "This page isn't available in your region". The signed-in dashboard, the API and the media CDN are not blocked. DNS is not involved: system, Cloudflare (1.1.1.1) and Google (8.8.8.8) resolvers return the same addresses.
- Login token: the `auth._token.local` value in a signed-in Gank tab's local storage (a JWT, sent as `Authorization: Bearer ...`), valid about a year. Exported by `public/gank-session-export.js`, uploaded in Settings, saved in `data/sessions/gank.json`. It works from plain HTTP requests, no browser needed.
- Documented Creator API (`api-v2.ganknow.com`): needs a separate Creator Token from `POST /auth/creators`, which revokes the previous one. It covers subscribers (list and export), subscription status, payment detail, webhooks, membership settings and shop listings. It has no posts and no earnings. The bot does not use it.

## Calls the bot uses (login token)
| Call | Gives |
| --- | --- |
| `GET api.ganknow.com/v1/users/me` | account id, nickname |
| `GET api.ganknow.com/v1/users/membership-settings-v2/<id>` | tiers; `membershipDetails[]` are price options (`monthPeriod` 1, 3, 6, 12; `price` in USD, 0 and `isActive: false` when unused) |
| `GET api-v2.ganknow.com/payment/users/statistics/usecase-breakdown-revenue-count?start_date&end_date` | revenue per country and use case (`USER_MEMBERSHIP`, `PAY_PER_VIEW`, `DIGITAL_GOODS`, `DONATION`, `SERVICE_COMPLETE`) as strings |
| `GET .../statistics/total-earnings?start_date&end_date` | one row per day: `date`, `count_usd_major` |
| `GET .../statistics/supporters-count?start_date&end_date` | one row per day: `followers`, `subscriptions`, `supporters` |
Months start at 00:00 UTC, as on Gank's dashboard. Amounts are US dollars.

Also used: `.../statistics/usecase-breakdown-tx-count?start_date&end_date` (transactions per country and use case) and `.../statistics/top-supporters?start_date&end_date` (the top 10: `supporter_user_nickname`, `breakdown_revenue_usd_major` by use case, `breakdown_revenue_usd_major_total`). `supporters-countries` gives supporters per country (`countries`, `other_countries`); not used.

**Money by day and source:** `total-earnings` returns one number per day and ignores `usecase`, `use_case`, `type` and similar parameters. The by-type breakdown does take a range, and counts the whole of its end day (UTC), so `start_date=<day>T00:00:00.000Z&end_date=<day>T23:59:59.999Z` gives one day's money by use case. Checked: each day's parts add up to that day's total. (A range ending at the next midnight also counts the next day.)

## Posts
- `GET api.ganknow.com/v1/posts?author=<user id>&perPage=50&page=N` returns only your posts (`authorNickname=Karamelt` works too; `userID`, `creatorID` and similar are ignored and return other creators). Response `{ data: [...], metadata: { total } }`; 170 posts on 4 pages of 50.
- A post has `id`, `title`, `content` (HTML-escaped), `accessType` (`public`, `payPerView`, `private` = members only), `userMemberships[]` (tiers, with `title`) for private posts, `postPrices` (`{ currency, price }`) for pay per view, `postMedia[]` (`url`, `type` image or video, `thumbUrl`, `blurUrl`, `sort`), `createdAt`, `publishAt`, `isPinned`, `deletedAt`, `postSummary` (likes, shares, comments, bookmarks).
- Media `url`s are on `media.ganknow.com/private/...` and download with a plain GET (200 with or without the token). A picture whose address is on `lh3.googleusercontent.com` is a small copy (about 340 px, 50 KB): adding `=s0` to it returns the original; addresses on `media.ganknow.com` are already full size and take no suffix.
- **Views and likes** (the post's Stats button): `GET api.ganknow.com/v1/posts/<id>/views` returns `{ data: { count } }`, a total with no timestamps (659 matched the button). `GET /v1/posts/<id>/likes` lists the likers with `createdAt` and `user_info` (email, nickname): store counts and dates only. `postSummary` has `count_like`, `count_share`, `count_comment`, `count_bookmark`, no views. The call behind the Stats popup's PPV tab was not found (`/purchases` and `/ppv` are 404).
- **Categories**: a post's `postTags` are `{ id, name }`; the account's list is `GET api-v2.ganknow.com/user-content/tags?source=POST&user_id=<id>`. A post can have several; the saved copy keeps their names in `platforms.gank.categories`.
- Gank's own pinned post says Gank forced the deletion of the creator's explicit content there, so content may be missing on Gank that is on Yapp.

## Matching Gank posts to Yapp posts (measured, 170 and 170)
Dates are no use as a key: Yapp dates many posts 2026-10-01, when the content was copied over. Yapp's caption is Gank's title and text joined (`"<title> - <text>"`, first line), so:
- title only: 111 unique, 49 none, 10 several;
- title + same number of media files + same audience: 117 unique, 51 none, 2 several;
- caption (Yapp's first line equals the Gank title, starts with it, or is a prefix of title + text) + same media count + same audience: 157 unique, 4 none, 9 several.
Several = real duplicates (same caption and file count twice); to be separated by comparing file contents.
