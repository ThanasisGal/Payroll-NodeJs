'use strict';

const mongoose = require('mongoose');
const crypto = require('crypto');
const correctivePreviewSecret = process.env.SESSION_SECRET || process.env.SECRET || crypto.randomBytes(32);
const PeriodControlModel = require('../../models/apasxoliseisPeriodControl');
const FrozenModel = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const CorrectiveModel = require('../../models/apasxoliseisPeriodCorrectiveCase');
const LifecycleAuditModel = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { normalizeScope, calculatePeriodDeadline, isPastDeadline, periodError } = require('./apasxoliseisPeriodControlService');
const { buildEmploymentPeriodFrozenSnapshot } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { buildCorrectiveDelta, correctionSubmissionCapability,
    normalizeCorrectionCommands, reconstructCorrectedHistoricalResult } = require('./apasxoliseisPeriodCorrectiveService');
const { assertPeriodLifecycleIndexesReady } = require('./apasxoliseisPeriodLifecycleIndexGuardService');
const { isHistoricalDependencyCurrent } =
    require('./apasxoliseisHistoricalPeriodReconstructionService');
const { fenceEmployeeHistoryReferences } =
    require('./employeeHistoryReferenceWriteFenceService');

function actor(session = {}) {
    const role = assertCriticalEmploymentDecisionRole(session); const id = String(session.userId || '').trim();
    if (!mongoose.isValidObjectId(id)) throw periodError('NOT_AUTHORIZED', 403, 'Μη έγκυρη ενεργή συνεδρία.');
    return { user_id: id, user_name: String(session.userName || session.username || id).trim(), role };
}
function requiredText(value, code, message) { const clean = String(value || '').trim(); if (!clean) throw periodError(code, 400, message); return clean; }
async function transaction(work) { const session = await mongoose.startSession(); try { let result;
    await session.withTransaction(async () => { result = await work(session); }); return result; } finally { await session.endSession(); } }
function athensDateKey(value) {
    const date = new Date(value); if (Number.isNaN(date.getTime())) throw periodError('INVALID_SUBMISSION_DATE', 409, 'Μη έγκυρη ημερομηνία υποβολής.');
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(date).reduce((out, part) => { if (part.type !== 'literal') out[part.type] = part.value; return out; }, {});
    return `${parts.year}-${parts.month}-${parts.day}`;
}
function submissionTimeliness({ submittedAt, deadline }) { return athensDateKey(submittedAt) <= String(deadline).slice(0, 10) ? 'TIMELY' : 'LATE'; }
function authoritativeSubmissionPeriod(submission = {}) {
    const payload = submission.request_payload || {};
    const start = submission.employment_period_start || payload.period_start || payload.apo_hmeromhnia || payload.date_from;
    const end = submission.employment_period_end || payload.period_end || payload.eos_hmeromhnia || payload.date_to;
    const key = (value) => { if (!value) return ''; if (/^\d{4}-\d{2}-\d{2}/.test(String(value))) return String(value).slice(0, 10);
        const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10); };
    return start && end ? { start: key(start), end: key(end) } : null;
}

