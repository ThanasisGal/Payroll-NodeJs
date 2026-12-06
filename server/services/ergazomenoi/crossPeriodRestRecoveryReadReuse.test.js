'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCrossPeriodRestReassessmentExecutionStore: create } = require('./crossPeriodRestReassessmentExecutionStore');
const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000', period_start: new Date('2026-06-01'), period_end: new Date('2026-06-30') };
const key = JSON.stringify([scope.period_start.toISOString(), scope.period_end.toISOString()]);
for (const finalValid of [true, false]) test(`recovery shares successful final proof; finalValid=${finalValid}`, async () => {
    const record = { _id: 'execution', ...scope, phase1: 'COMMITTED', state: 'COMPLETE', request_id: 'request-0001',
        approval_fingerprint: 'approval', periods: [{ key, status: 'COMPLETE' }], evidence: [
            { kind: 'PERIOD', periodKey: key, calculationId: 'calc' },
            { kind: 'CHUNK', parentId: 'execution', periodKey: key, calculationId: 'calc', chunkId: 'ownership:release' }] };
    const session = { inTransaction: () => true, withTransaction: async work => work(), endSession: async () => {} };
    const model = { findOne: () => ({ session() { return this; }, lean: async () => structuredClone(record) }),
        db: { startSession: async () => session } };
    const calls = [];
    const store = create({ model, enabled: true, loadApproval: async () => ({}), verifyEvidence: async args => {
        assert.equal(args.session, session); calls.push(args.final ? 'FINAL' : 'PERIOD');
        return args.final ? finalValid : true;
    } });
    const recorder = await store.createChunkRecorder({ token: { _id: record._id }, scope, calculationId: 'calc',
        periodControlModel: { findOne: () => ({ session() { return this; }, lean: async () => ({}) }) },
        fingerprintResolver: async () => ({}) });
    const result = await recorder.recover();
    assert.deepEqual(calls, finalValid ? ['FINAL'] : ['FINAL', 'PERIOD']);
    assert.equal(result.state, finalValid ? 'COMPLETE' : 'COMMIT_UNKNOWN');
    assert.equal(result.periodVerified, true);
});
