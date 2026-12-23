/* Shared by scripts/bump.js and scripts/releaseCheck.js: how the release numbers sit in the app files.
 *   app/plumb.js    const PLUMB_VERSION='2.590.0 - Subtitle';  followed by a comment of dated changelog notes, newest first
 *                   const APP_VERSION=1800165600000;           the build number (epoch ms)
 *                   const SW_CACHE_EXPECTED='plumb-v2.590.0';  must equal the sw.js CACHE (the sim checks it, so does releaseCheck)
 *   app/plumb.html  <link rel="stylesheet" href="plumb.css?v=2.590.0">    the app styles, and
 *                   <script src="plumb.js?v=2.590.0"></script>            the app code; both must carry the same release, so a phone
 *                                                               never pairs a new page with old ones (sw.js saves the same addresses)
 *   app/sw.js       const CACHE = 'plumb-v2.590.0';
 *   app/sim.js      const SIM_VERSION='2.590.0 - Subtitle';    the one place the sim pins the release; must equal PLUMB_VERSION
 *   (app/index.html is not committed: scripts/build-site.sh builds it from app/plumb.html, and the site build checks they match)
 * Pure functions, no file access.
 */
'use strict';

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const PLUMB_VERSION_RE = /const PLUMB_VERSION='(\d+\.\d+\.\d+)( - [^']*)?';/;
const APP_VERSION_RE = /const APP_VERSION=(\d+);/;
const CACHE_RE = /const CACHE = '([^']*)';/;
const SW_EXPECTED_RE = /const SW_CACHE_EXPECTED='([^']*)';/;
const STYLES_LINK_RE = /<link rel="stylesheet" href="plumb\.css\?v=([^"]*)">/;
const SCRIPT_TAG_RE = /<script src="plumb\.js\?v=([^"]*)"><\/script>/;
const SIM_VERSION_RE = /const SIM_VERSION='([^']*)';/;

/* >0 if a is greater than b, 0 if equal, <0 if lower, NaN if either is not x.y.z. Compares numbers, not text. */
function cmpVersion(a, b) {
  const x = VERSION_RE.exec(String(a)), y = VERSION_RE.exec(String(b));
  if (!x || !y) return NaN;
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d; }
  return 0;
}

const plumbVersion = (src) => { const m = PLUMB_VERSION_RE.exec(String(src == null ? '' : src)); return m ? m[1] : null; };
const swCache = (src) => { const m = CACHE_RE.exec(String(src == null ? '' : src)); return m ? m[1] : null; };
const swExpected = (src) => { const m = SW_EXPECTED_RE.exec(String(src == null ? '' : src)); return m ? m[1] : null; };
const stylesVersion = (src) => { const m = STYLES_LINK_RE.exec(String(src == null ? '' : src)); return m ? m[1] : null; };
const scriptVersion = (src) => { const m = SCRIPT_TAG_RE.exec(String(src == null ? '' : src)); return m ? m[1] : null; };

/* The text that carries the version lines. read(path) gives a file's text or null. It is app/plumb.js, or app/plumb.html for a
 * commit from before the code moved out of the page (the base of the pull request that moved it, or an older branch). */
const versionSource = (read) => { const js = read('app/plumb.js'); return js != null ? js : read('app/plumb.html'); };

module.exports = { VERSION_RE, PLUMB_VERSION_RE, APP_VERSION_RE, CACHE_RE, SW_EXPECTED_RE, STYLES_LINK_RE, SCRIPT_TAG_RE, SIM_VERSION_RE, cmpVersion, plumbVersion, swCache, swExpected, stylesVersion, scriptVersion, versionSource };