async function finalizeEmploymentPeriod({ session: userSession, scope: input, reason, requestId, snapshotInput, now = new Date(),
    periodControlModel = PeriodControlModel, frozenModel = FrozenModel, auditModel = LifecycleAuditModel,
    indexGuard = assertPeriodLifecycleIndexesReady, transactionRunner = transaction,
    loadFreshSnapshotInput = null, claimSnapshotInputs = null,
    referenceFence = fenceEmployeeHistoryReferences,
    historicalFingerprintResolver = (options) => require('./apasxoliseisHistoricalPeriodReconstructionService')
        .calculateHistoricalFingerprints(options) }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'PERIOD_FINALIZE_REASON_REQUIRED', 'Απαιτείται αιτιολογία οριστικοποίησης.');
    const cleanRequestId = requiredText(requestId, 'INVALID_PERIOD_FINALIZE_REQUEST_ID', 'Μη έγκυρο αναγνωριστικό αιτήματος.');
    if (typeof indexGuard === 'function') await indexGuard();
    const { assertErganiResultsCurrent } = require('./erganiResultFreshnessService');
    assertErganiResultsCurrent(snapshotInput?.dailyResults);
    assertErganiResultsCurrent(snapshotInput?.weeklyDailyResults);
    const prepared = buildEmploymentPeriodFrozenSnapshot({ ...snapshotInput, scope });
    return transactionRunner(async (dbSession) => {
        const existing = await frozenModel.findOne({ team: scope.team, company_kod: scope.company_kod, request_id: cleanRequestId }).session(dbSession).lean();
        if (existing) {
            const sameScope = ['team', 'company_kod', 'ypokatasthma'].every(key => String(existing[key]) === String(scope[key])) &&
                ['period_start', 'period_end'].every(key => new Date(existing[key]).getTime() === scope[key].getTime());
            if (!sameScope || existing.finalize_reason !== cleanReason) throw periodError('PERIOD_FINALIZE_REQUEST_CONFLICT', 409,
                'Η οριστικοποίηση σταμάτησε επειδή το ίδιο αίτημα είχε καταγραφεί για διαφορετική περίοδο ή αιτιολογία. Δεν αποθηκεύτηκε νέα αλλαγή.\n1. Ελέγξτε την ήδη καταγεγραμμένη οριστικοποίηση.\n2. Ανανεώστε την περίοδο πριν από νέα εντολή.\nΚωδικός αναφοράς: PERIOD_FINALIZE_REQUEST_CONFLICT.');
            return { idempotent: true, snapshot: existing };
        }
        const control = await periodControlModel.findOne({ ...scope }).session(dbSession).lean();
        if (!control || control.status !== 'LOCKED') throw periodError('PERIOD_FINALIZE_REQUIRES_LOCKED', 409, 'Η περίοδος πρέπει πρώτα να κλειδωθεί.');
        if (control.active_calculation_id) throw periodError('PERIOD_CONTROL_CALCULATION_IN_PROGRESS', 409, 'Δεν είναι δυνατή η οριστικοποίηση όσο εκτελείται Υπολογισμός Απασχολήσεων.');
        if (control.frozen_snapshot_id) throw periodError('PERIOD_ALREADY_FINALIZED', 409, 'Η περίοδος έχει ήδη οριστικοποιηθεί.');
        if (control.historical_reconstruction_status === 'COMPLETED') {
            const currentFingerprints = await historicalFingerprintResolver({ scope, session: dbSession });
            if (!isHistoricalDependencyCurrent(control, currentFingerprints)) {
                throw periodError('HISTORICAL_RECONSTRUCTION_STALE_CANNOT_FINALIZE', 409,
                    'Η παρωχημένη ιστορική ανακατασκευή πρέπει πρώτα να επανεκτιμηθεί.');
            }
        }
        const historicalReconstructionVersion = Number(control.historical_reconstruction_version || 0);
        const existingVersion = await frozenModel.findOne({ ...scope,
            historical_reconstruction_version: historicalReconstructionVersion }).session(dbSession).lean();
        if (existingVersion) throw periodError('PERIOD_FROZEN_SNAPSHOT_VERSION_CONFLICT', 409,
            'Υπάρχει ήδη παγωμένο αποτέλεσμα για την ίδια έκδοση ιστορικής ανακατασκευής.');
        const baselineOrigin = control.historical_reconstruction_status === 'COMPLETED'
            ? 'HISTORICAL_RECONSTRUCTION_AFTER_DEADLINE' : 'NORMAL';
        let built = prepared;
        if (loadFreshSnapshotInput) {
            const freshInput = await loadFreshSnapshotInput({ session: dbSession, scope });
            assertErganiResultsCurrent(freshInput?.dailyResults);
            assertErganiResultsCurrent(freshInput?.weeklyDailyResults);
            built = buildEmploymentPeriodFrozenSnapshot({ ...freshInput, scope });
            if (built.frozen_snapshot_fingerprint !== prepared.frozen_snapshot_fingerprint)
                throw periodError('PERIOD_FINALIZE_SNAPSHOT_STALE', 409,
                    'Η οριστικοποίηση σταμάτησε επειδή άλλαξαν τα αποτελέσματα ή τα στοιχεία της περιόδου. Δεν αποθηκεύτηκε οριστικοποίηση.\n1. Ανανεώστε τα αποτελέσματα της περιόδου.\n2. Ελέγξτε τα νέα στοιχεία και οριστικοποιήστε ξανά.\nΚωδικός αναφοράς: PERIOD_FINALIZE_SNAPSHOT_STALE.');
            if (claimSnapshotInputs) await claimSnapshotInputs(freshInput, dbSession);
        }
        let documents;
        try {
            const frozenRecord = { ...scope, ...built, frozen_snapshot: built.snapshot,
                finalized_at: now, finalized_by_user_id: by.user_id, finalized_by_user_name: by.user_name,
                finalized_by_user_role: by.role, finalize_reason: cleanReason, request_id: cleanRequestId,
                baseline_origin: baselineOrigin,
                historical_reconstruction_version: historicalReconstructionVersion,
                created_at: now };
            await referenceFence({ collectionName: 'Apasxoliseis_Period_Frozen_Snapshots',
                documents: [frozenRecord], session: dbSession });
            documents = await frozenModel.create([frozenRecord], { session: dbSession });
        } catch (error) {
            const scopeVersionConflict = error?.code === 11000 && (
                error?.keyPattern?.historical_reconstruction_version === 1 ||
                String(error?.message || '').includes('unique_apasxoliseis_frozen_snapshot_scope_version'));
            if (scopeVersionConflict) throw periodError('PERIOD_FROZEN_SNAPSHOT_VERSION_CONFLICT', 409,
                'Υπάρχει ήδη παγωμένο αποτέλεσμα για την ίδια έκδοση ιστορικής ανακατασκευής.');
            throw error;
        }
        const frozen = documents[0];
        const updated = await periodControlModel.findOneAndUpdate({ ...scope, status: 'LOCKED', version: control.version,
            active_calculation_id: mongoose.trusted({ $in: ['', null] }), frozen_snapshot_id: null }, { $set: {
            status: 'FINALIZED', frozen_snapshot_id: frozen._id,
            frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint, finalized_at: now,
            finalized_by_user_id: by.user_id, finalized_by_user_name: by.user_name,
            finalized_by_user_role: by.role, finalize_reason: cleanReason, updated_at: now,
            version: Number(control.version) + 1
        } }, { new: true, runValidators: true, session: dbSession });
        if (!updated) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε.');
        await auditModel.create([{ ...scope, event_type: 'FINALIZE', actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason,
            reference_id: String(frozen._id), details: { fingerprint: built.frozen_snapshot_fingerprint,
                baseline_origin: baselineOrigin,
                historical_reconstruction_version: historicalReconstructionVersion }, occurred_at: now }], { session: dbSession });
        return { idempotent: false, snapshot: frozen, control: updated };
    });
}

