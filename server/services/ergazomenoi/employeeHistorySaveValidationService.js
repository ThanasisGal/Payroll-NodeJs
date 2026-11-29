'use strict';

// Save policy only: the existing canonicalizer, coverage verifier and typed
// field registry continue to own historical semantics. No repair is performed.
const C = require('./employeeHistoryAutomaticReconstructionContract');
const { canonicalizeEmployeeHistory } = require('./employeeHistoryCanonicalizationService');
const { verifyEmployeeHistoryAutomaticSettlement, inspectEmployeeHistoryProposedRow } = require('./employeeHistoryAutomaticReconstructionPlannerService');
const { registryEntry } = require('./employeeHistoryCorrectionFieldRegistryService');
const { isInactiveHistoryRow } = require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus');
const labels = require('../../../public/js/ergazomenoi/genika/employeeHistoryFieldLabels');
const { calendarDate } = require('../../utils/ergazomenoi/employmentProfileContract');

function requiredProfileIssues(row) {
    const issues = [];
    const context = { historyId: String(row._id), sequence: row.aa_eggrafhs,
        from: row[C.START], until: row[C.END] };
    for (const id of ['KPK', 'CONTRACT_TYPE', 'CONTRACT_CATEGORY', 'SPECIALTY', 'WORK_DAYS', 'WEEKLY_HOURS', 'DAILY_HOURS']) {
        const entry = registryEntry(id), value = row[entry.fields[0]];
        try { entry.normalize(value); }
        catch { issues.push({ ...context, reason: 'REQUIRED_PROFILE_FIELD', field: entry.fields[0], label: entry.label }); }
    }
    const employmentType = require('../../utils/ergazomenoi/employmentTypeSemantics')
        .resolveEmploymentTypeSemantics(row);
    if (employmentType.status !== 'RESOLVED')
        issues.push({ ...context, reason: 'REQUIRED_PROFILE_FIELD',
            field: 'kathestos_apasxolhshs', label: 'Καθεστώς απασχόλησης' });
    for (const [field,label] of [['typos_ebdomadas','Τύπος εβδομάδας']])
        // The existing work-term canonicalizer deliberately has no
        // five/six-day week label for a recorded one-to-four-day week.
        // Its explicit days/hours remain mandatory above.
        if ((field !== 'typos_ebdomadas' || [5, 6].includes(row.hmeres_ergasias_ebdomadas)) &&
            (typeof row[field] !== 'string' || !row[field].trim()))
            issues.push({ ...context, reason: 'REQUIRED_PROFILE_FIELD', field, label });
    for (const [fields,label] of [
        [['nomimosMisthos','nomimoHmeromisthio','nomimoOromisthio'],'Νόμιμες αποδοχές'],
        [['pragmatikosMisthos','pragmatikoHmeromisthio','pragmatikoOromisthio'],'Πραγματικές αποδοχές']
    ]) if (!fields.some(field => typeof row[field] === 'number' && Number.isFinite(row[field]) && row[field] > 0))
        issues.push({ ...context, reason: 'REQUIRED_PROFILE_FIELD', field: fields[0], label });
    return issues;
}

function inspectEmployeeHistoryProposedRowSave(row) {
    const inspected = inspectEmployeeHistoryProposedRow(row);
    return { issues: [...inspected.issues, ...requiredProfileIssues(row)],
        verification: { unrecordedFacts: inspected.unrecordedFacts } };
}

