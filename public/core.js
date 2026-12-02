// Yapp creator dashboard, one screen per section. The older Ganknow and Discord controls are parked in legacy/ganknow-discord/dashboard.
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const ownHeaders = { 'X-Elt-Dashboard': '1' };
const hiddenLogLine = /discord|presence|ganknow/i; // output from the parked bot
const VIEWS = { home: 'Home', posts: 'Posts', products: 'Products', schedule: 'Schedule', members: 'Members', discord: 'Discord', activity: 'Activity', settings: 'Settings' };

let lastLog = '';
let yappReady = false;
let yappExpired = false;
// Which platforms Home and Members show: three pills in the page header, all on by default, at least one stays on (Patreon alone is allowed). With
// both on, Gank's dollars are added to Yapp's rupiah at the latest exchange rate (an estimate).
let shown = { yapp: true, gank: true };
try { const saved = JSON.parse(localStorage.getItem('shown') || 'null'); if (saved) shown = { yapp: !!saved.yapp, gank: !!saved.gank }; } catch { /* storage blocked: both */ }
// Patreon is shown or hidden on its own: it has no earnings to add to Yapp's and Gank's, so it only adds its tier cards and its chips.
let showPatreon = true;
try { showPatreon = localStorage.getItem('showPatreon') !== '0'; } catch { /* storage blocked: shown */ }
const patreonOnView = () => showPatreon && !!(patreon.ready || patreon.canPost);
const mode = () => { const g = shown.gank && gank.ready; if (!shown.yapp && !g) return patreonOnView() ? 'patreon' : 'yapp'; return shown.yapp && g ? 'both' : g ? 'gank' : 'yapp'; }; // Gank counts only once it is connected
let rate = null; // dollars to rupiah: { idrPerUsd, fetchedAt }
let gank = { ready: false, refreshing: false, error: '', summary: null };
let patreon = { ready: false, refreshing: false, error: '', summary: null };
let turbo = { ready: false };
let moderation = { checking: false, error: '', checkedAt: null, flagged: [] };
let notifications = [];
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
// How many rows, from `start`, fit in a list. Rows differ in height (a product with two prices is taller than one with a single
// price), so the real rows are measured: a few more than can fit are drawn, then trimmed. `full` is true when more rows follow, so
// the page is stretched (class "stretch": the rows share the leftover height) and the list always reaches the bottom of its panel.
function fitRows(list, items, start, row) {
	list.classList.remove('stretch');
	list.innerHTML = row(items[start]);
	const room = list.clientHeight; // in the stacked layout the list is as tall as its content, at least 160px
	list.innerHTML = items.slice(start, start + Math.ceil(room / 32) + 1).map(row).join('');
	let used = 0;
	let count = 0;
	for (const child of list.children) {
		used += child.getBoundingClientRect().height;
		if (used > room + 1) break;
		count++;
	}
	count = Math.max(1, count);
	return { count, full: start + count < items.length };
}
function makePager({ list, range, prev, next, row, empty }) {
	let starts = [0]; // where each page shown so far began, so Previous goes back to exactly the same page
	let shownCount = 0;
	let items = [];
	function render() {
		if (!list.offsetParent) return; // hidden view: nothing to measure yet
		if (!items.length) { list.classList.remove('stretch'); list.innerHTML = empty(); range.textContent = ''; prev.disabled = next.disabled = true; return; }
		while (starts.length > 1 && starts[starts.length - 1] >= items.length) starts.pop(); // the list got shorter
		const start = starts[starts.length - 1];
		const { count, full } = fitRows(list, items, start, row);
		shownCount = count;
		list.innerHTML = items.slice(start, start + count).map(row).join('');
		list.classList.toggle('stretch', full);
		range.textContent = `${start + 1} to ${start + count} of ${items.length}`;
		prev.disabled = starts.length === 1;
		next.disabled = start + count >= items.length;
	}
	prev.addEventListener('click', () => { starts.pop(); render(); });
	next.addEventListener('click', () => { starts.push(starts[starts.length - 1] + shownCount); render(); });
	return { set(newItems, resetPage = false) { items = newItems; if (resetPage) starts = [0]; render(); }, render };
}
function fitSlice(list, items, row) {
	const { count, full } = fitRows(list, items, 0, row);
	list.classList.toggle('stretch', full);
	return items.slice(0, count);
}

