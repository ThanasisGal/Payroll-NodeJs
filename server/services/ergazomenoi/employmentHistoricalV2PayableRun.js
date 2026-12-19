'use strict';

const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const Control = require('../../models/apasxoliseisPeriodControl');
const LifecycleAudit = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const { approvedScope, employeeCodes } = require('./employmentHistoricalV2PreflightService');
const { verifyPendingHistoricalV2Rows, verifyPendingHistoricalV2PreservedRows } =
    require('./employmentHistoricalV2ApprovedRun');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { loadSeptemberHistoricalV2Source } = require('./employmentHistoricalV2FrozenSource');
const { calculateHistoricalFingerprints, isHistoricalDependencyCurrent, authorizeHistoricalReconstruction } =
    require('./apasxoliseisHistoricalPeriodReconstructionService');
const { loadEmploymentReviewLifecycleScope, applyEmploymentReviewLifecycleScope } =
    require('./employmentReviewLifecycleScopeService');
const { loadEmploymentTimeEvidence } = require('./employmentTimeEvidenceReadService');
const { buildEmploymentTimePayableEvidence } = require('./employmentTimePayableEvidence');
const { isProtectedEmploymentTimeRow } = require('./employmentCalculationEvidenceService');
const { loadCompanyCertifications, originalCertification } = require('./correctiveHistoricalPolicyService');
const { TYPE: arrangementType } = require('../../utils/ergazomenoi/employmentProfileContract');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');

