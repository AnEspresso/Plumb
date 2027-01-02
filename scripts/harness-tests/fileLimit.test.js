#!/usr/bin/env node
/* The size limit the app refuses a document at is the one the server refuses it at (P3-125, test sweep 12/30).
 *
 * storage.rules takes a file under 25 MB. The app did not know that, so a 26 MB plan said "Document uploaded" and never reached
 * the server. The app now refuses it first (DOC_MAX in app/plumb.js). If either number moves alone, this fails: a smaller limit in
 * the rules brings the silent loss back, and a larger one refuses files the server would take.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

const problems = [];
const mb = (m) => Number(m[1]);
const app = [...read('app/plumb.js').matchAll(/^const DOC_MAX=(\d+)\*1024\*1024;/gm)].map(mb);
if (app.length !== 1) problems.push('app/plumb.js should name DOC_MAX once, in whole MB; found ' + app.length);

for (const file of ['storage.rules', 'storage-next.rules']) {
  const rules = read(file);
  /* the two checks a document goes through: okUpload (a PDF or a picture) and officeDocOk (Word and Excel) */
  for (const fn of ['okUpload', 'officeDocOk']) {
    const at = rules.indexOf('function ' + fn + '()');
    const m = at < 0 ? null : /request\.resource\.size < (\d+) \* 1024 \* 1024/.exec(rules.slice(at, rules.indexOf('}', at)));
    if (!m) problems.push(file + ': ' + fn + ' no longer says "request.resource.size < N * 1024 * 1024"');
    else if (mb(m) !== app[0]) problems.push(file + ': ' + fn + ' takes files under ' + mb(m) + ' MB, the app refuses them at ' + app[0] + ' MB');
  }
}

if (problems.length) { problems.forEach((p) => console.log('FAIL ' + p)); process.exit(1); }
console.log('ok the app and the storage rules refuse a document at the same size (' + app[0] + ' MB)');
