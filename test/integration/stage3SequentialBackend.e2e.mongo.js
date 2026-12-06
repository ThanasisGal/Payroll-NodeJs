'use strict';
// Actual controller/services on the default Mongoose connection, pinned to the
// isolated replica set. No business service replacement, schema/index provisioning,
// app bootstrap, dotenv, external API or production activation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const net = require('node:net');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const started = Date.now();
const URI = 'mongodb://127.0.0.1:27187/payroll_cross_period_test?replicaSet=payrollCrossPeriodTest&directConnection=true';
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
const deadline = setTimeout(() => { console.error('E2E_DEADLINE'); process.exit(124); }, 175000); deadline.unref();
const actualConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof first === 'object' ? first.host : args[1];
    const port = typeof first === 'object' ? first.port : first;
    if (!['127.0.0.1','localhost','::1'].includes(String(host)) || Number(port) !== 27187)
        throw new Error('E2E_EXTERNAL_NETWORK_FORBIDDEN');
    return actualConnect.apply(this, args);
};
let phase = 'CONNECT', operation = '', originalFlag, controller;
const calculations = {};
const result = { leavesSaved: false, restsSaved: false, leavesPreserved: false, calculations, timings: {} };
const objectId = () => new mongoose.Types.ObjectId();
const dates = require('../../server/utils/date/mondaySundayWeek');
const dateKey = dates.dateKeyUtc;
async function invoke(name, session, body = {}, query = {}) {
    phase = name; let status = 200, payload;
    const request = { session, authenticatedUserTeam: session.userTeam, sessionID: 'isolated-sequential-session', body,
        query, params: {}, method: name === 'getProdhlomenaOrariaForReview' ? 'GET' : 'POST',
        path: name === 'getProdhlomenaOrariaForReview' ? '/api/prodhlomena-oraria/review' : '/isolated-e2e', headers: {} };
    const response = {
        status(code) { status = code; return this; },
        json(value) { payload = value; return value; }, setHeader() {}
    };
    if (name === 'calcApasxolhseisPeriodoy')
        await require('../../server/middlewares/programmataAccessScope').authorizeCalculation(request, response, () => controller[name](request, response));
    else await controller[name](request, response);
    if (status >= 400 || payload?.success === false) throw Object.assign(new Error(
        name + ': ' + (payload?.code || status) + ': ' + (payload?.message || 'controller rejected')), { details: payload });
    return payload;
}
(async () => {
    await mongoose.connect(URI, { autoIndex: false, autoCreate: false,
        serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500, maxPoolSize: 4 });
    const connection = mongoose.connection;
    const hello = await connection.db.admin().command({ hello: 1 });
    const options = (await connection.db.admin().command({ getCmdLineOpts: 1 })).parsed;
    assert.equal(connection.name,'payroll_cross_period_test'); assert.equal(connection.host,'127.0.0.1');
    assert.equal(connection.port,27187); assert.equal(hello.setName,'payrollCrossPeriodTest');
    assert.equal(hello.isWritablePrimary,true); assert.equal(options.net.bindIp,'127.0.0.1');
    assert.equal(options.storage.dbPath,path.join(os.homedir(),'.local/share/payroll-test-mongodb/db'));
    console.log('ISOLATED_DATABASE_IDENTITY_PASS');
    // Configuration/native XML dependencies are unused by this backend scenario.
    // Business modules are loaded unchanged.
    const load = Module._load;
    try {
        Module._load = function(request,parent,main) {
            if (request === 'dotenv') return { config: () => ({}) };
            if (request === 'libxmljs2') return {};
            if (request === '../../config/aws') return { s3Client: {} };
            return load.call(this,request,parent,main);
        };
        controller = require('../../server/controllers/ergazomenoi/erganhController');
    } finally { Module._load = load; }
    phase = 'COLLECTION_PREREQUISITES';
    const employees = require('../../server/models/ergazomenoi');
    const companies = require('../../server/models/companies');
    const constants = require('../../server/models/stathera_arxeia');
    const privileges = require('../../server/models/privileges');
    const period = require('../../server/models/apasxoliseisPeriodControl');
    const lifecycle = require('../../server/models/apasxoliseisPeriodLifecycleAudit');
    const state = require('../../server/models/apasxoliseisWeeklyHrWorkflowState');
    const stageAudit = require('../../server/models/apasxoliseisWeeklyHrWorkflowAudit');
    const execution = require('../../server/models/crossPeriodRestReassessmentExecution');
    const evidence = require('../../server/models/crossPeriodRestReassessmentEvidence');
    const required = [employees.ErgazomenoiModel,employees.IstorikoProslhpseonAllagonModel,
        employees.ProdhlomenaOrariaModel,employees.ProdhlomenaOrariaAuditModel,
        companies.CompaniesModel,companies.YpokatasthmataModel,constants.PeriodsModel,
        constants.KathgoriesAdeiasModel,privileges.UserPrivilegesModel,period,lifecycle,state,stageAudit,execution,evidence];
    const names = new Set((await connection.db.listCollections({}, { nameOnly:true }).toArray()).map(value=>value.name));
    const missing = required.filter(model=>!names.has(model.collection.name)).map(model=>model.collection.name);
    if (missing.length) throw Object.assign(new Error('E2E_COLLECTIONS_NOT_PROVISIONED: '+missing.join(', ')), { missing });
    // Execute the actual readiness guards. Missing required indexes are a hard
    // failure; this test never creates them or replaces the guards.
    phase = 'INDEX_PREREQUISITES';
    await require('../../server/services/ergazomenoi/apasxoliseisPeriodControlIndexGuardService').assertPeriodControlIndexesReady();
    const companyId = objectId(), userId = objectId(), run = crypto.randomUUID();
    const scope = { team:'THA', company_kod:String(companyId), ypokatasthma:'0000' };
    const session = { userId:String(userId), userName:'Synthetic Sequential HR', userRole:'HR', userStatus:'A',
        userTeam:'THA', companyInUse:String(companyId), companyKodikos:'9004', yearInUse:2026,
        periodInUse:'10', appDate:'2026-12-04' };
    phase = 'SEED_11_EMPLOYEES';
    await companies.CompaniesModel.collection.insertOne({_id:companyId,team:'THA',kod:'9004',eponymia:'Isolated sequential '+run});
    await companies.YpokatasthmataModel.collection.insertOne({team:'THA',companykod_object:String(companyId),kodikos:'0000'});
    await privileges.UserPrivilegesModel.collection.insertOne({userId:String(userId),form:'ElegxosApasxolhseonPeriodoy',privileges:{admin:true,read:true,write:true}});
    for (const month of [9,10]) if (!await constants.PeriodsModel.findOne({xrhsh:2026,kodikos:String(month).padStart(2,'0')}).lean())
        await constants.PeriodsModel.collection.insertOne({xrhsh:'2026',kodikos:String(month).padStart(2,'0'),apo:new Date(Date.UTC(2026,month-1,1)),eos:new Date(Date.UTC(2026,month,0))});
    const category = await constants.KathgoriesAdeiasModel.findOne({kodikos:'ΑΔΚΑΝ'}).lean();
    if (!category) throw new Error('E2E_REQUIRED_EXISTING_LEAVE_CATEGORY_MISSING: ΑΔΚΑΝ');
    const leaveCells=[], restCells=[];
    const fixture = require('../fixtures/employeeActiveHistoryFixture').employeeActiveHistoryFixture;
    for (let index=0;index<11;index++) {
        const code=String(index+1).padStart(4,'0'), seed=fixture(code), id=objectId();
        const employee={...seed.employee,...scope,_id:id,kodikos:code,hmeromhnia_allaghs_symbashs:new Date('2026-01-01'),hmeromhnia_proslhpshs:new Date('2026-01-01'),hmeromhnia_apoxorhshs:null,hmeromhnia_lhxhs_symbashs:new Date('2026-12-31')};
        for (const [key,value] of Object.entries(employee)) if (key.startsWith('hmeromhnia_') && value) employee[key]=new Date(value);
        await employees.ErgazomenoiModel.collection.insertOne(employee);
        await employees.IstorikoProslhpseonAllagonModel.collection.insertMany(seed.history.map(source=>{
            const row={...source,...scope,_id:objectId(),kodikos:code,hmeromhnia_proslhpshs:new Date('2026-01-01'),hmeromhnia_allaghs_symbashs:new Date('2026-01-01'),hmeromhnia_isxyos_oron_ergasias_apo:new Date('2026-01-01'),hmeromhnia_isxyos_oron_ergasias_eos:null,hmeromhnia_lhxhs_symbashs:new Date('2026-12-31')};
            for(const [key,value] of Object.entries(row))if(key.startsWith('hmeromhnia_')&&value)row[key]=new Date(value);return row;
        }));
        const rows=[];
        for(let day=-1;day<62;day++){
            const date=new Date(Date.UTC(2026,8,1+day)),key=dateKey(date),leave=index<3&&key==='2026-09-29'||index===3&&key==='2026-10-01',rest=index<3&&key==='2026-09-30';
            const working=![0,3].includes(date.getUTCDay()),candidate=leave||rest;
            const row={_id:objectId(),...scope,kodikos:code,hmeromhnia:date,kathgoria_ergasias:working||candidate?'ΕΡΓ':'ΑΝ',
                ores_ergasias:working||candidate?8:0,repo:!working&&!candidate,apo_ora_01:working||candidate?'08:00':'',eos_ora_01:working||candidate?'16:00':'',
                cards_apo_ora_01:working&&!candidate?'08:00':'',cards_eos_ora_01:working&&!candidate?'16:00':'',cards_ores_ergasias:working&&!candidate?8:0,
                kathgoria_adeias_apologistika:candidate?'POSSIBLE_LEAVE':'',is_locked:false,updatedAt:new Date()};rows.push(row);
            if(candidate)(leave?leaveCells:restCells).push({employee_id:String(id),employee_kodikos:code,row_id:String(row._id),decision_date:key,week_start:'2026-09-28',week_end:'2026-10-04'});
        }
        await employees.ProdhlomenaOrariaModel.collection.insertMany(rows);
    }
    assert.equal(await employees.ErgazomenoiModel.countDocuments(scope),11);
    originalFlag=controller.bulkRestBackendValidated;controller.bulkRestBackendValidated=true; // isolated process only
    process.env.NODE_ENV='development';process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED='true';
    process.env.SESSION_SECRET ||= crypto.randomBytes(32).toString('hex');
    const factory=require('../../server/services/ergazomenoi/employmentPeriodCalculationService');
    const create=factory.createEmploymentPeriodCalculationService;
    factory.createEmploymentPeriodCalculationService=deps=>{const calculate=create(deps);return async args=>{
        const key=operation+':'+dateKey(args.accessScope.dateRange.startDate);calculations[key]=(calculations[key]||0)+1;return calculate(args);
    };};
    // Establish both baselines through actual authorization and calculation controllers.
    for(const month of ['09','10']){
        session.periodInUse=month;const requestId='seed-'+month+'-'+run;
        await invoke('authorizeEmploymentReviewHistoricalReconstruction',session,{ypokatasthma:'0000',reason:'Isolated baseline',request_id:requestId,confirmation:true});
        await invoke('calcApasxolhseisPeriodoy',session,{apo_hmeromhnia:'2026-'+month+'-01',eos_hmeromhnia:month==='09'?'2026-09-30':'2026-10-31',ypokatasthmata_stathera:'0000',historical_reconstruction_request_id:requestId});
    }
    session.periodInUse='10';
    const baseline=await employees.ProdhlomenaOrariaModel.find(scope).sort({_id:1}).lean();
    async function perform(label,classification,cells){
        operation=label;const begin=Date.now(),items=[];
        for(const cell of cells){
            const naturalSession={...session,periodInUse:cell.decision_date.slice(5,7)};
            for(const stage of ['completeWeeklyHrWorkflowStage1'])
                await invoke(stage,naturalSession,{...(stage==='completeWeeklyHrWorkflowStage1'?{period_start:cell.decision_date.slice(0,7)+'-01',period_end:cell.decision_date.startsWith('2026-09')?'2026-09-30':'2026-10-31'}:{}),employee_id:cell.employee_id,week_start:cell.week_start,week_end:cell.week_end,ypokatasthma:'0000',request_id:label+'-'+stage+'-'+cell.employee_id,reason_or_notes:'Isolated stage attestation'});
        }
        // Match the existing UI: search publishes a period-bound Stage-2 preview,
        // then bulk-complete consumes its fingerprint with the exact active month.
        for (const month of [...new Set(cells.map(cell => cell.decision_date.slice(5,7)))]) {
            const naturalSession = {...session, periodInUse:month};
            const period_start = '2026-'+month+'-01';
            const period_end = month === '09' ? '2026-09-30' : '2026-10-31';
            const search = await invoke('getProdhlomenaOrariaForReview',naturalSession,{},
                {ypokatasthma:'0000',apo_hmeromhnia:period_start,eos_hmeromhnia:period_end});
            const preview = search.stage2BulkPreview;
            assert.ok(preview?.preview_fingerprint, JSON.stringify(search));
            if (preview.safe_bulk_count) {
                let continuation_token = null;
                do {
                    const completed = await invoke('completeWeeklyHrWorkflowStage2Bulk',naturalSession,
                        {ypokatasthma:'0000',period_start,period_end,
                            expected_preview_fingerprint:preview.preview_fingerprint,
                            bulk_request_id:label+'-stage2-'+month+'-'+run,
                            reason_or_notes:'Isolated stage attestation',continuation_token});
                    assert.equal(Number(completed.failed || 0),0,JSON.stringify(completed));
                    assert.equal(Number(completed.stale || 0),0,JSON.stringify(completed));
                    continuation_token = completed.has_more ? completed.continuation_token : null;
                } while (continuation_token);
            }
        }
        for (const cell of cells) {
            phase='loadCrossPeriodRestDecisionContext';const context=await controller.loadCrossPeriodRestDecisionContext({req:{session,body:{},query:{}},input:{...cell,ypokatasthma:'0000',final_classification:classification}});
            items.push({...cell,expected_input_fingerprint:require('../../server/services/ergazomenoi/apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(context).fingerprint,expected_stage3_version:Number(context.upstream.stage3_version||0)});
        }
        const body={rest_workflow:true,ypokatasthma:'0000',period_start:'2026-10-01',period_end:'2026-10-31',final_classification:classification,leave_category:classification==='LEAVE'?'ΑΔΚΑΝ':'',items,bulk_request_id:label+'-'+run,reason_or_notes:'Isolated exact cell selection'};
        const eligibility = await require('../../server/services/ergazomenoi/apasxoliseisWeeklyHrStage3BulkPreviewService').buildWeeklyHrStage3BulkPreview({
            command:{ypokatasthma:body.ypokatasthma,period_start:body.period_start,period_end:body.period_end,
                final_classification:classification,leave_category:body.leave_category,items},
            requestScope:scope,loadConcurrency:1,
            loadAuthoritativeContext:item=>controller.loadCrossPeriodRestDecisionContext({req:{session,body:{},query:{}},input:{...item,ypokatasthma:'0000',final_classification:classification}})});
        assert.equal(eligibility.can_apply,true,JSON.stringify(eligibility.invalid_items));
        const preview=await invoke('previewWeeklyHrStage3Bulk',session,body);assert.ok(preview.approval);
        const applied=await invoke('applyWeeklyHrStage3Bulk',session,{...body,approval:preview.approval});
        assert.equal(applied.actionSaved,true,JSON.stringify(applied));assert.equal(applied.outcome,'SAVED_REASSESSED',JSON.stringify(applied));
        for(const count of Object.entries(calculations).filter(([key])=>key.startsWith(label+':')).map(([,value])=>value))assert.equal(count,1);
        result.timings[label]=Date.now()-begin;return applied;
    }
    await perform('A_LEAVE','LEAVE',leaveCells);
    const savedLeaves=await employees.ProdhlomenaOrariaModel.find({_id:{$in:leaveCells.map(c=>c.row_id)}}).sort({_id:1}).lean();
    assert.equal(savedLeaves.filter(row=>row.adeia_apologistika===true).length,4);result.leavesSaved=true;
    const remaining=await employees.ProdhlomenaOrariaModel.find({...scope,kathgoria_adeias_apologistika:'POSSIBLE_LEAVE',is_locked:false}).lean();
    const restIds=new Set(restCells.map(c=>c.row_id));assert.ok(restCells.every(cell=>remaining.some(row=>String(row._id)===cell.row_id)));
    assert.ok(remaining.every(row=>!leaveCells.some(cell=>cell.row_id===String(row._id))));
    await perform('B_REST','REST_REPO',restCells);
    assert.equal(await employees.ProdhlomenaOrariaModel.countDocuments({_id:{$in:[...restIds]},repo_apologistika:true}),3);result.restsSaved=true;
    assert.deepEqual(await employees.ProdhlomenaOrariaModel.find({_id:{$in:leaveCells.map(c=>c.row_id)}}).sort({_id:1}).lean(),savedLeaves);result.leavesPreserved=true;
    const selected=new Set([...leaveCells,...restCells].map(c=>c.row_id));
    const final=await employees.ProdhlomenaOrariaModel.find(scope).sort({_id:1}).lean();
    for(const row of baseline.filter(row=>!selected.has(String(row._id)))){
        const after=final.find(value=>String(value._id)===String(row._id));
        for(const key of ['repo_apologistika','adeia_apologistika','astheneia_apologistika','apousia_apologistika','kathgoria_adeias_apologistika'])assert.deepEqual(after[key],row[key]);
    }
    for(const p of await period.find(scope).lean()){
        assert.equal(p.active_calculation_id,'');const actual=await require('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService').calculateHistoricalFingerprints({scope:p});
        for(const kind of ['source','dependency','holiday_dependency','result'])assert.equal(p['historical_'+kind+'_fingerprint'],actual[kind+'_fingerprint']);
    }
    console.log('SEQUENTIAL_BACKEND_PASS',JSON.stringify(result));
})().catch(error=>{console.error('SEQUENTIAL_BACKEND_FAIL',JSON.stringify({phase,operation,error:error.message,missing:error.missing,...result}));process.exitCode=1;})
.finally(async()=>{if(controller&&originalFlag!==undefined)controller.bulkRestBackendValidated=originalFlag;await mongoose.disconnect();console.log('TOTAL_MS',Date.now()-started);});
