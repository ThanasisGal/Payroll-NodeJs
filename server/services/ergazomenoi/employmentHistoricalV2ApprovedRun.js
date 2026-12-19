'use strict';

const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const Control = require('../../models/apasxoliseisPeriodControl');
const LifecycleAudit = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { ProdhlomenaOrariaModel, ProdhlomenaOrariaAuditModel } = require('../../models/ergazomenoi');
const { approvedScope, employeeCodes } = require('./employmentHistoricalV2PreflightService');
const { loadSeptemberHistoricalV2Source } = require('./employmentHistoricalV2FrozenSource');
const { authorizeHistoricalReconstruction, isPastDeadline, SOURCE_FIELDS, calculateHistoricalFingerprints,
    isHistoricalDependencyCurrent } =
    require('./apasxoliseisHistoricalPeriodReconstructionService');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { isProtectedEmploymentTimeRow, restrictHistoricalEmploymentTimeEvidence } =
    require('./employmentCalculationEvidenceService');
const { loadEmploymentTimeEvidence } = require('./employmentTimeEvidenceReadService');
const { buildEmploymentTimePayableEvidence } = require('./employmentTimePayableEvidence');
const { TYPE: arrangementType } = require('../../utils/ergazomenoi/employmentProfileContract');
const { loadCompanyCertifications, originalCertification } = require('./correctiveHistoricalPolicyService');
const { calculatedPipelineState } = require('./erganiDataPipelineService');
const { assertErganiResultsCurrent } = require('./erganiResultFreshnessService');
const { assessWeeklyRestEvidence } = require('./apasxoliseisWeeklyRestEvidenceService');
const { analyzeWeeklyRepoTransferForEmploymentContract } = require('./apasxoliseisWeeklyRepoTransferSinglePairService');
const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc } = require('../../utils/date/mondaySundayWeek');
const { instant } = require('./employmentTimeIntervals');

