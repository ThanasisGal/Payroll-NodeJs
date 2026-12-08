'use strict';
const {buildCanonicalApologistikosRows}=require('./apologistikosPinakasControlReportService');
const {flattenCanonicalControlFacts,flattenWtoDailyPayloadFacts}=require('./wtoDailySubmissionProjectionService');

function compareCorrectiveWtoDaily({submission,baselineSnapshot,correctedRows}) {
    if(!submission || submission.submission_status!=='SUCCESS' || submission.is_final!==true ||
        submission.document_status!=='ACTIVE' || submission.reconciliation_required===true ||
        !submission.protocol || !submission.request_payload) return {status:'NOT_VERIFIED',requires_review:true};
    try {
        const canonical=buildCanonicalApologistikosRows({rows:correctedRows,employees:baselineSnapshot.employees||[]});
        if(canonical.some(row=>!/^\d{9}$/.test(row.afm)))return {status:'NOT_VERIFIED',requires_review:true};
        const before=flattenWtoDailyPayloadFacts(submission.request_payload),after=flattenCanonicalControlFacts(canonical);
        const key=row=>JSON.stringify(row),old=new Set(before.map(key)),next=new Set(after.map(key));
        const removed=before.filter(row=>!next.has(key(row))),added=after.filter(row=>!old.has(key(row)));
        const dates=[...new Set([...removed,...added].map(row=>row.date))].sort();
        return {status:dates.length?'CHANGED':'IDENTICAL',protocol:String(submission.protocol),
            requires_review:dates.length>0,changed_dates:dates,submitted_only:removed,corrected_only:added};
    }catch{return {status:'NOT_VERIFIED',protocol:String(submission.protocol),requires_review:true};}
}
module.exports={compareCorrectiveWtoDaily};
