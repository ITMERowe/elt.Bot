# Yapp knowledge base

Notes on how Yapp works, compiled on 2026-11-21 from the public docs at https://yapp.gitbook.io/yapp-docs (47 pages, index at `/llms.txt`). Written in our own words, not copied. Pages were summarized by a small model, so **check any number against the live dashboard before relying on it**. Where the docs are silent or contradict themselves, that is said.

Source pages are under `https://yapp.gitbook.io/yapp-docs/`, shown below as paths.

## 1. What Yapp is
A payment and monetization platform for creators in Indonesia (IDR, plus USDT for some flows). A creator gets a public page at `yapp.ink/<username>` with links, products, a feed, memberships and a tip button, and a dashboard ("Studio") at `creators.yapp.ink`. (`welcome-to-yapp`, `product-guides/making-a-yapp-page`)

Sign-in is Email OTP or Google. New accounts pick a unique username and full name. Buyers can check out without signing in. (`features/sign-in-and-authentication`, `buyer/checkout-page`)

## 2. Posts (Feeds)
Dashboard path: Feeds, then the Post button. (`features/feeds`)
- **Visibility:** Public (default), Pay Per View, Member Only.
- **Composer extras:** attach images, link a product, save drafts, **Schedule** a post.
- **Drafts:** closing the composer offers to save a draft; reopen from Drafts.
- **Scheduling:** pick a date and time; the post is published automatically then. Not documented: time zone, limits, where to see or edit scheduled posts. There is a Scheduled tab in the dashboard.
- **Manage a post:** Actions menu has Insights (views, interactions, revenue), Edit and Delete. Delete is permanent after a confirmation.
- **Fans:** see followed creators' posts, like and comment. Locked posts show blurred with an unlock option.
- **Not documented:** media types and size limits, image count, pinning (the dashboard does show a pin hint).

### Pay per view (`features/exclusive-post`)
- Set visibility to Pay Per View, enter a price, post. Price can be changed later with Edit Price.
- **Docs say the minimum is IDR 20,000, no maximum.** The live composer showed a different minimum (Rp10,000 in one view, Rp1 in another), so treat the real minimum as account-dependent and let Yapp validate it.
- Buyers unlock with email, phone and a payment method; access is immediate after payment, and comments and interactions open up.
- Payment providers may cap transaction size, so very high prices can fail on some methods.

### Member only and tiers (`features/membership`)
- A Member Only post is assigned to **one or more tiers**. Anyone with an active membership in a selected tier can see it. Everyone else sees it blurred with "Subscribe to Unlock". Tiers can be changed later with Edit Membership Tier.
- In the live composer, choosing Member Only opens a "Select Membership Tier" picker (checkbox per tier, at least one required). Each ticked tier also shows a "Who can access" dropdown, default "Everyone active".

## 3. Membership tiers
Dashboard path: Feeds, Membership tab, Create Membership. (`features/membership`)
- **Tier fields (all required):** name, price per month, bundle prices for 1, 3, 6 or 12 months, description, hero image. Optional: Direct Messages toggle (off by default).
- **Rules:** every tier needs at least one product in its benefits (free or discounted) and at least one exclusive post.
- **Names:** tiers are named per creator and are often decorated with emoji. The API returns names HTML-escaped (for example `&amp;`). Match them ignoring emoji, case and punctuation.
- **Buying:** from the profile or a locked post; choose tier and duration, phone number, payment method, optional voucher.
- **Not documented:** renewal, cancellation, refunds, price limits.
- Separate products: **Telegram Membership** and **Discord Membership** sell access to a group or server through plans, with renewal reminders for Telegram at 7 and 3 days before expiry and 1 day after. (`telegram-membership`, `discord-membership`)

