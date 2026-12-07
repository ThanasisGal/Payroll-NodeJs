'use strict';
// Whole period-presentation response parity using synthetic dependencies only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const mongoose = require('mongoose');
const { BoundedMemoryCache } = require('../../server/utils/boundedMemoryCache');
const current = fs.readFileSync('server/controllers/ergazomenoi/erganhController.js','utf8');
const before = require('node:child_process').execFileSync('git',['show','1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2:server/controllers/ergazomenoi/erganhController.js'],{encoding:'utf8'});
const handler = source => source.slice(source.indexOf('    static getEmploymentReviewPeriodControl = ') +
    '    static getEmploymentReviewPeriodControl = '.length, source.indexOf('    static previewDeferredCrossPeriodRepoResolution =')).trim().replace(/;$/, '');
const delay = () => new Promise(resolve => setImmediate(resolve));
async function run(source, { finalized = false, boundaryFailure = false, stateFailure = false,
    missingIndex = false, disabled = false, mismatch = false } = {}) {
    const events = [], scope = { team:'T',company_kod:'C',ypokatasthma:'0000',
        period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31') };
    const state = { exists:true,stored_status:finalized?'FINALIZED':'OPEN',
        effective_mode:finalized?'FINALIZED':'HISTORICAL_RECONSTRUCTED',can_finalize:false,
        can_corrective:finalized,can_record_decision:!finalized,frozen_snapshot_id:finalized?'snapshot':null,
        frozen_snapshot_fingerprint:'fingerprint',version:3 };
    const ready = { ready:!missingIndex,missing:missingIndex?['required']:[] };
    const query = value => ({ sort(){return this;},select(){return this;},async lean(){await delay();return value;} });
    let recordReads=0,boundaryCalls=0,status=200,payload;
    const record = async () => {recordReads++;await delay();events.push('record');return {status:mismatch?'FINALIZED':state.stored_status};};
    const context = { process: { env: disabled?{PAYROLL_REQUEST_READ_CACHE_ENABLED:'false'}:{} },
        beginReviewReadDiagnostics(){},activeEmploymentReviewPeriodScope:async()=>scope,
        readPresentationPeriodRecord:record,
        readPresentationPeriodControl:async (_req,options)=>{
            if(options.recordResolver)await options.recordResolver();else await record();
            events.push('state-start');await delay();
            if(stateFailure)throw Object.assign(Error('synthetic state failed'),{statusCode:409,code:'STATE_ERROR'});
            events.push('state-end');return state;
        },getPeriodControlIndexState:async()=>ready,getPeriodLifecycleIndexState:async()=>ready,
        getWtoDailySubmissionIndexState:async()=>ready,
        ApasxoliseisPeriodCorrectiveCaseModel:{findOne:()=>query(null)},
        ApasxoliseisCorrectivePayrollPostingModel:{find:()=>query([])},
        resolveFinalWtoDailySubmittedDocument:async()=>({found:finalized,protocol:finalized?'synthetic-protocol':undefined}),
        ApasxoliseisPeriodFrozenSnapshotModel:{findOne:()=>query({frozen_snapshot:{daily_results:[]}})},
        timeReviewRead:(_req,_name,work)=>work(),readPresentationBoundaryContext:async()=>({}),
        assertWtoDailyBoundaryReady:async()=>{boundaryCalls++;events.push('boundary-start');await delay();
            if(boundaryFailure)throw Object.assign(Error('synthetic boundary failed'),{code:'BOUNDARY_ERROR',details:{status:'BOUNDARY_ERROR'}});
            events.push('boundary-end');return {status:'READY',unresolved_deferred_week_ids:[]};},
        loadWtoDailyDeferredBoundaryContext:async()=>({}),prepareFinalWtoDailyInput:()=>({projection:{employees:[]},readiness:{status:'READY'}}),
        canSubmitFinalWtoDaily:()=>false,Promise,Boolean,String,Set };
    const fn=vm.runInNewContext('('+handler(source)+')',context);
    await fn({method:'GET',path:'/api/prodhlomena-oraria/review',query:{ypokatasthma:'0000'},session:{}},
        {status(value){status=value;return this;},json(value){payload=value;return value;}});
    return {status,payload:JSON.parse(JSON.stringify(payload)),events,recordReads,boundaryCalls};
}
(async()=>{
    for(const options of [{},{finalized:true},{boundaryFailure:true},{stateFailure:true},{missingIndex:true},{disabled:true},{mismatch:true}]){
        const a=await run(before,options),b=await run(current,options);
        assert.deepEqual(b.payload,a.payload,JSON.stringify(options));assert.equal(b.status,a.status);
        assert.equal(b.recordReads,1);
        if(options.stateFailure)assert.equal(b.boundaryCalls,1, 'authorized speculative read remains read-only; state failure still wins');
        else assert.equal(b.boundaryCalls,a.boundaryCalls);
        if(!Object.keys(options).length)assert.ok(b.events.indexOf('boundary-start')<b.events.indexOf('state-end'),
            'independent boundary read must overlap the fingerprint/state phase');
    }
    const start=current.indexOf('async function activeEmploymentReviewPeriodDates(');
    const end=current.indexOf('async function activeEmploymentReviewPeriodScope(',start);
    let reads=0;
    const dates=vm.runInNewContext('('+current.slice(start,end).trim()+')',{
        require:()=>({BoundedMemoryCache}),process,mongoose,
        PeriodsModel:{findOne(){reads++;return {select(){return this;},session(){return this;},lean:async()=>({apo:new Date('2026-10-01'),eos:new Date('2026-10-31')})};}},
        weeklyHrApiError:(_code,_status,message)=>Error(message)
    });
    const request=()=>({method:'GET',path:'/api/prodhlomena-oraria/review',session:{userId:'synthetic',userRole:'HR',userTeam:'T',companyInUse:'C',yearInUse:'2026',periodInUse:'10'}});
    const req=request();const values=await Promise.all([dates(req),dates(req)]);
    assert.equal(reads,1);assert.deepEqual(values[0],values[1]);
    values[0].period_start.setUTCFullYear(2000);assert.equal(values[1].period_start.getUTCFullYear(),2026);
    await dates(request());assert.equal(reads,2);
    await dates({...req,method:'POST'});await dates({...req,method:'POST'});assert.equal(reads,4);
    await dates(req,{});await dates(req,{});assert.equal(reads,6);
    req.session.companyInUse='OTHER';await dates(req);assert.equal(reads,7);
    console.log(JSON.stringify({periodPayloadParityCases:7,freshRequestAndCompanyIsolation:true,
        mutationAndTransactionBypass:true,coalescedDateReads:'2 -> 1',
        earlyBoundaryAndFailureParity:true,realDatabaseAccess:false}));
})().catch(error=>{console.error(error);process.exitCode=1;});
