'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const {BoundedMemoryCache}=require('../../utils/boundedMemoryCache');
const actual=require('../../services/ergazomenoi/apasxoliseisPeriodControlService').getPeriodControl;
const source=fs.readFileSync(__dirname+'/erganhController.js','utf8');
const section=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const scope={team:'T',company_kod:'C',ypokatasthma:'0000',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
const fp={dependency_fingerprint:'dep',source_fingerprint:'src',result_fingerprint:'res'};
const base={...scope,status:'OPEN',version:9,historical_reconstruction_status:'COMPLETED',historical_reconstruction_version:9,historical_source_fingerprint:'src',historical_result_fingerprint:'res',historical_dependency_fingerprint:'dep'};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
async function fixture(record){let queries=0;const slow=deferred();const query=value=>({session(){return this;},select(){return this;},sort(){return this;},lean:async()=>value});
const model={findOne(){queries++;return query(record);}};
const context={require:name=>name.includes('boundedMemoryCache')?{BoundedMemoryCache}:name.endsWith('/apasxoliseisPeriodControl')?model:require(name),mongoose,process,performance,dateKeyUtc:v=>new Date(v).toISOString().slice(0,10),timeReviewRead:(r,n,work)=>work(),activeEmploymentReviewPeriodScope:async()=>scope,frozenReadError:()=>Error('FROZEN_READ_FAILED'),getPeriodControl:options=>actual({...options,periodControlModel:model,historicalFingerprintResolver:()=>slow.promise,now:new Date('2026-12-04')}),ApasxoliseisPeriodFrozenSnapshotModel:{findOne:()=>query({frozen_snapshot:{fixture:true},frozen_snapshot_fingerprint:'frozen-hash'})},projectStoredFrozenReview:()=>({rows:[],payloads:[],total:0}),ApasxoliseisPeriodCorrectiveCaseModel:{findOne:()=>query(null)}};
vm.createContext(context);vm.runInContext(section('async function readPresentationPeriodRecord(','// Only live, unfiltered boundary contexts')+section('async function loadStoredFinalizedReview(','async function loadStoredDraftReview(')+';this.load=loadStoredFinalizedReview;',context);
const req={method:'GET',path:'/api/prodhlomena-oraria/review',session:{userId:'user',userRole:'HR',userStatus:'A'},query:{ypokatasthma:'0000',apo_hmeromhnia:'2026-10-01',eos_hmeromhnia:'2026-10-31'}};
return{context,req,slow,queries:()=>queries};}
(async()=>{
const f=await fixture(base);const stored=await f.context.load(f.req,f.req.query,{deferValidation:true});assert.equal(stored.state,null);assert.ok(stored.stateRead);assert.equal(f.queries(),1);let validated=false;stored.stateRead.then(()=>validated=true);await new Promise(r=>setImmediate(r));assert.equal(validated,false);f.slow.resolve(fp);const state=await stored.stateRead;assert.equal(state.effective_mode,'HISTORICAL_RECONSTRUCTED');assert.equal(f.queries(),1);assert.ok(f.req.__employmentReviewPeriodReadCache.stats().hits>0);
const frozen=await fixture({...base,status:'FINALIZED',frozen_snapshot_id:'snapshot',frozen_snapshot_fingerprint:'frozen-hash'});const result=await frozen.context.load(frozen.req,frozen.req.query,{deferValidation:true});assert.ok(result.projection);assert.equal(result.state.stored_status,'FINALIZED');assert.equal(result.stateRead,undefined);assert.equal(frozen.queries(),1);
const review=section('    static getProdhlomenaOrariaForReview =','    static getProdhlomenaOrariaOrphanQualityCheck');assert.ok(review.indexOf('presentationPeriodState = await storedRead.stateRead')<review.indexOf('const reconstructionRequiredReadOnly'));assert.ok(review.indexOf('presentationPeriodState = await storedRead.stateRead')<review.indexOf('const stage2BulkPresentation'));
console.log('PASS cheap status gate returns before fingerprints; validation remains pending; one shared record query; finalized snapshot path unchanged');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
