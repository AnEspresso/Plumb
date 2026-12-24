/* Test and tool helper: app/plumb.html is the only committed copy of the app page, app/plumb.css is its styles and app/plumb.js is its code. app/index.html is not in the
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
const SCRIPT = path.join(__dirname, 'plumb.js');
const SCRIPT_TAG = /<script src="plumb\.js\?v=[^"]*"><\/script>/;

/* The parts of a split file: [[name, text]] at its "@block name" lines, in order. A comment above the first one is left out. Anything
 * else there joins the first block, because the phone runs it too (Stryker puts its own helper there, money-checks/stryker.ledger.mjs). */
function blocks(file) {
  const parts = fs.readFileSync(file, 'utf8').split(/^\/\* @block ([\w-]+) \*\/\n/m);
  if (parts.length < 3) throw new Error(path.basename(file) + ' has no "@block name" lines, so its blocks cannot be told apart');
  if (parts[0].replace(/\/\*[\s\S]*?\*\//g, '').trim()) parts[2] = parts[0] + parts[2];
  const out = [];
  for (let i = 1; i < parts.length; i += 2) out.push([parts[i], parts[i + 1]]);
  return out;
}
const besidePage = (page, name) => { const f = path.join(path.dirname(page), name); return fs.existsSync(f) ? f : path.join(__dirname, name); };

/* The file that holds the app's code for a page: its plumb.js, or the page itself for one from before the code moved out. */
function codeFile(file) {
  const page = path.resolve(file || PAGE);
  return SCRIPT_TAG.test(fs.readFileSync(page, 'utf8')) ? besidePage(page, 'plumb.js') : page;
}

/* The page with its styles and its code back inside it, for every test that reads the page as text or boots it in jsdom (jsdom does
 * not fetch a linked stylesheet or script here, so without this a check would run on a bare page and could pass on nothing).
 * plumb.css becomes <style> (the base block) and <style id="name">, and plumb.js becomes one <script> per block, so a check can still
 * read one block. file: another copy of the page (a planted bug, an old app); its own plumb.css and plumb.js are used when they sit
 * next to it. A page from before a split has no link or tag for that file and keeps its own. A page with no styles at all stops the test. */
function pageSource(file) {
  const page = path.resolve(file || PAGE);
  let html = fs.readFileSync(page, 'utf8');
  if (STYLES_LINK.test(html)) {
    const css = blocks(besidePage(page, 'plumb.css')).map(([name, text]) => (name === 'base' ? '<style>' : '<style id="' + name + '">') + '\n' + text + '</style>').join('\n');
    html = html.replace(STYLES_LINK, () => css);
  } else if (!/<style/.test(html)) throw new Error(page + ' neither links plumb.css nor has any styles of its own');
  if (SCRIPT_TAG.test(html)) {
    const file = besidePage(page, 'plumb.js');
    const code = blocks(file);
    const js = code.map(([, text]) => '<script>\n' + text + '</script>').join('\n');
    if (js.split(/<\/script/i).length !== code.length + 1) throw new Error(path.basename(file) + ' has a closing script tag in its text: write <\\/script>');
    html = html.replace(SCRIPT_TAG, () => js);
  } else if (/<script[^>]*\bsrc="plumb\.js/.test(html)) throw new Error(page + ' loads plumb.js without its release number');
  return html;
}

/* The trade's page with its styles (app/p.css) back inside it, for the tests that read it as text or boot it in jsdom. */
const PACKET_STYLES = '<link rel="stylesheet" href="p.css">';
function packetSource() {
  const html = fs.readFileSync(path.join(__dirname, 'p.html'), 'utf8');
  if (!html.includes(PACKET_STYLES)) throw new Error('app/p.html no longer links p.css');
  return html.replace(PACKET_STYLES, () => '<style>\n' + fs.readFileSync(path.join(__dirname, 'p.css'), 'utf8') + '</style>');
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

module.exports = { PAGE, STYLES, STYLES_LINK, SCRIPT, SCRIPT_TAG, codeFile, pageSource, packetSource, contentType, servedFile };
