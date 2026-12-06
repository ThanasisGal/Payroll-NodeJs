 'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const create = require('./crossPeriodRestSwal');
for (const action of ['CLASSIFY','UNDO','TRANSFER']) test(`one confirmation and loader lifecycle for ${action}`, async () => {
 let confirms=0, shown=0, hidden=0, closes=0, executeCount=0; const notices=[];
 const button={ disabled:false };
 const run=create({ enabled:true, showDialog:async o => { if(o.showCancelButton){ confirms++; assert.match(o.text,/2026/); return {isConfirmed:true,value:'reason'}; } notices.push(o); return {}; },
  swal:{showLoading(){},close(){closes++;},update(){}}, loader:{show(){shown++;},hide(){hidden++;}},
  preview:async () => ({affectedPeriods:[{needsReassessment:true,scope:{period_start:'2026-09-01',period_end:'2026-09-30'}}]}),
  execute:async () => { executeCount++; assert.equal(button.disabled,true); const duplicate=await run({action}); assert.equal(duplicate.busy,true); return {actionSaved:true,outcome:'SAVED_PARTIALLY_REASSESSED',calculations:[{}]}; } });
 await run({action,command:{},button}); assert.equal(confirms,1); assert.equal(executeCount,1); assert.equal(shown,1); assert.equal(hidden,1); assert.equal(closes,1); assert.equal(button.disabled,false);
 assert.equal(notices.at(-1).title,'Απαιτείται επανεκτίμηση'); assert.match(notices.at(-1).text,/ενδιάμεσα/);
});
test('inactive workflow never calls preview or dialog',async()=>{ const run=create({preview:()=>{throw new Error('activated');}}); assert.deepEqual(await run({action:'UNDO'}),{disabled:true}); });
test('uncertain response closes loader and explains uncertain persistence',async()=>{
 let hide=0;const messages=[];const run=create({enabled:true,showDialog:async o=>{messages.push(o);return {isConfirmed:true,value:'why'};},swal:{showLoading(){},close(){}},loader:{show(){},hide(){hide++;}},preview:async()=>({affectedPeriods:[]}),execute:async()=>{throw new Error('lost response');}});
 const result=await run({action:'TRANSFER'});assert.equal(result.actionSaved,null);assert.equal(hide,1);assert.match(messages.at(-1).text,/δεν επιβεβαιώθηκε/);
});
