# ELT Bot Connect (add-on)

Browser add-on for the elt.Bot dashboard (https://github.com/ITMERowe/elt.Bot, branch `main`). Works in Firefox 127+, Chrome and Edge.

- **Chrome / Edge:** unzip, open `chrome://extensions` or `edge://extensions`, turn on Developer mode, choose Load unpacked, pick the `addon` folder.
- **Firefox:** `about:debugging#/runtime/this-firefox` > Load Temporary Add-on > `addon/manifest.json`. To keep it, zip the contents of `addon/`, submit it at addons.mozilla.org as "On your own" (unlisted), and open the signed `.xpi`.

It reads a login only when you press its button and sends it only to `127.0.0.1` (the dashboard must be running).
