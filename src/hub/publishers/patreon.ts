import * as fs from 'fs';
import * as path from 'path';
import { PostPackage } from '../posting/outbox';
import { hasPatreonWeb, webCall } from '../platforms/patreonWeb';
import { readCachedRate } from '../core/rates';
import { UnclearSend } from '../posting/unclearSend';
import { mimeFor } from './gankPlan';
import { keptPriceUsd, newDraftBody, patchBody, patreonCannotPost, PatreonAudience, PatreonRule, PatreonTierInfo, planPatreonPost } from './patreonPlan';

// Posting to Patreon with the signed-in session, through the same site calls its editor makes (see patreonPlan.ts).
// Text and image posts: video upload and scheduling are not mapped. Free, members (tiers) and pay per post are.
export const patreonReady = (): string | null => (hasPatreonWeb() ? null : 'no session, paste your Patreon session cookie in Settings');
export { patreonCannotPost };

export interface LoadedAudience extends PatreonAudience { freeRuleId: string }

// The campaign's access rules and tiers, read with the session. Reading is safe: nothing is written.
export async function loadPatreonAudience(): Promise<LoadedAudience> {
  const me = await webCall('GET', '/api/current_user?include=campaign&json-api-version=1.0');
  const campaign = (me?.included ?? []).find((item: any) => item.type === 'campaign');
  if (!campaign) throw new Error('Patreon shows no campaign for this login. Is the cookie from the creator account?');
  const page = await webCall('GET', `/api/campaigns/${encodeURIComponent(campaign.id)}?include=access_rules,access_rules.tier&json-api-version=1.0`);
  // the campaign page does not list collections; the Library > Collections page reads them from /api/collection (captured 2026-11-24)
  const shows = await webCall('GET', `/api/collection?fields[collection]=title&filter[campaign_id]=${encodeURIComponent(campaign.id)}&filter[must_contain_at_least_one_published_post]=false&sort=-created_at&page[size]=50&json-api-version=1.0&json-api-use-default-includes=false`);
  const included: any[] = page?.included ?? [];
  const rules: PatreonRule[] = included.filter(item => item.type === 'access-rule')
    .map(item => ({ id: String(item.id), type: String(item.attributes?.access_rule_type ?? ''), tierId: item.relationships?.tier?.data?.id ? String(item.relationships.tier.data.id) : null }));
  const tiers: PatreonTierInfo[] = included.filter(item => item.type === 'reward' && item.id !== '-1')
    .map(item => ({ id: String(item.id), title: String(item.attributes?.title ?? ''), amountCents: Number(item.attributes?.amount_cents ?? 0) }));
  const free = rules.find(rule => rule.type === 'public');
  if (!free) throw new Error('Patreon sent no public access rule, so a free post cannot be built.');
  const collections = (shows?.data ?? []).filter((item: any) => item.type === 'collection').map((item: any) => ({ id: String(item.id), title: String(item.attributes?.title ?? '') }));
  return { rules, tiers, collections, freeRuleId: free.id };
}

// An image goes up in two steps, as the editor does it (captured 2026-11-22): Patreon creates a media record and hands back
// the fields for its storage bucket, then the file is POSTed to that bucket as a form (the file as the last field).
// shortcut: the body of the first call was not captured, so it is a best guess from the record Patreon answers with; fix it from
// Patreon's error text if it refuses. Whole file in memory, fine for images.
async function uploadImage(postId: string, file: string): Promise<string> {
  const bytes = fs.readFileSync(file);
  const media = await webCall('POST', '/api/media', { data: { type: 'media', attributes: { state: 'pending_upload', file_name: path.basename(file), size_bytes: bytes.length, owner_id: postId, owner_type: 'post', owner_relationship: 'main' } } });
  const attributes = media?.data?.attributes;
  if (!media?.data?.id || !attributes?.upload_url || !attributes?.upload_parameters) throw new Error(`Patreon did not return upload details for ${path.basename(file)}`);
  const form = new FormData();
  for (const [name, value] of Object.entries(attributes.upload_parameters)) form.append(name, String(value));
  form.append('file', new Blob([bytes], { type: /\.jfif$/i.test(file) ? 'image/jpeg' : mimeFor(file) }), path.basename(file));
  const stored = await fetch(attributes.upload_url, { method: 'POST', body: form, signal: AbortSignal.timeout(10 * 60_000) });
  if (!stored.ok) throw new Error(`Patreon's storage refused ${path.basename(file)} (${stored.status})`);
  return String(media.data.id);
}

// Why Patreon would refuse this post's audience, tiers, collections or price, or null. Reads only, so a preview can ask before
// anything goes out anywhere.
export async function patreonPlanProblem(pkg: PostPackage): Promise<string | null> {
  try { planPatreonPost(pkg, await loadPatreonAudience(), readCachedRate()?.idrPerUsd, pkg.priceUsd); return null; } catch (error) { return (error as Error).message; }
}

