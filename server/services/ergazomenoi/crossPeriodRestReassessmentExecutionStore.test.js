'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCrossPeriodRestReassessmentExecutionStore: create, normalize, COLLECTION } = require('./crossPeriodRestReassessmentExecutionStore');
const Model = require('../../models/crossPeriodRestReassessmentExecution');
const fp = { source: 'a'.repeat(64), dependency: 'b'.repeat(64) };
const session = { inTransaction: () => true };
function plan(requestId = 'approval-0001', action = 'CLASSIFY') {
    const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000' };
    return { scope, requestId, action, commandIdentity: 'c'.repeat(64), employeeId: 'employee-1',
        confirmed: true, reason: 'Συνθετική έγκριση', actor: { id: 'user-1', role: 'HR', authorization: 'approval-privilege-v1' },
        confirmedAt: '2026-12-01', weekStart: '2026-09-28', weekEnd: '2026-10-04', dates: ['2026-09-29'],
        periods: [9, 10].map(m => ({ scope: { ...scope, period_start: `2026-${String(m).padStart(2, '0')}-01`,
            period_end: `2026-${String(m).padStart(2, '0')}-${m === 9 ? 30 : 31}` }, version: 1, fingerprints: fp })) };
}
// Synthetic atomic model ONLY. No MongoDB, network, transaction simulation or process proof.
function fixture(p = plan()) {
    const rows = Object.create(null);
    const copy = v => v == null ? v : structuredClone(v);
    const model = { collection: { name: COLLECTION }, db: { db: { listCollections: () => ({ toArray: async () => [{ name: COLLECTION }] }) } },
        async create([doc]) { if (rows[doc._id]) throw Object.assign(new Error('duplicate'), { code: 11000 });
            rows[doc._id] = copy(doc); return [copy(doc)]; },
        findOne(filter) { return { session() { return this; }, async lean() { return copy(rows[filter._id] || null); } }; },
        async findOneAndUpdate(filter, update) {
            const r = rows[filter._id];
            if (!r || Object.entries(filter).some(([k, v]) => r[k] !== v)) return null;
            Object.assign(r, copy(update.$set));
            for (const [k, v] of Object.entries(update.$inc || {})) r[k] += v;
            if (update.$push) r.evidence.push(copy(update.$push.evidence));
            return copy(r);
        } };
    let verified = true;
    const store = () => create({ model, enabled: true, loadApproval: async () => p, verifyEvidence: async () => verified });
    const command = { scope: p.scope, requestId: p.requestId, commandIdentity: p.commandIdentity };
    const evidence = { auditIds: ['audit-1'], before: fp, after: { source: 'd'.repeat(64) }, referenceId: p.requestId };
    return { model, rows, store, p, command, evidence, unverify() { verified = false; } };
}
test('1 initial atomic claim', async () => { const f = fixture(); const c = await f.store().claim(f.p); assert.equal(c.acquired, true); assert.equal(c.record.state, 'APPROVED_NOT_SAVED'); });
test('2 same approval replay never invokes callback twice', async () => { const f = fixture(); let calls = 0;
    await f.store().runOnce(f.command, async () => { calls++; }); await f.store().runOnce(f.command, async () => { calls++; }); assert.equal(calls, 1); });
test('3 competing independent adapter instances: synthetic shared atomic storage', async () => { const f = fixture();
    const c = await Promise.all([f.store().claim(f.p), f.store().claim(f.p)]); assert.equal(c.filter(x => x.acquired).length, 1); });
test('4 same identity different content rejected', async () => { const f = fixture(); await f.store().claim(f.p);
    await assert.rejects(f.store().claim({ ...f.p, reason: 'Άλλη αιτιολογία' }), { code: 'EXECUTION_IDENTITY_CONFLICT' }); });
test('5 companies isolated and command scope mismatch rejected', async () => { const f = fixture();
    const other = plan(); other.scope.company_kod = 'OTHER'; other.periods.forEach(p => { p.scope.company_kod = 'OTHER'; });
    assert.notEqual(normalize(f.p)._id, normalize(other)._id);
    await assert.rejects(f.store().runOnce({ ...f.command, scope: other.scope }, async () => {}), { code: 'EXECUTION_IDENTITY_CONFLICT' }); });