async function linkEmploymentPeriodSubmission({ session: userSession, scope: input, reason, submissionId, now = new Date(),
    submissionModel, periodControlModel = PeriodControlModel, auditModel = LifecycleAuditModel,
    transactionRunner = transaction }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'PERIOD_SUBMISSION_REASON_REQUIRED', 'Απαιτείται αιτιολογία σύνδεσης υποβολής.');
    if (!mongoose.isValidObjectId(String(submissionId || ''))) throw periodError('INVALID_SUBMISSION_REFERENCE', 400, 'Μη έγκυρη αναφορά υποβολής.');
    const submission = await submissionModel.findOne({ _id: submissionId, team: scope.team,
        companykod_object: scope.company_kod, ypokatasthma_kodikos: scope.ypokatasthma,
        employment_period_start: scope.period_start, employment_period_end: scope.period_end,
        submission_code: 'WTODailyA', submission_id: mongoose.trusted({ $type: 'number', $gt: 0 }),
        submission_status: 'SUCCESS', is_final: true, document_status: 'ACTIVE' }).lean();
    if (!submission?.submit_date || !submission?.protocol) throw periodError('SUBMISSION_NOT_AUTHORITATIVE', 409, 'Η υποβολή δεν διαθέτει έγκυρη ημερομηνία και πρωτόκολλο.');
    const submissionPeriod = authoritativeSubmissionPeriod(submission);
    if (!submissionPeriod || submissionPeriod.start !== scope.period_start.toISOString().slice(0, 10) ||
        submissionPeriod.end !== scope.period_end.toISOString().slice(0, 10)) {
        throw periodError('SUBMISSION_PERIOD_SCOPE_MISMATCH', 409, 'Η υποβολή δεν ανήκει στην ενεργή περίοδο.');
    }
    const timeliness = submissionTimeliness({ submittedAt: submission.submit_date, deadline: calculatePeriodDeadline(scope.period_end) });
    return transactionRunner(async (dbSession) => {
        const updated = await periodControlModel.findOneAndUpdate({ ...scope, status: 'FINALIZED' }, { $set: {
            submitted_at: submission.submit_date, submission_reference: submission._id,
            submission_protocol: submission.protocol, submission_status: submission.submission_status,
            submission_timeliness: timeliness, updated_at: now
        } }, { new: true, session: dbSession });
        if (!updated) throw periodError('PERIOD_NOT_FINALIZED', 409, 'Η περίοδος δεν είναι οριστικοποιημένη.');
        await auditModel.create([{ ...scope, event_type: 'SUBMISSION_LINK', actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason,
            reference_id: String(submission._id), details: { protocol: submission.protocol, timeliness }, occurred_at: now }], { session: dbSession });
        return updated;
    });
}

