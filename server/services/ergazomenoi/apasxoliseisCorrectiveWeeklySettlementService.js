'use strict';
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const CorrectiveModel = require('../../models/apasxoliseisPeriodCorrectiveCase');
const AuditModel = require('../../models/apasxoliseisPeriodLifecycleAudit');
const SettlementModel = require('../../models/apasxoliseisCorrectiveWeeklySettlement');
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { dateKeyUtc, addDaysUtc, getMondaySundayWeekRange } = require('../../utils/date/mondaySundayWeek');
const { normalizeScope, periodError } = require('./apasxoliseisPeriodControlService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const secret = crypto.randomBytes(32);
const hash = value => crypto.createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
const sign = value => crypto.createHmac('sha256', secret).update(JSON.stringify(canonicalize(value))).digest('hex');
function fail(code) {
    throw periodError(code, 409, 'Η χωριστή εβδομαδιαία εκκαθάριση σταμάτησε επειδή δεν επιβεβαιώθηκαν πλήρη και συμβατά στοιχεία ή η ίδια έγκριση. ' +
        '1. Ελέγξτε την πλήρη φυσική εβδομάδα και τον μήνα απόδοσης. 2. Εκτελέστε νέα προεπισκόπηση πριν από χωριστή έγκριση. ' +
        'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: ' + code + '.');
}
async function transaction(work) {
    const session = await mongoose.startSession();
    try { let result; await session.withTransaction(async () => { result = await work(session); },
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }); return result; }
    finally { await session.endSession(); }
}
async function assertSettlementStorageReady(model) {
    let indexes;
    try { indexes = await model.collection.indexes(); } catch { fail('CORRECTIVE_WEEKLY_SETTLEMENT_STORAGE_NOT_READY'); }
    if (!indexes.some(index => index.name === '_id_' && index.key?._id === 1 && Object.keys(index.key).length === 1))
        fail('CORRECTIVE_WEEKLY_SETTLEMENT_STORAGE_NOT_READY');
}
function minorUnits(value) {
    const minor = Math.round(value * 100);
    if (!Number.isFinite(value) || !Number.isSafeInteger(minor) || Math.abs(value * 100 - minor) > 0.000001)
        fail('CORRECTIVE_WEEKLY_SETTLEMENT_AMOUNT_INVALID');
    return minor;
}
function businessIdentity(proof, record, source, target, obligation) {
    if (!proof || proof.verified !== true || proof.baseline_fingerprint !== record.baseline_fingerprint ||
        !/^[a-f0-9]{64}$/.test(record.baseline_fingerprint || '') || !mongoose.isValidObjectId(record.baseline_snapshot_reference) ||
        String(proof.baseline_snapshot_reference) !== String(record.baseline_snapshot_reference) ||
        proof.team !== source.team || String(proof.company_id) !== source.company_kod ||
        proof.employee_kodikos !== obligation.employee_kodikos || proof.ypokatasthma !== source.ypokatasthma ||
        !['employee_id', 'employment_relation_id', 'branch_id'].every(key => mongoose.isValidObjectId(proof[key])))
        fail('CORRECTIVE_WEEKLY_SETTLEMENT_IDENTITY_UNPROVEN');
    const identity = canonicalize({ team: source.team, company_id: source.company_kod,
        employee_id: String(proof.employee_id), branch_id: String(proof.branch_id),
        employment_relation_id: String(proof.employment_relation_id), week_start: obligation.week_start,
        week_end: obligation.week_end, target_period_start: dateKeyUtc(target.period_start),
        target_period_end: dateKeyUtc(target.period_end) });
    // Conservative person/week claim also detects a changed branch or relation
    // identity instead of opening a second payable balance under new metadata.
    const { branch_id, employment_relation_id, ...claim } = identity;
    return { identity, key: hash(claim) };
}
// Internal corrective API only. Both callbacks are trusted server dependencies,
// never request-body functions or client-supplied calculated amounts. Target
// posting and the receipt MUST use the same transaction session.
async function settleCorrectiveWeeklyDifference({ session: userSession, sourceScope, targetScope,
    sourceCaseId, settlementId, reason, requestId, previewOnly = false, confirmed = false,
    previewFingerprint, now = new Date(), buildAuthoritativeSettlement, applyTargetSettlement,
    resolveSettlementIdentity, loadPreviouslySettled,
    correctiveModel = CorrectiveModel, auditModel = AuditModel, settlementModel = SettlementModel,
    storageGuard = assertSettlementStorageReady, transactionRunner = transaction }) {
    const role = assertCriticalEmploymentDecisionRole(userSession);
    if (!mongoose.isValidObjectId(userSession.userId) || !String(reason || '').trim() || !String(requestId || '').trim())
        fail('CORRECTIVE_WEEKLY_SETTLEMENT_COMMAND_INVALID');
    const source = normalizeScope(sourceScope), target = normalizeScope(targetScope);
    await storageGuard(settlementModel);
    try { return await transactionRunner(async dbSession => {
        if (dbSession?.inTransaction?.() !== true) fail('CORRECTIVE_WEEKLY_SETTLEMENT_TRANSACTION_REQUIRED');
        const record = await correctiveModel.findOne({ ...source, case_id: sourceCaseId, status: 'CLOSED' }).session(dbSession).lean();
        const obligation = record?.corrected_result?.weekly_settlements?.find(item => item.settlement_id === settlementId);
        const week = getMondaySundayWeekRange(obligation?.week_start);
        const monthEnd = new Date(Date.UTC(target.period_start.getUTCFullYear(), target.period_start.getUTCMonth() + 1, 0));
        if (!obligation || ['team', 'company_kod', 'ypokatasthma'].some(field => String(source[field]) !== String(target[field])) ||
            week?.weekStartKey !== obligation.week_start || week?.weekEndKey !== obligation.week_end ||
            target.period_start.getUTCDate() !== 1 || dateKeyUtc(target.period_end) !== dateKeyUtc(monthEnd) ||
            dateKeyUtc(target.period_start) !== obligation.target_period_start ||
            dateKeyUtc(target.period_start).slice(0, 7) !== obligation.week_end.slice(0, 7) ||
            dateKeyUtc(now) <= obligation.week_end) fail('CORRECTIVE_WEEKLY_SETTLEMENT_SCOPE_INVALID');
        const receipts = record.corrected_context?.weekly_settlement_receipts || {};
        if (receipts[settlementId]) {
            if (receipts[settlementId].source_result_fingerprint !== record.corrected_result_fingerprint)
                fail('CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT');
            return { idempotent: true, receipt: receipts[settlementId] };
        }
        if (typeof buildAuthoritativeSettlement !== 'function') fail('CORRECTIVE_WEEKLY_SETTLEMENT_ADAPTER_REQUIRED');
        const plan = await buildAuthoritativeSettlement({ sourceCase: canonicalize(record), obligation: canonicalize(obligation),
            targetScope: target, session: dbSession });
        const expected = new Set(Array.from({ length: 7 }, (_, index) => dateKeyUtc(addDaysUtc(obligation.week_start, index))));
        const dates = (plan?.weekRows || []).map(row => dateKeyUtc(row.hmeromhnia));
        if (dates.length !== 7 || new Set(dates).size !== 7 || dates.some(date => !expected.has(date)) ||
            plan.weekRows.some(row => String(row.kodikos) !== obligation.employee_kodikos || String(row.ypokatasthma) !== source.ypokatasthma ||
                row.team !== source.team || String(row.company_kod) !== source.company_kod) ||
            plan.weeklyAnalysis?.complete !== true || plan.weeklyAnalysis?.status !== 'READY' ||
            dateKeyUtc(plan.weeklyAnalysis.weekStart) !== obligation.week_start ||
            dateKeyUtc(plan.weeklyAnalysis.weekEnd) !== obligation.week_end ||
            !Number.isFinite(plan.amount) || plan.dailyBaseAdjustment !== 0 || !/^[a-f0-9]{64}$/.test(plan.evidenceFingerprint || ''))
            fail('CORRECTIVE_WEEKLY_SETTLEMENT_INCOMPLETE');
        if (typeof resolveSettlementIdentity !== 'function' || typeof loadPreviouslySettled !== 'function')
            fail('CORRECTIVE_WEEKLY_SETTLEMENT_EVIDENCE_REQUIRED');
        const proof = await resolveSettlementIdentity({ sourceCase: canonicalize(record), sourceScope: source,
            obligation: canonicalize(obligation), session: dbSession });
        const { identity, key } = businessIdentity(proof, record, source, target, obligation);
        const ledger = await settlementModel.findOne({ _id: key }).session(dbSession).lean();
        if (ledger && hash(ledger.identity) !== hash(identity)) fail('CORRECTIVE_WEEKLY_SETTLEMENT_IDENTITY_CONFLICT');
        // This loader must prove actual external postings (including a verified
        // absence), never merely a calculated amount. No implicit zero baseline.
        const paid = await loadPreviouslySettled({ identity, businessKey: key, session: dbSession });
        if (paid?.verified !== true || paid.identity_fingerprint !== hash(identity) ||
            !Number.isSafeInteger(paid.amount_minor) || !String(paid.reference || '').trim() ||
            !/^[a-f0-9]{64}$/.test(paid.evidence_fingerprint || ''))
            fail('CORRECTIVE_WEEKLY_SETTLEMENT_PREVIOUS_AMOUNT_UNPROVEN');
        if (ledger && (ledger.baseline_amount_minor !== paid.amount_minor ||
            ledger.baseline_evidence_fingerprint !== paid.evidence_fingerprint))
            fail('CORRECTIVE_WEEKLY_SETTLEMENT_BASELINE_CHANGED');
        const total = minorUnits(plan.amount), previous = ledger ? ledger.settled_amount_minor : paid.amount_minor;
        const difference = total - previous;
        if (!Number.isSafeInteger(difference) || !Number.isSafeInteger(plan.authoritativeRevision) || plan.authoritativeRevision < 1 ||
            (ledger && (plan.authoritativeRevision < ledger.authoritative_revision ||
                (plan.authoritativeRevision === ledger.authoritative_revision &&
                    (total !== ledger.settled_amount_minor || plan.evidenceFingerprint !== ledger.evidence_fingerprint)))))
            fail('CORRECTIVE_WEEKLY_SETTLEMENT_STALE_RESULT');
        const fingerprint = hash(plan);
        const binding = { sourceCaseId, settlementId, target, version: record.result_version,
            result: record.corrected_result_fingerprint, plan: fingerprint, businessKey: key,
            ledgerVersion: ledger?.version ?? null, previous, paid, actor: String(userSession.userId),
            reason: String(reason).trim(), requestId: String(requestId).trim() };
        const token = sign(binding);
        if (previewOnly) return { preview: true, saved: false, preview_fingerprint: token,
            before: obligation.amount, after: plan.amount, previously_settled: previous / 100,
            adjustment: difference / 100, business_key: key, obligation, authoritative_plan: canonicalize(plan) };
        if (!confirmed || typeof previewFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(previewFingerprint) ||
            !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(previewFingerprint))) fail('CORRECTIVE_WEEKLY_SETTLEMENT_APPROVAL_REQUIRED');
        const nextVersion = (ledger?.version || 0) + 1;
        const change = { settled_amount_minor: total, authoritative_revision: plan.authoritativeRevision,
            evidence_fingerprint: plan.evidenceFingerprint, version: nextVersion,
            target_reference: ledger?.target_reference || paid.reference, updated_at: now };
        // Claim BEFORE invoking the posting adapter. _id uniqueness handles first
        // writers; version CAS handles existing balances. Both share the transaction.
        if (ledger) {
            const claimed = await settlementModel.findOneAndUpdate({ _id: key, version: ledger.version },
                { $set: change }, { new: true, runValidators: true, session: dbSession });
            if (!claimed) fail('CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT');
        } else await settlementModel.create([{ _id: key, identity, ...change,
            baseline_amount_minor: paid.amount_minor, baseline_evidence_fingerprint: paid.evidence_fingerprint }], { session: dbSession });
        let applied = { reference: ledger?.target_reference || paid.reference };
        if (difference !== 0) {
            if (typeof applyTargetSettlement !== 'function') fail('CORRECTIVE_WEEKLY_SETTLEMENT_TARGET_REQUIRED');
            applied = await applyTargetSettlement({ plan: { ...canonicalize(plan), totalAmount: total / 100, amount: difference / 100 },
                obligation: canonicalize(obligation), targetScope: target,
                idempotencyKey: hash({ key, version: nextVersion }), session: dbSession });
        }
        if (!applied?.reference) fail('CORRECTIVE_WEEKLY_SETTLEMENT_TARGET_REQUIRED');
        await settlementModel.updateOne({ _id: key, version: nextVersion },
            { $set: { target_reference: String(applied.reference) } }, { session: dbSession });
        const receipt = { settlement_id: settlementId, business_key: key, amount: difference / 100,
            previously_settled: previous / 100, total_settled: total / 100, ledger_version: nextVersion, status: 'SETTLED',
            target_period_start: obligation.target_period_start, target_reference: String(applied.reference),
            source_result_fingerprint: record.corrected_result_fingerprint, evidence_fingerprint: plan.evidenceFingerprint,
            plan_fingerprint: fingerprint, request_id: requestId, settled_at: now.toISOString() };
        const field = `corrected_context.weekly_settlement_receipts.${settlementId}`;
        const updated = await correctiveModel.findOneAndUpdate({ ...source, case_id: sourceCaseId, status: 'CLOSED',
            result_version: record.result_version, corrected_result_fingerprint: record.corrected_result_fingerprint,
            [field]: { $exists: false } }, { $set: { [field]: receipt, updated_at: now }, $inc: { result_version: 1 } }, { new: true, session: dbSession });
        if (!updated) fail('CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT');
        await auditModel.create([{ ...source, event_type: 'CORRECTIVE_WEEKLY_SETTLEMENT', actor_user_id: userSession.userId,
            actor_user_name: String(userSession.userName || userSession.userId), actor_user_role: role,
            reason: String(reason).trim(), reference_id: sourceCaseId, details: receipt, occurred_at: now }], { session: dbSession });
        return { receipt, idempotent: false };
    }); } catch (error) {
        if (error?.code === 11000 || error?.code === 112) fail('CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT');
        throw error;
    }
}
module.exports = { settleCorrectiveWeeklyDifference, assertSettlementStorageReady };
