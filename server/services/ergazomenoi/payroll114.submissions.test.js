'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {classifySubmissionCoverage,claimWtoSubmission}=require('./wtoSubmissionCoverageService');
const payload=(intervals,code='WTOOvA')=>({WTOS:{WTO:[{f_from_date:'03/11/2026',f_to_date:'30/11/2026',
    Ergazomenoi:{ErgazomenoiWTO:intervals.map(([date,from,to])=>({f_afm:'123456789',f_eponymo:'ΣΥΝΘΕΤΙΚΟΣ',f_onoma:'ΕΛΕΓΧΟΣ',
        f_date:date,ErgazomenosAnalytics:{ErgazomenosWTOAnalytics:[{f_type:code==='WTOOvA'?'ΥΠ':'ΑΔΚΑΝ',
            f_from:from,f_to:to,f_year:'',f_req_days:''}]}}))}}]}});
const record=(p,extra={})=>({request_payload:p,submission_status:'SUCCESS',is_final:true,document_status:'ACTIVE',protocol:'ΟΡ89370631',...extra});

for(const code of ['WTOOvA','WTOLeave'])test(code+': identical, partial, changed overlap, unknown, non-overlap and midnight coverage',()=>{
    const first=payload([['03/11/2026','18:00','18:01']],code),second=payload([['17/11/2026','18:00','18:02']],code);
    const both=payload([['03/11/2026','18:00','18:01'],['17/11/2026','18:00','18:02']],code);
    const classify=(p,records)=>classifySubmissionCoverage({code,payload:p,records});
    assert.equal(classify(first,[record(first,{payload_fingerprint:'different'})]).status,'SUBMITTED');
    assert.equal(classify(both,[record(first)]).status,'PARTIAL');
    const covered=classify(both,[record(first),record(second,{protocol:'ΟΡ00000002'})]);
    assert.equal(covered.status,'SUBMITTED');assert.deepEqual(covered.protocols,['ΟΡ00000002','ΟΡ89370631']);
    assert.equal(classify(payload([['03/11/2026','18:00','18:02']],code),[record(first)]).status,'OVERLAP_CHANGED');
    assert.equal(classify(second,[record(first)]).status,'NEW');
    assert.equal(classify(first,[record(first,{submission_status:'TEMPORARY',is_final:false})]).status,'UNKNOWN');
    assert.equal(classify(first,[record(first,{reconciliation_required:true})]).status,'UNKNOWN');
    assert.equal(classify(first,[record(null)]).status,'UNKNOWN');
    const night=payload([['03/11/2026','23:59','00:02']],code);
    assert.equal(classify(payload([['04/11/2026','00:01','00:03']],code),[record(night)]).status,'OVERLAP_CHANGED');
    assert.equal(classify(payload([['04/11/2026','00:02','00:03']],code),[record(night)]).status,'NEW');
});

test('serialized persistent claims prevent different-fingerprint concurrent overlap and roll back failed claims',async()=>{
    let rows=[],tail=Promise.resolve();let serializationCount=0,fail=false;
    const transactionRunner=async work=>{
        const previous=tail;let unlock;tail=new Promise(resolve=>unlock=resolve);await previous;
        const session={draft:structuredClone(rows),inTransaction:()=>true};
        try{const result=await work(session);rows=session.draft;return result;}finally{unlock();}
    };
    const Log={find(){return {select(){return this;},limit(){return this;},session(s){this.s=s;return this;},
        async lean(){return structuredClone(this.s?.draft||rows);}};},
        async create(documents,{session}){session.draft.push(...structuredClone(documents));if(fail)throw Error('SYNTHETIC_WRITE_FAILURE');return documents;}};
    const serialize=async({session})=>{assert.equal(session.inTransaction(),true);serializationCount++;};
    const claim=p=>claimWtoSubmission({Log,code:'WTOOvA',scope:{team:'THA',company:'610000000000000000000001'},branch:'0000',payload:p,
        record:record(p,{submission_status:'TEMPORARY',is_final:false}),transactionRunner,serialize});
    const first=payload([['03/11/2026','18:00','18:01']]),changed=payload([['03/11/2026','18:00','18:02']]);
    const races=await Promise.allSettled([claim(first),claim(changed)]);
    assert.equal(races.filter(x=>x.status==='fulfilled').length,1);assert.equal(rows.length,1);
    assert.equal(races.find(x=>x.status==='rejected').reason.code,'WTO_SUBMISSION_UNKNOWN');
    await claim(payload([['17/11/2026','18:00','18:02']]));assert.equal(rows.length,2);
    const unchanged=JSON.stringify(rows);fail=true;
    await assert.rejects(claim(payload([['20/11/2026','18:00','18:01']])),/SYNTHETIC_WRITE_FAILURE/);
    assert.equal(JSON.stringify(rows),unchanged);assert.equal(serializationCount,4);
});
