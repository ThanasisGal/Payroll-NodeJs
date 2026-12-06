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
        if ([2,5].includes(index)) for (const profile of [seed.employee,...seed.history]) {
            profile.kathestos_apasxolhshs='1'; profile.typos_apasxolhshs='1';
            profile.hmeres_ergasias_ebdomadas=3;profile.ores_ergasias_ebdomadas=12;profile.mo_oron_hmerhsias_ergasias=4;
        }`);
replace("index===3&&key==='2026-10-01'", "index>=3&&key==='2026-10-01'");
replace("index<3&&key==='2026-09-29'", "(index<3||index===6)&&key==='2026-09-29'||index===5&&key>='2026-09-28'&&key<='2026-10-01'");
replace("rest=index<3&&key==='2026-09-30'", "rest=(index<3||index===8||index===9)&&key==='2026-09-30'");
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
replace("phase = 'COLLECTION_PREREQUISITES';", `phase = 'COLLECTION_PREREQUISITES';
    const restoreModule=require('../../server/services/ergazomenoi/apasxoliseisReviewRestoreWriter');
    const actualRestore=restoreModule.writeReviewRestore;restoreModule.writeReviewRestore=async args=>{try{return await actualRestore(args);}catch(error){console.log('UNDO_WRITER_ERROR',JSON.stringify({message:error.message,code:error.code,stack:String(error.stack).split('\\n').slice(0,5)}));throw error;}};`);
const start=source.indexOf("    await perform('A_LEAVE','LEAVE',leaveCells);");
const end=source.indexOf("})().catch(error=>",start);
if(start<0||end<0)throw Error('REMAINING_SCENARIO_ANCHOR_CHANGED');
source=source.slice(0,start)+`
    const choose=(code,date)=>{const cell=[...leaveCells,...restCells].find(c=>c.employee_kodikos===code&&c.decision_date===date);assert.ok(cell);return cell;};
    const cases=[['LEAVE',[['0001','2026-09-29'],['0004','2026-10-01']]],['SICKNESS',[['0002','2026-09-29'],['0005','2026-10-01']]],['ABSENCE',[['0007','2026-09-29'],['0008','2026-10-01']]],['NON_WORK',[['0003','2026-09-29'],['0006','2026-09-29']]],['REST_REPO',[['0009','2026-09-30'],['0010','2026-10-01']]]];
    const output=[];
    for(const [classification,selectors] of cases.filter(([classification])=>['NON_WORK','REST_REPO'].includes(classification))) {
        const cells=selectors.map(([code,date])=>choose(code,date));
        try { await perform('SETUP_'+classification,classification,cells); } catch(error) {
            for(const cell of cells) {const c=await controller.loadCrossPeriodRestDecisionContext({req:{session,body:{},query:{}},input:{...cell,ypokatasthma:'0000',final_classification:classification}});console.log('UNDO_SETUP_DIAGNOSTIC',JSON.stringify({code:cell.employee_kodikos,rows:c.weekRows.map(r=>({date:dateKey(r.hmeromhnia),category:r.kathgoria_ergasias_apologistika,possible:r.kathgoria_adeias_apologistika})),stages:c.lifecycle.stages}));}throw error;
        }
        for(const cell of cells) {
            operation='UNDO_'+classification+'_'+cell.decision_date;
            const otherBefore=await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:cell.row_id}}).sort({_id:1}).lean();
            const decision=await stageAudit.findOne({...scope,prodhlomena_oraria_id:cell.row_id,action:'STAGE3_DAILY_RESOLVED'}).sort({performed_at:-1}).lean();
            const original=await employees.ProdhlomenaOrariaAuditModel.findOne({...scope,prodhlomena_oraria_id:cell.row_id,reason:decision.reason_or_notes}).sort({changedAt:-1}).lean();assert.ok(original);
            const command={...cell,decision_date:cell.decision_date,ypokatasthma:'0000',rest_workflow:true,undo_repo:true,request_id:'undo-'+crypto.randomUUID(),reason:'Targeted single-day undo'};
            const preview=await invoke('resolveCrossPeriodRestDay',session,command);
            const committed={...command,commit:true,approval:preview.approval,expected_input_fingerprint:preview.input_fingerprint};
            const resultUndo=await invoke('resolveCrossPeriodRestDay',session,committed);
            if(resultUndo.outcome!=='SAVED_REASSESSED')console.log('UNDO_DIAGNOSTIC',JSON.stringify(await execution.findOne({request_id:committed.request_id}).select('state failure_code result').lean()));
            assert.equal(resultUndo.outcome,'SAVED_REASSESSED',JSON.stringify(resultUndo));
            const restored=await employees.ProdhlomenaOrariaModel.findById(cell.row_id).lean();
            const snapshot=require('../../server/services/ergazomenoi/apasxoliseisStage3RepoUndoService').undoSnapshot(original);
            for(const [key,value]of Object.entries(snapshot.set))if(!['is_locked','locked_at','locked_by'].includes(key))assert.deepEqual(restored[key],value,classification+':'+key);
            for(const key of snapshot.unset)if(!['is_locked','locked_at','locked_by'].includes(key))assert.equal(Object.hasOwn(restored,key),false,classification+':missing:'+key);
            assert.deepEqual(await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:cell.row_id}}).sort({_id:1}).lean(),otherBefore);
            const auditCount=await employees.ProdhlomenaOrariaAuditModel.countDocuments({...scope,prodhlomena_oraria_id:cell.row_id}),counts=JSON.stringify(calculations);
            const replay=await invoke('resolveCrossPeriodRestDay',session,committed);assert.equal(replay.outcome,'SAVED_REASSESSED');
            assert.equal(await employees.ProdhlomenaOrariaAuditModel.countDocuments({...scope,prodhlomena_oraria_id:cell.row_id}),auditCount);assert.equal(JSON.stringify(calculations),counts);
            output.push({classification,date:cell.decision_date,passed:true});
        }
    }
    console.log('SINGLE_UNDO_TRANSACTIONAL_PASS',JSON.stringify({output,bulkUndoForbidden:true,calculations}));
    console.log('REMAINING_BACKEND_RESULTS',JSON.stringify({checks,calculations,timings:result.timings}));

`+source.slice(end);
source=source.replace('missing:error.missing,...result','missing:error.missing,checks,...result');
const fixtureModule = new Module(filename, module);
fixtureModule.filename = filename;
fixtureModule.paths = Module._nodeModulePaths(__dirname);
fixtureModule._compile(source, filename);
