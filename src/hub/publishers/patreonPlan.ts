import * as path from 'path';
import { PostPackage } from '../posting/outbox';
import { key } from './gankPlan';

// Turns a post package into the requests Patreon's own editor sends (captured 2026-11-22):
//   POST  /api/posts/new            { data: { type: "post", attributes: { post_type: "text_only", post_visibility: "public" } } } -> the new draft
//   PATCH /api/posts/<id>           the post itself; tags.publish: true publishes it, false keeps it a draft
// Pure: no network, so every rule here is tested. The calls are in patreon.ts (publishers).
export interface PatreonRule { id: string; type: string; tierId: string | null }
export interface PatreonTierInfo { id: string; title: string; amountCents: number }
export interface PatreonCollection { id: string; title: string }
export interface PatreonAudience { rules: PatreonRule[]; tiers: PatreonTierInfo[]; collections?: PatreonCollection[] }

export interface PatreonPlan {
  title: string;
  caption: string;
  paidText?: string; // pay per view only: shown after the paywall, the caption stays the free preview above it
  access: 'public' | 'members' | 'ppv';
  priceCents?: number;
  ruleIds: string[]; // members posts: the lowest chosen tier's rule first, then every higher tier's
  files: string[]; // images, uploaded before the post is saved
  collectionIds: string[]; // Patreon collections, matched by name to the post's categories (Gank's)
  warnings: string[];
}

// What this publisher cannot do yet, checked before anything is sent. Image upload is mapped; video upload and scheduling are not.
// How a video post shows its link(s), under any caption text: "Video Here:" then the link on the next line.
export const videoHere = (links: string[]): string => `Video Here:\n${links.join('\n')}`;
export const VIDEO_COLLECTION = 'Videos'; // the Patreon collection every video post goes into, besides its own categories
export const PATREON_IMAGE =/\.(jpe?g|jfif|png|gif|webp)$/i;
export function patreonCannotPost(pkg: PostPackage): string | null {
  const other = pkg.media.filter(file => !PATREON_IMAGE.test(file));
  if (other.length) return `Patreon's video upload is not mapped yet, so these cannot go to Patreon from here: ${other.map(file => path.basename(file)).join(', ')}.`;
  if (pkg.publishAt) return 'Scheduling a Patreon post is not mapped yet.';
  return null;
}

export function planPatreonPost(pkg: PostPackage, audience: PatreonAudience, idrPerUsd?: number, priceUsd?: number): PatreonPlan {
  const blocked = patreonCannotPost(pkg);
  if (blocked) throw new Error(blocked);
  const warnings: string[] = [];
  const plan: PatreonPlan = { title: pkg.title, caption: pkg.caption, access: pkg.visibility, ruleIds: [], files: pkg.media, collectionIds: [], warnings };
  if (pkg.paidText && pkg.visibility === 'ppv') plan.paidText = pkg.paidText;

  // A minipack is a photopack: any post with "Minipack" in its title is also in the Photopack collection, whatever its Gank categories say.
  const categories = [...new Map([...(pkg.categories ?? []), ...(/minipack/i.test(pkg.title) ? ['Photopack'] : [])].map(name => [key(name), name])).values()];
  if (categories.length) {
    const byName = new Map((audience.collections ?? []).map(collection => [key(collection.title), collection.id]));
    const missing = categories.filter(name => !byName.has(key(name)));
    // Collections are made by hand on Patreon; a missing one stops the post rather than filing it nowhere.
    if (missing.length) throw new Error(`Patreon has no collection called ${missing.map(name => `"${name}"`).join(', ')}. Create it on Patreon first. Patreon's collections: ${(audience.collections ?? []).map(collection => collection.title.trim()).join(', ') || 'none'}.`);
    plan.collectionIds = categories.map(name => byName.get(key(name))!);
  }

  if (pkg.visibility === 'members') {
    const paid = audience.tiers.filter(tier => tier.amountCents > 0);
    const byName = new Map(paid.map(tier => [key(tier.title), tier]));
    const missing = pkg.tiers.filter(name => !byName.has(key(name)));
    // Never guess a different tier: that would show the post to the wrong people.
    if (missing.length) throw new Error(`Patreon has no tier called ${missing.map(name => `"${name}"`).join(', ')}. Patreon's tiers: ${paid.map(tier => tier.title.trim()).join(', ') || 'none'}.`);
    // Patreon access only goes upward: choosing a tier also lets every more expensive tier in.
    const lowest = Math.min(...pkg.tiers.map(name => byName.get(key(name))!.amountCents));
    const chosen = paid.filter(tier => tier.amountCents >= lowest).sort((a, b) => a.amountCents - b.amountCents);
    plan.ruleIds = chosen.map(tier => {
      const rule = audience.rules.find(candidate => candidate.type === 'tier' && candidate.tierId === tier.id);
      if (!rule) throw new Error(`Patreon has no access rule for the tier "${tier.title.trim()}".`);
      return rule.id;
    });
    const wanted = new Set(pkg.tiers.map(name => byName.get(key(name))!.id));
    const widened = chosen.filter(tier => !wanted.has(tier.id)).map(tier => tier.title.trim());
    if (widened.length) warnings.push(`Patreon also shows this to ${widened.join(', ')}, because a higher tier always includes the lower ones.`);
  } else if (pkg.visibility === 'ppv') {
    if (priceUsd !== undefined) { // the post's own dollar price (Gank's), no conversion needed
      plan.priceCents = Math.round(priceUsd * 100);
      if (plan.priceCents <= 0) throw new Error(`$${priceUsd} is under one cent.`);
    } else {
      if (!idrPerUsd) throw new Error('No exchange rate yet, so the pay per view price cannot be converted to dollars.');
      plan.priceCents = Math.round(((pkg.price as number) / idrPerUsd) * 100);
      if (plan.priceCents <= 0) throw new Error(`Rp${pkg.price} is under one cent.`);
      warnings.push(`Pay per view Rp${pkg.price} becomes $${(plan.priceCents / 100).toFixed(2)} on Patreon (rate ${Math.round(idrPerUsd)}).`);
    }
  }
  return plan;
}

