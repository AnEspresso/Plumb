/* The dates in the page pictures, worked out from today so they never look old (the Example build does the same).
 *   <span data-when="-2">Dec 22</span>          one day, 2 workdays back
 *   <span data-when="-3:0">Dec 21 – Dec 24</span>   from 3 workdays back to today
 *   data-as="day" adds the weekday, data-as="year" adds the year (the way the app prints a sheet).
 * Counted in workdays so a crew is never pictured on a weekend or a holiday. 0 is today, or the last workday when today is
 * a day off. <span data-year> gets the current year. The words typed in the page show only if scripts are off. Tested in scripts/harness-tests/siteFacts.test.js.
 */
(function (root) {
  'use strict';
  var EN = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  var ES = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' '); /* the packet page's own (app/p-es.js) */
  var DAYS = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
  /* New Year's Day, Memorial Day (last Monday of May), July 4, Labor Day (first Monday of September), Thanksgiving (fourth
   * Thursday of November) and Christmas */
  function holiday(d) {
    var m = d.getMonth(), n = d.getDate(), day = d.getDay();
    return (m === 0 && n === 1) || (m === 4 && day === 1 && n > 24) || (m === 6 && n === 4) ||
      (m === 8 && day === 1 && n < 8) || (m === 10 && day === 4 && n > 21 && n < 29) || (m === 11 && n === 25);
  }
  function off(d) { return !(d.getDay() % 6) || holiday(d); }
  function workday(n, now) {
    var d = new Date(now.getFullYear(), now.getMonth(), now.getDate()), step = n < 0 ? -1 : 1, left = Math.abs(n);
    while (off(d)) d.setDate(d.getDate() - 1); /* 0 */
    while (left) { d.setDate(d.getDate() + step); if (!off(d)) left--; }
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
  function fill(scope, lang, now) {
    [].forEach.call(scope.querySelectorAll('[data-when]'), function (e) { e.textContent = text(e.getAttribute('data-when'), e.getAttribute('data-as'), now, lang); });
    [].forEach.call(scope.querySelectorAll('[data-year]'), function (e) { e.textContent = String((now || new Date()).getFullYear()); });
  }
  if (typeof module === 'object' && module.exports) { module.exports = { text: text, fill: fill }; return; }
  root.SiteDates = { text: text, fill: fill };
  fill(root.document);
})(this);
