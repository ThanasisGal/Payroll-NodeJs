'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'stage3SingleUndoBackend.e2e.mongo.js');let code=fs.readFileSync(filename,'utf8');
code=code.replace("['NON_WORK','REST_REPO'].includes(classification)","classification==='REST_REPO'");
const needle='fixtureModule._compile(source, filename);';
if(!code.includes(needle))throw Error('LEGACY_FIXTURE_ANCHOR_CHANGED');
code=code.replace(needle,`
source=source.replace("phase = 'COLLECTION_PREREQUISITES';",\`phase = 'COLLECTION_PREREQUISITES';
    const Audit=require('../../server/models/ergazomenoi').ProdhlomenaOrariaAuditModel;
    const createAudit=Audit.create.bind(Audit);
    Audit.create=async function(docs,options){
        if(docs.length===1 && docs[0].oldValues?.__stage3_before_v1?.version===1 && docs[0].newValues?.repo_apologistika===true){
            const doc=docs[0],linkedId=new mongoose.Types.ObjectId(), priorTime=new Date(Date.now()-2000);
            const exact={...doc.oldValues};
            await createAudit([{...doc,_id:linkedId,oldValues:exact,newValues:doc.newValues,reason:'Synthetic prior exact write',changedAt:new Date(+priorTime-1000)}],options);
            const restored=Object.fromEntries(Object.entries(exact).filter(([key])=>key!=='__stage3_before_v1'));
            await createAudit([{...doc,_id:new mongoose.Types.ObjectId(),oldValues:doc.newValues,newValues:restored,reason:'RESTORE FROM AUDIT '+linkedId,changedAt:priorTime}],options);
            const old={};for(const key of Object.keys(doc.newValues))old[key]=Object.hasOwn(exact,key)?exact[key]??'':'';
            docs=[{...doc,oldValues:old}];
        }
        return createAudit(docs,options);
    };
\`);
source=source.replace(".undoSnapshot(original);",".undoSnapshot(original,{audits:await employees.ProdhlomenaOrariaAuditModel.find({...scope,prodhlomena_oraria_id:cell.row_id}).lean()});");
source=source.replace("'SINGLE_UNDO_TRANSACTIONAL_PASS'","'LEGACY_SINGLE_UNDO_TRANSACTIONAL_PASS'");
fixtureModule._compile(source, filename);`);
const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(__dirname);fixture._compile(code,filename);
