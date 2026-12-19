'use strict';

const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const Period = require('../../models/apasxoliseisPeriodControl');
const { ProdhlomenaOrariaModel: Daily, ProdhlomenaOrariaAuditModel: Audit } = require('../../models/ergazomenoi');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { buildEmploymentTimeResults, isLoanEmploymentTimeRow } = require('./employmentCalculationEvidenceService');
const { VERSION, RULE_VERSION, PREVIOUS_RULE_VERSION } = require('./employmentTimeCalculationService');
const reassessmentRuleVersions = new Set([RULE_VERSION, PREVIOUS_RULE_VERSION,
    'GR-employment-time:2026-10:v4', 'GR-employment-time:2026-10:v3']);
const { projectEmploymentTimeResult } = require('./employmentTimeResultProjection');
const { buildPayableResult } = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const { planCanonicalDailyClassification } = require('./apasxoliseisCanonicalDailyClassificationWriterService');
const { calculateHistoricalFingerprints, isHistoricalDependencyCurrent, dependencyWindow } =
    require('./apasxoliseisHistoricalPeriodReconstructionService');
const { calculatedPipelineState } = require('./erganiDataPipelineService');
const { deriveStage1PeriodSlice, buildStage1PeriodSliceFingerprints,
    findStage1PeriodSlice, resolveStage1PeriodSliceStatus } = require('./apasxoliseisStage1PeriodSliceService');
const { buildStage1Fingerprint } = require('./apasxoliseisStage1FingerprintService');
const { buildStage2ResolutionFingerprint } = require('./apasxoliseisStage3FingerprintService');
const { assessWeeklyRestEvidence } = require('./apasxoliseisWeeklyRestEvidenceService');
const { analyzeWeeklyRepoTransferForEmploymentContract } = require('./apasxoliseisWeeklyRepoTransferSinglePairService');

const fingerprintFields = ['source_fingerprint', 'result_fingerprint', 'dependency_fingerprint', 'holiday_dependency_fingerprint'];
const rowId = row => String(row._id);
const rowDate = row => dateKeyUtc(row.hmeromhnia);
const hashRaw = bytes => createHash('sha256').update(bytes).digest('hex');
const fingerprintValues = value => Object.fromEntries(fingerprintFields.map(field => [field, value[field]]));

function required(condition, code = 'STAGE3_V2_EVIDENCE_CHANGED') {
    if (!condition) throw Object.assign(new Error('Δεν επιβεβαιώθηκαν τα στοιχεία για τη συναλλακτική επανεκτίμηση της εβδομάδας. Κωδικός αναφοράς: ' + code),
        { code, statusCode: 409 });
}

function eligiblePendingRest(row) {
    const result = row?.employment_time_result;
    return row?.is_locked !== true && row?.ergani_pipeline?.cards_pending === false &&
        row?.ergani_pipeline?.calculation_pending === true && !isLoanEmploymentTimeRow(row) &&
        row?.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE' &&
        result?.version === VERSION && reassessmentRuleVersions.has(result.ruleVersion) &&
        result.date === rowDate(row) && result.coverage === 'CERTIFIED' && result.actualSeconds === 0 &&
        result.payableSeconds === null && result.pending?.length === 1 &&
        result.pending[0] === 'PAYABLE_TIME_UNVERIFIED' && result.intervals?.length === 0;
}

