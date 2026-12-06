'use strict';
// Extend the existing real fixture to a June action in July's dependency window.
const fs = require('node:fs');
const originalRead = fs.readFileSync;
fs.readFileSync = function(filename, ...options) {
    let source = originalRead.call(this, filename, ...options);
    if (!String(filename).endsWith('/crossPeriodRestCapacity.mongo.js') || typeof source !== 'string') return source;
    source = source.replace('const partialOpenWeek = true;', 'const partialOpenWeek = false; let periodIndex = 0;');
    source = source.replace("const abcOnly = partialOpenWeek || process.argv.includes('--abc');", 'const abcOnly = true;');
    source = source.replace('  const scope = { team: initial.scope.team,', `
    initial.scope.week_start=new Date('2026-06-29');initial.scope.week_end=new Date('2026-07-05');
    initial.row.hmeromhnia=new Date('2026-06-30');
    initial.weekRows.forEach((row,i)=>{row.hmeromhnia=new Date(Date.UTC(2026,5,29+i));});
    initial.weekRows[1].hmeromhnia=new Date('2026-07-01');initial.weekRows[2].hmeromhnia=new Date('2026-06-30');
    const scope = { team: initial.scope.team,`);
    source = source.replace("period_end: new Date('2026-07-02')", "period_end: new Date('2026-06-30')");
    source = source.replace('const resolver = async ({ scope, session }) => {', 'const resolver = async ({ scope, session, transactionReadContext }) => {');
    source = source.replace('history.calculateHistoricalFingerprints({ scope, session, prodhlomenaModel:', 'history.calculateHistoricalFingerprints({ scope, session, transactionReadContext, prodhlomenaModel:');
    source = source.replace('  const claim = await store.claim(plan);', `
    const secondPeriod={...period,period_start:new Date('2026-07-01'),period_end:new Date('2026-07-31')};
    await m.period.create({...secondPeriod,version:1,status:'OPEN',write_fence_version:1,active_calculation_id:'',historical_reconstruction_version:1,historical_reconstruction_status:'COMPLETED'});
    const secondRaw=await resolver({scope:secondPeriod});
    plan.periods.push({scope:secondPeriod,version:1,fingerprints:compact(secondRaw)});
    await m.lifecycle.create({...secondPeriod,event_type:'HISTORICAL_RECONSTRUCTION_COMPLETE',reference_id:'baseline-second-'+run,details:{reconstruction_version:1,...secondRaw}});
    const claim = await store.claim(plan);`);
    source = source.replace('if (abcOnly) await reassess(plan, store);', 'if (abcOnly) for(periodIndex=0;periodIndex<2;periodIndex++) await reassess(plan, store);');
    source = source.replaceAll('approved.periods[0]', 'approved.periods[periodIndex]').replaceAll('r.periods[0]', 'r.periods[periodIndex]');
    source = source.replace('outcome.result.recordsChecked>=343', 'outcome.result.recordsChecked>0');
    source = source.replace("assert.ok(transfers.length>0);", "if(periodIndex===1)assert.ok(transfers.length>0);");
    source = source.replace("assert.equal((await recorder.recover()).state, 'COMPLETE');", "assert.equal((await recorder.recover()).periodVerified, true);");
    source = source.replace("    assert.equal((await executionStore.read(r._id)).result.outcome, 'SAVED_REASSESSED');", "    if(periodIndex===0){console.log('FIRST_PERIOD_VERIFIED; SECOND_PERIOD_PENDING');return;}\n    assert.equal((await executionStore.read(r._id)).result.outcome, 'SAVED_REASSESSED');");
    if (process.argv.includes('--completion-third-change')) {
        source = source.replace('    const source = fs.readFileSync(path.resolve(base,', `
    const normalCompletion=deps.completeHistoricalReconstruction;let externalChange=false;
    deps.completeHistoricalReconstruction=async args=>{
      const value=await normalCompletion(args);
      if(!externalChange && periodIndex===0){
        externalChange=true;
        const row=await m.daily.findOne({...approved.scope,hmeromhnia:new Date('2026-06-05'),ergani_pipeline:{$exists:false}}).lean();
        assert.ok(row);
        await m.daily.updateOne({_id:row._id},{$inc:{ores_nyxtas_apologistika:1}},{maxTimeMS:2000});
      }
      return value;
    };
    const source = fs.readFileSync(path.resolve(base,`);
        source = source.replace('    assert.equal(outcome.result.success, true, JSON.stringify(outcome));', `
    assert.equal(outcome.result.success,false);assert.equal(externalChange,true);
    assert.notEqual((await recorder.recover()).state,'COMPLETE');
    assert.notEqual((await executionStore.read(r._id)).state,'COMPLETE');
    console.log('COMPLETION_CONCURRENT_CHANGE_DETECTED');return;`);
        source = source.replace('if (abcOnly) for(periodIndex=0;periodIndex<2;periodIndex++)', 'if (abcOnly) for(periodIndex=0;periodIndex<1;periodIndex++)');
    } else if (process.argv.includes('--completion-failure')) {
        source = source.replace('    const source = fs.readFileSync(path.resolve(base,', `
    const normalRelease=deps.releasePeriodCalculationOwnership;
    deps.releasePeriodCalculationOwnership=async args=>{
      if(args.transactionRunner && periodIndex===0) {
        await normalRelease(args);
        throw Object.assign(Error('Injected completion failure'),{code:'TEST_COMPLETION_FAILURE'});
      }
      return normalRelease(args);
    };
    const source = fs.readFileSync(path.resolve(base,`);
        source = source.replace('    assert.equal(outcome.result.success, true, JSON.stringify(outcome));', `
    assert.equal(outcome.result.success,false);
    const retained=await executionStore.read(r._id);
    assert.equal(retained.phase1,'COMMITTED');
    assert.ok(!retained.evidence.some(e=>['pipeline:complete','historical:complete','ownership:release'].includes(e.chunkId)));
    const retainedControl=await m.period.findOne(p).lean();
    assert.equal(retainedControl.historical_reconstruction_status,'AUTHORIZED');
    assert.equal(retainedControl.active_calculation_id,calc);
    assert.equal(await m.lifecycle.countDocuments({...p,event_type:'HISTORICAL_RECONSTRUCTION_COMPLETE',reference_id:requestId}),0);
    assert.equal((await recorder.recover()).state,'PARTIAL_COMMITTED');
    console.log('COMPLETION_ROLLBACK_AND_RECOVERY_PASS');return;`);
        source = source.replace('if (abcOnly) for(periodIndex=0;periodIndex<2;periodIndex++)', 'if (abcOnly) for(periodIndex=0;periodIndex<1;periodIndex++)');
    } else {
        source = source.replace("    console.log(approved.action, 'FULL_REASSESSMENT PASS'", `
    if(periodIndex===1){
      const previous=fs.readFileSync('/tmp/payroll-two-period-after.log','utf8').split('\\n').map(l=>{try{return JSON.parse(l)}catch{return null}}).find(v=>v?.run);
      const previousRows=await c.db.collection('isolated_'+previous.run+'_daily').find({}).toArray();
      const currentRows=await m.daily.find({}).lean();
      const normalize=rows=>rows.map(row=>Object.fromEntries(history.RESULT_FIELDS.filter(k=>!['team','company_kod'].includes(k)&&row[k]!==undefined).map(k=>[k,row[k]]))).sort((a,b)=>a.kodikos.localeCompare(b.kodikos)||a.hmeromhnia-b.hmeromhnia);
      assert.deepEqual(normalize(currentRows),normalize(previousRows));
      console.log('TWO_PERIOD_BUSINESS_PARITY_PASS');
    }
    console.log(approved.action, 'FULL_REASSESSMENT PASS'`);
    }
    return source;
};
require('./crossPeriodRestFullPerformance.mongo');
