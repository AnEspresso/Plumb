/* Website structure check: every page has one h1 and a main landmark, no heading level is skipped,
 * and 404.html says "page not found" and links home instead of redirecting silently. */
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..', '..');
const pages = ['index.html', 'homeowners.html', 'switch.html', 'pitch-a.html', '404.html'];
for (const f of pages) {
  const html = fs.readFileSync(path.join(root, f), 'utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, '');
  assert.strictEqual((html.match(/<h1[\s>]/g) || []).length, 1, f + ': needs exactly one h1');
  assert.strictEqual((html.match(/<main[\s>]/g) || []).length, 1, f + ': needs one main landmark');
  let prev = 0;
  for (const m of html.matchAll(/<h([1-6])[\s>]/g)) {
    const n = +m[1];
    assert(n <= prev + 1, f + ': heading h' + n + ' follows h' + prev);
    prev = n;
  }
}
const nf = fs.readFileSync(path.join(root, '404.html'), 'utf8');
assert(/page not found/i.test(nf.replace(/<script[\s\S]*?<\/script>/g, '')), '404.html needs a page not found message');
assert(/<a[^>]+href="\/"/.test(nf), '404.html needs a link home');
assert(!/location\.replace\('\/'\)/.test(nf), '404.html must not redirect home silently');
console.log('siteStructure ok');
