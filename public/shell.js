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
const slotOf = item => Object.values(item.platforms).map(record => record.scheduledFor).find(Boolean); // the first platform may not be the scheduled one
const unconfirmed = item => Object.values(item.platforms).some(record => record.pending);
const itemWhen = item => item.state === 'scheduled' ? slotOf(item) : item.state === 'draft' ? item.publishAt : null;
const when = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const queueRow = item => {
	const record = Object.values(item.platforms).find(entry => !entry.pending);
	const time = item.state === 'scheduled' ? when(slotOf(item))
		: item.state === 'posted' ? when(record.at)
		: unconfirmed(item) ? 'a send was not confirmed, check the platform'
		: item.publishAt ? `wanted ${when(item.publishAt)}, not scheduled yet` : 'not sent';
	const name = escapeHtml(item.name);
	const actions = item.state === 'scheduled' ? '' : `<span class="actions">${item.state === 'draft' && !unconfirmed(item) ? `<button class="link-button" type="button" data-post="${name}" title="Send this draft to the platforms picked in the composer">Post</button>` : ''}<button class="link-button" type="button" data-remove="${name}" title="Delete this post from the Outbox">Remove</button></span>`;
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
	return `<span class="chip ${tone}"${compact ? ` title="${full}"` : ''}>${compact ? `${platform} · ${SHORT_AUDIENCE[visibility] || label}` : full}</span>`;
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
	const post = `<span class="cell-post">${thumb(item)}<span class="copy"><b class="mid">${midTitle(item.heading)}</b><small class="meta">${audience}${tiers}${note ? `<span class="meta-text">${escapeHtml(note)}</span>` : ''}</small></span></span>`;
	const date = `<span class="when">${item.createdAt ? shortDate.format(new Date(item.createdAt)) : ''}</span>`;
	return `<div class="row cols-${cols}" tabindex="0" role="button" data-post-dir="${escapeHtml(item.dir)}">${post}${cols === 4 ? date : ''}<span class="num">${sales}</span><span class="num">${revenue}</span></div>`;
};
// Library rows: where each post lives. Add a platform here when its publisher exists; a post not on it shows a dashed "not on" chip.
const PLATFORMS = ['Yapp', 'Gank', 'Patreon'];
// which platforms get a chip: Yapp (unless only Gank is connected), Gank once connected, Patreon once the Patreon login is saved
const platformShown = name => name === 'Yapp' ? yappReady || !gank.ready : name === 'Gank' ? gank.ready : patreonOnView();
// Thumbnail of a post: its first image, or a still frame of its first video. Empty box when it has no media.
const thumb = item => {
	if (!item.cover) return '<span class="thumb empty-thumb" aria-hidden="true"></span>';
	const src = `/media/${encodeURIComponent(item.dir)}/${encodeURIComponent(item.cover)}`;
	const small = `${src}?w=112`; // a 112px copy for the 44px box
	return /\.(mp4|mov|m4v|mpg|webm)$/i.test(item.cover)
		? `<span class="thumb is-video" aria-hidden="true"><img src="${small}" alt="" loading="lazy" decoding="async"></span>` // a still, not the video itself
		: `<span class="thumb" aria-hidden="true"><img src="${small}" alt="" loading="lazy" decoding="async"></span>`;
};
// the narrow Home rows leave the year out for this year's posts ("Nov 16"); older posts keep it
const homeDate = date => date.getFullYear() === new Date().getFullYear() ? date.toLocaleDateString([], { month: 'short', day: 'numeric' }) : shortDate.format(date);
const libraryHomeRow = item => {
	const [label, tone] = AUDIENCE[item.visibility] || ['Unknown', 'plain'];
	// one chip per connected platform: solid when the post is live there, dashed when it is not (or was deleted there)
	const live = { Yapp: item.type === 'published' && item.yapp, Gank: item.gank, Patreon: item.patreon };
	const shown = PLATFORMS.filter(platformShown);
	const where = shown.map(name => { const title = live[name] ? `On ${name}` : name === 'Yapp' && item.removed ? `Deleted on ${name}. Your backup still has it.` : `Not on ${name}`; return `<span class="plat ${live[name] ? 'on' : 'off'}" role="img" aria-label="${title}" title="${title}">${name[0]}</span>`; }).join('');
	return `<div class="row cols-2" tabindex="0" role="button" data-post-dir="${escapeHtml(item.dir)}"><span class="cell-post">${thumb(item)}<span class="copy"><b class="mid">${midTitle(item.heading, 34)}</b><small>${audienceChips(item, true)} ${item.createdAt ? homeDate(new Date(item.createdAt)) : ''}</small></span></span><span class="where">${where}</span></div>`;
};
const emptyBackup =(headline, text) => `<p class="empty"><b>${headline}</b>${text}<a class="button small primary" href="#settings">Set up backup</a></p>`;

