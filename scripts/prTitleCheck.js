#!/usr/bin/env node
/* Keeps version numbers out of pull request titles.
 * Why: seven pull requests in one batch carried a version like 2.614.0 in the title, then npm run rebump moved the real
 * version and the titles were wrong. The version lives in app/plumb.html and the changelog, never in the title.
 *   node scripts/prTitleCheck.js --title "<pull request title>"     exit 0 ok, 1 has a version number
 */
'use strict';
const VERSION = /\b\d+\.\d{3}\.\d+\b/;
/* titleVersion(title) -> the version-like text found, or null. Pure. */
function titleVersion(title) {
  const m = VERSION.exec(String(title == null ? '' : title));
  return m ? m[0] : null;
}
function main(argv) {
  const i = argv.indexOf('--title');
  const title = i < 0 ? '' : (argv[i + 1] || '');
  const v = titleVersion(title);
  if (v) { console.error(`The pull request title has a version number (${v}). Remove it: rebump can change the real version, so the title goes stale.`); return 1; }
  console.log('ok: no version number in the pull request title');
  return 0;
}
if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { titleVersion };
