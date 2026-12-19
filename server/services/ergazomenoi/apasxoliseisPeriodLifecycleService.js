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
const { buildEmploymentPeriodFrozenSnapshot, assertFrozenSnapshotSize, hashCanonical,
    storedFrozenFingerprint } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { buildCorrectiveDelta, correctionSubmissionCapability,
    normalizeCorrectionCommands, reconstructCorrectedHistoricalResult } = require('./apasxoliseisPeriodCorrectiveService');
const { assertPeriodLifecycleIndexesReady } = require('./apasxoliseisPeriodLifecycleIndexGuardService');
const { isHistoricalDependencyCurrent } =
    require('./apasxoliseisHistoricalPeriodReconstructionService');
const { monthlyCalculationReady } = require('./employmentInterimScopeService');
const { fenceEmployeeHistoryReferences, frozenLoanReferenceInputs } =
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

function snapshotStale() {
    return periodError('PERIOD_FINALIZE_SNAPSHOT_STALE', 409,
        'Η οριστικοποίηση σταμάτησε επειδή άλλαξαν τα αποτελέσματα ή τα στοιχεία της περιόδου. Δεν αποθηκεύτηκε οριστικοποίηση.\n1. Ανανεώστε τα αποτελέσματα της περιόδου.\n2. Ελέγξτε τα νέα στοιχεία και οριστικοποιήστε ξανά.\nΚωδικός αναφοράς: PERIOD_FINALIZE_SNAPSHOT_STALE.');
}

function snapshotDependenciesFingerprint(input) {
    if (!Array.isArray(input?.writeDependencies)) throw snapshotStale();
    return hashCanonical([input.verifiedPriorRows ?? null, input.normalResultCertificate ?? null, input.writeDependencies.map(([model, rows]) =>
        [model.collection.name, hashCanonical(rows.slice().sort((a, b) => String(a._id).localeCompare(String(b._id))))])]);
}

function assertUnfrozenWeeklyResultsCurrent(input, assertErganiResultsCurrent) {
    const priorIds = new Set((input?.verifiedPriorRows ?? []).map(row => String(row._id)));
    assertErganiResultsCurrent(input?.weeklyDailyResults?.filter(row => !priorIds.has(String(row._id))));
}

function assertFinalizationAllowed(control, scope, now, requireMonthlyCalculation) {
    if (!control || control.status !== 'LOCKED') throw periodError('PERIOD_FINALIZE_REQUIRES_LOCKED', 409, 'Η περίοδος πρέπει πρώτα να κλειδωθεί.');
    if (control.active_calculation_id) throw periodError('PERIOD_CONTROL_CALCULATION_IN_PROGRESS', 409,
        'Δεν είναι δυνατή η οριστικοποίηση όσο εκτελείται Υπολογισμός Απασχολήσεων.');
    if (control.frozen_snapshot_id) throw periodError('PERIOD_ALREADY_FINALIZED', 409, 'Η περίοδος έχει ήδη οριστικοποιηθεί.');
    if (requireMonthlyCalculation && !monthlyCalculationReady(scope, control, now)) {
        const code = 'EMPLOYMENT_MONTH_CALCULATION_REQUIRED';
        throw periodError(code, 409, 'Η οριστικοποίηση σταμάτησε επειδή δεν έχει επιβεβαιωθεί πλήρης υπολογισμός για τον μήνα που έκλεισε. '
            + '1. Μετά τη λήξη του μήνα εκτελέστε Υπολογισμό Απασχολήσεων για όλες τις ημερομηνίες του. '
            + '2. Ελέγξτε τα αποτελέσματα και επαναλάβετε την οριστικοποίηση. Δεν αποθηκεύτηκε οριστικοποίηση. '
            + 'Κωδικός αναφοράς: ' + code);
    }
}

function finalizationReplay(existing, scope, reason) {
    const sameScope = ['team', 'company_kod', 'ypokatasthma'].every(key => String(existing[key]) === String(scope[key])) &&
        ['period_start', 'period_end'].every(key => new Date(existing[key]).getTime() === scope[key].getTime());
    if (!sameScope || existing.finalize_reason !== reason) throw periodError('PERIOD_FINALIZE_REQUEST_CONFLICT', 409,
        'Η οριστικοποίηση σταμάτησε επειδή το ίδιο αίτημα είχε καταγραφεί για διαφορετική περίοδο ή αιτιολογία. Δεν αποθηκεύτηκε νέα αλλαγή.\n1. Ελέγξτε την ήδη καταγεγραμμένη οριστικοποίηση.\n2. Ανανεώστε την περίοδο πριν από νέα εντολή.\nΚωδικός αναφοράς: PERIOD_FINALIZE_REQUEST_CONFLICT.');
    return { idempotent: true, snapshot: existing };
}

