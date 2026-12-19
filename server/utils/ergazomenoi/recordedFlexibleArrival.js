'use strict';
const T = require('./employmentProfileTemporal');
const { semanticHistoryRows } = require('./employmentHistoryCanonicalStatus');

// Only this fact survives an unproven contract continuation. No contract end,
// monetary term, departure or employment-cycle identity is changed or inferred.
function recordedFlexibleArrival(date, history = [], employee = {}, { historyOnly = false } = {}) {
    const target = T.day(date);
    if (!target) return null;
    const rows = semanticHistoryRows(history);
    const dated = [...rows, employee];
    const hires = dated.map(row => T.day(row.hmeromhnia_proslhpshs))
        .filter(day => day && day <= target).sort((a, b) => b - a);
    if (!hires.length) return null;
    const hire = +hires[0];
    const cycle = dated.filter(row => +T.day(row.hmeromhnia_proslhpshs) === hire);
    if (cycle.some(row => {
        const departure = T.day(row.hmeromhnia_apoxorhshs);
        return departure && departure < target;
    })) return null;
    const recorded = cycle.filter(row => row !== employee);
    const hasHistoricalValue = recorded.some(row => row.evelikth_proselefsh != null && row.evelikth_proselefsh !== '');
    const minutes = value => value !== null && value !== undefined && String(value).trim() &&
        Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
    const applicable = (historyOnly || hasHistoricalValue ? recorded : cycle).filter(row => {
        const from = T.start(row) || T.day(row.hmeromhnia_proslhpshs);
        const until = T.day(row[T.END]);
        return from && from <= target && (!until || target <= until) &&
            (historyOnly || minutes(row.evelikth_proselefsh) !== null);
    }).sort((a, b) => +(T.start(b) || T.day(b.hmeromhnia_proslhpshs)) -
        +(T.start(a) || T.day(a.hmeromhnia_proslhpshs)));
    if (!applicable.length) return null;
    const from = +(T.start(applicable[0]) || T.day(applicable[0].hmeromhnia_proslhpshs));
    const values = new Set(applicable.filter(row =>
        +(T.start(row) || T.day(row.hmeromhnia_proslhpshs)) === from).map(row => minutes(row.evelikth_proselefsh)));
    return values.size === 1 ? values.values().next().value : null;
}
function effectiveFlexibleArrival(date, history, employee) {
    if (!T.day(date)) return null;
    const historical = recordedFlexibleArrival(date, history, employee, { historyOnly: true });
    if (historical > 0) return historical;
    const current = Number(employee?.evelikth_proselefsh);
    if (Number.isSafeInteger(current) && current > 0) return current;
    return historical ?? (String(employee?.evelikth_proselefsh ?? '').trim() && current === 0 ? 0 : null);
}
module.exports = { recordedFlexibleArrival, effectiveFlexibleArrival };
