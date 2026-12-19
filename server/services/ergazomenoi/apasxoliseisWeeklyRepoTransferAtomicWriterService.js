const mongoose = require('mongoose');
const { ProdhlomenaOrariaModel, ProdhlomenaOrariaAuditModel } = require('../../models/ergazomenoi');
const ExecutionModel = require('../../models/apasxoliseisWeeklyRepoTransferExecution');
const { APPLY_FIELDS, CURRENT_GUARD_FIELDS, pick, pickCurrentGuardValues } = require('./apasxoliseisWeeklyRepoTransferApplyPreflightService');
const { applyError } = require('./apasxoliseisWeeklyRepoTransferApplyCommandService');
const { canonicalSerialize } = require('./apasxoliseisWeeklyRepoTransferDecisionReconstructionService');

const AUDIT_REASON = 'APPROVED_LINKED_REPO_TRANSFER_APPLY';
async function defaultCapabilityProbe(connection) {
    const hello = await connection.db.admin().command({ hello: 1 });
    return Boolean((hello.setName || hello.msg === 'isdbgrid') && Number(hello.logicalSessionTimeoutMinutes) > 0);
}
function queryWithSession(query, session) { if (typeof query.session === 'function') query = query.session(session); return typeof query.lean === 'function' ? query.lean() : query; }
function exact(value) { return value === undefined ? null : value; }
function rowFilter(plan, row) {
    const filter = { _id: row.id, team: plan.scope.team, company_kod: plan.scope.company_kod, ypokatasthma: plan.decision.ypokatasthma, kodikos: plan.decision.employee_kodikos, hmeromhnia: new Date(`${String(row.date).slice(0, 10)}T00:00:00.000Z`), is_locked: false };
    CURRENT_GUARD_FIELDS.forEach((field) => { filter[field] = exact(row.expected_current[field]); });
    if (Number.isInteger(row.version)) filter.__v = row.version;
    return filter;
}
function updateDocument(row) { const update = { $set: Object.fromEntries(APPLY_FIELDS.map((field) => [field, exact(row.after[field])])) }; if (Number.isInteger(row.version)) update.$inc = { __v: 1 }; return update; }
function auditRecord(plan, row, timestamp) { const authorization = plan.authorization_metadata || null; return { team: plan.scope.team, company_kod: plan.scope.company_kod, prodhlomena_oraria_id: row.id, kodikos: plan.decision.employee_kodikos, ypokatasthma: plan.decision.ypokatasthma, hmeromhnia: new Date(`${String(row.date).slice(0, 10)}T00:00:00.000Z`), changedBy: `${plan.actor.name} (${plan.actor.id})`, changedAt: timestamp, reason: authorization?.authority === 'BASED_ON_REUSABLE_HR_APPROVAL' ? 'AUTO_REPO_TRANSFER_BASED_ON_REUSABLE_HR_APPROVAL' : AUDIT_REASON, oldValues: pick(row.before), newValues: { ...pick(row.after), ...(authorization ? { automatic_resolution: authorization } : {}) } }; }
function executionRecord(plan, timestamp) { return { decision_id: plan.decision._id, decision_fingerprint: plan.decision.snapshot_fingerprint, proposal_id: plan.decision.proposal_id, source_prodhlomena_oraria_id: plan.source.id, target_prodhlomena_oraria_id: plan.target.id, team: plan.scope.team, company_kod: plan.scope.company_kod, ypokatasthma: plan.decision.ypokatasthma, employee_id: plan.decision.employee_id, employee_kodikos: plan.decision.employee_kodikos, week_start: plan.decision.week_start, week_end: plan.decision.week_end, request_id: plan.request_id, command_identity: plan.command_identity, created_by_user_id: plan.actor.id, created_by_user_name: plan.actor.name, created_by_user_role: plan.actor.role, execution_status: 'APPLIED', authorization_metadata: plan.authorization_metadata || null, before_snapshot: { source: pick(plan.source.before), target: pick(plan.target.before), source_locked: false, target_locked: false }, after_snapshot: { source: pick(plan.source.after), target: pick(plan.target.after), source_locked: false, target_locked: false }, applied_at: timestamp, created_at: timestamp }; }
async function freshRow(model, plan, row, session) { return queryWithSession(model.findOne({ _id: row.id, team: plan.scope.team, company_kod: plan.scope.company_kod, ypokatasthma: plan.decision.ypokatasthma, kodikos: plan.decision.employee_kodikos, hmeromhnia: new Date(`${String(row.date).slice(0, 10)}T00:00:00.000Z`) }), session); }
function verifyFresh(fresh, row, prefix) {
    if (!fresh) throw applyError(`${prefix}_STALE`, 409);
    if (fresh.is_locked === true) throw applyError(`${prefix}_LOCKED`, 409);
    const current = pickCurrentGuardValues(fresh);
    if (canonicalSerialize(current) !== canonicalSerialize(row.expected_current))
        throw applyError(`${prefix}_STALE`, 409);
    // Snapshots sort object keys. MongoDB's embedded-document equality also
    // checks their order, so retain the freshly read order for the write fence.
    return Object.freeze({ ...row, expected_current: Object.freeze(current),
        version: Number.isInteger(fresh.__v) ? fresh.__v : undefined });
}