async function openCorrectiveCase({ session: userSession, scope: input, reason, caseId = crypto.randomUUID(), now = new Date(),
    periodControlModel = PeriodControlModel, correctiveModel = CorrectiveModel, auditModel = LifecycleAuditModel,
    indexGuard = assertPeriodLifecycleIndexesReady, transactionRunner = transaction }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'CORRECTIVE_REASON_REQUIRED', 'Απαιτείται αιτιολογία διορθωτικής μισθοδοσίας.');
    if (typeof indexGuard === 'function') await indexGuard();
    return transactionRunner(async (dbSession) => {
        const control = await periodControlModel.findOne({ ...scope, status: 'FINALIZED' }).session(dbSession).lean();
        if (!control?.frozen_snapshot_id || !control?.frozen_snapshot_fingerprint) throw periodError('CORRECTIVE_BASELINE_REQUIRED', 409, 'Δεν υπάρχει οριστικοποιημένο ιστορικό αποτέλεσμα.');
        const active = await correctiveModel.findOne({ ...scope, status: 'ACTIVE' }).session(dbSession).lean();
        if (active) return active;
        try {
            const documents = await correctiveModel.create([{ ...scope, case_id: caseId, reason: cleanReason,
                opened_at: now, opened_by_user_id: by.user_id, opened_by_user_name: by.user_name,
                opened_by_user_role: by.role, baseline_fingerprint: control.frozen_snapshot_fingerprint,
                baseline_snapshot_reference: control.frozen_snapshot_id, status: 'ACTIVE', created_at: now, updated_at: now }], { session: dbSession });
            await auditModel.create([{ ...scope, event_type: 'CORRECTIVE_OPEN', actor_user_id: by.user_id,
                actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason,
                reference_id: caseId, details: { baseline_fingerprint: control.frozen_snapshot_fingerprint }, occurred_at: now }], { session: dbSession });
            return documents[0];
        } catch (error) { if (error?.code === 11000) throw periodError('CORRECTIVE_CASE_ALREADY_ACTIVE', 409, 'Υπάρχει ήδη ενεργή διορθωτική μισθοδοσία.'); throw error; }
    });
}

