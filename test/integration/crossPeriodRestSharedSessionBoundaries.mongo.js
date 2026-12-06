'use strict';
// Exercise only the changed grouped transaction boundary using the existing real fixture.
const fs = require('node:fs');
const originalRead = fs.readFileSync;
const mode = process.argv[2] || 'success';
if (!['success', 'rollback', 'third-change'].includes(mode)) throw new Error('Invalid boundary test mode');
fs.readFileSync = function(filename, ...options) {
    let source = originalRead.call(this, filename, ...options);
    if (!String(filename).endsWith('/crossPeriodRestCapacity.mongo.js')) return source;
    if (typeof source !== 'string') return source;
    source = source.replace('    const originalUpdate=m.daily.updateOne.bind(m.daily);', `
    let firstCreate, firstApply, applyCount=0, batchBeforeRows;
    const actualCreate=deps.createWeeklyRepoTransferDecision, actualApply=deps.applyWeeklyRepoTransfer;
    deps.createWeeklyRepoTransferDecision=async args=>{firstCreate ||= args;return actualCreate(args);};
    deps.applyWeeklyRepoTransfer=async args=>{
      firstApply ||= args;
      if (!applyCount) batchBeforeRows=await m.daily.find(approved.scope).sort({_id:1}).session(args.dbSession).lean();
      const value=await actualApply(args);
      if (${JSON.stringify(mode)}==='rollback' && ++applyCount===2) throw Object.assign(Error('Injected batch failure'),{code:'TEST_BATCH_ROLLBACK'});
      return value;
    };
    const originalUpdate=m.daily.updateOne.bind(m.daily);`);
    if (mode === 'third-change') {
        source = source.replace('    const originalUpdate=m.daily.updateOne.bind(m.daily);', `
    let injected=false;
    const fenceRunner=deps.runWithPeriodCalculationWriteFence;
    deps.runWithPeriodCalculationWriteFence=async args=>{
      const value=await fenceRunner(args);
      if (!injected && (await m.transfer.countDocuments({execution_status:'APPLIED'}))>=4) {
        injected=true;
        const unrelated=await m.daily.findOne({...approved.scope,kodikos:initial.row.kodikos,hmeromhnia:new Date('2026-06-05')}).lean();
        await m.daily.updateOne({_id:unrelated._id},{$inc:{ores_nyxtas_apologistika:1}});
      }
      return value;
    };
    const originalUpdate=m.daily.updateOne.bind(m.daily);`);
    }
    const marker = '    assert.equal(outcome.result.success, true, JSON.stringify(outcome));';
    if (mode === 'rollback') source = source.replace(marker, `
    assert.equal(outcome.result.success,false);
    assert.equal(await m.decision.countDocuments({}),0);
    assert.equal(await m.transfer.countDocuments({}),0);
    assert.deepEqual(await m.daily.find(approved.scope).sort({_id:1}).lean(),batchBeforeRows);
    const retained=await executionStore.read(r._id);
    assert.equal(retained.phase1,'COMMITTED');assert.ok(!retained.evidence.some(e=>e.chunkId?.startsWith('auto-batch:')));
    assert.equal((await recorder.recover()).state,'PARTIAL_COMMITTED');
    console.log('ATOMIC_GROUP_ROLLBACK_PASS; DAILY_ROWS_UNCHANGED; NO_DECISION_EXECUTION_OR_BATCH_RECEIPT; PHASE1_RETAINED');return;`);
    if (mode === 'third-change') source = source.replace(marker, `
    assert.equal(outcome.result.success,false);assert.equal(injected,true);
    const retained=await executionStore.read(r._id);
    assert.notEqual(retained.state,'COMPLETE');
    assert.notEqual((await recorder.recover()).state,'COMPLETE');
    console.log('THIRD_PARTY_CHANGE_DETECTED; NO_FALSE_COMPLETE');return;`);
    if (mode === 'success') source = source.replace(marker, marker + `
    const auditCount=await m.dailyAudit.countDocuments({});
    await transaction(c,async dbSession=>{
      assert.equal((await actualCreate({...firstCreate,dbSession})).idempotent,true);
      assert.equal((await actualApply({...firstApply,dbSession})).idempotent,true);
    });
    assert.equal(await m.transfer.countDocuments({execution_status:'APPLIED'}),10);
    assert.equal(await m.dailyAudit.countDocuments({}),auditCount);
    const receipts=(await executionStore.read(r._id)).evidence.filter(e=>e.chunkId?.startsWith('auto-batch:'));
    assert.deepEqual(receipts.map(e=>e.auditIds.length),[8,8,4]);
    const referenceIds=receipts.flatMap(e=>e.auditIds).sort();
    assert.deepEqual(referenceIds,[...(await m.decision.find({}).lean()),...(await m.transfer.find({}).lean())].map(v=>String(v._id)).sort());
    const prior=fs.readFileSync('/tmp/payroll-rest-full-after.log','utf8').split('\\n').map(l=>{try{return JSON.parse(l)}catch{return null}}).find(v=>v?.run);
    const beforeRows=await c.db.collection('isolated_'+prior.run+'_daily').find({hmeromhnia:{$gte:p.period_start,$lte:p.period_end}}).toArray();
    const afterRows=await m.daily.find({hmeromhnia:{$gte:p.period_start,$lte:p.period_end}}).lean();
    const canonical=rows=>rows.map(row=>Object.fromEntries(history.RESULT_FIELDS.filter(k=>!['team','company_kod'].includes(k)&&row[k]!==undefined).map(k=>[k,row[k]]))).sort((a,b)=>a.kodikos.localeCompare(b.kodikos)||a.hmeromhnia-b.hmeromhnia);
    assert.deepEqual(canonical(afterRows),canonical(beforeRows));
    console.log('BUSINESS_RESULT_PARITY_PASS; GROUP_RECEIPTS_PASS; EXTERNAL_SESSION_IDEMPOTENCY_PASS');`);
    return source;
};
require('./crossPeriodRestFullPerformance.mongo');
