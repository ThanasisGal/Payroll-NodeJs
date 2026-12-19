'use strict';
const mongoose = require('mongoose');
const { canonicalize, hashCanonical: hash } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { normalizeScope } = require('./apasxoliseisPeriodControlService');
const { filterEligibleApologistikosSource, buildCanonicalApologistikosRows, buildReportFromCanonical } = require('./apologistikosPinakasControlReportService');
const { buildWtoDailySubmissionProjection, buildWTODayilyAPayload, serializeWtoDailyProjection, flattenWtoDailyPayloadFacts, dateKey } = require('./wtoDailySubmissionProjectionService');
const { assertAccountingIntervals, assertWtoDailyPayloadIntervals, accountingIntervalsFromRow, inspectAccountingIntervals, normalizedAccountingRowUpdate } = require('./accountingIntervalValidationService');
const copy = value => JSON.parse(JSON.stringify(canonicalize(value)));
const TIME_FIELDS = ['01', '02', '03'].flatMap(pair => [`apo_ora_${pair}_apologistika`, `eos_ora_${pair}_apologistika`]);
const pickTimes = row => Object.fromEntries(TIME_FIELDS.map(field => [field, row[field] || '']));

function fail(code, explanation, statusCode = 409) {
    throw Object.assign(new Error(`${explanation} Η ενέργεια σταμάτησε για να προστατευθούν τα αρχικά αποτελέσματα. ` +
        '1. Ελέγξτε εταιρεία, παράρτημα, ημερομηνία και τις προτεινόμενες ώρες. ' +
        '2. Δημιουργήστε και ελέγξτε ξανά ολόκληρη την προεπισκόπηση πριν από ρητή έγκριση. ' +
        `Δεν αποθηκεύτηκε καμία αλλαγή από αυτή την ενέργεια. Δεν στάλθηκε υποβολή στο ΕΡΓΑΝΗ. Κωδικός αναφοράς: ${code}.`),
    { code, statusCode });
}

function authorize(session, inputScope) {
    try { assertCriticalEmploymentDecisionRole(session); }
    catch { fail('WTODAILY_REVISION_NOT_AUTHORIZED', 'Δεν έχετε δικαίωμα έγκρισης διορθωτικής έκδοσης.', 403); }
    const scope = normalizeScope(inputScope);
    if (!mongoose.isValidObjectId(session?.userId) || scope.team !== String(session.userTeam || '') ||
        scope.company_kod !== String(session.companyInUse || '')) {
        fail('WTODAILY_REVISION_SCOPE_FORBIDDEN', 'Η διορθωτική έκδοση δεν ανήκει στο ενεργό εταιρικό περιβάλλον.', 403);
    }
    return scope;
}

function normalizeCommand(command = {}) {
    const allowed = ['ypokatasthma', 'reason', 'correction', 'corrections', 'approve', 'reviewed_entire_preview',
        'expected_preview_fingerprint', 'request_id', 'source_submission_id'];
    if (!command || typeof command !== 'object' || Array.isArray(command) ||
        Object.keys(command).some(key => !allowed.includes(key)) || command.correction && command.corrections) {
        fail('WTODAILY_REVISION_COMMAND_INVALID', 'Το αίτημα περιέχει μη επιτρεπτές αλλαγές.');
    }
    if (command.source_submission_id !== undefined && !/^[a-f0-9]{24}$/.test(command.source_submission_id)) fail('WTODAILY_REVISION_SOURCE_INVALID', 'Δεν αναγνωρίστηκε η προηγούμενη απόπειρα.');
    const reason = String(command.reason || '').trim();
    const corrections = command.corrections ?? (command.correction ? [command.correction] : []);
    if (!reason || reason.length > 2000 || !Array.isArray(corrections) || corrections.length > 500) {
        fail('WTODAILY_REVISION_COMMAND_INVALID', 'Απαιτούνται αιτιολογία και ημερήσιες διορθώσεις της ίδιας περιόδου.');
    }
    const seen = new Set();
    for (const correction of corrections) {
        if (!correction || typeof correction !== 'object' || Array.isArray(correction) ||
            Object.keys(correction).some(key => !['row_id', 'date', 'intervals', 'keep_pair', 'confirmed_actual_hours'].includes(key)) ||
            typeof correction.row_id !== 'string' || !correction.row_id.trim() || seen.has(correction.row_id) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(correction.date || '') ||
            !Array.isArray(correction.intervals) || correction.intervals.length > 3 ||
            correction.keep_pair !== undefined && ![1, 2, 3].includes(correction.keep_pair)) {
            fail('WTODAILY_REVISION_COMMAND_INVALID', 'Κάθε ημερήσια διόρθωση χρειάζεται μοναδική εγγραφή, ημερομηνία και πλήρεις ώρες.');
        }
        seen.add(correction.row_id);
        for (const interval of correction.intervals) if (!interval || typeof interval !== 'object' ||
            Object.keys(interval).some(key => !['start', 'end'].includes(key)) ||
            !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(interval.start || '') ||
            !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(interval.end || '')) {
            fail('WTODAILY_REVISION_COMMAND_INVALID', 'Οι ώρες της προτεινόμενης διόρθωσης δεν είναι πλήρεις ή έγκυρες.');
        }
        if (!correction.intervals.length && (correction.confirmed_actual_hours !== true || correction.keep_pair !== undefined)) {
            fail('WTODAILY_REVISION_REMOVAL_CONFIRMATION_REQUIRED', 'Η πλήρης αφαίρεση διαστημάτων χρειάζεται ρητή επιβεβαίωση.');
        }
        assertAccountingIntervals({ intervals: correction.intervals, date: correction.date, operation: 'save' });
    }
    return { reason, corrections: copy(corrections) };
}

