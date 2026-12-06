'use strict';

const { createHash } = require('node:crypto');
const operationTiming = require('../../utils/operationTiming');
const { createEmploymentPeriodCalculationService } = require('./employmentPeriodCalculationService');

const OUTCOMES = Object.freeze({
    NOT_SAVED: 'NOT_SAVED', NOT_REQUIRED: 'SAVED_NO_REASSESSMENT',
    COMPLETE: 'SAVED_REASSESSED', PENDING: 'SAVED_REASSESSMENT_PENDING',
    PARTIAL: 'SAVED_PARTIALLY_REASSESSED', UNKNOWN: 'COMMIT_UNKNOWN'
});
const fail = code => { throw Object.assign(new Error(code), { code }); };
const primaryFailure = error => ({
    code: error?.message === 'Cannot call `create()` with a session and multiple documents unless `ordered: true` is set'
        ? 'AUDIT_CREATE_ORDER_REQUIRED' : /^[A-Z][A-Z0-9_]{0,79}$/.test(error?.code || '') ? error.code : 'COORDINATOR_FAILED',
    type: ['Error', 'TypeError', 'RangeError', 'MongooseError', 'ValidationError', 'MongoServerError'].includes(error?.name) ? error.name : 'Error',
    fingerprint: createHash('sha256').update(String(error?.name || 'Error') + ':' + String(error?.message || '')).digest('hex')
});
const key = scope => JSON.stringify(['team', 'company_kod', 'ypokatasthma', 'period_start', 'period_end']
    .map(field => scope[field] instanceof Date ? scope[field].toISOString() : scope[field]));
const childRequestId = (requestId, scope) => `rest-reassess:${createHash('sha256').update(requestId + key(scope)).digest('hex')}`;

