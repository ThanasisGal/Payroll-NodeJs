'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const Period = require('../../models/apasxoliseisPeriodControl');
const LifecycleAudit = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { ProdhlomenaOrariaModel: Daily, ProdhlomenaOrariaAuditModel: Audit, IstorikoProslhpseonAllagonModel: History,
    ErgazomenoiErganhModel: Submission } =
    require('../../models/ergazomenoi');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { verifyBaseline, readReassessmentProofs, assertNoDependentPeriod, fingerprintValues, rawRows, reassessedFields } =
    require('./employmentTimeStage3Reassessment');
const { loadHistoricalV2FrozenSource } = require('./employmentHistoricalV2FrozenSource');
const { calculateHistoricalFingerprints } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { loadEmploymentReviewLifecycleScope, applyEmploymentReviewLifecycleScope } = require('./employmentReviewLifecycleScopeService');
const { isProtectedEmploymentTimeRow } = require('./employmentCalculationEvidenceService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { buildAutoAttendanceReset, buildFlexibleArrivalComparison } = require('./apasxoliseisAttendanceDerivedScheduleService');
const { flattenWtoDailyPayloadFacts } = require('./wtoDailySubmissionProjectionService');
const Policy = require('./correctiveHistoricalPolicyService');

const kind = 'BOUNDED_HISTORICAL_V2_REASSESSMENT';
const isRequest = id => typeof id === 'string' && /^historical-v2-bounded-[a-f\d-]{36}$/.test(id);
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
const id = row => String(row._id);
const same = (left, right) => hashCanonical(left) === hashCanonical(right);
const receiptPath = 'stage3_v2_reassessment';
const fields = ['dayRole', 'intervals', 'categories', 'knownCategorySeconds', 'overtime', 'combinations',
    'knownCombinations', 'weeklySettlement', 'premiums', 'pending', 'recognizedSeconds', 'payableSeconds'];
const protectedOvertime = new Set(['CONFIRMED_LEGAL','CONFIRMED_ILLEGAL','SPECIAL_APPROVAL','BUSINESS_RULE_ILLEGAL']);

function guard(condition, code = 'BOUNDED_HISTORICAL_V2_PLAN_CHANGED') {
    if (!condition) throw Object.assign(new Error('Η εγκεκριμένη επανεκτίμηση σταμάτησε. Κωδικός αναφοράς ' + code),
        { code, statusCode: 409 });
}

function loadConfiguredManifest(env = process.env) {
    guard(env.NODE_ENV === 'development' && String(env.PORT || 5000) === '5000' &&
        ['localhost','127.0.0.1','::1'].includes(env.HOST) &&
        env.PAYROLL_AUTOMATIC_DB_SCHEMA_OPERATIONS_ENABLED === 'false' &&
        env.PAYROLL_USAGE_CLEANUP_ENABLED === 'false' && env.PAYROLL_PRECALC_SCHEDULER_ENABLED !== 'true' &&
        env.PAYROLL_HISTORICAL_V2_BOUNDED_MANIFEST && digest(env.PAYROLL_HISTORICAL_V2_BOUNDED_SHA256),
    'BOUNDED_HISTORICAL_V2_DISABLED');
    const blob = fs.readFileSync(env.PAYROLL_HISTORICAL_V2_BOUNDED_MANIFEST);
    guard(sha(blob) === env.PAYROLL_HISTORICAL_V2_BOUNDED_SHA256);
    const manifest = JSON.parse(blob);
    guard(isRequest(manifest.requestId) && manifest.kind === kind && digest(manifest.backupSha256) &&
        digest(manifest.previewSha256) && digest(manifest.planHash) && same(manifest.planHash, hashCanonical(manifest.changes)) &&
        manifest.changes.length > 0 && manifest.changes.length === manifest.approvedCount &&
        new Set(manifest.changes.map(change => change.id)).size === manifest.approvedCount &&
        manifest.changes.every(change => mongoose.isValidObjectId(change.id) && digest(change.beforeHash)) &&
        Number.isSafeInteger(manifest.expectedRevision) && manifest.expectedRevision > 0 &&
        Number.isSafeInteger(manifest.expectedPeriodVersion) && Number.isSafeInteger(manifest.expectedFence));
    return manifest;
}

function loadManifest(requestId, env = process.env) {
    const manifest = loadConfiguredManifest(env);
    guard(isRequest(requestId) && manifest.requestId === requestId);
    return manifest;
}

// Fingerprinting the coverage, independent of how the V2 rules split it, ensures
// that assigning a new category cannot add, move or remove attendance.
function attendance(intervals) {
    const merged = [];
    for (const span of intervals) {
        guard(Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end) && span.end > span.start &&
            span.seconds === span.end - span.start && span.sourceRef && (!merged.length || span.start >= merged.at(-1).end));
        const last = merged.at(-1);
        if (last && last.end === span.start && last.sourceRef === span.sourceRef && last.workDate === span.workDate) last.end = span.end;
        else merged.push({ start: span.start, end: span.end, sourceRef: span.sourceRef, workDate: span.workDate });
    }
    return merged;
}

