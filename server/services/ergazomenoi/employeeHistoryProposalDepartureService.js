'use strict';

// Manual proposals reuse the dedicated departure planner. They never create a
// first departure, cancel a departure, rehire, or move a terms boundary by echo.
const A = require('./employeeHistoryAutomaticReconstructionApplyContract');
const C = require('./employeeHistoryAutomaticReconstructionContract');
const P = require('./employeeHistoryApprovedProposalContract');
const D = require('./employeeDepartureDateCorrectionPlannerService');
const Guidance = require('./employeeHistoryProposalDepartureGuidance');
const { calendarDate } = require('../../utils/ergazomenoi/employmentProfileContract');
const { effectiveStart } = require('../../utils/ergazomenoi/employmentProfileHistory');
const { semanticHistoryRows } = require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');
const { canonicalizeEmployeeHistory, CANONICAL_STATUSES } = require('./employeeHistoryCanonicalizationService');
const day = value => calendarDate(value)?.toISOString().slice(0, 10) || null;
const id = row => String(row?._id || '');

function editable(input, original) {
    if (!original || input.currentEmployee?.archived === true ||
        !semanticHistoryRows([original]).length) return false;
    const hire = day(original[C.HIRE]);
    if (!hire) return false;
    const sameCurrent = hire === day(input.currentEmployee[C.HIRE]);
    if (sameCurrent && !day(input.currentEmployee[C.DEPARTURE])) return false;
    if (day(original[C.DEPARTURE])) return true;
    if (!sameCurrent) return false;
    const rows = semanticHistoryRows(require('./employeeHistoryProposalReadService').proposalHistoryState(input).historyRows)
        .filter(row => day(row[C.HIRE]) === hire);
    return !rows.some(row => day(row[C.DEPARTURE]) ||
        day(effectiveStart(row)) > day(effectiveStart(original)));
}

