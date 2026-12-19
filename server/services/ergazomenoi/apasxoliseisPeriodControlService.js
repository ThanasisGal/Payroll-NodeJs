'use strict';

const mongoose = require('mongoose');
const crypto = require('crypto');
const PeriodControlModel = require('../../models/apasxoliseisPeriodControl');
const PeriodControlAuditModel = require('../../models/apasxoliseisPeriodControlAudit');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc,
    getNaturalWeekPeriodBoundary } = require('../../utils/date/mondaySundayWeek');
const { assertPeriodControlIndexesReady } = require('./apasxoliseisPeriodControlIndexGuardService');

const MODES = Object.freeze({ NORMAL: 'NORMAL', LOCKED: 'LOCKED', FINALIZED: 'FINALIZED',
    HISTORICAL_RECONSTRUCTION_REQUIRED: 'HISTORICAL_RECONSTRUCTION_REQUIRED',
    HISTORICAL_RECONSTRUCTED: 'HISTORICAL_RECONSTRUCTED',
    HISTORICAL_RECONSTRUCTION_STALE: 'HISTORICAL_RECONSTRUCTION_STALE',
    CORRECTIVE_ONLY: 'CORRECTIVE_ONLY' });

function periodError(code, statusCode, message) {
    const error = new Error(message || code); error.code = code; error.statusCode = statusCode; return error;
}
function dateOnly(value, label) {
    const key = value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw periodError('INVALID_PERIOD_SCOPE', 400, `Μη έγκυρη ${label}.`);
    const date = new Date(`${key}T00:00:00.000Z`);
    if (date.toISOString().slice(0, 10) !== key) throw periodError('INVALID_PERIOD_SCOPE', 400, `Μη έγκυρη ${label}.`);
    return date;
}
function calculatePeriodDeadline(periodEnd) {
    const end = dateOnly(periodEnd, 'λήξη περιόδου');
    return new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 2, 0));
}
function normalizeScope(input = {}) {
    const scope = {
        team: String(input.team || '').trim(),
        company_kod: String(input.company_kod || '').trim(),
        ypokatasthma: String(input.ypokatasthma || '').trim().padStart(4, '0'),
        period_start: dateOnly(input.period_start, 'έναρξη περιόδου'),
        period_end: dateOnly(input.period_end, 'λήξη περιόδου')
    };
    if (!scope.team || !scope.company_kod || !scope.ypokatasthma || scope.period_start > scope.period_end) {
        throw periodError('INVALID_PERIOD_SCOPE', 400, 'Μη έγκυρο πλαίσιο περιόδου.');
    }
    return scope;
}
function isDateInsideEmploymentPeriod({ period_start, period_end, date } = {}) {
    const scope = normalizeScope({ team: '_', company_kod: '_', ypokatasthma: '_', period_start, period_end });
    const candidate = dateOnly(date, 'ημερομηνία μεταβολής');
    return candidate >= scope.period_start && candidate <= scope.period_end;
}

function isWeeklyRepoTransferWithinPeriod({ period_start, period_end, week_start, week_end,
    source_date, target_date } = {}) {
    const boundary = getNaturalWeekPeriodBoundary({ period_start, period_end, week_start, week_end });
    const source = dateKeyUtc(source_date);
    const target = dateKeyUtc(target_date);
    // The week ends in its settlement period. Only its two transfer days are writable.
    return Boolean(boundary && !boundary.is_trailing_week && source !== target &&
        boundary.current_period_dates.includes(source) && boundary.current_period_dates.includes(target));
}

