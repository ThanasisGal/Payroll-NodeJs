'use strict';

const DATES = ['2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06'];

function range(date, clock, minutes, offset = '+03:00', extra = {}) {
    const start = Date.parse(date + 'T' + clock + ':00' + offset) / 1000;
    return { start, end: start + minutes * 60, sourceRef: 'synthetic-' + date + '-' + clock, ...extra };
}

function week(minutes, { workdays = 5, dates = DATES, roles = {}, terms = {}, offset = '+03:00', ...extra } = {}) {
    return {
        from: dates[0], through: dates.at(-1), workDayBasis: 'CALENDAR',
        days: dates.map((date, index) => ({
            date, coverage: 'CERTIFIED', role: roles[index] ?? (index < workdays ? 'REGULAR' : 'REST'),
            terms: { type: 'FULL', regime: 'GENERAL', workdays, ...terms }
        })),
        intervals: minutes.flatMap((value, index) => value > 0 ? [range(dates[index], '08:00', value, offset)] : []),
        ...extra
    };
}

function regression30(monday = 460) {
    const input = week([monday, 513, 0, 534, 484, 638, 475], {
        roles: { 2: 'REST', 5: 'REGULAR', 6: 'SIXTH' }
    });
    input.days[6].sixthKind = 'VIOLATION';
    return input;
}

function declarationEvidence(input, { usedSeconds = 0, mode = 'PREDECLARED',
    rest = 'PASS', timeLimits = 'PASS', completeAnnual = true, declarations = true, approvals = [] } = {}) {
    const first = input.intervals[0];
    const last = input.intervals.at(-1);
    const asOf = last.end + 600;
    return {
        asOf,
        annual: [{ year: input.from.slice(0, 4), before: input.from + 'T00:00:00+03:00',
            usedSeconds, complete: completeAnnual, reference: 'synthetic-annual-register' }],
        days: input.days.map(day => ({
            date: day.date, mode, rest, timeLimits, approvalsComplete: true, reference: 'synthetic-evidence-' + day.date
        })),
        declarations: declarations ? [{
            start: first.start, end: first.end, mode, active: true,
            received: mode === 'PREDECLARED' ? first.start - 60 : first.end + 60,
            sourceRef: 'synthetic-declaration'
        }] : [],
        approvals
    };
}

module.exports = { DATES, week, range, regression30, declarationEvidence };
