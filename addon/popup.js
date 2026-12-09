// Nothing is read or sent until a button is pressed, and the login only ever goes to the dashboard on this computer.
// shortcut: the dashboard's default port; change it here if you run it with another GUI_PORT.
const DASHBOARD = 'http://127.0.0.1:4173';
const status = document.getElementById('status');
const ext = globalThis.browser ?? globalThis.chrome; // Firefox, or Chrome and Edge

async function send(route, body) {
  const response = await fetch(DASHBOARD + route, { method: 'PUT', headers: { 'X-Elt-Dashboard': '1' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error('The dashboard is not running. Start it, then press the button again.'); });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `The dashboard refused it (${response.status}).`);
}

async function askToSignIn(url, name) {
  await ext.tabs.create({ url });
  return `Sign in to ${name} in the tab that opened, then press Connect ${name} again.`;
}

async function connectYapp() {
  // shortcut: reads the normal cookie jar, so a sign-in inside a Firefox container tab or a private window is not seen
  const cookies = await ext.cookies.getAll({ url: 'https://creators.yapp.ink/feeds' });
  const session = yappState(cookies);
  if (!session) return askToSignIn('https://creators.yapp.ink/auth', 'Yapp');
  if (yappStale(cookies)) { await ext.tabs.create({ url: 'https://creators.yapp.ink/feeds' }); return 'Your Yapp login in Firefox is out of date. Yapp is opening to renew it; once it has loaded, press Connect Yapp again.'; }
  await send('/api/session/yapp', session);
  return 'Yapp is connected.';
}

async function connectGank() {
  const tabs = await ext.tabs.query({ url: 'https://ganknow.com/*' });
  for (const tab of tabs) {
    // Gank keeps its login in the page's own storage, so it is read inside a Gank tab
    const [injected] = await ext.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({ token: localStorage.getItem('auth._token.local'), expiresAt: Number(localStorage.getItem('auth._token_expiration.local')) || null })
    }).catch(() => []);
    const found = injected && injected.result;
    if (found && found.token && found.token !== 'false') {
      await send('/api/session/gank', found);
      return 'Gank is connected.';
    }
  }
  return askToSignIn('https://ganknow.com/login', 'Gank');
}

// Firefox lets people switch site access off. Asking again must come straight from the click; it is silent when already allowed.
const SITES = { origins: ext.runtime.getManifest().host_permissions };

async function connectPatreon() {
  // only the login cookie is sent. Page scripts cannot read it (it is HttpOnly), which is why this needed pasting by hand before.
  const cookie = await ext.cookies.get({ url: 'https://www.patreon.com/', name: 'session_id' });
  if (!cookie) return askToSignIn('https://www.patreon.com/login', 'Patreon');
  await send('/api/session/patreon-web', { cookie: `session_id=${cookie.value}` }); // the dashboard checks it with Patreon first
  return 'Patreon is connected for posting.';
}

async function connectTurbo() {
  // turbo.cr's cookie names are not known, so all of its cookies go, as with a paste. The dashboard reads the upload token
  // with them and keeps only the token.
  const cookies = await ext.cookies.getAll({ url: 'https://turbo.cr/upload' });
  const SIGN_IN = 'https://turbo.cr/auth?redirect=/upload'; // signing in there lands on the upload page
  if (!cookies.length) return askToSignIn(SIGN_IN, 'turbo.cr');
  try {
    await send('/api/session/turbo', { cookie: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ') });
  } catch (error) {
    // a visitor can have cookies without being signed in: the dashboard then says turbo.cr did not give it the upload page
    if (/turbo\.cr (did not show|showed a page)/.test(error.message)) return askToSignIn(SIGN_IN, 'turbo.cr');
    throw error;
  }
  return 'turbo.cr is connected.';
}

// The buttons work only while the dashboard answers. The reply is checked so another app on the same port does not count.
async function checkDashboard() {
  const body = await fetch(`${DASHBOARD}/api/status`, { cache: 'no-store', signal: AbortSignal.timeout(3000) })
    .then(response => response.json()).catch(() => null);
  const running = !!body?.login;
  const line = running ? 'Dashboard is running.' : 'Dashboard is not running. Start it to connect.';
  const label = document.getElementById('dashboard');
  label.dataset.state = running ? 'up' : 'down';
  if (label.textContent !== line) label.textContent = line; // only on a change, so a screen reader is not told every two seconds
  const patreon = body?.patreon && { ready: body.patreon.canPost, expired: body.patreon.webExpired }; // the posting login, not the API token
  const logins = { yapp: body?.posting?.find(platform => platform.id === 'yapp'), gank: body?.gank, patreon, turbo: body?.turbo };
  for (const [id, name] of [['yapp', 'Yapp'], ['gank', 'Gank'], ['patreon', 'Patreon'], ['turbo', 'turbo.cr']]) {
    // "connected" only when the dashboard says the login is saved and not turned down; an older dashboard does not say, so it is not claimed
    const connected = running && !!logins[id]?.ready && logins[id].expired === false;
    const button = document.getElementById(id);
    const text = connected ? `✓ ${name} connected` : running && logins[id]?.expired ? `Reconnect ${name}` : `Connect ${name}`;
    button.disabled = !running;
    button.classList.toggle('connected', connected);
    button.title = connected ? `Press to send your ${name} login again` : '';
    if (button.textContent !== text) button.textContent = text;
  }
}
checkDashboard();
setInterval(checkDashboard, 2000); // so starting the dashboard shows while the popup is open

for (const [id, connect] of [['yapp', connectYapp], ['gank', connectGank], ['patreon', connectPatreon], ['turbo', connectTurbo]]) {
  document.getElementById(id).addEventListener('click', async () => {
    if (!(await ext.permissions.request(SITES))) { status.textContent = 'The add-on needs access to those sites to connect.'; return; }
    status.textContent = 'Connecting…';
    try { status.textContent = await connect(); } catch (error) { status.textContent = error.message; }
    await checkDashboard(); // the button shows the new state at once
  });
}