// Same persisted fingerprint projection as the original snapshot builder.
function baselineFingerprint(snapshot) {
    // The v3 builder always emits this empty default. Mongoose's historical
    // minimize setting omits it on storage. Restore only this documented empty
    // shape for hash verification; any removed nonempty protection still fails.
    const context = snapshot?.weekly_calculation_context;
    const projection = context && !Object.hasOwn(context, 'applied_transfer_protection')
        ? { ...snapshot, weekly_calculation_context: { ...context, applied_transfer_protection: {} } } : snapshot;
    return hash({ ...projection, applied_repo_transfers: (snapshot.applied_repo_transfers || []).map(row => {
        const projected = { ...row };
        for (const field of ['created_by_user_id', 'created_by_user_name', 'created_by_user_role', 'applied_at', 'created_at']) delete projected[field];
        return projected;
    }) });
}

function assertSelectedPair(correction, original) {
    if (correction.keep_pair === undefined) return;
    const selected = original.find(item => item.pairNumber === correction.keep_pair);
    if (!selected || correction.intervals.length !== 1 ||
        selected.start !== correction.intervals[0].start || selected.end !== correction.intervals[0].end) {
        fail('WTODAILY_REVISION_SELECTION_MISMATCH', 'Οι προτεινόμενες ώρες διαφέρουν από το ζεύγος που επιλέξατε να διατηρήσετε.');
    }
    const minute = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const span = item => { const start = minute(item.start); const end = minute(item.end); return [start, end + (end < start ? 1440 : 0)]; };
    const [start, end] = span(selected);
    if (original.some(item => {
        const [otherStart, otherEnd] = span(item);
        return !(start <= otherStart && end >= otherEnd || otherStart <= start && otherEnd >= end);
    })) {
        fail('WTODAILY_REVISION_PARTIAL_OVERLAP_REVIEW_REQUIRED', 'Η μερική επικάλυψη χρειάζεται αναλυτικό έλεγχο των πραγματικών ωρών, πριν διαγραφεί κάποιο ζεύγος.');
    }
}