function planFlexibleAccountingReset(row, change, manifest) {
    const term = manifest.confirmed?.flexibleArrival;
    if (!term || term.employee !== row.kodikos || change.date < term.from || change.date > term.to ||
        dateKeyUtc(row.hmeromhnia) !== change.date || row.ypokatasthma !== manifest.scope.ypokatasthma ||
        isProtectedEmploymentTimeRow(row) || row.period_finalized || row.authoritative_read_only ||
        row.locked_at || row.locked_by || row.ergani_pipeline?.cards_pending !== false ||
        row.ergani_pipeline?.interim_review || row.repo || row.repo_apologistika || row.adeia_apologistika ||
        row.astheneia_apologistika || row.apousia_apologistika || row.egkekrimenh_oroadeia_apologistika ||
        row.ektakth_oroadeia_apologistika || row.egkekrimenh_anaplhrosh_apologistika ||
        [row.orphan_card_resolution, row.zero_length_card_resolution, row.hr_daily_actual_work_resolution]
            .some(decision => decision?.status === 'HR_APPROVED') ||
        !['REGULAR', 'SIXTH'].includes(row.employment_time_result?.dayRole) ||
        change.result?.dayRole !== row.employment_time_result.dayRole) return null;

    const comparison = buildFlexibleArrivalComparison(row, { flexibleArrivalMinutes: term.minutes,
        earlyDepartureToleranceMinutes: manifest.confirmed.earlyDepartureTolerance });
    if (!comparison) return null;

    const reset = buildAutoAttendanceReset();
    const existing = Object.keys(reset).filter(field => field !== 'apologistiko_biblio' && row[field]);
    const derived = Object.fromEntries(comparison.pairs.flatMap(({ pair, start, end }) =>
        [[`apo_ora_${pair}_apologistika`, start], [`eos_ora_${pair}_apologistika`, end]]));
    // Older automatic results lack a provenance flag. Clear them only when
    // all stored pairs match the calculation's duration-anchored schedule.
    if (existing.length && (existing.length !== Object.keys(derived).length ||
        existing.some(field => row[field] !== derived[field]))) return null;
    return { fields: reset, comparison: { shift: comparison.shift,
        after: comparison.pairs.map(({ start, end }) => `${start}–${end}`).join(', ') } };
}

async function assertAccountingResetsUnsubmitted(scope, changes, session, model = Submission) {
    if (!changes.length) return;
    const dates = [...new Set(changes.map(change => change.date))].sort();
    const from = new Date(dates[0]), to = new Date(dates.at(-1));
    const submitted = await model.find({ team: scope.team, companykod_object: scope.company_kod,
        ypokatasthma_kodikos: scope.ypokatasthma, submission_code: 'WTODailyA',
        $and: [
            { $or: [{ submission_status: 'SUCCESS' }, { reconciliation_required: true }] },
            { $or: [
                { employment_period_start: mongoose.trusted({ $lte: to }), employment_period_end: mongoose.trusted({ $gte: from }) },
                { employment_period_start: null }, { employment_period_end: null }
            ] }
        ] }).select('request_payload employment_period_start employment_period_end submit_date')
        .limit(1001).session(session).lean();
    guard(submitted.length <= 1000, 'FLEXIBLE_ACCOUNTING_SUBMISSION_UNVERIFIED');
    const datesToClear = new Set(dates);
    for (const log of submitted) {
        const start = dateKeyUtc(log.employment_period_start);
        const end = dateKeyUtc(log.employment_period_end);
        if (start && end) {
            guard(!dates.some(date => date >= start && date <= end), 'FLEXIBLE_ACCOUNTING_ALREADY_SUBMITTED');
            continue;
        }
        if (log.submit_date && log.submit_date < from) continue;
        let facts;
        try { facts = flattenWtoDailyPayloadFacts(log.request_payload); } catch { facts = []; }
        guard(facts.length && facts.every(fact => fact.date && !datesToClear.has(fact.date)),
            'FLEXIBLE_ACCOUNTING_SUBMISSION_UNVERIFIED');
    }
}

