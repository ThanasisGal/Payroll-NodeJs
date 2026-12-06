'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const {assertLegacyRestWriteAllowed:check}=require('./apasxoliseisHistoricalPeriodReconstructionService');
const scope={team:'T',company_kod:'C',ypokatasthma:'0000'};
const october={...scope,historical_reconstruction_status:'COMPLETED',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
function fixture(controls){const session={inTransaction:()=>true};let calls=0;return{session,get calls(){return calls;},periodControlModel:{find(filter){calls++;assert.deepEqual(filter,{...scope,historical_reconstruction_status:'COMPLETED'});return{session(s){assert.equal(s,session);return this;},lean:async()=>controls.filter(c=>c.historical_reconstruction_status===filter.historical_reconstruction_status)};}}};}
for(const featureFlag of ['false','true'])test('ordinary bulk and automatic transfers remain available with flag '+featureFlag,async()=>{
 const old=process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED;process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED=featureFlag;
 try{const f=fixture([]);for(const dates of [['2026-09-10','2026-09-11'],['2026-09-12','2026-09-13']])await check({...f,scope,dates});assert.equal(f.calls,2);}finally{if(old===undefined)delete process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED;else process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED=old;}
});
test('automatic settlement inside an authorized reconstruction can finish before its real completion',async()=>{
 const f=fixture([{...october,historical_reconstruction_status:'AUTHORIZED'}]);await check({...f,scope,dates:['2026-10-02','2026-10-03']});
});
test('unrelated completed reconstruction does not disable normal period transfers',async()=>{
 const f=fixture([october]);await check({...f,scope,dates:['2026-09-10','2026-09-11']});
});
test('ordinary month cannot bypass coordinator for a later completed dependency period',async()=>{
 const f=fixture([october]);await assert.rejects(check({...f,scope,dates:['2026-09-29','2026-09-30']}),{code:'REST_WORKFLOW_REQUIRED'});
});