function inspectEmployeeHistorySave({ scope, currentEmployee, historyRows, includeIssueDetails = false,
    approvedHistoryInput = null }) {
    const Archive = require('./employeeHistoryArchiveStateService');
    const archived = approvedHistoryInput ? Archive.archivedIds(approvedHistoryInput) : new Set();
    if (archived.size) historyRows = historyRows.filter(row => !archived.has(String(row._id)));
    const approval = require('./employeeHistoryMaintenanceApprovalService');
    const approvedHistoryRows = approval.approvedMaintenanceRows(approvedHistoryInput, historyRows);
    const canonicalCurrent = approval.canonicalMaintenanceEmployee(approvedHistoryInput, historyRows, currentEmployee);
    const checked = verifyEmployeeHistoryAutomaticSettlement({ scope, currentEmployee: canonicalCurrent,
        proposedRows: historyRows, requiredHistoryRows: historyRows, strictProfileEvidence: true,
        includeIssueDetails, approvedHistoryRows });
    const issues = includeIssueDetails ? [...(checked.issueDetails || []).map(issue => ({ ...issue, ...(issue.field && labels[issue.field] ? { label: labels[issue.field] } : {}) })),
        ...checked.issues.filter(reason => !checked.issueDetails?.some(issue => issue.reason === reason)).map(reason => ({ reason }))] : checked.issues.map(reason => ({ reason }));
    try {
        const canonical = canonicalizeEmployeeHistory({ scope, currentEmployee: canonicalCurrent, historyRows, strictProfileEvidence: true });
        const nonProfiles = new Set((canonical.classifications || []).filter(item =>
            item.eventTypes?.length && item.eventTypes.every(type => ['HIRE', 'LEGACY_TECHNICAL', 'DEPARTURE'].includes(type)))
            .map(item => item.historyId));
        for (const row of historyRows.filter(row => !isInactiveHistoryRow(row))) {
            const hire = calendarDate(row[C.HIRE]), from = calendarDate(row[C.START]), until = calendarDate(row[C.END]);
            if (from && hire && from < hire || from && until && until < from)
                issues.push({ reason: 'INVALID_TEMPORAL_DATE', historyId: String(row._id), sequence: row.aa_eggrafhs,
                    field: C.START, label: labels[C.START], from: row[C.START], until: row[C.END] });
            if (approvedHistoryRows.has(row)) continue;
            if (nonProfiles.has(String(row._id)) && !row[C.START]) continue;
            issues.push(...requiredProfileIssues(row));
        }
        const terminal = historyRows.filter(row => !isInactiveHistoryRow(row) && row[C.START] &&
            !nonProfiles.has(String(row._id)) && calendarDate(row[C.HIRE])?.getTime() === calendarDate(currentEmployee[C.HIRE])?.getTime())
            .sort((a,b) => calendarDate(a[C.START])-calendarDate(b[C.START])).at(-1);
        if (terminal) {
            const schema = require('../../models/ergazomenoi').ErgazomenoiModel.schema;
            const { equal } = require('./employeeHistoryAutomaticReconstructionApplyContract');
            for (const field of C.PROFILE_FIELDS) {
                if (currentEmployee[field] === undefined || !schema.path(field)) continue;
                // An approved edition may retain blanks or differ from the
                // master. Only a real new master change needs reconciliation.
                if (approvedHistoryRows.has(terminal) && equal(schema.path(field).cast(currentEmployee[field]),
                    schema.path(field).cast(approvedHistoryInput.currentEmployee[field]))) continue;
                // A newly certified historical observation is not a break-change
                // event on the mutable master. An absent master event date cannot
                // contradict an independently certified initial period fact.
                if (field === 'hmeromhnia_isxyos_dialleimatos_apo' && currentEmployee[field] == null &&
                    require('../../utils/ergazomenoi/certifiedHistoryBreakFacts').hasCertifiedHistoryBreakFacts(terminal)) continue;
                if (!equal(schema.path(field).cast(currentEmployee[field]), schema.path(field).cast(terminal[field])))
                    issues.push({ reason: 'CURRENT_PROFILE_MISMATCH', historyId: String(terminal._id),
                        from: terminal[C.START], until: terminal[C.END], field, label: 'Συμφωνία τρεχόντων και τελευταίων ιστορικών όρων' });
            }
        }
        if (!calendarDate(currentEmployee[C.DEPARTURE])) {
            const latest = historyRows.filter(row => !isInactiveHistoryRow(row) && calendarDate(row[C.START]) &&
                calendarDate(row[C.HIRE])?.getTime() === calendarDate(currentEmployee[C.HIRE])?.getTime())
                .sort((a,b) => calendarDate(a[C.START])-calendarDate(b[C.START])).at(-1);
            if (latest && calendarDate(latest[C.END]) && !calendarDate(currentEmployee[C.END]) &&
                !(approvedHistoryRows.has(latest) &&
                    require('./employeeHistoryAutomaticReconstructionApplyContract').equal(
                        currentEmployee[C.END], approvedHistoryInput.currentEmployee[C.END])))
                issues.push({ reason: 'ACTIVE_PERIOD_NOT_OPEN', historyId: String(latest._id), from: latest[C.START], until: latest[C.END] });
        }
    } catch (error) { issues.push({ reason: error.code || 'HISTORY_VALIDATION_FAILED' }); }
    const clean = checked.status === 'CLEAN' && issues.length === 0;
    return { status: clean ? archived.size ? 'MANAGEMENT_RESOLVED' : 'CLEAN' : 'LEGACY_REVIEW_REQUIRED',
        accessMode: checked.status === 'CLEAN' && issues.length === 0 ? 'NORMAL' : 'READ_ONLY',
        ...(archived.size ? { managementResolved: clean, historyCertified: false, archivedFindingCount: archived.size } : {}),
        cleanupRequired: !checked.canonicalIdempotent, issues, verification: checked };
}