function resultUpdate(row, change, manifest) {
    const old = row.employment_time_result;
    const amended = change.result;
    guard(old?.coverage === 'CERTIFIED' && old.date === change.date && Array.isArray(amended?.intervals) &&
        row.kodikos === change.employee && !isProtectedEmploymentTimeRow(row) &&
        row.ergani_pipeline?.cards_pending === false && !old.timeSettlementReceipt &&
        same(attendance(old.intervals), attendance(amended.intervals)) &&
        old.intervals.filter(span => protectedOvertime.has(span.legalStatus) || span.submissionStatus === 'ALREADY_SUBMITTED')
            .every(span => amended.intervals.some(next => same(next, span))));
    guard(old.payableSeconds == null || amended.payableSeconds === old.payableSeconds);
    const accountingReset = change.clearFlexibleAccountingSchedule === true
        ? planFlexibleAccountingReset(row, change, manifest) : null;
    guard(change.clearFlexibleAccountingSchedule !== true || accountingReset, 'FLEXIBLE_ACCOUNTING_RESET_UNVERIFIED');
    if (accountingReset) {
        guard(!change.payable && ['actualSeconds', 'recognizedSeconds', 'payableSeconds', 'intervals', 'categories', 'overtime', 'combinations', 'premiums']
            .every(field => same(old[field], amended[field])), 'FLEXIBLE_ACCOUNTING_TIME_CHANGED');
    }
    const flexibleArrival = accountingReset?.comparison ?? change.flexibility ??
        old.provenance?.boundedReassessment?.flexibleArrival;
    const revised = { ...old, ...(!accountingReset ? Object.fromEntries(fields.map(field => [field, amended[field]])) : {}),
        provenance: { ...old.provenance, boundedReassessment: {
            reference: manifest.requestId, previewSha256: manifest.previewSha256,
            ...(flexibleArrival ? { flexibleArrival } : {}) },
        ...(change.payable ? { payable: change.payable } : {}) } };
    if (!accountingReset) delete revised.dependencies;
    guard(!change.payable || (change.payable.actualSeconds === old.actualSeconds &&
        change.payable.payableSeconds === revised.payableSeconds &&
        change.payable.recognizedSeconds === revised.recognizedSeconds));
    return { ...(accountingReset ? accountingReset.fields : reassessedFields(row, revised)),
        employment_time_result: revised };
}

async function verifyScope(scope, manifest, session) {
    const { team, company_kod, ypokatasthma } = scope;
    const key = { team, company_kod, ypokatasthma };
    const employees = manifest.employees;
    const filter = { ...key, kodikos: mongoose.trusted({ $in: employees }),
        hmeromhnia: mongoose.trusted({ $gte: scope.period_start, $lte: scope.period_end }) };
    const { employmentScope } = await loadEmploymentReviewLifecycleScope({
        team, companyId: company_kod, ypokatasthma, employeeCodes: filter.kodikos, session
    });
    applyEmploymentReviewLifecycleScope(filter, employmentScope);
    const rows = await Daily.find(filter).sort({ kodikos: 1, hmeromhnia: 1 }).session(session).lean();
    guard(hashCanonical(rows) === manifest.activeFingerprint);
    for (const change of manifest.changes) guard(rows.some(row => id(row) === change.id &&
        row.kodikos === change.employee && dateKeyUtc(row.hmeromhnia) === change.date));
    const { provenance } = await loadHistoricalV2FrozenSource({ scope, session, employeeCodes: employees,
        from: manifest.frozen.from, through: manifest.frozen.through });
    guard(same(provenance, manifest.frozen.provenance));
    if (manifest.history) {
        const records = await History.find({ team, company_kod, kodikos: manifest.history.employee }).session(session).lean();
        guard(hashCanonical(records) === manifest.history.sourceFingerprint);
    }
    return provenance;
}