// Employment approval records obligations; it never certifies financial settlement.
function buildEconomicDeferral({ current, incoming, outgoing, scope, caseId, baselineFingerprint }) {
    const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
    const fingerprint = value => crypto.createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
    const retained = current?.obligations || [];
    const entries = [...retained];
    for (const [direction, rows] of [['INCOMING', incoming], ['OUTGOING', outgoing || []]]) {
        for (const row of rows) {
            const evidence = canonicalize({ direction, source_case_id: row.source_case_id || caseId,
                source_baseline_fingerprint: row.source_baseline_fingerprint || baselineFingerprint,
                source_result_fingerprint: row.source_result_fingerprint || null,
                source_period_start: row.source_period_start || scope.period_start,
                target_period_start: row.target_period_start || scope.period_start,
                details: row });
            entries.push({ ...evidence, amount: null, status: 'DEFERRED_TO_PAYROLL', fingerprint: fingerprint(evidence) });
        }
    }
    const obligations = [...new Map(entries.map(entry => [entry.fingerprint, entry])).values()]
        .sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
    const result = { status: 'DEFERRED_TO_PAYROLL', financially_settled: false, obligations };
    return { ...result, fingerprint: fingerprint(result) };
}

function buildCorrectiveResult({ baselineSnapshot, correctedRows, correctedContext, correctedDeviations = [],
    requiresNewSubmission, deadline, now = new Date() }) {
    const deltaResult = buildCorrectiveDelta({ baselineRows: baselineSnapshot?.daily_results || [], correctedRows,
        payrollResults: baselineSnapshot?.payroll_results || [] });
    const correctedResult = { daily_results: correctedRows, deviations: correctedDeviations,
        ...(correctedContext?.weekly_settlements ? { weekly_settlements: correctedContext.weekly_settlements } : {}),
        ...(correctedContext?.economic_deferral ? { economic_deferral: correctedContext.economic_deferral } : {}) };
    const correctedResultFingerprint = crypto.createHash('sha256').update(JSON.stringify(
        require('./apasxoliseisPeriodFrozenSnapshotService').canonicalize(correctedResult))).digest('hex');
    return Object.freeze({ corrected_context: correctedContext, corrected_result: correctedResult,
        corrective_delta: deltaResult.delta, corrective_delta_fingerprint: deltaResult.fingerprint,
        corrected_result_fingerprint: correctedResultFingerprint,
        ...correctionSubmissionCapability({ requiresNewSubmission, deadline, now, isPastDeadline }) });
}

