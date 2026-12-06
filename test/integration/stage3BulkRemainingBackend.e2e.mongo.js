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
replace("return calculate(args);", "if(failNextCalculation){failNextCalculation=false;throw Object.assign(Error('Injected reassessment failure'),{code:'TEST_REASSESSMENT_FAILURE'});}return calculate(args);");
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
    const retained=[];
    for(const [classification,codes] of [['SICKNESS',['0001','0004']],['ABSENCE',['0002','0005']],['NON_WORK',['0003','0006']]]) {
        const cells=classification==='NON_WORK'?[choose(codes[0],'2026-09-29')]:[choose(codes[0],'2026-09-29'),choose(codes[1],'2026-10-01')];
        try { await perform(classification,classification,cells); } catch(error) {
            if(classification!=='NON_WORK')throw error;
            checks.NON_WORK=false;checks.nonWorkError=error.message;continue;
        }
        const rows=await employees.ProdhlomenaOrariaModel.find({_id:{$in:cells.map(c=>c.row_id)}}).sort({_id:1}).lean();
        const field={SICKNESS:'astheneia_apologistika',ABSENCE:'apousia_apologistika',NON_WORK:'kathgoria_ergasias_apologistika'}[classification];
        assert.equal(rows.filter(row=>row[field]===(classification==='NON_WORK'?'ΜΕ':true)).length,cells.length);
        retained.push(...rows);checks[classification]=true;
        if(classification==='SICKNESS') {
            const before=await stageAudit.countDocuments(scope), counts=JSON.stringify(calculations);
            try {const replay=await invoke('applyWeeklyHrStage3Bulk',session,{...latestBody,approval:latestPreview.approval});checks.idempotency=replay.actionSaved===true&&replay.outcome==='SAVED_REASSESSED';}
            catch(error){checks.idempotency=false;checks.idempotencyCode=error.details?.code;}
            assert.equal(await stageAudit.countDocuments(scope),before);assert.equal(JSON.stringify(calculations),counts);
        }
    }
    await perform('THIRD','ABSENCE',[choose('0007','2026-10-01')]);
    const failureCells=[choose('0008','2026-10-01'),choose('0009','2026-10-01')];
    const failed=await perform('FAILURE','ABSENCE',failureCells);
    assert.equal(failed.actionSaved,true,JSON.stringify(failed));
    assert.equal(await employees.ProdhlomenaOrariaModel.countDocuments({_id:{$in:failureCells.map(c=>c.row_id)},apousia_apologistika:true}),2);
    checks.failurePreservesSaved=true;checks.failureOutcome=failed.outcome;
    checks.failureStatus=failed.outcome==='SAVED_REASSESSMENT_PENDING';
    const beforeRecovery=await stageAudit.countDocuments(scope);
    try {const recovered=await invoke('applyWeeklyHrStage3Bulk',session,{...latestBody,approval:latestPreview.approval});checks.recovery=recovered.outcome==='SAVED_REASSESSED';checks.recoveryOutcome=recovered.outcome;}
    catch(error){checks.recovery=false;checks.recoveryCode=error.details?.code;}
    assert.equal(await stageAudit.countDocuments(scope),beforeRecovery);
    for(const row of retained)assert.deepEqual(await employees.ProdhlomenaOrariaModel.findById(row._id).lean(),row);
    console.log('REMAINING_BACKEND_RESULTS',JSON.stringify({checks,calculations,timings:result.timings}));
    if(!checks.idempotency||!checks.recovery||!checks.failureStatus||!checks.NON_WORK)process.exitCode=1;
`+source.slice(end);
source=source.replace('missing:error.missing,...result','missing:error.missing,checks,...result');
const fixtureModule = new Module(filename, module);
fixtureModule.filename = filename;
fixtureModule.paths = Module._nodeModulePaths(__dirname);
fixtureModule._compile(source, filename);
