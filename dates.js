/* The dates in the page pictures, worked out from today so they never look old (the Example build does the same).
 *   <span data-when="-2">Dec 22</span>          one day, 2 workdays back
 *   <span data-when="-3:0">Dec 21 – Dec 24</span>   from 3 workdays back to today
 *   data-as="day" adds the weekday, data-as="year" adds the year (the way the app prints a sheet).
 * Counted in workdays so a crew is never pictured on a Sunday. 0 is always today. The words typed in the page show only if
 * scripts are off. Tested in scripts/harness-tests/siteFacts.test.js.
 */
(function (root) {
  'use strict';
  var EN = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  var ES = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' '); /* the packet page's own (app/p-es.js) */
  var DAYS = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
  function workday(n, now) {
    var d = new Date(now.getFullYear(), now.getMonth(), now.getDate()), step = n < 0 ? -1 : 1, left = Math.abs(n);
    while (left) { d.setDate(d.getDate() + step); if (d.getDay() % 6) left--; }
    return d;
  }
  function one(n, as, now, lang) {
    var d = workday(Number(n), now);
    if (lang === 'es') return d.getDate() + ' ' + ES[d.getMonth()];
    return (as === 'day' ? DAYS[d.getDay()] + ', ' : '') + EN[d.getMonth()] + ' ' + d.getDate() + (as === 'year' ? ', ' + d.getFullYear() : '');
  }
  function text(when, as, now, lang) {
    return String(when).split(':').map(function (n) { return one(n, as, now || new Date(), lang); }).join(' – ');
  }
  function fill(scope, lang) {
    [].forEach.call(scope.querySelectorAll('[data-when]'), function (e) { e.textContent = text(e.getAttribute('data-when'), e.getAttribute('data-as'), null, lang); });
  }
  if (typeof module === 'object' && module.exports) { module.exports = { text: text }; return; }
  root.SiteDates = { text: text, fill: fill };
  fill(root.document);
})(this);
