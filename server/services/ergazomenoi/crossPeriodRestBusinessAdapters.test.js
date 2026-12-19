 'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const mongoose = require('mongoose'); mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw new Error('REAL_DB_FORBIDDEN'); };
const { createCrossPeriodRestBusinessAdapters: create } = require('./crossPeriodRestBusinessAdapters');
const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000' };
const actorSession = { userId: '507f191e810c19729de860ea', userName: 'HR', userRole: 'HR', userStatus: 'A', userTeam: 'T', companyInUse: 'C' };
const q = v => ({ session() { return this; }, lean: async () => v });
function fixture(customControls, customResolver, employee = { findOne: () => q({}) }) {
 const controls = customControls || [9,10].map(m => ({ period_start: new Date(`2026-${m === 9 ? '09' : '10'}-01`), period_end: new Date(`2026-${m === 9 ? '09-30' : '10-31'}`), version: 1, status: 'OPEN' }));
 return create({ models: { daily: { find: () => q([]) }, privileges: { findOne: () => q({ privileges: { read: true } }) }, employee, period: { find: () => q(controls) } },
  loadStage3Context: async () => { throw new Error('UNEXPECTED_CONTEXT_READ'); }, writerBuilders: Object.fromEntries(['Classification','Undo','Transfer'].map(k => [k,async () => ({})])),
  readTransaction: work => work({ inTransaction: () => true }), fingerprintResolver: customResolver || (async () => ({ source_fingerprint: 'a'.repeat(64), dependency_fingerprint: 'b'.repeat(64), holiday_dependency_fingerprint: 'c'.repeat(64), result_fingerprint: 'd'.repeat(64) })), coordinatorDependencies: { executionStore: { read: async () => ({ phase1: 'COMMITTED' }) } } });
}
test('affected periods include natural September and October dependency from actual controls', async () => {
 const a = fixture(), periods = await a.affected({ scope, dates: ['2026-09-29'], session: {} }); assert.equal(periods.length, 2);
});
test('real authorization rejects cross-company and accepts scoped form privilege', async () => {
 const a = fixture(), plan = { scope, employeeId: 'employee', actor: { id: actorSession.userId, role: 'HR' } };
 assert.equal(await a.authorize({ plan, actorSession, session: {} }), true);
 assert.equal(await a.authorize({ plan: { ...plan, scope: { ...scope, company_kod: 'OTHER' } }, actorSession, session: {} }), false);
});
test('bulk authorization queries each unique employee in scope and rejects missing membership', async () => {
 const session = {}, ids = ['507f191e810c19729de860ea', '507f191e810c19729de860eb'];
 const plan = { scope, actor: { id: actorSession.userId, role: 'HR' },
  bulkItems: [...ids, ids[0]].map(employee_id => ({ employee_id })) };
 let found = ids, calls = 0;
 const employee = { find(filter) {
  calls++;
  assert.deepEqual(filter, { ...scope, _id: mongoose.trusted({ $in: ids }) });
  return { select(fields) { assert.equal(fields, '_id'); return this; },
   session(value) { assert.equal(value, session); return this; },
   lean: async () => found.map(id => ({ _id: new mongoose.Types.ObjectId(id) })) };
 } };
 const a = fixture(undefined, undefined, employee);
 assert.equal(await a.authorize({ plan, actorSession, session }), true);
 assert.equal(calls, 1);
 found = ids.slice(1);
 assert.equal(await a.authorize({ plan, actorSession, session }), false);
 assert.equal(calls, 2);
});
test('approval rejects missing explicit confirmation before context reads', async () => {
 await assert.rejects(fixture().prepareApproval({ input: { action: 'UNDO', confirmed: false, periods: [{}] }, actorSession }), { code: 'INVALID_APPROVED_PLAN' });
});
test('dependency comparison fails closed without exact action change evidence', async () => {
 await assert.rejects(fixture().assertExplainedChanges({ plan: {}, before: {}, after: {} }), { code: 'ACTION_CHANGES_UNVERIFIED' });
});

