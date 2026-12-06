'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('./apasxoliseisPeriodControlService'),'utf8');
const code=source.slice(source.indexOf('async function getPeriodControl('),source.indexOf('function stateToken('));
async function read(environment,changed){
 const messages=[];let reads=0,calculations=0;
 const raw={source_fingerprint:'source',dependency_fingerprint:'dependency',holiday_dependency_fingerprint:'holiday',result_fingerprint:'result'};
 const record={status:'OPEN',historical_reconstruction_status:'COMPLETED',historical_reconstruction_version:8,
  historical_source_fingerprint:changed?'old-source':'source',historical_dependency_fingerprint:'dependency',
  historical_holiday_dependency_fingerprint:'holiday',historical_result_fingerprint:changed?'old-result':'result'};
 const context={process:{env:{NODE_ENV:environment}},console:{info:(tag,payload)=>messages.push({tag,...JSON.parse(payload)})},
  normalizeScope:scope=>scope,queryLean:async query=>query,PeriodControlModel:{findOne:()=>{reads++;return record;}},
  filterForScope:scope=>scope,projectPeriodControl:args=>args,require:()=>({
   calculateHistoricalFingerprints:async()=>{calculations++;return raw;},isHistoricalDependencyCurrent:()=>true})};
 vm.createContext(context);vm.runInContext(code,context);
 const result=await context.getPeriodControl({scope:{period_start:'2026-10-01',period_end:'2026-10-31'}});
 return{messages,reads,calculations,result};
}
test('read-only DEV diagnosis identifies source/result mismatch without extra reads',async()=>{
 const result=await read('development',true);
 assert.equal(result.reads,1);assert.equal(result.calculations,1);
 assert.equal(result.messages.length,1);
 assert.deepEqual(result.messages[0].mismatches,['source','result']);
 assert.equal(result.messages[0].dependency_current,true);
 assert.equal(result.messages[0].period_start,'2026-10-01');
 assert.equal(result.messages[0].reconstruction_version,8);
 assert.equal(result.result.dependencyFingerprint,'dependency');
 assert.ok(!JSON.stringify(result.messages).includes('old-source'));
 assert.equal((await read('production',true)).messages.length,0);
 assert.equal((await read('development',false)).messages.length,0);
});