function buildReviewContext({ scope, periodScope, employmentDateScope, rows, companySettings,
    effectiveProfile, effectiveProfilesByDate, row, state = {}, after = false }) {
    const slice = employmentDateScope.context_only_dates.length ? deriveStage1PeriodSlice({ ...scope, ...periodScope,
        weekRows: rows, employment_date_scope: employmentDateScope }) : null;
    const persisted = slice ? findStage1PeriodSlice(state.stage1, periodScope.period_start, periodScope.period_end) : state.stage1;
    const weekFingerprint = slice ? null : buildStage1Fingerprint(rows, { companySettings }).fingerprint;
    const fingerprints = slice ? buildStage1PeriodSliceFingerprints({ weekRows: rows, slice, companySettings,
        persisted_slice: persisted }) : { context_fingerprint: weekFingerprint, completion_fingerprint: weekFingerprint };
    const stage1Current = slice ? resolveStage1PeriodSliceStatus({
        current_context_fingerprint: fingerprints.context_fingerprint,
        current_completion_fingerprint: fingerprints.completion_fingerprint, persisted_slice: persisted }) === 'COMPLETED'
        : persisted?.status === 'COMPLETED' && (persisted.effective_fingerprint || persisted.completion_fingerprint) === weekFingerprint;
    const evidence = assessWeeklyRestEvidence({ rows, effectiveProfile, effectiveProfilesByDate, companySettings,
        expectedDateKeys: employmentDateScope.employment_owned_dates });
    const transfer = analyzeWeeklyRepoTransferForEmploymentContract({ employmentProfile: effectiveProfile,
        weekRows: rows.map(item => ({ ...item, team: scope.team, company_kod: scope.company_kod })) });
    const referral = transfer.eligibility_status === 'NOT_APPLICABLE' ||
        transfer.reasons.includes('CROSS_MONTH_REPO_TRANSFER_NOT_ALLOWED');
    const remaining = evidence.confirmable_dates.filter(date => employmentDateScope.authoritative_date_set.includes(date));
    const stage2 = { status: 'COMPLETED', resolution: 'STAGE3_HUMAN_DECISION', resolved_dates: [],
        reasons: [], fingerprint: buildStage2ResolutionFingerprint({ status: 'COMPLETED', resolution: 'STAGE3_HUMAN_DECISION' }) };
    return { scope, periodScope, employmentDateScope, rows, row, companySettings, effectiveProfile, effectiveProfilesByDate,
        workflowState: state,
        weekRows: rows, dailyProfile: effectiveProfilesByDate[rowDate(row)],
        actualFacts: require('./apasxoliseisDailyActualWorkFactsService').resolveDailyActualWorkFacts(row, { companySettings }),
        isResidual: !after && stage1Current && referral && eligiblePendingRest(row) && remaining.includes(rowDate(row)),
        remaining_dates: remaining, stage2,
        simulation_inputs: { employmentDateScope, effectiveProfile, effectiveProfilesByDate, companySettings },
        lifecycle: { employment_date_scope: employmentDateScope },
        upstream: { stage1_attestation_scope: slice ? 'PERIOD_SLICE' : 'WEEKLY',
            stage1_period_start: slice?.period_start, stage1_period_end: slice?.period_end,
            stage1_context_fingerprint: fingerprints.context_fingerprint,
            stage1_current_fingerprint: fingerprints.completion_fingerprint,
            stage1_completion_fingerprint: persisted?.completion_fingerprint,
            stage1_effective_fingerprint: persisted?.effective_fingerprint,
            stage1_version: Number(persisted?.version || 0), stage2_fingerprint: stage2.fingerprint,
            stage2_version: Number(state.stage2?.version || 0), stage3_version: Number(state.stage3?.version || 0) } };
}

async function rawRows(scope, ids, session) {
    const rows = await Daily.collection.find({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma, _id: { $in: ids.map(id => new mongoose.Types.ObjectId(id)) } },
    { session, raw: true }).toArray();
    return new Map(rows.map(bytes => {
        const row = mongoose.mongo.BSON.deserialize(bytes);
        return [rowId(row), { row, hash: hashRaw(bytes) }];
    }));
}

// Verify an append-only sequence against the original period attestation and
// the current raw rows. The original signed results remain verifiable.
async function readReassessmentProofs(scope, control, fingerprints, session, attestedLoanRows) {
    const reference = control?.last_historical_reconstruction_request_id;
    if (!reference) return null;
    const records = await Audit.find({ team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
        'stage3_v2_reassessment.reference': reference }).select('+stage3_v2_reassessment').session(session).lean();
    if (!records.length) return null;
    const receipts = records.map(record => ({ ...record.stage3_v2_reassessment, id: rowId(record) }))
        .sort((a, b) => a.fence - b.fence);
    let previous = Object.fromEntries(fingerprintFields.map(field => [field, control['historical_' + field]]));
    const originals = new Map(), latest = new Map(), decisions = new Map();
    for (const receipt of receipts) {
        required(hashCanonical(previous) === hashCanonical(receipt.beforeFingerprints));
        for (const change of receipt.changes) {
            required(!latest.has(change.id) || latest.get(change.id).afterHash === change.beforeHash);
            if (!originals.has(change.id)) originals.set(change.id, change);
            latest.set(change.id, change);
        }
        if (receipt.target) {
            if (receipt.undo) decisions.delete(receipt.target);
            else decisions.set(receipt.target, receipt);
        }
        previous = receipt.afterFingerprints;
    }
    required(hashCanonical(previous) === hashCanonical(fingerprintValues(fingerprints)));
    const current = await rawRows(scope, [...latest.keys()], session);
    required([...latest].every(([id, change]) => {
        const prior = attestedLoanRows?.get(id);
        return (prior ? hashRaw(mongoose.mongo.BSON.serialize(prior)) : current.get(id)?.hash) === change.afterHash;
    }));
    return { originals, decisions };
}

