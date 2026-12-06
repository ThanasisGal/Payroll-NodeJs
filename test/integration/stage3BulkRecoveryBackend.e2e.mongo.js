'use strict';
// Reuse one existing isolated E2E setup, without running its leave/rest sequence.
// Fault injection is limited to one calculation call after the bulk commit.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const filename = path.join(__dirname, 'stage3SequentialBackend.e2e.mongo.js');
let source = fs.readFileSync(filename, 'utf8');
const replace = (before, after) => {
    if (!source.includes(before)) throw new Error('REMAINING_FIXTURE_ANCHOR_CHANGED');
    source = source.replace(before, after);
};
replace("const result = { leavesSaved:", "let failNextCalculation=false, latestBody, latestPreview; const checks={};\nconst result = { leavesSaved:");
replace("const code=String(index+1).padStart(4,'0'), seed=fixture(code), id=objectId();", `const code=String(index+1).padStart(4,'0'), seed=fixture(code), id=objectId();
        if (index===2) for (const profile of [seed.employee,...seed.history]) {
            profile.kathestos_apasxolhshs='1'; profile.typos_apasxolhshs='1';
            profile.hmeres_ergasias_ebdomadas=3;profile.ores_ergasias_ebdomadas=12;profile.mo_oron_hmerhsias_ergasias=4;
        }`);
replace("index===3&&key==='2026-10-01'", "index>=3&&key==='2026-10-01'");
replace("return calculate(args);", "if(failNextCalculation && dateKey(args.accessScope.dateRange.startDate)==='2026-10-01'){failNextCalculation=false;throw Object.assign(Error('Injected reassessment failure'),{code:'TEST_REASSESSMENT_FAILURE'});}return calculate(args);");
replace("classification==='LEAVE'?'ΑΔΚΑΝ':''", "['LEAVE','SICKNESS'].includes(classification)?'ΑΔΚΑΝ':''");
replace("const applied=await invoke('applyWeeklyHrStage3Bulk',session,{...body,approval:preview.approval});", `latestBody=body;latestPreview=preview;
        if(label==='THIRD') {
            const other=await employees.ProdhlomenaOrariaModel.findOne({...scope,kodikos:'0011',hmeromhnia:new Date('2026-10-05')}).lean();
            const old=other.ores_nyxtas_apologistika;
            await employees.ProdhlomenaOrariaModel.collection.updateOne({_id:other._id},{$set:{ores_nyxtas_apologistika:Number(old||0)+1}});
            let rejected=false;
            try{await invoke('applyWeeklyHrStage3Bulk',session,{...body,approval:preview.approval});}catch(error){rejected=true;checks.thirdChangeCode=error.details?.code;}
            assert.equal(rejected,true,'third-party change must reject the signed approval');
            assert.equal(await employees.ProdhlomenaOrariaModel.countDocuments({_id:{$in:cells.map(c=>c.row_id)},apousia_apologistika:true}),0);
            await employees.ProdhlomenaOrariaModel.collection.updateOne({_id:other._id},old===undefined?{$unset:{ores_nyxtas_apologistika:''}}:{$set:{ores_nyxtas_apologistika:old}});
            checks.thirdChange=true; return;
        }
        if(label==='FAILURE')failNextCalculation=true;
        const applied=await invoke('applyWeeklyHrStage3Bulk',session,{...body,approval:preview.approval});
        if(label==='FAILURE')return applied;`);