function runSetupStep(id) {
	if (id === 'post') return openComposer();
	if (id === 'login') return connectYapp();
	if (id === 'tiers' && yappReady) return refreshTiers();
	if (id === 'backup' && yappReady) return startBackupNow();
	location.hash = '#settings';
}
// Post preview: click a post in the Library or Posts to see it laid out like a post: date and platforms, the title, the text, the pictures
// in a gallery, then who can see it and what it earned.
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
		item.sales === null ? '' : `${item.sales.toLocaleString('en-US')} sale${item.sales === 1 ? '' : 's'}`,
		item.revenue === null ? '' : `${rp(item.revenue)} earned`
	].filter(Boolean).map(text => `<span>${escapeHtml(text)}</span>`).join('');
	const notices = `${item.differs.length ? `<p class="notice-line">The same post on Gank was uploaded differently: ${escapeHtml(item.differs.join('; '))}. What Gank has extra is saved next to it as gank-media.</p>` : ''}${item.needsReview ? '<p class="notice-line">This Gank post could be one of several saved posts, so it is saved on its own until you check.</p>' : ''}${item.removed ? `<p class="notice-line">Deleted on Yapp on ${escapeHtml(new Date(item.removed).toLocaleDateString([], { dateStyle: 'long' }))}. This copy is only in your backup.</p>` : ''}`;
	$('#postDialogTitle').textContent = item.heading;
	$('#postFolder').dataset.openDir = dir;
	const creator = patreon.summary?.campaign; // the name and picture come from the Patreon page; without Patreon the row is just the date
	$('#postAuthor').textContent = creator?.name || '';
	$('#postAvatar').hidden = !creator?.name;
	$('#postAvatar').innerHTML = creator?.avatarUrl ? `<img src="${escapeHtml(creator.avatarUrl)}" alt="" referrerpolicy="no-referrer">` : escapeHtml((creator?.name || '').slice(0, 1).toUpperCase());
	$('#postDate').textContent = [item.createdAt ? new Date(item.createdAt).toLocaleDateString([], { dateStyle: 'long' }) : '', item.type === 'published' ? '' : item.type].filter(Boolean).join(' · ');
	$('#postWhere').innerHTML = [['Yapp', item.yapp], ['Gank', item.gank], ['Patreon', item.patreon]].filter(([, on]) => on).map(([name]) => `<span class="chip plain">${name}</span>`).join('');
	body.innerHTML = `${notices}<p class="post-caption note">Loading…</p><div class="post-media"></div><footer class="post-foot"><div class="post-audience">${audience}</div>${stats ? `<p class="post-meta">${stats}</p>` : ''}</footer>`;
	if (!dialog.open) dialog.showModal();
	try {
		const post = await api(`/api/library/post?dir=${encodeURIComponent(dir)}`);
		if (!dialog.open || $('#postDialogTitle').textContent !== item.heading) return; // closed or replaced while loading
		const caption = body.querySelector('.post-caption');
		// Yapp keeps one text, "<title> - <text>"; like Gank, the title is shown once above and only the text below it
		const whole = (post.caption || '').trim();
		const heading = item.heading.trim();
		const text = whole.toLowerCase().startsWith(heading.toLowerCase()) ? whole.slice(heading.length).replace(/^[\s\-–—:;,.!?|·]+/, '').trim() : whole;
		caption.hidden = !text; // a post that is only a title has no text
		caption.textContent = text;
		caption.classList.remove('note');
		const slides = post.files.map(file => {
			const src = `/media/${encodeURIComponent(dir)}/${encodeURIComponent(file)}`;
			return `<figure class="post-slide">${/\.(mp4|mov|webm)$/i.test(file) ? `<video src="${src}?preview=1" poster="${src}?w=1200" controls preload="none" playsinline></video>` : `<img src="${src}?w=1200" alt="" decoding="async">`}</figure>`; // a 1200px copy: sharp at this size, and a fraction of the file
		});
		body.querySelector('.post-media').innerHTML = slides.length ? `<div class="post-gallery"><div class="post-strip">${slides.join('')}</div>${slides.length > 1 ? `<button type="button" class="gal-btn prev" data-gal="-1" aria-label="Previous picture"><span class="material-symbols-outlined" aria-hidden="true">chevron_left</span></button><button type="button" class="gal-btn next" data-gal="1" aria-label="Next picture"><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></button><span class="gal-count" aria-live="polite">1 / ${slides.length}</span>` : ''}</div>` : '';
	} catch (error) {
		body.querySelector('.post-caption').textContent = error.message;
	}
}
// the gallery: the arrows and the arrow keys move one picture, and the counter follows however it was scrolled
const galleryStep = (gallery, direction) => {
	const strip = gallery.querySelector('.post-strip');
	const index = Math.min(strip.children.length - 1, Math.max(0, Math.round(strip.scrollLeft / strip.clientWidth) + direction));
	strip.scrollTo({ left: index * strip.clientWidth, behavior: 'smooth' });
	gallery.querySelector('.gal-count').textContent = `${index + 1} / ${strip.children.length}`; // at once, without waiting for the scroll events
};
$('#postDialogBody').addEventListener('click', event => { const button = event.target.closest('[data-gal]'); if (button) galleryStep(button.closest('.post-gallery'), Number(button.dataset.gal)); });
$('#postDialogBody').addEventListener('scroll', event => {
	const strip = event.target.closest?.('.post-strip');
	const count = strip?.parentElement.querySelector('.gal-count');
	if (count) count.textContent = `${Math.round(strip.scrollLeft / strip.clientWidth) + 1} / ${strip.children.length}`;
}, true);
$('#postDialog').addEventListener('keydown', event => {
	const gallery = $('#postDialogBody .post-gallery');
	if (gallery && gallery.querySelector('.gal-btn') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.target.closest('video')) { event.preventDefault(); galleryStep(gallery, event.key === 'ArrowRight' ? 1 : -1); }
});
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
const PATREON_SOURCES = [['patreon-membership', 'Memberships']]; // Patreon's API only gives membership charges (an estimate, see fetchPatreonEarnings)
const ALL_SOURCES = [...EARN_SOURCES, ...GANK_SOURCES, ...PATREON_SOURCES];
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
	if (day.usd) { const rows = [...GANK_SOURCES, ...PATREON_SOURCES].filter(([kind]) => day.parts[kind] > 0).map(([kind, label]) => `<div class="tip-row"><span class="seg-key seg-${kind}">${label}</span><b>${usd(day.parts[kind])}</b></div>`).join(''); chartTip.innerHTML = `<div class="tip-title">${escapeHtml(tipTitle(day))}</div>${day.total ? `${rows}<div class="tip-row tip-total"><span>Total</span><b>${usd(day.total)}</b></div>` : '<div class="tip-row"><span>No earnings</span></div>'}`; return placeChartTip(bar); }
	const yappRows = EARN_SOURCES.filter(([kind]) => day.parts[kind]).map(([kind, label]) => `<div class="tip-row"><span class="seg-key seg-${kind}">${label}</span><b>${rp(day.parts[kind])}</b></div>`).join('');
	const gankRows = day.gankUsdParts ? GANK_SOURCES.filter(([kind]) => day.parts[kind]).map(([kind, label]) => `<div class="tip-row"><span class="seg-key seg-${kind}">${label}</span><b>${usd(day.gankUsdParts[kind.slice(5)])} ≈ ${rp(day.parts[kind])}</b></div>`).join('') : '';
	const group = (title, html) => html ? `<div class="tip-group">${title}</div>${html}` : '';
	const patreonRows = day.patreonUsd ? `<div class="tip-row"><span class="seg-key seg-patreon-membership">Memberships</span><b>${usd(day.patreonUsd)} ≈ ${rp(day.parts['patreon-membership'])}</b></div>` : '';
	const rows = day.gankUsdParts ? group('Yapp', yappRows) + group('Gank', gankRows) + group('Patreon', patreonRows) : yappRows + (patreonRows ? group('Patreon', patreonRows) : '');
	chartTip.innerHTML = `<div class="tip-title">${escapeHtml(tipTitle(day))}</div>${rows ? `${rows}<div class="tip-row tip-total"><span>Total${day.gankUsd || day.patreonUsd ? ' (estimate)' : ''}</span><b>${rp(day.total)}</b></div>` : '<div class="tip-row"><span>No earnings</span></div>'}`;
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

