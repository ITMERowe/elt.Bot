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
	const matching = library.items.filter(item => !search || `${item.title} ${item.heading} ${item.audience}`.toLowerCase().includes(search));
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
	if (!await ask({ title: `Move ${count} removed post${count === 1 ? '' : 's'} out of the library?`, message: 'These were deleted on Yapp. They move into Content/removed and nothing is deleted. Move a folder back into Content/posts to restore it.', confirmLabel: 'Move out' })) return;
	try {
		const { moved } = await api('/api/library/move-removed', { method: 'POST' });
		await refreshLibrary();
		toast(`Moved ${moved} post${moved === 1 ? '' : 's'} to Content/removed.`);
	} catch (error) { toast(error.message, { error: true }); }
});

// Products: each product once. The Yapp side is what the backup saved from Yapp's shop (the files behind a product are links,
// Google Drive, shown as a count); the Gank side is read live from Gank's "My listings" with what each has sold. A product on both
// platforms is one row with both badges and both sets of numbers (rupiah and dollars are never added together), newest first by
// Gank's release date where it is on Gank. The server pairs them (productEntries).
let products = [];
const productRow = entry => {
	const y = entry.yapp;
	const g = entry.gank;
	const title = g?.title ?? y.title;
	const href = g?.slug ? `https://ganknow.com/services/${encodeURIComponent(g.slug)}` : y?.url;
	const cover = y?.thumbnail ? `<span class="thumb" aria-hidden="true"><img src="/media/products/${encodeURIComponent(y.dir)}/${encodeURIComponent(y.thumbnail)}?w=112" alt="" loading="lazy" decoding="async"></span>`
		: g?.thumbUrl ? `<span class="thumb" aria-hidden="true"><img src="${escapeHtml(g.thumbUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>` : '<span class="thumb empty-thumb" aria-hidden="true"></span>';
	// one chip per connected platform, solid when the product is live there, dashed when it is not
	const live = { Yapp: entry.has.yapp, Gank: entry.has.gank, Patreon: entry.has.patreon };
	const where = PLATFORMS.filter(platformShown).map(name => { const label = live[name] ? `On ${name}` : `Not on ${name}`; return `<span class="plat ${live[name] ? 'on' : 'off'}" role="img" aria-label="${label}" title="${label}">${name[0]}</span>`; }).join('');
	const links = y ? y.links.length : (g?.linkCount ?? 0);
	const sold = (y?.sales ?? 0) + (g?.sales ?? 0);
	const flags = [y && y.status !== 'active' ? `${y.status} on Yapp` : '', g && !g.listed ? 'no longer on Gank' : g && !g.active ? 'not active on Gank' : ''];
	const note = [y?.privateDescription, links ? `${links} link${links === 1 ? '' : 's'}` : '', ...flags, sold ? '' : 'no sales yet'].filter(Boolean).join(' · ');
	const name = href ? `<a class="mid" href="${escapeHtml(href)}" target="_blank" rel="noopener">${midTitle(title)}</a>` : `<span class="mid">${midTitle(title)}</span>`;
	const price = [y ? (y.salePrice === null ? '<span class="note">n/a</span>' : `${rp(y.salePrice)}${y.discount !== null ? `<br><s class="note">${rp(y.price)}</s>` : ''}`) : '', g ? (g.price ? usd(g.price) : 'Free') : ''].filter(Boolean).join('<br>');
	const revenue = [y ? rp(y.revenue) : '', g ? usd(g.revenue) : ''].filter(Boolean).join('<br>');
	const split = y && g ? ` title="Yapp ${y.sales}, Gank ${g.sales}"` : '';
	const open = y?.dir ? ` <button type="button" class="link-button" data-open-kind="product" data-open-dir="${escapeHtml(y.dir)}">Open folder</button>` : '';
	return `<div class="row cols-5"><span class="cell-post">${cover}<span class="copy"><b>${name}</b><small><span class="where">${where}</span> ${escapeHtml(note)}${open}</small></span></span><span class="num">${price}</span><span class="num">${y?.limit ? `${y.slotsSold}/${y.limit}` : '-'}</span><span class="num"${split}>${sold.toLocaleString('en-US')}</span><span class="num">${revenue}</span></div>`;
};
// what the page can show for the platforms switched on, before the search (the badges still tell where a product really is)
const allProducts = () => {
	const view = mode();
	return products.map(entry => ({ yapp: view === 'gank' ? null : entry.yapp, gank: view === 'yapp' ? null : entry.gank, has: { yapp: entry.yapp?.status === 'active', gank: !!entry.gank?.listed, patreon: !!entry.yapp?.platforms?.patreon?.id } })).filter(entry => (entry.yapp || entry.gank) && (view !== 'patreon' || entry.has.patreon));
};
const productPager = makePager({
	list: $('#productList'), range: $('#productRange'), prev: $('#productPrev'), next: $('#productNext'),
	row: productRow,
	empty: () => allProducts().length ? '<p class="empty"><b>No products match</b>Try a different search.</p>' : mode() === 'gank' ? '<p class="empty"><b>No Gank products yet</b>Digital products listed on Gank show here.</p>' : emptyBackup('No products yet', 'Back up your Yapp account to save your products here. ')
});
function renderProducts(resetPage = false) {
	const query = $('#productSearch').value.trim().toLowerCase();
	const shown = allProducts().filter(entry => !query || `${entry.gank?.title ?? entry.yapp.title} ${entry.yapp?.privateDescription ?? ''}`.toLowerCase().includes(query));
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

// Members: one section per platform, each with its own summary, update time and tiers
const plural = (count, one, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const updatedText = iso => iso ? `Updated ${new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : '';
const priceLabel = months => months === 1 ? 'a month' : `${months} months`;
const tierSection = (name, mark, summary, updated, body) => `<section class="tier-group" aria-labelledby="tier-group-${mark}"><header class="tier-group-head"><span class="plat on" aria-hidden="true">${mark}</span><h3 id="tier-group-${mark}">${name}</h3><span class="note">${summary}</span><span class="note tier-updated">${updated}</span></header>${body}</section>`;
// Gank's own count is a daily snapshot; the tiers' members come from the purchases, so they are current
function gankActive(summary) {
	return summary.tiers.some(tier => tier.members) ? summary.tiers.reduce((sum, tier) => sum + (tier.members?.active ?? 0), 0) : summary.subscriptions;
}
const memberStats = (active, all) => `<div class="tier-stats"><div><b>${active}</b><span>Active members</span></div><div><b>${all}</b><span>All members</span></div></div>`;
function tierCard(tier, price, stats = '') {
	const monthly = tier.prices.find(item => item.months === 1) || tier.prices[0];
	return `<article class="tier-card"><h4 title="${escapeHtml(tier.name)}">${escapeHtml(tier.name)}</h4><span class="tier-price">${monthly ? `${price(monthly)} for ${priceLabel(monthly.months)}` : 'No price set'}</span>${stats}${tier.active === false ? '<span class="chip warn">Not active</span>' : ''}</article>`;
}
function yappTierSection() {
	const { details, fetchedAt } = tierInfo;
	const active = details.reduce((sum, tier) => sum + tier.activeMembers, 0);
	const stats = tier => memberStats(tier.activeMembers, tier.members);
	const body = details.length
		? `<div class="tier-grid">${details.map(tier => tierCard(tier, price => rp(price.idr), stats(tier))).join('')}</div>`
		: `<p class="empty"><b>No tiers yet</b>${yappReady ? 'Load your membership tiers from Yapp to see members and sales here. ' : 'Add your Yapp login, then load your membership tiers. '}${yappReady ? '<button type="button" class="button small primary js-refresh-tiers">Refresh tiers</button>' : '<a class="button small primary" href="#settings">Add login</a>'}</p>`;
	return tierSection('Yapp', 'Y', details.length ? `${plural(details.length, 'tier')} · ${plural(active, 'active member')}` : '', updatedText(fetchedAt), body);
}
function gankTierSection() {
	const summary = gank.summary;
	const tiers = summary ? [...summary.tiers].sort((a, b) => (b.prices[0]?.usd || 0) - (a.prices[0]?.usd || 0)) : [];
	const body = tiers.length
		? `<div class="tier-grid">${tiers.map(tier => tierCard(tier, price => usd(price.usd), tier.members ? memberStats(tier.members.active, tier.members.all) : '')).join('')}</div>`
		: `<p class="empty"><b>No Gank tiers yet</b>${gank.ready ? (gank.refreshing ? 'Reading your tiers from Gank…' : gank.error || 'Press Refresh tiers to read them.') : 'Connect Gank in Settings to see your tiers. '}${gank.ready ? '' : '<a class="button small primary" href="#settings">Connect Gank</a>'}</p>`;
	return tierSection('Gank', 'G', tiers.length ? `${plural(tiers.length, 'tier')} · ${plural(gankActive(summary), 'active member')}` : '', updatedText(summary?.fetchedAt), body);
}
// Patreon has no pill; its section shows once the token is saved. Its tiers carry a patron count, not Yapp's active/all split.
function patreonTierSection() {
	const campaign = patreon.summary?.campaign;
	const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: campaign?.currency || 'USD' });
	const tiers = (campaign?.tiers ?? []).filter(tier => tier.amountCents > 0).map(tier => ({ name: tier.title || 'Untitled tier', active: tier.published, prices: tier.amountCents ? [{ months: 1, usd: tier.amountCents / 100 }] : [], patrons: tier.patronCount })).sort((a, b) => (b.prices[0]?.usd || 0) - (a.prices[0]?.usd || 0)); // most expensive first, like Yapp and Gank
	const body = tiers.length
		? `<div class="tier-grid">${tiers.map(tier => tierCard(tier, price => money.format(price.usd), `<div class="tier-stats"><div><b>${tier.patrons}</b><span>Patrons</span></div></div>`)).join('')}</div>`
		: `<p class="empty"><b>No Patreon tiers yet</b>${patreon.refreshing ? 'Reading your tiers from Patreon…' : patreon.error || 'Press Refresh now in Settings.'}</p>`;
	return tierSection('Patreon', 'P', tiers.length ? `${plural(tiers.length, 'tier')} · ${plural(tiers.reduce((sum, tier) => sum + tier.patrons, 0), 'patron')}` : '', updatedText(patreon.summary?.fetchedAt), body);
}
function renderMembers() {
	const view = mode();
	$('#tierCards').innerHTML = [view === 'yapp' || view === 'both' ? yappTierSection() : '', view === 'gank' || view === 'both' ? gankTierSection() : '', patreon.ready && showPatreon ? patreonTierSection() : ''].join('');
}

