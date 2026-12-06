'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { fixture } = require('./crossPeriodRestReassessmentExecutionStore.test');
const { createCrossPeriodRestReassessmentExecutionStore: create } = require('./crossPeriodRestReassessmentExecutionStore');
const { completeHistoricalReconstruction } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { releasePeriodCalculationOwnership } = require('./apasxoliseisPeriodControlService');
async function setup(mode = '') {
    const f = fixture(), seed = f.store(), c = await seed.claim(f.p), syntheticSession = { inTransaction: () => true };
    let t = await seed.commitPhase1(c.token, f.evidence, syntheticSession);
    t = await seed.beginPeriod(t, c.record.periods[0].key, syntheticSession);
    const scope = f.p.periods[0].scope, calc = 'completion-calc-0001';
    const reference = require('./crossPeriodRestReassessmentCoordinator').childRequestId(f.p.requestId, scope);
    let control = { ...scope, status: 'OPEN', active_calculation_id: calc, version: 5, write_fence_version: 4,
        historical_reconstruction_status: 'AUTHORIZED', historical_reconstruction_version: 1,
        historical_reconstruction_pending_version: 2, last_historical_reconstruction_request_id: reference,
        historical_reconstruction_pending_by_user_id: f.p.actor.id, historical_reconstruction_pending_by_user_role: 'HR',
        historical_reconstruction_pending_by_user_name: 'Synthetic HR', historical_reconstruction_pending_reason: f.p.reason };
    const audits = [], times = [];
    const matches = (object, filter) => Object.entries(filter).every(([k, v]) => {
        const actual = k.split('.').reduce((o, key) => o?.[key], object);
        return v instanceof Date ? +new Date(actual) === +v : actual === v;
    });
    const periodModel = { findOne(filter) { return { session(s) { assert.equal(s, session); return this; }, lean: async () => matches(control, filter) ? structuredClone(control) : null }; },
        async findOneAndUpdate(filter, update, options) {
            assert.equal(options.session, session); if (!matches(control, filter)) return null;
            Object.assign(control, update.$set); for (const [k, v] of Object.entries(update.$inc || {})) control[k] = (control[k] || 0) + v;
            return structuredClone(control);
        } };
    const lifecycle = { async create(docs, options) { assert.equal(options.session, session);
        if (mode === 'audit') throw new Error('audit failed');
        audits.push(...docs.map((d, i) => ({ ...d, _id: `audit-${i}` }))); return docs; },
        findOne(filter) { return { session(s) { assert.equal(s, session); return this; }, lean: async () => audits.find(a => matches(a, filter)) || null }; } };
    const session = { inTransaction: () => true, async endSession() {}, async withTransaction(work) {
        const before = structuredClone({ control, audits, row: f.rows[t._id] });
        try { times.push('transaction'); await work(); }
        catch (error) { control = before.control; audits.splice(0, audits.length, ...before.audits); f.rows[t._id] = before.row; throw error; }
    } };
    f.model.db.startSession = async () => session;
    const fingerprints = { source_fingerprint: 'd'.repeat(64), dependency_fingerprint: 'e'.repeat(64),
        holiday_dependency_fingerprint: 'f'.repeat(64), result_fingerprint: 'a'.repeat(64) };
    const verify = async ({ record, evidence, final }) => {
        if (final) return control.active_calculation_id === '' && control.last_successful_calculation_id === calc &&
            record.evidence.some(e => e.chunkId === 'ownership:release');
        return evidence?.kind === 'PERIOD' && evidence.calculationId === calc && evidence.referenceId === reference &&
            evidence.auditIds.length === 2 && audits.length === 2 && control.historical_reconstruction_status === 'COMPLETED' &&
            evidence.after.result === control.historical_result_fingerprint;
    };
    const store = create({ model: f.model, enabled: true, loadApproval: async () => f.p, verifyEvidence: verify });
    const config = { token: t, scope, calculationId: calc, periodControlModel: periodModel,
        lifecycleAuditModel: lifecycle, fingerprintResolver: async () => ({ source: fingerprints.source_fingerprint,
            dependency: fingerprints.dependency_fingerprint, holiday: fingerprints.holiday_dependency_fingerprint, result: fingerprints.result_fingerprint }) };
    const rec = await store.createChunkRecorder(config);
    const complete = () => completeHistoricalReconstruction({ scope, calculationId: calc, requestId: reference,
        periodControlModel: periodModel, auditModel: lifecycle, fingerprintResolver: async () => fingerprints, transactionRunner: rec.historicalRunner });
    const release = () => releasePeriodCalculationOwnership({ scope, calculationId: calc, successful: true,
        periodControlModel: periodModel, indexGuard: null, transactionRunner: rec.releaseRunner });
    return { f, t, store, rec, complete, release, audits, control: () => control, times,
        restart: () => store.createChunkRecorder(config),
        loseNextResponse() { const original = session.withTransaction.bind(session);
            session.withTransaction = async work => { session.withTransaction = original; await original(work); throw new Error('UnknownTransactionCommitResult'); }; } };
}
test('D1 actual completion routine and journal share transaction and both real audit references', async () => {
    const x = await setup(); await x.complete(); assert.equal(x.control().historical_reconstruction_status, 'COMPLETED');
    const row = await x.store.read(x.t._id); assert.equal(row.periods[0].status, 'COMPLETE'); assert.equal(row.evidence.find(e => e.kind === 'PERIOD').auditIds.length, 2);
});
test('D1 audit failure rolls back completion and receipts in synthetic transaction', async () => {
    const x = await setup('audit'); await assert.rejects(x.complete()); assert.equal(x.control().historical_reconstruction_status, 'AUTHORIZED');
    assert.equal((await x.store.read(x.t._id)).periods[0].status, 'RUNNING');
});
test('D2 actual release routine and receipt commit together', async () => {
    const x = await setup(); await x.complete(); await x.release(); assert.equal(x.control().active_calculation_id, '');
    assert.equal((await x.store.read(x.t._id)).evidence.at(-1).chunkId, 'ownership:release');
});
test('D2 missing completion proof blocks release and retains owner', async () => {
    const x = await setup(); await assert.rejects(x.release()); assert.equal(x.control().active_calculation_id, 'completion-calc-0001');
});
test('E recovery distinguishes a completed period from an unfinished parent', async () => {
    const x = await setup(); await x.complete(); assert.equal((await x.rec.recover()).state, 'PARTIAL_COMMITTED');
    await x.release(); const recovered = await x.rec.recover(); assert.equal(recovered.state, 'PERIOD_COMPLETE'); assert.equal(recovered.periodVerified, true);
});
test('D1 stale parent executor cannot complete business state', async () => {
    const x = await setup(); x.f.rows[x.t._id].owner_epoch++; await assert.rejects(x.complete()); assert.equal(x.control().historical_reconstruction_status, 'AUTHORIZED');
});
test('E fully completed parent is verified after release and survives new recorder', async () => {
    const x = await setup(); x.f.rows[x.t._id].periods[1].status = 'NOT_REQUIRED';
    await x.complete(); await x.release(); assert.equal((await x.rec.recover()).state, 'COMPLETE');
    assert.equal((await (await x.restart()).recover()).state, 'COMPLETE');
});
test('E lost release response recovers actual committed completion without business replay', async () => {
    const x = await setup(); x.f.rows[x.t._id].periods[1].status = 'NOT_REQUIRED'; await x.complete();
    x.loseNextResponse(); await assert.rejects(x.release());
    const recovered = await (await x.restart()).recover(); assert.equal(recovered.state, 'COMPLETE'); assert.equal(x.audits.length, 2);
});
test('E completion flag without release receipt is never success', async () => {
    const x = await setup(); await x.complete(); x.f.rows[x.t._id].state = 'COMPLETE';
    assert.equal((await x.rec.recover()).state, 'COMMIT_UNKNOWN');
});
test('E acquired ownership without a committed business chunk is in progress', async () => {
    const x = await setup(); assert.equal((await x.rec.recover()).state, 'IN_PROGRESS');
});
test('E unified real verifier completes two periods and recovers lost final response without replay', async () => {
    const { createCrossPeriodRestReassessmentEvidenceVerifier } = require('./crossPeriodRestReassessmentEvidenceVerifier');
    const { childRequestId } = require('./crossPeriodRestReassessmentCoordinator');
    const { runWithPeriodCalculationWriteFence } = require('./apasxoliseisPeriodControlService');
    const { fingerprintRows, SOURCE_FIELDS, DEPENDENCY_FIELDS, RESULT_FIELDS } = require('./apasxoliseisHistoricalPeriodReconstructionService');
    const { createHash } = require('node:crypto');
    const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000' }, inputFingerprint = '1'.repeat(64);
    const periods = [9, 10].map(m => ({ ...scope, period_start: new Date(`2026-${m === 9 ? '09' : '10'}-01`), period_end: new Date(`2026-${m === 9 ? '09-30' : '10-31'}`) }));
    let rows = periods.map((p, i) => ({ _id: `daily-${i}`, ...scope, kodikos: '001', hmeromhnia: new Date(i ? '2026-10-01' : '2026-09-29'),
        repo_apologistika: false, kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_pragmatikhs_ergasias_apologistika: 8 }));
    const facts = p => { const selected = rows.filter(r => +r.hmeromhnia >= +p.period_start && +r.hmeromhnia <= +p.period_end);
        return { source_fingerprint: fingerprintRows(selected, SOURCE_FIELDS), dependency_fingerprint: fingerprintRows(selected, DEPENDENCY_FIELDS),
            holiday_dependency_fingerprint: createHash('sha256').update('synthetic-stored-holiday-calendar').digest('hex'), result_fingerprint: fingerprintRows(selected, RESULT_FIELDS) }; };
    const compact = f => ({ source: f.source_fingerprint, dependency: f.dependency_fingerprint, holiday: f.holiday_dependency_fingerprint, result: f.result_fingerprint });
    const before = periods.map(facts), approval = { scope, requestId: 'unified-approval-0001', commandIdentity: '2'.repeat(64),
        employeeId: 'employee-unified', action: 'CLASSIFY', reason: 'Ενιαία συνθετική επιβεβαίωση', confirmed: true,
        actor: { id: 'user-unified', role: 'HR', authorization: 'approved-synthetic-privilege' }, confirmedAt: '2026-11-01',
        weekStart: '2026-09-28', weekEnd: '2026-10-04', dates: ['2026-09-29'], actionInputFingerprint: inputFingerprint,
        periods: periods.map((p, i) => ({ scope: p, version: 5, fingerprints: compact(before[i]) })) };
    let executions = {}, controls = periods.map(p => ({ ...p, status: 'OPEN', version: 5, write_fence_version: 1,
        active_calculation_id: '', historical_reconstruction_version: 1, historical_reconstruction_status: 'COMPLETED' }));
    let audits = periods.map((p, i) => ({ _id: `baseline-${i}`, ...p, event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE',
        reference_id: `old-${i}`, details: { reconstruction_version: 1, ...before[i] } }));
    let stageAudits = [], writes = 0, auditSequence = 0, loseResponse = false;
    const at = (o, k) => k.split('.').reduce((v, key) => v?.[key], o);
    const equal = (a, b) => a instanceof Date || b instanceof Date ? +new Date(a) === +new Date(b) : a === b;
    const matches = (r, q) => Object.entries(q).every(([k, v]) => equal(at(r, k), v));
    const update = (r, u) => { Object.assign(r, structuredClone(u.$set || {})); for (const [k, n] of Object.entries(u.$inc || {})) r[k] = (r[k] || 0) + n;
        if (u.$push) r.evidence.push(structuredClone(u.$push.evidence)); return structuredClone(r); };
    const session = { inTransaction: () => true, async endSession() {}, async withTransaction(work) {
        const snapshot = structuredClone({ executions, controls, audits, rows, stageAudits });
        try { await work(); } catch (e) { ({ executions, controls, audits, rows, stageAudits } = snapshot); throw e; }
        if (loseResponse) { loseResponse = false; throw new Error('UnknownTransactionCommitResult'); }
    } };
    const model = getRows => ({ findOne(q) { return { session(s) { assert.equal(s, session); return this; },
        lean: async () => structuredClone(getRows().find(r => matches(r, q)) || null) }; },
        async findOneAndUpdate(q, u, options) { assert.equal(options.session, session); const r = getRows().find(r => matches(r, q)); return r ? update(r, u) : null; } });
    const executionModel = { ...model(() => Object.values(executions)), collection: { name: 'Cross_Period_Rest_Reassessment_Executions' },
        db: { db: { listCollections: () => ({ toArray: async () => [{}] }) }, startSession: async () => session },
        async create([doc]) { executions[doc._id] = structuredClone(doc); return [structuredClone(doc)]; } };
    const periodModel = model(() => controls), lifecycle = { ...model(() => audits), async create(documents, options) {
        assert.equal(options.session, session); const created = documents.map(d => ({ ...d, _id: `lifecycle-${++auditSequence}` })); audits.push(...created); return created; } };
    const fingerprintResolver = async ({ scope: p, session: s }) => { assert.equal(s, session); return facts(p); };
    const verifier = createCrossPeriodRestReassessmentEvidenceVerifier({ periodModel, lifecycleAuditModel: lifecycle,
        stage3AuditModel: model(() => stageAudits), employeeModel: model(() => [{ _id: approval.employeeId, ...scope, kodikos: '001' }]),
        dailyModel: model(() => rows), fingerprintResolver,
        readTransaction: async work => { let out; await session.withTransaction(async () => { out = await work(session); }); return out; } });
    const store = create({ model: executionModel, enabled: true, loadApproval: async () => approval, verifyEvidence: verifier });
    const claim = await store.claim(approval); let token = claim.token;
    await session.withTransaction(async () => {
        rows[0].repo_apologistika = true; rows[0].kathgoria_ergasias_apologistika = 'ΑΝ';
        stageAudits.push({ _id: 'stage3-unified', ...scope, request_id: approval.requestId, command_identity: approval.commandIdentity,
            action: 'STAGE3_DAILY_RESOLVED', final_classification: 'REST_REPO', employee_id: approval.employeeId,
            performed_by_user_id: approval.actor.id, performed_by_user_role: approval.actor.role, reason_or_notes: approval.reason,
            week_start: new Date(approval.weekStart), week_end: new Date(approval.weekEnd), decision_date: rows[0].hmeromhnia,
            input_fingerprint: inputFingerprint, new_completion_fingerprint: '3'.repeat(64), period_write_fence_version: 1, prodhlomena_oraria_id: rows[0]._id });
        token = await store.commitPhase1(token, { auditIds: ['stage3-unified'], referenceId: approval.requestId,
            before: { input: inputFingerprint }, after: { completion: '3'.repeat(64) } }, session);
    });
    let lastConfig, lastRecorder;
    for (let i = 0; i < periods.length; i++) {
        const p = periods[i], periodKey = claim.record.periods[i].key, calc = `unified-calculation-${i}`, referenceId = childRequestId(approval.requestId, p);
        await session.withTransaction(async () => { token = await store.beginPeriod(token, periodKey, session); });
        Object.assign(controls[i], { active_calculation_id: calc, historical_reconstruction_status: 'AUTHORIZED',
            historical_reconstruction_pending_version: 2, last_historical_reconstruction_request_id: referenceId,
            historical_reconstruction_pending_by_user_id: approval.actor.id, historical_reconstruction_pending_by_user_role: approval.actor.role,
            historical_reconstruction_pending_by_user_name: 'Synthetic HR', historical_reconstruction_pending_reason: approval.reason });
        lastConfig = { token, scope: p, calculationId: calc, periodControlModel: periodModel, lifecycleAuditModel: lifecycle,
            fingerprintResolver: async options => compact(await fingerprintResolver(options)) };
        lastRecorder = await store.createChunkRecorder(lastConfig); await lastRecorder.ensureBudget(7);
        for (const chunkId of ['daily:0', 'weekly:0', 'weekly:deviations', 'pipeline:complete']) {
            await lastRecorder.run({ chunkId, calculationId: calc, planFingerprint: createHash('sha256').update(chunkId).digest('hex'),
                runTransaction: work => runWithPeriodCalculationWriteFence({ scope: p, calculationId: calc, periodControlModel: periodModel,
                    indexGuard: null, transactionRunner: async workInSession => { let out; await session.withTransaction(async () => { out = await workInSession(session); }); return out; }, work }),
                work: async ({ session: s }) => { assert.equal(s, session); writes++; rows[i].ores_pragmatikhs_ergasias_apologistika += 0.25; return { modifiedCount: 1, matchedCount: 1 }; } });
        }
        await completeHistoricalReconstruction({ scope: p, calculationId: calc, requestId: referenceId, periodControlModel: periodModel,
            auditModel: lifecycle, fingerprintResolver, transactionRunner: lastRecorder.historicalRunner });
        if (i === 1) loseResponse = true;
        const releasing = releasePeriodCalculationOwnership({ scope: p, calculationId: calc, successful: true,
            periodControlModel: periodModel, indexGuard: null, transactionRunner: lastRecorder.releaseRunner });
        if (i === 1) await assert.rejects(releasing, /UnknownTransactionCommitResult/); else await releasing;
        const saved = await store.read(claim.token._id); token = { _id: saved._id, owner_id: saved.owner_id, owner_epoch: saved.owner_epoch, version: saved.version };
    }
    const restarted = await store.createChunkRecorder(lastConfig), recovered = await restarted.recover();
    assert.equal(recovered.state, 'COMPLETE'); assert.equal(writes, 8);
    const saved = await store.read(claim.token._id); assert.equal(saved.state, 'COMPLETE'); assert.equal(saved.periods.length, 2);
    assert.equal(saved.evidence.filter(e => e.kind === 'CHUNK').length, 12);
    assert.equal(await verifier({ record: saved, replay: true }), true);
    const receiptIndex = executions[saved._id].evidence.findIndex(e => e.chunkId === 'pipeline:complete');
    const removed = executions[saved._id].evidence.splice(receiptIndex, 1)[0];
    assert.equal((await restarted.recover()).state, 'COMMIT_UNKNOWN');
    executions[saved._id].evidence.splice(receiptIndex, 0, removed);
    audits.find(a => a.event_type === 'HISTORICAL_RECONSTRUCTION_CALCULATION').details.calculation_id = 'unrelated';
    assert.equal((await restarted.recover()).state, 'COMMIT_UNKNOWN'); assert.equal(writes, 8);
});