function historySaveFailure(inspection, legacy = false) {
    const issue = inspection.issues.find(item => item.field) || inspection.issues[0] || {};
    const fmt = value => calendarDate(value)?.toISOString().slice(0,10) || 'χωρίς καταγεγραμμένη ημερομηνία';
    const detail = issue.field ? `Η εγγραφή ${issue.sequence || issue.historyId}, περίοδος ${fmt(issue.from)} έως ${fmt(issue.until)}, δεν έχει έγκυρο πεδίο «${issue.label}».`
        : inspection.verification?.coverageGaps?.length ? `Λείπει ιστορική κάλυψη από ${fmt(inspection.verification.coverageGaps[0].from)} έως ${fmt(inspection.verification.coverageGaps[0].to)}.`
            : 'Οι περίοδοι ή οι όροι του Ιστορικού δεν επιβεβαιώθηκαν ως πλήρεις και χωρίς συγκρούσεις.';
    const code = legacy ? 'EMPLOYEE_SAVE_LEGACY_HISTORY_READ_ONLY' : 'EMPLOYEE_SAVE_HISTORY_NOT_CLEAN';
    return Object.assign(new Error(`Η οριστική αποθήκευση σταμάτησε. ${detail} Δεν αποθηκεύτηκε καμία αλλαγή.\n` +
        '1. Ελέγξτε τις αναφερόμενες ημερομηνίες και τα υποχρεωτικά στοιχεία.\n' +
        '2. Για παλαιό προβληματικό Ιστορικό αποθηκεύστε μόνο ανεξάρτητα στοιχεία και ζητήστε τεκμηριωμένο έλεγχο από διαχειριστή.\n' +
        `Κωδικός αναφοράς: ${code}.`), { code, statusCode: 409, historyValidation: inspection });
}
function assertEmployeeHistorySaveClean(input) {
    const inspection = inspectEmployeeHistorySave(input);
    if (!require('./employeeHistoryArchiveStateService').managementReady(inspection)) throw historySaveFailure(inspection);
    return inspection;
}
function isVerifiedHistoryRetirement({ scope, currentEmployee, currentPatch, physicalPlan, diagnostics }) {
    if (diagnostics?.operation !== 'EMPLOYEE_HISTORY_SAFE_CORRECTION' || diagnostics.intent !== 'REMOVE_ROW' ||
        !diagnostics.planFingerprint || Object.keys(currentPatch).length || physicalPlan.rowsToInsert.length ||
        physicalPlan.rowsToDelete.length || physicalPlan.rowsToUpdate.length !== 1 ||
        physicalPlan.beforeRows.length !== physicalPlan.finalRows.length) return false;
    const { equal } = require('./employeeHistoryAutomaticReconstructionApplyContract');
    const update = physicalPlan.rowsToUpdate[0];
    const allowed = ['employment_history_canonical_status','employment_history_canonical_survivor_id','updatedAt'];
    if (Object.keys(update.patch).some(field => !allowed.includes(field)) ||
        update.patch.employment_history_canonical_status !== 'REDUNDANT_REFERENCED') return false;
    const survivor = require('./employeeHistoryCorrectionPolicyService').verifiedRedundantSurvivor({
        scope, currentEmployee, historyRows: physicalPlan.beforeRows, targetHistoryId: update.historyId });
    if (!survivor || String(update.patch.employment_history_canonical_survivor_id) !== String(survivor._id)) return false;
    return physicalPlan.beforeRows.every(before => {
        const after = physicalPlan.finalRows.find(row => String(row._id) === String(before._id));
        return after && equal(after, String(before._id) === String(update.historyId) ? { ...before, ...update.patch } : before);
    });
}
module.exports = { inspectEmployeeHistorySave, inspectEmployeeHistoryProposedRowSave, assertEmployeeHistorySaveClean, historySaveFailure, isVerifiedHistoryRetirement };