async function saveCorrectiveResult({ session: userSession, scope: input, caseId, reason,
    corrections, requestId, requiresNewSubmission = false, now = new Date(),
    previewOnly = false, confirmed = false, previewFingerprint = null,
    historicalPolicySupplement = null, loadCurrentCompanyPolicy = null, loadCertifiedCompanyPolicy = null,
    loadPreviousFrozenCompanyPolicy = null,
    loadOriginalSubmission = null,
    loadPendingWeeklySettlements = null,
    runAuthoritativeWeek, runAuthoritativeDailySlice,
    correctiveModel = CorrectiveModel, frozenModel = FrozenModel,
    auditModel = LifecycleAuditModel, transactionRunner = transaction }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'CORRECTIVE_CALCULATION_REASON_REQUIRED', 'Απαιτείται αιτιολογία διορθωτικού υπολογισμού.');
    const cleanRequestId = requiredText(requestId, 'INVALID_CORRECTIVE_REQUEST_ID', 'Μη έγκυρο αναγνωριστικό διορθωτικού αιτήματος.');
    const normalizedCommands = normalizeCorrectionCommands({ corrections });
    return transactionRunner(async (dbSession) => {
        const correctiveCase = await correctiveModel.findOne({ ...scope, case_id: caseId, status: 'ACTIVE' })
            .session(dbSession).lean();
        if (!correctiveCase) throw periodError('CORRECTIVE_CASE_NOT_ACTIVE', 409, 'Η διορθωτική υπόθεση δεν είναι ενεργή.');
        const baseline = await frozenModel.findOne({ _id: correctiveCase.baseline_snapshot_reference, ...scope,
            frozen_snapshot_fingerprint: correctiveCase.baseline_fingerprint }).session(dbSession).lean();
        if (!baseline?.frozen_snapshot) throw periodError('CORRECTIVE_BASELINE_MISMATCH', 409,
            'Το παγωμένο ιστορικό αποτέλεσμα δεν συμφωνεί με τη διορθωτική υπόθεση.');
        const incoming = loadPendingWeeklySettlements ? await loadPendingWeeklySettlements({ scope,
            employeeCodes: [...new Set(normalizedCommands.map(command => command.employee_kodikos))], session: dbSession }) : [];
        const historicalPolicy = require('./correctiveHistoricalPolicyService');
        let calculationSnapshot = baseline.frozen_snapshot;
        let policyEvidence = null;
        let originalCertification = null;
        let supplement = historicalPolicySupplement;
        if (historicalPolicy.missing(calculationSnapshot)) {
            const certified = loadCertifiedCompanyPolicy
                ? await loadCertifiedCompanyPolicy({ scope, session: dbSession, claim: !previewOnly }) : [];
            originalCertification = historicalPolicy.originalCertification(certified, scope);
            if (supplement && Object.keys(supplement).every(key => ['value', 'confirmed'].includes(key)))
                supplement = historicalPolicy.periodConfirmation(scope, supplement);
            if (originalCertification && supplement && supplement.value !== originalCertification.terms.value)
                throw historicalPolicy.invalid();
            supplement ||= originalCertification?.terms;
        }
        if (historicalPolicy.missing(calculationSnapshot) && !supplement && previewOnly) {
            const current = loadCurrentCompanyPolicy ? await loadCurrentCompanyPolicy({ scope, session: dbSession }) : null;
            return { preview: true, policy_required: true, historical_value_recorded: false,
                current_company_value: historicalPolicy.validValue(current?.[historicalPolicy.FIELD]) ? current[historicalPolicy.FIELD] : null,
                required_coverage: historicalPolicy.periodCoverage(scope) };
        }
        if (supplement) {
            const supplemented = historicalPolicy.supplement(calculationSnapshot, supplement);
            calculationSnapshot = supplemented.snapshot;
            policyEvidence = supplemented.evidence;
        }
        const boundaryPolicy = await historicalPolicy.previousPeriodPolicy({ snapshot: calculationSnapshot,
            scope, commands: normalizedCommands, session: dbSession, loadCertified: loadCertifiedCompanyPolicy,
            loadFrozen: loadPreviousFrozenCompanyPolicy });
        if (boundaryPolicy) calculationSnapshot = { ...calculationSnapshot, policy_context: {
            ...calculationSnapshot.policy_context, corrective_previous_period_policy: boundaryPolicy } };
        const reconstructed = reconstructCorrectedHistoricalResult({ baselineSnapshot: calculationSnapshot,
            commands: normalizedCommands, runAuthoritativeWeek, runAuthoritativeDailySlice });
        reconstructed.correctedContext.economic_deferral = buildEconomicDeferral({
            current: correctiveCase.corrected_context?.economic_deferral || correctiveCase.corrected_result?.economic_deferral, incoming,
            outgoing: reconstructed.correctedContext.weekly_settlements, scope, caseId,
            baselineFingerprint: correctiveCase.baseline_fingerprint });
        if (boundaryPolicy) reconstructed.correctedContext.historical_policy_boundary = boundaryPolicy;
        if (policyEvidence) {
            const evidence = { ...policyEvidence, attested_by: by.user_id, attested_name: by.user_name,
                attested_role: by.role, attested_at: now.toISOString(), baseline_fingerprint: correctiveCase.baseline_fingerprint,
                attested_in_case: caseId };
            reconstructed.correctedContext.historical_policy_supplement = originalCertification?.evidence || {
                ...evidence, certificate_fingerprint: historicalPolicy.certificationFingerprint(scope, evidence) };
        }
        if (reconstructed.correctedContext.result_status === 'PARTIAL') {
            const message = 'Η προεπισκόπηση είναι μερική: υπολογίστηκαν μόνο οι πλήρεις ιστορικές εβδομάδες. ' +
                'Οι διαθέσιμες ημέρες της τελευταίας διαμηνιαίας εβδομάδας παραμένουν αμετάβλητες και η εβδομαδιαία εκκαθάριση εκκρεμεί για τον επόμενο μήνα. ' +
                'Η οριστική έγκριση και αποθήκευση δεν επιτρέπονται όσο λείπουν ιστορικά στοιχεία. ' +
                '1. Ελέγξτε τις πλήρεις εβδομάδες στην προεπισκόπηση. ' +
                '2. Ζητήστε τεκμηριωμένα ιστορικά στοιχεία για τις ελλείπουσες ημέρες πριν από νέα πλήρη διόρθωση. ' +
                'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CORRECTIVE_PARTIAL_PREVIEW_ONLY.';
            if (!previewOnly) throw periodError('CORRECTIVE_PARTIAL_PREVIEW_ONLY', 409, message);
            const delta = buildCorrectiveDelta({ baselineRows: baseline.frozen_snapshot.daily_results,
                correctedRows: reconstructed.correctedRows, payrollResults: baseline.frozen_snapshot.payroll_results });
            return { preview: true, result_status: 'PARTIAL', can_approve: false,
                can_submit_correction: false, pending_weeks: reconstructed.correctedContext.pending_weeks,
                before: baseline.frozen_snapshot.daily_results, after: reconstructed.correctedRows,
                delta: delta.delta, baseline_fingerprint: correctiveCase.baseline_fingerprint,
                historical_policy_supplement: policyEvidence, message };
        }
        if (normalizedCommands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS')) {
            const submission = loadOriginalSubmission ? await loadOriginalSubmission({scope,session:dbSession}) : null;
            reconstructed.correctedContext.original_submission_comparison = require('./correctiveWtoDailyComparisonService')
                .compareCorrectiveWtoDaily({submission,baselineSnapshot:baseline.frozen_snapshot,correctedRows:reconstructed.correctedRows});
        }
        const calculationCommandFingerprint = crypto.createHash('sha256').update(JSON.stringify({
            corrections: normalizedCommands, requires_new_submission: requiresNewSubmission === true, reason: cleanReason,
            ...(policyEvidence ? { historical_policy_supplement: policyEvidence } : {}),
            ...(boundaryPolicy ? { historical_policy_boundary: boundaryPolicy } : {})
        })).digest('hex');
        if (correctiveCase.last_calculation_request_id === cleanRequestId) {
            if (correctiveCase.last_calculation_command_fingerprint !== calculationCommandFingerprint) {
                throw periodError('CORRECTIVE_REQUEST_ID_CONFLICT', 409, 'Το αναγνωριστικό αιτήματος έχει χρησιμοποιηθεί για διαφορετική διόρθωση.');
            }
            return { record: correctiveCase, idempotent: true };
        }
        const built = buildCorrectiveResult({ baselineSnapshot: baseline.frozen_snapshot,
            correctedRows: reconstructed.correctedRows, correctedContext: reconstructed.correctedContext,
            correctedDeviations: reconstructed.correctedDeviations,
            requiresNewSubmission, deadline: calculatePeriodDeadline(scope.period_end), now });
        if (built.corrected_result.economic_deferral || policyEvidence || previewOnly || confirmed ||
            normalizedCommands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS')) {
            const binding = JSON.stringify({ scope, actor: by.user_id, caseId,
                version: correctiveCase.result_version, baseline: correctiveCase.baseline_fingerprint,
                command: calculationCommandFingerprint, result: built.corrected_result_fingerprint,
                ...(!historicalPolicySupplement && originalCertification ? {
                    company_certificate: originalCertification.evidence.certificate_fingerprint } : {}) });
            const fingerprint = crypto.createHmac('sha256', correctivePreviewSecret).update(binding).digest('hex');
            if (previewOnly) return { preview: true, preview_fingerprint: fingerprint,
                ...(reconstructed.correctedContext.result_status === 'MONTHLY_COMPLETE' ? {
                    result_status: 'MONTHLY_COMPLETE', can_approve: true,
                    weekly_settlements: reconstructed.correctedContext.weekly_settlements } : {}),
                economic_deferral: built.corrected_result.economic_deferral,
                before: baseline.frozen_snapshot.daily_results, after: reconstructed.correctedRows,
                delta: built.corrective_delta, baseline_fingerprint: correctiveCase.baseline_fingerprint,
                historical_policy_supplement: policyEvidence,
                original_submission_comparison:reconstructed.correctedContext.original_submission_comparison,
                corrected_result_fingerprint: built.corrected_result_fingerprint };
            if (confirmed !== true || typeof previewFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(previewFingerprint) ||
                !crypto.timingSafeEqual(Buffer.from(previewFingerprint), Buffer.from(fingerprint)))
                throw periodError('CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED', 409,
                    'Η αποθήκευση της διόρθωσης σταμάτησε επειδή δεν επιβεβαιώθηκε η ίδια προεπισκόπηση. ' +
                    '1. Εκτελέστε νέα προεπισκόπηση ΠΡΙΝ/ΜΕΤΑ. 2. Εγκρίνετε τις διαφορές που εμφανίζονται. ' +
                    'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED.');
        }
        const updated = await correctiveModel.findOneAndUpdate({ ...scope, case_id: caseId, status: 'ACTIVE',
            result_version: Number(correctiveCase.result_version || 0) },
            { $set: { ...built, calculated_at: now, updated_at: now,
                last_calculation_request_id: cleanRequestId,
                last_calculation_command_fingerprint: calculationCommandFingerprint },
            $inc: { result_version: 1 } }, { new: true, session: dbSession });
        if (!updated) throw periodError('CORRECTIVE_CALCULATION_CONFLICT', 409, 'Η διορθωτική υπόθεση άλλαξε ταυτόχρονα.');
        await auditModel.create([{ ...scope, event_type: 'CORRECTIVE_CALCULATION', actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason, reference_id: caseId,
            details: { corrected_result_fingerprint: built.corrected_result_fingerprint,
                economic_deferral: built.corrected_result.economic_deferral,
                ...(built.corrected_result.weekly_settlements ? { weekly_settlements: built.corrected_result.weekly_settlements } : {}),
                ...(boundaryPolicy ? { historical_policy_boundary: boundaryPolicy } : {}),
                ...(originalCertification ? { reused_company_certificate: originalCertification.evidence.certificate_fingerprint }
                    : policyEvidence ? { historical_policy_supplement: reconstructed.correctedContext.historical_policy_supplement } : {}) }, occurred_at: now },
        { ...scope, event_type: 'SUBMISSION_NEEDED_DETERMINATION', actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason, reference_id: caseId,
            details: { requires_new_submission: built.requires_new_submission,
                can_submit_correction: built.can_submit_correction }, occurred_at: now }], { session: dbSession, ordered: true });
        return { record: updated, idempotent: false };
    });
}

