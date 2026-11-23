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
	$('#connectYapp').classList.toggle('primary', !yappReady); // a platform that is connected has no main action: Reconnect is a quiet button
	$('#connectYapp').textContent = waiting ? 'Waiting for you to sign in…' : yappReady ? 'Reconnect Yapp' : 'Connect Yapp';
	$('#connectCancel').hidden = !waiting;
	const gl = data.gankLogin || { state: 'idle', message: '' };
	const gankWaiting = gl.state === 'waiting';
	$('#connectGank').disabled = gankWaiting;
	$('#connectGank').classList.toggle('primary', !gank.ready);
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
	if (pendingRun || serverRunning) return toast('Another job is running. Try again when it finishes.', { error: true });
	const schedule = !!item.publishAt;
	try { await startRun(item.name, true, schedule, false); toast('Sending the draft to Yapp. This takes a minute.'); syncBusy(); } catch (error) { toast(error.message, { error: true }); }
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
const polls = [[refresh, 1000], [refreshQueue, 10000], [refreshLibrary, 15000], [refreshProducts, 15000]];
for (const [poll, every] of polls) { poll(); setInterval(() => { if (!document.hidden) poll(); }, every); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) polls.forEach(([poll]) => poll()); });