function buildRevisionPreview({ scope, control, document, command, session, sourceSubmission = null, acceptedSubmission = null, corrective = null, loanIntervals }) {
    const normalized = normalizeCommand(command); const source = document?.frozen_snapshot;
    if (control?.status !== 'FINALIZED' || !source || String(control.frozen_snapshot_id) !== String(document._id) ||
        !Number.isInteger(control.version) || !Number.isInteger(control.write_fence_version) || control.active_calculation_id ||
        control.frozen_snapshot_fingerprint !== document.frozen_snapshot_fingerprint ||
        source.snapshot_schema_version !== 'employment-period-frozen:v3' ||
        !Array.isArray(source.daily_results) || baselineFingerprint(source) !== document.frozen_snapshot_fingerprint) {
        fail('WTODAILY_REVISION_BASELINE_INVALID', 'Δεν επιβεβαιώθηκε το αρχικό οριστικοποιημένο αποτέλεσμα.');
    }
    for (const field of ['team', 'company_kod', 'ypokatasthma']) if (String(source.scope?.[field]) !== String(scope[field]) ||
        String(document[field]) !== String(scope[field])) fail('WTODAILY_REVISION_SCOPE_FORBIDDEN', 'Το παγωμένο αποτέλεσμα ανήκει σε διαφορετικό εταιρικό περιβάλλον.', 403);
    for (const field of ['period_start', 'period_end']) if (dateKey(source.scope?.[field]) !== dateKey(scope[field]) ||
        dateKey(document[field]) !== dateKey(scope[field])) fail('WTODAILY_REVISION_BASELINE_INVALID', 'Το παγωμένο αποτέλεσμα ανήκει σε διαφορετική περίοδο.');
    const originalsById = new Map(source.daily_results.map(row => [String(row._id || ''), row]));
    if (originalsById.has('') || originalsById.size !== source.daily_results.length) {
        fail('WTODAILY_REVISION_BASELINE_INVALID', 'Το αρχικό αποτέλεσμα δεν περιέχει μοναδικές ημερήσιες εγγραφές.');
    }
    const draft = { ...source, daily_results: source.daily_results.map(copy) };
    for (const row of draft.daily_results) if (String(row.ypokatasthma).padStart(4, '0') !== scope.ypokatasthma ||
        row.team != null && String(row.team) !== scope.team ||
        row.company_kod != null && String(row.company_kod) !== scope.company_kod ||
        dateKey(row.hmeromhnia) < dateKey(scope.period_start) || dateKey(row.hmeromhnia) > dateKey(scope.period_end)) {
        fail('WTODAILY_REVISION_BASELINE_INVALID', 'Το παγωμένο αποτέλεσμα περιέχει εγγραφή εκτός της επιλεγμένης περιόδου ή παραρτήματος.');
    }
    if (acceptedSubmission || corrective || normalized.corrections.some(item => item.intervals.length === 0)) {
        return buildAccountingReviewPreview({ scope, control, document, session, normalized, originalsById,
            acceptedSubmission, corrective, loanIntervals });
    }
    const originalRows = buildCanonicalApologistikosRows({ ...filterEligibleApologistikosSource({ rows: source.daily_results,
        employees: source.employees, requireFrozenEligibility: true, loanIntervals }), normalizeAdjacent: false });
    const eligibleIds = new Set(originalRows.filter(row => ['ΕΡΓ', 'ΤΗΛ'].includes(row.category)).map(row => row.source_record_id));
    const originalProjection = buildWtoDailySubmissionProjection({ canonicalRows: originalRows, branch: scope.ypokatasthma,
        periodStart: scope.period_start, periodEnd: scope.period_end,
        comments: sourceSubmission?.request_payload?.WTOS?.WTO?.[0]?.f_comments || '' });
    const beforePayload = serializeWtoDailyProjection(originalProjection);
    if (command.source_submission_id) {
        const { buildWtoDailyPayloadFingerprint } = require('./wtoDailyRestIdentityService');
        if (!sourceSubmission || String(sourceSubmission._id) !== command.source_submission_id ||
            sourceSubmission.submission_status !== 'FAILED' || sourceSubmission.reconciliation_required === true ||
            sourceSubmission.environment !== String(process.env.ERGANI_ENV || 'trial') ||
            sourceSubmission.submission_code !== 'WTODailyA' || sourceSubmission.team !== scope.team ||
            String(sourceSubmission.companykod_object) !== scope.company_kod || sourceSubmission.ypokatasthma_kodikos !== scope.ypokatasthma ||
            dateKey(sourceSubmission.employment_period_start) !== dateKey(scope.period_start) ||
            dateKey(sourceSubmission.employment_period_end) !== dateKey(scope.period_end) ||
            hash(beforePayload) !== hash(sourceSubmission.request_payload) || sourceSubmission.payload_fingerprint !==
                buildWtoDailyPayloadFingerprint({ team: scope.team, company: scope.company_kod, branch: scope.ypokatasthma,
                    periodStart: scope.period_start, periodEnd: scope.period_end, payload: sourceSubmission.request_payload })) {
            fail('WTODAILY_REVISION_SOURCE_UNVERIFIED', 'Η προηγούμενη απόπειρα δεν είναι επιβεβαιωμένη απόρριψη του ίδιου αρχικού περιεχομένου.');
        }
    }

    const applied = new Map();
    for (const correction of normalized.corrections) {
        const matches = draft.daily_results.filter(row => String(row._id) === correction.row_id && dateKey(row.hmeromhnia) === correction.date);
        if (matches.length !== 1) fail('WTODAILY_REVISION_ROW_NOT_FOUND', 'Δεν εντοπίστηκε μία μοναδική ημερήσια εγγραφή για τη διόρθωση.');
        if (!eligibleIds.has(correction.row_id)) fail('WTODAILY_REVISION_ROW_NOT_SUBMITTABLE', 'Η επιλεγμένη ημέρα δεν περιλαμβάνει εργασία προς υποβολή.');
        const row = matches[0];
        const original = accountingIntervalsFromRow(row).filter(item => item.start || item.end);
        const diagnosis = inspectAccountingIntervals({ intervals: original, date: correction.date });
        if (diagnosis.issues.some(issue => issue.code === 'ACCOUNTING_INTERVALS_OVERLAP') && correction.confirmed_actual_hours !== true) {
            fail('WTODAILY_REVISION_ACTUAL_HOURS_CONFIRMATION_REQUIRED', 'Υπάρχουν αντικρουόμενες ώρες. Απαιτείται συγκεκριμένη επιβεβαίωση των τελικών πραγματικών ωρών.');
        }
        assertSelectedPair(correction, original);
        ['01', '02', '03'].forEach((pair, index) => {
            row[`apo_ora_${pair}_apologistika`] = correction.intervals[index]?.start || '';
            row[`eos_ora_${pair}_apologistika`] = correction.intervals[index]?.end || '';
        });
        applied.set(correction.row_id, correction);
    }
    const corrections = []; const unresolved = [];
    for (const row of draft.daily_results) {
        const id = String(row._id);
        if (!eligibleIds.has(id)) continue;
        Object.assign(row, normalizedAccountingRowUpdate(row));
        const original = originalsById.get(id);
        const before = pickTimes(original); const after = pickTimes(row);
        const diagnosis = inspectAccountingIntervals({ intervals: accountingIntervalsFromRow(row), date: row.hmeromhnia });
        if (!diagnosis.valid) unresolved.push({ row_id: id, employee_code: row.kodikos, date: dateKey(row.hmeromhnia),
            before, options: accountingIntervalsFromRow(original).filter(item => item.start || item.end), issues: diagnosis.issues });
        if (hash(before) === hash(after)) continue;
        const intervals = accountingIntervalsFromRow(row).filter(item => item.start || item.end).map(({ start, end }) => ({ start, end }));
        corrections.push({ row_id: id, employee_code: row.kodikos, date: dateKey(row.hmeromhnia), before, after,
            automatic: !applied.has(id), keep_pair: applied.get(id)?.keep_pair,
            confirmed_actual_hours: applied.get(id)?.confirmed_actual_hours === true,
            confirmed_intervals: intervals, confirmed_work_minutes: intervals.reduce((sum, item) => {
                const minute = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
                const start = minute(item.start); const end = minute(item.end);
                return sum + end - start + (end < start ? 1440 : 0);
            }, 0) });
    }
    const canonicalRows = buildCanonicalApologistikosRows({ ...filterEligibleApologistikosSource({ rows: draft.daily_results,
        employees: draft.employees, requireFrozenEligibility: true, loanIntervals }), normalizeAdjacent: false });
    const ready = unresolved.length === 0 && corrections.length > 0;
    const payload = ready ? buildWTODayilyAPayload(buildWtoDailySubmissionProjection({ canonicalRows, branch: scope.ypokatasthma,
        periodStart: scope.period_start, periodEnd: scope.period_end, comments: command.source_submission_id
            ? originalProjection.f_comments : 'Διορθωτική έκδοση αποκλειστικά για υποβολή' })) : null;
    const diagnosis = payload ? assertWtoDailyPayloadIntervals(payload) : { contacts: [] };
    const revision = { baseline_snapshot_id: String(document._id), baseline_fingerprint: document.frozen_snapshot_fingerprint,
        baseline_content_fingerprint: hash(source), control_version: control.version,
        correction: corrections.find(item => !item.automatic) || corrections[0] || null,
        corrections, unresolved, ready_to_create: ready,
        before_payload: beforePayload,
        ...(command.source_submission_id ? { source_submission_id: command.source_submission_id } : {}),
        editable_rows: source.daily_results.filter(row => eligibleIds.has(String(row._id))).map(row => ({
            row_id: String(row._id), date: dateKey(row.hmeromhnia), before: pickTimes(row),
            options: accountingIntervalsFromRow(row).filter(item => item.start || item.end) })),
        before_report: buildReportFromCanonical({ canonicalRows: originalRows }),
        control_report: buildReportFromCanonical({ canonicalRows }),
        reason: normalized.reason, payload, contacts: diagnosis.contacts };
    const { before_payload, editable_rows, ...approvalProjection } = revision;
    const comparison = accountingComparison({ originals: source.daily_results, proposed: draft.daily_results,
        employees: source.employees, unresolved, editableIds: eligibleIds });
    return { ...revision, ...comparison,
        preview_fingerprint: hash({ scope, actor: String(session.userId), ...approvalProjection }),
        submission_enabled: false, payroll_recalculated: false,
        required_before_submission: ['VERIFY_PREVIOUS_ERGANI_ATTEMPT',
            'VERIFY_DEFERRED_BOUNDARY_READINESS', 'REVIEW_ENTIRE_PAYLOAD', 'SEPARATE_EXPLICIT_SUBMISSION_COMMAND'] };
}