const engine = 'EMPLOYMENT_TIME_CALCULATION_V2_PAYABLE';
const priorRequest = 'historical-v2-0004-0000-202610-4d488a69-918d-459a-af4d-557cc27ee285';
const priorPlan = '123c0d4a74ef37f5f25557192b1410352fbef009460ac0a560ebf90474ce7d31';
const reconciledPayableRequest = 'historical-v2-0004-0000-202610-payable-1850acf2-8bf7-45bf-b5d8-4674368d9908';
const first = '2026-10-01';
const last = '2026-10-04';
const after = '2026-11-01';
const id = row => String(row._id);
const key = row => `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;
const bson = mongoose.mongo.BSON;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sortPair = ([left], [right]) => left.localeCompare(right);
const hashRows = (rows, priorHashes = new Map()) => hashCanonical(rows.map(raw => {
    const rowId = id(bson.deserialize(raw));
    return [rowId, priorHashes.get(rowId) ?? sha(raw)];
}).sort(sortPair));
const hashResults = rows => hashCanonical(rows.filter(row => row.employment_time_result)
    .map(row => [key(row), row.employment_time_result]).sort(sortPair));
const isPayableRequest = requestId => typeof requestId === 'string' &&
    /^historical-v2-0004-0000-202610-payable-[a-f0-9-]{36}$/.test(requestId);
const stage1Target = Object.freeze({ kodikos: '0004', hmeromhnia: new Date(first) });

function payableReviewReason(row, requestId) {
    if (requestId !== reconciledPayableRequest || row.employment_time_result?.payableSeconds !== null ||
        !row.employment_time_result.pending?.includes('PAYABLE_TIME_UNVERIFIED')) return null;
    if (row.employment_time_result.pending.includes('HISTORICAL_WORK_TERMS_UNVERIFIED'))
        return 'PAYABLE_TOLERANCE_UNVERIFIED';
    const eligible = key(row) === `${stage1Target.kodikos}|${first}` && row.ergani_pipeline?.cards_pending === false &&
        row.ergani_pipeline.calculation_pending === true && !isProtectedEmploymentTimeRow(row) &&
        row.employment_time_result.coverage === 'CERTIFIED' && row.employment_time_result.actualSeconds === 0 &&
        Number(row.ores_ergasias) > 0 && row.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE' &&
        !(Number(row.cards_ores_ergasias) > 0) && ['01', '02', '03'].every(pair =>
            !row[`cards_apo_ora_${pair}`] && !row[`cards_eos_ora_${pair}`]);
    return eligible ? 'PAYABLE_NO_WORK_REVIEW_REQUIRED' : null;
}

function stop(code) {
    throw Object.assign(new Error('Η ενημέρωση πληρωτέου χρόνου σταμάτησε επειδή δεν επιβεβαιώθηκε το εγκεκριμένο σχέδιο. ' +
        'Κωδικός αναφοράς ' + code), { code, statusCode: 409 });
}

async function preparePayableCorrection({ scope: input, session, dependencies, requestId, payableProof, asOf }) {
    const scope = approvedScope(input);
    if (!isPayableRequest(requestId)) stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
    const model = ProdhlomenaOrariaModel;
    const connection = model.db;
    const { team, company_kod, ypokatasthma } = scope;
    const identity = { team, company_kod, ypokatasthma };
    const control = await Control.findOne(scope).session(session).lean();
    if (control?.status !== 'OPEN' || control.active_calculation_id || control.frozen_snapshot_id ||
        control.historical_reconstruction_status !== 'COMPLETED' || control.last_historical_reconstruction_request_id !== priorRequest ||
        control.historical_reconstruction_version !== 20 || control.version !== 64 || control.successful_calculation_version !== 21)
        stop('HISTORICAL_V2_BASELINE_CHANGED');
    const priorEvents = await LifecycleAudit.find({ ...scope, reference_id: priorRequest }).session(session).lean();
    const prior = priorEvents.find(event => event.event_type === 'HISTORICAL_RECONSTRUCTION_REASSESS');
    const priorEvidence = JSON.parse(prior?.details?.calculation_impact_evidence || 'null');
    if (priorEvidence?.planHash !== priorPlan || priorEvidence.pending !== true ||
        !priorEvents.some(event => event.event_type === 'HISTORICAL_RECONSTRUCTION_COMPLETE' &&
            event.details.reconstruction_version === 20)) stop('HISTORICAL_V2_BASELINE_CHANGED');
    const rowFilter = { ...identity, hmeromhnia: { $gte: scope.period_start, $lt: new Date(after) } };
    const rawRows = await connection.collection(model.collection.name).find(rowFilter, { session, raw: true }).toArray();
    const rows = rawRows.map(raw => bson.deserialize(raw));
    const previousProtectedIds = new Set(verifyPendingHistoricalV2Rows(rows, priorEvidence.asOf).map(String));
    const rawById = new Map(rows.map((row, index) => [id(row), rawRows[index]]));
    verifyPendingHistoricalV2PreservedRows([...previousProtectedIds].map(value => rawById.get(value)));
    const fingerprints = await calculateHistoricalFingerprints({ scope, session });
    if (!isHistoricalDependencyCurrent(control, fingerprints) ||
        control.historical_source_fingerprint !== fingerprints.source_fingerprint ||
        control.historical_result_fingerprint !== fingerprints.result_fingerprint)
        stop('HISTORICAL_V2_INPUTS_CHANGED');
    const frozen = await loadSeptemberHistoricalV2Source({ scope, session });
    if (hashCanonical(frozen.provenance) !== hashCanonical(priorEvidence.september)) stop('HISTORICAL_V2_FROZEN_SCOPE_CHANGED');
    const { employmentScope } = await loadEmploymentReviewLifecycleScope({ team, companyId: company_kod, ypokatasthma, session });
    const activeQuery = { ...identity, hmeromhnia: mongoose.trusted(rowFilter.hmeromhnia) };
    applyEmploymentReviewLifecycleScope(activeQuery, employmentScope);
    const active = await model.find(activeQuery).select('_id kodikos hmeromhnia').session(session).lean();
    if (active.length !== 40 || new Set(active.map(key)).size !== 40 ||
        active.some(row => dateKeyUtc(row.hmeromhnia) < first || dateKeyUtc(row.hmeromhnia) > last))
        stop('HISTORICAL_V2_ROSTER_CHANGED');
    const eligible = new Set(active.map(id).filter(value => !previousProtectedIds.has(value)));
    if (eligible.size !== 31) stop('HISTORICAL_V2_ROSTER_CHANGED');

    const certifications = await loadCompanyCertifications({ scope, session, claim: false }, { auditModel: LifecycleAudit });
    const historicalTolerance = originalCertification(certifications, scope)?.terms.value ?? null;
    let leaveCategories;
    const evidence = await loadEmploymentTimeEvidence({ scope, employeeCodes, from: first, through: last, asOf, session,
        async calculatePayableEvidence(args) {
            const itemId = id(args.row);
            if (!eligible.has(itemId)) return null;
            if (args.arrangement?.arrangementEffective && args.arrangement.facts?.[arrangementType] === 'APPROVED_LEAVE_INTERRUPTION') {
                leaveCategories ??= await dependencies.Models_A.KathgoriesAdeiasModel.find(
                    dependencies.buildHrSelectableLeaveCategoryQuery()).select('kodikos perigrafh').session(session).lean();
            }
            const captured = args.row.compensation_breakdown_apologistika?.payable;
            const historicalPayable = captured && payableProof[itemId] === hashCanonical(captured) ? captured : undefined;
            return buildEmploymentTimePayableEvidence({ ...args, leaveCategories, historical: true, historicalTolerance,
                historicalPayable }, dependencies);
        } });
    const unresolved = [];
    const corrected = new Map();
    for (const row of rows.filter(row => eligible.has(id(row)))) {
        const result = row.employment_time_result;
        const fact = evidence.get(row.kodikos)?.contextualByDate.get(result.date);
        const payable = fact?.payable;
        if (!payable || id(fact.row) !== id(row) || result.coverage !== 'CERTIFIED' ||
            result.actualSeconds !== payable.actualSeconds) {
            unresolved.push({ code: row.kodikos, date: result.date });
            continue;
        }
        corrected.set(id(row), { ...result, recognizedSeconds: payable.recognizedSeconds,
            payableSeconds: payable.payableSeconds, pending: result.pending.filter(reason => reason !== 'PAYABLE_TIME_UNVERIFIED'),
            provenance: { ...result.provenance, payable, payableCorrection: requestId } });
    }
    if (!corrected.size) stop('HISTORICAL_V2_PAYABLE_EVIDENCE_UNAVAILABLE');
    const operations = rows.filter(row => corrected.has(id(row))).map(row => ({ updateOne: {
        filter: { ...identity, _id: row._id, kodikos: row.kodikos, hmeromhnia: row.hmeromhnia,
            is_locked: mongoose.trusted({ $ne: true }), 'ergani_pipeline.cards_pending': false,
            'employment_time_result.asOf': priorEvidence.asOf, 'employment_time_result.payableSeconds': null },
        update: { $set: { employment_time_result: corrected.get(id(row)) } }, upsert: false
    } })).sort((a, b) => key(a.updateOne.filter).localeCompare(key(b.updateOne.filter)));
    const source = { rowHash: hashRows(rawRows), controlHash: hashCanonical(control), september: frozen.provenance };
    const outcomeHash = hashResults(rows.map(row => corrected.has(id(row))
        ? { ...row, employment_time_result: corrected.get(id(row)) } : row));
    const preservedHash = hashRows(rawRows.filter((raw, index) => !corrected.has(id(rows[index]))));
    return { scope, control, rows, rawRows, operations, unresolved, source, outcomeHash, preservedHash,
        planHash: hashCanonical(operations), activeCount: active.length };
}

async function executePayableCorrection({ scope, accessScope, input, actorSession, dependencies, manifest }) {
    const requestId = input.historical_reconstruction_request_id;
    const connection = ProdhlomenaOrariaModel.db;
    if (input.historical_v2_confirmation !== true || input.calculation_mode === 'INTERIM' ||
        requestId !== manifest.requestId || !isPayableRequest(requestId) ||
        !/^[a-f0-9]{64}$/.test(manifest.backupSha256) || !manifest.payableProof ||
        !Number.isSafeInteger(manifest.asOf) || manifest.asOf > Math.floor(Date.now() / 1000) ||
        dateKeyUtc(input.apo_hmeromhnia) !== first || dateKeyUtc(input.eos_hmeromhnia) !== '2026-10-31' ||
        accessScope.effectiveTeam !== scope.team || String(accessScope.companyId) !== String(scope.company_kod) ||
        accessScope.ypokatasthma !== scope.ypokatasthma || connection.name !== 'payrollDB' ||
        connection.getClient().options.srvHost !== manifest.atlasHost)
        stop('HISTORICAL_V2_APPROVED_PREVIEW_REQUIRED');
    dependencies.assertCriticalEmploymentDecisionRole(actorSession);
    const session = await connection.startSession();
    try {
        return await session.withTransaction(async () => {
            await claimCompanyPeriodSerialization({ connection, scope, session });
            const plan = await preparePayableCorrection({ scope, session, dependencies, requestId,
                payableProof: manifest.payableProof, asOf: manifest.asOf });
            if (plan.planHash !== manifest.planHash || plan.outcomeHash !== manifest.outcomeHash ||
                plan.preservedHash !== manifest.preservedHash || hashCanonical(plan.source) !== hashCanonical(manifest.source))
                stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
            const transactionRunner = work => work(session);
            const now = new Date();
            const impact = { engine, planHash: plan.planHash, outcomeHash: plan.outcomeHash, preservedHash: plan.preservedHash,
                september: plan.source.september, backupSha256: manifest.backupSha256,
                rowsUpdated: plan.operations.length, activeRows: plan.activeCount, pending: true };
            await authorizeHistoricalReconstruction({ session: actorSession, scope, requestId, confirmation: true,
                reason: 'Διορθωμένος πληρωτέος χρόνος μόνο για ενεργές, μη προστατευμένες ημέρες Οκτωβρίου 2026.',
                calculationImpactEvidence: JSON.stringify(impact), now, transactionRunner });
            const { calculationId } = await dependencies.acquirePeriodCalculationOwnership({
                scope, historicalRequestId: requestId, now, transactionRunner });
            await dependencies.runWithPeriodCalculationWriteFence({ scope, calculationId, transactionRunner,
                work: async () => {
                    const written = await ProdhlomenaOrariaModel.bulkWrite(plan.operations, { ordered: true, session });
                    if (written.matchedCount !== plan.operations.length) stop('HISTORICAL_V2_WRITE_PLAN_CHANGED');
                    await dependencies.completeHistoricalReconstruction({ scope, calculationId, requestId, now, transactionRunner });
                    await dependencies.releasePeriodCalculationOwnership({ scope, calculationId, transactionRunner });
                } });
            return { success: true, recordsUpdated: plan.operations.length, activeRows: plan.activeCount,
                unresolved: plan.unresolved, planHash: plan.planHash, calculationId };
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } finally { await session.endSession(); }
}

module.exports = { engine, isPayableRequest, preparePayableCorrection, executePayableCorrection, hashRows, hashResults,
    sha, stage1Target, payableReviewReason, reconciledPayableRequest };