function prepare({ input, original, candidate, patch, evidence }) {
    if (!Object.hasOwn(patch, C.DEPARTURE)) return null;
    if (!editable(input, original) || !day(candidate[C.DEPARTURE])) throw Guidance.failure('LIFECYCLE',
        day(original?.[C.HIRE]) === day(input.currentEmployee?.[C.HIRE]) && !day(input.currentEmployee?.[C.DEPARTURE]) ?
            'NO_RECORDED_DEPARTURE' : 'SPECIAL_PROCESS');
    // The lifecycle planner sees only the explicitly reviewed departure/end
    // corrections. All other editable facts keep the normal Editor checks.
    const temporalPatch = Object.fromEntries(Object.entries(patch).filter(([field]) => [C.DEPARTURE, C.END].includes(field)));
    const temporalCandidate = { ...original, ...temporalPatch };
    const hire = day(original[C.HIRE]), requested = day(candidate[C.DEPARTURE]);
    if (!hire || requested < hire) throw Guidance.failure('DATES', 'DATE', { check: 'BEFORE_HIRE' });
    const projected = require('./employeeHistoryProposalReadService').proposalHistoryState(input).historyRows;
    const active = semanticHistoryRows(projected);
    const cycleRows = active.filter(row => day(row[C.HIRE]) === hire);
    const sameCurrent = hire === day(input.currentEmployee[C.HIRE]);
    const storedCurrentDeparture = sameCurrent ? day(input.currentEmployee[C.DEPARTURE]) : null;
    const oldDeparture = day(original[C.DEPARTURE]);
    // A current open relationship remains open: a historical proposal cannot
    // deactivate it, even when a stale historical row still carries a date.
    if (sameCurrent && !storedCurrentDeparture) throw Guidance.failure('LIFECYCLE', 'NO_RECORDED_DEPARTURE');
    const departures = cycleRows.filter(row => day(row[C.DEPARTURE]));
    const missing = !oldDeparture;
    if (missing && !String(evidence || '').trim()) throw Guidance.failure('DEPARTURE_EVIDENCE', 'EVIDENCE_REQUIRED');
    if (missing && (!sameCurrent || requested !== storedCurrentDeparture || departures.length ||
        cycleRows.some(row => day(effectiveStart(row)) > day(effectiveStart(original)))))
        throw Guidance.failure('DEPARTURE_EVIDENCE', 'EVIDENCE_MISMATCH');
    if (!missing && (departures.length !== 1 || id(departures[0]) !== id(original)))
        throw Guidance.failure('LIFECYCLE', 'SPECIAL_PROCESS');

    // Build a cycle-local planning view for an old, already closed relationship.
    // The real current Employee is never replaced by this view or written back.
    const profile = [...cycleRows].filter(row => day(effectiveStart(row)))
        .sort((a, b) => day(effectiveStart(a)).localeCompare(day(effectiveStart(b)))).at(-1) || original;
    const planningCurrent = sameCurrent ? input.currentEmployee : { ...profile,
        ...input.scope, [C.HIRE]: original[C.HIRE], [C.DEPARTURE]: original[C.DEPARTURE], energos: false };
    const matchingCurrent = storedCurrentDeparture === requested && oldDeparture !== storedCurrentDeparture;
    const planningRows = missing || matchingCurrent ? projected.map(row => id(row) === id(original) ? temporalCandidate : row) : projected;
    const plan = D.planEmployeeDepartureDateCorrection({ scope: input.scope,
        currentEmployee: planningCurrent, completeHistoryRows: planningRows,
        requestedDepartureDate: requested, protectedReferences: input.protectedReferenceSummary,
        departureAuditContext: input.departureAuditContext || [],
        // Historical corrections must never be rewritten from today's master.
        // Keep the existing strict canonical checks on the closed relationship.
        canonicalizer: args => canonicalizeEmployeeHistory({ ...args, strictProfileEvidence: true }) });
    if (![D.PLAN_STATUSES.APPLYABLE_DEPARTURE_ONLY, D.PLAN_STATUSES.APPLYABLE_WITH_PROVEN_CLAMP, D.PLAN_STATUSES.NO_OP].includes(plan.status)) {
        throw Guidance.plannerFailure(plan, { input, original, candidate, projected });
    }
    // Only the selected row and explicitly reviewed dates may change. A
    // coordinated change of another row stays in protected maintenance.
    if (Object.keys(plan.currentPatch).some(field => ![C.DEPARTURE, C.END, 'employment_departure_restore'].includes(field)) ||
        Object.entries(plan.historyPatches).some(([key, values]) => key !== id(original) ||
            Object.keys(values).some(field => ![C.DEPARTURE, C.END].includes(field) || !Object.hasOwn(patch, field) || !A.equal(patch[field], values[field])))) throw Guidance.separateFailure(plan, original, patch);
    if (Object.hasOwn(plan.currentPatch, C.END) &&
        (!Object.hasOwn(patch, C.END) || !A.equal(patch[C.END], plan.currentPatch[C.END])))
        throw Guidance.separateFailure(plan, original, patch);
    const currentPatch = sameCurrent && storedCurrentDeparture !== requested ? plan.currentPatch : {};
    const proposedCurrent = { ...input.currentEmployee, ...currentPatch };
    const proposedRows = projected.map(row => id(row) === id(original) ? candidate : row);
    // Includes the real next hire and every cycle, rather than only the local view.
    try { buildEmploymentCycles({ currentEmployee: proposedCurrent, history: proposedRows }); }
    catch (error) { error.departureGuidance = { type: 'PLANNER_BLOCKED', reason: error.code }; throw error; }
    const canonical = canonicalizeEmployeeHistory({ scope: input.scope, currentEmployee: proposedCurrent, historyRows: proposedRows, strictProfileEvidence: true });
    if (canonical.status !== CANONICAL_STATUSES.CLEAN || canonical.cleanupRequired || !canonical.idempotent)
        throw Guidance.plannerFailure({ ...plan, reason: canonical.diagnostics?.reason || 'FINAL_CANONICAL_STATE_NOT_CLEAN',
            canonicalResult: canonical }, { input, original, candidate, projected });
    return { operation: D.OPERATION, oldDeparture, newDeparture: requested, missing,
        plannerFingerprint: plan.planFingerprint, temporalPatch, candidateFingerprint: A.hash(candidate), currentPatch };
}

async function loadAuditContext(input, auditModel, session = null) {
    if (!auditModel) return;
    input.departureAuditContext = await auditModel.find({
        ...Object.fromEntries(C.SCOPE_FIELDS.map(field => ['employeeScope.' + field, input.scope[field]])),
        'employeeScope.employee_id': input.currentEmployee._id
    }).sort({ repairedAt: -1, _id: -1 }).limit(100).session(session).lean();
}

function verifyCurrent(input, audit) {
    const correction = audit.diagnostics.departureCorrection;
    if (!correction || !Object.keys(correction.currentPatch).length) return;
    if (!input.currentEmployee || day(input.currentEmployee[C.DEPARTURE]) !== correction.newDeparture ||
        day(input.currentEmployee[C.HIRE]) !== day(audit.currentBefore[C.HIRE]) ||
        !A.equal(input.currentEmployee.energos, audit.currentBefore.energos) ||
        Object.entries(correction.currentPatch).some(([field, value]) => !A.equal(input.currentEmployee[field], value))) throw P.failure('VERIFICATION');
}

module.exports = { editable, prepare, loadAuditContext, verifyCurrent };