const rowDateKey = row => `${row.kodikos}|${dateKey(row.hmeromhnia)}`;
const intervalsFrom = row => accountingIntervalsFromRow(row).filter(item => item.start || item.end)
    .map(({ start, end }) => ({ start, end }));
const sortedIntervals = intervals => intervals.map(({ start, end }) => `${start}|${end}`).sort().join(';');

function submissionSummary(record) {
    return record ? { status: record.submission_status, protocol: record.protocol || '',
        ...(record.reconciliation_required === true ? { status: 'UNKNOWN' } : {}) } : { status: 'NOT_RECORDED' };
}

async function readAcceptedSubmission(scope, model, session = null, includePayload = false) {
    return model.findOne({ team: scope.team, companykod_object: scope.company_kod,
        ypokatasthma_kodikos: scope.ypokatasthma, employment_period_start: scope.period_start,
        employment_period_end: scope.period_end, submission_code: 'WTODailyA', submission_status: 'SUCCESS',
        is_final: true, document_status: 'ACTIVE' }).session(session)
        .select('submission_status protocol reconciliation_required' + (includePayload ? ' request_payload' : '')).lean();
}

function submittedIntervals(submission, scope) {
    if (!submission?.request_payload || submission.reconciliation_required === true) return null;
    try {
        const payload = submission.request_payload;
        const root = payload.WTOS?.WTO?.[0];
        const from = dateKey(scope.period_start);
        const to = dateKey(scope.period_end);
        const payloadDate = value => String(value || '').split('/').reverse().join('-');
        if (payload.WTOS?.WTO?.length !== 1 || String(root?.f_aa_pararthmatos || '').padStart(4, '0') !== scope.ypokatasthma ||
            payloadDate(root.f_from_date) !== from || payloadDate(root.f_to_date) !== to) return null;
        const result = new Map();
        for (const { afm, date, from: start, to: end } of flattenWtoDailyPayloadFacts(payload)) {
            if (!/^\d{9}$/.test(afm) || dateKey(date) < from || dateKey(date) > to) return null;
            if (!start && !end) continue;
            const key = `${afm}|${date}`;
            if (!result.has(key)) result.set(key, []);
            result.get(key).push({ start, end });
        }
        return result;
    } catch { return null; }
}

