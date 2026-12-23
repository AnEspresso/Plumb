/* Test and tool helper: app/plumb.html is the only committed copy of the app page, and app/plumb.css is its styles. app/index.html is not in the
 * repo: scripts/build-site.sh writes it from plumb.html when the site is built, and the phone is served that file at
 * /app/ and /app/index.html. The test servers here do the same, so the page keeps its real address (index.html) and
 * nothing in the app sees a different URL. A folder with no plumb.html (the marketing site) is served as it is.
 * It is never copied into the site (scripts/build-site.sh lists the app files by name). */
'use strict';
const fs = require('fs');
const path = require('path');

const PAGE = path.join(__dirname, 'plumb.html');
const STYLES = path.join(__dirname, 'plumb.css');
const STYLES_LINK = /<link rel="stylesheet" href="plumb\.css\?v=[^"]*">/;

/* The page with its styles back inside it, for every test that reads the page as text or boots it in jsdom (jsdom does not
 * fetch a linked stylesheet, so without this a check on what shows would run on a page with no styles and could pass on nothing).
 * plumb.css is split at its "@block name" lines, in order, into <style> (the base block) and <style id="name">, so a check can
 * still read one block. file: another copy of the page (a planted bug, an old app); its own plumb.css is used when it has one next
 * to it. A page from before the split has no link and is returned as it is. A linked page with no styles stops the test. */
function pageSource(file) {
  const page = path.resolve(file || PAGE);
  const html = fs.readFileSync(page, 'utf8');
  if (!STYLES_LINK.test(html)) {
    if (!/<style/.test(html)) throw new Error(page + ' neither links plumb.css nor has any styles of its own');
    return html;
  }
  const beside = path.join(path.dirname(page), 'plumb.css');
  const parts = fs.readFileSync(fs.existsSync(beside) ? beside : STYLES, 'utf8').split(/^\/\* @block ([\w-]+) \*\/\n/m);
  if (parts.length < 3) throw new Error('plumb.css has no "@block name" lines, so its blocks cannot be told apart');
  let out = '';
  for (let i = 1; i < parts.length; i += 2) out += (parts[i] === 'base' ? '<style>' : '<style id="' + parts[i] + '">') + '\n' + parts[i + 1] + '</style>\n';
  return html.replace(STYLES_LINK, () => out.trimEnd());
}

/* The Content-Type the test servers send. A stylesheet sent as text/html is thrown away by the browser, so .css must say so. */
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const contentType = (f) => TYPES[path.extname(f)] || 'text/html';

/* The file to answer a request with: dir/rel if it is a file inside dir, else dir/index.html (the single page app
 * answers every unknown path). Wherever that is dir/index.html and dir has a plumb.html, it is plumb.html. */
function servedFile(dir, rel) {
  let f = path.join(dir, rel || 'index.html');
  if (!f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) f = path.join(dir, 'index.html');
  const plumb = path.join(dir, 'plumb.html');
  return f === path.join(dir, 'index.html') && fs.existsSync(plumb) ? plumb : f;
}

module.exports = { PAGE, STYLES, STYLES_LINK, pageSource, contentType, servedFile };
