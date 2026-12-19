'use strict';

const { READY, REQUIRED, resolveWtoDailyDeferredBoundaryReadiness } =
    require('./wtoDailyDeferredBoundaryReadinessService');
const { applyWtoDailyAccountingOverlay } = require('./wtoDailyAccountingOverlayService');
const { buildWtoDailySubmissionProjection } = require('./wtoDailySubmissionProjectionService');
const { filterEligibleApologistikosSource, buildCanonicalApologistikosRows, buildReportFromCanonical } =
    require('./apologistikosPinakasControlReportService');

function integrationError(code, message, details = {}) {
    return Object.assign(new Error(message || code), { code, statusCode: 409, details });
}
function prepareFinalWtoDailyCanonicalControl({ frozenSnapshot, deferredWeeks, decisions,
    periodStart, periodEnd, loanIntervals } = {}) {
    const readiness = resolveWtoDailyDeferredBoundaryReadiness({ deferredWeeks, decisions,
        periodStart, periodEnd, employees: frozenSnapshot?.employees, dailyResults: frozenSnapshot?.daily_results });
    if (readiness.status !== READY) throw integrationError(REQUIRED,
        'Η αποστολή σταμάτησε επειδή εκκρεμεί ο έλεγχος ολόκληρης εβδομάδας. ' + readiness.pending.map(item => item.message).join(' '), readiness);
    const overlayedRows = applyWtoDailyAccountingOverlay({ frozenDailyResults: frozenSnapshot?.daily_results,
        periodStart, periodEnd, decisions });
    const eligibleSource = filterEligibleApologistikosSource({ rows: overlayedRows,
        employees: frozenSnapshot?.employees || [], requireFrozenEligibility: true, loanIntervals });
    const canonicalRows = buildCanonicalApologistikosRows({ ...eligibleSource, normalizeAdjacent: false });
    const criteria = { ypokatasthma: String(frozenSnapshot?.scope?.ypokatasthma || '').padStart(4, '0'),
        startIso: String(periodStart instanceof Date ? periodStart.toISOString().slice(0, 10) : periodStart).slice(0, 10),
        endIso: String(periodEnd instanceof Date ? periodEnd.toISOString().slice(0, 10) : periodEnd).slice(0, 10) };
    return Object.freeze({ readiness, rows: eligibleSource.rows, canonicalRows,
        controlReport: buildReportFromCanonical({ canonicalRows, criteria }) });
}

function prepareFinalWtoDailyInput({ frozenSnapshot, deferredWeeks, decisions, periodStart,
    periodEnd, branch, comments = '', loanIntervals, projector = buildWtoDailySubmissionProjection } = {}) {
    const prepared = prepareFinalWtoDailyCanonicalControl({ frozenSnapshot, deferredWeeks,
        decisions, periodStart, periodEnd, loanIntervals });
    return Object.freeze({ ...prepared, projection: projector({ canonicalRows: prepared.canonicalRows,
        branch, periodStart, periodEnd, comments }) });
}

// Control printing is read-only; final submission continues through the strict preparation above.
function prepareWtoDailyControlReport(options = {}) {
    try { return prepareFinalWtoDailyCanonicalControl(options); }
    catch (error) {
        if (error.code !== REQUIRED) throw error;
        const resolvedIds = new Set(error.details.boundary_statuses.filter(item => item.status === 'RESOLVED')
            .map(item => item.deferred_week_id));
        const rows = applyWtoDailyAccountingOverlay({ frozenDailyResults: options.frozenSnapshot?.daily_results,
            periodStart: options.periodStart, periodEnd: options.periodEnd,
            decisions: (options.decisions || []).filter(item => resolvedIds.has(item.deferred_week_id)) });
        const eligible = filterEligibleApologistikosSource({ rows,
            employees: options.frozenSnapshot?.employees || [], requireFrozenEligibility: true, loanIntervals: options.loanIntervals });
        return { readiness: error.details, canonicalRows: buildCanonicalApologistikosRows({ ...eligible, normalizeAdjacent: false }),
            pendingInstructions: error.details.pending.map(item => item.message), controlOnly: true };
    }
}
module.exports = { prepareFinalWtoDailyCanonicalControl, prepareFinalWtoDailyInput, prepareWtoDailyControlReport };
