// Maps Patreon's uploads and publish date from your own browser. Paste into the DevTools console on a Patreon DRAFT's edit page
// (first type "allow pasting"), do the step you were asked for, then run saveUploads().
// Unlike patreonConsole.js this lets the upload requests through, because the steps only show themselves when they run.
// It still BLOCKS any request that would publish the post or delete anything, so the draft stays a draft.
// It records method, URL without its query, header NAMES, the request body's field names, and the answer's field names
// (long text values are replaced by their length). No cookies or header values. Reload the page to remove it.
(() => {
  const log = [];
  const shape = (value, depth = 0) => {
    if (typeof value === 'string') return value.length > 40 ? `<${value.length} chars>` : value;
    if (!value || typeof value !== 'object' || depth > 6) return value;
    return Array.isArray(value) ? value.slice(0, 5).map(item => shape(item, depth + 1)) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v, depth + 1)]));
  };
  const parse = text => { try { return shape(JSON.parse(text)); } catch { return typeof text === 'string' && text ? `<${text.length} chars>` : null; } };
  const bodyShape = body => typeof body === 'string' ? parse(body) : body instanceof FormData ? { formData: [...body.keys()] } : body ? `[${body.constructor.name}${body.size ? ' ' + body.size + ' bytes' : ''}]` : null;
  // the query string, with long values replaced by their length (the first upload call may carry its fields there)
  const query = url => { try { return Object.fromEntries([...new URL(url, location.href).searchParams].map(([k, v]) => [k, v.length > 40 ? `<${v.length} chars>` : v])); } catch { return {}; } };
  const publishes = (method, body) => method === 'DELETE' || (method === 'PATCH' && typeof body === 'string' && /"publish"\s*:\s*true/.test(body));

  const realFetch = window.fetch;
  window.fetch = async (input, init = {}) => {
    const method = (init.method || (input && input.method) || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') return realFetch(input, init);
    const url = String(input.url || input).split('?')[0];
    const entry = { method, url, query: query(String(input.url || input)), headerNames: Object.keys(Object.fromEntries(new Headers(init.headers || (input && input.headers) || {}))), body: bodyShape(init.body) };
    log.push(entry);
    if (publishes(method, init.body)) { entry.blocked = true; console.log('Blocked: ' + method + ' ' + url); return new Promise(() => {}); }
    const response = await realFetch(input, init);
    entry.status = response.status;
    response.clone().text().then(text => { entry.answer = parse(text); }).catch(() => {});
    console.log('Saw: ' + method + ' ' + url + ' -> ' + response.status);
    return response;
  };

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { this._m = method.toUpperCase(); this._u = url; this._h = []; return open.call(this, method, url, ...rest); };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) { (this._h = this._h || []).push(name.toLowerCase()); return setHeader.call(this, name, value); };
  XMLHttpRequest.prototype.send = function (body) {
    if (this._m === 'GET' || this._m === 'HEAD') return send.call(this, body);
    const url = String(this._u).split('?')[0];
    const entry = { method: this._m, url, query: query(String(this._u)), headerNames: this._h, body: bodyShape(body) };
    log.push(entry);
    if (publishes(this._m, body)) { entry.blocked = true; console.log('Blocked: ' + this._m + ' ' + url); return; }
    this.addEventListener('load', () => { entry.status = this.status; try { entry.answer = parse(this.responseText); } catch { entry.answer = null; } console.log('Saw: ' + this._m + ' ' + url + ' -> ' + this.status); });
    return send.call(this, body);
  };

  let saved = 0;
  window.saveUploads = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(log, null, 1)], { type: 'application/json' }));
    a.download = 'patreon-upload-' + (++saved) + '.json'; a.click();
    console.log('Saved patreon-upload-' + saved + '.json to Downloads (' + log.length + ' requests).');
  };
  console.log('Ready. Do the step you were asked for, wait for it to finish, then run saveUploads().');
})();
