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
const menuOpen = () => sidebar.classList.contains('open');
document.addEventListener('click', event => { if (menuOpen() && (!sidebar.contains(event.target) || event.target.closest('.nav-link'))) setMenu(false); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && menuOpen()) setMenu(false); });
// Animations: follow the system's "reduce motion" unless Settings says always on or off (html[data-motion], remembered in this browser).
const motionReduced = () => { const choice = document.documentElement.dataset.motion; return choice === 'off' || (choice !== 'on' && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
$('#motionSelect').value = document.documentElement.dataset.motion || 'system';
$('#motionSelect').addEventListener('change', () => {
	const choice = $('#motionSelect').value;
	if (choice === 'system') delete document.documentElement.dataset.motion; else document.documentElement.dataset.motion = choice;
	try { if (choice === 'system') localStorage.removeItem('motion'); else localStorage.setItem('motion', choice); } catch { /* the choice just lasts until reload */ }
});
// The switch is a circular reveal from the button (the View Transitions API), as in the spc-dashboard repo. A browser without that API
// fades the colours over 280 ms instead; a system set to reduce motion just switches.
$('#themeToggle').addEventListener('click', event => {
	const root = document.documentElement;
	const next = isDark() ? 'light' : 'dark';
	const apply = () => {
		root.dataset.theme = next;
		try { localStorage.setItem('theme', next); } catch { /* the choice just lasts until reload */ }
		syncThemeButton();
	};
	if (motionReduced()) return apply();
	if (!document.startViewTransition) {
		root.classList.add('theme-fade');
		void root.offsetWidth; // the colours the page has now are the ones it fades from
		apply();
		return void setTimeout(() => root.classList.remove('theme-fade'), 280);
	}
	const box = event.currentTarget.getBoundingClientRect();
	const byPointer = event.detail > 0; // a keyboard press has no pointer position: grow from the button's centre
	const x = byPointer ? event.clientX : box.left + box.width / 2;
	const y = byPointer ? event.clientY : box.top + box.height / 2;
	root.style.setProperty('--theme-x', `${x}px`);
	root.style.setProperty('--theme-y', `${y}px`);
	root.style.setProperty('--theme-radius', `${Math.hypot(Math.max(x, root.clientWidth - x), Math.max(y, root.clientHeight - y))}px`);
	root.dataset.themeTransition = `to-${next}`;
	root.classList.add('theme-capture');
	document.startViewTransition(apply).finished.finally(() => {
		root.classList.remove('theme-capture');
		delete root.dataset.themeTransition;
		for (const name of ['--theme-x', '--theme-y', '--theme-radius']) root.style.removeProperty(name);
	});
});
systemDark.addEventListener('change', syncThemeButton);
syncThemeButton();

// The email sign-in window and back up, both run by the server; the status poll (every second) reports their progress.
let backupRunning = false;
let lastLogin = 'idle';
let lastGankLogin = 'idle';
let lastBackup = 'idle';
function connectYapp() {
	location.hash = '#settings';
}
async function startBackupNow(from = 'all') {
	try { await api('/api/backup/start', { method: 'POST', body: JSON.stringify({ from }) }); location.hash = '#backup'; }
	catch (error) { toast(error.message, { error: true }); }
}
let lastBackfill = 'idle';
function renderBackfill(backfill) {
	const running = backfill.state === 'running';
	if (running) { $('#backfillLogTitle').textContent = 'What it is doing'; $('#backfillLines').textContent = backfill.lines.join('\n'); $('#backfillLog').hidden = false; }
	if (running || backfill.state === 'error' || (backfill.state === 'done' && lastBackfill === 'running')) say($('#backfillStatus'), backfill.message, backfill.state === 'error');
	if (lastBackfill === 'running' && !running) { toast(backfill.message, { error: backfill.state === 'error' }); refreshLibrary(); }
	lastBackfill = backfill.state;
}
async function startBackfill(to) {
	const name = PLATFORM[to];
	backfillChecking = true; renderBackupPage();
	say($('#backfillStatus'), 'Checking what ' + name + ' is missing…');
	let plan;
	try { plan = await api('/api/backfill/plan?to=' + to); }
	catch (error) { backfillChecking = false; say($('#backfillStatus'), error.message, true); toast(error.message, { error: true }); renderBackupPage(); return; }
	backfillChecking = false;
	const skipped = plan.skipped.map(item => item.name + ': ' + item.reason);
	$('#backfillLines').textContent = skipped.join('\n');
	$('#backfillLogTitle').textContent = skipped.length + ' skipped, with the reason';
	$('#backfillLog').hidden = !skipped.length;
	if (!plan.postable) { say($('#backfillStatus'), name + ' is not missing anything: every post it can take is already there.' + (skipped.length ? ' ' + skipped.length + ' were skipped.' : '')); renderBackupPage(); return; }
	say($('#backfillStatus'), '');
	renderBackupPage();
	const agreed = await ask({
		title: 'Copy ' + plan.postable + ' post' + (plan.postable === 1 ? '' : 's') + ' to ' + name + '?',
		message: 'They go out for real, oldest first, one at a time, with prices and audiences converted from where they came from.' + (to === 'patreon' ? ' Patrons are not notified.' : '') + ' If one fails the run stops. You can also stop it after the post it is on.',
		rows: [['Will be posted', String(plan.postable)], ['Skipped', skipped.length ? String(skipped.length) + ' (listed under Details)' : 'none']],
		confirmLabel: 'Copy ' + plan.postable
	});
	if (!agreed) { say($('#backfillStatus'), ''); renderBackupPage(); return; }
	try { await api('/api/backfill/start', { method: 'POST', body: JSON.stringify({ to, total: plan.postable }) }); say($('#backfillStatus'), 'Starting…'); }
	catch (error) { say($('#backfillStatus'), error.message, true); toast(error.message, { error: true }); }
	renderBackupPage();
}
let lastMove = 'idle';
function renderLibraryLocation(library) {
	if (!library) return;
	$('#libraryDir').textContent = library.dir;
	$('#libraryDir').title = library.dir;
	const message = !library.available ? 'This folder is not there. Plug its drive in, or choose the folder again. Backups are off until then.' : library.move.state === 'idle' ? '' : library.move.message;
	if (renderLibraryLocation.message !== message) { renderLibraryLocation.message = message; say($('#libraryMessage'), message, !library.available || library.move.state === 'error'); }
	$('#libraryOpen').disabled = !library.available;
	$('#libraryChange').hidden = library.move.state === 'copying';
	if (lastMove === 'copying' && library.move.state !== 'copying') { refreshLibrary(); refreshProducts(); toast(library.move.message, { error: library.move.state === 'error' }); }
	lastMove = library.move.state;
}
function renderJobs(data) {
	renderLibraryLocation(data.library);
	const login = data.login || { state: 'idle', message: '' };
	const waiting = login.state === 'waiting';
	$('#connectYapp').disabled = waiting;
	$('#openYapp').classList.toggle('primary', !yappReady || yappExpired); // a platform that is connected has no main action
	$('#connectYapp').textContent = waiting ? 'Waiting for you to sign in…' : yappReady ? 'Reconnect Yapp' : 'Connect Yapp';
	$('#connectCancel').hidden = !waiting;
	const gl = data.gankLogin || { state: 'idle', message: '' };
	const gankWaiting = gl.state === 'waiting';
	$('#connectGank').disabled = gankWaiting;
	$('#openGank').classList.toggle('primary', !gank.ready || !!gank.expired);
	$('#connectGank').textContent = gankWaiting ? 'Waiting for you to sign in…' : gank.ready ? 'Reconnect Gank' : 'Connect Gank';
	$('#gankCancel').hidden = !gankWaiting;
	if (gankWaiting || gl.state === 'error') say($('#gankMessage'), gl.message, gl.state === 'error');
	else if (gl.state === 'done' && lastGankLogin === 'waiting') { say($('#gankMessage'), 'Connected. Reading your tiers and earnings.'); toast('Gank connected'); }
	else if (gl.state === 'idle' && ['waiting', 'error'].includes(lastGankLogin)) say($('#gankMessage'), '');
	lastGankLogin = gl.state;
	if (waiting || login.state === 'error') say($('#sessionMessage'), login.message, login.state === 'error');
	else if (login.state === 'done' && lastLogin === 'waiting') { say($('#sessionMessage'), 'Connected. Loading your tiers.'); toast('Yapp connected'); }
	else if (login.state === 'idle' && ['waiting', 'error'].includes(lastLogin)) say($('#sessionMessage'), '');
	lastLogin = login.state;

	const backup = data.backup || { state: 'idle', message: '', lastRun: null };
	backupRunning = backup.state === 'running';
	backupState = backup;
	backfillState = data.backfill || backfillState;
	renderBackfill(backfillState);
	renderBackupPage();
	const last = backup.lastRun ? `Last backup ${new Date(backup.lastRun).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
	say($('#backupStatus'), backupRunning ? `${backup.message}${backup.total ? ` (${backup.added} new, ${backup.skipped} already saved)` : ''}` : backup.state === 'idle' ? last : `${backup.message} ${last}`.trim(), backup.state === 'error');
	if (lastBackup === 'running' && !backupRunning) { refreshLibrary(); refreshProducts(); toast(backup.message, { error: backup.state === 'error' }); }
	lastBackup = backup.state;
}
$('#earningsRefresh').addEventListener('click', () => api('/api/analytics/refresh', { method: 'POST' }).then(() => loadEarned(true)).catch(error => toast(error.message, { error: true })));
$('#connectYapp').addEventListener('click', () => api('/api/session/login', { method: 'POST' }).catch(error => toast(error.message, { error: true })));
$('#connectGank').addEventListener('click', () => api('/api/session/gank/login', { method: 'POST' }).catch(error => toast(error.message, { error: true })));
$('#gankCancel').addEventListener('click', () => api('/api/session/gank/login/cancel', { method: 'POST' }).catch(() => undefined));
$('#connectCancel').addEventListener('click', () => api('/api/session/login/cancel', { method: 'POST' }).catch(() => undefined));
$('#backupStart').addEventListener('click', () => startBackupNow('all'));
$('#backupYapp').addEventListener('click', () => startBackupNow('yapp'));
$('#backupGank').addEventListener('click', () => startBackupNow('gank'));
$('#backupPatreon').addEventListener('click', () => startBackupNow('patreon'));
$('#backfillStop').addEventListener('click', () => api('/api/backfill/stop', { method: 'POST' }).catch(error => toast(error.message, { error: true })));
document.addEventListener('click', event => { const button = event.target.closest('[data-backfill]'); if (button) startBackfill(button.dataset.backfill); });
// every "Open folder" button, wherever it is drawn
document.addEventListener('click', event => {
	const button = event.target.closest('[data-open-kind]');
	if (!button) return;
	api('/api/folder/open', { method: 'POST', body: JSON.stringify({ kind: button.dataset.openKind, dir: button.dataset.openDir }) }).catch(error => toast(error.message, { error: true }));
});
$('#libraryChange').addEventListener('click', async () => {
	const button = $('#libraryChange');
	button.disabled = true;
	try {
		toast('Choose the folder in the Windows window that opens.');
		const { dir } = await api('/api/library/location/pick', { method: 'POST' });
		if (!dir) return;
		const plan = await api('/api/library/location', { method: 'POST', body: JSON.stringify({ dir }) });
		const agreed = await ask(plan.mode === 'copy'
			? { title: 'Move your library here?', message: 'Every file is copied and checked. The old folder is left as it is, so delete it yourself once you are happy.', rows: [['New folder', plan.dir]], confirmLabel: 'Copy and use it' }
			: { title: 'Use the library in this folder?', message: 'It already holds saved posts. Nothing is copied: the app shows what is in that folder.', rows: [['Folder', plan.dir]], confirmLabel: 'Use it' });
		if (agreed) await api('/api/library/location', { method: 'POST', body: JSON.stringify({ dir: plan.dir, apply: true }) });
	} catch (error) { toast(error.message, { error: true }); }
	finally { button.disabled = false; }
});
$('#backupStop').addEventListener('click', () => api('/api/backup/stop', { method: 'POST' }).catch(() => undefined));

// Platform switch (Home, Members and Products), Gank refresh and Gank session upload
function syncPlatformSwitch() {
	const view = currentView();
	$('#platformSwitch').hidden = !['home', 'members', 'products'].includes(view);
	const on = { yapp: ['yapp', 'both'].includes(mode()), gank: ['gank', 'both'].includes(mode()), patreon: patreonOnView() };
	const label = { yapp: 'Yapp', gank: 'Gank', patreon: 'Patreon' };
	$$('#platformSwitch button').forEach(button => {
		const name = button.dataset.platform;
		const missing = (name === 'gank' && !gank.ready) || (name === 'patreon' && !(patreon.ready || patreon.canPost));
		button.setAttribute('aria-pressed', String(on[name]));
		button.classList.toggle('unavailable', missing);
		button.title = missing ? `Connect ${label[name]} in Settings to show it here` : on[name] ? `Hide ${label[name]}` : `Show ${label[name]}`;
	});
}
$('#platformSwitch').addEventListener('click', event => {
	const button = event.target.closest('[data-platform]');
	if (!button) return;
	const name = button.dataset.platform;
	if (name === 'gank' && !gank.ready) { location.hash = '#settings'; return; }
	if (name === 'patreon') {
		if (!(patreon.ready || patreon.canPost)) { location.hash = '#settings'; return; }
		showPatreon = !showPatreon;
		try { localStorage.setItem('showPatreon', showPatreon ? '1' : '0'); } catch { /* the choice just lasts until reload */ }
		renderCurrent();
		return;
	}
	const next = { yapp: ['yapp', 'both'].includes(mode()), gank: ['gank', 'both'].includes(mode()) };
	next[name] = !next[name];
	if (!next.yapp && !next.gank && !patreonOnView()) return; // at least one stays on
	shown = next;
	try { localStorage.setItem('shown', JSON.stringify(shown)); } catch { /* the choice just lasts until reload */ }
	renderCurrent();
});
const refreshGank = () => api('/api/gank/refresh', { method: 'POST' }).then(() => toast('Reading Gank…')).catch(error => toast(error.message, { error: true }));
$('#tierRefreshPage').addEventListener('click', () => { const m = mode(); if (m === 'yapp' || m === 'both') refreshTiers(); if (m === 'gank' || m === 'both') refreshGank(); });
$('#gankRefresh').addEventListener('click', refreshGank);
// Yapp has two things to read again: earnings (in the background) and membership tiers
$('#yappRefresh').addEventListener('click', () => { api('/api/analytics/refresh', { method: 'POST' }).catch(error => toast(error.message, { error: true })); refreshTiers(); });
$('#gankCopy').addEventListener('click', async () => {
	try { await navigator.clipboard.writeText(await loadScript('/gank-session-export.js')); say($('#gankMessage'), 'Copied. Run it in the console on ganknow.com while signed in.'); }
	catch { say($('#gankMessage'), 'Could not copy. Open /gank-session-export.js and copy it by hand.', true); }
});
$('#patreonSave').addEventListener('click', async () => {
	const field = $('#patreonToken');
	say($('#patreonMessage'), 'Checking the token with Patreon…');
	$('#patreonSave').disabled = true;
	try { await api('/api/session/patreon', { method: 'PUT', body: JSON.stringify({ accessToken: field.value }) }); field.value = ''; say($('#patreonMessage'), 'Patreon connected. Your tiers are on the Members page.'); toast('Patreon connected'); }
	catch (error) { say($('#patreonMessage'), error.message, true); }
	finally { $('#patreonSave').disabled = false; }
});
$('#patreonCookieSave').addEventListener('click', async () => {
	const field = $('#patreonCookie');
	say($('#patreonCookieMessage'), 'Checking the cookie with Patreon…');
	$('#patreonCookieSave').disabled = true;
	try { await api('/api/session/patreon-web', { method: 'PUT', body: JSON.stringify({ cookie: field.value }) }); field.value = ''; say($('#patreonCookieMessage'), 'Cookie saved. The app can now post to Patreon.'); toast('Patreon cookie saved'); }
	catch (error) { say($('#patreonCookieMessage'), error.message, true); }
	finally { $('#patreonCookieSave').disabled = false; }
});
// The notification bell: a dropdown under the button, closed by a click elsewhere or Escape
function setNotifPop(open) {
	const pop = $('#notifPop');
	pop.hidden = !open;
	$('#notifButton').setAttribute('aria-expanded', String(open));
	if (!open) return;
	markNotificationsSeen();
	const button = $('#notifButton').getBoundingClientRect();
	pop.style.left = `${Math.max(8, Math.min(button.right - pop.offsetWidth, window.innerWidth - pop.offsetWidth - 8))}px`;
	pop.style.top = `${button.bottom + 6}px`;
}
$('#notifButton').addEventListener('click', () => setNotifPop($('#notifPop').hidden));
const refreshAll = () => api('/api/refresh-all', { method: 'POST' }).then(() => { toast('Reading your platforms again…'); refreshQueue(); refreshLibrary(); refreshProducts(); }).catch(error => toast(error.message, { error: true }));
$('#notifCheck').addEventListener('click', refreshAll);
$('#refreshAll').addEventListener('click', refreshAll);
$('#notifList').addEventListener('click', async event => {
	const button = event.target.closest('button[data-id]');
	if (!button) return;
	const item = notifications.find(entry => entry.id === button.dataset.id);
	if (!item) return;
	try {
		if (button.dataset.act === 'dismiss') await api('/api/notifications/dismiss', { method: 'POST', body: JSON.stringify({ id: item.id }) });
		else {
			const posted = button.dataset.act === 'posted';
			// "not posted" lets it be sent again, so it is asked twice
			if (!posted && !await ask({ title: 'It is not on the platform?', message: 'Only say this after looking. The app will let it be sent again, and if it is there, that makes a second copy.', confirmLabel: 'It is not there', danger: true })) return;
			await api('/api/post/resolve', { method: 'POST', body: JSON.stringify({ ...item.resolve, posted }) });
		}
		notifications = notifications.filter(entry => entry.id !== item.id);
		renderNotifications();
		refreshQueue();
	} catch (error) { toast(error.message, { error: true }); }
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#notifPop').hidden) { event.preventDefault(); setNotifPop(false); $('#notifButton').focus(); } });
document.addEventListener('click', event => { if (!$('#notifPop').hidden && !event.composedPath().includes($('.notif-wrap'))) setNotifPop(false); });
$('#turboSave').addEventListener('click', async () => {
	const field = $('#turboCookie');
	say($('#turboMessage'), 'Checking the cookies with turbo.cr…');
	$('#turboSave').disabled = true;
	try { await api('/api/session/turbo', { method: 'PUT', body: JSON.stringify({ cookie: field.value }) }); field.value = ''; say($('#turboMessage'), 'turbo.cr connected. Videos in a Patreon post are uploaded there and linked in the post.'); toast('turbo.cr connected'); }
	catch (error) { say($('#turboMessage'), error.message, true); }
	finally { $('#turboSave').disabled = false; }
});
$('#patreonRefresh').addEventListener('click', () => api('/api/patreon/refresh', { method: 'POST' }).catch(error => toast(error.message, { error: true })));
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
		if (!await ask({ title: 'Delete this draft?', message: 'It is removed from the Outbox. Nothing on Yapp is touched.', confirmLabel: 'Delete', danger: true })) return;
		try { await api('/api/queue/remove', { method: 'POST', body: JSON.stringify({ name: item.name }) }); } catch (error) { toast(error.message, { error: true }); }
		return refreshQueue();
	}
	if (item.publishAt && new Date(item.publishAt).getTime() < Date.now() + 5 * 60_000) return toast('The time set for this draft has passed. Remove it and write the post again.', { error: true });
	if (!targetsNow().length) return toast('Pick a platform in the composer first.', { error: true });
	if (pendingRun || serverRunning) return toast('Another job is running. Try again when it finishes.', { error: true });
	const schedule = !!item.publishAt;
	try { await startRun(item.name, true, schedule, false); toast(`Sending the draft to ${targetNames()}. This takes a minute.`); syncBusy(); } catch (error) { toast(error.message, { error: true }); }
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
if (prefs.priceUsd) $('#postPriceUsd').value = prefs.priceUsd;
restoreLocalDraft();
showDetails();
renderCaptionCount();
renderFiles();
show();
// A hidden tab stops polling (the library list alone reads every post folder on the server) and catches up when it is shown again.
// A slow answer is never asked for twice at once, and coming back to the tab reads everything straight away.
const once = task => { let running = false; return async () => { if (running) return; running = true; try { await task(); } finally { running = false; } }; };
const polls = [[refresh, 1000], [refreshQueue, 10000], [refreshLibrary, 15000], [refreshProducts, 15000]].map(([task, every]) => [once(task), every]);
for (const [poll, every] of polls) { poll(); setInterval(() => { if (!document.hidden) poll(); }, every); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) polls.forEach(([poll]) => poll()); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) polls.forEach(([poll]) => poll()); });