async function finalizeEmploymentPeriod({ session: userSession, scope: input, reason, requestId, snapshotInput, now = new Date(),
    periodControlModel = PeriodControlModel, frozenModel = FrozenModel, auditModel = LifecycleAuditModel,
    indexGuard = assertPeriodLifecycleIndexesReady, transactionRunner = transaction,
    loadFreshSnapshotInput = null, claimSnapshotInputs = null, loadSnapshotInput = null,
    scalableStorage = null,
    referenceFence = fenceEmployeeHistoryReferences, requireMonthlyCalculation = false,
    verifyFinalizationBoundary, historicalFingerprintResolver = async (options) => (await require('./employmentTimeStage3Reassessment')
        .calculateAttestedPeriodFingerprints(options)).fingerprints }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'PERIOD_FINALIZE_REASON_REQUIRED', 'Απαιτείται αιτιολογία οριστικοποίησης.');
    const cleanRequestId = requiredText(requestId, 'INVALID_PERIOD_FINALIZE_REQUEST_ID', 'Μη έγκυρο αναγνωριστικό αιτήματος.');
    if (typeof indexGuard === 'function') await indexGuard();
    const { assertErganiResultsCurrent } = require('./erganiResultFreshnessService');
    const storage = scalableStorage && require('./employmentFrozenSnapshotStorageService');
    const replayFilter = { team: scope.team, company_kod: scope.company_kod, request_id: cleanRequestId };
    const readExisting = dbSession => {
        const query = frozenModel.findOne(replayFilter);
        if (storage) query.select('-frozen_snapshot');
        return query.session(dbSession).lean();
    };
    let preflightControl;
    if (storage) {
        const existing = await readExisting(null);
        if (existing) {
            const replay = finalizationReplay(existing, scope, cleanReason);
            if (existing.storage_manifest) await storage.readVerifiedSections(frozenModel.db, existing, { collect: false });
            return replay;
        }
        preflightControl = await periodControlModel.findOne(scope).lean();
        assertFinalizationAllowed(preflightControl, scope, now, requireMonthlyCalculation);
    }
    let initialInput = loadSnapshotInput ? await loadSnapshotInput({ scope, control: preflightControl }) : snapshotInput;
    assertErganiResultsCurrent(initialInput?.dailyResults);
    assertUnfrozenWeeklyResultsCurrent(initialInput, assertErganiResultsCurrent);
    let prepared = buildEmploymentPeriodFrozenSnapshot({ ...initialInput, scope });
    if (!storage) assertFrozenSnapshotSize(mongoose.mongo.BSON.calculateObjectSize(prepared.snapshot));
    if (verifyFinalizationBoundary) await verifyFinalizationBoundary(initialInput);
    const dependenciesFingerprint = storage && snapshotDependenciesFingerprint(initialInput);
    let staged;
    let transactionalSnapshot;
    let frozenLoanReferences;
    if (storage) {
        frozenLoanReferences = frozenLoanReferenceInputs({ ...scope, frozen_snapshot: prepared.snapshot });
        if (initialInput.normalResultCertificate) transactionalSnapshot = prepared.snapshot;
        else {
            staged = await storage.stageEmploymentFrozenSnapshot({ connection: frozenModel.db, scope,
                requestId: cleanRequestId, reason: cleanReason, snapshot: prepared.snapshot, onPart: scalableStorage.onPart });
            await storage.readVerifiedSections(frozenModel.db, { ...scope, ...staged,
                request_id: cleanRequestId, finalize_reason: cleanReason }, { collect: false });
        }
        const { snapshot, ...metadata } = prepared;
        prepared = metadata;
        initialInput = null;
    }
    const publish = () => transactionRunner(async dbSession => {
        const existing = await readExisting(dbSession);
        if (existing) return finalizationReplay(existing, scope, cleanReason);
        const control = await periodControlModel.findOne(scope).session(dbSession).lean();
        assertFinalizationAllowed(control, scope, now, requireMonthlyCalculation);
        if (storage) {
            if (String(control._id) !== String(preflightControl._id) || control.version !== preflightControl.version ||
                control.write_fence_version !== preflightControl.write_fence_version ||
                control.successful_calculation_version !== preflightControl.successful_calculation_version ||
                control.last_successful_calculation_id !== preflightControl.last_successful_calculation_id) throw snapshotStale();
            await require('./employeeHistoryPeriodSerializationService').claimPeriodModelCompany({ periodControlModel, scope, session: dbSession });
        }
        if (control.historical_reconstruction_status === 'COMPLETED') {
            const currentFingerprints = await historicalFingerprintResolver({ scope, control,
                session: dbSession, connection: periodControlModel.db });
            if (!isHistoricalDependencyCurrent(control, currentFingerprints)) {
                throw periodError('HISTORICAL_RECONSTRUCTION_STALE_CANNOT_FINALIZE', 409,
                    'Η παρωχημένη ιστορική ανακατασκευή πρέπει πρώτα να επανεκτιμηθεί.');
            }
        }
        const historicalReconstructionVersion = Number(control.historical_reconstruction_version || 0);
        const versionQuery = frozenModel.findOne({ ...scope, historical_reconstruction_version: historicalReconstructionVersion });
        if (storage) versionQuery.select('_id');
        const existingVersion = await versionQuery.session(dbSession).lean();
        if (existingVersion) throw periodError('PERIOD_FROZEN_SNAPSHOT_VERSION_CONFLICT', 409,
            'Υπάρχει ήδη παγωμένο αποτέλεσμα για την ίδια έκδοση ιστορικής ανακατασκευής.');
        const baselineOrigin = control.historical_reconstruction_status === 'COMPLETED'
            ? 'HISTORICAL_RECONSTRUCTION_AFTER_DEADLINE' : 'NORMAL';
        let built = prepared;
        if (loadFreshSnapshotInput) {
            const freshInput = await loadFreshSnapshotInput({ session: dbSession, scope, control, verificationOnly: Boolean(storage) });
            if (storage) {
                if (snapshotDependenciesFingerprint(freshInput) !== dependenciesFingerprint) throw snapshotStale();
            } else {
                assertErganiResultsCurrent(freshInput?.dailyResults);
                assertUnfrozenWeeklyResultsCurrent(freshInput, assertErganiResultsCurrent);
                built = buildEmploymentPeriodFrozenSnapshot({ ...freshInput, scope });
                if (built.frozen_snapshot_fingerprint !== prepared.frozen_snapshot_fingerprint) throw snapshotStale();
            }
            if (claimSnapshotInputs) await claimSnapshotInputs(freshInput, dbSession, { segmented: Boolean(storage) });
        } else if (storage) throw snapshotStale();
        const parts = transactionalSnapshot
            ? await storage.stageEmploymentFrozenSnapshot({ connection: frozenModel.db, scope,
                requestId: cleanRequestId, reason: cleanReason, snapshot: transactionalSnapshot, session: dbSession })
            : staged;
        if (storage) {
            const record = { ...scope, ...parts, request_id: cleanRequestId, finalize_reason: cleanReason };
            await storage.assertPublishedPartInventory(frozenModel.db, record, dbSession);
            if (transactionalSnapshot) await storage.readVerifiedSections(frozenModel.db, record,
                { session: dbSession, collect: false });
        }
        let documents;
        try {
            const { snapshot, ...metadata } = built;
            const frozenRecord = { ...scope, ...metadata, ...(storage ? parts : { frozen_snapshot: snapshot }),
                finalized_at: now, finalized_by_user_id: by.user_id, finalized_by_user_name: by.user_name,
                finalized_by_user_role: by.role, finalize_reason: cleanReason, request_id: cleanRequestId,
                baseline_origin: baselineOrigin,
                historical_reconstruction_version: historicalReconstructionVersion,
                created_at: now };
            await referenceFence({ collectionName: 'Apasxoliseis_Period_Frozen_Snapshots',
                documents: [frozenRecord], session: dbSession, ...(storage ? { batch: true, frozenLoanReferences } : {}) });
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
            ...(storage && control.write_fence_version != null ? { write_fence_version: control.write_fence_version } : {}),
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
    try { return await publish(); }
    catch (error) {
        if (!storage || ![11000, 112].includes(error.code) && error.code !== 'PERIOD_CONTROL_STATE_CONFLICT' &&
            error.code !== 'PERIOD_FROZEN_SNAPSHOT_VERSION_CONFLICT' && error.code !== 'PERIOD_FINALIZE_REQUIRES_LOCKED') throw error;
        const winner = await readExisting(null);
        if (!winner) throw error;
        const replay = finalizationReplay(winner, scope, cleanReason);
        if (winner.storage_manifest) await storage.readVerifiedSections(frozenModel.db, winner, { collect: false });
        return replay;
    }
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
    const correctedResultFingerprint = hashCanonical(correctedResult);
    return withCorrectiveLoanEvidence({ corrected_context: correctedContext, corrected_result: correctedResult,
        corrective_delta: deltaResult.delta, corrective_delta_fingerprint: deltaResult.fingerprint,
        corrected_result_fingerprint: correctedResultFingerprint,
        ...correctionSubmissionCapability({ requiresNewSubmission, deadline, now, isPastDeadline }) });
}

// Borrowed facts have their own owner and never enter the locally calculated
// daily rows or the monetary totals. Bind their evidence to both case hashes.
function withCorrectiveLoanEvidence(result) {
    const loans = result.corrected_context?.loan_transfer_corrections;
    if (!loans?.length) return Object.freeze(result);
    const loan_transfer_fingerprint = hashCanonical(loans);
    const corrected_result = { ...result.corrected_result, loan_transfer_fingerprint };
    const corrective_delta = { ...result.corrective_delta, loan_transfer_fingerprint };
    return Object.freeze({ ...result, corrected_result, corrective_delta,
        corrected_result_fingerprint: hashCanonical(corrected_result),
        corrective_delta_fingerprint: hashCanonical(corrective_delta) });
}

function correctiveLoanPreviewFingerprint(binding) {
    return crypto.createHmac('sha256', correctivePreviewSecret).update(hashCanonical(binding)).digest('hex');
}

async function supplementEmploymentPeriod({ session: userSession, scope: input, employeeCode, reason,
    approved = false, previewFingerprint }) {
    const scope = normalizeScope(input);
    const by = actor(userSession);
    const code = String(employeeCode || '').trim();
    const cleanReason = requiredText(reason, 'CORRECTIVE_REASON_REQUIRED', 'Απαιτείται αιτιολογία συμπλήρωσης.');
    const fail = (id, message) => periodError(id, 409, message);
    if (!/^[\w-]{1,20}$/.test(code) || cleanReason.length > 2000 ||
        scope.team !== userSession.userTeam || scope.company_kod !== String(userSession.companyInUse)) {
        throw periodError('CORRECTIVE_SUPPLEMENT_INVALID', 400, 'Ελέγξτε τον κωδικό εργαζομένου και την αιτιολογία.');
    }
    const work = async dbSession => {
        if (dbSession) await require('./employeeHistoryPeriodSerializationService').claimPeriodModelCompany({
            periodControlModel: PeriodControlModel, scope, session: dbSession
        });
        const control = await PeriodControlModel.findOne({ ...scope, status: 'FINALIZED' }).session(dbSession).lean();
        if (!control?.frozen_snapshot_id || !control.frozen_snapshot_fingerprint) {
            throw fail('CORRECTIVE_BASELINE_REQUIRED', 'Η περίοδος χρειάζεται επαληθευμένο οριστικοποιημένο αποτέλεσμα.');
        }
        const caseId = `employment-supplement-${control.frozen_snapshot_id}-${code}`;
        const prior = await CorrectiveModel.findOne({ ...scope, $or: [{ status: 'ACTIVE' },
            { corrected_result_fingerprint: mongoose.trusted({ $nin: ['', null] }) }] })
            .select('case_id last_calculation_command_fingerprint').session(dbSession).lean();
        if (prior?.case_id === caseId) {
            if (approved && prior.last_calculation_command_fingerprint === previewFingerprint)
                return { idempotent: true, case_id: caseId };
            throw fail('CORRECTIVE_SUPPLEMENT_ALREADY_SAVED', 'Η συμπλήρωση για τον εργαζόμενο έχει ήδη αποθηκευτεί.');
        }
        if (prior) throw fail('CORRECTIVE_SUPPLEMENT_CASE_CONFLICT',
            'Υπάρχει διορθωτική υπόθεση για την περίοδο. Η συμπλήρωση σταμάτησε για να διατηρηθούν τα αποτελέσματά της.');
        const document = await FrozenModel.findOne({ ...scope, _id: control.frozen_snapshot_id,
            frozen_snapshot_fingerprint: control.frozen_snapshot_fingerprint }).session(dbSession).lean();
        const baseline = require('./authoritativeCrossPeriodRowsService').validateSnapshot(document, control);
        if (baseline.employees.some(row => row.kodikos === code) || baseline.daily_results.some(row => row.kodikos === code))
            throw fail('CORRECTIVE_SUPPLEMENT_EMPLOYEE_EXISTS', 'Ο εργαζόμενος υπάρχει ήδη στο αρχικό αποτέλεσμα.');

        const { ErgazomenoiModel, ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
        const { addDaysUtc } = require('../../utils/date/mondaySundayWeek');
        const native = await ProdhlomenaOrariaModel.find({ team: scope.team, company_kod: scope.company_kod,
            ypokatasthma: scope.ypokatasthma, kodikos: code, hmeromhnia: mongoose.trusted({
                $gte: scope.period_start, $lt: addDaysUtc(scope.period_end, 1)
            }) }).session(dbSession).lean();
        const received = await require('./employmentLoanTransferService').loadFrozenLoanDays({
            connection: FrozenModel.db, scope, rows: native, session: dbSession, employeeCode: code
        });
        const days = new Set(received.map(row => dateKeyUtc(row.hmeromhnia)));
        for (let day = scope.period_start; day <= scope.period_end; day = addDaysUtc(day, 1)) {
            if (!days.has(dateKeyUtc(day))) throw fail('CORRECTIVE_SUPPLEMENT_INCOMPLETE',
                'Απαιτούνται επαληθευμένες παραλαβές για όλες τις ημέρες της περιόδου.');
        }
        const employeeId = received[0].employee_id;
        const employee = await ErgazomenoiModel.findOne({ _id: employeeId, team: scope.team,
            company_kod: scope.company_kod, kodikos: code }).select('_id kodikos eponymo onoma afm').session(dbSession).lean();
        if (!employee || received.some(row => row.employee_id !== employeeId))
            throw fail('CORRECTIVE_SUPPLEMENT_EMPLOYEE_MISMATCH', 'Δεν επιβεβαιώθηκε ενιαία ταυτότητα εργαζομένου στις παραλαβές.');

        const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
        const rows = canonicalize(received).sort((a, b) => a.hmeromhnia.localeCompare(b.hmeromhnia));
        const supplement = { employee: canonicalize(employee), baseline_version: control.historical_reconstruction_version,
            rows_fingerprint: hashCanonical(rows) };
        const confirmation = correctiveLoanPreviewFingerprint([caseId, by.user_id, cleanReason,
            control.frozen_snapshot_fingerprint, supplement]);
        const counts = { employees_before: baseline.employees.length, employees_after: baseline.employees.length + 1,
            approved_days: rows.length, employee_code: code, from: dateKeyUtc(scope.period_start), through: dateKeyUtc(scope.period_end) };
        if (!approved) return { ...counts, preview_fingerprint: confirmation, rows: rows.map(row => ({
            date: dateKeyUtc(row.hmeromhnia), category: row.kathgoria_adeias_apologistika || row.kathgoria_ergasias_apologistika,
            declared: row.ores_ergasias, actual: row.ores_pragmatikhs_ergasias_apologistika, payable: row.ores_ergasias_apologistika
        })) };
        if (confirmation !== previewFingerprint) throw fail('CORRECTIVE_SUPPLEMENT_STALE',
            'Τα τεκμήρια άλλαξαν. Επαναλάβετε την προεπισκόπηση πριν εγκρίνετε.');

        const corrected_result = { daily_results: [...baseline.daily_results, ...rows], deviations: baseline.deviations,
            employment_supplement: supplement };
        const corrective_delta = { employment_supplement: { ...counts, rows_fingerprint: supplement.rows_fingerprint } };
        const { packCorrectiveResult } = require('./employmentCorrectiveSnapshotOverlayService');
        const persisted = packCorrectiveResult(document, { corrected_result, corrective_delta,
            corrected_result_fingerprint: hashCanonical(corrected_result),
            corrective_delta_fingerprint: hashCanonical(corrective_delta) });
        const now = new Date();
        await CorrectiveModel.create([{ ...scope, ...persisted, case_id: caseId, reason: cleanReason, status: 'CLOSED',
            baseline_snapshot_reference: document._id, baseline_fingerprint: document.frozen_snapshot_fingerprint,
            opened_at: now, opened_by_user_id: by.user_id, opened_by_user_name: by.user_name, opened_by_user_role: by.role,
            calculated_at: now, closed_at: now, closed_by_user_id: by.user_id, result_version: 1,
            last_calculation_command_fingerprint: confirmation }], { session: dbSession });
        await LifecycleAuditModel.create([{
            ...scope, event_type: 'CORRECTIVE_CALCULATION', actor_user_id: by.user_id, actor_user_name: by.user_name,
            actor_user_role: by.role, reason: cleanReason, reference_id: caseId, occurred_at: now,
            details: { action: 'APPROVE_EMPLOYMENT_SUPPLEMENT', ...counts, baseline_reference: String(document._id),
                baseline_fingerprint: document.frozen_snapshot_fingerprint, corrected_result_fingerprint: persisted.corrected_result_fingerprint,
                receipts: rows.map(row => ({ day: dateKeyUtc(row.hmeromhnia), daily_row: row._id,
                    ...row.ergani_pipeline.employment_loan })) }
        }], { session: dbSession });
        return { ...counts, case_id: caseId };
    };
    if (!approved) return work(null);
    await assertPeriodLifecycleIndexesReady();
    return transaction(work);
}

function compareCorrectiveLoanFacts(before, after) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap(field => {
        const from = before[field] ?? null, to = after[field] ?? null;
        if (from === to) return [];
        return [{ field, before: from, after: to, difference: Number.isFinite(from) && Number.isFinite(to)
            ? Number((to - from).toFixed(6)) : null }];
    });
}

// Called only with server-verified published facts in the receipt transaction.
async function saveCorrectiveLoanResult({ session: userSession, scope, correctiveCase, loanChanges, dbSession,
    now = new Date(), correctiveModel = CorrectiveModel, frozenModel = FrozenModel, auditModel = LifecycleAuditModel }) {
    const by = actor(userSession);
    const baseline = await frozenModel.findOne({ ...scope, _id: correctiveCase.baseline_snapshot_reference,
        frozen_snapshot_fingerprint: correctiveCase.baseline_fingerprint }).session(dbSession).lean();
    if (!baseline?.frozen_snapshot || !baseline.storage_manifest &&
        storedFrozenFingerprint(baseline.frozen_snapshot) !== correctiveCase.baseline_fingerprint)
        throw periodError('CORRECTIVE_BASELINE_MISMATCH', 409, 'Δεν επιβεβαιώθηκε το παγωμένο αποτέλεσμα.');
    const prior = await correctiveModel.findOne({ ...scope, _id: correctiveCase._id, status: 'ACTIVE',
        result_version: correctiveCase.result_version }).session(dbSession).lean();
    if (!prior) throw periodError('CORRECTIVE_CALCULATION_CONFLICT', 409, 'Η διορθωτική υπόθεση άλλαξε ταυτόχρονα.');
    const loanKeys = new Map(loanChanges.map(({ key, target }) => [`${target.employee_kodikos}|${target.date}`, key]));
    if (baseline.frozen_snapshot.daily_results.some(row => {
        const identity = `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;
        const receipt = row.ergani_pipeline?.employment_loan?.receipt;
        return loanKeys.has(identity) && (!receipt || receipt !== loanKeys.get(identity));
    })) {
        throw periodError('CORRECTIVE_LOAN_NATIVE_DAY_CONFLICT', 409, 'Η ίδια ημέρα υπάρχει ήδη στο παγωμένο αποτέλεσμα του προορισμού.');
    }
    const approvals = new Map((prior.corrected_context?.loan_transfer_corrections || []).map(item => [item.key, item]));
    for (const change of loanChanges) {
        const previous = approvals.get(change.key);
        const before = previous?.before || change.before;
        approvals.set(change.key, { ...change, before, before_evidence: previous?.before_evidence || change.before_evidence,
            differences: compareCorrectiveLoanFacts(before, change.after) });
    }
    const loans = [...approvals.values()].sort((a, b) => a.key.localeCompare(b.key));
    const cleanReason = 'Έγκριση διορθωτικών Απασχολήσεων από δανειζόμενη εταιρεία';
    const current = prior.corrected_context?.economic_deferral || prior.corrected_result?.economic_deferral;
    const economic_deferral = buildEconomicDeferral({
        current: { obligations: (current?.obligations || []).filter(item => !item.details?.loan_transfer_key) },
        incoming: loans.map(({ key, target, source }) => ({ loan_transfer_key: key,
            employee_kodikos: target.employee_kodikos, date: target.date, source_case_id: source.case_id,
            source_baseline_fingerprint: source.baseline, source_result_fingerprint: source.result,
            source_period_start: source.period_start })), scope, caseId: prior.case_id,
        baselineFingerprint: prior.baseline_fingerprint });
    const correctedContext = { ...prior.corrected_context, loan_transfer_corrections: loans, economic_deferral };
    const built = prior.corrected_result_fingerprint ? withCorrectiveLoanEvidence({ corrected_context: correctedContext,
        corrected_result: { ...prior.corrected_result, economic_deferral }, corrective_delta: prior.corrective_delta,
        requires_new_submission: prior.requires_new_submission, can_submit_correction: prior.can_submit_correction })
        : buildCorrectiveResult({ baselineSnapshot: baseline.frozen_snapshot, correctedRows: baseline.frozen_snapshot.daily_results,
            correctedContext, correctedDeviations: baseline.frozen_snapshot.deviations,
            requiresNewSubmission: false, deadline: calculatePeriodDeadline(scope.period_end), now });
    const persisted = baseline.storage_manifest ? require('./employmentCorrectiveSnapshotOverlayService')
        .packCorrectiveResult(baseline, built) : built;
    const updated = await correctiveModel.findOneAndUpdate({ ...scope, _id: prior._id, status: 'ACTIVE',
        result_version: correctiveCase.result_version, baseline_fingerprint: correctiveCase.baseline_fingerprint },
    { $set: { ...persisted, calculated_at: now, updated_at: now }, $inc: { result_version: 1 } },
    { returnDocument: 'after', session: dbSession });
    if (!updated) throw periodError('CORRECTIVE_CALCULATION_CONFLICT', 409, 'Η διορθωτική υπόθεση άλλαξε ταυτόχρονα.');
    await auditModel.create([{ ...scope, event_type: 'CORRECTIVE_CALCULATION', actor_user_id: by.user_id,
        actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason, reference_id: prior.case_id,
        details: { corrected_result_fingerprint: built.corrected_result_fingerprint,
            loan_transfer_changes: loanChanges, loan_transfer_fingerprint: built.corrected_result.loan_transfer_fingerprint },
        occurred_at: now }], { session: dbSession });
    return { case_id: prior.case_id, result_fingerprint: built.corrected_result_fingerprint,
        loan_transfer_fingerprint: built.corrected_result.loan_transfer_fingerprint };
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
    const employmentTime = require('./employmentCalculationEvidenceService').employmentTimeCalculationContext(correctiveModel);
    if (employmentTime?.database) {
        require('./employmentTimeIsolatedDatabase').assertEmploymentTimeTestDatabase(employmentTime.database,
            [correctiveModel, frozenModel, auditModel]);
        if (transactionRunner === transaction || !scope.team.startsWith('SYNTHETIC_') || requiresNewSubmission)
            throw periodError('EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION', 409, 'Η συνθετική διόρθωση απαιτεί απομονωμένη συναλλαγή.');
    } else if (employmentTime && (!previewOnly || transactionRunner === transaction || frozenModel.db || frozenModel.modelName)) {
        throw periodError('EMPLOYMENT_TIME_V2_PREVIEW_ONLY', 409, 'Το συνθετικό διορθωτικό αποτέλεσμα απαιτεί απομονωμένη προεπισκόπηση.');
    }
    return transactionRunner(async (dbSession) => {
        if (employmentTime?.database && (!dbSession?.inTransaction() || dbSession.client !== employmentTime.database.client))
            throw periodError('EMPLOYMENT_TIME_WRITE_TRANSACTION_REQUIRED', 409, 'Απαιτείται ενεργή απομονωμένη συναλλαγή.');
        const correctiveCase = await correctiveModel.findOne({ ...scope, case_id: caseId, status: 'ACTIVE' })
            .session(dbSession).lean();
        if (!correctiveCase) throw periodError('CORRECTIVE_CASE_NOT_ACTIVE', 409, 'Η διορθωτική υπόθεση δεν είναι ενεργή.');
        const baseline = await frozenModel.findOne({ _id: correctiveCase.baseline_snapshot_reference, ...scope,
            frozen_snapshot_fingerprint: correctiveCase.baseline_fingerprint }).session(dbSession).lean();
        if (!baseline?.frozen_snapshot) throw periodError('CORRECTIVE_BASELINE_MISMATCH', 409,
            'Το παγωμένο ιστορικό αποτέλεσμα δεν συμφωνεί με τη διορθωτική υπόθεση.');
        if (employmentTime) require('./authoritativeCrossPeriodRowsService').validateSnapshot(baseline, {
            ...scope, frozen_snapshot_id: correctiveCase.baseline_snapshot_reference,
            frozen_snapshot_fingerprint: correctiveCase.baseline_fingerprint
        });
        const incoming = !employmentTime && loadPendingWeeklySettlements ? await loadPendingWeeklySettlements({ scope,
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
        let reconstructed;
        if (employmentTime) {
            const employeeCodes = [...new Set(normalizedCommands.map(command => command.employee_kodikos))];
            const start = require('../../utils/date/mondaySundayWeek').startOfWeekMondayUtc(scope.period_start);
            const evidence = await employmentTime.loadEvidenceBatch?.({ scope, employeeCodes,
                from: dateKeyUtc(start), through: dateKeyUtc(scope.period_end), asOf: employmentTime.asOf,
                corrections: normalizedCommands });
            const bindEvidence = operation => operation && (input => operation({ ...input, employmentTimeEvidence: evidence }));
            reconstructed = reconstructCorrectedHistoricalResult({ baselineSnapshot: calculationSnapshot,
                commands: normalizedCommands, runAuthoritativeWeek: bindEvidence(runAuthoritativeWeek),
                runAuthoritativeDailySlice: bindEvidence(runAuthoritativeDailySlice) });
            if (!employmentTime.database) return { preview: true, certification: 'SYNTHETIC_ONLY', can_approve: false,
                can_submit_correction: false, before: baseline.frozen_snapshot.daily_results,
                after: reconstructed.correctedRows, weekly_diagnostics: reconstructed.correctedContext.affected_weeks };
        } else reconstructed = reconstructCorrectedHistoricalResult({ baselineSnapshot: calculationSnapshot,
            commands: normalizedCommands, runAuthoritativeWeek, runAuthoritativeDailySlice });
        if (correctiveCase.corrected_context?.loan_transfer_corrections?.length) {
            reconstructed.correctedContext.loan_transfer_corrections = correctiveCase.corrected_context.loan_transfer_corrections;
        }
        if (!employmentTime) reconstructed.correctedContext.economic_deferral = buildEconomicDeferral({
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
            const delta = employmentTime ? { delta: require('./employmentTimeResultPersistence')
                .buildIsolatedEmploymentTimeCorrectiveRecord({ baselineSnapshot: baseline.frozen_snapshot, reconstructed }).corrective_delta }
                : buildCorrectiveDelta({ baselineRows: baseline.frozen_snapshot.daily_results,
                correctedRows: reconstructed.correctedRows, payrollResults: baseline.frozen_snapshot.payroll_results });
            return { preview: true, result_status: 'PARTIAL', can_approve: false,
                can_submit_correction: false, pending_weeks: reconstructed.correctedContext.pending_weeks,
                before: baseline.frozen_snapshot.daily_results, after: reconstructed.correctedRows,
                delta: delta.delta, baseline_fingerprint: correctiveCase.baseline_fingerprint,
                historical_policy_supplement: policyEvidence, message };
        }
        if (!employmentTime && normalizedCommands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS')) {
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
        const built = employmentTime ? require('./employmentTimeResultPersistence')
            .buildIsolatedEmploymentTimeCorrectiveRecord({ baselineSnapshot: baseline.frozen_snapshot, reconstructed })
            : buildCorrectiveResult({ baselineSnapshot: baseline.frozen_snapshot,
            correctedRows: reconstructed.correctedRows, correctedContext: reconstructed.correctedContext,
            correctedDeviations: reconstructed.correctedDeviations,
            requiresNewSubmission, deadline: calculatePeriodDeadline(scope.period_end), now });
        const approvalEvidence = employmentTime?.overtimeApprovals?.preview?.correctionEvidence;
        if (approvalEvidence) {
            const selectedDays = new Set(normalizedCommands.map(item => JSON.stringify([item.employee_kodikos, item.date])));
            const rows = reconstructed.correctedRows.filter(row => row.employment_time_result &&
                selectedDays.has(JSON.stringify([String(row.kodikos), dateKeyUtc(row.hmeromhnia)])));
            if (approvalEvidence.priorChargeIds.length || rows.some(row => row.employment_time_result.intervals
                .some(interval => interval.legalStatus === 'SPECIAL_APPROVAL'))) {
                built.corrected_context.special_overtime_approvals = {
                    ...approvalEvidence, rowIds: rows.map(row => String(row._id))
                };
            }
        }
        if (employmentTime || built.corrected_result.economic_deferral || policyEvidence || previewOnly || confirmed ||
            normalizedCommands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS')) {
            const binding = JSON.stringify({ scope, actor: by.user_id, caseId,
                version: correctiveCase.result_version, baseline: correctiveCase.baseline_fingerprint,
                command: calculationCommandFingerprint, result: built.corrected_result_fingerprint,
                ...(built.corrected_context.special_overtime_approvals &&
                    { special_overtime_approval_evidence: approvalEvidence.signature }),
                ...(!historicalPolicySupplement && originalCertification ? {
                    company_certificate: originalCertification.evidence.certificate_fingerprint } : {}) });
            const fingerprint = crypto.createHmac('sha256', correctivePreviewSecret).update(binding).digest('hex');
            if (previewOnly) return { preview: true, preview_fingerprint: fingerprint,
                ...(employmentTime ? { certification: 'SYNTHETIC_ONLY', can_submit_correction: false } : {}),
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
        const persisted = baseline.storage_manifest ? require('./employmentCorrectiveSnapshotOverlayService')
            .packCorrectiveResult(baseline, built) : built;
        const updated = await correctiveModel.findOneAndUpdate({ ...scope, case_id: caseId, status: 'ACTIVE',
            result_version: Number(correctiveCase.result_version || 0) },
            { $set: { ...persisted, calculated_at: now, updated_at: now,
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
        if (baseline.storage_manifest) {
            if (typeof updated.$__setValue === 'function') updated.$__setValue('corrected_result', built.corrected_result);
            else updated.corrected_result = built.corrected_result;
        }
        return { record: updated, idempotent: false };
    });
}

async function closeCorrectiveCase({ session: userSession, scope: input, caseId, reason, now = new Date(),
    correctiveModel = CorrectiveModel, auditModel = LifecycleAuditModel, transactionRunner = transaction,
    overtimeApprovalStore }) {
    const scope = normalizeScope(input); const by = actor(userSession); const cleanReason = requiredText(reason,
        'CORRECTIVE_CLOSE_REASON_REQUIRED', 'Απαιτείται αιτιολογία κλεισίματος διορθωτικής υπόθεσης.');
    return transactionRunner(async (dbSession) => {
        const current = await correctiveModel.findOne({ ...scope, case_id: caseId, status: 'ACTIVE' }).session(dbSession).lean();
        if (!current?.corrected_result_fingerprint || !current?.corrective_delta_fingerprint || !current?.corrective_delta) throw periodError(
            'CORRECTIVE_CASE_NOT_CLOSABLE', 409, 'Η διορθωτική υπόθεση δεν διαθέτει αποθηκευμένο αποτέλεσμα.');
        const approvalEvidence = current.corrected_context?.special_overtime_approvals;
        if (approvalEvidence) {
            const store = overtimeApprovalStore ?? require('./employmentCalculationEvidenceService')
                .employmentTimeCalculationContext(correctiveModel)?.overtimeApprovals?.store;
            if (!store) throw periodError('OVERTIME_APPROVAL_CORRECTIVE_STORE_REQUIRED', 409,
                'Απαιτείται η απομονωμένη αποθήκευση χρεώσεων ειδικής έγκρισης για την ολοκλήρωση της διόρθωσης.');
            require('./employmentTimeIsolatedDatabase')
                .assertEmploymentTimeTestDatabase(store.database, [correctiveModel, auditModel]);
            const ids = new Set(approvalEvidence.rowIds);
            const results = (current.corrected_result?.daily_results ?? []).filter(row => ids.has(String(row._id)))
                .map(row => ({ rowId: String(row._id), employeeId: String(row.kodikos),
                    establishmentId: scope.ypokatasthma, date: dateKeyUtc(row.hmeromhnia),
                    resultVersion: current.corrected_result_fingerprint, result: row.employment_time_result }));
            if (!results.length || results.length !== ids.size)
                throw periodError('OVERTIME_APPROVAL_CORRECTIVE_ROWS_MISSING', 409,
                    'Οι ημέρες της εγκεκριμένης διόρθωσης δεν ταυτίζονται με τις ημέρες της ειδικής έγκρισης.');
            await store.commit({ scope, results, session: dbSession,
                audit: { actorId: String(by.user_id), reason: cleanReason, at: now },
                correction: { id: caseId, priorChargeIds: approvalEvidence.priorChargeIds, evidence: approvalEvidence } });
        }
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
    saveCorrectiveResult, closeCorrectiveCase, supplementEmploymentPeriod, correctiveLoanPreviewFingerprint, compareCorrectiveLoanFacts,
    saveCorrectiveLoanResult };