// Hints: every title="..." in the page shows in the same kind of card as the chart's, not the browser's plain box. The text moves into
// data-tip when the pointer or the keyboard reaches the element (an icon with no other name keeps it as its aria-label), so the
// browser's own tooltip never appears and anything that sets a title later is picked up the same way.
const uiTip = document.createElement('div');
uiTip.className = 'chart-tip ui-tip';
uiTip.setAttribute('role', 'tooltip');
uiTip.setAttribute('popover', 'manual'); // the top layer, so a hint over the composer or the post view is not hidden behind it
document.body.appendChild(uiTip);
let tipFor = null;
let tipTimer;
// A hint that only repeats the text the element already shows is not needed, unless that text is cut off (checked at hover time,
// so it follows the window size).
function repeatsVisibleText(el, tip) {
	const shown = el.textContent.replace(/\s+/g, ' ').trim();
	if (!shown || shown !== tip.replace(/\s+/g, ' ').trim()) return false;
	return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
}
function tipTarget(node) {
	const el = node.closest?.('[title], [data-tip]');
	if (!el) return null;
	const title = el.getAttribute('title');
	if (title !== null) {
		if (title) el.dataset.tip = title; else delete el.dataset.tip;
		el.removeAttribute('title');
		if (title && !el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', title);
	}
	return el.dataset.tip && !repeatsVisibleText(el, el.dataset.tip) ? el : null;
}
function placeUiTip(x, y) {
	const box = uiTip.getBoundingClientRect();
	uiTip.style.left = `${Math.max(8, Math.min(x, window.innerWidth - box.width - 8))}px`;
	uiTip.style.top = `${y + box.height + 20 > window.innerHeight ? Math.max(8, y - box.height - 12) : y + 18}px`;
}
const uiTipOpen = () => uiTip.matches(':popover-open');
function hideUiTip() { clearTimeout(tipTimer); tipFor = null; if (uiTipOpen()) uiTip.hidePopover(); }
function showUiTip(el, x, y) {
	if (tipFor === el) return placeUiTip(x, y);
	hideUiTip();
	tipFor = el;
	tipTimer = setTimeout(() => { uiTip.textContent = el.dataset.tip; uiTip.showPopover(); placeUiTip(x, y); }, 200); // a short pause, so crossing the page does not flash hints
}
document.addEventListener('mouseover', event => { const el = tipTarget(event.target); if (el && !event.target.closest('.bar-col')) showUiTip(el, event.clientX, event.clientY); else if (!el) hideUiTip(); });
document.addEventListener('mousemove', event => { if (tipFor && uiTipOpen()) placeUiTip(event.clientX, event.clientY); });
document.addEventListener('mouseout', event => { if (tipFor && !tipFor.contains(event.relatedTarget)) hideUiTip(); });
document.addEventListener('focusin', event => { const el = tipTarget(event.target); if (el) { const box = el.getBoundingClientRect(); showUiTip(el, box.left, box.bottom - 12); } });
document.addEventListener('focusout', hideUiTip);
document.addEventListener('click', hideUiTip);
document.addEventListener('scroll', hideUiTip, true);
document.addEventListener('keydown', event => { if (event.key === 'Escape') hideUiTip(); });