// draftOnly: creates the draft and saves it as the editor's autosave does, but does not publish it.
export async function publishToPatreon(pkg: PostPackage, options: { draftOnly?: boolean; notify?: boolean; priceUsd?: number } = {}): Promise<string> {
  const audience = await loadPatreonAudience();
  const plan = planPatreonPost(pkg, audience, readCachedRate()?.idrPerUsd, options.priceUsd ?? pkg.priceUsd); // throws with a clear reason before anything is created
  for (const warning of plan.warnings) console.log(`  patreon: note, ${warning}`);
  const draft = await webCall('POST', '/api/posts/new', newDraftBody());
  const id = String(draft?.data?.id ?? '');
  if (!id) throw new Error('Patreon did not return a draft id');
  const mediaIds: string[] = [];
  for (const [index, file] of plan.files.entries()) {
    console.log(`  patreon: uploading ${path.basename(file)} (${index + 1} of ${plan.files.length})`);
    mediaIds.push(await uploadImage(id, file));
  }
  if (mediaIds.length) await webCall('PATCH', `/api/posts/${id}`, { data: { post_type: 'image_file' }, meta: { auto_save: true } }); // the editor does this once the first image is up
  await webCall('PATCH', `/api/posts/${id}`, patchBody(plan, id, !options.draftOnly, audience.freeRuleId, mediaIds, options.notify ?? true), undefined, !options.draftOnly)
    .catch(error => { throw error instanceof UnclearSend ? new UnclearSend(`${error.message}, see https://www.patreon.com/posts/${id}`, id) : error; });
  console.log(`  patreon: ${options.draftOnly ? 'draft saved, not published: ' : ''}https://www.patreon.com/posts/${id}`);
  return id;
}

// Whether a post can be edited: Patreon may suspend a post (moderation_status "suspended": it is not shown to patrons) or the
// creator may have deleted it by hand (404). The bulk passes leave both alone.
export async function patreonPostState(postId: string): Promise<'ok' | 'suspended' | 'gone'> {
  try {
    const post = await webCall('GET', `/api/posts/${postId}?json-api-version=1.0`);
    return /^suspended/.test(String(post?.data?.attributes?.moderation_status)) ? 'suspended' : 'ok'; // "suspended" and "suspended_in_review": an edit would restart the review
  } catch (error) {
    if (/\(404\)/.test((error as Error).message)) return 'gone';
    throw error;
  }
}

// Saves a published post again from its source, keeping the pictures it already has (no upload). Used to change its text,
// for example to make web addresses clickable. The whole post is rebuilt, so the paywall, price and collections stay as posting set them.
export async function resavePatreonPost(postId: string, pkg: PostPackage, options: { priceUsd?: number } = {}): Promise<any> {
  const audience = await loadPatreonAudience();
  const current = await webCall('GET', `/api/posts/${postId}?json-api-version=1.0`);
  const plan = planPatreonPost({ ...pkg, media: [] }, audience, readCachedRate()?.idrPerUsd, keptPriceUsd(current, options.priceUsd ?? pkg.priceUsd));
  const mediaIds: string[] = current?.data?.attributes?.post_metadata?.image_order ?? [];
  if (pkg.media.length && mediaIds.length !== pkg.media.length) throw new Error(`Patreon has ${mediaIds.length} pictures on post ${postId}, the saved post has ${pkg.media.length}: not changing it.`);
  return webCall('PATCH', `/api/posts/${postId}`, patchBody(plan, postId, true, audience.freeRuleId, mediaIds, false));
}

// Swaps the pictures of a post already published: uploads the new ones, then saves the post with them listed in place of the old.
// The post stays published with the same audience; notify defaults to false so patrons are not emailed about an edit.
export async function replacePatreonImages(postId: string, pkg: PostPackage, options: { priceUsd?: number } = {}): Promise<any> {
  const audience = await loadPatreonAudience();
  const current = await webCall('GET', `/api/posts/${postId}?json-api-version=1.0`);
  const plan = planPatreonPost(pkg, audience, readCachedRate()?.idrPerUsd, keptPriceUsd(current, options.priceUsd ?? pkg.priceUsd));
  if (!plan.files.length) throw new Error('No pictures to put on the post.');
  const mediaIds: string[] = [];
  for (const [index, file] of plan.files.entries()) {
    console.log(`  patreon: uploading ${path.basename(file)} (${index + 1} of ${plan.files.length})`);
    mediaIds.push(await uploadImage(postId, file));
  }
  return webCall('PATCH', `/api/posts/${postId}`, patchBody(plan, postId, true, audience.freeRuleId, mediaIds, false));
}
