import * as fs from 'fs';
import * as path from 'path';
import { PostPackage } from '../posting/outbox';
import { sendFinal, UnclearSend } from '../posting/unclearSend';
import { fetchGankCategories, GankSession, hasGankSession, readCachedGank, requireSession, V1, V2 } from '../platforms/gank';
import { readCachedRate } from '../core/rates';
import { createBody, GankPlan, mediaItem, mimeFor, planGankPost } from './gankPlan';

// Posting to Gank with plain requests and the saved login, the same calls Gank's own editor makes (captured 2026-11-22):
//   POST api-v2/media/upload/request { usecase: "POST_MEDIA", filename, size, public: true } -> { id, url }   (url: a signed upload address)
//   PUT  <url> with the file bytes and its Content-Type
//   POST api-v2/media/upload/finish { id } -> { url }
//   GET  api-v2/media/<id>?public=true                                                    (Gank's record of the upload)
//   POST api.ganknow.com/v1/posts { title, content, postMedia, accessType, userMemberships, postPrices?, postTags? }
// The planning (audience, tiers, price in dollars, media checks) is in gankPlan.ts and tested. A scheduled post adds publishAt.
export const gankReady = (): string | null => {
  if (!hasGankSession()) return 'no login, add your Gank login in Settings';
  try { requireSession(); return null; } catch (error) { return (error as Error).message; } // an expired login shows in the preview
};

export function gankPlanFor(pkg: PostPackage): GankPlan {
  const summary = readCachedGank();
  if (!summary) throw new Error('Gank tiers are not loaded yet. Open the dashboard once with Gank connected, then try again.');
  return planGankPost(pkg, { idrPerUsd: readCachedRate()?.idrPerUsd, tiers: summary.tiers });
}

async function call(session: GankSession, method: string, url: string, body?: unknown, publishes = false): Promise<any> {
  const send = () => fetch(url, { method, headers: { Authorization: session.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const response = await (publishes ? sendFinal(send) : send());
  if (response.status === 401 || response.status === 403) throw new Error('Your Gank login expired. Connect Gank again.');
  if (!response.ok) throw new Error(`Gank refused ${method} ${new URL(url).pathname} (${response.status}): ${(await response.text()).slice(0, 200)}`);
  return response.json().catch(error => { throw publishes ? new UnclearSend(`the answer could not be read (${error.message})`) : error; });
}

// shortcut: one PUT with the whole file in memory, fine for the 300 MB limit; chunked upload is not needed until a file fails here.
async function uploadFile(session: GankSession, file: string, index: number): Promise<Record<string, unknown>> {
  const bytes = fs.readFileSync(file);
  const request = await call(session, 'POST', `${V2}/media/upload/request`, { usecase: 'POST_MEDIA', filename: path.basename(file), size: bytes.length, public: true });
  const put = await fetch(request.url, { method: 'PUT', headers: { 'Content-Type': mimeFor(file) }, body: bytes, signal: AbortSignal.timeout(30 * 60_000) });
  if (!put.ok) throw new Error(`Gank's storage refused ${path.basename(file)} (${put.status})`);
  const finished = await call(session, 'POST', `${V2}/media/upload/finish`, { id: request.id });
  let info: any;
  for (let attempt = 0; attempt < 10; attempt++) { // the editor reads the record a few times; the blur picture can take a moment
    info = await call(session, 'GET', `${V2}/media/${request.id}?public=true`);
    if (info.blur_url) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return mediaItem({ id: request.id, url: finished.url, file }, info, index);
}

export async function publishToGank(pkg: PostPackage): Promise<string | void> {
  const plan = gankPlanFor(pkg); // throws with a clear reason if Gank cannot take this post as it is
  for (const warning of plan.warnings) console.log(`  ganknow: note, ${warning}`);
  const session = requireSession();
  const categories = plan.categories?.length ? await fetchGankCategories() : [];
  const activeTierIds = (readCachedGank()?.tiers ?? []).filter(tier => tier.active).map(tier => tier.id);
  createBody(plan, activeTierIds, [], categories); // checks the category and the audience before anything is uploaded
  const media = [];
  for (const [index, file] of plan.files.entries()) {
    console.log(`  ganknow: uploading ${path.basename(file)} (${index + 1} of ${plan.files.length})`);
    media.push(await uploadFile(session, file, index));
  }
  const created = await call(session, 'POST', `${V1}/v1/posts`, createBody(plan, activeTierIds, media, categories), true);
  const id = created?.data?.id ?? created?.id;
  if (id) console.log(`  ganknow: https://ganknow.com/post/${id}`);
  return id ? String(id) : undefined; // kept in published.json, so the library can tie this post to its Gank copy
}