const start=source.indexOf("    await perform('A_LEAVE','LEAVE',leaveCells);");
const end=source.indexOf("})().catch(error=>",start);
if(start<0||end<0)throw Error('REMAINING_SCENARIO_ANCHOR_CHANGED');
source=source.slice(0,start)+`
    const choose=(code,date)=>{const cell=[...leaveCells,...restCells].find(c=>c.employee_kodikos===code&&c.decision_date===date);assert.ok(cell);return cell;};
    const failureCells=[choose('0001','2026-09-29'),choose('0002','2026-09-29'),choose('0004','2026-10-01'),choose('0005','2026-10-01')];
    const failed=await perform('FAILURE','ABSENCE',failureCells);
    assert.equal(failed.actionSaved,true,JSON.stringify(failed));
    assert.equal(await employees.ProdhlomenaOrariaModel.countDocuments({_id:{$in:failureCells.map(c=>c.row_id)},apousia_apologistika:true}),4);
    checks.failurePreservesSaved=true;checks.failureOutcome=failed.outcome;
    checks.failureStatus=failed.outcome==='SAVED_PARTIALLY_REASSESSED';
    const beforeRecovery=await stageAudit.countDocuments(scope), countsBefore={...calculations};
    const saved=await employees.ProdhlomenaOrariaModel.find({_id:{$in:failureCells.map(c=>c.row_id)}}).sort({_id:1}).lean();
    try {const recovered=await invoke('applyWeeklyHrStage3Bulk',session,{...latestBody,approval:latestPreview.approval});checks.recovery=recovered.outcome==='SAVED_REASSESSED';checks.recoveryOutcome=recovered.outcome;}
    catch(error){checks.recovery=false;checks.recoveryCode=error.details?.code;}
    assert.equal(await stageAudit.countDocuments(scope),beforeRecovery);
    assert.deepEqual(await employees.ProdhlomenaOrariaModel.find({_id:{$in:failureCells.map(c=>c.row_id)}}).sort({_id:1}).lean(),saved);
    checks.duplicateWrites=await stageAudit.countDocuments(scope)-beforeRecovery;
    checks.unnecessaryReassessments=(calculations['FAILURE:2026-09-01']||0)-(countsBefore['FAILURE:2026-09-01']||0);
    const countsAfter=JSON.stringify(calculations);
    try {const replay=await invoke('applyWeeklyHrStage3Bulk',session,{...latestBody,approval:latestPreview.approval});checks.idempotency=replay.outcome==='SAVED_REASSESSED';}
    catch(error){checks.idempotency=false;checks.idempotencyCode=error.details?.code;}
    assert.equal(await stageAudit.countDocuments(scope),beforeRecovery);assert.equal(JSON.stringify(calculations),countsAfter);
    for(const changed of [{reason_or_notes:'Different approved reason'},
        {final_classification:'NON_WORK'}, {items:latestBody.items.slice(1)},
        {period_start:'2026-09-01',period_end:'2026-09-30'}]) {
        let rejected=false;
        try{await invoke('applyWeeklyHrStage3Bulk',session,{...latestBody,...changed,approval:latestPreview.approval});}
        catch(error){rejected=error.details?.code==='EXECUTION_IDENTITY_CONFLICT';}
        assert.equal(rejected,true,'changed approval must reject replay');
    }
    assert.equal(await stageAudit.countDocuments(scope),beforeRecovery);assert.equal(JSON.stringify(calculations),countsAfter);
    for(const p of await period.find(scope).lean()) {
        if(checks.recovery) {assert.equal(p.active_calculation_id,'');const actual=await require('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService').calculateHistoricalFingerprints({scope:p});
        for(const kind of ['source','dependency','holiday_dependency','result'])assert.equal(p['historical_'+kind+'_fingerprint'],actual[kind+'_fingerprint']);}
    }
    console.log('RECOVERY_BACKEND_RESULTS',JSON.stringify({checks,calculations,timings:result.timings}));
    if(!checks.idempotency||!checks.recovery||!checks.failureStatus)process.exitCode=1;
`+source.slice(end);
source=source.replace('missing:error.missing,...result','missing:error.missing,checks,...result');
const fixtureModule = new Module(filename, module);
fixtureModule.filename = filename;
fixtureModule.paths = Module._nodeModulePaths(__dirname);
fixtureModule._compile(source, filename);
