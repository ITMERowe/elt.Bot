// Run in the browser console on https://ganknow.com while signed in. It downloads gank.json, the login token the bot
// uses to read your Gank tiers and earnings (the token is valid for about a year). Upload the file in Settings.
// Anyone holding this file can act as you on Gank: keep it private, never commit or share it. Signing out of Gank
// or changing your password ends it.
(() => {
  const token = localStorage.getItem('auth._token.local');
  if (!token) { console.error('Sign in to Gank first (no login token found on this page).'); return; }
  const expiresAt = Number(localStorage.getItem('auth._token_expiration.local')) || null;
  const file = new Blob([JSON.stringify({ token, expiresAt })], { type: 'application/json' });
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: 'gank.json' }).click();
  console.log('exported the Gank login token');
})();
