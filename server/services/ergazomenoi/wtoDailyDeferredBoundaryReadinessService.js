'use strict';

const { dateKey } = require('./wtoDailySubmissionProjectionService');
const { RESOLUTION_KIND, hasValidResolutionFingerprint } = require('./deferredCrossPeriodRepoResolutionService');
const { projectionFingerprint } = require('./wtoDailyAccountingOverlayService');
const { resolveEffectiveDeferredCrossPeriodDecision } =
    require('./deferredCrossPeriodRepoDecisionRevisionService');

const READY = 'READY';
const REQUIRED = 'WTODAILY_DEFERRED_BOUNDARY_RESOLUTION_REQUIRED';

function affectsPeriod(deferredWeek, start, end) {
    // The period containing Sunday owns the complete natural-week review.
    const weekEnd = dateKey(deferredWeek?.week_end);
    return weekEnd >= start && weekEnd <= end;
}

function isValidDecision(decision, deferredWeekId, start, end) {
    if (decision?.resolution_kind !== RESOLUTION_KIND || decision?.deferred_week_id !== deferredWeekId ||
        decision?.resolution_status !== 'RESOLVED' || decision?.conflict === true || decision?.stale === true ||
        !hasValidResolutionFingerprint(decision)) return false;
    const matchingProjections = (decision.period_projections || []).filter((item) =>
        dateKey(item.period_start) === start && dateKey(item.period_end) === end);
    if (matchingProjections.length !== 1) return false;
    const projection = matchingProjections[0];
    if (projectionFingerprint(projection) !== projection.projection_fingerprint) return false;
    return (projection.accounting_rows || []).every((row) => {
        const key = dateKey(row.hmeromhnia || row.date);
        return key >= start && key <= end;
    });
}

function resolveWtoDailyDeferredBoundaryReadiness({ deferredWeeks = [], decisions = [], periodStart, periodEnd, employees = [], dailyResults = [] } = {}) {
    const start = dateKey(periodStart, 'period start');
    const end = dateKey(periodEnd, 'period end');
    const affected = deferredWeeks.filter((week) => affectsPeriod(week, start, end));
    const requiredWeeks = affected.filter((week) => week.requirement_status === 'REQUIRED');
    const unresolved = requiredWeeks.filter((week) => {
        const deferredWeekId = String(week.deferred_week_id || '');
        const candidates = (decisions || []).filter((decision) =>
            decision?.resolution_kind === RESOLUTION_KIND && decision?.deferred_week_id === deferredWeekId);
        try {
            const effective = resolveEffectiveDeferredCrossPeriodDecision(candidates, deferredWeekId);
            return !effective || !isValidDecision(effective, deferredWeekId, start, end);
        } catch {
            return true;
        }
    });
    const pending = unresolved.map((week) => {
        const source = dailyResults.find(row => String(row.effective_profile_employee_id || row.employee_id || row.effective_profile_resolved?.profile_employee_id || '') === String(week.employee_id));
        const employee = employees.find(item => String(item._id || '') === String(week.employee_id) ||
            source && String(item.kodikos) === String(source.kodikos)) || {};
        const label = [employee.kodikos || source?.kodikos, employee.eponymo, employee.onoma].filter(Boolean).join(' ') || String(week.employee_id || '');
        const date = value => String(value || '').slice(0, 10).split('-').reverse().join('/');
        const missingDates = week.assessment_error?.missing_dates || [];
        const assessmentCode = week.assessment_error?.code;
        let explanation = 'εκκρεμεί έγκυρη απόφαση για τη μεταφορά ρεπό.';
        let nextAction = 'Ανοίξτε την οριακή εβδομάδα και καταχωρίστε την απαιτούμενη απόφαση μεταφοράς ρεπό.';
        if (week.assessment_error) {
            explanation = 'η ανάγκη μεταφοράς ρεπό παραμένει ανεπιβεβαίωτη.';
            nextAction = 'Ελέγξτε τα στοιχεία της εβδομάδας και επαναλάβετε τον έλεγχο της ανάγκης μεταφοράς ρεπό.';
        }
        if (assessmentCode === 'ERGANI_CALCULATION_REQUIRED') {
            explanation = 'εκκρεμεί επιβεβαίωση του υπολογισμού και η ανάγκη μεταφοράς ρεπό παραμένει ανεπιβεβαίωτη.';
            nextAction = 'Ελέγξτε τις εκκρεμότητες του Υπολογισμού Απασχολήσεων και επαναλάβετε τον έλεγχο της εβδομάδας με επίκαιρα αποτελέσματα.';
        }
        if (assessmentCode === 'DEFERRED_RESOLUTION_FULL_WEEK_REQUIRED') {
            explanation = missingDates.length ? `λείπουν πλήρη στοιχεία για τις ημερομηνίες ${missingDates.map(date).join(', ')}.`
                : 'τα ημερήσια στοιχεία της εβδομάδας είναι ελλιπή ή διπλά.';
        }
        return { ...week, resolution_status: 'REQUIRED', employee: label, employee_id: String(week.employee_id || ''), employee_kodikos: employee.kodikos || source?.kodikos || '',
            deferred_week_id: String(week.deferred_week_id || ''),
            source_candidates: week.source_candidates || [], target_candidates: week.target_candidates || [],
            assessment_error: week.assessment_error || null,
            week_start: week.week_start, week_end: week.week_end, missing_dates: missingDates,
            message: `Εργαζόμενος ${label}, εβδομάδα ${date(week.week_start)}–${date(week.week_end)}: ` +
                `${explanation} 1. Μεταβείτε στον «Έλεγχο Απασχολήσεων», στην περίοδο που περιλαμβάνει την ${date(week.week_end)}. ` +
                `2. ${nextAction} ` +
                '3. Επιστρέψτε στην αρχική περίοδο και ελέγξτε ξανά τη διαθεσιμότητα αποστολής. Δεν αποθηκεύτηκε καμία αλλαγή. ' +
                `Κωδικός αναφοράς: ${assessmentCode || REQUIRED}.` };
    });
    return Object.freeze({ status: unresolved.length ? REQUIRED : READY,
        pending: Object.freeze(pending),
        boundary_statuses: Object.freeze(affected.map((week) => ({ deferred_week_id: String(week.deferred_week_id || ''),
            status: week.requirement_status !== 'REQUIRED' ? (week.requirement_status || 'NOT_REQUIRED') :
                unresolved.includes(week) ? 'REQUIRED' : 'RESOLVED' }))),
        unresolved_deferred_week_ids: Object.freeze(unresolved.map((week) => String(week.deferred_week_id || ''))) });
}

module.exports = { READY, REQUIRED, resolveWtoDailyDeferredBoundaryReadiness };
