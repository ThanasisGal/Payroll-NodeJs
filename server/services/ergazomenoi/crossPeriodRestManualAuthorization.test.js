 'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const mongoose = require('mongoose'); mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const {authorizeHistoricalReconstruction}=require('./apasxoliseisHistoricalPeriodReconstructionService');
const source=fs.readFileSync(require.resolve('./apasxoliseisHistoricalPeriodReconstructionService.test'),'utf8');
const fixture=Function(source.slice(source.indexOf('function matches('),source.indexOf('const transactionRunner ='))+'\nreturn store;')();
test('manual authorization retains dependency guard and permits actual dependency staleness',async()=>{
 const scope={team:'T',company_kod:'C',ypokatasthma:'0000',period_start:new Date('2026-06-01'),period_end:new Date('2026-06-30')};
 const baseline={...scope,status:'OPEN',version:2,active_calculation_id:'',historical_reconstruction_status:'COMPLETED',historical_reconstruction_version:1,historical_dependency_fingerprint:'a'.repeat(64),historical_holiday_dependency_fingerprint:'b'.repeat(64),historical_source_fingerprint:'c'.repeat(64),historical_result_fingerprint:'d'.repeat(64)};
 const args={session:{userRole:'HR',userId:'507f191e810c19729de860ea',userName:'Manual HR'},scope,reason:'Χειροκίνητη επανεκτίμηση',requestId:'manual-authorization-001',confirmation:true,now:new Date('2026-09-01'),transactionRunner:work=>work({inTransaction:()=>true})};
 const sameDependency={dependency_fingerprint:baseline.historical_dependency_fingerprint,holiday_dependency_fingerprint:baseline.historical_holiday_dependency_fingerprint,source_fingerprint:'e'.repeat(64),result_fingerprint:'f'.repeat(64)};
 const unchanged=fixture(baseline);
 await assert.rejects(authorizeHistoricalReconstruction({...args,periodControlModel:unchanged.model,auditModel:unchanged.audit,fingerprintResolver:async()=>sameDependency}),{code:'HISTORICAL_RECONSTRUCTION_DEPENDENCY_CURRENT'});
 assert.equal(unchanged.record.version,2);assert.equal(unchanged.audits.length,0);
 const stale=fixture(baseline);
 const result=await authorizeHistoricalReconstruction({...args,periodControlModel:stale.model,auditModel:stale.audit,fingerprintResolver:async()=>({...sameDependency,dependency_fingerprint:'9'.repeat(64)})});
 assert.equal(result.record.historical_reconstruction_status,'AUTHORIZED');assert.equal(result.record.historical_reconstruction_pending_version,2);
});