async function readAttestedLoanRows(scope, control, session, connection = Daily.db) {
    return require('./employmentLoanTransferService').readLoanRowsBeforeAttestation({
        connection, scope, session, attestedAt: control.historical_reconstruction_completed_at
    });
}

async function calculateAttestedPeriodFingerprints({ scope, control, session, connection, attestedLoanRows,
    fingerprintResolver = calculateHistoricalFingerprints }) {
    const originals = attestedLoanRows ?? (await readAttestedLoanRows(scope, control, session, connection)).originals;
    const fingerprints = await fingerprintResolver({ scope, session, attestedLoanRows: originals });
    return { fingerprints, attestedLoanRows: originals };
}

async function verifyBaseline(scope, session) {
    const control = await Period.findOne(scope).session(session).lean();
    required(control?.status === 'OPEN' && !control.frozen_snapshot_id && !control.active_calculation_id &&
        control.historical_reconstruction_status === 'COMPLETED', 'PERIOD_PROTECTED');
    const { fingerprints: before, attestedLoanRows } = await calculateAttestedPeriodFingerprints({ scope, control, session });
    const proofs = await readReassessmentProofs(scope, control, before, session, attestedLoanRows);
    if (!proofs) required(isHistoricalDependencyCurrent(control, before) &&
        fingerprintFields.every(field => control['historical_' + field] === before[field]));
    return { control, before, proofs, attestedLoanRows };
}

async function assertNoDependentPeriod(scope, control, dates, session) {
    const others = await Period.find({ team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
        _id: mongoose.trusted({ $ne: control._id }), historical_reconstruction_status: 'COMPLETED',
        period_start: mongoose.trusted({ $gt: scope.period_end }) }).session(session).lean();
    required(!others.some(period => {
        const window = dependencyWindow(period.period_start);
        return window.start && dates.some(date => date >= dateKeyUtc(window.start) && date <= dateKeyUtc(window.end));
    }), 'STAGE3_V2_DEPENDENT_PERIOD');
}