async function closeCorrectiveCase({ session: userSession, scope: input, caseId, reason, now = new Date(),
    correctiveModel = CorrectiveModel, auditModel = LifecycleAuditModel, transactionRunner = transaction }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'CORRECTIVE_CLOSE_REASON_REQUIRED', 'Απαιτείται αιτιολογία κλεισίματος διορθωτικής υπόθεσης.');
    return transactionRunner(async (dbSession) => {
        const current = await correctiveModel.findOne({ ...scope, case_id: caseId, status: 'ACTIVE' }).session(dbSession).lean();
        if (!current?.corrected_result_fingerprint || !current?.corrective_delta_fingerprint || !current?.corrective_delta) throw periodError(
            'CORRECTIVE_CASE_NOT_CLOSABLE', 409, 'Η διορθωτική υπόθεση δεν διαθέτει αποθηκευμένο αποτέλεσμα.');
        const updated = await correctiveModel.findOneAndUpdate({ ...scope, case_id: caseId, status: 'ACTIVE',
            result_version: current.result_version, corrected_result_fingerprint: current.corrected_result_fingerprint }, { $set: { status: 'CLOSED', closed_at: now,
            closed_by_user_id: by.user_id, updated_at: now } }, { new: true, session: dbSession });
        if (!updated) throw periodError('CORRECTIVE_CASE_NOT_CLOSABLE', 409, 'Η διορθωτική υπόθεση δεν μπορεί να κλείσει.');
        await auditModel.create([{ ...scope, event_type: 'CORRECTIVE_CLOSE', actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason,
            reference_id: caseId, details: {}, occurred_at: now }], { session: dbSession });
        return updated;
    });
}

module.exports = { athensDateKey, submissionTimeliness, authoritativeSubmissionPeriod, finalizeEmploymentPeriod,
    linkEmploymentPeriodSubmission, openCorrectiveCase, buildCorrectiveResult,
    saveCorrectiveResult, closeCorrectiveCase };