function accountingComparison({ originals, proposed, employees = [], unresolved = [], editableIds, submission, scope }) {
    const submitted = submittedIntervals(submission, scope);
    const proposedByDay = new Map(proposed.map(row => [rowDateKey(row), row]));
    const people = new Map(employees.map(person => [String(person.kodikos), person]));
    const unresolvedIds = new Set(unresolved.map(row => row.row_id));
    const remaining = submitted && new Map(submitted);
    const slots = (row, prefix = '') => ['01', '02', '03'].map(suffix =>
        ({ start: row[`${prefix}apo_ora_${suffix}`] || '', end: row[`${prefix}eos_ora_${suffix}`] || '' }))
        .filter(item => item.start || item.end);
    const rows = originals.map(row => {
        const id = String(row._id);
        const date = dateKey(row.hmeromhnia);
        const employee = people.get(String(row.kodikos));
        const key = `${employee?.afm || row.afm || ''}|${date}`;
        remaining?.delete(key);
        const before = submitted ? submitted.get(key) || [] : intervalsFrom(row);
        const after = intervalsFrom(proposedByDay.get(rowDateKey(row)) || {});
        return { row_id: id, date, employee_code: String(row.kodikos),
            employee_name: [employee?.eponymo, employee?.onoma].filter(Boolean).join(' '),
            declared: slots(row), cards: slots(row, 'cards_'), before, after,
            changed: sortedIntervals(before) !== sortedIntervals(after),
            unresolved: unresolvedIds.has(id), editable: editableIds.has(id) };
    });
    for (const [key, before] of remaining || []) rows.push({ row_id: '', date: key.split('|')[1],
        employee_name: 'Εγγραφή αρχικής δήλωσης χωρίς αντιστοίχιση', declared: [], cards: [], before, after: [],
        changed: true, unresolved: true, editable: false });
    return { comparison_source: submitted ? 'SUBMITTED' : 'FROZEN', comparison_rows: rows };
}