function calculateRestWeek(weekly, target) {
    const first = dateKeyUtc(weekly.scope.week_start), last = dateKeyUtc(weekly.scope.week_end);
    const dates = weekly.employmentDateScope.employment_owned_dates;
    const currentDates = new Set(weekly.employmentDateScope.authoritative_date_set);
    required(dates.length === 7 && weekly.rows.length === 7 && dates.every(date =>
        weekly.rows.filter(row => rowDate(row) === date).length === 1) &&
        last <= dateKeyUtc(weekly.periodScope.period_end));
    const attendanceByDate = new Map();
    const entries = weekly.rows.map(row => {
        const date = rowDate(row);
        const profile = weekly.effectiveProfilesByDate[date];
        if (!currentDates.has(date)) {
            required(row.authoritative_source === 'FROZEN_FINALIZED');
            const { authoritative_source, authoritative_read_only, ...frozen } = row;
            return { row: frozen, profile, origin: 'VERIFIED_FROZEN',
                holidays: frozen.argia_apologistika === true || frozen.argia === true ? [date] : [] };
        }
        const stored = row.employment_time_result;
        const selected = rowId(row) === rowId(target);
        required(row.ergani_pipeline?.cards_pending === false && (!row.authoritative_read_only || selected) &&
            !isLoanEmploymentTimeRow(row) && stored?.version === VERSION && reassessmentRuleVersions.has(stored.ruleVersion) &&
            stored.date === date && stored.coverage === 'CERTIFIED' && Number.isSafeInteger(stored.actualSeconds) &&
            Array.isArray(stored.intervals) && stored.intervals.every(interval => Number.isSafeInteger(interval.start) &&
                Number.isSafeInteger(interval.end) && interval.date === date && interval.workDate === date &&
                interval.end > interval.start && interval.sourceRef) &&
            stored.intervals.reduce((sum, interval) => sum + interval.end - interval.start, 0) === stored.actualSeconds);
        const input = stored.provenance?.input;
        attendanceByDate.set(date, { ...(input?.verified === true ? input : {}),
            verified: true, reference: rowId(row), coverage: 'CERTIFIED',
            intervals: stored.intervals, breaks: [], role: selected ? 'REST' : input?.role || stored.dayRole,
            declaredSeconds: stored.declaredSeconds, recognizedSeconds: selected ? 0 : stored.recognizedSeconds,
            payableSeconds: selected ? 0 : stored.payableSeconds });
        return { row: selected ? { ...target, is_locked: false } : row, profile, origin: 'OPEN',
            holidays: row.argia_apologistika === true || row.argia === true ? [date] : [] };
    });
    const evidence = new Map([[String(target.kodikos), { attendanceByDate }]]);
    const calculated = buildEmploymentTimeResults({ entries, evidenceByEmployee: evidence, from: first, through: last,
        asOf: target.employment_time_result.asOf });
    const revised = calculated.get(rowId(target));
    required(revised?.coverage === 'CERTIFIED' && revised.actualSeconds === 0 &&
        revised.payableSeconds === 0 && revised.dayRole === 'REST');
    return calculated;
}

const classificationFields = ['dayRole', 'intervals', 'categories', 'knownCategorySeconds',
    'overtime', 'combinations', 'knownCombinations'];
const resolvedOvertimeStatuses = new Set(['CONFIRMED_LEGAL', 'SPECIAL_APPROVAL', 'CONFIRMED_ILLEGAL', 'BUSINESS_RULE_ILLEGAL']);
const allocation = result => result.intervals.map(({ start, end, category, dayRole, premiumVariant, reason }) =>
    [start, end, category, dayRole, premiumVariant, reason]);

function reassessWeek(weekly, target) {
    required(eligiblePendingRest(target));
    const planned = { ...target, ...planCanonicalDailyClassification({ row: target, classification: 'REST_REPO' }),
        ores_apoysias_apologistika: 0 };
    const payable = buildPayableResult(planned, { companySettings: weekly.companySettings, actualWorkMinutes: 0, absenceMinutes: 0 });
    required(payable.payableMinutes === 0 && payable.recognizedWorkMinutes === 0);
    const calculated = calculateRestWeek(weekly, planned);
    const currentDates = new Set(weekly.employmentDateScope.authoritative_date_set);
    const changes = new Map();
    for (const row of weekly.rows.filter(row => currentDates.has(rowDate(row)) && !row.is_locked)) {
        const next = calculated.get(rowId(row));
        required(next?.coverage === 'CERTIFIED' && next.actualSeconds === row.employment_time_result.actualSeconds);
        const old = row.employment_time_result;
        const classificationChanged = old.dayRole !== next.dayRole || hashCanonical(allocation(old)) !== hashCanonical(allocation(next));
        required(!old.timeSettlementReceipt || !classificationChanged &&
            hashCanonical(old.weeklySettlement) === hashCanonical(next.weeklySettlement),
            'EMPLOYMENT_TIME_ALREADY_SETTLED');
        const result = { ...old, weeklySettlement: next.weeklySettlement };
        if (classificationChanged && rowId(row) !== rowId(target)) {
            required(old.intervals.filter(interval => resolvedOvertimeStatuses.has(interval.legalStatus) ||
                interval.submissionStatus === 'ALREADY_SUBMITTED').every(interval => next.intervals.some(candidate =>
                hashCanonical(candidate) === hashCanonical(interval))), 'STAGE3_V2_OVERTIME_EVIDENCE_REQUIRED');
            for (const field of classificationFields) result[field] = next[field];
            result.pending = [...new Set([...(next.pending || []),
                ...(old.pending || []).filter(code => code.startsWith('PAYABLE'))])];
        }
        if (rowId(row) === rowId(target)) Object.assign(result, {
            dayRole: next.dayRole, contractualSeconds: next.contractualSeconds, recognizedSeconds: next.recognizedSeconds,
            payableSeconds: next.payableSeconds, pending: old.pending.filter(code => code !== 'PAYABLE_TIME_UNVERIFIED'),
            provenance: { ...old.provenance, payable: { policyVersion: payable.policyVersion,
                reducesPay: payable.reducesPay, actualSeconds: 0, recognizedSeconds: 0, payableSeconds: 0 } }
        });
        if (hashCanonical(old) !== hashCanonical(result)) {
            delete result.dependencies;
            changes.set(rowId(row), result);
        }
    }
    return changes;
}

