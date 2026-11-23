// Maps Patreon's create-post page from your own browser, no automation. Paste this into the DevTools console
// on patreon.com (first type "allow pasting" if the browser asks). Then:
//   dumpForm()    saves the page's controls (no values) to your Downloads folder
//   copyWrites()  saves the method + URL (+ field names) of the create-post request to your Downloads folder
// While this is installed every write request to Patreon is BLOCKED, so clicking Publish with dummy text posts nothing.
// Header NAMES are recorded (never their values), so the poster knows which ones to send. Reload the page to remove it.
(() => {
  const writes = [];
  const record = (method, url, body, headers = []) => {
    let fields = null;
    // the request body with long strings cut short; no headers or cookies are recorded
    try { fields = JSON.parse(body, (k, v) => typeof v === 'string' && v.length > 2000 ? v.slice(0, 2000) + '...' : v); } catch { fields = null; }
    writes.push({ method, url: String(url).split('?')[0], body: fields, headerNames: headers });
    console.log('Blocked a write: ' + method + ' ' + String(url).split('?')[0]);
  };
  const realFetch = window.fetch;
  window.fetch = (input, init = {}) => {
    const method = (init.method || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') { record(method, input.url || input, typeof init.body === 'string' ? init.body : '', Object.keys(Object.fromEntries(new Headers(init.headers || (input && input.headers) || {})))); return new Promise(() => {}); }
    return realFetch(input, init);
  };
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { this._m = method.toUpperCase(); this._u = url; this._h = []; return open.call(this, method, url, ...rest); };
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) { (this._h = this._h || []).push(name.toLowerCase()); return setHeader.call(this, name, value); };
  XMLHttpRequest.prototype.send = function (body) {
    if (this._m !== 'GET' && this._m !== 'HEAD') { record(this._m, this._u, typeof body === 'string' ? body : (body && body.constructor ? '[' + body.constructor.name + ']' : ''), this._h); return; }
    return send.call(this, body);
  };

  const pick = el => ({
    tag: el.tagName.toLowerCase(), type: el.getAttribute('type'), name: el.getAttribute('name'), id: el.id || null,
    role: el.getAttribute('role'), placeholder: el.getAttribute('placeholder'), aria: el.getAttribute('aria-label'),
    tag_attr: el.getAttribute('data-tag'), editable: el.getAttribute('contenteditable'), accept: el.getAttribute('accept'),
    text: (el.textContent || '').trim().slice(0, 80),
  });
  const sel = 'input, textarea, select, button, [contenteditable="true"], [role="textbox"], [role="combobox"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"]';
  // Saves a file to your Downloads folder (the clipboard is unreliable in some browsers).
  let n = 0;
  const save = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); console.log('Saved ' + name + ' to Downloads.'); };
  window.dumpForm = () => {
    const out = JSON.stringify({ url: location.href, title: document.title,
      controls: [...document.querySelectorAll(sel)].map(pick),
      headings: [...document.querySelectorAll('h1,h2,h3,label')].map(el => (el.textContent || '').trim().slice(0, 80)).filter(Boolean) }, null, 1);
    save('patreon-form-' + (++n) + '.json', out);
  };
  window.copyWrites = () => save('patreon-writes.json', JSON.stringify(writes, null, 1));
  console.log('Ready. Writes are blocked. Run dumpForm() on each page, then fill dummy text, click Publish, and run copyWrites().');
})();