const prefix = 'historical-v2-0004-0000-202610-';
const isHistoricalV2Request = value => typeof value === 'string' && value.trim().startsWith(prefix);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const rowKey = row => `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;
const protectedKeys = new Set(['0005|2026-10-01', '0012|2026-10-01', '0012|2026-10-02',
    '0030|2026-10-02', '0012|2026-10-03', '0012|2026-10-04']);
const reason = 'Στοχευμένη ιστορική επανεκτίμηση εταιρείας 0004, εγκατάστασης 0000, Οκτωβρίου 2026.';

function serializableEvidence(value) {
    if (value instanceof Map) return [...value].sort(([a], [b]) => String(a).localeCompare(String(b)))
        .map(([key, entry]) => [key, serializableEvidence(entry)]);
    if (Array.isArray(value)) return value.map(serializableEvidence);
    if (value?.constructor === Object) return Object.fromEntries(Object.entries(value).map(
        ([key, entry]) => [key, serializableEvidence(entry)]));
    return value;
}

function stop(code) {
    throw Object.assign(new Error('Η ιστορική επανεκτίμηση σταμάτησε. Ζητήστε έλεγχο της εγκεκριμένης ' +
        'προεπισκόπησης και της τρέχουσας κατάστασης πριν από νέα προσπάθεια. Κωδικός αναφοράς ' + code),
    { code, statusCode: 409 });
}

function approvedManifest(env = process.env) {
    if (env.NODE_ENV !== 'development' || String(env.PORT || '5000') !== '5000' ||
        !['127.0.0.1', 'localhost', '::1'].includes(env.HOST) || env.EMPLOYMENT_TIME_CALCULATION_V2 !== 'true' ||
        env.PAYROLL_AUTOMATIC_DB_SCHEMA_OPERATIONS_ENABLED !== 'false' ||
        env.PAYROLL_USAGE_CLEANUP_ENABLED !== 'false' || env.PAYROLL_PRECALC_SCHEDULER_ENABLED === 'true')
        stop('HISTORICAL_V2_EXECUTION_DISABLED');
    let manifest;
    try { manifest = JSON.parse(env.PAYROLL_HISTORICAL_V2_APPROVED_PREVIEW || 'null'); }
    catch { stop('HISTORICAL_V2_APPROVED_PREVIEW_REQUIRED'); }
    if (!isHistoricalV2Request(manifest?.requestId) || !digest(manifest?.planHash) || !digest(manifest?.inputsHash))
        stop('HISTORICAL_V2_APPROVED_PREVIEW_REQUIRED');
    return manifest;
}

async function prepareApprovedHistoricalV2({ manifest, preview = false, accessScope, input, now,
    actorSession, dependencies }) {
    const requestId = String(input.historical_reconstruction_request_id || '').trim();
    const source = manifest?.source;
    const asOf = manifest?.asOf;
    if (!isHistoricalV2Request(requestId) || manifest.requestId !== requestId || !digest(manifest.backupSha256) ||
        !digest(source?.rowHash) || !digest(source?.controlHash) || !digest(source?.frozen?.sliceFingerprint) ||
        !Number.isSafeInteger(asOf) || asOf > Math.floor(now.getTime() / 1000) || input.calculation_mode === 'INTERIM' ||
        (!preview && input.historical_v2_confirmation !== true) ||
        dateKeyUtc(input.apo_hmeromhnia) !== '2026-10-01' || dateKeyUtc(input.eos_hmeromhnia) !== '2026-10-31' ||
        String(actorSession.yearInUse) !== '2026' || String(actorSession.companyKodikos) !== '0004' ||
        (input.proorh_proseleysh || input.proorhApoxorhsh_stathera))
        stop('HISTORICAL_V2_APPROVED_PREVIEW_REQUIRED');
    dependencies.assertCriticalEmploymentDecisionRole(actorSession);
    if (!mongoose.isValidObjectId(actorSession.userId)) stop('HISTORICAL_V2_AUTHORIZATION_REQUIRED');
    const model = ProdhlomenaOrariaModel;
    const connection = model.db;
    if (dependencies.ProdhlomenaOrariaModel !== model || connection !== Control.db || connection.name !== 'payrollDB' ||
        !manifest.atlasHost || connection.getClient().options.srvHost !== manifest.atlasHost)
        stop('HISTORICAL_V2_SCOPE_NOT_APPROVED');
    const scope = approvedScope({ team: accessScope.effectiveTeam, company_kod: accessScope.companyId,
        ypokatasthma: accessScope.ypokatasthma, period_start: accessScope.dateRange.startDate,
        period_end: accessScope.dateRange.endDate });
    if (!isPastDeadline(scope.period_end, now)) stop('HISTORICAL_V2_PERIOD_NOT_OVERDUE');
    const { team, company_kod, ypokatasthma } = scope;
    const rowScope = { team, company_kod, ypokatasthma };
    const first = dateKeyUtc(scope.period_start);

    async function readBaseline(session) {
        const owner = await Control.findOne(scope).session(session).lean();
        if (owner?.status !== 'OPEN' || owner.active_calculation_id || owner.frozen_snapshot_id ||
            owner.historical_reconstruction_status !== 'COMPLETED' || owner.historical_reconstruction_version !== 19 ||
            owner.version !== 62 || owner.successful_calculation_version !== 21 ||
            hashCanonical(owner) !== source.controlHash) stop('HISTORICAL_V2_BASELINE_CHANGED');
        const rows = await model.find({ ...rowScope, hmeromhnia: mongoose.trusted({
            $gte: scope.period_start, $lt: new Date('2026-11-01') }) }).sort({ _id: 1 }).session(session).lean();
        const keys = new Set(rows.map(rowKey));
        if (rows.length !== 310 || keys.size !== 310 || hashCanonical(rows) !== source.rowHash ||
            rows.some(row => !employeeCodes.includes(String(row.kodikos)) ||
                isProtectedEmploymentTimeRow(row) !== protectedKeys.has(rowKey(row)) ||
                (protectedKeys.has(rowKey(row)) && row.is_locked !== true) || row.ergani_pipeline?.cards_pending !== false))
            stop('HISTORICAL_V2_ROSTER_CHANGED');
        const frozen = await loadSeptemberHistoricalV2Source({ scope, session });
        if (hashCanonical(frozen.provenance) !== hashCanonical(source.frozen)) stop('HISTORICAL_V2_FROZEN_SCOPE_CHANGED');
        const certifications = await loadCompanyCertifications({ scope, session, claim: false }, { auditModel: LifecycleAudit });
        const historicalTolerance = originalCertification(certifications, scope)?.terms.value ?? null;
        let leaveCategories;
        const supplied = await loadEmploymentTimeEvidence({ scope, employeeCodes, from: '2026-09-28',
            through: '2026-10-31', asOf: instant(asOf), session,
            async calculatePayableEvidence(args) {
                if (args.arrangement?.arrangementEffective &&
                    args.arrangement.facts?.[arrangementType] === 'APPROVED_LEAVE_INTERRUPTION') {
                    leaveCategories ??= await dependencies.Models_A.KathgoriesAdeiasModel.find(
                        dependencies.buildHrSelectableLeaveCategoryQuery()).select('kodikos perigrafh').session(session).lean();
                }
                return buildEmploymentTimePayableEvidence({ ...args, leaveCategories, historical: true, historicalTolerance },
                    dependencies);
            } });
        if (supplied.size !== employeeCodes.length) stop('HISTORICAL_V2_ROSTER_CHANGED');
        const evidence = restrictHistoricalEmploymentTimeEvidence(supplied, employeeCodes, first, frozen.rows);
        const inputsHash = hashCanonical(serializableEvidence(evidence));
        if (!preview && inputsHash !== manifest.inputsHash) stop('HISTORICAL_V2_INPUTS_CHANGED');
        return { rows, frozen, evidence, inputsHash };
    }

    const readSession = await connection.startSession();
    let baseline;
    try {
        readSession.startTransaction({ readConcern: { level: 'snapshot' } });
        baseline = await readBaseline(readSession);
    } finally { await readSession.endSession(); }

    function plan(operations, preserved, baselineRows) {
        const available = new Map(baselineRows.filter(row => !isProtectedEmploymentTimeRow(row))
            .map(row => [String(row._id), row]));
        if (available.size !== 304 || operations.length === 0 || operations.length + preserved.size !== available.size)
            stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
        const preservedDays = [...preserved].map(([id, decision]) => {
            const row = available.get(id);
            if (!row || decision.reason !== 'EXISTING_HR_OR_LEAVE_AUTHORITY' ||
                decision.candidate.date !== dateKeyUtc(row.hmeromhnia)) stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
            available.delete(id);
            return { id, code: row.kodikos, date: dateKeyUtc(row.hmeromhnia), ...decision };
        }).sort((a, b) => a.id.localeCompare(b.id));
        const planned = operations.map(({ updateOne }) => {
            const { filter, update, upsert } = updateOne;
            const id = String(filter._id);
            const row = available.get(id);
            const fields = update?.$set;
            if (!row || upsert !== false || filter.team !== team || String(filter.company_kod) !== company_kod ||
                rowKey(filter) !== rowKey(row) || fields?.employment_time_result?.date !== dateKeyUtc(row.hmeromhnia) ||
                Object.keys(update).length !== 1 || SOURCE_FIELDS.some(field => Object.hasOwn(fields, field)))
                stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
            available.delete(id);
            const result = fields.employment_time_result;
            const pending = result.coverage !== 'CERTIFIED' || result.payableSeconds == null ||
                (result.weeklySettlement.status === 'PENDING' && result.weeklySettlement.targetMonth === '2026-10');
            // An unknown V2 finding is recorded in its own result, without deleting a previous recorded value.
            const knownFields = Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null));
            const pipeline = pending ? { ...row.ergani_pipeline, calculation_pending: true } : calculatedPipelineState(row);
            return { updateOne: { filter: { ...filter, ...rowScope, is_locked: mongoose.trusted({ $ne: true }),
                'ergani_pipeline.cards_pending': false }, update: { $set: { ...knownFields,
                ergani_pipeline: pipeline } }, upsert: false } };
        }).sort((a, b) => rowKey(a.updateOne.filter).localeCompare(rowKey(b.updateOne.filter)));
        return { planned, preservedDays };
    }

    return {
        staged: true,
        preview,
        calculationContext: { asOf, model, loadEvidenceBatch: () => baseline.evidence },
        loadFrozenContext: () => baseline.frozen.rows,
        employeeCodes,
        rows: baseline.rows,
        assertScope(resolved) {
            approvedScope(resolved);
            if (resolved.team !== team || String(resolved.company_kod) !== company_kod) stop('HISTORICAL_V2_SCOPE_NOT_APPROVED');
            return resolved;
        },
        async settle(operations, preserved, diagnostics) {
            const prepared = plan(operations, preserved, baseline.rows);
            const { planned, preservedDays } = prepared;
            const planHash = hashCanonical(prepared);
            if (preview) return { planHash, inputsHash: baseline.inputsHash, operations: planned, preservedDays, diagnostics };
            if (planned.length !== 261 || preservedDays.length !== 43 || planHash !== manifest.planHash)
                stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
            const session = await connection.startSession();
            try {
                await session.withTransaction(async () => {
                    await require('./employeeHistoryPeriodSerializationService').claimCompanyPeriodSerialization({
                        connection, scope, session
                    });
                    const current = await readBaseline(session);
                    if (hashCanonical(plan(operations, preserved, current.rows)) !== planHash) stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
                    const transactionRunner = work => work(session);
                    const pending = planned.some(({ updateOne }) => updateOne.update.$set.ergani_pipeline.calculation_pending);
                    const calculationImpactEvidence = JSON.stringify({ planHash, backupSha256: manifest.backupSha256,
                        september: baseline.frozen.provenance, rowsUpdated: planned.length, rowsPreserved: preservedDays.length,
                        engine: 'EMPLOYMENT_TIME_CALCULATION_V2', asOf, pending,
                        changedDependency: true });
                    await authorizeHistoricalReconstruction({ session: actorSession, scope, reason, requestId,
                        confirmation: true, calculationImpactEvidence, now, transactionRunner });
                    const { calculationId } = await dependencies.acquirePeriodCalculationOwnership({
                        scope, historicalRequestId: requestId, now, transactionRunner });
                    await dependencies.runWithPeriodCalculationWriteFence({ scope, calculationId, transactionRunner,
                        work: async () => {
                            const written = await model.bulkWrite(planned, { ordered: true, session });
                            if (written.matchedCount !== planned.length) stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
                            await dependencies.completeHistoricalReconstruction({ scope, calculationId, requestId,
                                now, transactionRunner });
                            await dependencies.releasePeriodCalculationOwnership({ scope, calculationId, successful: !pending,
                                transactionRunner });
                        } });
                }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
            } finally { await session.endSession(); }
            return { planHash, diagnostics };
        }
    };
}

// The storage transaction predates a separate marker for pending payroll certification.
// Recognize its results by the reconciled plan and the exact stored V2 payloads.
const reconciledPlan = '123c0d4a74ef37f5f25557192b1410352fbef009460ac0a560ebf90474ce7d31';
const reconciledResults = '20e80e97b5cff65718677505fd0d2a08522fe2136f531d1c55461c2f64193f42';
const reconciledPreserved = 'c3a738a9bc0486daf5c82a3dd01cc5b796f9b666d260d4d8709c3b096eef2dbf';

function isPendingHistoricalV2ReviewScope(input) {
    try { approvedScope(input); return true; }
    catch (error) {
        if (error.code !== 'HISTORICAL_V2_SCOPE_NOT_APPROVED') throw error;
        return false;
    }
}

function staleHistoricalV2Review() {
    throw Object.assign(new Error('ERGANI_CALCULATION_REQUIRED'), { code: 'ERGANI_CALCULATION_REQUIRED', statusCode: 409 });
}

function verifyPendingHistoricalV2Rows(rows, asOf) {
    const candidateKeys = new Set(rows.map(rowKey));
    if (rows.length !== 310 || candidateKeys.size !== 310) staleHistoricalV2Review();
    const results = [];
    const preservedIds = [];
    for (const row of rows) {
        const key = rowKey(row);
        if (!employeeCodes.includes(String(row.kodikos)) || row.ergani_pipeline?.cards_pending !== false ||
            isProtectedEmploymentTimeRow(row) !== protectedKeys.has(key) ||
            (protectedKeys.has(key) && row.is_locked !== true)) {
            assertErganiResultsCurrent([row]);
            staleHistoricalV2Review();
        }
        const result = row.employment_time_result;
        if (result?.asOf !== asOf) {
            preservedIds.push(row._id);
            continue;
        }
        if (protectedKeys.has(key) || result.date !== dateKeyUtc(row.hmeromhnia) ||
            result.payableSeconds !== null || row.ergani_pipeline.calculation_pending !== true)
            staleHistoricalV2Review();
        results.push([key, result]);
    }
    results.sort(([left], [right]) => left.localeCompare(right));
    if (results.length !== 261 || hashCanonical(results) !== reconciledResults) staleHistoricalV2Review();
    return preservedIds;
}

function verifyPendingHistoricalV2PreservedRows(rows) {
    const actual = rows.map(raw => [
        String(mongoose.mongo.BSON.deserialize(raw)._id), createHash('sha256').update(raw).digest('hex')
    ]).sort(([left], [right]) => left.localeCompare(right));
    if (actual.length !== 49 || hashCanonical(actual) !== reconciledPreserved) staleHistoricalV2Review();
}

const fingerprintFields = ['source_fingerprint', 'result_fingerprint', 'dependency_fingerprint', 'holiday_dependency_fingerprint'];

async function readStage1WeeklyRest({ target, scope, session, selection, periodRows, frozenRows,
    employees, profileProvider, loadCompanySettings }) {
    const employee = employees?.find(row => row.kodikos === target.kodikos);
    if (!employee || !profileProvider) return;
    const start = startOfWeekMondayUtc(target.hmeromhnia);
    const end = endOfWeekSundayUtc(target.hmeromhnia);
    const ids = periodRows.filter(row => row.kodikos === target.kodikos &&
        row.hmeromhnia >= start && row.hmeromhnia <= end).map(row => row._id);
    const currentRows = await ProdhlomenaOrariaModel.find({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma, _id: mongoose.trusted({ $in: ids }) })
        .select(selection).select('updatedAt manual_override leave_provenance weekly_rest_reopened_after_undo')
        .session(session).lean();
    if (currentRows.some(row => row.ergani_pipeline?.cards_pending !== false || isProtectedEmploymentTimeRow(row) &&
        row.kodikos === target.kodikos && String(row._id) === String(target._id))) return;

    const frozenWeekRows = frozenRows.filter(row => row.kodikos === target.kodikos &&
        dateKeyUtc(row.hmeromhnia) >= dateKeyUtc(start) && dateKeyUtc(row.hmeromhnia) < dateKeyUtc(scope.period_start));
    const effectiveProfilesByDate = Object.fromEntries(frozenWeekRows.map(row =>
        [dateKeyUtc(row.hmeromhnia), row.effective_profile_resolved]));
    for (const row of currentRows) {
        const { blocked, effectiveProfile } = profileProvider.resolveForEmployeeDate({ employee, reviewDate: row.hmeromhnia });
        if (blocked) return;
        effectiveProfilesByDate[dateKeyUtc(row.hmeromhnia)] = effectiveProfile;
    }
    if (Object.values(effectiveProfilesByDate).some(profile => !profile || profile.resolution_blocked)) return;
    const date = dateKeyUtc(target.hmeromhnia);
    const companySettings = await loadCompanySettings({ team: scope.team, companyId: scope.company_kod, session });
    const rows = [...frozenWeekRows.map(row => ({ ...row, authoritative_source: 'FROZEN_FINALIZED',
        authoritative_read_only: true })), ...currentRows];
    const effectiveProfile = effectiveProfilesByDate[date];
    const evidence = assessWeeklyRestEvidence({ rows, effectiveProfile, effectiveProfilesByDate, companySettings });
    const transfer = evidence.confirmable_dates.includes(date)
        ? analyzeWeeklyRepoTransferForEmploymentContract({ employmentProfile: effectiveProfile,
            weekRows: rows.map(row => ({ ...row, team: scope.team, company_kod: scope.company_kod })) }) : null;
    return { employeeCode: target.kodikos, employeeId: String(employee._id), weekStart: dateKeyUtc(start),
        rows, effectiveProfile, effectiveProfilesByDate, companySettings, evidence, transfer, presentation: {
        recognized_count: evidence.recognized_count,
        dates: evidence.confirmable_dates.filter(candidate => candidate === date), reason: evidence.reason
    } };
}

async function readPendingHistoricalV2Review({ scope, filter, selection, session: existingSession, loadStage1CompanySettings }) {
    scope = approvedScope(scope);
    const model = ProdhlomenaOrariaModel;
    const session = existingSession || await model.db.startSession();
    try {
        if (!existingSession) session.startTransaction({ readConcern: { level: 'snapshot' } });
        const control = await Control.findOne(scope).session(session).lean();
        if (control?.status !== 'OPEN' || control.frozen_snapshot_id) return null;
        const certification = require('./employmentHistoricalResultCertification');
        if (certification.hasResultCertification(control)) {
            await certification.assertResultCertification(scope, control, session);
            return null;
        }
        const revision = control?.historical_reconstruction_version;
        const payable = revision === 21 ? require('./employmentHistoricalV2PayableRun') : null;
        if (control.historical_reconstruction_status !== 'COMPLETED' ||
            ![20, 21].includes(revision) ||
            !(payable?.isPayableRequest || isHistoricalV2Request)(control.last_historical_reconstruction_request_id)) return null;
        if (control.active_calculation_id || control.successful_calculation_version !== 21)
            staleHistoricalV2Review();
        const audit = await LifecycleAudit.find({ ...scope, reference_id: control.last_historical_reconstruction_request_id,
            event_type: mongoose.trusted({ $in: ['HISTORICAL_RECONSTRUCTION_REASSESS', 'HISTORICAL_RECONSTRUCTION_COMPLETE'] }),
            'details.reconstruction_version': revision }).session(session).lean();
        const authorization = audit.find(event => event.event_type === 'HISTORICAL_RECONSTRUCTION_REASSESS');
        const completion = audit.find(event => event.event_type === 'HISTORICAL_RECONSTRUCTION_COMPLETE');
        const evidence = JSON.parse(authorization?.details?.calculation_impact_evidence || 'null');
        const validEvidence = payable
            ? evidence?.engine === payable.engine && evidence.activeRows === 40 &&
                Number.isInteger(evidence.rowsUpdated) && evidence.rowsUpdated >= 1 && evidence.rowsUpdated <= 31 &&
                [evidence.planHash, evidence.outcomeHash, evidence.preservedHash, evidence.backupSha256]
                    .every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
            : evidence?.engine === 'EMPLOYMENT_TIME_CALCULATION_V2' && evidence.planHash === reconciledPlan &&
                evidence.rowsUpdated === 261 && evidence.rowsPreserved === 43 && Number.isSafeInteger(evidence.asOf);
        if (audit.length !== 2 || !completion || !validEvidence || evidence.pending !== true ||
            !fingerprintFields.every(field => completion.details?.[field] && completion.details[field] === control[`historical_${field}`]))
            staleHistoricalV2Review();
        const resolveStage1Rest = loadStage1CompanySettings &&
            control.last_historical_reconstruction_request_id === payable?.reconciledPayableRequest;
        const reassessment = require('./employmentTimeStage3Reassessment');
        const { originals: attestedLoanRows, receivedIds } = await reassessment.readAttestedLoanRows(scope, control, session);
        let periodRows, employees, profileProvider;
        const fingerprints = await calculateHistoricalFingerprints({ scope, session, attestedLoanRows,
            prodhlomenaModel: { find: value => model.find(value).select('is_locked ergani_pipeline employment_time_result') },
            async measureRead(name, work) {
                const result = await work();
                if (name === 'fp_daily_reads') periodRows = result.filter(row => row.hmeromhnia >= scope.period_start);
                if (resolveStage1Rest && name === 'fp_employees') employees = result;
                if (resolveStage1Rest && name === 'fp_holiday_provider') profileProvider = result;
                return result;
            } });
        const reassessments = await reassessment.readReassessmentProofs(scope, control, fingerprints, session, attestedLoanRows);
        const originalRows = reassessments ? periodRows.map(row => {
            const original = reassessments.originals.get(String(row._id));
            return original ? { ...row, employment_time_result: original.beforeResult,
                is_locked: original.beforeLocked, ergani_pipeline: original.beforeValues.ergani_pipeline } : row;
        }) : periodRows;
        let preservedIds;
        if (payable) {
            const changed = originalRows.filter(row => row.employment_time_result?.provenance?.payableCorrection ===
                control.last_historical_reconstruction_request_id);
            if (periodRows.length !== 310 || new Set(periodRows.map(rowKey)).size !== 310 ||
                changed.length !== evidence.rowsUpdated || payable.hashResults(originalRows) !== evidence.outcomeHash ||
                periodRows.some(row => row.ergani_pipeline?.cards_pending !== false) || changed.some(row =>
                    isProtectedEmploymentTimeRow(row) || row.ergani_pipeline.calculation_pending !== true ||
                    !Number.isSafeInteger(row.employment_time_result.payableSeconds) || row.employment_time_result.payableSeconds < 0))
                staleHistoricalV2Review();
            const changedIds = new Set(changed.map(row => String(row._id)));
            preservedIds = periodRows.filter(row => !changedIds.has(String(row._id))).map(row => row._id);
        } else {
            preservedIds = verifyPendingHistoricalV2Rows(periodRows, evidence.asOf);
        }
        let classification;
        if (payable && control.last_historical_reconstruction_request_id === payable.reconciledPayableRequest) {
            const target = periodRows.find(row => rowKey(row) === `${payable.stage1Target.kodikos}|${dateKeyUtc(payable.stage1Target.hmeromhnia)}`);
            if (!target) staleHistoricalV2Review();
            const records = await ProdhlomenaOrariaAuditModel.find({ team: scope.team, company_kod: scope.company_kod,
                prodhlomena_oraria_id: target._id, 'historical_v2_classification.reference': payable.reconciledPayableRequest })
                .select('+historical_v2_classification').limit(2).session(session).lean();
            if (records.length > 1) staleHistoricalV2Review();
            if (records.length) {
                classification = records[0].historical_v2_classification;
                if (target.is_locked !== true || target.employment_time_result?.payableSeconds !== null ||
                    classification.rowId !== String(target._id) || !digest(classification.before) || !digest(classification.after) ||
                    !fingerprintFields.every(field => digest(classification.fingerprints?.[field]) &&
                        classification.fingerprints[field] === fingerprints[field])) staleHistoricalV2Review();
            }
        }
        if (!classification && !reassessments && (!isHistoricalDependencyCurrent(control, fingerprints) ||
            control.historical_source_fingerprint !== fingerprints.source_fingerprint ||
            control.historical_result_fingerprint !== fingerprints.result_fingerprint)) staleHistoricalV2Review();
        const frozen = await loadSeptemberHistoricalV2Source({ scope, session });
        if (hashCanonical(frozen.provenance) !== hashCanonical(evidence.september)) staleHistoricalV2Review();
        const preserved = (await model.collection.find({ _id: { $in: preservedIds } }, { raw: true, session }).toArray())
            .map(raw => {
                const original = attestedLoanRows.get(String(mongoose.mongo.BSON.deserialize(raw)._id));
                return original ? mongoose.mongo.BSON.serialize(original) : raw;
            });
        if (payable) {
            const originalHashes = new Map([...(reassessments?.originals || [])].map(([id, value]) => [id, value.beforeHash]));
            if (classification) {
                const current = preserved.find(raw => String(mongoose.mongo.BSON.deserialize(raw)._id) === classification.rowId);
                if (!current || payable.sha(current) !== classification.after) staleHistoricalV2Review();
                originalHashes.set(classification.rowId, classification.before);
            }
            if (preserved.length !== preservedIds.length || payable.hashRows(preserved, originalHashes) !== evidence.preservedHash)
                staleHistoricalV2Review();
        } else {
            verifyPendingHistoricalV2PreservedRows(preserved);
        }
        const preservedSet = new Set((payable ? periodRows.filter(row => !row.employment_time_result ||
            isProtectedEmploymentTimeRow(row) && String(row._id) !== classification?.rowId).map(row => row._id) : preservedIds).map(String));
        const received = new Set(receivedIds.map(String));
        const resultIds = [...new Map([...periodRows.map(row => row._id), ...receivedIds].map(id => [String(id), id])).values()];
        const rows = await model.find({ ...filter, team: scope.team, company_kod: scope.company_kod,
            ypokatasthma: scope.ypokatasthma, $and: [...(filter.$and || []),
                ...(filter._id ? [{ _id: filter._id }] : []), { _id: mongoose.trusted({ $in: resultIds }) }] })
            .select(selection).select('employment_time_result').sort({ kodikos: 1, hmeromhnia: 1 }).session(session).lean();
        const target = resolveStage1Rest && !classification && rows.find(row =>
            !received.has(String(row._id)) &&
            payable.payableReviewReason(row, control.last_historical_reconstruction_request_id) === 'PAYABLE_NO_WORK_REVIEW_REQUIRED');
        const stage1WeeklyRest = target ? await readStage1WeeklyRest({ target, scope, session, selection,
            periodRows, frozenRows: frozen.rows, employees, profileProvider, loadCompanySettings: loadStage1CompanySettings }) : undefined;
        return { frozenStage1Rows: frozen.rows, stage1WeeklyRest,
            reassessedRestDates: [...(reassessments?.decisions.keys() || [])],
            rows: rows.map(row => received.has(String(row._id)) ? { ...row, employment_loan_received: true } :
                ({ ...row, historical_v2_preserved: preservedSet.has(String(row._id)) &&
                !reassessments?.decisions.has(String(row._id)),
            ...(payable ? { payable_review_reason: String(row._id) === classification?.rowId
                ? 'PAYABLE_NO_WORK_CLASSIFIED' : payable.payableReviewReason(row, control.last_historical_reconstruction_request_id) } : {}) })),
            period: { success: true, scope, status: 'OPEN', effective_mode: classification
                ? 'HISTORICAL_RECONSTRUCTION_STALE' : 'HISTORICAL_RECONSTRUCTED',
            deadline: dateKeyUtc(control.deadline), version: control.version, pending_result_certification: true,
            historical_reconstruction: { status: 'COMPLETED', version: control.historical_reconstruction_version,
                dependency_status: classification ? 'STALE' : 'CURRENT' },
            calculation: { authoritative_result: false, successful_version: control.successful_calculation_version },
            allowed_actions: { preview_result_certification: true } } };
    } finally { if (!existingSession) await session.endSession(); }
}

module.exports = { approvedManifest, isHistoricalV2Request, prepareApprovedHistoricalV2,
    isPendingHistoricalV2ReviewScope, readPendingHistoricalV2Review,
    verifyPendingHistoricalV2Rows, verifyPendingHistoricalV2PreservedRows, fingerprintFields };
