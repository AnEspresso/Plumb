/* Checks that report and never block (notify-build-2, item 15). A pull request's verdict, for the done ping and for the
 * phone alerts, comes from the REQUIRED checks only: a report-only check that is slow (the Stryker mutation job took
 * about 37 minutes, so run 49598261630's ping waited 1,519 s instead of about 65 s) or red must not hold up or turn
 * the verdict. Names are the job names GitHub shows ("mutation"), with or without the workflow in front.
 * scripts/workflowGuard.test.js checks that money.yml's mutation job is on this list.
 */
'use strict';

const REPORT_ONLY = ['mutation'];

const isReportOnly = (name) => {
  const n = String(name || '').trim().toLowerCase();
  return REPORT_ONLY.some((r) => n === r || n.endsWith(' / ' + r));
};

/* Keep only the required checks. Works on any list of objects with a `name`. */
const requiredOnly = (items) => (items || []).filter((c) => !isReportOnly(c && c.name));

module.exports = { REPORT_ONLY, isReportOnly, requiredOnly };
