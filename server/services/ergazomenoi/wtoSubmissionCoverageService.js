'use strict';
const mongoose = require('mongoose');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { inProfileTransaction, transactionCapability } = require('./employeeEmploymentProfileWriter');

const flatten = (code, payload) => (code === 'WTOOvA' ? require('./wtoOvertimeSubmissionService')
    : require('./wtoLeaveSubmissionService')).flattenPayloadFacts(payload);
const key = fact => JSON.stringify(fact);
function span(fact) {
    const base = Date.parse(fact.date + 'T00:00:00Z') / 60000;
    const clock = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '')
        ? Number(value.slice(0,2)) * 60 + Number(value.slice(3)) : null;
    const from = clock(fact.from), to = clock(fact.to);
    if (!Number.isFinite(base)) return null;
    if (from === null && to === null && !fact.from && !fact.to) return { start:base, end:base + 1440 };
    if (from === null || to === null || from === to) return null;
    return { start:base + from, end:base + to + (to < from ? 1440 : 0) };
}
function overlap(left, right) {
    if (left.afm !== right.afm) return false;
    const a=span(left), b=span(right);
    return !a || !b || a.start < b.end && b.start < a.end;
}

function classifySubmissionCoverage({ code, payload, records = [] }) {
    const facts = payload ? flatten(code, payload) : [];
    if (!facts.length) return { status:'EMPTY', submission_eligible:false, protocols:[] };
    const matched = new Set(), protocols = new Set();
    let changed = false, uncertain = false;
    for (const record of records) {
        if (record.document_status === 'CANCELLED' || record.submission_status === 'CANCELLED') continue;
        let stored;
        try { stored = flatten(code, record.request_payload); } catch { stored = []; }
        if (!stored.length) { uncertain = true; continue; }
        const relevant = stored.filter(old => facts.some(fact => overlap(old,fact)));
        if (!relevant.length) continue;
        const successful = record.submission_status === 'SUCCESS' && record.is_final === true &&
            record.document_status === 'ACTIVE' && record.protocol && record.reconciliation_required !== true;
        if (!successful) { uncertain = true; continue; }
        for (const old of relevant) {
            const same = facts.find(fact => key(fact) === key(old));
            if (same) { matched.add(key(same)); protocols.add(String(record.protocol)); }
            else changed = true;
        }
    }
    const status = uncertain ? 'UNKNOWN' : changed ? 'OVERLAP_CHANGED'
        : matched.size === facts.length ? 'SUBMITTED' : matched.size ? 'PARTIAL' : 'NEW';
    return { status, submission_eligible:status === 'NEW', matched_count:matched.size,
        total_count:facts.length, protocols:[...protocols].sort() };
}

async function loadSubmissionCoverage({ Log, code, scope, branch, payload, session = null }) {
    if (!payload) return classifySubmissionCoverage({code,payload});
    const facts = flatten(code,payload), dates=facts.map(fact=>fact.date).sort();
    if (!dates.length) return classifySubmissionCoverage({code,payload});
    const from=new Date(dates[0]+'T00:00:00Z'),to=new Date(dates.at(-1)+'T00:00:00Z');
    // Include adjacent dates for intervals crossing midnight and legacy records
    // without stored bounds. One company/branch read, never one per employee.
    from.setUTCDate(from.getUTCDate()-1);to.setUTCDate(to.getUTCDate()+1);
    let query=Log.find({team:scope.team,companykod_object:scope.company,ypokatasthma_kodikos:branch,
        submission_code:code,$or:mongoose.trusted([
            {employment_period_start:{$lte:to},employment_period_end:{$gte:from}},
            {employment_period_start:null},{employment_period_end:null}])})
        .select('request_payload submission_status document_status is_final protocol reconciliation_required')
        .limit(1001);
    if(session)query=query.session(session);
    const records=await query.lean();
    if(records.length>1000)return {status:'UNKNOWN',submission_eligible:false,protocols:[]};
    return classifySubmissionCoverage({code,payload,records});
}

function coverageError(coverage) {
    return Object.assign(new Error('Η υποβολή σταμάτησε επειδή υπάρχει προηγούμενη ίδια, επικαλυπτόμενη ή μη επιβεβαιωμένη προσπάθεια. ' +
        '1. Ελέγξτε την κατάσταση και τα πρωτόκολλα στην προεπισκόπηση. 2. Ζητήστε συμφωνία των αποτελεσμάτων πριν από νέα υποβολή. ' +
        'Δεν δημιουργήθηκε νέα υποβολή και δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: WTO_SUBMISSION_' + coverage.status + '.'),
    {code:'WTO_SUBMISSION_'+coverage.status,statusCode:409});
}

async function claimWtoSubmission({ Log, code, scope, branch, payload, record,
    connection = mongoose.connection, transactionRunner = work =>
        inProfileTransaction(connection,transactionCapability,work), serialize = claimCompanyPeriodSerialization }) {
    return transactionRunner(async session => {
        await serialize({connection,scope:{team:scope.team,company_kod:scope.company},session});
        const coverage=await loadSubmissionCoverage({Log,code,scope,branch,payload,session});
        if(coverage.status!=='NEW')throw coverageError(coverage);
        const created=await Log.create([record],{session});
        if(created.length!==1)throw coverageError({status:'CLAIM_FAILED'});
        return created[0];
    });
}
module.exports={classifySubmissionCoverage,loadSubmissionCoverage,claimWtoSubmission,coverageError};
