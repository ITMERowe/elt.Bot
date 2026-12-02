// The notification bell. The server sends every entry (a connection error, a post that did not go out, a post Patreon suspended or
// approved, a new member or sale, housekeeping). The badge counts the ones not seen before in this browser; opening the bell marks
// them seen; a warning that is new also shows as one toast.
function seenNotifications() {
	try { return JSON.parse(localStorage.getItem('seenNotifs') || '[]'); } catch { return []; }
}
const toasted = new Set();
function renderNotifications() { // not renderModeration: discord.js already has that name
	const seen = seenNotifications();
	const fresh = notifications.filter(item => !seen.includes(item.id));
	$('#notifCount').hidden = !fresh.length;
	$('#notifCount').textContent = fresh.length;
	const label = fresh.length ? `Notifications, ${fresh.length} new` : 'Notifications';
	$('#notifButton').setAttribute('aria-label', label);
	$('#notifButton').title = label;
	$('#notifCheck').disabled = !!moderation.checking;
	$('#notifList').innerHTML = notifications.length ? notifications.map(item => {
		const when = item.at ? new Date(item.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
		const inner = `<b>${escapeHtml(item.title)}</b><span class="${item.level}">${escapeHtml(item.detail)}</span>${when ? `<small>${escapeHtml(when)}</small>` : ''}`;
		const external = /^https?:/.test(item.url || '');
		const button = (act, text) => `<button type="button" class="link-button" data-act="${act}" data-id="${escapeHtml(item.id)}">${text}</button>`;
		const actions = item.resolve ? button('posted', 'It was posted') + button('not-posted', 'Not posted') : item.dismissible ? button('dismiss', 'Dismiss') : '';
		const body = item.url ? `<a class="notif-item" href="${escapeHtml(item.url)}"${external ? ' target="_blank" rel="noopener"' : ''}>${inner}</a>` : `<div class="notif-item">${inner}</div>`;
		return actions ? `<div class="notif-entry">${body}<div class="notif-actions">${actions}</div></div>` : body;
	}).join('') : '<p class="notif-empty">Nothing needs your attention.</p>';
	const alerts = fresh.filter(item => item.level === 'warn' && !toasted.has(item.id));
	alerts.forEach(item => toasted.add(item.id));
	if (alerts.length) toast(alerts.length === 1 ? `${alerts[0].title}: ${alerts[0].detail}` : `${alerts.length} new notifications need attention`, { error: true });
}
function markNotificationsSeen() {
	try { localStorage.setItem('seenNotifs', JSON.stringify(notifications.map(item => item.id))); } catch { /* the badge just shows again */ }
	renderNotifications();
}

// Settings and the sidebar
function renderSettings() {
	$('#gankChip').textContent = gank.expired ? 'Login expired' : gank.ready ? 'Connected' : 'Needs login';
	$('#gankChip').className = `chip ${gank.ready && !gank.expired ? 'good' : 'warn'}`;
	$('#gankRefresh').hidden = !gank.ready;
	$('#gankText').hidden = gank.ready; // the chip says it is connected, so the hint only shows until then
	if (gank.error) say($('#gankMessage'), gank.error, true);
	$('#patreonChip').textContent = patreon.ready ? 'Connected' : 'Needs token';
	$('#patreonChip').className = `chip ${patreon.ready ? 'good' : 'warn'}`;
	$('#patreonRefresh').hidden = !patreon.ready;
	$('#patreonSave').classList.toggle('primary', !patreon.ready); // Save is the main action only until the token is in
	$('#patreonText').hidden = patreon.ready;
	if (patreon.error) say($('#patreonMessage'), patreon.error, true);
	// one line for how fresh the numbers are
	const reading = [['Yapp', analytics.refreshing], ['Gank', gank.refreshing], ['Patreon', patreon.refreshing || moderation.checking]].filter(([, busy]) => busy).map(([name]) => name);
	const times = [['Yapp', analytics.fetchedAt], ['Gank', gank.summary?.fetchedAt], ['Patreon', patreon.summary?.fetchedAt]].filter(([, at]) => at).map(([name, at]) => `${name} ${new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`);
	$('#updatedLine').textContent = reading.length ? `Reading ${reading.join(', ')}…` : times.length ? `Last read: ${times.join(' · ')}` : '';
	// the line under the cookie field: what the dashboard knows about the posting login. Other messages there (saving, refused) are left alone.
	const posting = patreon.webExpired ? 'Posting login expired. Connect Patreon again.' : patreon.canPost ? 'Posting login saved.' : '';
	if (posting !== renderSettings.posting) { renderSettings.posting = posting; say($('#patreonCookieMessage'), posting, !!patreon.webExpired); }
	$('#turboChip').textContent = turbo.ready ? 'Connected' : 'Needs login';
	$('#turboChip').className = `chip ${turbo.ready ? 'good' : 'warn'}`;
	$('#openTurbo').classList.toggle('primary', !turbo.ready);
	$('#turboText').hidden = turbo.ready;
	$('#loginChip').textContent = yappExpired ? 'Login expired' : yappReady ? 'Connected' : 'Needs login';
	$('#loginChip').className = `chip ${yappReady && !yappExpired ? 'good' : 'warn'}`;
	$('#sessionText').hidden = yappReady;
	$('#yappRefresh').hidden = !yappReady;
	$('#backupStart').disabled = !(yappReady || gank.ready) || backupRunning;
	$('#backupStart').title = yappReady || gank.ready ? '' : 'Connect Yapp or Gank first';
	$('#backupChip').textContent = `${library.items.length} backed up`;
	$('#backupChip').className = `chip ${library.items.length ? 'good' : 'plain'}`;
	$('#backupLegacy').hidden = !library.legacy;
	$('#backupLegacy').textContent = `${library.legacy} older backups have no audience or sales details. Run the backup again, then delete those older folders.`;
}
function renderChrome() {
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
	$('#postTitle').value = '';
	$('#postCaption').value = '';
	$('#postPriceUsd').value = '';
	$('#postFiles').value = '';
	chosenCategories = [];
	renderCategories();
	draftName = null;
	clearLocalDraft();
	renderCaptionCount();
	renderFiles();
}

// Our own confirm box, in place of the browser's. rows are label/value pairs (a value can be a list, shown as chips); danger makes the button red.
function ask({ title, message = '', rows = [], confirmLabel = 'OK', danger = false }) {
	const dialog = $('#askDialog');
	$('#askTitle').textContent = title;
	$('#askMessage').textContent = message;
	$('#askMessage').hidden = !message;
	$('#askRows').innerHTML = rows.map(([label, value]) => `<div class="ask-row"><dt>${escapeHtml(label)}</dt><dd>${Array.isArray(value) ? value.map(part => `<span class="chip plain">${escapeHtml(part)}</span>`).join('') : escapeHtml(value)}</dd></div>`).join('');
	$('#askRows').hidden = !rows.length;
	const ok = $('#askOk');
	ok.textContent = confirmLabel;
	ok.classList.toggle('danger', danger);
	// The answer comes from the click itself (OK, Cancel, the dimmed area) or Esc, not from the dialog's close event, which is not reliable everywhere.
	return new Promise(resolve => {
		const finish = answer => {
			dialog.removeEventListener('click', onClick);
			dialog.removeEventListener('cancel', onCancel);
			if (dialog.open) dialog.close();
			resolve(answer);
		};
		const onClick = event => {
			const button = event.target.closest('button[value]');
			if (button) { event.preventDefault(); finish(button.value === 'ok'); }
			else if (event.target === dialog) finish(false);
		};
		const onCancel = event => { event.preventDefault(); finish(false); };
		dialog.addEventListener('click', onClick);
		dialog.addEventListener('cancel', onCancel);
		dialog.showModal();
		ok.focus();
	});
}

// A result shows in the form while it is open, and as a toast when it is closed or the post has gone out.
let toastTimer;
function toast(text, { error = false, edit = false } = {}) {
	clearTimeout(toastTimer);
	$('#toastText').textContent = text;
	$('#toastIcon').textContent = error ? 'error' : 'check_circle';
	$('#toast').className = `toast${error ? ' error' : ''}`;
	$('#toastAction').hidden = !edit;
	$('#toast').hidden = false;
	// every toast closes itself: 3 seconds for a short message, longer for a long one (about 60 ms a letter, 10 seconds at most), and
	// 7 seconds while it offers "Edit post" so there is time to click it
	toastTimer = setTimeout(hideToast, edit ? 7000 : Math.min(10000, Math.max(3000, text.length * 60)));
}
// closing slides it out first (the .leaving animation), then hides it; a new toast in the meantime cancels the close
function hideToast() {
	const el = $('#toast');
	if (el.hidden) return;
	clearTimeout(toastTimer);
	el.classList.add('leaving');
	setTimeout(() => { if (el.classList.contains('leaving')) { el.hidden = true; el.classList.remove('leaving'); } }, 180);
}
// The category picker exists only for platforms that have categories (Gank) and only while Gank is a target; Yapp and Patreon ignore it.
// A post can be in several categories: the chosen ones show as chips, the rest are in the dropdown under them.
let categoriesLoaded = false;
let allCategories = [];
let chosenCategories = [];
function renderCategories() {
	$('#categoryChips').innerHTML = chosenCategories.map(name => `<span class="chip-tag">${escapeHtml(name)}<button type="button" data-remove-category="${escapeHtml(name)}" aria-label="Remove ${escapeHtml(name)}">&times;</button></span>`).join('');
	$('#postCategory').innerHTML = '<option value="">Add or select categories</option>' + allCategories.filter(category => !chosenCategories.includes(category.name)).map(category => `<option value="${escapeHtml(category.name)}">${escapeHtml(category.name)} (${category.posts})</option>`).join('');
	$('#postCategory').value = '';
}
$('#postCategory').addEventListener('change', () => { const name = $('#postCategory').value; if (name && !chosenCategories.includes(name)) chosenCategories.push(name); renderCategories(); saveDraftLocally(); });
$('#categoryChips').addEventListener('click', event => { const name = event.target.closest('[data-remove-category]')?.dataset.removeCategory; if (name === undefined) return; chosenCategories = chosenCategories.filter(chosen => chosen !== name); renderCategories(); saveDraftLocally(); });
async function syncCategory() {
	const card = $('#categoryCard');
	card.hidden = !targetsNow().includes('ganknow');
	if (card.hidden || categoriesLoaded) return;
	try {
		const { categories } = await api('/api/post/categories', { method: 'POST' });
		allCategories = categories;
		chosenCategories = chosenCategories.filter(name => categories.some(category => category.name === name)); // a restored draft may name one that is gone
		renderCategories();
		categoriesLoaded = true;
	} catch (error) { toast(`Could not read Gank's categories: ${error.message}`, { error: true }); }
}
function openComposer() {
	const dialog = $('#composerDialog');
	if (!dialog.open) dialog.showModal();
	renderChrome();
	syncTargets();
	syncCategory();
	fitThumbs();
	$('#postTitle').focus();
}
// A post that went out from the form closes the sheet; one that did not leaves it open so nothing typed is lost.
function closeComposerAfterRun(run) { if (run.fromForm && $('#composerDialog').open) $('#composerDialog').close(); }
function finishRun(logs) {
	const run = pendingRun;
	pendingRun = null;
	const text = logs.join('\n');
	const exit = /post finished with exit code (\d+)/.exec(text);
	const ok = !!exit && exit[1] === '0';
	const sent = /(yapp|ganknow|patreon): (posted|scheduled)/.test(text);
	if (!run.live) {
		const message = ok ? 'Preview ran. Nothing was posted. Details are in Activity.' : 'The preview hit a problem. See Activity.';
		say($('#postMessage'), message, !ok);
		if (!$('#composerDialog').open) toast(message, { error: !ok, edit: true });
	} else if (!ok && /: may have gone out/.test(text)) {
		if (run.fromForm) resetForm();
		closeComposerAfterRun(run);
		toast('A send was not confirmed. Check the platform before sending it again. Details are in Activity.', { error: true });
	} else if (!ok && sent) {
		if (run.fromForm) resetForm(); // part of it went out, and a rerun skips that part
		closeComposerAfterRun(run);
		toast('Posted to some platforms, but not all. See Activity for the reason.', { error: true });
	} else if (ok && sent) {
		if (run.fromForm) resetForm();
		closeComposerAfterRun(run);
		toast(run.schedule ? 'Scheduled. It is in the Queue now.' : 'Posted. It is in the Queue now.');
	} else {
		say($('#postMessage'), 'Nothing was sent. See Activity for the reason.', true); // the sheet stays open with the post still in it
		toast('Nothing was sent. See Activity for the reason.', { error: true, edit: run.fromForm });
	}
	syncBusy();
	refreshQueue();
	refreshLibrary();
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
	$('#tierButton').setAttribute('aria-expanded', String(open));
}
$('#tierButton').addEventListener('click', () => setTierMenu($('#tierList').hidden));
$('#tierList').addEventListener('keydown', event => {
	if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setTierMenu(false); $('#tierButton').focus(); }
});
$('#composerDialog').addEventListener('cancel', event => { if (!$('#audienceMenu').hidden || !$('#whenPop').hidden) { event.preventDefault(); setAudienceMenu(false); setWhenPop(false); } }); // Esc closes an open menu first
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
let missedPolls = 0;
let offlineSince = 0;
$('#offlineDialog').addEventListener('cancel', event => event.preventDefault()); // Esc does not dismiss the "turned off" screen
async function refresh() {
	try {
		const data = await (await fetch('/api/status', { cache: 'no-store' })).json();
		if (offlineSince) { location.reload(); return; } // it is back: reload so the page matches the server that is running now
		missedPolls = 0;
		$('#connectionDot').className = 'dot online-dot';
		$('#connectionText').textContent = 'Online';
		$('#botState').textContent = data.running ? 'posting' : 'idle';
		const yapp = (data.posting || []).find(platform => platform.id === 'yapp') || {};
		const signature = JSON.stringify([yapp.ready, yapp.expired, yapp.tiers, yapp.tierInfo, data.analytics, data.gank, data.patreon, data.turbo, data.moderation, data.notifications, data.discord, data.rate]);
		if (signature !== refresh.signature) {
			refresh.signature = signature;
			yappReady = !!yapp.ready;
			yappExpired = !!yapp.expired;
			analytics = data.analytics || analytics;
			gank = data.gank || gank;
			patreon = data.patreon || patreon;
			turbo = data.turbo || turbo;
			moderation = data.moderation || moderation;
			notifications = data.notifications || [];
			renderNotifications();
			discord = data.discord || discord;
			renderDiscord();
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
		if (++missedPolls >= 3 && !offlineSince) { // three misses in a row (about 3 seconds), so one slow answer does not flash the screen
			offlineSince = Date.now();
			$('#offlineDialog').showModal(); // on top of any open dialog, and the page behind it cannot be used
		}
	}
}
$('#clearLog').addEventListener('click', () => { $('#log').innerHTML = '<p class="empty">Log cleared.</p>'; lastLog = ''; });
$('#exitButton').addEventListener('click', async () => { if (await ask({ title: 'Stop the bot?', message: 'This closes the dashboard and stops any job that is running.', confirmLabel: 'Stop and close', danger: true })) await fetch('/api/shutdown', { method: 'POST', headers: ownHeaders }); });

