'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Module=require('node:module');
const path=require('node:path');
const crypto=require('node:crypto');
const mongoose=require('mongoose');
const file=path.join(__dirname,'apasxoliseisHistoricalPeriodReconstructionService.js');
const current=fs.readFileSync(file,'utf8');
// Reconstruct only the changed read policy to measure the previous implementation.
const previous=current.replace(/    \/\/ A transaction supplies[\s\S]*?    const rowLoads =/,
    "    const reuseReads = !session && process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED !== 'false';\n    const rowLoads =");
function load(code){const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(__dirname);m._compile(code,file);return m.exports.calculateHistoricalFingerprints;}
const before=load(previous),after=load(current);
const scope={team:'THA',company_kod:'synthetic',ypokatasthma:'0000',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
function fixture(){const rows=[];for(let e=1;e<=11;e++)for(let d=28;d<=35;d++)rows.push({_id:new mongoose.Types.ObjectId(),kodikos:String(e).padStart(4,'0'),hmeromhnia:new Date(Date.UTC(2026,8,d)),team:'THA',company_kod:'synthetic',ypokatasthma:'0000',kathgoria_ergasias:'ΕΡΓ',ores_ergasias:8,cards_ores_ergasias:8,ores_ergasias_apologistika:8});return rows;}
function model(rows){const stats={reads:0};return {stats,find(filter){let fields;return {select(value){fields=value.split(' ');return this;},sort(){return this;},session(){return this;},async lean(){stats.reads++;return rows.filter(r=>r.hmeromhnia>=filter.hmeromhnia.$gte&&r.hmeromhnia<=filter.hmeromhnia.$lte).sort((a,b)=>a.kodikos.localeCompare(b.kodikos)||a.hmeromhnia-b.hmeromhnia||String(a._id).localeCompare(String(b._id))).map(r=>Object.fromEntries(['_id',...fields].filter(f=>r[f]!==undefined).map(f=>[f,r[f]])));}};}};}
const holidayDependencyResolver=async ({rows})=>({fingerprint:crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex'),legacy_compatible:true});
test('transaction snapshot reads use one union query while complete fingerprints remain identical',async()=>{
 const rows=fixture(),oldModel=model(rows),newModel=model(rows),session={inTransaction:()=>true};
 const args={scope,session,holidayDependencyResolver};
 const started=performance.now();const oldFp=await before({...args,prodhlomenaModel:oldModel});const oldMs=performance.now()-started;
 const next=performance.now();const newFp=await after({...args,prodhlomenaModel:newModel});const newMs=performance.now()-next;
 assert.deepEqual(newFp,oldFp);assert.equal(oldModel.stats.reads,4);assert.equal(newModel.stats.reads,1);
 rows.at(-1).ores_ergasias_apologistika=9;
 const changed=await after({...args,prodhlomenaModel:newModel});assert.notEqual(changed.result_fingerprint,newFp.result_fingerprint);assert.equal(newModel.stats.reads,2);
 console.log(JSON.stringify({environment:'in-memory BSON fixture, 11 employees; not MongoDB/Atlas',dailyReadsBefore:4,dailyReadsAfter:1,fingerprintInvocationsBefore:1,fingerprintInvocationsAfter:1,baselineMs:oldMs,optimizedMs:newMs}));
});
test('inactive sessions preserve independent reads',async()=>{const m=model(fixture());await after({scope,session:{inTransaction:()=>false},prodhlomenaModel:m,holidayDependencyResolver});assert.equal(m.stats.reads,4);});