// An edit saves the whole post again. Without a dollar price of its own, a post keeps the one it has on Patreon, so it is not
// converted again at today's rate. shortcut: if Patreon's answer carries no price_cents, the rupiah conversion still applies.
export function keptPriceUsd(current: any, given: number | undefined): number | undefined {
  const cents = Number(current?.data?.attributes?.price_cents);
  return given ?? (cents > 0 ? cents / 100 : undefined);
}

export const newDraftBody = () => ({ data: { type: 'post', attributes: { post_type: 'text_only', post_visibility: 'public' } } });

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const PARAGRAPH_ATTRS = { nodeIndent: null, nodeTextAlignment: null, nodeLineHeight: null, style: '' };

// A line split into plain pieces and web addresses; the addresses become clickable links, as the editor makes them when you paste
// one (captured 2026-11-24: a text node with a link mark {href, target: _blank, auto: true}, and <a href> in the HTML).
// shortcut: only http(s) addresses, with trailing punctuation left out of the link; no bare "www." or email addresses.
export function linePieces(line: string): { text: string; href?: string }[] {
  const pieces: { text: string; href?: string }[] = [];
  let last = 0;
  for (const found of line.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const url = found[0].replace(/[.,;:!?)\]]+$/, '');
    if (found.index! > last) pieces.push({ text: line.slice(last, found.index) });
    pieces.push({ text: url, href: url });
    last = found.index! + url.length;
  }
  if (last < line.length) pieces.push({ text: line.slice(last) });
  return pieces;
}
export const htmlOfLine = (line: string) => linePieces(line).map(piece => piece.href ? `<a href="${escapeHtml(piece.href)}">${escapeHtml(piece.text)}</a>` : escapeHtml(piece.text)).join('');

// The editor keeps the text twice: as HTML and as a rich-text document. Paid posts start the document with a paywall marker.
export function patreonDoc(plan: PatreonPlan, postId: string): { html: string; json: string } {
  const paragraphOf = (line: string) => line.trim()
    ? { type: 'paragraph', attrs: PARAGRAPH_ATTRS, content: linePieces(line).map(piece => piece.href
      ? { type: 'text', marks: [{ type: 'link', attrs: { href: piece.href, target: '_blank', auto: true } }], text: piece.text }
      : { type: 'text', text: piece.text }) }
    : { type: 'paragraph', attrs: PARAGRAPH_ATTRS };
  const lines = plan.caption ? plan.caption.split('\n') : []; // no caption, no paragraph
  const paidLines = plan.paidText ? plan.paidText.split('\n') : [];
  const paywall = plan.access === 'public' ? [] : [{
    type: 'paywallBreakpoint',
    attrs: { paywallBreakpointCtaProps: { currencyCode: 'USD', isMonetized: plan.access === 'ppv', isPaidAccessSelected: true, isPaidMembersSelected: plan.access === 'members', monetizationPriceCents: plan.priceCents ?? 100, showCtas: false, postId } }
  }];
  // the caption is behind the paywall, unless there is a paid part: then the caption is the free preview above it
  const content = paidLines.length ? [...lines.map(paragraphOf), ...paywall, ...paidLines.map(paragraphOf)] : [...paywall, ...lines.map(paragraphOf)];
  return { html: [...lines, ...paidLines].map(line => `<p>${htmlOfLine(line)}</p>`).join(''), json: JSON.stringify({ type: 'doc', content }) };
}

// The PATCH body. publish: true makes it live; false is the editor's autosave, which keeps it a draft.
// notify: false keeps Patreon from emailing patrons about the post (used when copying old posts over).
export function patchBody(plan: PatreonPlan, postId: string, publish: boolean, freeRuleId: string, mediaIds: string[] = [], notify = true): Record<string, unknown> {
  const doc = patreonDoc(plan, postId);
  const rules = plan.access === 'members' ? plan.ruleIds : plan.access === 'public' ? [freeRuleId] : [];
  const relationships: Record<string, unknown> = {
    user_defined_tags: { data: [] },
    access_rules: { data: rules.map(id => ({ id, type: 'access-rule' })) },
    collections: { data: plan.collectionIds.map(id => ({ id, type: 'collection' })) }
  };
  if (rules.length) relationships['access-rule'] = { data: { type: 'access-rule', id: rules[0] } };
  return {
    data: {
      type: 'post',
      attributes: {
        comments_write_access_level: 'all', content: doc.html,
        is_paid: false, is_monetized: plan.access === 'ppv', ...(plan.priceCents ? { price_cents: plan.priceCents } : {}),
        new_post_email_type: 'full_post', paywall_display: 'post_layout', post_type: mediaIds.length ? 'image_file' : 'text_only', preview_asset_type: 'default',
        thumbnail_position: null, title: plan.title, is_preview_blurred: true, is_header_media_free: null,
        allow_preview_in_rss: plan.access === 'public', post_metadata: { platform: {}, ...(mediaIds.length ? { image_order: mediaIds } : {}) },
        content_json_string: doc.json, tags: { publish }
      },
      relationships
    },
    meta: { auto_save: !publish, send_notifications: notify },
    ...(rules.length ? { included: rules.map(id => ({ type: 'access-rule', id, attributes: {} })) } : {})
  };
}
