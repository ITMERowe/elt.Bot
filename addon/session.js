// Turns what Firefox hands the add-on into what the dashboard's session routes accept. Kept apart from the popup so a test can load it.

const SAME_SITE = { no_restriction: 'None', lax: 'Lax', strict: 'Strict' };

// Firefox's cookies as Playwright's storage state, which the bot posts with. null until Yapp has signed you in.
function yappState(cookies) {
  const names = cookies.map(cookie => cookie.name);
  if (!names.includes('at') || !names.includes('rt')) return null;
  return {
    cookies: cookies.map(cookie => ({
      name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path,
      expires: cookie.expirationDate ? Math.floor(cookie.expirationDate) : -1,
      httpOnly: cookie.httpOnly, secure: cookie.secure, sameSite: SAME_SITE[cookie.sameSite] || 'Lax'
    })),
    origins: []
  };
}

if (typeof module !== 'undefined') module.exports = { yappState };