async function execute({ scope, accessScope, actorSession, manifest }) {
    const role = assertCriticalEmploymentDecisionRole(actorSession);
    guard(mongoose.isValidObjectId(actorSession.userId) && accessScope.effectiveTeam === scope.team &&
        String(accessScope.companyId) === String(scope.company_kod) && accessScope.ypokatasthma === scope.ypokatasthma &&
        same(manifest.scope, { ...scope, company_kod: String(scope.company_kod),
            period_start: dateKeyUtc(scope.period_start), period_end: dateKeyUtc(scope.period_end) }) &&
        Daily.db.name === manifest.database && Daily.db.getClient().options.srvHost === manifest.atlasHost,
    'BOUNDED_HISTORICAL_V2_AUTHORIZATION_REQUIRED');
    const session = await Daily.db.startSession();
    try {
        return await session.withTransaction(async () => {
            const identity = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma };
            const prior = await Audit.findOne({ ...identity, [receiptPath + '.applicationId']: manifest.requestId })
                .select('+' + receiptPath).session(session).lean();
            if (prior) {
                guard(prior[receiptPath].planHash === manifest.planHash);
                await verifyBaseline(scope, session);
                return { success: true, alreadyApplied: true, recordsUpdated: prior[receiptPath].changes.length };
            }
            await claimCompanyPeriodSerialization({ connection: Daily.db, scope, session });
            const { control, before, proofs } = await verifyBaseline(scope, session);
            guard(control.historical_reconstruction_version === manifest.expectedRevision &&
                control.version === manifest.expectedPeriodVersion && control.write_fence_version === manifest.expectedFence);
            const priorDecisions = [...(proofs?.decisions || [])].map(([target, receipt]) => [target, receipt.id]);
            guard(same(priorDecisions, manifest.restDecisions));
            const frozen = await verifyScope(scope, manifest, session);
            const dates = manifest.changes.map(change => change.date);
            await assertNoDependentPeriod(scope, control, dates, session);
            const nativeIds = manifest.changes.map(change => new mongoose.Types.ObjectId(change.id));
            const originalBytes = await Daily.collection.find({ ...identity, _id: { $in: nativeIds } },
                { session, raw: true }).sort({ _id: 1 }).toArray();
            guard(sha(Buffer.concat(originalBytes)) === manifest.backupSha256 && originalBytes.length === manifest.approvedCount);
            const originals = new Map(originalBytes.map(bytes => {
                const row = mongoose.mongo.BSON.deserialize(bytes);
                return [id(row), { row, hash: sha(bytes) }];
            }));
            const fenced = await Period.findOneAndUpdate({ _id: control._id, status: 'OPEN', version: manifest.expectedPeriodVersion,
                historical_reconstruction_version: manifest.expectedRevision, write_fence_version: manifest.expectedFence },
            { $inc: { write_fence_version: 1 }, $set: { updated_at: new Date() } }, { new: true, session });
            guard(fenced?.write_fence_version === manifest.expectedFence + 1);
            const updates = new Map();
            const accountingChanges = manifest.changes.filter(change => change.clearFlexibleAccountingSchedule === true);
            await assertAccountingResetsUnsubmitted(scope, accountingChanges, session);
            if (accountingChanges.length) {
                const resetFields = Object.keys(buildAutoAttendanceReset());
                const manual = await Audit.exists({ ...identity,
                    prodhlomena_oraria_id: mongoose.trusted({ $in: accountingChanges.map(change => change.id) }),
                    $or: resetFields.map(field => ({ [`newValues.${field}`]: mongoose.trusted({ $exists: true }) }))
                }).session(session);
                guard(!manual, 'FLEXIBLE_ACCOUNTING_MANUALLY_APPROVED');
            }
            for (const change of manifest.changes) {
                const current = originals.get(change.id);
                guard(current?.hash === change.beforeHash);
                updates.set(change.id, resultUpdate(current.row, change, manifest));
            }
            const operations = [...updates].map(([rowId, update]) => ({ updateOne: {
                filter: { ...identity, _id: originals.get(rowId).row._id, is_locked: mongoose.trusted({ $ne: true }),
                    'ergani_pipeline.cards_pending': false },
                update: { $set: update }, upsert: false
            } }));
            guard((await Daily.bulkWrite(operations, { ordered: true, session })).matchedCount === manifest.approvedCount);
            const actual = await rawRows(scope, [...updates.keys()], session);
            guard(actual.size === updates.size && [...updates].every(([rowId, update]) =>
                Object.entries(update).every(([field, value]) => same(value, actual.get(rowId).row[field]))));
            const after = await calculateHistoricalFingerprints({ scope, session });
            guard(after.dependency_fingerprint === before.dependency_fingerprint &&
                after.holiday_dependency_fingerprint === before.holiday_dependency_fingerprint);
            const actorName = String(actorSession.userName || actorSession.username || actorSession.userId);
            const changedAt = new Date();
            if (accountingChanges.length !== manifest.changes.length) {
                const priorPolicies = await Policy.loadCompanyCertifications({ scope, session, claim: false }, { auditModel: LifecycleAudit });
                const previousPolicy = Policy.originalCertification(priorPolicies, scope);
                guard(!previousPolicy || previousPolicy.terms.value === manifest.confirmed.earlyDepartureTolerance);
                if (!previousPolicy) {
                    const terms = Policy.periodConfirmation(scope, { confirmed: true, value: manifest.confirmed.earlyDepartureTolerance });
                    const proof = { ...terms, field: Policy.FIELD, attested_by: String(actorSession.userId), attested_at: changedAt };
                    await LifecycleAudit.create([{ ...scope, event_type: 'CORRECTIVE_CALCULATION',
                        actor_user_id: actorSession.userId, actor_user_name: actorName, actor_user_role: role,
                        reference_id: manifest.requestId, reason: 'Εγκεκριμένη ιστορική επανεκτίμηση εντός του συμφωνημένου συνόλου',
                        details: { historical_policy_supplement: { ...proof,
                            certificate_fingerprint: Policy.certificationFingerprint(scope, proof) },
                        }, occurred_at: changedAt }], { session });
                }
            }
            const changes = [...originals].map(([rowId, { row, hash }]) => ({
                id: rowId, beforeHash: hash, afterHash: actual.get(rowId).hash,
                beforeResult: row.employment_time_result, beforeLocked: row.is_locked,
                beforeValues: { ergani_pipeline: row.ergani_pipeline,
                    ...Object.fromEntries(Object.keys(updates.get(rowId)).filter(field => Object.hasOwn(row, field))
                        .map(field => [field, row[field]])) },
                afterValues: updates.get(rowId)
            }));
            const first = originals.values().next().value.row;
            await Audit.collection.insertOne({ ...identity, prodhlomena_oraria_id: first._id, kodikos: first.kodikos,
                hmeromhnia: first.hmeromhnia, changedBy: actorName, changedAt,
                reason: 'Εγκεκριμένη ιστορική επανεκτίμηση αποτελεσμάτων V2',
                [receiptPath]: { kind, reference: control.last_historical_reconstruction_request_id,
                    applicationId: manifest.requestId, expectedRevision: manifest.expectedRevision,
                    fence: fenced.write_fence_version, actor: { id: String(actorSession.userId), role },
                    planHash: manifest.planHash, previewSha256: manifest.previewSha256, backupSha256: manifest.backupSha256,
                    confirmed: manifest.confirmed, frozen, beforeFingerprints: fingerprintValues(before),
                    afterFingerprints: fingerprintValues(after), changes }
            }, { session });
            const verified = await readReassessmentProofs(scope, control, after, session);
            guard(same([...verified.decisions].map(([target, receipt]) => [target, receipt.id]), priorDecisions));
            return { success: true, recordsUpdated: actual.size, integrityVerified: true };
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } finally { await session.endSession(); }
}

module.exports = { kind, isRequest, loadManifest, loadConfiguredManifest, execute, resultUpdate,
    planFlexibleAccountingReset, assertAccountingResetsUnsubmitted };