function reassessedFields(row, result) {
    const before = projectEmploymentTimeResult(row.employment_time_result);
    const after = projectEmploymentTimeResult(result);
    return Object.fromEntries(Object.keys(after).filter(field => /^(?:sixth_day_hours|seventh_day_hours|ores_(?:prostheths|yperergasias|nominhs|eidika_egkekrimenhs|paranomhs))/.test(field) &&
        before[field] !== after[field]).map(field => [field, after[field]]));
}

async function prepareReassessment({ weekly, target, session, reason, actorName }) {
    required(session?.inTransaction());
    const scope = weekly.periodScope;
    const { control, before, attestedLoanRows } = await verifyBaseline(scope, session);
    const changes = reassessWeek(weekly, target);
    const changedDates = weekly.rows.filter(row => changes.has(rowId(row))).map(rowDate);
    await assertNoDependentPeriod(scope, control, changedDates, session);
    const original = await rawRows(scope, [...changes.keys()], session);
    required(changes.size && original.size === changes.size);
    const updates = new Map([...changes].map(([id, result]) =>
        [id, { ...reassessedFields(original.get(id).row, result), employment_time_result: result }]));
    return async () => {
        for (const [id, result] of changes) {
            const row = original.get(id).row;
            const selected = id === rowId(target);
            const update = updates.get(id);
            if (selected) {
                update.ores_apoysias_apologistika = 0;
                if (result.weeklySettlement.status !== 'PENDING') update.ergani_pipeline = calculatedPipelineState(row);
            }
            const written = await Daily.updateOne({ _id: row._id, team: scope.team, company_kod: scope.company_kod,
                ypokatasthma: scope.ypokatasthma, kodikos: target.kodikos, hmeromhnia: row.hmeromhnia,
                'ergani_pipeline.cards_pending': false, is_locked: selected ? true : mongoose.trusted({ $ne: true }) },
            { $set: update }, { session });
            required(written.matchedCount === 1);
        }
        const current = await rawRows(scope, [...changes.keys()], session);
        const after = await calculateHistoricalFingerprints({ scope, session, attestedLoanRows });
        required(after.dependency_fingerprint === before.dependency_fingerprint &&
            after.holiday_dependency_fingerprint === before.holiday_dependency_fingerprint);
        await Audit.collection.insertOne({ ...scope, prodhlomena_oraria_id: target._id, kodikos: target.kodikos,
            hmeromhnia: target.hmeromhnia, changedBy: actorName, reason, changedAt: new Date(),
            stage3_v2_reassessment: { reference: control.last_historical_reconstruction_request_id,
                target: rowId(target), fence: control.write_fence_version,
                beforeFingerprints: fingerprintValues(before), afterFingerprints: fingerprintValues(after),
                changes: [...original].map(([id, { row, hash }]) => ({
                    id, beforeHash: hash, afterHash: current.get(id).hash,
                    beforeResult: row.employment_time_result, beforeLocked: row.is_locked,
                    beforeValues: Object.fromEntries([...new Set([...Object.keys(updates.get(id)), 'ergani_pipeline',
                        'ores_apoysias_apologistika', ...(id === rowId(target)
                            ? [...Object.keys(planCanonicalDailyClassification({ row, classification: 'REST_REPO' })),
                                'is_locked', 'locked_by', 'locked_at'] : [])])]
                        .filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]])),
                    afterValues: Object.fromEntries(Object.keys(current.get(id).row).filter(field =>
                        hashCanonical(current.get(id).row[field]) !== hashCanonical(row[field]) && field !== 'updatedAt')
                        .map(field => [field, current.get(id).row[field]]))
                })) } }, { session });
        return current;
    };
}

