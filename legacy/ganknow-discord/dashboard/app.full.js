const $ = selector => document.querySelector(selector);
let lastLog = '';
let actionBusy = false;
const labels = { post: 'POSTING', update: 'FETCH', send: 'SEND', backfill: 'BACKFILL', sample: 'SAMPLE', initial: 'RESET', monitor: 'POLL' };
function formatInterval(milliseconds) { const hours = milliseconds / 3600000; if (Number.isInteger(hours) && hours >= 1) return `${hours} Hour${hours === 1 ? '' : 's'}`; const minutes = milliseconds / 60000; if (Number.isInteger(minutes) && minutes >= 1) return `${minutes} Min`; return `${Math.round(milliseconds / 1000)}s`; }
async function refreshCreatorLabel() { try { const response = await fetch('/api/status', { cache: 'no-store' }); const data = await response.json(); const name = data.creatorName || 'Creator'; $('#creatorNameCrumb').textContent = name; $('#creatorNameEyebrow').textContent = name; if (document.activeElement !== $('#creatorUrlInput')) $('#creatorUrlInput').value = data.creatorUrl || ''; if (document.activeElement !== $('#creatorNameInput')) $('#creatorNameInput').value = data.creatorName || ''; } catch {} }
refreshCreatorLabel(); setInterval(refreshCreatorLabel, 1000);
function closeSettings() { $('#settingsModal').hidden = true; }
$('#settingsButton').addEventListener('click', () => { $('#settingsModal').hidden = false; $('#creatorUrlInput').focus(); });
$('#closeSettingsButton').addEventListener('click', closeSettings);
$('#cancelSettingsButton').addEventListener('click', closeSettings);
$('#settingsModal').addEventListener('click', event => { if (event.target === $('#settingsModal')) closeSettings(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#settingsModal').hidden) closeSettings(); });
function escapeHtml(value) { return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character])); }
function renderLog(lines) { const output = lines.filter(Boolean).slice(-80).map(line => { const match = line.match(/^\[(INFO|WARN|ERROR|GUI)\]\s*(.*)$/); const tag = match ? match[1] : 'LOG'; const message = match ? match[2] : line; const type = tag === 'ERROR' ? 'err' : tag === 'WARN' ? 'warn' : tag === 'INFO' ? 'ok' : tag === 'GUI' ? 'gui' : 'log'; const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); return `<div class="line"><span class="timestamp">${time}</span><span class="tag ${type}">${labels[tag.toLowerCase()] || tag}</span><span class="message">${escapeHtml(message)}</span></div>`; }).join(''); $('#log').innerHTML = output || '<div class="empty-log">No activity yet.</div>'; $('#log').scrollTop = $('#log').scrollHeight; }
function renderPosts(posts) { $('#postsCount').textContent = posts.length; $('#postsList').innerHTML = posts.map(post => { const state = post.pinned ? { icon: 'push_pin', label: 'Pinned', className: 'pinned' } : post.locked ? { icon: 'lock', label: 'Locked', className: 'locked' } : { icon: 'lock_open', label: 'Open', className: 'open' }; return `<a class="post-item ${state.className}" href="${escapeHtml(post.url)}"><span class="post-marker material-symbols-outlined" title="${state.label}" aria-label="${state.label}">${state.icon}</span><span class="post-copy"><b>${escapeHtml(post.title)}</b><small>${state.label}</small></span><span class="post-arrow">&gt;</span></a>`; }).join('') || '<div class="empty-posts">No stored posts.</div>'; }
async function refresh() { try { const response = await fetch('/api/status', { cache: 'no-store' }); const data = await response.json(); $('#connectionDot').className = 'dot online-dot'; $('#connectionText').textContent = 'Dashboard online'; $('#seenCount').textContent = data.state.seen; $('#lastSent').textContent = data.state.lastSentDisc ? data.state.lastSentTitle : 'None'; $('#lastSentFoot').textContent = data.state.lastSentDisc ? data.state.lastSentTitle : 'None'; $('#pollIntervalValue').textContent = formatInterval(data.pollIntervalMs); $('#logInterval').textContent = formatInterval(data.pollIntervalMs); $('#creatorUrl').textContent = data.creatorUrl; $('#logPostCount').textContent = data.state.seen; renderPosts(data.posts || []); renderPosting(data); const monitoring = data.activeJob === 'monitor'; const running = data.running; $('#jobBadge').textContent = running ? (labels[data.activeJob] || 'RUNNING') : 'IDLE'; $('#jobBadge').className = `status ${running ? 'working' : 'idle'}`; $('#botState').textContent = monitoring ? 'polling' : data.discordOnline ? 'online' : running ? 'busy' : 'offline'; $('#pollState').textContent = monitoring ? 'ACTIVE' : 'OFF'; $('#pollState').className = monitoring ? 'active' : ''; $('#pollToggleLabel').textContent = monitoring ? 'ON' : 'OFF'; $('#monitorButton').className = `switch ${monitoring ? 'on' : ''}`; $('#monitorButton').setAttribute('aria-label', monitoring ? 'Turn off bot' : 'Enable polling'); document.querySelectorAll('.operation[data-job]').forEach(button => { button.disabled = running; }); $('#monitorButton').disabled = running && !monitoring; const combinedLog = data.logs.join('\n'); if (combinedLog !== lastLog) { renderLog(data.logs); lastLog = combinedLog; } } catch { $('#connectionDot').className = 'dot offline-dot'; $('#connectionText').textContent = 'Server unavailable'; } }
async function run(job) {
	if (actionBusy) return;
	if (job === 'initial' && !window.confirm('This clears state.json and resets the feed memory. Continue?')) return;
	actionBusy = true;
	document.querySelectorAll('[data-job], #initialButton, #exitButton').forEach(button => { button.disabled = true; });
	try {
		if (job === 'monitor' && $('#monitorButton').classList.contains('on')) {
			await fetch('/api/stop', { method: 'POST' });
		} else {
			const response = await fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job }) });
			if (!response.ok) { const error = await response.json(); window.alert(error.error || 'Could not start operation'); }
		}
		await refresh();
	} finally {
		actionBusy = false;
	}
}
document.querySelectorAll('[data-job]').forEach(button => button.addEventListener('click', () => run(button.dataset.job))); $('#creatorSettingsForm').addEventListener('submit', async event => { event.preventDefault(); const message = $('#settingsMessage'); const button = document.querySelector('.settings-save'); button.disabled = true; message.textContent = 'Saving...'; try { const response = await fetch('/api/settings/creator', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ creatorUrl: $('#creatorUrlInput').value, creatorName: $('#creatorNameInput').value }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not save settings'); message.textContent = 'Saved. New jobs will use this creator.'; await refreshCreatorLabel(); } catch (error) { message.textContent = error.message || 'Could not save settings'; } finally { button.disabled = false; } }); $('#clearLog').addEventListener('click', () => { $('#log').innerHTML = '<div class="empty-log">Log display cleared.</div>'; lastLog = ''; }); $('#exitButton').addEventListener('click', async () => { if (window.confirm('Stop the bot and close the dashboard?')) await fetch('/api/shutdown', { method: 'POST' }); }); function updateClock() { $('#clock').textContent = new Date().toLocaleTimeString([], { hour12: false }); } updateClock(); setInterval(updateClock, 1000); refresh(); setInterval(refresh, 1000);
// Yapp export: copy the console script, or drag a bookmarklet that holds the same script.
const loadYappScript = async () => (await fetch('/yapp-scraper.js', { cache: 'no-store' })).text();
$('#yappCopy').addEventListener('click', async () => {
	const hint = $('#yappCopy small');
	try { await navigator.clipboard.writeText(await loadYappScript()); hint.textContent = 'Copied. Paste it into the console on creators.yapp.ink/feeds'; }
	catch { hint.textContent = 'Could not copy. Open /yapp-scraper.js and copy it by hand'; }
});
$('#yappBookmarklet').addEventListener('click', event => event.preventDefault());
// Full-line comments are dropped and lines joined, since some browsers flatten newlines in bookmarklets.
loadYappScript().then(script => { $('#yappBookmarklet').href = 'javascript:' + encodeURIComponent(script.split('\n').filter(line => !/^\s*\/\//.test(line)).map(line => line.trim()).join(' ')); });

// Sync post: save a draft in Outbox/, upload its media, then preview (dry run) or publish it.
const ownHeaders = { 'X-Elt-Dashboard': '1' };
let draftName = null; // reused by "Post now" after "Preview" so nothing is saved twice
let platformSignature = '';
let postingBusy = false;
function postMessage(text, isError = false) { const box = $('#postMessage'); box.textContent = text; box.className = isError ? 'error' : ''; }
function renderPosting(data) {
	const platforms = data.posting || [];
	const signature = JSON.stringify(platforms);
	if (signature !== platformSignature) {
		const checked = new Set([...document.querySelectorAll('#platformList input:checked')].map(input => input.value));
		const firstRender = platformSignature === '';
		$('#platformList').innerHTML = platforms.map(p => `<label class="platform ${p.ready ? '' : 'off'}"><input type="checkbox" value="${p.id}" ${p.ready && (firstRender || checked.has(p.id)) ? 'checked' : ''} ${p.ready ? '' : 'disabled'}> ${escapeHtml(p.name)} <small>${escapeHtml(p.note)}</small></label>`).join('');
		platformSignature = signature;
	}
	const yapp = platforms.find(p => p.id === 'yapp');
	$('#sessionBox').hidden = !yapp || yapp.ready;
	$('#postPreview').disabled = $('#postLive').disabled = postingBusy || data.running;
}
async function api(path, options = {}) {
	const response = await fetch(path, { ...options, headers: { ...ownHeaders, ...(options.headers || {}) } });
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || 'Something went wrong');
	return body;
}
async function saveDraft() {
	if (draftName) return draftName;
	const visibility = document.querySelector('input[name="visibility"]:checked').value;
	const { name } = await api('/api/post/draft', { method: 'POST', body: JSON.stringify({ caption: $('#postCaption').value, visibility }) });
	const files = [...$('#postFiles').files];
	for (const [index, file] of files.entries()) {
		postMessage(`Uploading ${index + 1} of ${files.length}...`);
		const stored = `${String(index + 1).padStart(2, '0')}-${file.name}`; // numbered so the order is kept
		await api(`/api/post/file?name=${encodeURIComponent(name)}&file=${encodeURIComponent(stored)}`, { method: 'PUT', body: file });
	}
	return (draftName = name);
}
async function submitPost(live) {
	const to = [...document.querySelectorAll('#platformList input:checked')].map(input => input.value);
	if (!to.length) return postMessage('Pick at least one platform that is ready.', true);
	if (!$('#postCaption').value.trim()) return postMessage('Write a caption first.', true);
	const visibility = document.querySelector('input[name="visibility"]:checked').value === 'public' ? 'PUBLIC' : 'members-only';
	if (live && !window.confirm(`Post this ${visibility} post to ${to.join(', ')} now?`)) return;
	postingBusy = true;
	$('#postPreview').disabled = $('#postLive').disabled = true;
	try {
		const name = await saveDraft();
		await api('/api/post/publish', { method: 'POST', body: JSON.stringify({ name, live, to }) });
		postMessage(live ? 'Posting started. Watch the activity log.' : 'Preview started. Nothing is posted. Watch the activity log.');
		if (live) draftName = null;
	} catch (error) { postMessage(error.message, true); }
	finally { postingBusy = false; }
}
$('#postForm').addEventListener('input', () => { draftName = null; });
$('#postForm').addEventListener('submit', event => { event.preventDefault(); submitPost(true); });
$('#postPreview').addEventListener('click', () => submitPost(false));
$('#sessionCopy').addEventListener('click', async () => {
	try { await navigator.clipboard.writeText(await (await fetch('/yapp-session-export.js', { cache: 'no-store' })).text()); $('#sessionMessage').className = ''; $('#sessionMessage').textContent = 'Copied. Run it in the console on creators.yapp.ink/feeds, then upload the file.'; }
	catch { $('#sessionMessage').className = 'error'; $('#sessionMessage').textContent = 'Could not copy. Open /yapp-session-export.js and copy it by hand.'; }
});
$('#sessionFile').addEventListener('change', async event => {
	const file = event.target.files[0];
	if (!file) return;
	try { await api('/api/session/yapp', { method: 'PUT', body: await file.text() }); $('#sessionMessage').className = ''; $('#sessionMessage').textContent = 'Session saved.'; }
	catch (error) { $('#sessionMessage').className = 'error'; $('#sessionMessage').textContent = error.message; }
	event.target.value = '';
});