## 4. Money
- **Platform fee:** 4 to 5 percent per transaction depending on how the creator signed up (direct or referral); the page does not say which applies. Creators choose how to split it between fans and themselves, and who pays the gateway fee. (`transaction-and-payment-gateway-fee`)
- **Gateway fees (IDR unless noted), from the fee page:** bank virtual accounts 3,500 flat (BCA 5,000), minimum 15,000. QRIS 1 percent, minimum 10,000. Local credit card 2.9 percent, minimum 375,000. Global credit card 6.4 percent, minimum USD 5.60. E-wallets about 0.7 to 2.3 percent, minimum 10,000. **The page contradicts itself in its card examples, so confirm with Yapp Support.**
- **Tips:** the fan pays the platform and gateway fee; the creator receives the full tip. Currencies IDR (default) or USDT. (`features/tipping`)
- **Wallet:** balances Active (withdrawable) and Pending; IDR withdrawal minimum 150,000, fee 5,000; USDT minimum 100; confirmed with an account PIN and an emailed OTP. History filters by status and type. (`creator/wallet`)
- **Payments page:** revenue by source (products, tips, campaigns, PPV, memberships, lifetime access) with growth versus the previous period; **CSV export** of transactions for 30, 60 or 90 days or a custom range. (`creator/payments`)
- **Affiliate:** creators can give affiliates a fixed or per-product commission; commissions reach the affiliate's wallet 3 days after the sale. (`creator/affiliate`)
- **Referral:** a buyer using a referral code pays an extra 1 percent, the referrer earns 1 percent, the creator keeps the full product amount. (`creator/referral`)
- **Promotions:** discount codes with a name, discount type and amount, usage cap, validity window, all or selected products, optional affiliate commission. (`features/promotion`)
- **Campaigns:** fundraising pages with a goal in IDR or USDT; withdrawal minimums IDR 150,000 or USDT 100. (`features/campaigns`)

