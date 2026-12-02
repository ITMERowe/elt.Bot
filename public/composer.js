// Composer
function showDetails() {
	const visibility = chosenVisibility();
	$('#tierBox').hidden = visibility !== 'members';
	$('#priceBox').hidden = visibility !== 'ppv';
	$('#whenBox').hidden = chosenWhen() !== 'schedule';
	syncComposerUi();
	syncBusy();
}
function clearInvalid(element) { element.removeAttribute('aria-invalid'); }
function fail(message, selector) {
	say($('#postMessage'), message, true);
	$$('[aria-invalid]').forEach(clearInvalid);
	if (selector) { const field = $(selector); field.setAttribute('aria-invalid', 'true'); field.focus(); }
}
function checkForm() {
	if (!$('#postTitle').value.trim()) return ['Write a title first.', '#postTitle'];
	if (!targetsNow().length) return ['Pick a platform to post on.', null];
	if (!yappReady && targetsNow().includes('yapp')) return ['Connect Yapp first. Use Connect Yapp above.', null];
	if (chosenVisibility() === 'members' && !$$('#tierList input:checked').length) return ['Pick at least one membership tier.', null];
	if (patreonOn() && chosenWhen() === 'schedule') return ['Patreon cannot be scheduled from here yet. Switch Patreon off or post now.', '#targetPills button[data-target="patreon"]'];
	// Patreon cannot take video: with turbo.cr connected the video is uploaded there (up to 750 MB) and its link goes in the post.
	const videos = patreonOn() ? [...$('#postFiles').files].filter(file => !/\.(jpe?g|jfif|png|gif|webp)$/i.test(file.name)) : [];
	if (videos.length && !turbo.ready) return ['Patreon takes pictures only. Connect turbo.cr in Settings to post a video, or switch Patreon off.', '#targetPills button[data-target="patreon"]'];
	if (videos.some(file => file.size > 750 * 1024 * 1024)) return ['turbo.cr takes videos up to 750 MB. Switch Patreon off for a bigger one.', '#targetPills button[data-target="patreon"]'];
	if (chosenVisibility() === 'ppv' && !(Number.isInteger(Number($('#postPrice').value)) && Number($('#postPrice').value) >= 1)) return ['Enter the price in whole rupiah.', '#postPrice'];
	if (chosenVisibility() === 'ppv' && !(Number($('#postPriceUsd').value) >= 0.01 && Math.abs(Number($('#postPriceUsd').value) * 100 - Math.round(Number($('#postPriceUsd').value) * 100)) < 1e-6)) return ['Enter the price in dollars, up to two decimals.', '#postPriceUsd'];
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
	const { name } = await api('/api/post/draft', { method: 'POST', body: JSON.stringify({ title: $('#postTitle').value, caption: $('#postCaption').value, visibility: chosenVisibility(), tiers, price: Number($('#postPrice').value), priceUsd: Number($('#postPriceUsd').value), publishAt, categories: $('#categoryCard').hidden ? [] : chosenCategories }) });
	const files = [...$('#postFiles').files];
	for (const [index, file] of files.entries()) {
		say($('#postMessage'), `Uploading file ${index + 1} of ${files.length}...`);
		const stored = `${String(index + 1).padStart(2, '0')}-${file.name}`; // numbered so the order is kept
		await api(`/api/post/file?name=${encodeURIComponent(name)}&file=${encodeURIComponent(stored)}`, { method: 'PUT', body: file });
	}
	return (draftName = name);
}
// The post goes to the platforms whose pills are on (Gank only once it is connected).
// The pills in the composer choose where the post goes. A platform that is not connected cannot be picked.
const targets = { yapp: true, ganknow: true, patreon: false, ...(readPrefs().targets || {}) };
const targetReady = id => id === 'yapp' ? true : id === 'ganknow' ? !!gank.ready : !!patreon.canPost; // Yapp's own check is in checkForm
const targetsNow = () => ['yapp', 'ganknow', 'patreon'].filter(id => targets[id] && targetReady(id));
const patreonOn = () => targetsNow().includes('patreon');
const targetNames = () => { const names = targetsNow().map(id => ({ yapp: 'Yapp', ganknow: 'Gank', patreon: 'Patreon' })[id]); return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]; };
const targetHint = { ganknow: 'Connect Gank in Settings first', patreon: 'Save your Patreon cookie in Settings first' };
function syncTargets() {
	$$('#targetPills button').forEach(button => {
		const id = button.dataset.target;
		const ready = targetReady(id);
		button.setAttribute('aria-pressed', String(!!targets[id] && ready));
		button.classList.toggle('unavailable', !ready);
		button.title = ready ? '' : targetHint[id];
	});
}
$('#targetPills').addEventListener('click', event => {
	const id = event.target.closest('[data-target]')?.dataset.target;
	if (!id) return;
	if (!targetReady(id)) { toast(targetHint[id], { error: true }); return; }
	if (targets[id] && targetsNow().length === 1) return; // at least one stays on
	targets[id] = !targets[id];
	writePrefs({ targets });
	syncTargets();
	syncCategory();
});
async function startRun(name, live, schedule, fromForm) {
	await api('/api/post/publish', { method: 'POST', body: JSON.stringify({ name, live, to: targetsNow() }) });
	pendingRun = { live, schedule, fromForm, startedAt: Date.now() };
}
async function submitPost(live) {
	const problem = checkForm();
	if (problem) return fail(...problem);
	$$('[aria-invalid]').forEach(clearInvalid);
	uploading = true;
	syncBusy();
	try {
		const schedule = chosenWhen() === 'schedule';
		await startRun(await saveDraft(), live, schedule, true);
		if (live) {
			draftName = null;
			say($('#postMessage'), schedule ? `Scheduling on ${targetNames()}. This takes a minute…` : `Posting to ${targetNames()}. This takes a minute…`); // the sheet stays open until it is done
		} else say($('#postMessage'), 'Checking your post. Nothing will be posted.');
	} catch (error) { say($('#postMessage'), error.message, true); }
	finally { uploading = false; syncBusy(); }
}
// Auto draft: the text, price and categories of the post being written are kept in this browser as you type, so closing the window or
// reloading loses nothing. It is cleared when the post goes out. Chosen files cannot be kept: choose them again.
let draftTimer;
function saveDraftLocally() {
	clearTimeout(draftTimer);
	draftTimer = setTimeout(() => {
		const draft = { title: $('#postTitle').value, caption: $('#postCaption').value, price: $('#postPrice').value, priceUsd: $('#postPriceUsd').value, categories: chosenCategories };
		try {
			if (draft.title.trim() || draft.caption.trim()) localStorage.setItem('elt.draft', JSON.stringify(draft));
			else localStorage.removeItem('elt.draft');
		} catch { /* storage may be blocked */ }
	}, 400);
}
function clearLocalDraft() { clearTimeout(draftTimer); try { localStorage.removeItem('elt.draft'); } catch { /* nothing to clear */ } }
function restoreLocalDraft() {
	let draft = null;
	try { draft = JSON.parse(localStorage.getItem('elt.draft')); } catch { /* an unreadable draft is ignored */ }
	if (!draft) return;
	$('#postTitle').value = draft.title || '';
	$('#postCaption').value = draft.caption || '';
	if (draft.price) $('#postPrice').value = draft.price;
	if (draft.priceUsd) $('#postPriceUsd').value = draft.priceUsd;
	chosenCategories = Array.isArray(draft.categories) ? draft.categories : [];
	renderCategories();
}
['#postTitle', '#postCaption', '#postPrice', '#postPriceUsd'].forEach(selector => $(selector).addEventListener('input', saveDraftLocally));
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
const AUDIENCE_UI = { public: ['Public', 'public'], members: ['Members only', 'favorite'], ppv: ['Pay per view', 'image'] };
function syncComposerUi() {
	const [label, icon] = AUDIENCE_UI[chosenVisibility()];
	$('#audienceValue').textContent = label;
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
// Yapp takes the rupiah price, Gank and Patreon the dollar price. Typing in one fills the other at the saved rate (whole 500 rupiah, whole cents).
$('#postPrice').addEventListener('input', () => { if (rate?.idrPerUsd && Number($('#postPrice').value) > 0) $('#postPriceUsd').value = (Math.round((Number($('#postPrice').value) / rate.idrPerUsd) * 100) / 100).toFixed(2); });
$('#postPriceUsd').addEventListener('input', () => { if (rate?.idrPerUsd && Number($('#postPriceUsd').value) > 0) $('#postPrice').value = Math.round((Number($('#postPriceUsd').value) * rate.idrPerUsd) / 500) * 500; });
$('#postPrice').addEventListener('change', () => writePrefs({ price: $('#postPrice').value, priceUsd: $('#postPriceUsd').value }));
$('#postPriceUsd').addEventListener('change', () => writePrefs({ price: $('#postPrice').value, priceUsd: $('#postPriceUsd').value }));
$('#postFiles').addEventListener('change', renderFiles);
$('#media').addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.dropzone')) { event.preventDefault(); $('#postFiles').click(); } });
$('#clearFiles').addEventListener('click', () => { $('#postFiles').value = ''; renderFiles(); });
$('#postForm').addEventListener('submit', event => { event.preventDefault(); submitPost(true); });
$('#postPreview').addEventListener('click', () => submitPost(false));
$('#newPost').addEventListener('click', openComposer);
$('#closeComposer').addEventListener('click', () => $('#composerDialog').close());
$('#loginFromComposer').addEventListener('click', event => { event.preventDefault(); $('#composerDialog').close(); connectYapp(); });
$('#composerDialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); }); // click on the backdrop
$('#toastClose').addEventListener('click', hideToast);
$('#toastAction').addEventListener('click', () => { hideToast(); openComposer(); });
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
window.addEventListener('beforeunload', event => { if ($('#postFiles').files.length && !pendingRun) { event.preventDefault(); event.returnValue = ''; } });

