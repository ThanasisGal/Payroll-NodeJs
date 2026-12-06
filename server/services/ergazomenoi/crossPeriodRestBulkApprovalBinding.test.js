'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {normalize}=require('./crossPeriodRestReassessmentExecutionStore');
const scope={team:'synthetic',company_kod:'synthetic',ypokatasthma:'0000'};
function plan(){return {scope,action:'CLASSIFY',confirmed:true,commandIdentity:'a'.repeat(64),actionInputFingerprint:'b'.repeat(64),
 requestId:'bulk-binding-0001',employeeId:'employee-1',reason:'Synthetic selection',actor:{id:'actor',role:'HR',authorization:'test'},confirmedAt:'2026-12-04',
 weekStart:'2026-09-28',weekEnd:'2026-10-04',dates:['2026-09-30','2026-10-01'],
 periods:[9,10].map(m=>({scope:{...scope,period_start:`2026-${m===9?'09':'10'}-01`,period_end:`2026-${m===9?'09-30':'10-31'}`},version:1,fingerprints:{source:'c'.repeat(64)}})),
 bulkItems:[['employee-1','day-1','2026-09-30'],['employee-2','day-2','2026-10-01']].map(([employee_id,row_id,decision_date])=>({employee_id,row_id,decision_date,week_start:'2026-09-28',week_end:'2026-10-04',expected_input_fingerprint:'d'.repeat(64),expected_stage3_version:0}))};}
test('bulk approval binds exact selection and versions independent of selection order',()=>{
 const p=plan(),a=normalize(p);assert.equal(a.approval.bulkItems.length,2);
 assert.equal(normalize({...p,bulkItems:[...p.bulkItems].reverse()}).approval_fingerprint,a.approval_fingerprint);
 for(const field of ['employee_id','row_id','expected_input_fingerprint','expected_stage3_version']){
  const changed=structuredClone(p);changed.bulkItems[0][field]=field==='expected_stage3_version'?1:field==='expected_input_fingerprint'?'e'.repeat(64):'changed';
  assert.notEqual(normalize(changed).approval_fingerprint,a.approval_fingerprint);
 }
 assert.notEqual(normalize({...p,bulkItems:[p.bulkItems[0]]}).approval_fingerprint,a.approval_fingerprint);
 assert.throws(()=>normalize({...p,bulkItems:[p.bulkItems[0],p.bulkItems[0]]}),{code:'INVALID_EXECUTION_APPROVAL'});
});
test('category and required leave fields are bound to the same bulk approval',()=>{
 const fingerprints=new Set();
 for(const classification of ['REST_REPO','LEAVE','SICKNESS','ABSENCE','NON_WORK']){
  const p={...plan(),classification,leaveCategory:['LEAVE','SICKNESS'].includes(classification)?'ΑΔΚΑΝ':''};
  const approved=normalize(p);assert.equal(approved.approval.classification,classification);fingerprints.add(approved.approval_fingerprint);
  if(p.leaveCategory){assert.notEqual(normalize({...p,leaveCategory:'ΑΔΑΝΑΠ'}).approval_fingerprint,approved.approval_fingerprint);assert.throws(()=>normalize({...p,leaveCategory:''}),{code:'INVALID_EXECUTION_APPROVAL'});}
 }
 assert.equal(fingerprints.size,5);
 assert.throws(()=>normalize({...plan(),classification:'LEAVE',leaveCategory:'POSSIBLE_LEAVE'}),{code:'POSSIBLE_LEAVE_NOT_HR_SELECTABLE'});
 assert.throws(()=>normalize({...plan(),classification:'NEW_CATEGORY'}),{code:'INVALID_EXECUTION_APPROVAL'});
});