function isWeekAllowedForEmploymentPeriod({
    period_start, period_end, week_start, week_end,
    period_control: periodControl = null,
    historical_as_of: historicalAsOf = null,
    authoritative_row_dates: authoritativeRowDates = [],
    required_authoritative_dates: requiredAuthoritativeDates = null,
    allow_stale_completed_context: allowStaleCompletedContext = false,
    allow_presentation_boundary_slice: allowPresentationBoundarySlice = false
} = {}) {
    const scope = normalizeScope({ team: '_', company_kod: '_', ypokatasthma: '_', period_start, period_end });
    const start = dateOnly(week_start, 'έναρξη εβδομάδας');
    const end = dateOnly(week_end, 'λήξη εβδομάδας');
    const naturalStart = startOfWeekMondayUtc(start);
    const naturalEnd = endOfWeekSundayUtc(start);
    if (start.toISOString().slice(0, 10) !== naturalStart.toISOString().slice(0, 10) ||
        end.toISOString().slice(0, 10) !== naturalEnd.toISOString().slice(0, 10)) return false;
    const overlapsPeriod = start <= scope.period_end && end >= scope.period_start;
    const crossesPeriodBoundary = start < scope.period_start || end > scope.period_end;
    if (allowPresentationBoundarySlice === true && crossesPeriodBoundary) {
        if (!overlapsPeriod || !Array.isArray(requiredAuthoritativeDates) ||
            requiredAuthoritativeDates.length === 0) return false;
        const expectedDates = new Set(requiredAuthoritativeDates.map((value) => dateOnly(
            value, 'απαιτούμενη ημερομηνία').toISOString().slice(0, 10)));
        if (expectedDates.size !== requiredAuthoritativeDates.length ||
            [...expectedDates].some((dateKey) => {
                const date = dateOnly(dateKey, 'απαιτούμενη ημερομηνία');
                return date < scope.period_start || date > scope.period_end ||
                    date < start || date > end;
            })) return false;
        const loadedDates = new Set((Array.isArray(authoritativeRowDates)
            ? authoritativeRowDates : []).map((value) => {
            try { return dateOnly(value, 'ημερήσια εγγραφή').toISOString().slice(0, 10); }
            catch (_error) { return ''; }
        }).filter(Boolean));
        return loadedDates.size === expectedDates.size &&
            [...expectedDates].every((dateKey) => loadedDates.has(dateKey));
    }
    if (start < scope.period_start || start > scope.period_end) return false;
    if (end <= scope.period_end) return true;
    const completedHistoricalMode = periodControl?.effective_mode === MODES.HISTORICAL_RECONSTRUCTED ||
        periodControl?.effective_mode === MODES.LOCKED ||
        periodControl?.effective_mode === MODES.FINALIZED ||
        (allowStaleCompletedContext === true &&
            periodControl?.effective_mode === MODES.HISTORICAL_RECONSTRUCTION_STALE);
    if (!completedHistoricalMode ||
        periodControl?.historical_reconstruction_status !== 'COMPLETED') return false;
    let asOf;
    try { asOf = dateOnly(historicalAsOf, 'ιστορικό όριο ανακατασκευής'); }
    catch (_error) { return false; }
    if (end > asOf) return false;
    const expectedDates = Array.isArray(requiredAuthoritativeDates)
        ? new Set(requiredAuthoritativeDates.map((value) => dateOnly(
            value, 'απαιτούμενη ημερομηνία').toISOString().slice(0, 10)))
        : new Set(Array.from({ length: 7 }, (_, offset) => {
            const date = new Date(start); date.setUTCDate(date.getUTCDate() + offset);
            return date.toISOString().slice(0, 10);
        }));
    const loadedDates = new Set((Array.isArray(authoritativeRowDates) ? authoritativeRowDates : [])
        .map((value) => {
            try { return dateOnly(value, 'ημερήσια εγγραφή').toISOString().slice(0, 10); }
            catch (_error) { return ''; }
        }).filter(Boolean));
    return loadedDates.size === expectedDates.size &&
        [...expectedDates].every((date) => loadedDates.has(date));
}
function isPastDeadline(deadline, now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now).reduce((result, part) => {
        if (part.type !== 'literal') result[part.type] = part.value;
        return result;
    }, {});
    const today = dateOnly(`${parts.year}-${parts.month}-${parts.day}`, 'τρέχουσα ημερομηνία');
    return today > dateOnly(deadline, 'προθεσμία');
}
function resolveEffectiveMode({ storedStatus = 'OPEN', deadline, now = new Date(), record = null,
    dependencyFingerprint = '' }) {
    if (storedStatus === 'FINALIZED') return MODES.FINALIZED;
    if (storedStatus === 'LOCKED') return MODES.LOCKED;
    if (!isPastDeadline(deadline, now)) return MODES.NORMAL;
    const historical = require('./apasxoliseisHistoricalPeriodReconstructionService')
        .projectionForHistoricalState({ record, pastDeadline: true, dependencyFingerprint });
    return historical || MODES.HISTORICAL_RECONSTRUCTION_REQUIRED;
}
function projectPeriodControl({ scope, record = null, now = new Date(), dependencyFingerprint = '', baselineChanged = false }) {
    const deadline = record?.deadline ? dateOnly(record.deadline, 'προθεσμία') : calculatePeriodDeadline(scope.period_end);
    const storedStatus = ['LOCKED', 'FINALIZED'].includes(record?.status) ? record.status : 'OPEN';
    const effectiveMode = resolveEffectiveMode({ storedStatus, deadline, now, record, dependencyFingerprint });
    const normal = effectiveMode === MODES.NORMAL;
    const reconstructed = effectiveMode === MODES.HISTORICAL_RECONSTRUCTED;
    const locked = effectiveMode === MODES.LOCKED;
    const pastDeadline = isPastDeadline(deadline, now);
    const normalCalculationCompleted =
        Number(record?.successful_calculation_version || 0) > 0 &&
        Boolean(record?.last_successful_calculation_at);
    const historicalCalculationCompleted =
        (reconstructed || locked) &&
        record?.historical_reconstruction_status === 'COMPLETED' &&
        Number(record?.historical_reconstruction_version || 0) >= 1;
    const resultCertification = require('./employmentHistoricalResultCertification');
    const certified = resultCertification.hasResultCertification(record);
    const certificationRequired = resultCertification.isVersionedReconstruction(record) && !certified;
    const hasAuthoritativeCalculationResult =
        effectiveMode === MODES.FINALIZED ||
        (!certificationRequired && (historicalCalculationCompleted ||
            ([MODES.NORMAL, MODES.LOCKED].includes(effectiveMode) && normalCalculationCompleted)));
    return Object.freeze({
        scope, exists: Boolean(record), stored_status: storedStatus, effective_mode: effectiveMode,
        deadline: deadline.toISOString().slice(0, 10), past_deadline: pastDeadline,
        locked_at: record?.locked_at || null, locked_by_user_name: record?.locked_by_user_name || '',
        locked_by_user_role: record?.locked_by_user_role || '', version: record?.version || 0,
        finalized_at: record?.finalized_at || null, finalized_by_user_name: record?.finalized_by_user_name || '',
        frozen_snapshot_id: record?.frozen_snapshot_id || null,
        frozen_snapshot_fingerprint: record?.frozen_snapshot_fingerprint || '',
        submitted_at: record?.submitted_at || null, submission_reference: record?.submission_reference || null,
        submission_protocol: record?.submission_protocol || '', submission_status: record?.submission_status || '',
        submission_timeliness: record?.submission_timeliness || 'NOT_SUBMITTED',
        historical_reconstruction_status: record?.historical_reconstruction_status || '',
        historical_reconstruction_version: Number(record?.historical_reconstruction_version || 0),
        historical_reconstruction_pending_version:
            Number(record?.historical_reconstruction_pending_version || 0),
        historical_reconstruction_started_at: record?.historical_reconstruction_started_at || null,
        historical_reconstruction_started_by_user_name: record?.historical_reconstruction_started_by_user_name || '',
        historical_reconstruction_started_by_user_role: record?.historical_reconstruction_started_by_user_role || '',
        historical_reconstruction_completed_at: record?.historical_reconstruction_completed_at || null,
        historical_reconstruction_reason: record?.historical_reconstruction_reason || '',
        historical_dependency_window_start: record?.historical_dependency_window_start || null,
        historical_dependency_window_end: record?.historical_dependency_window_end || null,
        historical_dependency_fingerprint: record?.historical_dependency_fingerprint || '',
        current_dependency_fingerprint: dependencyFingerprint,
        dependency_status: reconstructed ? 'CURRENT' : effectiveMode === MODES.HISTORICAL_RECONSTRUCTION_STALE ? 'STALE' : '',
        write_fence_version: Number(record?.write_fence_version || 0),
        successful_calculation_version: Number(record?.successful_calculation_version || 0),
        last_successful_calculation_id: record?.last_successful_calculation_id || '',
        last_successful_calculation_at: record?.last_successful_calculation_at || null,
        has_authoritative_calculation_result: hasAuthoritativeCalculationResult,
        normal_result_certified: resultCertification.normalCertificateMatchesVersion(record),
        historical_result_certified: certified,
        historical_result_certification_required: certificationRequired,
        can_calculate: normal, can_historical_calculate: pastDeadline &&
            record?.historical_reconstruction_status === 'AUTHORIZED',
        can_record_decision: (normal || reconstructed) && hasAuthoritativeCalculationResult,
        can_repo_transfer: (normal || reconstructed) && hasAuthoritativeCalculationResult,
        can_manual_edit: normal || reconstructed, can_unlock_period: effectiveMode === MODES.LOCKED,
        can_finalize: storedStatus === 'LOCKED',
        can_historical_reconstruct: effectiveMode === MODES.HISTORICAL_RECONSTRUCTION_REQUIRED,
        can_historical_reassess: effectiveMode === MODES.HISTORICAL_RECONSTRUCTION_STALE ||
            (reconstructed && !record?.active_calculation_id && !record?.frozen_snapshot_id),
        can_corrective: storedStatus === 'FINALIZED'
    });
}
function filterForScope(scope) { return { ...scope }; }
async function queryLean(query) { return query && typeof query.lean === 'function' ? query.lean() : query; }
function withSession(query, session) { return session && query && typeof query.session === 'function' ? query.session(session) : query; }
async function runTransaction(work) {
    const session = await mongoose.startSession();
    try {
        let output;
        await session.withTransaction(async () => { output = await work(session); });
        return output;
    } finally { await session.endSession(); }
}
async function getPeriodControl({ scope: input, now = new Date(),
    periodControlModel = PeriodControlModel, historicalFingerprintResolver, recordResolver = null, session = null }) {
    const scope = normalizeScope(input);
    const record = recordResolver ? await recordResolver({ scope })
        : await queryLean(withSession(periodControlModel.findOne(filterForScope(scope)), session));
    let dependencyFingerprint = '';
    let baselineChanged = false;
    if (record?.historical_reconstruction_status === 'COMPLETED' && record.status !== 'FINALIZED') {
        const historicalService = require('./apasxoliseisHistoricalPeriodReconstructionService');
        const { calculateAttestedPeriodFingerprints } = require('./employmentTimeStage3Reassessment');
        const { fingerprints } = await calculateAttestedPeriodFingerprints({ scope, control: record, session,
            connection: periodControlModel.db, fingerprintResolver: historicalFingerprintResolver });
        baselineChanged = record.historical_source_fingerprint !== fingerprints.source_fingerprint ||
            record.historical_result_fingerprint !== fingerprints.result_fingerprint;
        if (process.env.NODE_ENV === 'development') {
            // Diagnose from the values already read. No extra query or write,
            // and no hash, employee, company or session data in the output.
            try {
                const pairs = {
                    source: [record.historical_source_fingerprint, fingerprints.source_fingerprint],
                    dependency: [record.historical_dependency_fingerprint, fingerprints.dependency_fingerprint],
                    holiday: [record.historical_holiday_dependency_fingerprint, fingerprints.holiday_dependency_fingerprint],
                    result: [record.historical_result_fingerprint, fingerprints.result_fingerprint]
                };
                const mismatches = Object.keys(pairs).filter(key => pairs[key][0] !== pairs[key][1]);
                if (mismatches.length) console.info('[historicalBaselineDiagnostic]', JSON.stringify({
                    period_start: new Date(scope.period_start).toISOString().slice(0, 10),
                    period_end: new Date(scope.period_end).toISOString().slice(0, 10),
                    reconstruction_version: Number(record.historical_reconstruction_version || 0),
                    dependency_current: historicalService.isHistoricalDependencyCurrent(record, fingerprints),
                    mismatches,
                    missing_stored: Object.keys(pairs).filter(key => !pairs[key][0])
                }));
            } catch { /* Diagnostics must not change period access or freshness. */ }
        }
        dependencyFingerprint = historicalService.isHistoricalDependencyCurrent(record, fingerprints)
            ? record.historical_dependency_fingerprint
            : fingerprints.dependency_fingerprint;
        if (!historicalService.isHistoricalDependencyCurrent(record, fingerprints) &&
            dependencyFingerprint === record.historical_dependency_fingerprint) {
            dependencyFingerprint = `STALE:${fingerprints.holiday_dependency_fingerprint}`;
        }
    }
    return projectPeriodControl({ scope, record, now, dependencyFingerprint, baselineChanged });
}
function stateToken(state) {
    return Object.freeze({ exists: state.exists, stored_status: state.stored_status, version: state.version });
}
async function assertNormalPeriod({ scope, now = new Date(), expectedToken = null, periodControlModel = PeriodControlModel }) {
    const state = await getPeriodControl({ scope, now, periodControlModel });
    if (expectedToken && (state.exists !== expectedToken.exists || state.stored_status !== expectedToken.stored_status || state.version !== expectedToken.version)) {
        throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    }
    if (state.effective_mode === MODES.LOCKED) throw periodError('PERIOD_CONTROL_LOCKED', 409, 'Η περίοδος είναι κλειδωμένη.');
    if (state.effective_mode === MODES.FINALIZED) throw periodError('PERIOD_CONTROL_FINALIZED', 409, 'Η περίοδος είναι οριστικοποιημένη.');
    if (state.effective_mode === MODES.HISTORICAL_RECONSTRUCTION_REQUIRED ||
        state.effective_mode === MODES.HISTORICAL_RECONSTRUCTION_STALE) throw periodError(
        'PERIOD_CONTROL_HISTORICAL_RECONSTRUCTION_REQUIRED', 409,
        'Απαιτείται ρητή ανακατασκευή ή επανεκτίμηση της εκπρόθεσμης περιόδου.');
    if (state.effective_mode === MODES.CORRECTIVE_ONLY) throw periodError('PERIOD_CONTROL_CORRECTIVE_ONLY', 409, 'Η περίοδος επιτρέπει μόνο διορθωτική μισθοδοσία.');
    return { state, token: stateToken(state) };
}
async function assertReviewReadablePeriod({ scope, now = new Date(), expectedToken = null,
    periodControlModel = PeriodControlModel, stateResolver = getPeriodControl }) {
    const state = await stateResolver({ scope, now, periodControlModel });
    if (expectedToken && (state.exists !== expectedToken.exists ||
        state.stored_status !== expectedToken.stored_status || state.version !== expectedToken.version)) {
        throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
            'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    }
    const lockedWithAuthoritativeResult = state.effective_mode === MODES.LOCKED &&
        state.has_authoritative_calculation_result === true;
    if (!lockedWithAuthoritativeResult && ![MODES.NORMAL, MODES.HISTORICAL_RECONSTRUCTED,
        MODES.HISTORICAL_RECONSTRUCTION_STALE].includes(state.effective_mode)) {
        throw periodError('PERIOD_CONTROL_REVIEW_NOT_AVAILABLE', 409,
            'Απαιτείται ρητή ανακατασκευή πριν από την ανάγνωση του εβδομαδιαίου ελέγχου.');
    }
    return { state, token: stateToken(state) };
}
async function fenceStaleCardEvidenceResolutionWrite({ scope, expectedToken, now = new Date(), session,
    periodControlModel = PeriodControlModel,
    fingerprintResolver = require('./apasxoliseisHistoricalPeriodReconstructionService')
        .calculateHistoricalFingerprints,
    unavailableCode = 'PERIOD_CONTROL_STALE_CARD_EVIDENCE_RESOLUTION_NOT_ALLOWED',
    unavailableMessage = 'Η περίοδος δεν επιτρέπει επίλυση στοιχείων κάρτας.',
    transactionRequiredMessage = 'Δεν είναι διαθέσιμη η ασφαλής επίλυση στοιχείων κάρτας.' }) {
    if (!session) throw periodError('PERIOD_CONTROL_TRANSACTION_REQUIRED', 503,
        transactionRequiredMessage);
    const normalized = normalizeScope(scope);
    if (expectedToken?.exists !== true) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const record = await periodControlModel.findOneAndUpdate({
        ...filterForScope(normalized), status: 'OPEN', version: Number(expectedToken.version),
        historical_reconstruction_status: 'COMPLETED',
        historical_reconstruction_version: mongoose.trusted({ $gte: 1 }),
        $or: mongoose.trusted([
            { active_calculation_id: '' }, { active_calculation_id: null },
            { active_calculation_id: mongoose.trusted({ $exists: false }) }
        ])
    }, { $inc: { write_fence_version: 1 }, $set: { updated_at: now } }, { new: true, session });
    if (!record) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const dependencyFingerprint = (await fingerprintResolver({ scope: normalized, session }))
        .dependency_fingerprint;
    const state = projectPeriodControl({ scope: normalized,
        record: record?.toObject ? record.toObject() : record, now, dependencyFingerprint });
    if (state.effective_mode !== MODES.HISTORICAL_RECONSTRUCTION_STALE ||
        state.historical_reconstruction_status !== 'COMPLETED') {
        throw periodError(unavailableCode, 409, unavailableMessage);
    }
    return { state, token: stateToken(state) };
}
async function runWithStaleCardEvidenceResolutionWriteFence({ scope, expectedToken,
    now = new Date(), work,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction, fingerprintResolver,
    unavailableCode, unavailableMessage, transactionRequiredMessage }) {
    if (typeof work !== 'function') throw new TypeError('Card-evidence resolution callback is required.');
    if (typeof indexGuard === 'function') await indexGuard();
    return transactionRunner(async (session) => {
        const fenced = await fenceStaleCardEvidenceResolutionWrite({
            scope, expectedToken, now, session, periodControlModel, fingerprintResolver,
            unavailableCode, unavailableMessage, transactionRequiredMessage
        });
        return { result: await work({ session, state: fenced.state, token: fenced.token }), ...fenced };
    });
}

function fenceStaleOrphanResolutionWrite(options = {}) {
    return fenceStaleCardEvidenceResolutionWrite({ ...options,
        unavailableCode: 'PERIOD_CONTROL_STALE_ORPHAN_RESOLUTION_NOT_ALLOWED',
        unavailableMessage: 'Η περίοδος δεν επιτρέπει επίλυση ορφανού χτυπήματος.',
        transactionRequiredMessage:
            'Δεν είναι διαθέσιμη η ασφαλής επίλυση ορφανού χτυπήματος.' });
}

function runWithStaleOrphanResolutionWriteFence(options = {}) {
    if (typeof options.work !== 'function') {
        throw new TypeError('Orphan-resolution write callback is required.');
    }
    return runWithStaleCardEvidenceResolutionWriteFence({ ...options,
        unavailableCode: 'PERIOD_CONTROL_STALE_ORPHAN_RESOLUTION_NOT_ALLOWED',
        unavailableMessage: 'Η περίοδος δεν επιτρέπει επίλυση ορφανού χτυπήματος.',
        transactionRequiredMessage:
            'Δεν είναι διαθέσιμη η ασφαλής επίλυση ορφανού χτυπήματος.' });
}

function runWithStaleZeroLengthResolutionWriteFence(options = {}) {
    return runWithStaleCardEvidenceResolutionWriteFence({ ...options,
        unavailableCode: 'PERIOD_CONTROL_STALE_ZERO_LENGTH_RESOLUTION_NOT_ALLOWED',
        unavailableMessage: 'Η περίοδος δεν επιτρέπει επίλυση μηδενικού διαστήματος κάρτας.' });
}
async function fenceStaleStage1CompletionWrite({ scope: input, expectedToken, now = new Date(), session,
    periodControlModel = PeriodControlModel,
    fingerprintResolver = require('./apasxoliseisHistoricalPeriodReconstructionService')
        .calculateHistoricalFingerprints }) {
    if (!session) throw periodError('PERIOD_CONTROL_TRANSACTION_REQUIRED', 503,
        'Δεν είναι διαθέσιμη η ασφαλής ολοκλήρωση του Stage 1.');
    const scope = normalizeScope(input);
    if (expectedToken?.exists !== true) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const record = await periodControlModel.findOneAndUpdate({
        ...filterForScope(scope), status: 'OPEN', version: Number(expectedToken.version),
        historical_reconstruction_status: 'COMPLETED',
        historical_reconstruction_version: mongoose.trusted({ $gte: 1 }),
        $or: mongoose.trusted([
            { active_calculation_id: '' }, { active_calculation_id: null },
            { active_calculation_id: mongoose.trusted({ $exists: false }) }
        ])
    }, { $inc: { write_fence_version: 1 }, $set: { updated_at: now } },
    { new: true, session });
    if (!record) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const plain = record?.toObject ? record.toObject() : record;
    const dependencyFingerprint = (await fingerprintResolver({ scope, session }))
        .dependency_fingerprint;
    const state = projectPeriodControl({ scope, record: plain, now, dependencyFingerprint });
    if (state.effective_mode !== MODES.HISTORICAL_RECONSTRUCTION_STALE ||
        state.historical_reconstruction_status !== 'COMPLETED') {
        throw periodError('PERIOD_CONTROL_STALE_STAGE1_COMPLETION_NOT_ALLOWED', 409,
            'Η περίοδος δεν επιτρέπει ασφαλή ολοκλήρωση του Stage 1.');
    }
    return { state, token: stateToken(state) };
}
async function runWithStaleStage1CompletionWriteFence({ scope, expectedToken, now = new Date(), work,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction, fingerprintResolver }) {
    if (typeof work !== 'function') throw new TypeError('Stage-1 completion callback is required.');
    if (typeof indexGuard === 'function') await indexGuard();
    return transactionRunner(async (session) => {
        const fenced = await fenceStaleStage1CompletionWrite({
            scope, expectedToken, now, session, periodControlModel, fingerprintResolver
        });
        return { result: await work({ session, state: fenced.state, token: fenced.token }), ...fenced };
    });
}
async function fenceStaleStage3ResolutionWrite({ scope: input, expectedToken, now = new Date(), session,
    periodControlModel = PeriodControlModel,
    fingerprintResolver = require('./apasxoliseisHistoricalPeriodReconstructionService')
        .calculateHistoricalFingerprints }) {
    if (!session) throw periodError('PERIOD_CONTROL_TRANSACTION_REQUIRED', 503,
        'Δεν είναι διαθέσιμη η ασφαλής επίλυση του Stage 3.');
    const scope = normalizeScope(input);
    if (expectedToken?.exists !== true) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const record = await periodControlModel.findOneAndUpdate({
        ...filterForScope(scope), status: 'OPEN', version: Number(expectedToken.version),
        historical_reconstruction_status: 'COMPLETED',
        historical_reconstruction_version: mongoose.trusted({ $gte: 1 }),
        $or: mongoose.trusted([
            { active_calculation_id: '' }, { active_calculation_id: null },
            { active_calculation_id: mongoose.trusted({ $exists: false }) }
        ])
    }, { $inc: { write_fence_version: 1 }, $set: { updated_at: now } },
    { new: true, session });
    if (!record) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const dependencyFingerprint = (await fingerprintResolver({ scope, session }))
        .dependency_fingerprint;
    const state = projectPeriodControl({ scope,
        record: record?.toObject ? record.toObject() : record, now, dependencyFingerprint });
    if (state.effective_mode !== MODES.HISTORICAL_RECONSTRUCTION_STALE ||
        state.historical_reconstruction_status !== 'COMPLETED') {
        throw periodError('PERIOD_CONTROL_STALE_STAGE3_RESOLUTION_NOT_ALLOWED', 409,
            'Η περίοδος δεν επιτρέπει ασφαλή ημερήσια επίλυση του Stage 3.');
    }
    return { state, token: stateToken(state),
        period_control_version: Number(state.version || 0),
        period_write_fence_version: Number(state.write_fence_version || 0) };
}
async function runWithStaleStage3ResolutionWriteFence({
    scope, expectedToken, now = new Date(), work,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction, fingerprintResolver
}) {
    if (typeof work !== 'function') throw new TypeError('Stage-3 resolution callback is required.');
    if (typeof indexGuard === 'function') await indexGuard();
    return transactionRunner(async (session) => {
        const fenced = await fenceStaleStage3ResolutionWrite({ scope, expectedToken, now,
            session, periodControlModel, fingerprintResolver });
        return { result: await work({ session, ...fenced }), ...fenced };
    });
}
async function fenceStaleStage2MaterializationWrite({ scope: input, expectedToken,
    now = new Date(), session, periodControlModel = PeriodControlModel,
    fingerprintResolver = require('./apasxoliseisHistoricalPeriodReconstructionService')
        .calculateHistoricalFingerprints }) {
    if (!session) throw periodError('PERIOD_CONTROL_TRANSACTION_REQUIRED', 503,
        'Δεν είναι διαθέσιμη η ιστορικά ασφαλής canonical αποθήκευση του Stage 2.');
    const scope = normalizeScope(input);
    if (expectedToken?.exists !== true) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const record = await periodControlModel.findOneAndUpdate({
        ...filterForScope(scope), status: 'OPEN', version: Number(expectedToken.version),
        write_fence_version: Number(expectedToken.write_fence_version),
        historical_reconstruction_status: 'COMPLETED',
        historical_reconstruction_version: mongoose.trusted({ $gte: 1 }),
        $or: mongoose.trusted([
            { active_calculation_id: '' }, { active_calculation_id: null },
            { active_calculation_id: mongoose.trusted({ $exists: false }) }
        ])
    }, { $inc: { write_fence_version: 1 }, $set: { updated_at: now } },
    { new: true, session });
    if (!record) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
    const dependencyFingerprint = (await fingerprintResolver({ scope, session }))
        .dependency_fingerprint;
    const state = projectPeriodControl({ scope,
        record: record?.toObject ? record.toObject() : record, now, dependencyFingerprint });
    if (state.effective_mode !== MODES.HISTORICAL_RECONSTRUCTION_STALE ||
        state.historical_reconstruction_status !== 'COMPLETED') {
        throw periodError('PERIOD_CONTROL_STALE_STAGE2_MATERIALIZATION_NOT_ALLOWED', 409,
            'Η περίοδος δεν επιτρέπει canonical αποθήκευση υπάρχουσας Stage-2 απόφασης.');
    }
    return { state, token: stateToken(state),
        period_control_version: Number(state.version || 0),
        period_write_fence_version: Number(state.write_fence_version || 0) };
}
async function runWithStaleStage2MaterializationWriteFence({ scope, expectedToken,
    now = new Date(), work, periodControlModel = PeriodControlModel,
    indexGuard = assertPeriodControlIndexesReady, transactionRunner = runTransaction,
    fingerprintResolver }) {
    if (typeof work !== 'function') throw new TypeError(
        'Stage-2 canonical materialization callback is required.');
    if (typeof indexGuard === 'function') await indexGuard();
    return transactionRunner(async (session) => {
        const fenced = await fenceStaleStage2MaterializationWrite({ scope, expectedToken,
            now, session, periodControlModel, fingerprintResolver });
        return { result: await work({ session, ...fenced }), ...fenced };
    });
}
async function fencePeriodForWrite({ scope: input, expectedToken = null, now = new Date(), session,
    periodControlModel = PeriodControlModel, expectedWriteFenceVersion }) {
    if (!session) throw periodError('PERIOD_CONTROL_TRANSACTION_REQUIRED', 503, 'Δεν είναι διαθέσιμη η ασφαλής μεταβολή περιόδου.');
    if (expectedWriteFenceVersion !== undefined && (
        !Number.isSafeInteger(expectedWriteFenceVersion) || expectedWriteFenceVersion < 0 ||
        expectedToken?.exists !== true || expectedToken.stored_status !== 'OPEN' ||
        !Number.isSafeInteger(expectedToken.version) || expectedToken.version < 1
    )) throw periodError('PERIOD_CONTROL_INVALID_WRITE_FENCE_TOKEN', 409,
        'Απαιτείται έγκυρη έκδοση ανοικτής περιόδου και write fence.');
    const scope = normalizeScope(input);
    const deadline = calculatePeriodDeadline(scope.period_end);
    const overdue = isPastDeadline(deadline, now);
    if (overdue && expectedToken?.exists === false) throw periodError(
        'HISTORICAL_RECONSTRUCTION_REQUIRED', 409, 'Απαιτείται ιστορική ανακατασκευή.');
    let record;
    if (expectedToken?.exists === false) {
        // Existing controls already serialize their own writes. The company
        // claim is needed here only for creation (the previously absent row).
        await require('./employeeHistoryPeriodSerializationService').claimPeriodModelCompany({ periodControlModel, scope, session });
        try {
            const created = await periodControlModel.create([{
                ...scope, status: 'OPEN', deadline, version: 1, write_fence_version: 1,
                created_at: now, updated_at: now
            }], { session });
            record = Array.isArray(created) ? created[0] : created;
        } catch (error) {
            if (error?.code === 11000) {
                throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
            }
            throw error;
        }
    } else {
        const filter = { ...filterForScope(scope), status: 'OPEN' };
        if (expectedToken?.exists === true) filter.version = Number(expectedToken.version);
        if (expectedWriteFenceVersion !== undefined) filter.write_fence_version = expectedWriteFenceVersion;
        record = await periodControlModel.findOneAndUpdate(filter, {
            $inc: { write_fence_version: 1 }, $set: { updated_at: now }
        }, { new: true, session });
        if (!record) {
            throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
        }
    }
    const plain = record?.toObject ? record.toObject() : record;
    let dependencyFingerprint = '';
    if (overdue && plain?.historical_reconstruction_status === 'COMPLETED') {
        const historicalService =
            require('./apasxoliseisHistoricalPeriodReconstructionService');
        const fingerprints = await historicalService.calculateHistoricalFingerprints({ scope, session });
        dependencyFingerprint = historicalService.isHistoricalDependencyCurrent(plain, fingerprints)
            ? plain.historical_dependency_fingerprint
            : `STALE:${fingerprints.holiday_dependency_fingerprint ||
                fingerprints.dependency_fingerprint}`;
    }
    const state = projectPeriodControl({ scope, record: plain, now, dependencyFingerprint });
    if (![MODES.NORMAL, MODES.HISTORICAL_RECONSTRUCTED].includes(state.effective_mode)) {
        throw periodError(state.effective_mode === MODES.LOCKED ? 'PERIOD_CONTROL_LOCKED' : 'PERIOD_CONTROL_CORRECTIVE_ONLY', 409,
            state.effective_mode === MODES.LOCKED ? 'Η περίοδος είναι κλειδωμένη.' : 'Η περίοδος επιτρέπει μόνο διορθωτική μισθοδοσία.');
    }
    return { state, token: stateToken(state) };
}
async function runWithPeriodWriteFence({ scope, expectedToken = null, now = new Date(), work,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction, expectedWriteFenceVersion }) {
    if (typeof work !== 'function') throw new TypeError('Period-fenced work callback is required.');
    if (typeof indexGuard === 'function') await indexGuard();
    try {
        return await transactionRunner(async (session) => {
            const fenced = await fencePeriodForWrite({ scope, expectedToken, now, session,
                periodControlModel, expectedWriteFenceVersion });
            return { result: await work({ session, state: fenced.state, token: fenced.token }), ...fenced };
        });
    } catch (error) {
        if (error?.code && String(error.code).startsWith('PERIOD_CONTROL_')) throw error;
        if (error?.errorLabels?.includes?.('TransientTransactionError') || error?.code === 112 || error?.codeName === 'WriteConflict') {
            throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
        }
        throw error;
    }
}
function normalizeCalculationId(value) {
    const calculationId = String(value || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/.test(calculationId)) {
        throw periodError('INVALID_PERIOD_CALCULATION_ID', 400, 'Μη έγκυρο αναγνωριστικό υπολογισμού.');
    }
    return calculationId;
}
async function acquirePeriodCalculationOwnership({ scope: input, now = new Date(), calculationId = crypto.randomUUID(),
    historicalRequestId = '', employeeBatch = false,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction }) {
    const scope = normalizeScope(input);
    const ownerId = normalizeCalculationId(employeeBatch ? `employee-batch:${calculationId}` : calculationId);
    if (typeof indexGuard === 'function') await indexGuard();
    const overdue = isPastDeadline(calculatePeriodDeadline(scope.period_end), now);
    if (overdue && !String(historicalRequestId || '').trim()) {
        throw periodError('PERIOD_CONTROL_HISTORICAL_RECONSTRUCTION_REQUIRED', 409,
            'Απαιτείται ρητή ανακατασκευή ή επανεκτίμηση της εκπρόθεσμης περιόδου.');
    }
    try {
        return await transactionRunner(async (session) => {
            await require('./employeeHistoryPeriodSerializationService').claimPeriodModelCompany({ periodControlModel, scope, session });
            const ownershipFilter = {
                ...filterForScope(scope), status: 'OPEN',
                $or: [{ active_calculation_id: '' }, { active_calculation_id: null },
                    { active_calculation_id: mongoose.trusted({ $exists: false }) }]
            };
            // A terminated interim worker can be replaced only by another batch worker.
            // Its old transaction must still prove the exact owner before it can write.
            if (employeeBatch && !overdue && !historicalRequestId) ownershipFilter.$or.push({
                active_calculation_id: mongoose.trusted({ $regex: /^employee-batch:[a-f0-9-]{36}$/ }),
                active_calculation_started_at: mongoose.trusted({ $lte: new Date(now.getTime() - 15 * 60 * 1000) })
            });
            if (overdue) Object.assign(ownershipFilter, { historical_reconstruction_status: 'AUTHORIZED',
                last_historical_reconstruction_request_id: String(historicalRequestId).trim() });
            let record = await periodControlModel.findOneAndUpdate(ownershipFilter,
            { $set: { active_calculation_id: ownerId, active_calculation_started_at: now, updated_at: now } },
            { new: true, session });
            if (!record) {
                const current = await queryLean(withSession(periodControlModel.findOne(filterForScope(scope)), session));
                if (current) {
                    if (current.status === 'LOCKED') throw periodError('PERIOD_CONTROL_LOCKED', 409, 'Η περίοδος είναι κλειδωμένη.');
                    if (current.active_calculation_id) throw periodError('PERIOD_CONTROL_CALCULATION_IN_PROGRESS', 409,
                        'Βρίσκεται ήδη σε εξέλιξη Υπολογισμός Απασχολήσεων για την περίοδο.');
                    throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
                }
                if (overdue) throw periodError('HISTORICAL_RECONSTRUCTION_AUTHORIZATION_REQUIRED', 409,
                    'Δεν υπάρχει ενεργή εξουσιοδότηση ιστορικής ανακατασκευής.');
                try {
                    const created = await periodControlModel.create([{ ...scope, status: 'OPEN',
                        deadline: calculatePeriodDeadline(scope.period_end), version: 1, write_fence_version: 0,
                        active_calculation_id: ownerId, active_calculation_started_at: now,
                        created_at: now, updated_at: now }], { session });
                    record = Array.isArray(created) ? created[0] : created;
                } catch (error) {
                    if (error?.code === 11000) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409,
                        'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
                    throw error;
                }
            }
            const plain = record?.toObject ? record.toObject() : record;
            return Object.freeze({ calculationId: ownerId, historical: overdue,
                historicalRequestId: overdue ? String(historicalRequestId).trim() : '',
                state: projectPeriodControl({ scope, record: plain, now }) });
        });
    } catch (error) {
        if (error?.code && String(error.code).startsWith('PERIOD_CONTROL_')) throw error;
        if (error?.errorLabels?.includes?.('TransientTransactionError') || error?.code === 112 || error?.codeName === 'WriteConflict') {
            throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
        }
        throw error;
    }
}
async function runWithPeriodCalculationWriteFence({ scope: input, calculationId, work,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction }) {
    if (typeof work !== 'function') throw new TypeError('Calculation-owned work callback is required.');
    const scope = normalizeScope(input);
    const ownerId = normalizeCalculationId(calculationId);
    if (typeof indexGuard === 'function') await indexGuard();
    try {
        return await transactionRunner(async (session) => {
            const record = await periodControlModel.findOneAndUpdate({
                ...filterForScope(scope), status: 'OPEN', active_calculation_id: ownerId
            }, { $inc: { write_fence_version: 1 }, $set: { updated_at: new Date() } }, { new: true, session });
            if (!record) throw periodError('PERIOD_CONTROL_CALCULATION_OWNERSHIP_LOST', 409,
                'Ο Υπολογισμός Απασχολήσεων δεν κατέχει πλέον την περίοδο.');
            return work({ session });
        });
    } catch (error) {
        if (error?.code && String(error.code).startsWith('PERIOD_CONTROL_')) throw error;
        if (error?.errorLabels?.includes?.('TransientTransactionError') || error?.code === 112 || error?.codeName === 'WriteConflict') {
            throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε. Η ενέργεια ακυρώθηκε.');
        }
        throw error;
    }
}
async function fencePeriodCalculationForWrite({ scope: input, calculationId, session,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady }) {
    const scope = normalizeScope(input);
    const ownerId = normalizeCalculationId(calculationId);
    if (!session) throw new TypeError('Transaction session is required.');
    if (typeof indexGuard === 'function') await indexGuard();
    const record = await periodControlModel.findOneAndUpdate({
        ...filterForScope(scope), status: 'OPEN', active_calculation_id: ownerId
    }, { $inc: { write_fence_version: 1 }, $set: { updated_at: new Date() } }, { new: true, session });
    if (!record) throw periodError('PERIOD_CONTROL_CALCULATION_OWNERSHIP_LOST', 409,
        'Ο Υπολογισμός Απασχολήσεων δεν κατέχει πλέον την περίοδο.');
    return record;
}
async function releasePeriodCalculationOwnership({ scope: input, calculationId, successful = false,
    periodControlModel = PeriodControlModel, indexGuard = assertPeriodControlIndexesReady,
    transactionRunner = runTransaction }) {
    const scope = normalizeScope(input);
    const ownerId = normalizeCalculationId(calculationId);
    if (typeof indexGuard === 'function') await indexGuard();
    return transactionRunner(async (session) => {
        const completedAt = new Date();
        const update = { $set: {
            active_calculation_id: '', active_calculation_started_at: null, updated_at: completedAt
        } };
        if (successful) {
            Object.assign(update.$set, {
                last_successful_calculation_id: ownerId,
                last_successful_calculation_at: completedAt
            });
            update.$inc = { successful_calculation_version: 1, version: 1 };
        }
        const record = await periodControlModel.findOneAndUpdate({ ...filterForScope(scope), active_calculation_id: ownerId },
            update,
            { new: true, session });
        if (!record) throw periodError('PERIOD_CONTROL_CALCULATION_OWNERSHIP_LOST', 409,
            'Δεν ήταν δυνατή η ασφαλής απελευθέρωση του Υπολογισμού Απασχολήσεων.');
        return true;
    });
}
function actorFromSession(session = {}) {
    const role = assertCriticalEmploymentDecisionRole(session);
    const userId = String(session.userId || '').trim();
    if (!mongoose.isValidObjectId(userId)) throw periodError('NOT_AUTHORIZED', 403, 'Μη έγκυρη ενεργή συνεδρία.');
    return { user_id: userId, user_name: String(session.userName || session.username || userId).trim(), role };
}

async function transitionPeriodControl({ session, scope: input, action, reason, requestId, now = new Date(), expectedVersion,
    periodControlModel = PeriodControlModel, auditModel = PeriodControlAuditModel, indexGuard,
    dbSession = null, transactionRunner = runTransaction,
    verifyMonthlyLock, historicalFingerprintResolver = async (options) => (await require('./employmentTimeStage3Reassessment')
        .calculateAttestedPeriodFingerprints(options)).fingerprints }) {
    const actor = actorFromSession(session); const scope = normalizeScope(input);
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw periodError('PERIOD_CONTROL_REASON_REQUIRED', 400, 'Απαιτείται αιτιολογία.');
    const cleanRequestId = String(requestId || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,99}$/.test(cleanRequestId)) {
        throw periodError('INVALID_PERIOD_CONTROL_REQUEST_ID', 400, 'Μη έγκυρο αναγνωριστικό αιτήματος.');
    }
    if (typeof indexGuard === 'function') await indexGuard();
    if (!dbSession && transactionRunner && periodControlModel === PeriodControlModel && auditModel === PeriodControlAuditModel) {
        try {
            return await transactionRunner((transactionSession) => transitionPeriodControl({
                session, scope, action, reason: cleanReason, requestId: cleanRequestId, now, expectedVersion,
                periodControlModel, auditModel, indexGuard: null, dbSession: transactionSession,
                transactionRunner: null, historicalFingerprintResolver, verifyMonthlyLock
            }));
        } catch (error) {
            if (error?.code !== 11000) throw error;
            const raced = await queryLean(periodControlModel.findOne(filterForScope(scope)));
            const commandIdentity = crypto.createHash('sha256').update(JSON.stringify({
                scope: { ...scope, period_start: scope.period_start.toISOString(), period_end: scope.period_end.toISOString() },
                action, reason: cleanReason
            })).digest('hex');
            if (raced?.last_transition_request_id === cleanRequestId &&
                raced?.last_transition_command_identity === commandIdentity) {
                return { state: projectPeriodControl({ scope, record: raced, now }), idempotent: true };
            }
            throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε.');
        }
    }
    const current = await queryLean(withSession(periodControlModel.findOne(filterForScope(scope)), dbSession));
    const previousStatus = ['LOCKED', 'FINALIZED'].includes(current?.status) ? current.status : 'OPEN';
    const target = action === 'LOCK' ? 'LOCKED' : action === 'UNLOCK' ? 'OPEN' : null;
    let preTransitionDependencyFingerprint = '';
    if (!target) throw periodError('INVALID_PERIOD_TRANSITION', 400, 'Μη έγκυρη μετάβαση περιόδου.');
    if (previousStatus === 'FINALIZED') throw periodError('PERIOD_CONTROL_FINALIZED', 409, 'Η οριστικοποιημένη περίοδος δεν ξεκλειδώνεται.');
    if (isPastDeadline(calculatePeriodDeadline(scope.period_end), now)) {
        if (!current || current.historical_reconstruction_status !== 'COMPLETED') {
            throw periodError('HISTORICAL_RECONSTRUCTION_REQUIRED', 409,
                'Η εκπρόθεσμη περίοδος πρέπει πρώτα να ανακατασκευαστεί.');
        }
        if (action === 'LOCK') {
            const fingerprints = await historicalFingerprintResolver({ scope, control: current,
                session: dbSession, connection: periodControlModel.db });
            preTransitionDependencyFingerprint = fingerprints.dependency_fingerprint;
            const { isHistoricalDependencyCurrent } =
                require('./apasxoliseisHistoricalPeriodReconstructionService');
            if (!isHistoricalDependencyCurrent(current, fingerprints)) {
                throw periodError('HISTORICAL_RECONSTRUCTION_STALE_CANNOT_FINALIZE', 409,
                    'Η ανακατασκευασμένη περίοδος είναι παρωχημένη και απαιτεί επανεκτίμηση.');
            }
        }
    }
    if (action === 'LOCK' && current?.active_calculation_id) {
        throw periodError('PERIOD_CONTROL_CALCULATION_IN_PROGRESS', 409,
            'Δεν είναι δυνατή η ολοκλήρωση του κλειδώματος επειδή βρίσκεται σε εξέλιξη Υπολογισμός Απασχολήσεων.');
    }
    const commandIdentity = crypto.createHash('sha256').update(JSON.stringify({
        scope: { ...scope, period_start: scope.period_start.toISOString(), period_end: scope.period_end.toISOString() },
        action, reason: cleanReason
    })).digest('hex');
    if (previousStatus === target) {
        if (current?.last_transition_request_id === cleanRequestId &&
            current?.last_transition_command_identity === commandIdentity) {
            return { state: projectPeriodControl({ scope, record: current, now }), idempotent: true };
        }
        throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η περίοδος βρίσκεται ήδη σε διαφορετικά καταγεγραμμένη κατάσταση.');
    }
    if (action === 'UNLOCK' && !current) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η περίοδος δεν είναι κλειδωμένη.');
    if (expectedVersion !== undefined && Number(expectedVersion) !== Number(current?.version || 0)) {
        throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε.');
    }
    if (action === 'LOCK' && verifyMonthlyLock) {
        await verifyMonthlyLock({ scope, control: current, now, session: dbSession });
    }
    await require('./employeeHistoryPeriodSerializationService').claimPeriodModelCompany({ periodControlModel, scope, session: dbSession });
    const at = new Date(now); const beforeVersion = Number(current?.version || 0); const afterVersion = beforeVersion + 1;
    let updated;
    if (!current) {
        try {
            const createDocument = { ...scope, status: target,
                deadline: calculatePeriodDeadline(scope.period_end), locked_at: at,
                locked_by_user_id: actor.user_id, locked_by_user_name: actor.user_name,
                locked_by_user_role: actor.role, lock_reason: cleanReason,
                last_transition_at: at, last_transition_request_id: cleanRequestId,
                last_transition_command_identity: commandIdentity,
                version: afterVersion, created_at: at, updated_at: at };
            const created = dbSession
                ? await periodControlModel.create([createDocument], { session: dbSession })
                : await periodControlModel.create(createDocument);
            updated = Array.isArray(created) ? created[0] : created;
        } catch (error) {
            if (error?.code === 11000 && !dbSession) {
                const raced = await queryLean(periodControlModel.findOne(filterForScope(scope)));
                if (raced?.last_transition_request_id === cleanRequestId &&
                    raced?.last_transition_command_identity === commandIdentity) {
                    return { state: projectPeriodControl({ scope, record: raced, now }), idempotent: true };
                }
                throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε.');
            }
            if (error?.code === 11000) throw error;
            throw error;
        }
    } else {
        const set = target === 'LOCKED' ? { status: target, locked_at: at,
            locked_by_user_id: actor.user_id, locked_by_user_name: actor.user_name,
            locked_by_user_role: actor.role, lock_reason: cleanReason,
            last_transition_at: at, last_transition_request_id: cleanRequestId,
            last_transition_command_identity: commandIdentity, updated_at: at, version: afterVersion }
            : { status: target, locked_at: null, locked_by_user_id: null,
                locked_by_user_name: '', locked_by_user_role: '', lock_reason: '',
                last_transition_at: at, last_transition_request_id: cleanRequestId,
                last_transition_command_identity: commandIdentity, updated_at: at, version: afterVersion };
        const transitionFilter = { ...filterForScope(scope), status: previousStatus, version: beforeVersion };
        if (action === 'LOCK') transitionFilter.$or = [
            { active_calculation_id: '' }, { active_calculation_id: null },
            { active_calculation_id: mongoose.trusted({ $exists: false }) }
        ];
        updated = await periodControlModel.findOneAndUpdate(transitionFilter, { $set: set }, { new: true, ...(dbSession ? { session: dbSession } : {}) });
        if (!updated) throw periodError('PERIOD_CONTROL_STATE_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε.');
    }
    const updatedPlain = updated?.toObject ? updated.toObject() : updated;
    const effectiveModeBefore = projectPeriodControl({ scope, record: current, now,
        dependencyFingerprint: preTransitionDependencyFingerprint }).effective_mode;
    const auditDocument = { ...scope, previous_status: previousStatus, new_status: target,
        effective_mode_before: effectiveModeBefore,
        effective_mode_after: resolveEffectiveMode({ storedStatus: target, deadline: calculatePeriodDeadline(scope.period_end), now }),
        actor_user_id: actor.user_id, actor_user_name: actor.user_name, actor_user_role: actor.role,
        reason: cleanReason, request_id: cleanRequestId, command_identity: commandIdentity,
        transitioned_at: at, version_before: beforeVersion, version_after: afterVersion };
    if (dbSession) await auditModel.create([auditDocument], { session: dbSession });
    else await auditModel.create(auditDocument);
    return { state: projectPeriodControl({ scope, record: updatedPlain, now }), idempotent: false };
}

module.exports = { MODES, periodError, dateOnly, calculatePeriodDeadline, normalizeScope,
    isDateInsideEmploymentPeriod, isWeekAllowedForEmploymentPeriod, isWeeklyRepoTransferWithinPeriod,
    isPastDeadline, resolveEffectiveMode, projectPeriodControl, getPeriodControl, stateToken,
    assertNormalPeriod, assertReviewReadablePeriod, fencePeriodForWrite, runWithPeriodWriteFence,
    fenceStaleCardEvidenceResolutionWrite, runWithStaleCardEvidenceResolutionWriteFence,
    fenceStaleOrphanResolutionWrite, runWithStaleOrphanResolutionWriteFence,
    runWithStaleZeroLengthResolutionWriteFence,
    fenceStaleStage1CompletionWrite, runWithStaleStage1CompletionWriteFence,
    fenceStaleStage3ResolutionWrite, runWithStaleStage3ResolutionWriteFence,
    fenceStaleStage2MaterializationWrite,
    runWithStaleStage2MaterializationWriteFence,
    fencePeriodCalculationForWrite,
    acquirePeriodCalculationOwnership, runWithPeriodCalculationWriteFence,
    releasePeriodCalculationOwnership, transitionPeriodControl };