function accountingReviewFingerprint({ scope, actor, baseline_content_fingerprint, reason, corrections, accounting_review }) {
    return hash({ scope, actor: String(actor), baseline_content_fingerprint, reason, corrections, accounting_review });
}

function buildAccountingReviewPreview({ scope, control, document, session, normalized, originalsById,
    acceptedSubmission, corrective, loanIntervals }) {
    const frozen = document.frozen_snapshot;
    const saved = corrective?.corrected_result;
    if (corrective && (!Array.isArray(saved?.daily_results) || hash(saved) !== corrective.corrected_result_fingerprint)) {
        fail('WTODAILY_REVISION_CORRECTIVE_UNVERIFIED', 'Δεν επιβεβαιώθηκε το εγκεκριμένο διορθωμένο αποτέλεσμα Απασχολήσεων.');
    }
    const proposed = new Map((saved?.daily_results || frozen.daily_results).map(row => [rowDateKey(row), copy(row)]));
    if (proposed.size !== frozen.daily_results.length || frozen.daily_results.some(row => !proposed.has(rowDateKey(row)))) {
        fail('WTODAILY_REVISION_CORRECTIVE_SCOPE_MISMATCH', 'Ορισμένες διορθωμένες ημέρες δεν αντιστοιχούν στις αρχικές ημερήσιες εγγραφές.');
    }
    const eligible = filterEligibleApologistikosSource({ rows: frozen.daily_results,
        employees: frozen.employees, requireFrozenEligibility: true, loanIntervals });
    const editableIds = new Set(eligible.rows.map(row => String(row._id)));
    for (const correction of normalized.corrections) {
        const original = originalsById.get(correction.row_id);
        if (!original || !editableIds.has(correction.row_id) || dateKey(original.hmeromhnia) !== correction.date) {
            fail('WTODAILY_REVISION_ROW_NOT_FOUND', 'Η ημέρα δεν ανήκει στις διαθέσιμες εγγραφές της περιόδου.');
        }
        if (correction.confirmed_actual_hours !== true) {
            fail('WTODAILY_REVISION_ACTUAL_HOURS_CONFIRMATION_REQUIRED', 'Η επιλογή διαστημάτων χρειάζεται ρητή επιβεβαίωση.');
        }
        assertSelectedPair(correction, accountingIntervalsFromRow(original).filter(item => item.start || item.end));
        const row = proposed.get(rowDateKey(original));
        TIME_FIELDS.forEach((field, index) => {
            row[field] = correction.intervals[Math.floor(index / 2)]?.[index % 2 === 0 ? 'start' : 'end'] || '';
        });
    }
    const unresolved = eligible.rows.flatMap(original => {
        const row = proposed.get(rowDateKey(original));
        const diagnosis = inspectAccountingIntervals({ intervals: accountingIntervalsFromRow(row), date: row.hmeromhnia });
        return diagnosis.valid ? [] : [{ row_id: String(original._id), date: dateKey(row.hmeromhnia), issues: diagnosis.issues }];
    });
    const comparison = accountingComparison({ originals: eligible.rows, proposed: [...proposed.values()],
        employees: frozen.employees, unresolved, editableIds, submission: acceptedSubmission, scope });
    const corrections = comparison.comparison_rows.filter(row => row.changed);
    const evidence = { ...comparison, base_control_version: control.version, selections: normalized.corrections,
        submission: submissionSummary(acceptedSubmission),
        ...(acceptedSubmission ? { accepted_id: String(acceptedSubmission._id),
            ...(acceptedSubmission.request_payload ? { submitted_payload_fingerprint: hash(acceptedSubmission.request_payload) } : {}) } : {}),
        ...(corrective ? { corrective_case_id: corrective.case_id, corrective_result_version: corrective.result_version,
            corrective_result_fingerprint: corrective.corrected_result_fingerprint } : {}) };
    const baselineContentFingerprint = hash(frozen);
    return { ...comparison, baseline_snapshot_id: String(document._id), baseline_fingerprint: document.frozen_snapshot_fingerprint,
        baseline_content_fingerprint: baselineContentFingerprint, correction: corrections[0] || null, corrections, unresolved,
        ready_to_create: corrections.length > 0 && !comparison.comparison_rows.some(row => row.unresolved),
        reason: normalized.reason, payload: null, contacts: [], review_only: true, accounting_review: evidence,
        control_report: { rows: comparison.comparison_rows }, submission_enabled: false, payroll_recalculated: false,
        required_before_submission: ['VERIFY_OFFICIAL_CORRECTIVE_PROCEDURE'],
        preview_fingerprint: accountingReviewFingerprint({ scope, actor: session.userId,
            baseline_content_fingerprint: baselineContentFingerprint, reason: normalized.reason, corrections, accounting_review: evidence }) };
}

