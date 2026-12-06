'use strict';
const { isPastDeadline } = require('./apasxoliseisPeriodControlService');
// WTOLeave: within the calendar month following the month of granting leave.
// Independent leave rule, documented by the Labour Inspectorate:
// https://www.hli.gov.gr/ergasiakes-scheseis/ergodotes-ergasiakes-scheseis/ypochreoseis-2/adeia/
function wtoLeaveSubmissionWindow(referenceDate, now = new Date()) {
    const reference = new Date(referenceDate);
    if (!Number.isFinite(+reference)) throw new TypeError('INVALID_WTOLEAVE_REFERENCE_DATE');
    const deadline = new Date(Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth() + 2, 0));
    return { submission_deadline: deadline.toISOString().slice(0, 10),
        submission_past_deadline: isPastDeadline(deadline, now) };
}
module.exports = { wtoLeaveSubmissionWindow };