## 5. Analytics
- **Statistics** (one date filter, default last 30 days): profile and product views, wishlist adds, carts, buyer funnel, per-product table, a Best Time to Post heatmap (creator's local time) and link clicks. No export. (`creator/statistics`)
- Per-post **Insights** in Feeds (the post's Post options menu: Insights, Edit, Pin to top, Delete): total views split into Explore and Profile, interactions (likes, comments), revenue (sales, total). (`features/feeds`) The popup makes no call of its own: the post list `GET api.yapp.ink/api/v1/posts/my/posts` already carries `viewFromExplore`, `viewFromProfile`, `likeCount`, `commentCount`, `totalSales`, `totalRevenue` (checked 2026-11-23; the post tested had 0 views, so the numbers were not compared with the popup). No timestamps per view. A plain request from outside the signed-in browser gets 403.

## 6. Team and managers
`creator/team-members`: invite people by email at Sidebar, Team Members.
- **Admin:** full access.
- **Finance:** Payments, Statistics, Orders.
- **Editor:** My Page, Feeds, Products, Promotions, Messages, Streaming, Sessions, Telegram and Discord bots, Campaigns.
- The invitee accepts from their profile menu; an account switcher lets them move between accounts, with a "Managing" label.
- Not documented: invite expiry, changing or removing roles, team size limit.
- **Implication:** a manager should be invited as **Editor** (can post and manage feeds) or Admin, rather than sharing the creator's login.

## 7. Messaging
`features/dm-and-broadcast`: direct messages and one-way broadcasts.
- Broadcast recipients: Followers, Subscribers or a saved Custom List; can attach a product, campaign, tip request, post, media or membership. No scheduling for broadcasts is documented.
- Messaging settings control who can message the creator: everyone, subscribers only, or no one.

## 8. Other products and tools (brief)
- **Digital products, online courses, consultations, events and tickets:** each has its own creation flow with optional pricing, membership benefits, buyer form, pixel and after-sales message. Limited slots exist for digital products. Courses keep up to 10 versions. Consultations have weekly availability, duration, notice and buffer settings. Events have onsite, online or hybrid venues, ticket tiers and reminders at 7, 3 and 1 days before and on the day.
- **Stream Studio:** livestream overlays (alerts, subathon, leaderboard, QR code, voting, spin wheel and more) delivered to OBS as browser-source URLs, plus a starter kit. Limits include running text 200 characters, voting 2 to 6 options, spin wheel 2 to 12 items.
- **Integrations (Settings, Integrations):** Discord, Telegram (membership access), Google Calendar (consultations), Facebook Pixel (conversion tracking for products, courses, Discord memberships, consultations and single-ticket events; not for tips, donations, subscriptions or post unlocks).
- **Roadmap:** exclusive member content system, "pay what you want", mobile app with screenshot and recording protection, WhatsApp broadcasts, AI customer service, multi-creator campaigns, credit card and buy-now-pay-later. No dates given.

## 9. API and automation
- The **Developer** page (Tools, Developer) offers a Client ID, a generated key pair (Yapp keeps only the public key; the private key cannot be recovered), and **webhooks for payment events only** (no disputes or refunds), with a signature verification key, a delivery log and a test ping. (`creator/developer`)
- **The docs do not publish any endpoints.** Nothing for posts, tiers or members, no authentication flow, no signing algorithm, no event payloads. A hosted-checkout integration exists but is arranged through Yapp Support. (`third-party-configuration/integrate-payment-configuration`)
- Nothing says third-party posting automation is allowed or forbidden.
- The creator dashboard talks to an internal API (`api.yapp.ink/api/v1/...`) that the browser uses with the signed-in session. That API is **not documented or promised stable**, so anything built on it can break.
- **Export and backup:** only the Payments CSV. No content export is documented.

## 11. Live composer notes (checked by hand, 2026-11-21)
These come from the signed-in dashboard, not the docs, and can change when Yapp updates its UI.
- **Toolbar buttons** in Create Post are icon-only with tooltips: image, product link, drafts (file icon) and **Schedule** (the last one). The visibility button shows "Public", "Member only" or "Exclusive Rp<price>".
- **Schedule picker:** opens as a popover with a calendar and a time row. Past days are disabled. Day buttons are named like "Wednesday, December 2nd, 2026"; month arrows are "Go to the Previous/Next Month". Time is two boxes (hour 01 to 12, minutes) plus an AM/PM choice, on a 12-hour clock. The hour and minute boxes only react to real key presses, not pasted or inserted text.
- **No confirm button:** picking a day applies it at once. The composer then shows "Posting on 2 Dec 2026, 6:45 AM" with a "Remove scheduled time" button, and the submit button changes from "Post" to "Schedule Post". The default time is 12:00 AM.
- **Where it goes:** scheduled posts appear in the Scheduled tab, next to Published and Draft.
- **Visibility:** Member Only opens a tier checklist (with a "Who can access" dropdown per ticked tier, default "Everyone active"); Pay Per View opens a price dialog (digits only, shown with thousands separators).
- **Audience menu quirk (checked 2026-11-22):** after the tier dialog or the price dialog is confirmed, the audience menu stays open, and while it is open the composer's own buttons are hidden from the accessibility tree, so waiting for the "Member only" button times out. Pressing Escape closes the menu and keeps the composer (`closeAudienceMenu` in `publishers/yapp.ts`).
- **Not checked:** the time zone Yapp applies (assumed the browser's), how a scheduled post is edited or cancelled, and what happens if the slot passes while Yapp is busy.

## 12. The dashboard's own data (seen while signed in, 2026-11-21)
The creator dashboard loads its data from an internal API, called with `Authorization: Bearer <at cookie>`. It is not documented and may change.
- **Own posts:** `GET api.yapp.ink/api/v1/posts/my/posts?page=1&limit=50&type=published|draft|scheduled`. Returns `data.data[]`, `totalResults`, `totalPages`. A post has `uuid`, `content`, `visibility` (`public`, `membership_only`, `pay_per_view`), `price` (rupiah), `tierMemberships[]` (names, HTML-escaped), `scheduledAt`, `status`, `isPinned`, `createdAt`, `assets[]` (`url` signed, `assetType` image or video, `order` from 0), `totalSales`, `totalRevenue`. A limit of 50 works.
- **Tiers:** `GET api.yapp.ink/api/v1/tier-memberships?page=1&limit=10`. Each tier has `name` (escaped), `isActive`, `memberCount`, `activeMemberCount`, `totalSales`, and `prices[]` with `durationMonth`, `priceIDR`.
- **Media links** are signed and expire, so download soon after reading the list.
- **Real account check:** 170 published posts (27 pay per view, 129 members only, 14 public), 522 media files, three tiers.

## 10. What this means for the tool
1. **Scheduling (decided: use Yapp's native one):** Yapp publishes scheduled posts by itself, even when our app is closed. Our queue only hands the post to Yapp with a time and keeps a record (`data/published.json`, `scheduledFor`); cancelling or moving a scheduled post happens in Yapp's Scheduled tab. The picker has been mapped on the live page (section 11); the publisher checks every step and posts nothing if one does not match.
2. **Visibility fields to capture in a backup:** public, member only (which tiers), pay per view (price), plus whether the post is scheduled or a draft.
3. **Tiers:** read them from the account (Membership page), never hardcode; names are escaped and emoji-decorated.
4. **Managers:** use the Editor or Admin role rather than a shared login, and expect an account switcher when one person manages several creators.
5. **Fragility:** posting and reading posts go through the dashboard UI or its private API. Expect to maintain selectors, and never rely on a number from the docs without checking the live product (the PPV minimum already differs).
6. **Reports a manager would want:** Payments CSV and per-post Insights exist but are separate screens; a combined report is a gap we could fill.
7. **Open questions to verify live:** scheduling time zone and editing scheduled posts; exact PPV minimum for the account; what "Who can access" in the tier picker offers; whether edited posts keep their tiers.