for (const action of ['CLASSIFY', 'UNDO', 'TRANSFER']) test(`shared adapters prove exact ${action} changes and reject independent changes`, () => {
 const a = fixture(), old = { _id: 'day', note: 'keep', repo_apologistika: false }, other = { _id: 'other', note: 'keep' };
 const before = { readAt: 1, dailyRows: [old,other], expectedChanges: [{ id: 'day', set: { repo_apologistika: true }, unset: [] }] };
 const after = { readAt: 3, dailyRows: [{ ...old, repo_apologistika: true },other] };
 assert.equal(a.exactChanges({ before, after }),true);
 assert.equal(a.exactChanges({ before, after: { ...after,dailyRows: [after.dailyRows[0],{ ...other,note:'third party' }] } }),false);
 assert.equal(a.exactChanges({ before, after: { ...after,dailyRows: [{ ...after.dailyRows[0],note:'third party' },other] } }),false);
});
const live = { source_fingerprint:'a'.repeat(64),dependency_fingerprint:'b'.repeat(64),holiday_dependency_fingerprint:'c'.repeat(64),result_fingerprint:'d'.repeat(64) };
function reconstructed(month, mismatch=false) {
 return { ...scope,period_start:new Date(`2026-${month}-01`),period_end:new Date(`2026-${month}-${month==='09'?'30':'31'}`),version:1,status:'OPEN',historical_reconstruction_status:'COMPLETED',historical_source_fingerprint:mismatch?'0'.repeat(64):live.source_fingerprint,historical_result_fingerprint:mismatch?'1'.repeat(64):live.result_fingerprint,historical_dependency_fingerprint:live.dependency_fingerprint,historical_holiday_dependency_fingerprint:live.holiday_dependency_fingerprint };
}
test('validity CURRENT permits pre-existing source/result difference without changing the live baseline',async()=>{
 const a=fixture([reconstructed('09',true)]),periods=await a.affected({scope,dates:['2026-09-29'],session:{}});
 assert.equal(periods[0].current,true);assert.notDeepEqual(periods[0].fingerprints,periods[0].historicalFingerprints);a.assertActionPeriodsReady(periods,['2026-09-29']);
 const after=await a.readAfter({plan:{scope,dates:['2026-09-29'],employeeId:'employee',actor:{id:actorSession.userId,role:'HR'}},actorSession,executionToken:{}});assert.equal(after.affectedPeriods[0].needsReassessment,false);
});
test('dependency change from approved rest action requires only the affected reconstructed dependency period',async()=>{
 let changed=false;
 const a=fixture([reconstructed('09',true),reconstructed('10')],async({scope:s})=>({...live,dependency_fingerprint:changed&&s.period_start.getUTCMonth()===9?'e'.repeat(64):live.dependency_fingerprint}));
 const periods=await a.affected({scope,dates:['2026-09-29'],session:{}});a.assertActionPeriodsReady(periods,['2026-09-29']);changed=true;
 const after=await a.readAfter({plan:{scope,dates:['2026-09-29'],employeeId:'employee',actor:{id:actorSession.userId,role:'HR'}},actorSession,executionToken:{}});
 assert.deepEqual(after.affectedPeriods.map(p=>p.needsReassessment),[false,true]);
 const row={_id:'day',repo_apologistika:false};const before={periods,dailyRows:[row],expectedChanges:[{id:'day',set:{repo_apologistika:true},unset:[]}],readAt:1};
 const actual={...after,dailyRows:[{...row,repo_apologistika:true}],readAt:2};
 await a.assertExplainedChanges({plan:{dates:['2026-09-29']},before,after:actual});
 actual.dailyRows.push({_id:'third-party'});await assert.rejects(a.assertExplainedChanges({plan:{dates:['2026-09-29']},before,after:actual}),{code:'ACTION_CHANGES_UNVERIFIED'});
});
test('preflight rejects genuinely stale or incompatible reassessment baseline before phase 1',async()=>{
 const a=fixture([reconstructed('09'),reconstructed('10',true)]),periods=await a.affected({scope,dates:['2026-09-29'],session:{}});
 assert.throws(()=>a.assertActionPeriodsReady(periods,['2026-09-29']),{code:'REASSESSMENT_BASELINE_INCONSISTENT'});
 await assert.rejects(a.readBefore({plan:{scope,dates:['2026-09-29'],periods,employeeId:'employee',actor:{id:actorSession.userId,role:'HR'}},actorSession}),{code:'REASSESSMENT_BASELINE_INCONSISTENT'});
 periods[1].current=false;assert.throws(()=>a.assertActionPeriodsReady(periods,['2026-09-29']),{code:'PREEXISTING_STALE_PERIOD'});
 periods[1].current=true;periods[1].status='FINALIZED';assert.throws(()=>a.assertActionPeriodsReady(periods,['2026-09-29']),{code:'PERIOD_PROTECTED'});
});
