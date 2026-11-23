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
const NO_NEWS = new Set(['Nothing scheduled', 'Active on Gank', 'On Gank', 'Some may be on more than one']);
const KPI_CARDS = [['Revenue', 'Revenue', 'total'], ['Memberships', 'Memberships', 'membership'], ['Ppv', 'Pay per view', 'ppv'], ['Products', 'Products', 'products']];
function renderMoney() {
	const view = mode();
	const fx = rate?.idrPerUsd;
	const data = earned && !earned.error ? earned : null;
	const y = data?.yapp?.totals;
	const g = data?.gank?.totals;
	const wantY = view === 'yapp' || view === 'both';
	const wantG = view === 'gank' || view === 'both';
	const problem = !data ? (earned?.error || 'Reading your earnings…')
		: wantY && !y ? (yappReady ? 'Reading your earnings from Yapp…' : 'Connect Yapp in Settings')
		: wantG && !g ? (data.gankError || 'Connect Gank in Settings')
		: view === 'patreon' && !data.patreon ? 'Reading your earnings from Patreon…'
		: view === 'both' && !fx ? 'Exchange rate unavailable' : '';
	const name = rangeName();
	const allTime = { yapp: analytics.allTime, gank: gank.summary?.allTime };
	const yappValue = key => (key === 'total' ? y.total : y.parts[key]);
	// Patreon adds to whichever view is on, in that view's money (dollars converted to rupiah where the view is in rupiah)
	const wantP = patreonOnView() && !!data?.patreon && (view === 'gank' || view === 'patreon' || !!fx);
	const patreonUsd = key => (wantP ? data.patreon.totals[key] ?? 0 : 0);
	const parts = rows => rows.map(([name, amount]) => `<span class="kpi-part"><span>${name}</span>${amount}</span>`).join('');
	const patreonRow = key => (wantP && (key === 'total' || key === 'membership') ? [['Patreon', usd(patreonUsd(key))]] : []);
	KPI_CARDS.forEach(([id, label, key]) => {
		const shownLabel = view === 'gank' && key === 'products' ? 'Digital goods' : label;
		$(`#kpi${id}`).previousElementSibling.textContent = `${shownLabel}, ${range.preset === 'custom' ? 'selected period' : name}`; // the dates are in the chart title
		if (problem) { $(`#kpi${id}`).textContent = '-'; $(`#kpi${id}Note`).textContent = problem; return; }
		const note = $(`#kpi${id}Note`);
		if (view === 'patreon') { $(`#kpi${id}`).textContent = usd(patreonUsd(key)); note.textContent = ''; }
		else if (view === 'yapp') { $(`#kpi${id}`).textContent = rp(yappValue(key) + patreonUsd(key) * (fx || 0)); if (patreonRow(key).length) note.innerHTML = parts([['Yapp', rp(yappValue(key))], ...patreonRow(key)]); else note.textContent = range.preset === 'all' || !allTime.yapp ? '' : `${rp(allTime.yapp[key])} all time`; }
		else if (view === 'gank') { $(`#kpi${id}`).textContent = usd(g[key] + patreonUsd(key)); if (patreonRow(key).length) note.innerHTML = parts([['Gank', usd(g[key])], ...patreonRow(key)]); else note.textContent = range.preset === 'all' || !allTime.gank ? '' : `${usd(allTime.gank[key])} all time`; }
		else { $(`#kpi${id}`).textContent = rp(yappValue(key) + (g[key] + patreonUsd(key)) * fx); note.innerHTML = parts([['Yapp', rp(yappValue(key))], ['Gank', usd(g[key])], ...patreonRow(key)]); }
	});
	// the two cards that are about now, not about the period
	const yappMembers = tierInfo.details.reduce((sum, tier) => sum + tier.activeMembers, 0);
	const scheduled = queueItems.filter(item => item.state === 'scheduled').sort((a, b) => itemWhen(a).localeCompare(itemWhen(b)));
	const gankSummary = gank.summary;
	if (view === 'gank') {
		$('#kpiMembersLabel').textContent = 'Subscriptions';
		$('#kpiMembers').textContent = gankSummary ? gankActive(gankSummary).toLocaleString('en-US') : '-';
		$('#kpiMembersNote').textContent = gankSummary ? 'Active on Gank' : (gank.error || 'Reading Gank…');
		$('#kpiScheduledLabel').textContent = 'Followers';
		$('#kpiScheduled').textContent = gankSummary ? gankSummary.followers.toLocaleString('en-US') : '-';
		$('#kpiScheduledNote').textContent = gankSummary ? 'On Gank' : '';
	} else {
		$('#kpiMembersLabel').textContent = 'Active members';
		if (view === 'both' && gankSummary) { $('#kpiMembers').textContent = `${yappMembers.toLocaleString('en-US')} + ${gankActive(gankSummary).toLocaleString('en-US')}`; $('#kpiMembersNote').textContent = 'Yapp + Gank (some may be on both)'; }
		else { $('#kpiMembers').textContent = yappMembers.toLocaleString('en-US'); $('#kpiMembersNote').textContent = tierInfo.details.length ? `${tierInfo.details.reduce((sum, tier) => sum + tier.members, 0)} members in total` : 'Add your login to load tiers'; }
		$('#kpiScheduledLabel').textContent = 'Scheduled';
		$('#kpiScheduled').textContent = scheduled.length;
		$('#kpiScheduledNote').textContent = scheduled.length ? `Next: ${new Date(itemWhen(scheduled[0])).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Nothing scheduled';
	}

	// Patreon's paying patrons join the count; its tiers come from the Members page data
	const patreonMembers = patreonOnView() && patreon.summary ? patreon.summary.campaign.tiers.filter(tier => tier.amountCents > 0).reduce((sum, tier) => sum + tier.patronCount, 0) : null;
	const counts = [(view === 'yapp' || view === 'both') && yappMembers !== null ? ['Yapp', yappMembers] : null, (view === 'gank' || view === 'both') && gankSummary ? ['Gank', gankActive(gankSummary)] : null, patreonMembers !== null ? ['Patreon', patreonMembers] : null].filter(Boolean);
	if (view === 'patreon') { $('#kpiMembers').textContent = patreonMembers === null ? '-' : patreonMembers.toLocaleString('en-US'); $('#kpiMembersNote').textContent = 'Paying patrons on Patreon'; }
	else if (counts.length > 1 && $('#kpiMembers').textContent !== '-') {
		$('#kpiMembersLabel').textContent = 'Active members';
		$('#kpiMembers').innerHTML = `<span class="kpi-split">${counts.map(([name, count]) => `<span><b>${count.toLocaleString('en-US')}</b><i>${name}</i></span>`).join('')}</span>`;
		$('#kpiMembersNote').textContent = 'Some may be on more than one';
	}

	// the line under each figure shows on hover (the card's title), and stays in the page for screen readers
	$$('.kpi').forEach(card => {
		const note = card.querySelector('.note');
		const chips = [...note.querySelectorAll('.kpi-part')];
		const text = chips.length ? chips.map(part => `${part.firstElementChild.textContent} ${part.lastChild.textContent}`).join(' \u00b7 ') : note.textContent;
		card.title = NO_NEWS.has(text) ? '' : text; // a hover that only repeats the label and the figure is noise
	});

	// the bars
	$('#rateNote').hidden = !(view === 'both' && fx);
	$('#rateNote').textContent = view === 'both' && fx ? `$1 = ${rp(fx)} (estimate)` : '';
	const granularity = data?.granularity || 'day';
	$('#earningsChart').classList.toggle('daily', granularity === 'day');
	const title = `${view === 'gank' ? 'Gank earnings' : view === 'patreon' ? 'Patreon earnings (estimate)' : 'Earnings'}${range.preset === 'month' ? ` in ${name}` : `, ${name}`}`;
	$('#earnTitle').textContent = title;
	let days = [];
	if (!problem) {
		const yappRows = new Map((data.yapp?.rows || []).map(row => [row.key, row]));
		const gankRows = new Map((data.gank?.rows || []).map(row => [row.key, row]));
		const patreonRows = new Map((wantP ? data.patreon.rows : []).map(row => [row.key, row.usd]));
		const keys = (data.yapp || data.gank || data.patreon).rows.map(row => row.key);
		days = keys.map(key => {
			const yr = wantY ? yappRows.get(key) : null;
			const gr = wantG ? gankRows.get(key) : null;
			const pUsd = patreonRows.get(key) ?? 0; // Patreon's membership estimate for this bar, in dollars
			const pPart = pUsd ? { 'patreon-membership': pUsd * (view === 'gank' || view === 'patreon' ? 1 : fx) } : {};
			if (view === 'patreon') return { key, total: pUsd, parts: pPart, usd: true, patreonUsd: pUsd };
			if (view === 'yapp') return { key, total: (yr?.total ?? 0) + pUsd * fx, parts: { ...(yr?.parts ?? {}), ...pPart }, patreonUsd: pUsd };
			if (view === 'gank') return { key, total: (gr?.usd ?? 0) + pUsd, parts: { ...prefixGank(gr?.parts), ...pPart }, usd: true, patreonUsd: pUsd };
			const gankUsd = gr?.usd ?? 0;
			const gankUsdParts = gr && Object.keys(gr.parts).length ? gr.parts : (gankUsd ? { other: gankUsd } : {}); // a day without a split counts as Other
			const parts = { ...(yr?.parts ?? {}) };
			for (const [kind, amount] of Object.entries(gankUsdParts)) if (amount) parts[`gank-${kind}`] = amount * fx;
			Object.assign(parts, pPart);
			return { key, total: (yr?.total ?? 0) + (gankUsd + pUsd) * fx, parts, gankUsd, gankUsdParts, patreonUsd: pUsd };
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
	const recent = [...library.items].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 40); // as many as the panel holds, however tall the window
	const list = $('#homePerformance');
	const rows = recent.length ? fitSlice(list, recent, libraryHomeRow) : [];
	list.innerHTML = rows.length ? rows.map(libraryHomeRow).join('') : emptyBackup('No posts yet', 'Back up your Yapp or Gank posts to fill your library. ');
	$('#homeLibraryCount').textContent = rows.length ? `Newest ${rows.length} of ${library.items.length.toLocaleString('en-US')} posts` : '';

	const scheduled = queueItems.filter(item => item.state === 'scheduled').sort((a, b) => itemWhen(a).localeCompare(itemWhen(b)));
	const upcoming = [...scheduled, ...queueItems.filter(item => item.state === 'draft')];
	const next6 = $('#homeNext');
	next6.innerHTML = upcoming.length ? fitSlice(next6, upcoming, queueRow).map(item => queueRow(item)).join('') : '<p class="empty"><b>Nothing scheduled</b>Write a post and pick a time, and it shows up here.<button type="button" class="button small primary" data-new-post>Schedule a post</button></p>';
}