function models(options) {
    return { period: options.periodModel || require('../../models/apasxoliseisPeriodControl'),
        frozen: options.frozenModel || require('../../models/apasxoliseisPeriodFrozenSnapshot'),
        revision: options.revisionModel || require('../../models/wtoDailySubmissionRevision'),
        source: options.submissionModel || require('../../models/ergazomenoi').ErgazomenoiErganhModel,
        corrective: options.correctiveModel || require('../../models/apasxoliseisPeriodCorrectiveCase'),
        loadLoanIntervals: options.loadLoanIntervals || (!options.frozenModel
            ? require('./employmentReviewLoanOwnershipService').loadErganiLoanIntervals : null) };
}
async function readBaseline({ scope, storage, dbSession, sourceSubmissionId }) {
    const control = await storage.period.findOne(scope).session(dbSession || null).lean();
    if (control?.status !== 'FINALIZED' || !control.frozen_snapshot_id) fail('WTODAILY_REVISION_FINALIZED_REQUIRED', 'Η διορθωτική έκδοση απαιτεί ήδη οριστικοποιημένη περίοδο.');
    const document = await storage.frozen.findOne({ ...scope, _id: control.frozen_snapshot_id,
        frozen_snapshot_fingerprint: control.frozen_snapshot_fingerprint }).session(dbSession || null).lean();
    const [acceptedSubmission, corrective] = await Promise.all([
        readAcceptedSubmission(scope, storage.source, dbSession, true),
        storage.corrective.findOne({ ...scope, baseline_snapshot_reference: control.frozen_snapshot_id,
            baseline_fingerprint: control.frozen_snapshot_fingerprint,
            'corrected_result.employment_supplement': mongoose.trusted({ $exists: false }),
            status: mongoose.trusted({ $in: ['ACTIVE', 'CLOSED'] }), result_version: mongoose.trusted({ $gt: 0 }) })
            .sort({ calculated_at: -1, _id: -1 }).session(dbSession || null)
            .select('case_id result_version corrected_result corrected_result_fingerprint').lean()
    ]);
    const sourceSubmission = sourceSubmissionId && !acceptedSubmission ? await storage.source.findOne({ _id: sourceSubmissionId,
        team: scope.team, companykod_object: scope.company_kod, ypokatasthma_kodikos: scope.ypokatasthma,
        submission_code: 'WTODailyA', employment_period_start: scope.period_start, employment_period_end: scope.period_end
    }).session(dbSession || null).lean() : null;
    const loanIntervals = storage.loadLoanIntervals && await storage.loadLoanIntervals({
        scope, rows: document?.frozen_snapshot?.daily_results || [], session: dbSession
    });
    return { control, document, sourceSubmission, acceptedSubmission, corrective, loanIntervals };
}
async function previewSubmissionRevision(options) {
    const scope = authorize(options.session, options.scope); normalizeCommand(options.command);
    return buildRevisionPreview({ scope, ...await readBaseline({ scope, storage: models(options), sourceSubmissionId: options.command?.source_submission_id }),
        command: options.command, session: options.session });
}
async function transaction(work) {
    const session = await mongoose.startSession();
    try { let result; await session.withTransaction(async () => { result = await work(session); },
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }); return result; }
    finally { await session.endSession(); }
}
async function createSubmissionRevision(options) {
    const scope = authorize(options.session, options.scope); const command = options.command || {};
    normalizeCommand(command);
    if (command.approve !== true || command.reviewed_entire_preview !== true ||
        !/^[a-f0-9]{64}$/.test(command.expected_preview_fingerprint || '') ||
        !String(command.request_id || '').trim() || String(command.request_id).length > 200) {
        fail('WTODAILY_REVISION_EXPLICIT_APPROVAL_REQUIRED', 'Απαιτούνται ρητή έγκριση, επιβεβαίωση ελέγχου ολόκληρης της προεπισκόπησης των συγκεκριμένων διορθωμένων ωρών.');
    }
    const storage = models(options);
    try { const indexes = await storage.revision.collection.indexes();
        if (!indexes.some(index => index.name === '_id_' && index.key?._id === 1)) throw new Error('missing collection');
    } catch { fail('WTODAILY_REVISION_STORAGE_NOT_READY', 'Η ασφαλής αποθήκευση διορθωτικών εκδόσεων δεν είναι διαθέσιμη.', 503); }
    try { return await (options.transactionRunner || transaction)(async dbSession => {
        const baseline = await readBaseline({ scope, storage, dbSession, sourceSubmissionId: command.source_submission_id });
        const preview = buildRevisionPreview({ scope, ...baseline, command, session: options.session });
        if (preview.preview_fingerprint !== command.expected_preview_fingerprint) {
            fail('WTODAILY_REVISION_PREVIEW_STALE', 'Το αρχικό αποτέλεσμα ή η προτεινόμενη διόρθωση άλλαξε μετά την προεπισκόπηση.');
        }
        if (!preview.ready_to_create) fail('WTODAILY_REVISION_UNRESOLVED', 'Υπάρχουν ανεπίλυτες διαφορές ή δεν προκύπτει διόρθωση.');
        const id = hash({ scope, baseline_snapshot_id: preview.baseline_snapshot_id });
        const existing = await storage.revision.findOne({ _id: id, ...scope }).session(dbSession).lean();
        if (existing) {
            if (existing.preview_fingerprint === preview.preview_fingerprint &&
                existing.approval.user_id === String(options.session.userId) && existing.request_id === command.request_id) {
                return { idempotent: true, revision: existing };
            }
            fail('WTODAILY_REVISION_ALREADY_EXISTS', 'Υπάρχει ήδη διορθωτική έκδοση για το συγκεκριμένο παγωμένο αποτέλεσμα.');
        }
        // Existing period metadata fence only. No original frozen field changes.
        const fenced = await storage.period.updateOne({ ...scope, status: 'FINALIZED', version: baseline.control.version,
            frozen_snapshot_id: baseline.control.frozen_snapshot_id, frozen_snapshot_fingerprint: preview.baseline_fingerprint,
            write_fence_version: baseline.control.write_fence_version }, { $inc: { write_fence_version: 1 } }, { session: dbSession });
        if (Number(fenced.matchedCount) !== 1) fail('WTODAILY_REVISION_CONCURRENT_CHANGE', 'Η κατάσταση της περιόδου άλλαξε ταυτόχρονα.');
        const now = options.now || new Date();
        const documents = await storage.revision.create([{ _id: id, ...scope,
            baseline_snapshot_id: preview.baseline_snapshot_id, baseline_fingerprint: preview.baseline_fingerprint,
            baseline_content_fingerprint: preview.baseline_content_fingerprint, preview_fingerprint: preview.preview_fingerprint,
            ...(preview.source_submission_id ? { source_submission_id: preview.source_submission_id } : {}),
            ...(preview.accounting_review ? { accounting_review: preview.accounting_review } : {}),
            request_id: command.request_id, correction: preview.correction, corrections: preview.corrections,
            control_report: preview.control_report, reason: preview.reason,
            payload: preview.payload, contacts: preview.contacts, submission_enabled: false,
            required_before_submission: preview.required_before_submission,
            approval: { user_id: String(options.session.userId), user_name: String(options.session.userName || options.session.username || ''),
                role: options.session.userRole, approved_at: now, reviewed_entire_preview: true }, created_at: now }], { session: dbSession });
        return { idempotent: false, revision: documents[0] };
    }); } catch (error) {
        if (error?.code === 11000) fail('WTODAILY_REVISION_ALREADY_EXISTS', 'Δημιουργήθηκε ήδη διορθωτική έκδοση από άλλη ενέργεια.');
        throw error;
    }
}
module.exports = { baselineFingerprint, buildRevisionPreview, previewSubmissionRevision, createSubmissionRevision,
    readAcceptedSubmission, submissionSummary, accountingReviewFingerprint };