async function prepareUndo({ scope, targetId, employeeCode, decisionDate, session }) {
    const { control, before, proofs, attestedLoanRows } = await verifyBaseline(scope, session);
    const receipt = proofs?.decisions.get(targetId);
    required(receipt && mongoose.isValidObjectId(targetId), 'STAGE3_REPO_UNDO_CONFLICT');
    const current = await rawRows(scope, receipt.changes.map(change => change.id), session);
    const target = current.get(targetId)?.row;
    required(target?.kodikos === employeeCode && rowDate(target) === decisionDate && target.repo_apologistika === true &&
        target.is_locked === true && current.size === receipt.changes.length && receipt.changes.every(change => {
            const live = current.get(change.id);
            return live?.hash === change.afterHash && live.row.kodikos === employeeCode &&
                rowDate(live.row) >= dateKeyUtc(scope.period_start) && rowDate(live.row) <= dateKeyUtc(scope.period_end);
        }), 'STAGE3_REPO_UNDO_CONFLICT');
    await assertNoDependentPeriod(scope, control, [...current.values()].map(({ row }) => rowDate(row)), session);
    const inputFingerprint = hashCanonical([receipt.id, fingerprintValues(before)]);
    return { auditId: receipt.id, inputFingerprint, async commit({ actorName, expectedFingerprint, auditId }) {
        required(session?.inTransaction() && auditId === receipt.id && expectedFingerprint === inputFingerprint,
            'STAGE3_REPO_UNDO_CONFLICT');
        for (const change of receipt.changes) {
            const live = current.get(change.id).row;
            const old = change.beforeValues;
            const unset = Object.fromEntries(Object.keys(change.afterValues).filter(field => !Object.hasOwn(old, field))
                .map(field => [field, '']));
            const updated = await Daily.updateOne({ _id: live._id, team: scope.team, company_kod: scope.company_kod,
                ypokatasthma: scope.ypokatasthma, kodikos: employeeCode, updatedAt: live.updatedAt,
                'ergani_pipeline.cards_pending': false }, { $set: old, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session });
            required(updated.matchedCount === 1, 'STAGE3_REPO_UNDO_CONFLICT');
        }
        const restored = await rawRows(scope, receipt.changes.map(change => change.id), session);
        const after = await calculateHistoricalFingerprints({ scope, session, attestedLoanRows });
        required(after.dependency_fingerprint === before.dependency_fingerprint &&
            after.holiday_dependency_fingerprint === before.holiday_dependency_fingerprint);
        await Audit.collection.insertOne({ ...scope, prodhlomena_oraria_id: target._id, kodikos: employeeCode, changedAt: new Date(),
            hmeromhnia: target.hmeromhnia, changedBy: actorName, reason: 'RESTORE FROM AUDIT ' + receipt.id,
            oldValues: { repo_apologistika: true }, newValues: { repo_apologistika: false },
            stage3_v2_reassessment: { reference: control.last_historical_reconstruction_request_id,
                target: targetId, fence: control.write_fence_version, undo: receipt.id,
                beforeFingerprints: fingerprintValues(before), afterFingerprints: fingerprintValues(after),
                changes: [...current].map(([id, { row, hash }]) => ({ id,
                    beforeHash: hash, afterHash: restored.get(id).hash, beforeResult: row.employment_time_result,
                    beforeLocked: row.is_locked, beforeValues: { ergani_pipeline: row.ergani_pipeline } })) } }, { session });
    } };
}

module.exports = { eligiblePendingRest, prepareReassessment, prepareUndo, readAttestedLoanRows, readReassessmentProofs, verifyBaseline,
    calculateAttestedPeriodFingerprints,
    reassessWeek, calculateRestWeek, rawRows, buildReviewContext, assertNoDependentPeriod, fingerprintValues, reassessedFields };
