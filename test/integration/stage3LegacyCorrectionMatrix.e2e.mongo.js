'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'stage3SingleUndoBackend.e2e.mongo.js');let code=fs.readFileSync(filename,'utf8');
code=code.replace("['NON_WORK','REST_REPO'].includes(classification)",process.env.PAYROLL_MATRIX_PARTIAL_ONLY==='true'?"['SICKNESS','ABSENCE'].includes(classification)":"true");
const replacements=[
 ["['LEAVE',[['0001','2026-09-29'],['0004','2026-10-01']]]","['LEAVE',[['0001','2026-09-30']]]"],
 ["['SICKNESS',[['0002','2026-09-29'],['0005','2026-10-01']]]",process.env.PAYROLL_MATRIX_PARTIAL_ONLY==='true'?"['SICKNESS',[['0003','2026-09-29']]]":"['SICKNESS',[['0002','2026-09-30'],['0003','2026-09-29']]]"],
 ["['ABSENCE',[['0007','2026-09-29'],['0008','2026-10-01']]]",process.env.PAYROLL_MATRIX_PARTIAL_ONLY==='true'?"['ABSENCE',[['0006','2026-09-29']]]":"['ABSENCE',[['0009','2026-09-30'],['0006','2026-09-29']]]"],
 ["['NON_WORK',[['0003','2026-09-29'],['0006','2026-09-29']]]","['NON_WORK',[['0003','2026-09-29']]]"],
 ["['REST_REPO',[['0009','2026-09-30'],['0010','2026-10-01']]]","['REST_REPO',[['0010','2026-10-01']]]"]];
for(const [a,b]of replacements){if(!code.includes(a))throw Error('MATRIX_FIXTURE_ANCHOR_CHANGED');code=code.replace(a,b);}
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
            const alreadyPassed=new Set(['REST_REPO:ABSENCE','LEAVE:SICKNESS','SICKNESS:ABSENCE','ABSENCE:REST_REPO','NON_WORK:LEAVE','REST_REPO:LEAVE','LEAVE:NON_WORK']);
            for(const target of ['LEAVE','SICKNESS','ABSENCE','NON_WORK','REST_REPO']) {
                if(process.env.PAYROLL_MATRIX_PARTIAL_ONLY==='true' && target!=='NON_WORK')continue;
                if(['0003','0006'].includes(cell.employee_kodikos) && ['SICKNESS','ABSENCE'].includes(classification) && target!=='NON_WORK')continue;
                if(target===classification || alreadyPassed.has(classification+':'+target))continue;
                operation='MATRIX_'+classification+'_'+target;
                const before=await employees.ProdhlomenaOrariaModel.findById(cell.row_id).lean();
                const others=await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:cell.row_id}}).sort({_id:1}).lean();
                const category=['LEAVE','SICKNESS'].includes(target)?'ΑΔΚΑΝ':'';
                const input={...cell,ypokatasthma:'0000',correction:true,final_classification:target,leave_category:category};
                const request={session,body:input,query:{}};
                const context=await controller.loadCrossPeriodRestDecisionContext({req:request,input});
                const resolution=require('../../server/services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage3ResolutionService');
                let blocked;
                try{resolution.assertDecisionAllowed(context,target);}catch(error){blocked=error.code;}
                const expectedAllowed=['LEAVE','SICKNESS','ABSENCE'].includes(target) || target==='NON_WORK' && ['0003','0006'].includes(cell.employee_kodikos) || target==='REST_REPO' && classification!=='NON_WORK';assert.equal(!blocked,expectedAllowed,classification+' -> '+target+': '+blocked);
                if(blocked){assert.ok(['STAGE3_DATE_NOT_RESIDUAL','STAGE3_NON_WORK_NOT_ALLOWED_FOR_FULL_TIME','WEEKLY_REST_DECISION_NOT_ALLOWED'].includes(blocked),blocked);output.push({from:classification,to:target,allowed:false,code:blocked});continue;}
                const transaction=await mongoose.startSession();
                try {
                    await transaction.withTransaction(async()=>{
                        const fresh=await controller.loadCrossPeriodRestDecisionContext({req:request,input,session:transaction});resolution.assertDecisionAllowed(fresh,target);
                        await require('../../server/services/ergazomenoi/apasxoliseisCanonicalDailyClassificationWriterService').writeCanonicalDailyClassification({row:fresh.row,classification:target,leave_category:category,reason:operation,actor_name:session.userName,session:transaction});
                        const row=await employees.ProdhlomenaOrariaModel.findById(cell.row_id).session(transaction).lean();
                        const audit=await employees.ProdhlomenaOrariaAuditModel.findOne({prodhlomena_oraria_id:cell.row_id,reason:operation}).session(transaction).lean();
                        assert.equal(audit.oldValues.__stage3_before_v1.version,1);
                        for(const [key,value]of Object.entries(audit.oldValues))if(key!=='__stage3_before_v1')assert.deepEqual(value,before[key]);
                        const final=row.repo_apologistika===true?'REST_REPO':require('../../server/services/ergazomenoi/apasxoliseisStage3FingerprintService').positiveClassification(row);assert.equal(final,target);
                        if(category)assert.equal(row.kathgoria_adeias_apologistika,category);
                        assert.deepEqual(await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:cell.row_id}}).sort({_id:1}).session(transaction).lean(),others);
                        throw Object.assign(Error('Isolated transition rollback'),{code:'MATRIX_ROLLBACK'});
                    });
                }catch(error){if(error.code!=='MATRIX_ROLLBACK')throw error;}finally{await transaction.endSession();}
                assert.deepEqual(await employees.ProdhlomenaOrariaModel.findById(cell.row_id).lean(),before);
                output.push({from:classification,to:target,allowed:true,transactionalWrite:true,rollback:true});
            }
        }
    }
\`+source.slice(b);
source=source.replace("'SINGLE_UNDO_TRANSACTIONAL_PASS'","'LEGACY_REMAINING_TRANSITION_MATRIX_PASS'");
fixtureModule._compile(source, filename);`);
const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(__dirname);fixture._compile(code,filename);
