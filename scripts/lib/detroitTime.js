/* Detroit wall-clock time from Intl, so daylight saving is handled by the time zone data and never by a UTC offset.
 * Shared by the long-run engine (scripts/claudeQueue.js) and the notifier (scripts/claudeNotify.js). Plain Node. */
'use strict';

const ZONE = 'America/Detroit';

function zoned(ms) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const g = (k) => Number(p.find((x) => x.type === k).value);
  return { y: g('year'), m: g('month'), d: g('day'), h: g('hour') % 24, min: g('minute') };
}

/* The instant at which Detroit's clock reads y-m-d h:min. */
function detroitInstant(y, m, d, h, min) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const z = zoned(guess);
    const diff = Date.UTC(z.y, z.m - 1, z.d, z.h, z.min) - want;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

/* The next time it is h:min in Detroit, strictly after `now`. */
function nextAt(now, h, min) {
  const z = zoned(now);
  const today = detroitInstant(z.y, z.m, z.d, h, min);
  if (today > now) return today;
  const t = new Date(Date.UTC(z.y, z.m - 1, z.d + 1));
  return detroitInstant(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), h, min);
}

/* 'Mon', 'Tue' ... in Detroit. */
const weekday = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(new Date(ms));

module.exports = { zoned, detroitInstant, nextAt, weekday };