async function writeWeeklyRepoTransferAtomically({ plan, connection = mongoose.connection, prodhlomenaModel = ProdhlomenaOrariaModel, auditModel = ProdhlomenaOrariaAuditModel, executionModel = ExecutionModel, capabilityProbe = defaultCapabilityProbe, now = () => new Date(), periodFence,
    preloadedRowsById = null, revalidate = null, transactionRunner = null, phase1Execution = null, dbSession = null, afterApply = null }) {
    if (dbSession && (!dbSession.inTransaction?.() || transactionRunner ||
        dbSession.client !== connection.getClient())) throw applyError('TRANSACTIONS_UNAVAILABLE', 503);
    let transactionCapable = false;
    try { transactionCapable = await capabilityProbe(connection); } catch { transactionCapable = false; }
    if (!transactionCapable) throw applyError('TRANSACTIONS_UNAVAILABLE', 503);
    const session = dbSession || await connection.startSession(); let execution;
    try {
        const write = async () => {
            if (typeof periodFence === 'function') await periodFence({ session, plan });
            if (!phase1Execution)
                await require('./apasxoliseisHistoricalPeriodReconstructionService').assertLegacyRestWriteAllowed({
                    scope: { ...plan.scope, ypokatasthma: plan.decision.ypokatasthma },
                    dates: [plan.source.date, plan.target.date], session });
            if (typeof revalidate === 'function') await revalidate(session);
            // A prepared batch is a preview. Revalidating writers always read the
            // actual pair in this callback, including every driver retry.
            const sourceFresh = !dbSession && !revalidate && preloadedRowsById instanceof Map
                ? preloadedRowsById.get(String(plan.source.id))
                : await freshRow(prodhlomenaModel, plan, plan.source, session);
            const source = verifyFresh(sourceFresh, plan.source, 'SOURCE');
            const targetFresh = !dbSession && !revalidate && preloadedRowsById instanceof Map
                ? preloadedRowsById.get(String(plan.target.id))
                : await freshRow(prodhlomenaModel, plan, plan.target, session);
            const target = verifyFresh(targetFresh, plan.target, 'TARGET');
            const sourceResult = await prodhlomenaModel.updateOne(mongoose.trusted(rowFilter(plan, source)), updateDocument(source), { session });
            if (sourceResult.matchedCount !== 1) throw applyError('SOURCE_STALE', 409);
            const targetResult = await prodhlomenaModel.updateOne(mongoose.trusted(rowFilter(plan, target)), updateDocument(target), { session });
            if (targetResult.matchedCount !== 1) throw applyError('TARGET_STALE', 409);
            const timestamp = now();
            await auditModel.create([auditRecord(plan, plan.source, timestamp)], { session });
            await auditModel.create([auditRecord(plan, plan.target, timestamp)], { session });
            [execution] = await executionModel.create([executionRecord(plan, timestamp)], { session });
            await afterApply?.({ session, plan });
            return execution;
        };
        if (dbSession) await write();
        else if (transactionRunner) await transactionRunner({ session, work: write });
        else await session.withTransaction(write);
        return execution;
    } finally { if (!dbSession) await session.endSession(); }
}

module.exports = { AUDIT_REASON, defaultCapabilityProbe, rowFilter, updateDocument, auditRecord, executionRecord, writeWeeklyRepoTransferAtomically };
