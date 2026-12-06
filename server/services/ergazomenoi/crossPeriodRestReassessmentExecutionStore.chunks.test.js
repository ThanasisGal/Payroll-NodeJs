'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { fixture, session, fp } = require('./crossPeriodRestReassessmentExecutionStore.test');
async function setup() {
    const f = fixture(), s = f.store(), c = await s.claim(f.p);
    let t = await s.commitPhase1(c.token, f.evidence, session);
    t = await s.beginPeriod(t, c.record.periods[0].key, session);
    const scope = f.p.periods[0].scope, calc = 'calc-chunk-1';
    const control = { status: 'OPEN', active_calculation_id: calc, write_fence_version: 2,
        last_historical_reconstruction_request_id: require('./crossPeriodRestReassessmentCoordinator').childRequestId(f.p.requestId, scope) };
    let business = 0;
    const periodControlModel = { findOne() { return { session(actual) { assert.equal(actual, session); return this; }, lean: async () => control }; } };
    const rec = await s.createChunkRecorder({ token: t, scope, calculationId: calc, periodControlModel,
        fingerprintResolver: async ({ session: actual }) => { assert.equal(actual, session); return { result: (business ? 'b' : 'a').repeat(64) }; } });
    const runTransaction = async work => {
        const snapshot = structuredClone(f.rows[t._id]), before = business;
        try { return await work({ session }); } catch (error) { f.rows[t._id] = snapshot; business = before; throw error; }
    };
    const options = { chunkId: 'daily:0', planFingerprint: 'd'.repeat(64), calculationId: calc, runTransaction,
        work: async ({ session: actual }) => { assert.equal(actual, session); business++; return { modifiedCount: 1 }; } };
    return { f, s, t, rec, control, options, business: () => business };
}
test('chunk same-session business result and durable compact receipt', async () => { const x = await setup(); await x.rec.run(x.options);
    const r = await x.s.read(x.t._id), e = r.evidence.at(-1); assert.equal(x.business(), 1); assert.equal(e.kind, 'CHUNK'); assert.equal(e.fenceVersion, 2); assert.equal(e.parentId, r._id); });
test('chunk receipt failure rolls back synthetic business transaction', async () => { const x = await setup(); const original = x.f.model.findOneAndUpdate;
    x.f.model.findOneAndUpdate = async (q, u, o) => { if (u.$push) throw new Error('receipt failed'); return original(q, u, o); };
    await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 0); });
for (const status of ['FINALIZED', 'LOCKED']) test(`chunk protects ${status}`, async () => { const x = await setup(); x.control.status = status;
    await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 0); });
test('chunk protects frozen snapshot separately', async () => { const x = await setup(); x.control.frozen_snapshot_id = 'snapshot'; await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 0); });
test('chunk old parent executor cannot invoke writer', async () => { const x = await setup(); x.f.rows[x.t._id].owner_epoch++;
    await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 0); });
test('chunk lost calculation ownership cannot invoke writer', async () => { const x = await setup(); x.control.active_calculation_id = 'new-calc';
    await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 0); });
test('chunk duplicate cannot write again', async () => { const x = await setup(); await x.rec.run(x.options); await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 1); });
test('chunk prior commitment survives next transaction failure', async () => { const x = await setup(); await x.rec.run(x.options);
    await assert.rejects(x.rec.run({ ...x.options, chunkId: 'daily:1', work: async () => { throw new Error('next failed'); } }));
    assert.equal(x.business(), 1); assert.equal((await x.s.read(x.t._id)).evidence.filter(e => e.kind === 'CHUNK').length, 1); });
test('chunk lost response freezes recorder and never repeats business write', async () => { const x = await setup();
    await assert.rejects(x.rec.run({ ...x.options, runTransaction: async w => { await x.options.runTransaction(w); throw new Error('UnknownTransactionCommitResult'); } }));
    await assert.rejects(x.rec.run(x.options)); assert.equal(x.business(), 1); });
test('chunk scope and calculation mismatches rejected', async () => { const x = await setup();
    assert.throws(() => x.rec.assertScope({ ...x.f.p.periods[0].scope, company_kod: 'other' }, 'request'));
    await assert.rejects(x.rec.run({ ...x.options, calculationId: 'other' })); assert.equal(x.business(), 0); });
