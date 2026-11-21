// Yapp creator dashboard, one screen per section. The older Ganknow and Discord controls are parked in legacy/ganknow-discord/dashboard.
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const ownHeaders = { 'X-Elt-Dashboard': '1' };
const hiddenLogLine = /discord|presence|ganknow/i; // output from the parked bot
const VIEWS = { home: 'Home', posts: 'Posts', products: 'Products', schedule: 'Schedule', members: 'Members', activity: 'Activity', settings: 'Settings' };

let lastLog = '';
let yappReady = false;
// Which platforms Home and Members show: two pills in the page header, both on by default, at least one stays on. With
// both on, Gank's dollars are added to Yapp's rupiah at the latest exchange rate (an estimate).
let shown = { yapp: true, gank: true };
try { const saved = JSON.parse(localStorage.getItem('shown') || 'null'); if (saved && (saved.yapp || saved.gank)) shown = { yapp: !!saved.yapp, gank: !!saved.gank }; } catch { /* storage blocked: both */ }
const mode = () => { const g = shown.gank && gank.ready; const y = shown.yapp || !g; return y && g ? 'both' : g ? 'gank' : 'yapp'; }; // Gank counts only once it is connected
let rate = null; // dollars to rupiah: { idrPerUsd, fetchedAt }
let gank = { ready: false, refreshing: false, error: '', summary: null };
const usd = amount => `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let analytics = { refreshing: false, error: '', fetchedAt: null, allTime: null, last30: null, months: [] };
let tierNames = [];
let tierInfo = { fetchedAt: null, details: [] };
let queueItems = [];
let library = { items: [], legacy: 0 };
let libFilter = 'all';
let selectedDay = null;
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let draftName = null; // reused by Post after Preview, so nothing is saved twice
let uploading = false; // saving the draft and its files
let serverRunning = false;
let pendingRun = null; // { live, schedule, fromForm, startedAt } while a job we started runs
let wasRunning = false;
const unticked = new Set(); // tiers the user turned off; new tiers start on

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));
// A title too long for its row keeps its start and its last characters, with the ellipsis in the middle (CSS cannot do that on its own).
// `max` caps the title at that many characters whatever the width (narrow rows keep breathing room beside what follows).
const midTitle = (text, max = Infinity) => {
	const chars = Array.from(String(text));
	const keep = 14;
	if (chars.length <= keep + 8) return escapeHtml(chars.join(''));
	const head = chars.length > max ? [...chars.slice(0, max - keep - 1), '…'] : chars.slice(0, -keep);
	return `<span class="mid-start">${escapeHtml(head.join(''))}</span><span class="mid-end">${escapeHtml(chars.slice(-keep).join(''))}</span>`;
};
const rp = amount => `Rp${Math.round(amount).toLocaleString('en-US')}`;
const chosenVisibility = () => document.querySelector('input[name="visibility"]:checked').value;
const chosenWhen = () => document.querySelector('input[name="when"]:checked').value;
const shortDate = new Intl.DateTimeFormat([], { year: 'numeric', month: 'short', day: 'numeric' });
const dayKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const AUDIENCE = { members: ['Members', 'accent'], ppv: ['Pay per view', 'warn'], public: ['Public', 'plain'] };

// Remembers audience, price and tier choices between visits. Storage can be blocked, so every access is guarded.
function readPrefs() { try { return JSON.parse(localStorage.getItem('elt.prefs')) || {}; } catch { return {}; } }
function writePrefs(patch) { try { localStorage.setItem('elt.prefs', JSON.stringify({ ...readPrefs(), ...patch })); } catch { /* storage may be blocked */ } }

async function api(path, options = {}) {
	const response = await fetch(path, { ...options, headers: { ...ownHeaders, ...(options.headers || {}) } });
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || 'Something went wrong');
	return body;
}
const loadScript = async path => (await fetch(path, { cache: 'no-store' })).text();
function say(element, text, isError = false) {
	element.textContent = text;
	element.title = text;
	element.className = isError ? 'error' : '';
	element.setAttribute('role', isError ? 'alert' : 'status');
}

// Lists never scroll. Each list measures one row, works out how many fit, and pages through the rest.
function makePager({ list, range, prev, next, row, empty }) {
	let page = 0;
	let items = [];
	function render() {
		if (!list.offsetParent) return; // hidden view: nothing to measure yet
		if (!items.length) { list.innerHTML = empty(); range.textContent = ''; prev.disabled = next.disabled = true; return; }
		list.innerHTML = row(items[0]);
		const rowHeight = list.firstElementChild.getBoundingClientRect().height || 48;
		const size = Math.max(1, Math.floor(list.clientHeight / rowHeight));
		const pages = Math.ceil(items.length / size);
		page = Math.min(page, pages - 1);
		const shown = items.slice(page * size, page * size + size);
		list.innerHTML = shown.map(row).join('');
		range.textContent = `${page * size + 1} to ${page * size + shown.length} of ${items.length}`;
		prev.disabled = page === 0;
		next.disabled = page >= pages - 1;
	}
	prev.addEventListener('click', () => { page--; render(); });
	next.addEventListener('click', () => { page++; render(); });
	return { set(newItems, resetPage = false) { items = newItems; if (resetPage) page = 0; render(); }, render };
}
function fitSlice(list, items, row) {
	list.innerHTML = row(items[0]);
	const rowHeight = list.firstElementChild.getBoundingClientRect().height || 48;
	return items.slice(0, Math.max(1, Math.floor(list.clientHeight / rowHeight)));
}

// Router: one section per screen, the address bar follows (#posts, #schedule, ...).
function currentView() { const id = location.hash.slice(1); return id in VIEWS ? id : 'home'; }
function show() {
	const id = currentView();
	$$('.view').forEach(view => { view.hidden = view.id !== `view-${id}`; });
	$$('.nav-link').forEach(link => (link.dataset.view === id ? link.setAttribute('aria-current', 'page') : link.removeAttribute('aria-current')));
	$('#pageTitle').textContent = VIEWS[id];
	document.title = `${VIEWS[id]} | elt.Bot`;
	renderCurrent();
}
window.addEventListener('hashchange', () => { hideChartTip(); show(); });

// Activity
function renderLog(lines) {
	const shown = lines.flatMap(line => line.split(/\r?\n/)).filter(line => line.trim() && !hiddenLogLine.test(line)).slice(-80);
	$('#log').innerHTML = shown.map(line => {
		const match = line.match(/^\[(INFO|WARN|ERROR|GUI)\]\s*(.*)$/);
		const tag = match ? match[1] : 'LOG';
		const type = { ERROR: 'err', WARN: 'warn', INFO: 'ok', GUI: 'gui' }[tag] || 'plain';
		const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
		return `<div class="line"><span class="timestamp">${time}</span><span class="tag ${type}">${tag}</span><span class="message">${escapeHtml(match ? match[2] : line)}</span></div>`;
	}).join('') || '<p class="empty">No activity yet.</p>';
}

// Home
const itemWhen = item => item.state === 'scheduled' ? Object.values(item.platforms)[0].scheduledFor : item.state === 'draft' ? item.publishAt : null;
const when = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const queueRow = item => {
	const record = Object.values(item.platforms)[0];
	const time = item.state === 'scheduled' ? when(record.scheduledFor)
		: item.state === 'posted' ? when(record.at)
		: item.publishAt ? `wanted ${when(item.publishAt)}, not scheduled yet` : 'not sent';
	const name = escapeHtml(item.name);
	const actions = item.state === 'scheduled' ? '' : `<span class="actions">${item.state === 'draft' ? `<button class="link-button" type="button" data-post="${name}" title="Send this draft to Yapp">Post</button>` : ''}<button class="link-button" type="button" data-remove="${name}" title="Delete this post from the Outbox">Remove</button></span>`;
	const tone = { scheduled: ['Scheduled', 'accent'], draft: ['Draft', 'warn'], posted: ['Posted', 'plain'] }[item.state];
	return `<div class="row"><span class="chip ${tone[1]}">${tone[0]}</span><span class="copy"><b class="mid">${midTitle(item.title)}</b><small>${escapeHtml(item.audience)}, ${escapeHtml(time)}</small></span>${actions}</div>`;
};
// Tiers from the most expensive (left) to the cheapest, by their one-month price on Yapp; a tier Yapp no longer lists goes last.
const tierName = name => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const tierPrice = name => { const prices = (tierInfo.details.find(tier => tierName(tier.name) === tierName(name))?.prices) || []; return (prices.find(price => price.months === 1) || prices[0] || { idr: 0 }).idr; };
const sortTiers = tiers => [...tiers].sort((a, b) => tierPrice(b) - tierPrice(a));
// A post can have another audience on each platform (members on one, pay per view on the other). It stays one post and
// shows one pill per platform instead of a single pill.
const splitAudience = item => item.yapp && item.gank && !!item.gankAudience && item.gankAudience.visibility !== item.visibility;
const SHORT_AUDIENCE = { public: 'Public', members: 'Members', ppv: 'PPV' };
const platformPill = (platform, visibility, price, currency, compact = false) => {
	const [label, tone] = AUDIENCE[visibility] || ['Unknown', 'plain'];
	const amount = visibility === 'ppv' && price ? ` ${currency === 'USD' ? usd(price) : rp(price)}` : '';
	const full = `${platform}: ${label}${amount}`;
	return `<span class="chip ${tone}" title="${full}">${compact ? `${platform} · ${SHORT_AUDIENCE[visibility] || label}` : full}</span>`;
};
const audienceChips = (item, compact = false) => {
	const [label, tone] = AUDIENCE[item.visibility] || ['Unknown', 'plain'];
	return splitAudience(item) ? platformPill('Yapp', item.visibility, item.price, item.currency, compact) + platformPill('Gank', item.gankAudience.visibility, item.gankAudience.price, 'USD', compact) : `<span class="chip ${tone}">${label}</span>`;
};
const libraryRow = (item, cols) => {
	const [label, tone] = AUDIENCE[item.visibility] || ['Unknown', 'plain'];
	// The pill already says who can see it, so the line under the title only adds what the pill does not: which tiers, or the price.
	const split = splitAudience(item);
	const price = !split && item.visibility === 'ppv' && item.price ? (item.currency === 'USD' ? usd(item.price) : rp(item.price)) : '';
	const note = [item.type === 'published' ? '' : item.type, price].filter(Boolean).join(' · ');
	const ordered = sortTiers(item.tiers);
	const tiers = !split && item.visibility === 'members' && ordered.length ? `<span class="tier-pills">${ordered.map(tier => `<span class="tier-pill">${escapeHtml(tier)}</span>`).join('')}</span>` : '';
	const tooltip = [note, ...(tiers ? [ordered.join(', ')] : [])].join(' · ');
	const sales = item.sales === null ? '<span class="note">n/a</span>' : item.sales.toLocaleString('en-US');
	const revenue = item.revenue === null ? '<span class="note">n/a</span>' : rp(item.revenue);
	// Members-only posts show their tier pills as the audience; pay per view and public posts get a small audience pill.
	const gone = item.removed ? '<span class="chip warn" title="Deleted on Yapp. Your backup still has it.">Removed on Yapp</span>' : '';
	// with both platforms connected, a post on only one of them says so; a Gank post that could be one of several saved posts asks to be checked
	const only = yappReady && gank.ready && !item.removed ? (item.gank && !item.yapp ? 'Only on Gank' : item.yapp && !item.gank ? 'Only on Yapp' : '') : '';
	const fileDiffs = item.differs.filter(text => !text.startsWith('audience:')); // the audience difference is already shown as two pills
	const differs = fileDiffs.length ? `<span class="chip plain" title="The same post on Gank, uploaded differently: ${escapeHtml(fileDiffs.join('; '))}">Differs on Gank</span>` : '';
	const flags = differs + (item.needsReview ? '<span class="chip warn" title="Gank has this post, but it could be one of several saved posts. It is saved on its own until you check.">Check match</span>' : '') + (only ? `<span class="chip plain">${only}</span>` : '');
	const audience = gone + flags + (split ? audienceChips(item) : tiers ? '' : `<span class="chip ${tone}">${label}</span>`);
	const post = `<span class="cell-post">${thumb(item)}<span class="copy"><b class="mid">${midTitle(item.heading)}</b><small class="meta" title="${escapeHtml(tooltip)}">${audience}${tiers}${note ? `<span class="meta-text">${escapeHtml(note)}</span>` : ''}</small></span></span>`;
	const date = `<span class="when">${item.createdAt ? shortDate.format(new Date(item.createdAt)) : ''}</span>`;
	return `<div class="row cols-${cols}" tabindex="0" role="button" data-post-dir="${escapeHtml(item.dir)}" title="${escapeHtml(item.title)}">${post}${cols === 4 ? date : ''}<span class="num">${sales}</span><span class="num">${revenue}</span></div>`;
};
// Library rows: where each post lives. Add a platform here when its publisher exists; a post not on it shows a dashed "not on" chip.
const PLATFORMS = ['Yapp', 'Gank'];
// Thumbnail of a post: its first image, or a still frame of its first video. Empty box when it has no media.
const thumb = item => {
	if (!item.cover) return '<span class="thumb empty-thumb" aria-hidden="true"></span>';
	const src = `/media/${encodeURIComponent(item.dir)}/${encodeURIComponent(item.cover)}`;
	return /\.(mp4|mov|webm)$/i.test(item.cover)
		? `<span class="thumb is-video" aria-hidden="true"><video src="${src}#t=0.1" preload="metadata" muted playsinline tabindex="-1"></video></span>`
		: `<span class="thumb" aria-hidden="true"><img src="${src}" alt="" loading="lazy" decoding="async"></span>`;
};
// the narrow Home rows leave the year out for this year's posts ("Nov 16"); older posts keep it
const homeDate = date => date.getFullYear() === new Date().getFullYear() ? date.toLocaleDateString([], { month: 'short', day: 'numeric' }) : shortDate.format(date);
const libraryHomeRow = item => {
	const [label, tone] = AUDIENCE[item.visibility] || ['Unknown', 'plain'];
	// one chip per connected platform: solid when the post is live there, dashed when it is not (or was deleted there)
	const live = { Yapp: item.type === 'published' && item.yapp, Gank: item.gank };
	const shown = PLATFORMS.filter(name => (name === 'Yapp' ? yappReady || !gank.ready : gank.ready));
	const where = shown.map(name => { const title = live[name] ? `On ${name}` : name === 'Yapp' && item.removed ? `Deleted on ${name}. Your backup still has it.` : `Not on ${name}`; return `<span class="plat ${live[name] ? 'on' : 'off'}" role="img" aria-label="${title}" title="${title}">${name[0]}</span>`; }).join('');
	return `<div class="row cols-2" tabindex="0" role="button" data-post-dir="${escapeHtml(item.dir)}" title="${escapeHtml(item.title)}"><span class="cell-post">${thumb(item)}<span class="copy"><b class="mid">${midTitle(item.heading, 34)}</b><small>${audienceChips(item, true)} ${item.createdAt ? homeDate(new Date(item.createdAt)) : ''}</small></span></span><span class="where">${where}</span></div>`;
};
const emptyBackup =(headline, text) => `<p class="empty"><b>${headline}</b>${text}<a class="button small primary" href="#settings">Set up backup</a></p>`;

function runSetupStep(id) {
	if (id === 'post') return openComposer();
	if (id === 'login') return connectYapp();
	if (id === 'tiers' && yappReady) return refreshTiers();
	if (id === 'backup' && yappReady) return startBackupNow();
	location.hash = '#settings';
}
// Post preview: click a post in the Library or Posts to see it as it looks on Yapp: audience, caption and every photo or video.
async function openPost(dir) {
	const item = library.items.find(entry => entry.dir === dir);
	if (!item) return;
	const dialog = $('#postDialog');
	const body = $('#postDialogBody');
	const [label, tone] = AUDIENCE[item.visibility] || ['Unknown', 'plain'];
	const audience = splitAudience(item) ? audienceChips(item) : item.visibility === 'members' && item.tiers.length
		? sortTiers(item.tiers).map(tier => `<span class="tier-pill">${escapeHtml(tier)}</span>`).join('')
		: `<span class="chip ${tone}">${label}${item.visibility === 'ppv' && item.price ? ` ${item.currency === 'USD' ? usd(item.price) : rp(item.price)}` : ''}</span>`;
	const stats = [
		item.type === 'published' ? '' : item.type,
		item.yapp || item.gank ? `On ${[item.yapp ? 'Yapp' : '', item.gank ? 'Gank' : ''].filter(Boolean).join(' and ')}` : '',
		item.createdAt ? new Date(item.createdAt).toLocaleDateString([], { dateStyle: 'long' }) : '',
		item.sales === null ? '' : `${item.sales.toLocaleString('en-US')} sale${item.sales === 1 ? '' : 's'}`,
		item.revenue === null ? '' : `${rp(item.revenue)} earned`
	].filter(Boolean).map(text => `<span>${escapeHtml(text)}</span>`).join('');
	$('#postDialogTitle').textContent = item.heading;
	body.innerHTML = `${item.differs.length ? `<p class="notice-line">The same post on Gank was uploaded differently: ${escapeHtml(item.differs.join('; '))}. What Gank has extra is saved next to it as gank-media.</p>` : ''}${item.needsReview ? '<p class="notice-line">This Gank post could be one of several saved posts, so it is saved on its own until you check.</p>' : ''}${item.removed ? `<p class="notice-line">Deleted on Yapp on ${escapeHtml(new Date(item.removed).toLocaleDateString([], { dateStyle: 'long' }))}. This copy is only in your backup.</p>` : ''}<div class="post-audience">${audience}</div><p class="post-meta">${stats}</p><div class="post-caption note">Loading…</div><div class="post-media"></div>`;
	if (!dialog.open) dialog.showModal();
	try {
		const post = await api(`/api/library/post?dir=${encodeURIComponent(dir)}`);
		if (!dialog.open || $('#postDialogTitle').textContent !== item.heading) return; // closed or replaced while loading
		const caption = body.querySelector('.post-caption');
		caption.textContent = post.caption || 'No caption';
		caption.classList.toggle('note', !post.caption);
		body.querySelector('.post-media').innerHTML = post.files.map(file => {
			const src = `/media/${encodeURIComponent(dir)}/${encodeURIComponent(file)}`;
			return /\.(mp4|mov|webm)$/i.test(file) ? `<video src="${src}" controls preload="metadata" playsinline></video>` : `<img src="${src}" alt="" loading="lazy" decoding="async">`;
		}).join('');
	} catch (error) {
		body.querySelector('.post-caption').textContent = error.message;
	}
}
const postDialog = $('#postDialog');
const openFromRow = event => { const row = event.target.closest('[data-post-dir]'); if (row && !event.target.closest('a')) openPost(row.dataset.postDir); };
$('#libraryList').addEventListener('click', openFromRow);
$('#homePerformance').addEventListener('click', openFromRow);
for (const id of ['#libraryList', '#homePerformance']) $(id).addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-post-dir]')) { event.preventDefault(); openFromRow(event); } });
$('#closePost').addEventListener('click', () => postDialog.close());
postDialog.addEventListener('click', event => { if (event.target === postDialog) postDialog.close(); }); // click on the backdrop
postDialog.addEventListener('close', () => postDialog.querySelectorAll('video').forEach(video => video.pause()));

// Earnings chart tooltip: hover or focus a month to see where that month's money came from.
const EARN_SOURCES = [['membership', 'Memberships'], ['products', 'Products'], ['ppv', 'Pay per view'], ['tips', 'Tips'], ['other', 'Other']];
// the segments of one bar: one per source that earned something that day; a day without a split is a single block
// Gank has the same sources in its own colours (deeper shades of the same hues), so the two platforms can be told apart
const GANK_SOURCES = EARN_SOURCES.map(([kind, label]) => [`gank-${kind}`, label]);
const ALL_SOURCES = [...EARN_SOURCES, ...GANK_SOURCES];
const prefixGank = parts => Object.fromEntries(Object.entries(parts || {}).map(([kind, value]) => [`gank-${kind}`, value]));
const sourceSegs = day => {
	const kinds = ALL_SOURCES.filter(([kind]) => day.parts[kind] > 0);
	return kinds.length ? kinds.map(([kind]) => `<span class="seg seg-${kind}" style="flex:${day.parts[kind]}"></span>`).join('') : '<span class="seg seg-solo" style="flex:1"></span>';
};
let chartDays = [];
const dayDate = day => new Date(Number(day.key.slice(0, 4)), Number(day.key.slice(5, 7)) - 1, Number(day.key.slice(8, 10)) || 1);
const tipTitle = day => dayDate(day).toLocaleDateString([], day.key.length === 7 ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long', year: 'numeric' });
const chartTip = document.createElement('div');
chartTip.className = 'chart-tip';
chartTip.hidden = true;
chartTip.setAttribute('role', 'tooltip');
document.body.appendChild(chartTip);
function showChartTip(bar) {
	const day = chartDays[Number(bar.dataset.i)];
	if (!day) return;
	// only the sources that earned something that day; a day with nothing says so
	if (day.usd) { const rows = GANK_SOURCES.filter(([kind]) => day.parts[kind] > 0).map(([kind, label]) => `<div class="tip-row"><span class="seg-key seg-${kind}">${label}</span><b>${usd(day.parts[kind])}</b></div>`).join(''); chartTip.innerHTML = `<div class="tip-title">${escapeHtml(tipTitle(day))}</div>${day.total ? `${rows}<div class="tip-row tip-total"><span>Total</span><b>${usd(day.total)}</b></div>` : '<div class="tip-row"><span>No earnings</span></div>'}`; return placeChartTip(bar); }
	const yappRows = EARN_SOURCES.filter(([kind]) => day.parts[kind]).map(([kind, label]) => `<div class="tip-row"><span class="seg-key seg-${kind}">${label}</span><b>${rp(day.parts[kind])}</b></div>`).join('');
	const gankRows = day.gankUsdParts ? GANK_SOURCES.filter(([kind]) => day.parts[kind]).map(([kind, label]) => `<div class="tip-row"><span class="seg-key seg-${kind}">${label}</span><b>${usd(day.gankUsdParts[kind.slice(5)])} ≈ ${rp(day.parts[kind])}</b></div>`).join('') : '';
	const group = (title, html) => html ? `<div class="tip-group">${title}</div>${html}` : '';
	const rows = day.gankUsdParts ? group('Yapp', yappRows) + group('Gank', gankRows) : yappRows;
	chartTip.innerHTML = `<div class="tip-title">${escapeHtml(tipTitle(day))}</div>${rows ? `${rows}<div class="tip-row tip-total"><span>Total${day.gankUsd ? ' (estimate)' : ''}</span><b>${rp(day.total)}</b></div>` : '<div class="tip-row"><span>No earnings</span></div>'}`;
	placeChartTip(bar);
}
function placeChartTip(bar) {
	chartTip.hidden = false;
	const area = (bar.querySelector('.bar-stack') || bar.querySelector('.bar-area')).getBoundingClientRect();
	const box = chartTip.getBoundingClientRect();
	const right = area.right + 10 + box.width <= window.innerWidth - 8;
	chartTip.style.left = `${Math.max(8, right ? area.right + 10 : area.left - 10 - box.width)}px`;
	chartTip.style.top = `${Math.min(Math.max(8, area.top - 8), window.innerHeight - box.height - 8)}px`;
	bar.closest('.chart').classList.add('has-hover');
	bar.classList.add('hovered');
}
function hideChartTip() {
	chartTip.hidden = true;
	document.querySelectorAll('#earningsChart .hovered').forEach(bar => bar.classList.remove('hovered'));
	$('#earningsChart').classList.remove('has-hover');
}
$('#earningsChart').addEventListener('mouseover', event => { const bar = event.target.closest('.bar-col'); if (bar) { hideChartTip(); showChartTip(bar); } });
$('#earningsChart').addEventListener('mouseleave', hideChartTip);
$('#earningsChart').addEventListener('focusin', event => { const bar = event.target.closest('.bar-col'); if (bar) { hideChartTip(); showChartTip(bar); } });
$('#earningsChart').addEventListener('focusout', hideChartTip);
document.addEventListener('keydown', event => { if (event.key === 'Escape') hideChartTip(); });

// ---- Period: which dates Home shows. Presets and a custom range; the money for it comes from /api/earnings (src/guiServer.ts).
const RANGE_PRESETS = {
	month: { label: 'This month', dates: () => { const t = new Date(); return [dayKey(new Date(t.getFullYear(), t.getMonth(), 1)), dayKey(t)]; } },
	lastmonth: { label: 'Last month', dates: () => { const t = new Date(); return [dayKey(new Date(t.getFullYear(), t.getMonth() - 1, 1)), dayKey(new Date(t.getFullYear(), t.getMonth(), 0))]; } },
	30: { label: 'Last 30 days', dates: () => { const t = new Date(); return [dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 29)), dayKey(t)]; } },
	90: { label: 'Last 90 days', dates: () => { const t = new Date(); return [dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 89)), dayKey(t)]; } },
	year: { label: 'This year', dates: () => { const t = new Date(); return [`${t.getFullYear()}-01-01`, dayKey(t)]; } },
	all: { label: 'All time', dates: () => ['2020-01-01', dayKey(new Date())] }
};
let range = { preset: 'month', from: null, to: null }; // a custom period has preset "custom" and its own dates
try { const saved = JSON.parse(localStorage.getItem('range') || 'null'); if (saved && (RANGE_PRESETS[saved.preset] || (saved.preset === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(saved.from) && /^\d{4}-\d{2}-\d{2}$/.test(saved.to)))) range = saved; } catch { /* storage blocked: this month */ }
const currentRange = () => range.preset === 'custom' ? [range.from, range.to] : RANGE_PRESETS[range.preset].dates();
const keyDate = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const shortDay = (key, withYear) => keyDate(key).toLocaleDateString([], { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });
function rangeText() {
	const [from, to] = currentRange();
	return from.slice(0, 4) === to.slice(0, 4) ? `${shortDay(from)} to ${shortDay(to, true)}` : `${shortDay(from, true)} to ${shortDay(to, true)}`;
}
// the period in words, for card labels and the chart title
function rangeName() {
	if (range.preset === 'custom') return rangeText();
	if (range.preset === 'month') return keyDate(currentRange()[0]).toLocaleDateString([], { month: 'long' });
	return RANGE_PRESETS[range.preset].label.toLowerCase();
}
function saveRange() { try { localStorage.setItem('range', JSON.stringify(range)); } catch { /* the choice just lasts until reload */ } }
function syncRangeBar() {
	$$('#rangePresets button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.range === range.preset)));
	$('#rangeButton').classList.toggle('on', range.preset === 'custom');
	$('#rangeText').textContent = rangeText();
}

// the money for the chosen period, asked from the server; what is on screen stays until the new answer is in
let earned = null; // { key, from, to, granularity, yapp, gank, gankError } or { key, error }
let earnedAsked = '';
let earnedAt = 0;
async function loadEarned(force = false) {
	const [from, to] = currentRange();
	const key = `${from}|${to}`;
	if (!force && earnedAsked === key && Date.now() - earnedAt < 60000) return;
	earnedAt = Date.now();
	earnedAsked = key;
	$('#earningsChart').classList.add('loading');
	try {
		const data = await api(`/api/earnings?from=${from}&to=${to}`);
		if (earnedAsked === key) earned = { key, ...data };
	} catch (error) {
		if (earnedAsked === key) earned = { key, error: error.message };
	}
	if (earnedAsked === key) { $('#earningsChart').classList.remove('loading'); if (currentView() === 'home') renderCurrent(); }
}

// Cards and chart. One renderer for what is switched on: Yapp in rupiah, Gank in dollars, or both in rupiah (Gank's dollars
// converted at the latest rate, an estimate). Each bar stacks the sources; with both on every source is its own segment per platform.
const KPI_CARDS = [['Revenue', 'Revenue', 'total'], ['Memberships', 'Memberships', 'membership'], ['Ppv', 'Pay per view', 'ppv'], ['Products', 'Products', 'products']];
function renderMoney() {
	const view = mode();
	const fx = rate?.idrPerUsd;
	const data = earned && !earned.error ? earned : null;
	const y = data?.yapp?.totals;
	const g = data?.gank?.totals;
	const wantY = view !== 'gank';
	const wantG = view !== 'yapp';
	const problem = !data ? (earned?.error || 'Reading your earnings…')
		: wantY && !y ? (yappReady ? 'Reading your earnings from Yapp…' : 'Connect Yapp in Settings')
		: wantG && !g ? (data.gankError || 'Connect Gank in Settings')
		: view === 'both' && !fx ? 'Exchange rate unavailable' : '';
	const name = rangeName();
	const allTime = { yapp: analytics.allTime, gank: gank.summary?.allTime };
	const yappValue = key => (key === 'total' ? y.total : y.parts[key]);
	KPI_CARDS.forEach(([id, label, key]) => {
		const shownLabel = view === 'gank' && key === 'products' ? 'Digital goods' : label;
		$(`#kpi${id}`).previousElementSibling.textContent = `${shownLabel}, ${range.preset === 'custom' ? 'selected period' : name}`; // the dates are in the chart title
		if (problem) { $(`#kpi${id}`).textContent = '-'; $(`#kpi${id}Note`).textContent = problem; return; }
		if (view === 'yapp') { $(`#kpi${id}`).textContent = rp(yappValue(key)); $(`#kpi${id}Note`).textContent = range.preset === 'all' || !allTime.yapp ? '' : `${rp(allTime.yapp[key])} all time`; }
		else if (view === 'gank') { $(`#kpi${id}`).textContent = usd(g[key]); $(`#kpi${id}Note`).textContent = range.preset === 'all' || !allTime.gank ? '' : `${usd(allTime.gank[key])} all time`; }
		else { $(`#kpi${id}`).textContent = rp(yappValue(key) + g[key] * fx); $(`#kpi${id}Note`).textContent = `Yapp ${rp(yappValue(key))} · Gank ${usd(g[key])}`; }
	});
	// the two cards that are about now, not about the period
	const yappMembers = tierInfo.details.reduce((sum, tier) => sum + tier.activeMembers, 0);
	const scheduled = queueItems.filter(item => item.state === 'scheduled').sort((a, b) => itemWhen(a).localeCompare(itemWhen(b)));
	const gankSummary = gank.summary;
	if (view === 'gank') {
		$('#kpiMembersLabel').textContent = 'Subscriptions';
		$('#kpiMembers').textContent = gankSummary ? gankSummary.subscriptions.toLocaleString('en-US') : '-';
		$('#kpiMembersNote').textContent = gankSummary ? 'Active on Gank' : (gank.error || 'Reading Gank…');
		$('#kpiScheduledLabel').textContent = 'Followers';
		$('#kpiScheduled').textContent = gankSummary ? gankSummary.followers.toLocaleString('en-US') : '-';
		$('#kpiScheduledNote').textContent = gankSummary ? 'On Gank' : '';
	} else {
		$('#kpiMembersLabel').textContent = 'Active members';
		if (view === 'both' && gankSummary) { $('#kpiMembers').textContent = `${yappMembers.toLocaleString('en-US')} + ${gankSummary.subscriptions.toLocaleString('en-US')}`; $('#kpiMembersNote').textContent = 'Yapp + Gank (some may be on both)'; }
		else { $('#kpiMembers').textContent = yappMembers.toLocaleString('en-US'); $('#kpiMembersNote').textContent = tierInfo.details.length ? `${tierInfo.details.reduce((sum, tier) => sum + tier.members, 0)} members in total` : 'Add your login to load tiers'; }
		$('#kpiScheduledLabel').textContent = 'Scheduled';
		$('#kpiScheduled').textContent = scheduled.length;
		$('#kpiScheduledNote').textContent = scheduled.length ? `Next: ${new Date(itemWhen(scheduled[0])).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Nothing scheduled';
	}

	// the bars
	$('#rateNote').hidden = !(view === 'both' && fx);
	$('#rateNote').textContent = view === 'both' && fx ? `$1 = ${rp(fx)} (estimate)` : '';
	const granularity = data?.granularity || 'day';
	$('#earningsChart').classList.toggle('daily', granularity === 'day');
	const title = `${view === 'gank' ? 'Gank earnings' : 'Earnings'}${range.preset === 'month' ? ` in ${name}` : `, ${name}`}`;
	$('#earnTitle').textContent = title;
	let days = [];
	if (!problem) {
		const yappRows = new Map((data.yapp?.rows || []).map(row => [row.key, row]));
		const gankRows = new Map((data.gank?.rows || []).map(row => [row.key, row]));
		const keys = (data.yapp || data.gank).rows.map(row => row.key);
		days = keys.map(key => {
			const yr = wantY ? yappRows.get(key) : null;
			const gr = wantG ? gankRows.get(key) : null;
			if (view === 'yapp') return { key, total: yr?.total ?? 0, parts: yr?.parts ?? {} };
			if (view === 'gank') return { key, total: gr?.usd ?? 0, parts: prefixGank(gr?.parts), usd: true };
			const gankUsd = gr?.usd ?? 0;
			const gankUsdParts = gr && Object.keys(gr.parts).length ? gr.parts : (gankUsd ? { other: gankUsd } : {}); // a day without a split counts as Other
			const parts = { ...(yr?.parts ?? {}) };
			for (const [kind, amount] of Object.entries(gankUsdParts)) if (amount) parts[`gank-${kind}`] = amount * fx;
			return { key, total: (yr?.total ?? 0) + gankUsd * fx, parts, gankUsd, gankUsdParts };
		});
	}
	const peak = Math.max(0, ...days.map(day => day.total));
	chartDays = days;
	$('#earningsChart').setAttribute('role', peak ? 'img' : 'group');
	$('#earningsChart').setAttribute('aria-label', `${title}, by ${granularity}`);
	const barLabel = (day, i) => {
		if (granularity === 'month') return keyDate(`${day.key}-01`).toLocaleDateString([], { month: 'short', ...(day.key.endsWith('-01') || i === 0 ? { year: '2-digit' } : {}) });
		const date = keyDate(day.key);
		return date.getDate() === 1 || i === 0 ? date.toLocaleDateString([], { day: 'numeric', month: 'short' }) : String(date.getDate());
	};
	$('#earningsChart').innerHTML = problem
		? `<p class="empty"><b>${data ? 'No earnings to show yet' : 'Reading your earnings'}</b>${problem}${!wantY || yappReady ? '' : ' <button type="button" class="button small primary" data-step="login">Connect Yapp</button>'}</p>`
		: peak
			? days.map((day, i) => `<div class="bar-col" tabindex="0" data-i="${i}"><div class="bar-area">${day.total ? `<div class="bar-stack" style="height:${Math.max(2, (day.total / peak) * 100)}%">${sourceSegs(day)}</div>` : ''}</div><span class="bar-label">${barLabel(day, i)}</span></div>`).join('')
			: '<p class="empty"><b>No earnings in this period</b>Pick another period above.</p>';
}

// custom period: a month grid; the first click is the first day, the second the last day
let rangeDraft = { from: null, to: null };
let rangeView = new Date();
function renderRangeGrid() {
	const first = new Date(rangeView.getFullYear(), rangeView.getMonth(), 1);
	$('#rangeMonth').textContent = first.toLocaleDateString([], { month: 'long', year: 'numeric' });
	const start = new Date(first); start.setDate(1 - first.getDay());
	const today = dayKey(new Date());
	const cells = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => `<span class="cal-dow" aria-hidden="true">${day}</span>`);
	for (let i = 0; i < 42; i++) {
		const day = new Date(start); day.setDate(start.getDate() + i);
		const key = dayKey(day);
		const edge = key === rangeDraft.from || key === rangeDraft.to;
		const inside = rangeDraft.from && rangeDraft.to && key > rangeDraft.from && key < rangeDraft.to;
		const classes = ['cal-day', day.getMonth() !== first.getMonth() ? 'other' : '', key === today ? 'today' : '', edge ? 'selected' : '', inside ? 'in-range' : ''].filter(Boolean).join(' ');
		cells.push(`<button type="button" class="${classes}" data-range-day="${key}" aria-pressed="${edge}" aria-label="${escapeHtml(day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}" ${key > today ? 'disabled' : ''}>${day.getDate()}</button>`);
	}
	$('#rangeGrid').innerHTML = cells.join('');
	$('#rangeApply').disabled = !(rangeDraft.from && rangeDraft.to);
	$('#rangeHint').textContent = !rangeDraft.from ? 'Pick the first day.' : !rangeDraft.to ? 'Now pick the last day.' : `${shortDay(rangeDraft.from, true)} to ${shortDay(rangeDraft.to, true)}`;
}
function setRangePop(open) {
	$('#rangePop').hidden = !open;
	$('#rangeButton').setAttribute('aria-expanded', String(open));
	if (!open) return;
	const [from, to] = currentRange();
	rangeDraft = { from, to };
	rangeView = keyDate(to);
	renderRangeGrid();
	const button = $('#rangeButton').getBoundingClientRect();
	const pop = $('#rangePop');
	pop.style.width = `${Math.max(268, Math.min(300, button.width))}px`;
	pop.style.left = `${Math.min(Math.max(8, button.left), window.innerWidth - pop.offsetWidth - 8)}px`;
	pop.style.top = `${button.bottom + 6 + pop.offsetHeight <= window.innerHeight - 8 ? button.bottom + 6 : Math.max(8, button.top - 6 - pop.offsetHeight)}px`;
}
$('#rangePresets').addEventListener('click', event => {
	const button = event.target.closest('[data-range]');
	if (!button) return;
	range = { preset: button.dataset.range, from: null, to: null };
	saveRange(); setRangePop(false); syncRangeBar(); loadEarned();
});
$('#rangeButton').addEventListener('click', () => setRangePop($('#rangePop').hidden));
$('#rangePrev').addEventListener('click', () => { rangeView = new Date(rangeView.getFullYear(), rangeView.getMonth() - 1, 1); renderRangeGrid(); });
$('#rangeNext').addEventListener('click', () => { rangeView = new Date(rangeView.getFullYear(), rangeView.getMonth() + 1, 1); renderRangeGrid(); });
$('#rangeGrid').addEventListener('click', event => {
	const button = event.target.closest('[data-range-day]');
	if (!button) return;
	const key = button.dataset.rangeDay;
	if (!rangeDraft.from || rangeDraft.to) rangeDraft = { from: key, to: null };
	else rangeDraft = key < rangeDraft.from ? { from: key, to: rangeDraft.from } : { from: rangeDraft.from, to: key };
	renderRangeGrid();
});
$('#rangeApply').addEventListener('click', () => { range = { preset: 'custom', from: rangeDraft.from, to: rangeDraft.to }; saveRange(); setRangePop(false); syncRangeBar(); loadEarned(); });
$('#rangeCancel').addEventListener('click', () => { setRangePop(false); $('#rangeButton').focus(); });
$('#rangePop').addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); setRangePop(false); $('#rangeButton').focus(); } });
document.addEventListener('click', event => { if (!$('#rangePop').hidden && !event.composedPath().includes($('.range-custom-wrap'))) setRangePop(false); }); // composedPath: a clicked day is already re-rendered away, so closest() would miss
window.addEventListener('resize', () => setRangePop(false));

function renderHome() {
	syncRangeBar();
	loadEarned();
	renderMoney();

	// Library: newest posts first, with where each one is posted.
	const recent = [...library.items].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 12);
	const list = $('#homePerformance');
	const rows = recent.length ? fitSlice(list, recent, libraryHomeRow) : [];
	list.innerHTML = rows.length ? rows.map(libraryHomeRow).join('') : emptyBackup('No posts yet', 'Back up your Yapp or Gank posts to fill your library. ');
	$('#homeLibraryCount').textContent = rows.length ? `Newest ${rows.length} of ${library.items.length.toLocaleString('en-US')} posts` : '';

	const scheduled = queueItems.filter(item => item.state === 'scheduled').sort((a, b) => itemWhen(a).localeCompare(itemWhen(b)));
	const upcoming = [...scheduled, ...queueItems.filter(item => item.state === 'draft')];
	const next6 = $('#homeNext');
	next6.innerHTML = upcoming.length ? fitSlice(next6, upcoming, queueRow).map(item => queueRow(item)).join('') : '<p class="empty"><b>Nothing scheduled</b>Write a post and pick a time, and it shows up here.<button type="button" class="button small primary" data-new-post>Schedule a post</button></p>';
}

// Posts
const libraryPager = makePager({
	list: $('#libraryList'), range: $('#libraryRange'), prev: $('#libraryPrev'), next: $('#libraryNext'),
	row: item => libraryRow(item, 4),
	empty: () => {
		if (!library.items.length) return emptyBackup(library.legacy ? 'Your older backups have no details' : 'No backups yet', library.legacy ? `${library.legacy} older backups have no audience or sales. Back up again to fill the Library. ` : 'Back up your Yapp posts to see them here with their audience and sales. ');
		return '<p class="empty"><b>No posts match</b>Try a different search or filter.<button type="button" class="button small" data-clear-filters>Clear filters</button></p>';
	}
});
const libMatches = (item, filter) => filter === 'all' || (filter === 'removed' ? !!item.removed : filter === 'yapp-only' ? item.yapp && !item.gank : filter === 'gank-only' ? item.gank && !item.yapp : filter === 'review' ? item.needsReview : item.visibility === filter || item.gankAudience?.visibility === filter); // a post counts under either platform's audience
function filteredLibrary() {
	const query = $('#librarySearch').value.trim().toLowerCase();
	return library.items.filter(item => libMatches(item, libFilter) && (!query || `${item.title} ${item.heading} ${item.audience}`.toLowerCase().includes(query)));
}
function renderPosts(resetPage = false) {
	const shown = filteredLibrary();
	$('#libraryCount').textContent = shown.length;
	$('#libraryHint').textContent = library.legacy ? `${library.legacy} older backups have no details. Back up again to replace them.` : '';
	const search = $('#librarySearch').value.trim().toLowerCase();
	const matching = library.items.filter(item => !search || `${item.title} ${item.audience}`.toLowerCase().includes(search));
	$$('[data-count]').forEach(el => { el.textContent = el.dataset.count === 'all' ? matching.length : matching.filter(item => libMatches(item, el.dataset.count)).length; });
	const both = yappReady && gank.ready;
	// the special filters only show when they have something (the one you are on stays); the platform ones need both platforms connected
	for (const filter of ['yapp-only', 'gank-only', 'review', 'removed']) {
		const platformOnly = filter === 'yapp-only' || filter === 'gank-only';
		$(`[data-filter="${filter}"]`).hidden = (platformOnly && !both) || (libFilter !== filter && !library.items.some(item => libMatches(item, filter)));
	}
	const removed = library.items.filter(item => item.removed).length;
	$('#moveRemoved').hidden = !removed;
	$('#moveRemoved').textContent = `Move ${removed} removed post${removed === 1 ? '' : 's'} out`;
	libraryPager.set(shown, resetPage);
}
$('#moveRemoved').addEventListener('click', async () => {
	const count = library.items.filter(item => item.removed).length;
	if (!window.confirm(`Move ${count} post${count === 1 ? '' : 's'} you deleted on Yapp out of the library, into Content/removed? Nothing is deleted. Move the folder back into Content/posts to restore it.`)) return;
	try {
		const { moved } = await api('/api/library/move-removed', { method: 'POST' });
		await refreshLibrary();
		toast(`Moved ${moved} post${moved === 1 ? '' : 's'} to Content/removed.`);
	} catch (error) { toast(error.message, { error: true }); }
});

// Products: what the backup saved from Yapp's shop. The files behind a product are links (Google Drive), shown as a count.
let products = [];
const productRow = item => {
	const cover = item.thumbnail ? `<span class="thumb" aria-hidden="true"><img src="/media/products/${encodeURIComponent(item.dir)}/${encodeURIComponent(item.thumbnail)}" alt="" loading="lazy" decoding="async"></span>` : '<span class="thumb empty-thumb" aria-hidden="true"></span>';
	const price = item.salePrice === null ? '<span class="note">n/a</span>' : `${rp(item.salePrice)}${item.discount !== null ? `<br><s class="note">${rp(item.price)}</s>` : ''}`;
	const slots = item.limit ? `${item.slotsSold}/${item.limit}` : '-';
	const note = [item.status === 'active' ? '' : item.status, item.privateDescription, item.links.length ? `${item.links.length} link${item.links.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
	const title = item.url ? `<a class="mid" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${midTitle(item.title)}</a>` : `<span class="mid">${midTitle(item.title)}</span>`;
	return `<div class="row cols-5" title="${escapeHtml(item.title)}"><span class="cell-post">${cover}<span class="copy"><b>${title}</b><small title="${escapeHtml(note)}">${escapeHtml(note)}</small></span></span><span class="num">${price}</span><span class="num">${slots}</span><span class="num">${item.sales.toLocaleString('en-US')}</span><span class="num">${rp(item.revenue)}</span></div>`;
};
const productPager = makePager({
	list: $('#productList'), range: $('#productRange'), prev: $('#productPrev'), next: $('#productNext'),
	row: productRow,
	empty: () => products.length ? '<p class="empty"><b>No products match</b>Try a different search.</p>' : emptyBackup('No products yet', 'Back up your Yapp account to save your products here. ')
});
function renderProducts(resetPage = false) {
	const query = $('#productSearch').value.trim().toLowerCase();
	const shown = products.filter(item => !query || `${item.title} ${item.privateDescription}`.toLowerCase().includes(query));
	$('#productCount').textContent = shown.length;
	productPager.set(shown, resetPage);
}
$('#productSearch').addEventListener('input', () => renderProducts(true));

// Schedule
const queuePager = makePager({
	list: $('#queueList'), range: $('#queueRange'), prev: $('#queuePrev'), next: $('#queueNext'),
	row: queueRow,
	empty: () => selectedDay
		? '<p class="empty"><b>Nothing on this day</b>Pick another day, or show everything.<button type="button" class="button small" data-clear-day>Show all</button></p>'
		: '<p class="empty"><b>Nothing queued</b>Scheduled posts and drafts show up here.<button type="button" class="button small primary" data-new-post>New post</button></p>'
});
function renderSchedule(resetPage = false) {
	const first = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1);
	$('#calTitle').textContent = first.toLocaleDateString([], { month: 'long', year: 'numeric' });
	const counts = {};
	queueItems.forEach(item => { const when = itemWhen(item); if (when) { const key = dayKey(new Date(when)); counts[key] = (counts[key] || 0) + 1; } });
	const start = new Date(first); start.setDate(1 - first.getDay());
	const today = dayKey(new Date());
	const cells = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(name => `<span class="cal-dow" aria-hidden="true">${name}</span>`);
	for (let i = 0; i < 42; i++) {
		const day = new Date(start); day.setDate(start.getDate() + i);
		const key = dayKey(day);
		const count = counts[key] || 0;
		const classes = ['cal-day', day.getMonth() !== first.getMonth() ? 'other' : '', key === today ? 'today' : '', key === selectedDay ? 'selected' : ''].filter(Boolean).join(' ');
		const label = `${day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${count ? `, ${count} scheduled` : ''}`;
		cells.push(`<button type="button" class="${classes}" data-day="${key}" aria-pressed="${key === selectedDay}" aria-label="${escapeHtml(label)}">${day.getDate()}<span class="cal-marks">${'<i></i>'.repeat(Math.min(count, 3))}</span></button>`);
	}
	$('#calendar').innerHTML = cells.join('');
	const shown = selectedDay ? queueItems.filter(item => { const when = itemWhen(item); return when && dayKey(new Date(when)) === selectedDay; }) : queueItems;
	$('#queueCount').textContent = shown.length;
	$('#clearDay').hidden = !selectedDay;
	queuePager.set(shown, resetPage);
}