// Deliberately disconnected. No RAM fallback or default persistence adapter.
// runOnce MUST durably claim before invoking its callback, bind command identity,
// serialize across processes, retain terminal results and never rerun an uncertain
// callback after restart. A busy/uncertain claim must be returned as COMMIT_UNKNOWN.
// audit MUST durably append; its failure stops all subsequent business writes.
function createCrossPeriodRestReassessmentCoordinator(deps) {
    const original = deps;
    deps = { ...original };
    for (const name of ['prepareApproval', 'readBefore', 'readAfter', 'assertExplainedChanges',
        'resolveActionCommit', 'authorizeReassessment', 'buildCalculationArguments',
        'verifyPeriod', 'verifyFinal', 'audit', 'applyAction']) {
        if (typeof original[name] === 'function') deps[name] = (...args) =>
            operationTiming.measure(name, () => original[name](...args));
    }

    if (original.executionStore) {
        deps.executionStore = Object.create(original.executionStore);
        for (const name of ['runOnce', 'applyClassification', 'applyUndo', 'applyTransfer']) {
            if (typeof original.executionStore[name] === 'function') deps.executionStore[name] = (...args) =>
                operationTiming.measure(name, () => original.executionStore[name](...args));
        }
    }
    const required = ['prepareApproval' , 'readBefore', 'resolveActionCommit',
        'readAfter', 'assertExplainedChanges', 'authorizeReassessment', 'buildCalculationArguments',
        'verifyPeriod', 'verifyFinal', 'audit'];
    for (const name of required) if (typeof deps[name] !== 'function') fail('COORDINATOR_ADAPTER_MISSING');
    if (typeof deps.executionStore?.runOnce !== 'function') fail('DURABLE_EXECUTION_STORE_REQUIRED');
    if (typeof deps.applyAction !== 'function' && !['Classification', 'BulkClassification', 'Undo', 'Transfer'].some(name =>
        typeof deps[`build${name}Arguments`] === 'function' && typeof deps.executionStore[`apply${name}`] === 'function')) fail('COORDINATOR_ADAPTER_MISSING');
    const calculate = createEmploymentPeriodCalculationService(deps.calculationDependencies);
    const coordinate = async function coordinate({ input, actorSession }) {
        // This adapter resolves persisted preview/approval against the actual actor;
        // input is never itself used as a trusted plan or calculation scope.
        const plan = await deps.prepareApproval({ input, actorSession });
        if (!plan?.confirmed || !plan.reason?.trim() || !plan.employeeId ||
            !['CLASSIFY', 'UNDO', 'TRANSFER'].includes(plan.action) ||
            !/^[A-Za-z0-9][A-Za-z0-9:._-]{7,99}$/.test(plan.requestId || '') ||
            !/^[a-f0-9]{64}$/.test(plan.commandIdentity || '') || !Array.isArray(plan.periods) ||
            !plan.scope?.team || !plan.scope.company_kod || !plan.scope.ypokatasthma) fail('INVALID_APPROVED_PLAN');
        const ids = plan.periods.map(p => key(p.scope));
        if (new Set(ids).size !== ids.length || plan.periods.some(p =>
            ['team', 'company_kod', 'ypokatasthma'].some(f => p.scope[f] !== plan.scope[f]))) fail('APPROVAL_SCOPE_MISMATCH');
        return deps.executionStore.runOnce({ scope: plan.scope, requestId: plan.requestId,
            commandIdentity: plan.commandIdentity }, async (executionToken, recovery) => {
            const envelope = { plan, actorSession, executionToken };
            let saved = recovery?.phase1 === 'COMMITTED';
            let requiredIds = [];
            const completed = (recovery?.periods || []).filter(p=>p.status==='COMPLETE').map(p=>key(plan.periods.find(v=>JSON.stringify([new Date(v.scope.period_start).toISOString(),new Date(v.scope.period_end).toISOString()])===p.key).scope)), calculations = [];
            let recoveryFingerprints = [];
            const result = (outcome, error) => ({ outcome, actionSaved: saved,
                completedPeriods: [...completed], calculations: [...calculations],
                pendingPeriods: requiredIds.filter(id => !completed.includes(id)), recoveryFingerprints,
                ...(error ? { code: primaryFailure(error).code, primaryError: primaryFailure(error) } : {}) });
            try {
                let before, after;
                if (!recovery) {
                before = await deps.readBefore(envelope); // fresh MongoDB, no presentation cache
                if (!before?.permissions || !before.actionAllowed || !before.previewMatches ||
                    before.periods.length !== ids.length) fail('PRECONDITIONS_CHANGED');
                for (const p of before.periods) {
                    if (!ids.includes(key(p.scope)) || p.status !== 'OPEN' || p.frozen || p.finalized ||
                        !p.permissions || !p.fingerprints || p.version == null) fail('PERIOD_PROTECTED');
                }
                await deps.audit({ ...envelope, phase: 'BEFORE', before });
                try {
                    saved = null;
                    const family = plan.bulkItems ? 'BulkClassification' :
                        { CLASSIFY: 'Classification', UNDO: 'Undo', TRANSFER: 'Transfer' }[plan.action];
                    const commit = typeof deps.applyAction === 'function' ? await deps.applyAction({ ...envelope, before }) :
                        await deps.executionStore[`apply${family}`]({ ...await deps[`build${family}Arguments`]({ ...envelope, before }), ...envelope });
                    if (commit?.saved !== true) fail('ACTION_COMMIT_UNCONFIRMED');
                    saved = true;
                } catch (error) {
                    // Even an exception can follow a successful/unknown MongoDB commit.
                    const actual = await deps.resolveActionCommit({ ...envelope, error });
                    saved = actual?.saved === true ? true : actual?.saved === false ? false : null;
                    if (saved !== true) throw error;
                }
                after = await deps.readAfter({ ...envelope, before });
                if (!after?.actionSaved || !after.permissions) fail('POST_COMMIT_VERIFICATION_FAILED');
                await deps.assertExplainedChanges({ ...envelope, before, after });
                if (!Array.isArray(after.affectedPeriods) || after.affectedPeriods.some(p => !ids.includes(key(p.scope))))
                    fail('UNAPPROVED_AFFECTED_PERIOD');
                requiredIds = after.affectedPeriods.filter(p => p.needsReassessment).map(p => key(p.scope));
                await deps.audit({ ...envelope, phase: 'ACTION_COMMITTED', before, after });
                } else {
                    after = await deps.readAfter(envelope);
                    before = {periods:plan.periods.map(p=>({...p,current:true,reconstructed:p.reconstructed!==false}))};
                    after.affectedPeriods = after.affectedPeriods.map(p=>({...p,needsReassessment:
                        !['COMPLETE','NOT_REQUIRED'].includes(recovery.periods.find(v=>v.key===JSON.stringify([new Date(p.scope.period_start).toISOString(),new Date(p.scope.period_end).toISOString()]))?.status)}));
                    requiredIds=after.affectedPeriods.filter(p=>p.needsReassessment).map(p=>key(p.scope));
                }
                recoveryFingerprints=after.affectedPeriods.map(p=>({key:JSON.stringify([new Date(p.scope.period_start).toISOString(),new Date(p.scope.period_end).toISOString()]),fingerprints:p.fingerprints}));
                for (const period of [...after.affectedPeriods].sort((a, b) => key(a.scope).localeCompare(key(b.scope)))) {
                    if (!period.needsReassessment) continue;
                    const previous = before.periods.find(p => key(p.scope) === key(period.scope));
                    if (!previous?.current || !previous.reconstructed) fail('PREEXISTING_STALE_PERIOD');
                    if (period.status !== 'OPEN' || period.frozen || period.finalized || !period.permissions)
                        fail('PERIOD_PROTECTED');
                    const requestId = childRequestId(plan.requestId, period.scope);
                    // Adapter MUST re-read and fence the exact before/after tokens in
                    // the authorization transaction; checks here alone cannot prevent races.
                    await deps.authorizeReassessment({ ...envelope, before, after, period, requestId });
                    const args = await deps.buildCalculationArguments({ ...envelope, period, requestId });
                    if (args.actorSession !== actorSession || args.input?.historical_reconstruction_request_id !== requestId)
                        fail('CALCULATION_AUTHORIZATION_MISMATCH');
                    if (args.accessScope?.effectiveTeam !== period.scope.team || args.accessScope?.companyId !== period.scope.company_kod ||
                        args.accessScope?.ypokatasthma !== period.scope.ypokatasthma) fail('CALCULATION_SCOPE_MISMATCH');
                    const resolveScope = args.resolvePeriodScope;
                    args.resolvePeriodScope = async branch => {
                        const actual = await resolveScope(branch);
                        if (key(actual) !== key(period.scope)) fail('CALCULATION_SCOPE_MISMATCH');
                        return actual;
                    };
                    const calculation = await operationTiming.measure('reassessment', () => calculate(args));
                    calculations.push({ period: key(period.scope), statusCode: calculation.statusCode,
                        success: calculation.result?.success === true });
                    // A failed full calculation may already have committed chunks.
                    if (calculation.result?.success !== true) fail(calculation.result?.code || 'REASSESSMENT_FAILED');
                    if (await deps.verifyPeriod({ ...envelope, period, requestId, calculation }) !== true)
                        fail('PERIOD_FINAL_VERIFICATION_FAILED');
                    completed.push(key(period.scope));
                    await deps.audit({ ...envelope, phase: 'PERIOD_VERIFIED', period, requestId, calculation });
                }
                if (await deps.verifyFinal({ ...envelope, before, after, completed }) !== true)
                    fail('FINAL_VERIFICATION_FAILED');
                await deps.audit({ ...envelope, phase: 'COMPLETE', before, after, completed });
                return result(completed.length ? OUTCOMES.COMPLETE : OUTCOMES.NOT_REQUIRED);
            } catch (error) {
                const outcome = saved === true ? (completed.length ? OUTCOMES.PARTIAL : OUTCOMES.PENDING)
                    : saved === false ? OUTCOMES.NOT_SAVED : OUTCOMES.UNKNOWN;
                try { await deps.audit({ ...envelope, phase: 'STOPPED', outcome, completed, calculations,
                    errorCode: primaryFailure(error).code }); }
                catch { return { ...result(outcome, error), auditPending: true }; }
                return result(outcome, error);
            }
        });
    };
    return args => operationTiming.run(() => coordinate(args));
}

module.exports = { createCrossPeriodRestReassessmentCoordinator, OUTCOMES, childRequestId };
