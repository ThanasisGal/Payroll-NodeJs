'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const create=require('./crossPeriodRestSwal');
test('preview rejection preserves server reference and never invokes the business writer',async()=>{
 for(const code of ['PREEXISTING_STALE_PERIOD','PERIOD_PROTECTED','REST_WORKFLOW_FAILED',undefined]){
  const dialogs=[];let writes=0;
  const run=create({enabled:true,showDialog:async options=>{dialogs.push(options);return{};},
   swal:{},loader:{},preview:async()=>{throw Object.assign(new Error('internal'),{code});},
   execute:async()=>{writes++;}});
  const result=await run({action:'CLASSIFY',command:{}});
  assert.equal(writes,0);assert.equal(result.actionSaved,false);
  assert.equal(dialogs.length,1);
  assert.ok(dialogs[0].text.endsWith((code||'REST_PREVIEW_UNCONFIRMED')+'.'));
  assert.match(dialogs[0].text,/Δεν αποθηκεύτηκε αλλαγή/);
 }
});
