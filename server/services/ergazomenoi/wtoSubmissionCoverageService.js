'use strict';
const mongoose = require('mongoose');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { inProfileTransaction, transactionCapability } = require('./employeeEmploymentProfileWriter');
const { addDays, civilDate, localBoundary, cut } = require('./employmentTimeIntervals');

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

async function loadCoverageRecords({ Log, code, scope, branch, fromDate, toDate, session }) {
    const from = new Date(fromDate + 'T00:00:00Z'), to = new Date(toDate + 'T00:00:00Z');
    // Include adjacent dates for intervals crossing midnight and legacy records
    // without stored bounds. One company/branch read, never one per employee.
    from.setUTCDate(from.getUTCDate()-1);to.setUTCDate(to.getUTCDate()+1);
    let query=Log.find({team:scope.team,companykod_object:scope.company,ypokatasthma_kodikos:branch,
        submission_code:code,$or:[
            {employment_period_start:mongoose.trusted({$lte:to}),employment_period_end:mongoose.trusted({$gte:from})},
            {employment_period_start:null},{employment_period_end:null}]})
        .select('request_payload submission_status document_status is_final protocol reconciliation_required is_cancelled ' +
            'submit_date environment employment_period_start employment_period_end')
        .limit(1001);
    if(session)query=query.session(session);
    return query.lean();
}

function exactProtocolSpan(fact) {
    const minutes = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value || '')
        ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;
    const from = minutes(fact.from), to = minutes(fact.to);
    if (from === null || to === null || to <= from) return null;
    try {
        const start = localBoundary(fact.date, 0), end = localBoundary(addDays(fact.date, 1), 0);
        if (end - start !== 86400) return null;
        return { start: start + from * 60, end: start + to * 60 };
    } catch { return null; }
}

const active = record => record.submission_status === 'SUCCESS' && record.is_final === true &&
    record.document_status === 'ACTIVE' && Boolean(record.protocol) && record.reconciliation_required !== true;
const cancelled = record => record.document_status === 'CANCELLED' || record.submission_status === 'CANCELLED' ||
    record.is_cancelled === true;
const related = record => record.request_payload?.WTOS?.WTO?.[0];
const iso = value => value == null ? null : require('../../utils/date/mondaySundayWeek').dateKeyUtc(value);
const clockDate = value => value && typeof value === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(value)
    ? value.split('/').reverse().join('-') : null;

function indexOvertimeProtocols(records, environment) {
    const selected = records.filter(record => !environment || !record.environment ||
        String(record.environment).toLowerCase() === String(environment).toLowerCase());
    const knownEnvironment = record => !environment || Boolean(record.environment);
    const byProtocol = Map.groupBy(selected, record => String(record.protocol || ''));
    const replacements = new Map(), uncertain = new Set();
    const index = new Map(), ambiguous = [];
    for (const record of selected) {
        const relation = related(record);
        if (cancelled(record) || !active(record) || !knownEnvironment(record) || !relation?.f_rel_protocol) continue;
        const originals = (byProtocol.get(String(relation.f_rel_protocol)) ?? []).filter(old => {
            const submitted = old.submit_date && new Date(old.submit_date).getTime() / 1000;
            return old !== record && Number.isFinite(submitted) && civilDate(submitted) === clockDate(relation.f_rel_date);
        });
        if (originals.length !== 1) { uncertain.add(record); continue; }
        if (!replacements.has(originals[0])) replacements.set(originals[0], []);
        replacements.get(originals[0]).push(record);
    }
    for (const peers of replacements.values()) if (peers.length > 1) peers.forEach(record => uncertain.add(record));
    for (const record of selected) {
        if (cancelled(record) || (replacements.get(record)?.length === 1 && !uncertain.has(replacements.get(record)[0]))) continue;
        let facts;
        try { facts = flatten('WTOOvA', record.request_payload); } catch { facts = []; }
        if (!facts.length) {
            ambiguous.push({ from: iso(record.employment_period_start), through: iso(record.employment_period_end) });
            continue;
        }
        for (const fact of facts) {
            if (!/^\d{9}$/.test(fact.afm || '') || !/^\d{4}-\d{2}-\d{2}$/.test(fact.date || '')) {
                ambiguous.push({ from: iso(record.employment_period_start), through: iso(record.employment_period_end) });
                continue;
            }
            const range = exactProtocolSpan(fact);
            const key = fact.afm + '|' + fact.date;
            if (!index.has(key)) index.set(key, []);
            const trusted = Boolean(range) && fact.type === 'ΥΠ' && active(record) &&
                knownEnvironment(record) && !uncertain.has(record);
            index.get(key).push({ ...range, trusted, protocol: record.protocol || null,
                submitAt: record.submit_date ? new Date(record.submit_date).getTime() / 1000 : null });
            // Legacy reversed clocks have unknown midnight semantics. Protect the adjacent date too.
            if (!range && fact.to <= fact.from && fact.date) {
                try {
                    const next = fact.afm + '|' + addDays(fact.date, 1);
                    if (!index.has(next)) index.set(next, []);
                    index.get(next).push({ trusted: false, protocol: record.protocol || null });
                } catch { ambiguous.push({ from: null, through: null }); }
            }
        }
    }
    return { index, ambiguous };
}

