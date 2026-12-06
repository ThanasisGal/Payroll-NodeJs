'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'stage3SingleUndoBackend.e2e.mongo.js');let code=fs.readFileSync(filename,'utf8');
code=code.replace("['NON_WORK','REST_REPO'].includes(classification)","['ABSENCE','NON_WORK','REST_REPO'].includes(classification)");
code=code.replace("['ABSENCE',[['0007','2026-09-29'],['0008','2026-10-01']]]","['ABSENCE',[['0009','2026-09-30'],['0010','2026-10-01']]]");
code=code.replace("['REST_REPO',[['0009','2026-09-30'],['0010','2026-10-01']]]","['REST_REPO',[['0001','2026-09-30'],['0002','2026-09-30']]]");
const needle='fixtureModule._compile(source, filename);';if(!code.includes(needle))throw Error('CORRECTION_FIXTURE_ANCHOR_CHANGED');
code=code.replace(needle,`
source=source.replace("originalFlag=controller.bulkRestBackendValidated;", "controller.stage3CorrectionBackendValidated=true;originalFlag=controller.bulkRestBackendValidated;");
source=source.replace("phase = 'COLLECTION_PREREQUISITES';",\`phase = 'COLLECTION_PREREQUISITES';
    const Audit=require('../../server/models/ergazomenoi').ProdhlomenaOrariaAuditModel,createAudit=Audit.create.bind(Audit);
    Audit.create=async function(docs,options){
        if(operation.startsWith('SETUP_') && docs[0]?.oldValues?.__stage3_before_v1){
            docs=docs.map(doc=>{const old={};for(const key of Object.keys(doc.newValues))old[key]=doc.oldValues[key]??'';return {...doc,oldValues:old};});
        }
        return createAudit(docs,options);
    };
\`);
const b=source.indexOf("    console.log('SINGLE_UNDO_TRANSACTIONAL_PASS'");
const a=source.lastIndexOf('        for(const cell of cells) {',b);
if(a<0||b<0)throw Error('CORRECTION_CASE_ANCHOR_CHANGED');
source=source.slice(0,a)+\`
        for(const cell of cells) {
            operation='CORRECTION_'+classification+'_'+cell.employee_kodikos;
            const otherBefore=await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:cell.row_id}}).sort({_id:1}).lean();
            const original=await employees.ProdhlomenaOrariaAuditModel.findOne({...scope,prodhlomena_oraria_id:cell.row_id}).sort({changedAt:-1}).lean();
            assert.throws(()=>require('../../server/services/ergazomenoi/apasxoliseisStage3RepoUndoService').undoSnapshot(original),{code:'STAGE3_UNDO_PRIOR_STATE_UNPROVEN'});
            const body={ypokatasthma:'0000',period_start:'2026-10-01',period_end:'2026-10-31',rest_workflow:true,correction:true,prepare_items:true,
                final_classification:({REST_REPO:'LEAVE',LEAVE:'SICKNESS',SICKNESS:'ABSENCE',ABSENCE:'REST_REPO',NON_WORK:'LEAVE'})[classification],leave_category:['REST_REPO','LEAVE','NON_WORK'].includes(classification)?'ΑΔΚΑΝ':'',items:[cell],bulk_request_id:'correct-'+crypto.randomUUID(),reason:'Νέα μεμονωμένη διορθωτική απόφαση',reason_or_notes:'Νέα μεμονωμένη διορθωτική απόφαση'};
            const preview=await invoke('previewWeeklyHrStage3Bulk',session,body);assert.ok(preview.approval);
            const appliedBody={...body,prepare_items:false,items:preview.prepared_items,approval:preview.approval};
            const resultCorrect=await invoke('applyWeeklyHrStage3Bulk',session,appliedBody);assert.equal(resultCorrect.outcome,'SAVED_REASSESSED',JSON.stringify(resultCorrect));
            const corrected=await employees.ProdhlomenaOrariaModel.findById(cell.row_id).lean();const expected=require('../../server/services/ergazomenoi/apasxoliseisCanonicalDailyClassificationWriterService').planCanonicalDailyClassification({row:otherBefore[0],classification:body.final_classification,leave_category:body.leave_category});for(const key of ['repo_apologistika','adeia_apologistika','astheneia_apologistika','apousia_apologistika'])assert.equal(corrected[key],expected[key]);
            assert.deepEqual(await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:cell.row_id}}).sort({_id:1}).lean(),otherBefore);
            assert.deepEqual(await employees.ProdhlomenaOrariaAuditModel.findById(original._id).lean(),original);
            const count=await employees.ProdhlomenaOrariaAuditModel.countDocuments({...scope,prodhlomena_oraria_id:cell.row_id}),calculationsBefore=JSON.stringify(calculations);
            const replay=await invoke('applyWeeklyHrStage3Bulk',session,appliedBody);assert.equal(replay.outcome,'SAVED_REASSESSED');
            assert.equal(await employees.ProdhlomenaOrariaAuditModel.countDocuments({...scope,prodhlomena_oraria_id:cell.row_id}),count);assert.equal(JSON.stringify(calculations),calculationsBefore);
            for(const [key,value]of Object.entries(calculations).filter(([key])=>key.startsWith(operation+':')))assert.equal(value,1,key);
            output.push({date:cell.decision_date,from:classification,to:body.final_classification,passed:true});
        }
    }
\`+source.slice(b);
source=source.replace("'SINGLE_UNDO_TRANSACTIONAL_PASS'","'LEGACY_CORRECTION_NEW_TRANSITIONS_PASS'");
fixtureModule._compile(source, filename);`);
const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(__dirname);fixture._compile(code,filename);
