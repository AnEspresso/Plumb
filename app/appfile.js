/* Test and tool helper: app/plumb.html is the only committed copy of the app page. app/index.html is not in the
 * repo: scripts/build-site.sh writes it from plumb.html when the site is built, and the phone is served that file at
 * /app/ and /app/index.html. The test servers here do the same, so the page keeps its real address (index.html) and
 * nothing in the app sees a different URL. A folder with no plumb.html (the marketing site) is served as it is.
 * It is never copied into the site (scripts/build-site.sh lists the app files by name). */
'use strict';
const fs = require('fs');
const path = require('path');

const PAGE = path.join(__dirname, 'plumb.html');

/* The file to answer a request with: dir/rel if it is a file inside dir, else dir/index.html (the single page app
 * answers every unknown path). Wherever that is dir/index.html and dir has a plumb.html, it is plumb.html. */
function servedFile(dir, rel) {
  let f = path.join(dir, rel || 'index.html');
  if (!f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) f = path.join(dir, 'index.html');
  const plumb = path.join(dir, 'plumb.html');
  return f === path.join(dir, 'index.html') && fs.existsSync(plumb) ? plumb : f;
}

module.exports = { PAGE, servedFile };