test('6 illegal transition rejected', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    await assert.rejects(s.beginPeriod(c.token, c.record.periods[0].key, session), { code: 'EXECUTION_TRANSITION_REJECTED' }); });
test('7 stale executor rejected after epoch/owner changes', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    f.rows[c.token._id].owner_epoch++; f.rows[c.token._id].owner_id = 'another-owner';
    await assert.rejects(s.fence(c.token, session), { code: 'EXECUTION_OWNERSHIP_LOST' }); });
test('8 new adapter after synthetic restart recovers persisted phase1 without callback', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    await s.commitPhase1(c.token, f.evidence, session); let calls = 0;
    const r = await f.store().runOnce(f.command, async () => { calls++; }); assert.equal(calls, 0); assert.equal(r.outcome, 'COMMIT_UNKNOWN');
    assert.equal((await f.store().read(c.token._id)).phase1, 'COMMITTED'); });
test('9 ambiguous insert acknowledgement never starts callback', async () => { const f = fixture(), original = f.model.create;
    f.model.create = async docs => { await original(docs); throw new Error('lost acknowledgement'); };
    let calls = 0; const r = await f.store().runOnce(f.command, async () => { calls++; }); assert.equal(calls, 0); assert.equal(r.outcome, 'COMMIT_UNKNOWN'); });
test('10 partial two-period completion retained', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    let t = await s.commitPhase1(c.token, f.evidence, session); const key = c.record.periods[0].key;
    t = await s.beginPeriod(t, key, session);
    t = await s.completePeriod(t, { ...f.evidence, periodKey: key, calculationId: 'calculation-1' }, session);
    const r = await s.read(t._id); assert.equal(r.state, 'PARTIAL'); assert.deepEqual(r.periods.map(p => p.status), ['COMPLETE', 'PENDING']);
    await assert.rejects(s.finalize(t, { outcome: 'SAVED_REASSESSED' }, session), { code: 'EXECUTION_EVIDENCE_UNVERIFIED' }); });
test('11 missing audit proof rejects commit; audit callback failure stops replay', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    f.unverify(); await assert.rejects(s.commitPhase1(c.token, f.evidence, session), { code: 'EXECUTION_EVIDENCE_UNVERIFIED' });
    const g = fixture(); await g.store().runOnce(g.command, async () => ({ auditPending: true }));
    assert.equal((await g.store().read(normalize(g.p)._id)).failure_code, 'AUDIT_FAILED'); });
test('12 classify undo classify use three distinct approvals', async () => { const f = fixture(), s = f.store();
    const c = await Promise.all([s.claim(plan('approval-0001')), s.claim(plan('approval-0002', 'UNDO')), s.claim(plan('approval-0003'))]); assert.equal(c.filter(x => x.acquired).length, 3); });
test('13 autoIndex false and no custom indexes', () => { assert.equal(Model.schema.options.autoIndex, false); assert.deepEqual(Model.schema.indexes(), []); });
test('14 autoCreate false; absent collection blocks first write', async () => { assert.equal(Model.schema.options.autoCreate, false);
    const f = fixture(); f.model.db.db.listCollections = () => ({ toArray: async () => [] });
    await assert.rejects(f.store().claim(f.p), { code: 'EXECUTION_COLLECTION_NOT_PROVISIONED' }); assert.equal(Object.keys(f.rows).length, 0); });
test('15 disabled by default; no automatic activation', async () => { const f = fixture();
    const s = create({ model: f.model, loadApproval: async () => f.p, verifyEvidence: async () => true });
    await assert.rejects(s.claim(f.p), { code: 'EXECUTION_STORE_DISABLED' }); assert.equal(Object.keys(f.rows).length, 0); });
test('transaction and current version mandatory', async () => { const f = fixture(), s = f.store(), c = await s.claim(f.p);
    await assert.rejects(s.commitPhase1(c.token, f.evidence), { code: 'EXECUTION_TRANSACTION_REQUIRED' });
    await s.fence(c.token, session); await assert.rejects(s.fence(c.token, session), { code: 'EXECUTION_OWNERSHIP_LOST' }); });
module.exports = { fixture, plan, session, fp };
