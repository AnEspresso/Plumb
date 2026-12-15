/* One ERROR line per failure, as JSON, so Cloud Logging reads severity and fields and a
   log-based alert can match message "plumb function error" (docs/alerts.md). Ids and the
   error text only: no tokens, emails or request bodies.
   A request the caller got wrong (a bot on a public URL, a cancelled or reused sign-in link) is
   not a failure: it answers 4xx and writes one WARNING line through logWarning, which the
   ERROR alert never matches. */
'use strict';
function errorEntry(fn, err, ctx) {
  const e = err || {};
  return Object.assign({
    severity: 'ERROR',
    message: 'plumb function error',
    fn: String(fn || ''),
    error: String(e.message || e).slice(0, 300),
    code: e.code === undefined ? undefined : String(e.code),
  }, ctx || {});
}
function logError(fn, err, ctx) {
  try { console.error(JSON.stringify(errorEntry(fn, err, ctx))); } catch (_) {}
}
/* reason is a short fixed word chosen by our code (never a request value), so the line can't carry a secret. */
function warningEntry(fn, reason, ctx) {
  return Object.assign({
    severity: 'WARNING',
    message: 'plumb bad request',
    fn: String(fn || ''),
    reason: String(reason || '').slice(0, 60),
  }, ctx || {});
}
function logWarning(fn, reason, ctx) {
  console.log(JSON.stringify(warningEntry(fn, reason, ctx)));
}
module.exports = { errorEntry, logError, warningEntry, logWarning };
