/* Phone alerts through ntfy, shared by scripts/claudeNotify.js and scripts/workReadyPing.js (the fallback when the
 * coordinator ping is lost). Plain Node, no packages.
 *
 * One JSON POST to the server root. On public ntfy.sh the topic is the only password, so it goes only inside the
 * JSON body: never in a URL, a log line, an argument list or error text, and the reply (which could echo it) is never
 * read into a message. From 10 PM (11 PM before a day off) to 6 AM Detroit every push goes at low priority (listed, no sound).
 * An ordinary push is never held. The one thing that waits for 6 AM is a long-run digest (scripts/claudeNotify.js).
 */
'use strict';
const http = require('http');
const https = require('https');

const LOW = 2;
const NORMAL = 3;
const HIGH = 4;
const TOPIC_OK = /^[A-Za-z0-9_-]{1,64}$/;

/* The hour in Detroit from Intl, so daylight saving is handled by the time zone data, never a UTC offset. */
function detroitHour(ms) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms))) % 24;
}
/* Quiet hours run from `start` (10 PM, or 11 PM before a day off, the long-run form carries that choice) to 6 AM. */
const isQuiet = (ms, start) => { const h = detroitHour(ms); return h >= (start === 23 ? 23 : 22) || h < 6; };
const priorityFor = (level, ms, start) => (isQuiet(ms, start) ? LOW : level);

/* Never throws. Resolves { ok, code?, why? }. */
function ntfyPost({ base, topic, push, timeoutMs }) {
  return new Promise((resolve) => {
    if (!topic) return resolve({ ok: false, why: 'no topic' });
    let u;
    try { u = new URL('/', base || 'https://ntfy.sh'); } catch (e) { return resolve({ ok: false, why: 'NTFY_URL is not a URL' }); }
    const body = { topic, title: push.title, message: push.message, priority: push.priority };
    if (push.tags && push.tags.length) body.tags = push.tags;
    if (/^https:\/\/\S+$/.test(push.click || '')) body.click = push.click;
    const data = JSON.stringify(body);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method: 'POST', timeout: timeoutMs || 15000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, code: res.statusCode }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, why: 'timed out' }); });
    req.on('error', (e) => resolve({ ok: false, why: String(e && e.code || 'could not connect') }));
    req.end(data);
  });
}

module.exports = { LOW, NORMAL, HIGH, TOPIC_OK, detroitHour, isQuiet, priorityFor, ntfyPost };
