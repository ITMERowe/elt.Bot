// Run in the browser console on https://creators.yapp.ink/feeds while signed in. It downloads yapp.json, a session
// the bot reuses to post for you (Google blocks sign-in in automated browsers). Move the file to data/sessions/yapp.json.
// Anyone holding this file can act as you on Yapp: keep it private, never commit or share it. Sign out on Yapp to revoke it.
(() => {
  const cookies = document.cookie.split('; ').filter(Boolean).map(pair => {
    const split = pair.indexOf('=');
    return { name: pair.slice(0, split), value: pair.slice(split + 1), domain: location.hostname, path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'Lax' };
  });
  const file = new Blob([JSON.stringify({ cookies, origins: [] }, null, 2)], { type: 'application/json' });
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: 'yapp.json' }).click();
  console.log(`exported ${cookies.length} cookies (${cookies.map(c => c.name).join(', ')})`);
})();