// Members
function renderGankMembers(append = false) {
	const summary = gank.summary;
	if (!append) $('#tierFetched').textContent = summary ? `Updated ${new Date(summary.fetchedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. ${summary.subscriptions.toLocaleString('en-US')} active subscriptions.` : '';
	const gankCards = summary?.tiers.length ? [...summary.tiers].sort((a, b) => (b.prices[0]?.usd || 0) - (a.prices[0]?.usd || 0)).map(tier => {
		const monthly = tier.prices.find(price => price.months === 1) || tier.prices[0];
		const others = tier.prices.filter(price => price !== monthly);
		const label = months => months === 1 ? 'a month' : `${months} months`;
		return `<article class="tier-card">${append ? '<span class="chip plain tier-platform">Gank</span>' : ''}<h3 title="${escapeHtml(tier.name)}">${escapeHtml(tier.name)}</h3><span class="tier-price">${monthly ? `${usd(monthly.usd)} for ${label(monthly.months)}` : 'No price set'}</span>${others.length ? `<div class="tier-prices">${others.map(price => `<span class="chip plain">${label(price.months)}, ${usd(price.usd)}</span>`).join('')}</div>` : ''}${tier.active ? '' : '<span class="chip warn">Not active</span>'}</article>`;
	}).join('') : `<p class="empty"><b>No Gank tiers yet</b>${gank.ready ? (gank.refreshing ? 'Reading your tiers from Gank…' : gank.error || 'Press Refresh tiers to read them.') : 'Connect Gank in Settings to see your tiers. '}${gank.ready ? '' : '<a class="button small primary" href="#settings">Connect Gank</a>'}</p>`;
	if (!append) $('#tierCards').innerHTML = gankCards;
	else if (summary?.tiers.length) $('#tierCards').insertAdjacentHTML('beforeend', gankCards);
}
function renderMembers() {
	const view = mode();
	if (view === 'gank') return renderGankMembers();
	const { details, fetchedAt } = tierInfo;
	$('#tierFetched').textContent = fetchedAt ? `Updated ${new Date(fetchedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : '';
	$('#tierCards').innerHTML = details.length ? details.map(tier => {
		const monthly = tier.prices.find(price => price.months === 1) || tier.prices[0];
		const others = tier.prices.filter(price => price !== monthly);
		return `<article class="tier-card">${view === 'both' ? '<span class="chip plain tier-platform">Yapp</span>' : ''}<h3 title="${escapeHtml(tier.name)}">${escapeHtml(tier.name)}</h3><span class="tier-price">${monthly ? `${rp(monthly.idr)} for ${monthly.months === 1 ? 'a month' : `${monthly.months} months`}` : 'No price set'}</span><div class="tier-stats"><div><b>${tier.activeMembers}</b><span>Active members</span></div><div><b>${tier.members}</b><span>All members</span></div></div><div><b>${rp(tier.sales)}</b> <span class="note">in sales</span></div>${others.length ? `<div class="tier-prices">${others.map(price => `<span class="chip plain">${price.months} months, ${rp(price.idr)}</span>`).join('')}</div>` : ''}</article>`;
	}).join('') : `<p class="empty"><b>No tiers yet</b>${yappReady ? 'Load your membership tiers from Yapp to see members and sales here. ' : 'Add your Yapp login, then load your membership tiers. '}${yappReady ? '<button type="button" class="button small primary js-refresh-tiers">Refresh tiers</button>' : '<a class="button small primary" href="#settings">Add login</a>'}</p>`;
	if (view === 'both') renderGankMembers(true);
}

// Settings and the sidebar
function renderSettings() {
	$('#gankChip').textContent = gank.ready ? 'Connected' : 'Needs login';
	$('#gankChip').className = `chip ${gank.ready ? 'good' : 'warn'}`;
	$('#gankRefresh').hidden = !gank.ready;
	$('#gankText').textContent = gank.ready
		? 'Gank is connected. Reconnect if it ever asks you to sign in again.'
		: "Sign in to Gank once. After that the app reads your tiers and earnings next to Yapp's.";	if (gank.error) say($('#gankMessage'), gank.error, true);
	$('#loginChip').textContent = yappReady ? 'Connected' : 'Needs login';
	$('#loginChip').className = `chip ${yappReady ? 'good' : 'warn'}`;
	$('#sessionText').textContent = yappReady
		? 'Yapp is connected. Reconnect if it ever asks you to sign in again.'
		: 'Sign in to Yapp once. After that the app loads your tiers, backs up your posts and posts for you.';
	$('#backupStart').disabled = !(yappReady || gank.ready) || backupRunning;
	$('#backupStart').title = yappReady ? '' : 'Connect Yapp first';
	$('#backupChip').textContent = `${library.items.length} backed up`;
	$('#backupChip').className = `chip ${library.items.length ? 'good' : 'plain'}`;
	$('#backupLegacy').hidden = !library.legacy;
	$('#backupLegacy').textContent = `${library.legacy} older backups have no audience or sales details. Run the backup again, then delete those older folders.`;
}
function renderChrome() {
	const chip = $('#sessionState');
	chip.textContent = yappReady ? 'Yapp ready' : 'Yapp needs login';
	chip.className = `chip ${yappReady ? 'good' : 'warn'}`;
	chip.setAttribute('aria-label', chip.textContent);
	const scheduled = queueItems.filter(item => item.state === 'scheduled').length;
	$('#navScheduleCount').hidden = !scheduled;
	$('#navScheduleCount').textContent = scheduled;
	$('#loginNote').hidden = yappReady;
}
function renderCurrent() {
	renderChrome();
	syncPlatformSwitch();
	const view = currentView();
	if (view === 'home') renderHome();
	else if (view === 'posts') renderPosts();
	else if (view === 'products') renderProducts();
	else if (view === 'schedule') renderSchedule();
	else if (view === 'members') renderMembers();
	else if (view === 'settings') renderSettings();
	if (view !== 'posts') libraryPager.render();
	if (view !== 'products') productPager.render();
	fitThumbs();
}

// Busy state: the buttons say what is happening and cannot be pressed twice.
function syncBusy() {
	const working = uploading || !!pendingRun;
	$('#postPreview').disabled = $('#postLive').disabled = working || serverRunning;
	$('#postLive').textContent = working ? 'Working…' : chosenWhen() === 'schedule' ? 'Schedule' : 'Publish';
	$('#postLive').setAttribute('aria-busy', String(working));
}
function resetForm() {
	$('#postCaption').value = '';
	$('#postFiles').value = '';
	draftName = null;
	renderCaptionCount();
	renderFiles();
}

// A result shows in the form while it is open, and as a toast when it is closed or the post has gone out.
let toastTimer;
function toast(text, { error = false, edit = false } = {}) {
	clearTimeout(toastTimer);
	$('#toastText').textContent = text;
	$('#toast').className = `toast${error ? ' error' : ''}`;
	$('#toastAction').hidden = !edit;
	$('#toast').hidden = false;
	if (!error) toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 7000);
}
function openComposer() {
	const dialog = $('#composerDialog');
	if (!dialog.open) dialog.showModal();
	renderChrome();
	fitThumbs();
	$('#postCaption').focus();
}
function finishRun(logs) {
	const run = pendingRun;
	pendingRun = null;
	const text = logs.join('\n');
	const exit = /post finished with exit code (\d+)/.exec(text);
	const ok = !!exit && exit[1] === '0';
	const sent = /yapp: (posted|scheduled)/.test(text);
	if (!run.live) {
		const message = ok ? 'Preview ran. Nothing was posted. Details are in Activity.' : 'The preview hit a problem. See Activity.';
		say($('#postMessage'), message, !ok);
		if (!$('#composerDialog').open) toast(message, { error: !ok, edit: true });
	} else if (ok && sent) {
		if (run.fromForm) resetForm();
		toast(run.schedule ? 'Scheduled. It is in the Queue now.' : 'Posted. It is in the Queue now.');
	} else {
		toast('Nothing was sent. See Activity for the reason.', { error: true, edit: run.fromForm });
	}
	syncBusy();
	refreshQueue();
}

// Tiers
// Tiers are a dropdown of check boxes, most expensive first; the button shows what is ticked.
function renderTierChips() {
	$('#tierList').innerHTML = sortTiers(tierNames).map(tier => `<label class="check-row"><input type="checkbox" value="${escapeHtml(tier)}" ${unticked.has(tier) ? '' : 'checked'}><span>${escapeHtml(tier)}</span></label>`).join('') || '<p class="note tier-empty">No tiers yet. Connect Yapp, then press Refresh.</p>';
	renderTierSummary();
}
function renderTierSummary() {
	const all = $$('#tierList input');
	const ticked = all.filter(input => input.checked).map(input => input.value);
	$('#tierValue').textContent = !all.length ? 'No tiers yet' : !ticked.length ? 'Pick at least one tier' : ticked.length === all.length ? `All tiers (${all.length})` : ticked.join(', ');
	$('#tierButton').classList.toggle('empty', !!all.length && !ticked.length);
}
function setTierMenu(open) {
	$('#tierList').hidden = !open;
	$('#tierButton').setAttribute('aria-expanded', String(open));
	if (open) ($('#tierList input') || $('#tierButton')).focus();
}
$('#tierButton').addEventListener('click', () => setTierMenu($('#tierList').hidden));
$('#tierList').addEventListener('keydown', event => {
	if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setTierMenu(false); $('#tierButton').focus(); }
});
document.addEventListener('click', event => { if (!$('#tierList').hidden && !event.target.closest('#tierBox .select')) setTierMenu(false); });
$('#composerDialog').addEventListener('cancel', event => { if (!$('#tierList').hidden || !$('#audienceMenu').hidden || !$('#whenPop').hidden) { event.preventDefault(); setTierMenu(false); setAudienceMenu(false); setWhenPop(false); } }); // Esc closes an open menu first
$('#tierList').addEventListener('change', () => {
	$$('#tierList input').forEach(input => (input.checked ? unticked.delete(input.value) : unticked.add(input.value)));
	writePrefs({ unticked: [...unticked] });
	clearInvalid($('#tierButton'));
	renderTierSummary();
});
async function refreshTiers() {
	const note = $('#tierNote');
	$$('.js-refresh-tiers').forEach(button => { button.disabled = true; });
	say(note, 'Reading your tiers from Yapp…');
	try {
		const { tiers } = await api('/api/post/tiers', { method: 'POST' });
		const message = `Loaded ${tiers.length} tier${tiers.length === 1 ? '' : 's'}.`;
		say(note, message);
		toast(message);
	} catch (error) { say(note, error.message, true); toast(error.message, { error: true }); }
	finally { $$('.js-refresh-tiers').forEach(button => { button.disabled = false; }); }
}

// Status
async function refresh() {
	try {
		const data = await (await fetch('/api/status', { cache: 'no-store' })).json();
		$('#connectionDot').className = 'dot online-dot';
		$('#connectionText').textContent = 'Online';
		$('#botState').textContent = data.running ? 'posting' : 'idle';
		const yapp = (data.posting || []).find(platform => platform.id === 'yapp') || {};
		const signature = JSON.stringify([yapp.ready, yapp.tiers, yapp.tierInfo, data.analytics, data.gank, data.rate]);
		if (signature !== refresh.signature) {
			refresh.signature = signature;
			yappReady = !!yapp.ready;
			analytics = data.analytics || analytics;
			gank = data.gank || gank;
			rate = data.rate || rate;
			tierNames = yapp.tiers || [];
			tierInfo = yapp.tierInfo || { fetchedAt: null, details: [] };
			renderTierChips();
			renderCurrent();
		}
		renderJobs(data);
		serverRunning = data.running;
		if (pendingRun && !data.running && (wasRunning || Date.now() - pendingRun.startedAt > 4000)) finishRun(data.logs);
		wasRunning = data.running;
		syncBusy();
		const combined = data.logs.join('\n');
		if (combined !== lastLog) { renderLog(data.logs); lastLog = combined; }
	} catch {
		$('#connectionDot').className = 'dot offline-dot';
		$('#connectionText').textContent = 'Server unavailable';
	}
}
$('#clearLog').addEventListener('click', () => { $('#log').innerHTML = '<p class="empty">Log cleared.</p>'; lastLog = ''; });
$('#exitButton').addEventListener('click', async () => { if (window.confirm('Stop the bot and close the dashboard?')) await fetch('/api/shutdown', { method: 'POST' }); });

// Composer
function showDetails() {
	const visibility = chosenVisibility();
	$('#tierBox').hidden = visibility !== 'members';
	$('#priceBox').hidden = visibility !== 'ppv';
	$('#whenBox').hidden = chosenWhen() !== 'schedule';
	syncComposerUi();
	syncBusy();
}
function describeAudience() {
	const visibility = chosenVisibility();
	if (visibility === 'public') return 'PUBLIC';
	if (visibility === 'ppv') return `pay-per-view at Rp${Number($('#postPrice').value).toLocaleString('en-US')}`;
	return `members-only (${$$('#tierList input:checked').map(input => input.value).join(', ')})`;
}
const describeWhen = () => chosenWhen() === 'schedule' ? ` for ${new Date($('#postWhen').value).toLocaleString()}` : ' now';
function clearInvalid(element) { element.removeAttribute('aria-invalid'); }
function fail(message, selector) {
	say($('#postMessage'), message, true);
	$$('[aria-invalid]').forEach(clearInvalid);
	if (selector) { const field = $(selector); field.setAttribute('aria-invalid', 'true'); field.focus(); }
}
function checkForm() {
	if (!$('#postCaption').value.trim()) return ['Write a caption first.', '#postCaption'];
	if (!yappReady) return ['Connect Yapp first. Use Connect Yapp above.', null];
	if (chosenVisibility() === 'members' && !$$('#tierList input:checked').length) return ['Pick at least one membership tier.', null];
	if (chosenVisibility() === 'ppv' && !(Number.isInteger(Number($('#postPrice').value)) && Number($('#postPrice').value) >= 1)) return ['Enter the price in whole rupiah.', '#postPrice'];
	if (chosenWhen() === 'schedule') {
		if (!$('#postWhen').value) return ['Pick the date and time to publish.', '#whenButton'];
		if (new Date($('#postWhen').value).getTime() < Date.now() + 5 * 60_000) return ['Pick a time at least 5 minutes from now.', '#whenButton'];
	}
	return null;
}
async function saveDraft() {
	if (draftName) return draftName;
	const tiers = $$('#tierList input:checked').map(input => input.value);
	const publishAt = chosenWhen() === 'schedule' ? new Date($('#postWhen').value).toISOString() : null;
	const { name } = await api('/api/post/draft', { method: 'POST', body: JSON.stringify({ caption: $('#postCaption').value, visibility: chosenVisibility(), tiers, price: Number($('#postPrice').value), publishAt }) });
	const files = [...$('#postFiles').files];
	for (const [index, file] of files.entries()) {
		say($('#postMessage'), `Uploading file ${index + 1} of ${files.length}...`);
		const stored = `${String(index + 1).padStart(2, '0')}-${file.name}`; // numbered so the order is kept
		await api(`/api/post/file?name=${encodeURIComponent(name)}&file=${encodeURIComponent(stored)}`, { method: 'PUT', body: file });
	}
	return (draftName = name);
}
async function startRun(name, live, schedule, fromForm) {
	await api('/api/post/publish', { method: 'POST', body: JSON.stringify({ name, live, to: ['yapp'] }) });
	pendingRun = { live, schedule, fromForm, startedAt: Date.now() };
}
async function submitPost(live) {
	const problem = checkForm();
	if (problem) return fail(...problem);
	if (live && !window.confirm(`${chosenWhen() === 'schedule' ? 'Schedule' : 'Post'} this ${describeAudience()} post on Yapp${describeWhen()}?`)) return;
	$$('[aria-invalid]').forEach(clearInvalid);
	uploading = true;
	syncBusy();
	try {
		const schedule = chosenWhen() === 'schedule';
		await startRun(await saveDraft(), live, schedule, true);
		if (live) {
			draftName = null;
			$('#composerDialog').close(); // the work continues in the background; the result arrives as a toast
			toast(schedule ? 'Scheduling on Yapp. This takes a minute.' : 'Posting to Yapp. This takes a minute.');
		} else say($('#postMessage'), 'Checking your post. Nothing will be posted.');
	} catch (error) { say($('#postMessage'), error.message, true); }
	finally { uploading = false; syncBusy(); }
}
function renderCaptionCount() { $('#captionCount').textContent = `${$('#postCaption').value.length.toLocaleString('en-US')} / 5,000`; }
function renderFiles() {
	const files = [...$('#postFiles').files];
	$('#fileCount').textContent = !files.length ? 'No files' : files.length <= 2 ? files.map(file => file.name).join(', ') : `${files.length} files`;
	$('#fileCount').title = files.map(file => file.name).join('\n');
	$('#clearFiles').hidden = !files.length;
	draftName = null;
	renderMedia(files);
}
// The space under the caption shows what will be posted: a drop area, or thumbnails you can remove one by one.
let thumbUrls = [];
function renderMedia(files) {
	thumbUrls.forEach(url => URL.revokeObjectURL(url));
	thumbUrls = files.map(file => URL.createObjectURL(file));
	$('#media').innerHTML = files.length
		? `<div class="thumbs">${files.map((file, index) => {
			const name = escapeHtml(file.name);
			const picture = file.type.startsWith('video/')
				? `<video src="${thumbUrls[index]}#t=0.1" muted playsinline preload="metadata" aria-label="Video ${name}"></video><span class="badge">Video</span>`
				: `<img src="${thumbUrls[index]}" alt="${name}">`;
			return `<figure class="thumb">${picture}<button type="button" class="thumb-remove" data-remove-file="${index}" aria-label="Remove ${name}" title="Remove ${name}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></figure>`;
		}).join('')}<span class="thumb more" hidden></span></div>`
		: '<div class="dropzone" tabindex="0" role="button" aria-label="Upload photos or videos"><span class="upload-badge"><span class="material-symbols-outlined" aria-hidden="true">upload</span></span><span class="upload-title">Upload media</span><span class="note">JPG, PNG, GIF, MP4 or MOV. Drag and drop, or click to choose.</span></div>';
	fitThumbs();
}
// Thumbnails never scroll either: hide the ones that do not fit and count them.
function fitThumbs() {
	const box = document.querySelector('#media .thumbs');
	if (!box) return;
	const thumbs = [...box.querySelectorAll('.thumb:not(.more)')];
	const more = box.querySelector('.more');
	thumbs.forEach(thumb => { thumb.hidden = false; });
	more.hidden = true;
	let hidden = 0;
	while (box.scrollHeight > box.clientHeight + 1 && hidden < thumbs.length) {
		thumbs[thumbs.length - 1 - hidden++].hidden = true;
		more.hidden = false;
		more.textContent = `+${hidden}`;
	}
}
$('#media').addEventListener('click', event => {
	if (event.target.closest('.dropzone')) return $('#postFiles').click();
	const button = event.target.closest('[data-remove-file]');
	if (!button) return;
	const kept = new DataTransfer();
	[...$('#postFiles').files].forEach((file, index) => { if (index !== Number(button.dataset.removeFile)) kept.items.add(file); });
	$('#postFiles').files = kept.files;
	renderFiles();
});
$('#postForm').addEventListener('input', event => { draftName = null; clearInvalid(event.target); });
$('#postCaption').addEventListener('input', renderCaptionCount);
$$('input[name="visibility"], input[name="when"]').forEach(radio => radio.addEventListener('change', () => { writePrefs({ visibility: chosenVisibility() }); showDetails(); }));
// Audience dropdown and schedule switch: they drive the (hidden) radios the rest of the form already reads.
const AUDIENCE_UI = { public: ['Public', 'public', 'Anyone on Yapp can see this post.'], members: ['Members only', 'favorite', 'Only the tiers you tick can see it.'], ppv: ['Pay per view', 'image', 'Fans unlock it with a one-time payment.'] };
function syncComposerUi() {
	const [label, icon, hint] = AUDIENCE_UI[chosenVisibility()];
	$('#audienceValue').textContent = label;
	$('#audienceHint').textContent = hint;
	$('#scheduleNote').hidden = chosenWhen() !== 'schedule';
	$('#audienceIcon').textContent = icon;
	$$('#audienceMenu [role="option"]').forEach(option => option.setAttribute('aria-selected', String(option.dataset.value === chosenVisibility())));
	$('#scheduleSwitch').checked = chosenWhen() === 'schedule';
}
function setAudienceMenu(open) {
	$('#audienceMenu').hidden = !open;
	$('#audienceButton').setAttribute('aria-expanded', String(open));
	if (open) ($('#audienceMenu [aria-selected="true"]') || $('#audienceMenu [role="option"]')).focus();
}
$('#audienceButton').addEventListener('click', () => setAudienceMenu($('#audienceMenu').hidden));
$('#audienceMenu').addEventListener('click', event => {
	const option = event.target.closest('[role="option"]');
	if (!option) return;
	const radio = document.querySelector(`input[name="visibility"][value="${option.dataset.value}"]`);
	radio.checked = true;
	radio.dispatchEvent(new Event('change', { bubbles: true }));
	setAudienceMenu(false);
	$('#audienceButton').focus();
});
$('#audienceMenu').addEventListener('keydown', event => {
	const options = $$('#audienceMenu [role="option"]');
	const at = options.indexOf(document.activeElement);
	if (event.key === 'ArrowDown') { event.preventDefault(); options[Math.min(options.length - 1, at + 1)].focus(); }
	else if (event.key === 'ArrowUp') { event.preventDefault(); options[Math.max(0, at - 1)].focus(); }
	else if (event.key === 'Escape') { event.stopPropagation(); setAudienceMenu(false); $('#audienceButton').focus(); }
});
document.addEventListener('click', event => { if (!$('#audienceMenu').hidden && !event.target.closest('.select')) setAudienceMenu(false); });
$('#scheduleSwitch').addEventListener('change', event => {
	const radio = document.querySelector(`input[name="when"][value="${event.target.checked ? 'schedule' : 'now'}"]`);
	radio.checked = true;
	radio.dispatchEvent(new Event('change', { bubbles: true }));
	if (event.target.checked) $('#whenButton').focus();
});
// Date and time picker for scheduling: a month grid and hour and minute dropdowns in the dashboard's own style. The value
// is kept in the hidden #postWhen as local "YYYY-MM-DDTHH:mm", which is what the rest of the form already reads.
const EARLIEST_MS = 10 * 60_000; // the earliest time you can pick is 10 minutes from now
const pad2 = number => String(number).padStart(2, '0');
const localValue = date => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
const earliest = () => { const date = new Date(Date.now() + EARLIEST_MS); date.setSeconds(0, 0); date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5); return date; };
let whenPicked = null; // Date or null
let whenView = new Date(); // any day of the month being shown
function setWhenPop(open) {
	$('#whenPop').hidden = !open;
	$('#whenButton').setAttribute('aria-expanded', String(open));
	if (!open) return;
	whenView = new Date((whenPicked || earliest()).getFullYear(), (whenPicked || earliest()).getMonth(), 1);
	renderWhen();
	// below the button when it fits in the window, otherwise above it
	const button = $('#whenButton').getBoundingClientRect();
	const pop = $('#whenPop');
	pop.style.width = `${Math.max(button.width, 268)}px`;
	pop.style.left = `${Math.min(Math.max(8, button.left), window.innerWidth - pop.offsetWidth - 8)}px`;
	const below = button.bottom + 6;
	pop.style.top = `${below + pop.offsetHeight <= window.innerHeight - 8 ? below : Math.max(8, button.top - 6 - pop.offsetHeight)}px`;
}
window.addEventListener('resize', () => setWhenPop(false));
function pickWhen(date) {
	const min = earliest();
	whenPicked = date < min ? min : date; // never earlier than allowed: it moves to the earliest time instead
	$('#postWhen').value = localValue(whenPicked);
	$('#whenValue').textContent = whenPicked.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
	$('#whenValue').classList.remove('placeholder');
	$('#whenButton').removeAttribute('aria-invalid');
	$('#postWhen').dispatchEvent(new Event('input', { bubbles: true })); // the draft is no longer what was saved
	renderWhen();
}
function renderWhen() {
	const min = earliest();
	const first = new Date(whenView.getFullYear(), whenView.getMonth(), 1);
	$('#whenMonth').textContent = first.toLocaleDateString([], { month: 'long', year: 'numeric' });
	const start = new Date(first); start.setDate(1 - first.getDay());
	const cells = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(name => `<span class="cal-dow" aria-hidden="true">${name}</span>`);
	for (let i = 0; i < 42; i++) {
		const day = new Date(start); day.setDate(start.getDate() + i);
		const endOfDay = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59);
		const classes = ['cal-day', day.getMonth() !== first.getMonth() ? 'other' : '', dayKey(day) === dayKey(new Date()) ? 'today' : '', whenPicked && dayKey(day) === dayKey(whenPicked) ? 'selected' : ''].filter(Boolean).join(' ');
		cells.push(`<button type="button" class="${classes}" data-when-day="${dayKey(day)}" aria-pressed="${!!whenPicked && dayKey(day) === dayKey(whenPicked)}" aria-label="${escapeHtml(day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}" ${endOfDay < min ? 'disabled' : ''}>${day.getDate()}</button>`);
	}
	$('#whenGrid').innerHTML = cells.join('');
	const at = whenPicked || min;
	$('#whenHour').innerHTML = Array.from({ length: 24 }, (_, hour) => `<option value="${hour}" ${hour === at.getHours() ? 'selected' : ''}>${pad2(hour)}</option>`).join('');
	$('#whenMinute').innerHTML = Array.from({ length: 12 }, (_, step) => `<option value="${step * 5}" ${step * 5 === Math.floor(at.getMinutes() / 5) * 5 ? 'selected' : ''}>${pad2(step * 5)}</option>`).join('');
}
const whenWith = (day, hour, minute) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
$('#whenButton').addEventListener('click', () => setWhenPop($('#whenPop').hidden));
$('#whenPrev').addEventListener('click', () => { whenView = new Date(whenView.getFullYear(), whenView.getMonth() - 1, 1); renderWhen(); });
$('#whenNext').addEventListener('click', () => { whenView = new Date(whenView.getFullYear(), whenView.getMonth() + 1, 1); renderWhen(); });
$('#whenGrid').addEventListener('click', event => {
	const button = event.target.closest('[data-when-day]');
	if (!button) return;
	const [year, month, day] = button.dataset.whenDay.split('-').map(Number);
	// the time of day stays as it was; the first pick starts at 09:00 (moved to the earliest time if that is too soon)
	pickWhen(whenWith(new Date(year, month - 1, day), whenPicked ? whenPicked.getHours() : 9, whenPicked ? whenPicked.getMinutes() : 0));
	whenView = new Date(whenPicked.getFullYear(), whenPicked.getMonth(), 1);
	renderWhen();
});
const pickTime = () => { const base = whenPicked || earliest(); pickWhen(whenWith(base, Number($('#whenHour').value), Number($('#whenMinute').value))); };
$('#whenHour').addEventListener('change', pickTime);
$('#whenMinute').addEventListener('change', pickTime);
$('#whenDone').addEventListener('click', () => { if (!whenPicked) pickTime(); setWhenPop(false); $('#whenButton').focus(); });
$('#whenPop').addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setWhenPop(false); $('#whenButton').focus(); } });
document.addEventListener('click', event => { if (!$('#whenPop').hidden && !event.target.closest('#whenBox')) setWhenPop(false); });
$('#postPrice').addEventListener('change', () => writePrefs({ price: $('#postPrice').value }));
$('#postFiles').addEventListener('change', renderFiles);
$('#media').addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.dropzone')) { event.preventDefault(); $('#postFiles').click(); } });
$('#clearFiles').addEventListener('click', () => { $('#postFiles').value = ''; renderFiles(); });
$('#postForm').addEventListener('submit', event => { event.preventDefault(); submitPost(true); });
$('#postPreview').addEventListener('click', () => submitPost(false));
$('#newPost').addEventListener('click', openComposer);
$('#closeComposer').addEventListener('click', () => $('#composerDialog').close());
$('#loginFromComposer').addEventListener('click', event => { event.preventDefault(); $('#composerDialog').close(); connectYapp(); });
$('#composerDialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); }); // click on the backdrop
$('#toastClose').addEventListener('click', () => { $('#toast').hidden = true; });
$('#toastAction').addEventListener('click', () => { $('#toast').hidden = true; openComposer(); });
// N opens a new post, unless you are typing somewhere.
document.addEventListener('keydown', event => {
	if (event.key.toLowerCase() !== 'n' || event.ctrlKey || event.metaKey || event.altKey || $('#composerDialog').open) return;
	if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
	event.preventDefault();
	openComposer();
});

// Drop photos and videos on the open form, or anywhere on the page to open it with them.
const composer = $('#composerDialog');
const hasFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');
function addFiles(list) {
	const dropped = [...list].filter(file => file.type.startsWith('image/') || file.type.startsWith('video/'));
	const skipped = list.length - dropped.length;
	const all = new DataTransfer();
	[...$('#postFiles').files, ...dropped].forEach(file => all.items.add(file));
	$('#postFiles').files = all.files;
	renderFiles();
	if (skipped) say($('#postMessage'), `${skipped} file${skipped === 1 ? ' was' : 's were'} skipped. Only photos and videos can be added.`, true);
}
composer.addEventListener('dragover', event => { if (hasFiles(event)) { event.preventDefault(); composer.classList.add('dropping'); } });
composer.addEventListener('dragleave', event => { if (!composer.contains(event.relatedTarget)) composer.classList.remove('dropping'); });
composer.addEventListener('drop', event => {
	if (!hasFiles(event)) return;
	event.preventDefault();
	composer.classList.remove('dropping');
	addFiles(event.dataTransfer.files);
});
document.addEventListener('dragover', event => { if (!composer.open && hasFiles(event)) event.preventDefault(); });
document.addEventListener('drop', event => {
	if (composer.open || !hasFiles(event)) return;
	event.preventDefault();
	openComposer();
	addFiles(event.dataTransfer.files);
});
window.addEventListener('beforeunload', event => { if ($('#postCaption').value.trim() && !pendingRun) { event.preventDefault(); event.returnValue = ''; } });

// Theme: follows the system until you press the toggle; the choice is remembered in this browser.
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (document.documentElement.dataset.theme || (systemDark.matches ? 'dark' : 'light')) === 'dark';
function syncThemeButton() {
	const dark = isDark();
	$('#themeIcon').textContent = dark ? 'light_mode' : 'dark_mode';
	$('#themeToggle').setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
	$('#themeToggle').title = dark ? 'Switch to light mode' : 'Switch to dark mode';
}
// Menu button (narrow screens): opens the sidebar as a drawer; a link, the page behind it or Escape closes it
const sidebar = document.getElementById('sidebar');
const menuButton = document.getElementById('menuButton');
const setMenu = open => {
	sidebar.classList.toggle('open', open);
	menuButton.setAttribute('aria-expanded', String(open));
	menuButton.firstElementChild.textContent = open ? 'close' : 'menu';
};
menuButton.addEventListener('click', () => setMenu(!sidebar.classList.contains('open')));
document.addEventListener('click', event => { if (!sidebar.contains(event.target) || event.target.closest('.nav-link')) setMenu(false); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') setMenu(false); });
$('#themeToggle').addEventListener('click', () => {
	const next = isDark() ? 'light' : 'dark';
	document.documentElement.dataset.theme = next;
	try { localStorage.setItem('theme', next); } catch { /* the choice just lasts until reload */ }
	syncThemeButton();
});
systemDark.addEventListener('change', syncThemeButton);
syncThemeButton();

// Connect Yapp and back up, both run by the server; the status poll (every second) reports their progress.
let backupRunning = false;
let lastLogin = 'idle';
let lastGankLogin = 'idle';
let lastBackup = 'idle';
async function connectYapp() {
	try { await api('/api/session/login', { method: 'POST' }); location.hash = '#settings'; }
	catch (error) { toast(error.message, { error: true }); }
}
async function startBackupNow() {
	try { await api('/api/backup/start', { method: 'POST' }); location.hash = '#settings'; }
	catch (error) { toast(error.message, { error: true }); }
}
function renderJobs(data) {
	const login = data.login || { state: 'idle', message: '' };
	const waiting = login.state === 'waiting';
	$('#connectYapp').disabled = waiting;
	$('#connectYapp').textContent = waiting ? 'Waiting for you to sign in…' : yappReady ? 'Reconnect Yapp' : 'Connect Yapp';
	$('#connectCancel').hidden = !waiting;
	const gl = data.gankLogin || { state: 'idle', message: '' };
	const gankWaiting = gl.state === 'waiting';
	$('#connectGank').disabled = gankWaiting;
	$('#connectGank').textContent = gankWaiting ? 'Waiting for you to sign in…' : gank.ready ? 'Reconnect Gank' : 'Connect Gank';
	$('#gankCancel').hidden = !gankWaiting;
	if (gankWaiting || gl.state === 'error') say($('#gankMessage'), gl.message, gl.state === 'error');
	else if (gl.state === 'done' && lastGankLogin === 'waiting') { say($('#gankMessage'), 'Connected. Reading your tiers and earnings.'); toast('Gank connected'); }
	else if (gl.state === 'idle' && lastGankLogin === 'waiting') say($('#gankMessage'), '');
	lastGankLogin = gl.state;
	if (waiting || login.state === 'error') say($('#sessionMessage'), login.message, login.state === 'error');
	else if (login.state === 'done' && lastLogin === 'waiting') { say($('#sessionMessage'), 'Connected. Loading your tiers.'); toast('Yapp connected'); }
	else if (login.state === 'idle' && lastLogin === 'waiting') say($('#sessionMessage'), '');
	lastLogin = login.state;

	const backup = data.backup || { state: 'idle', message: '', lastRun: null };
	backupRunning = backup.state === 'running';
	$('#backupStart').disabled = backupRunning || !(yappReady || gank.ready);
	$('#backupStart').textContent = backupRunning ? 'Backing up…' : 'Back up now';
	$('#backupStop').hidden = !backupRunning;
	const last = backup.lastRun ? `Last backup ${new Date(backup.lastRun).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
	say($('#backupStatus'), backupRunning ? `${backup.message}${backup.total ? ` (${backup.added} new, ${backup.skipped} already saved)` : ''}` : backup.state === 'idle' ? last : `${backup.message} ${last}`.trim(), backup.state === 'error');
	if (lastBackup === 'running' && !backupRunning) { refreshLibrary(); refreshProducts(); toast(backup.message, { error: backup.state === 'error' }); }
	lastBackup = backup.state;
}
$('#earningsRefresh').addEventListener('click', () => api('/api/analytics/refresh', { method: 'POST' }).then(() => loadEarned(true)).catch(error => toast(error.message, { error: true })));
$('#connectYapp').addEventListener('click', connectYapp);
$('#connectGank').addEventListener('click', () => api('/api/session/gank/login', { method: 'POST' }).catch(error => toast(error.message, { error: true })));
$('#gankCancel').addEventListener('click', () => api('/api/session/gank/login/cancel', { method: 'POST' }).catch(() => undefined));
$('#connectCancel').addEventListener('click', () => api('/api/session/login/cancel', { method: 'POST' }).catch(() => undefined));
$('#backupStart').addEventListener('click', startBackupNow);
$('#backupStop').addEventListener('click', () => api('/api/backup/stop', { method: 'POST' }).catch(() => undefined));

// Platform switch (Home and Members), Gank refresh and Gank session upload
function syncPlatformSwitch() {
	const view = currentView();
	$('#platformSwitch').hidden = view !== 'home' && view !== 'members';
	const on = { yapp: mode() !== 'gank', gank: mode() !== 'yapp' };
	$$('#platformSwitch button').forEach(button => {
		const name = button.dataset.platform;
		button.setAttribute('aria-pressed', String(on[name]));
		button.classList.toggle('unavailable', name === 'gank' && !gank.ready);
		button.title = name === 'gank' && !gank.ready ? 'Connect Gank in Settings to show it here' : on[name] ? `Hide ${name === 'yapp' ? 'Yapp' : 'Gank'}` : `Show ${name === 'yapp' ? 'Yapp' : 'Gank'}`;
	});
}
$('#platformSwitch').addEventListener('click', event => {
	const button = event.target.closest('[data-platform]');
	if (!button) return;
	const name = button.dataset.platform;
	if (name === 'gank' && !gank.ready) { location.hash = '#settings'; return; }
	const next = { yapp: mode() !== 'gank', gank: mode() !== 'yapp' };
	next[name] = !next[name];
	if (!next.yapp && !next.gank) return; // at least one stays on
	shown = next;
	try { localStorage.setItem('shown', JSON.stringify(shown)); } catch { /* the choice just lasts until reload */ }
	renderCurrent();
});
const refreshGank = () => api('/api/gank/refresh', { method: 'POST' }).then(() => toast('Reading Gank…')).catch(error => toast(error.message, { error: true }));
$('#tierRefreshPage').addEventListener('click', () => { const m = mode(); if (m !== 'gank') refreshTiers(); if (m !== 'yapp') refreshGank(); });
$('#gankRefresh').addEventListener('click', refreshGank);
$('#gankCopy').addEventListener('click', async () => {
	try { await navigator.clipboard.writeText(await loadScript('/gank-session-export.js')); say($('#gankMessage'), 'Copied. Run it in the console on ganknow.com while signed in.'); }
	catch { say($('#gankMessage'), 'Could not copy. Open /gank-session-export.js and copy it by hand.', true); }
});
$('#gankFile').addEventListener('change', async event => {
	const file = event.target.files[0];
	if (!file) return;
	try { await api('/api/session/gank', { method: 'PUT', body: await file.text() }); say($('#gankMessage'), 'Gank login saved. Reading your tiers and earnings.'); }
	catch (error) { say($('#gankMessage'), error.message, true); }
	event.target.value = '';
});

// Fallbacks for signing in with Google and backing up from your own browser
$('#sessionCopy').addEventListener('click', async () => {
	const note = $('#sessionMessage');
	try { await navigator.clipboard.writeText(await loadScript('/yapp-session-export.js')); say(note, 'Copied. Run it in the console on creators.yapp.ink/feeds.'); }
	catch { say(note, 'Could not copy. Open /yapp-session-export.js and copy it by hand.', true); }
});
$('#sessionFile').addEventListener('change', async event => {
	const file = event.target.files[0];
	if (!file) return;
	try { await api('/api/session/yapp', { method: 'PUT', body: await file.text() }); say($('#sessionMessage'), 'Session saved. Loading your tiers.'); }
	catch (error) { say($('#sessionMessage'), error.message, true); }
	event.target.value = '';
});
$('#yappCopy').addEventListener('click', async () => {
	const button = $('#yappCopy');
	try { await navigator.clipboard.writeText(await loadScript('/yapp-scraper.js')); button.textContent = 'Copied'; }
	catch { button.textContent = 'Copy failed'; }
	setTimeout(() => { button.textContent = 'Copy backup script'; }, 2500);
});
$('#yappBookmarklet').addEventListener('click', event => event.preventDefault());
// Full-line comments are dropped and lines joined, since some browsers flatten newlines in bookmarklets.
loadScript('/yapp-scraper.js').then(script => { $('#yappBookmarklet').href = 'javascript:' + encodeURIComponent(script.split('\n').filter(line => !/^\s*\/\//.test(line)).map(line => line.trim()).join(' ')); });

// Queue and library data
async function refreshQueue() {
	try { queueItems = (await api('/api/queue')).items; renderCurrent(); } catch { /* the status poll shows when the server is down */ }
}
async function refreshProducts() {
	try { products = (await api('/api/products')).items; renderCurrent(); } catch { /* the status poll shows when the server is down */ }
}
async function refreshLibrary() {
	try { library = await api('/api/library'); renderCurrent(); } catch { /* the status poll shows when the server is down */ }
}

// Clicks inside the views
document.addEventListener('click', async event => {
	const target = event.target.closest('[data-step], [data-new-post], [data-clear-filters], [data-clear-day], [data-day], [data-post], [data-remove], .js-refresh-tiers, .filter');
	if (!target) return;
	if (target.dataset.step) return runSetupStep(target.dataset.step);
	if ('newPost' in target.dataset) return openComposer();
	if ('clearFilters' in target.dataset) { libFilter = 'all'; $('#librarySearch').value = ''; $$('.filter').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === 'all'))); return renderPosts(true); }
	if ('clearDay' in target.dataset) { selectedDay = null; return renderSchedule(true); }
	if (target.dataset.day) { selectedDay = selectedDay === target.dataset.day ? null : target.dataset.day; return renderSchedule(true); }
	if (target.classList.contains('js-refresh-tiers')) return refreshTiers();
	if (target.classList.contains('filter')) { libFilter = target.dataset.filter; $$('.filter').forEach(button => button.setAttribute('aria-pressed', String(button === target))); return renderPosts(true); }
	const item = queueItems.find(entry => entry.name === (target.dataset.post || target.dataset.remove));
	if (!item) return;
	if (target.dataset.remove) {
		if (!window.confirm('Delete this post from the Outbox? Nothing on Yapp is touched.')) return;
		try { await api('/api/queue/remove', { method: 'POST', body: JSON.stringify({ name: item.name }) }); } catch (error) { window.alert(error.message); }
		return refreshQueue();
	}
	if (item.publishAt && new Date(item.publishAt).getTime() < Date.now() + 5 * 60_000) return window.alert('The time set for this draft has passed. Remove it and write the post again.');
	if (pendingRun || serverRunning) return window.alert('Another job is running. Try again when it finishes.');
	const schedule = !!item.publishAt;
	if (!window.confirm(`${schedule ? 'Schedule' : 'Post'} this ${item.audience} draft on Yapp${schedule ? ` for ${new Date(item.publishAt).toLocaleString()}` : ' now'}?`)) return;
	try { await startRun(item.name, true, schedule, false); toast('Sending the draft to Yapp. This takes a minute.'); syncBusy(); } catch (error) { window.alert(error.message); }
});
$('#librarySearch').addEventListener('input', () => renderPosts(true));
$('#calPrev').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderSchedule(); });
$('#calNext').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderSchedule(); });
$('#calToday').addEventListener('click', () => { const now = new Date(); calMonth = new Date(now.getFullYear(), now.getMonth(), 1); selectedDay = dayKey(now); renderSchedule(true); });
$('#clearDay').addEventListener('click', () => { selectedDay = null; renderSchedule(true); });
let resizeFrame = 0;
new ResizeObserver(() => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(renderCurrent); }).observe($('.views'));

// Start: restore the last audience, price and tier choices.
const prefs = readPrefs();
(prefs.unticked || []).forEach(tier => unticked.add(tier));
if (prefs.visibility) { const radio = document.querySelector(`input[name="visibility"][value="${prefs.visibility}"]`); if (radio) radio.checked = true; }
if (prefs.price) $('#postPrice').value = prefs.price;
showDetails();
renderCaptionCount();
renderFiles();
show();
refresh(); setInterval(refresh, 1000);
refreshQueue(); setInterval(refreshQueue, 10000);
refreshLibrary(); setInterval(refreshLibrary, 15000);
refreshProducts(); setInterval(refreshProducts, 15000);