function projectOvertimeCoverage(targets, records, environment, overflow = false) {
    const { index, ambiguous } = indexOvertimeProtocols(records, environment);
    return targets.map(target => {
        const relevant = (index.get(target.afm + '|' + target.date) ?? []).filter(item =>
            item.start == null || item.start < target.end && target.start < item.end);
        const unknown = overflow || ambiguous.some(item => (!item.from || item.from <= target.date) &&
            (!item.through || item.through >= target.date));
        return cut(target, relevant.flatMap(item => [item.start, item.end])).map(part => {
            const matches = relevant.filter(item => item.start == null || item.start < part.end && part.start < item.end);
            const covered = matches.filter(item => item.trusted);
            const state = unknown || matches.some(item => !item.trusted) ? 'UNKNOWN' :
                covered.length ? 'COVERED' : 'UNCOVERED';
            const protocols = [...new Set(matches.map(item => item.protocol).filter(Boolean))].sort();
            return { ...part, coverage: state, protocols,
                timely: covered.some(item => Number.isSafeInteger(item.submitAt) &&
                    item.submitAt >= part.end && item.submitAt < part.deadline) };
        });
    });
}

async function loadOvertimeCoverage({ Log, scope, branch, targets, fromDate, toDate, environment, session }) {
    if (!targets.length) return { parts: [], revision: null };
    const records = await loadCoverageRecords({ Log, code: 'WTOOvA', scope, branch, fromDate, toDate, session });
    const revision = require('./apasxoliseisPeriodFrozenSnapshotService').hashCanonical(records.map(record =>
        [String(record._id), record.environment, record.protocol, record.document_status, record.submission_status,
            record.is_final, record.is_cancelled, record.reconciliation_required, record.submit_date])
        .sort(([left], [right]) => left.localeCompare(right)));
    return { parts: projectOvertimeCoverage(targets, records.length > 1000 ? [] : records,
        environment, records.length > 1000), revision };
}

async function loadSubmissionCoverage({ Log, code, scope, branch, payload, session = null, environment }) {
    if (!payload) return classifySubmissionCoverage({code,payload});
    const facts = flatten(code,payload), dates=facts.map(fact=>fact.date).sort();
    if (!dates.length) return classifySubmissionCoverage({code,payload});
    const records = await loadCoverageRecords({ Log, code, scope, branch, fromDate: dates[0], toDate: dates.at(-1), session });
    if(records.length>1000)return {status:'UNKNOWN',submission_eligible:false,protocols:[]};
    if (code === 'WTOOvA') {
        const targets = facts.map(fact => ({ ...fact, ...exactProtocolSpan(fact) }));
        if (targets.some(item => !Number.isSafeInteger(item.start))) return { status: 'UNKNOWN', submission_eligible: false, protocols: [] };
        const slices = projectOvertimeCoverage(targets, records, environment);
        const portions = slices.flat();
        const allCovered = portions.every(item => item.coverage === 'COVERED');
        const status = portions.some(item => item.coverage === 'UNKNOWN') ? 'UNKNOWN' : allCovered ? 'SUBMITTED' :
            portions.some(item => item.coverage === 'COVERED') ? 'PARTIAL' : 'NEW';
        return { status, submission_eligible: status === 'NEW',
            matched_count: slices.filter(items => items.every(item => item.coverage === 'COVERED')).length,
            total_count: facts.length, protocols: [...new Set(portions.flatMap(item => item.protocols))].sort() };
    }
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
        const coverage=await loadSubmissionCoverage({Log,code,scope,branch,payload,session,environment:record.environment});
        if(coverage.status!=='NEW')throw coverageError(coverage);
        const created=await Log.create([record],{session});
        if(created.length!==1)throw coverageError({status:'CLAIM_FAILED'});
        return created[0];
    });
}
module.exports={classifySubmissionCoverage,loadSubmissionCoverage,claimWtoSubmission,coverageError,
    loadOvertimeCoverage, projectOvertimeCoverage, exactProtocolSpan};
