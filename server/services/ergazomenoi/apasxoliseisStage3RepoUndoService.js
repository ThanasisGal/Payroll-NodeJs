'use strict';

const { isDeepStrictEqual } = require('node:util');

function blocked() {
    throw Object.assign(new Error('Η αναίρεση σταμάτησε επειδή δεν επιβεβαιώθηκε η αρχική απόφαση ή έχουν μεταβληθεί τα στοιχεία που άλλαξε. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε το ιστορικό αλλαγών της ημέρας. 2. Ζητήστε έλεγχο από την υποστήριξη. Κωδικός αναφοράς: STAGE3_REPO_UNDO_CONFLICT.'),
    { code: 'STAGE3_REPO_UNDO_CONFLICT', statusCode: 409 });
}

// Persistence boundaries supply authoritative, scoped records. Later changes to
// unrelated fields are preserved; any later write to an affected field blocks.
function undoSnapshot(audit, { audits = [] } = {}) {
    const old = audit?.oldValues || {}, next = audit?.newValues || {};
    const set = Object.fromEntries(Object.entries(old).filter(([key]) => key !== '__stage3_before_v1'));
    if (old.__stage3_before_v1?.version !== 1) {
        const ambiguous=Object.keys(set).filter(key=>set[key]==='');
        for (const key of ambiguous) {
            // Only a prior exact write to this field is a witness. Never infer
            // false from the lossy legacy representation, nor invert hashes.
            const previous=audits.filter(a=>String(a._id)!==String(audit._id) &&
                +new Date(a.changedAt)<+new Date(audit.changedAt) &&
                (Object.hasOwn(a.oldValues||{},key)||Object.hasOwn(a.newValues||{},key)))
                .sort((a,b)=>+new Date(b.changedAt)-+new Date(a.changedAt));
            const witness=previous[0];
            let exact=witness?.oldValues?.__stage3_before_v1?.version===1;
            const restored=/^RESTORE FROM AUDIT ([a-f0-9]{24})$/.exec(witness?.reason||'');
            if(restored) {
                const original=audits.find(a=>String(a._id)===restored[1]);
                if(original) {
                    const value=original.oldValues?.[key];
                    const present=Object.hasOwn(original.oldValues||{},key);
                    const originalExact=original.oldValues?.__stage3_before_v1?.version===1 || (present && value!=='');
                    exact=originalExact && present && Object.hasOwn(witness.newValues||{},key) && isDeepStrictEqual(value,witness.newValues[key]);
                    if(!present && Object.hasOwn(original.newValues||{},key) && !Object.hasOwn(witness.newValues||{},key) &&
                        isDeepStrictEqual(witness.oldValues?.[key],original.newValues[key]))exact=true;
                }
            }
            const present=Object.hasOwn(witness?.newValues||{},key), value=witness?.newValues?.[key];
            if(!exact || (present && value!==null && value!=='')) throw Object.assign(new Error('Η προηγούμενη κατάσταση της ημέρας δεν αποδεικνύεται από τις διαθέσιμες καταγραφές. Η αναίρεση σταμάτησε για να μη χαθούν στοιχεία. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε την προηγούμενη απόφαση και το ιστορικό της ημέρας. 2. Ζητήστε μεμονωμένη διορθωτική απόφαση από τον εξουσιοδοτημένο υπεύθυνο. Αναφορά: STAGE3_UNDO_PRIOR_STATE_UNPROVEN.'),{code:'STAGE3_UNDO_PRIOR_STATE_UNPROVEN',statusCode:409});
            if(present)set[key]=value;else delete set[key];
        }
    }
    return { set, unset: Object.keys(next).filter(key => !Object.hasOwn(set,key)) };
}
function matchesClassification(row, classification) {
    return classification === 'REST_REPO' ? row.repo_apologistika === true && row.kathgoria_ergasias_apologistika === 'ΑΝ'
        : ['LEAVE','SICKNESS','ABSENCE','NON_WORK'].includes(classification) && require('./apasxoliseisStage3FingerprintService').positiveClassification(row) === classification;
}
function planStage3RepoUndo({ row, decision, audits = [] }) {
    if (!decision || decision.action !== 'STAGE3_DAILY_RESOLVED' ||
        !matchesClassification(row,decision.final_classification) ||
        String(decision.prodhlomena_oraria_id) !== String(row._id)) blocked();
    const candidates = audits.filter(audit => matchesClassification(audit.newValues || {},decision.final_classification) &&
        audit.reason === decision.reason_or_notes &&
        audit.changedBy === decision.performed_by_user_name &&
        new Date(audit.changedAt) <= new Date(decision.performed_at));
    const audit = candidates.sort((a, b) => new Date(b.changedAt) - new Date(a.changedAt))[0];
    if (!audit) blocked();
    const snapshot=undoSnapshot(audit,{audits});
    const fields = [...new Set([...Object.keys(snapshot.set), ...Object.keys(audit.newValues || {})])];
    if (!fields.length || fields.some(key => !isDeepStrictEqual(row[key], audit.newValues[key]))) blocked();
    if (audits.some(later => String(later._id) !== String(audit._id) &&
        new Date(later.changedAt) >= new Date(audit.changedAt) && fields.some(key =>
            Object.hasOwn(later.oldValues || {}, key) || Object.hasOwn(later.newValues || {}, key)))) blocked();
    return { audit_id: String(audit._id), fields };
}

module.exports = { planStage3RepoUndo, undoSnapshot };

// Read-only compatibility with earlier undo audits which retained the row lock.
// A later explicit lock/classification change invalidates this exact evidence.
function annotateReopenedRepoUndoRows(rows, audits, decisions) {
    const pendingIds = new Set(rows.filter(row => row.is_locked === true &&
        row.repo_apologistika !== true && row.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE')
        .map(row => String(row._id)));
    if (!pendingIds.size) return rows;
    // Group this invocation's already scoped evidence once. Keep each group's
    // input order so the existing stable timestamp sorts retain their tie rules.
    const historyByRow = new Map(), decisionsByRow = new Map();
    for (const audit of audits) {
        const id = String(audit.prodhlomena_oraria_id);
        if (!pendingIds.has(id)) continue;
        if (!historyByRow.has(id)) historyByRow.set(id, []);
        historyByRow.get(id).push(audit);
    }
    for (const decision of decisions || []) {
        if (decision.action !== 'STAGE3_DAILY_RESOLVED') continue;
        const id = String(decision.prodhlomena_oraria_id);
        if (!pendingIds.has(id)) continue;
        if (!decisionsByRow.has(id)) decisionsByRow.set(id, []);
        decisionsByRow.get(id).push(decision);
    }
    for (const row of rows) {
        if (row.is_locked !== true || row.repo_apologistika === true ||
            row.kathgoria_adeias_apologistika !== 'POSSIBLE_LEAVE') continue;
        const history = (historyByRow.get(String(row._id)) || []).slice()
            .sort((a, b) => new Date(b.changedAt) - new Date(a.changedAt));
        const undo = history.find(a => Object.hasOwn(a.newValues || {}, 'is_locked') ||
            Object.hasOwn(a.newValues || {}, 'repo_apologistika'));
        const match = /^RESTORE FROM AUDIT ([a-f0-9]{24})$/.exec(undo?.reason || '');
        const original = match && history.find(a => String(a._id) === match[1]);
        const decision = (decisionsByRow.get(String(row._id)) || []).slice()
            .sort((a, b) => new Date(b.performed_at) - new Date(a.performed_at))[0];
        if (original && decision?.final_classification === 'REST_REPO' &&
            original.newValues?.repo_apologistika === true &&
            original.oldValues?.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE' &&
            original.reason === decision.reason_or_notes && original.changedBy === decision.performed_by_user_name &&
            undo.oldValues?.repo_apologistika === true && undo.newValues?.repo_apologistika === false &&
            undo.newValues?.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE' &&
            new Date(undo.changedAt) >= new Date(decision.performed_at) &&
            new Date(row.locked_at).getTime() === new Date(undo.newValues.locked_at).getTime()) {
            row.weekly_rest_reopened_after_undo = true;
        }
    }
    return rows;
}
module.exports.annotateReopenedRepoUndoRows = annotateReopenedRepoUndoRows;

// Cancel a proven current decision; never reconstruct an unknown prior value.
function planRestoreForDecision({row,decision,audits=[]}) {
    if (!decision || decision.action !== 'STAGE3_DAILY_RESOLVED' ||
        String(decision.prodhlomena_oraria_id)!==String(row._id) ||
        !matchesClassification(row,decision.final_classification) || row.is_locked!==true ||
        row.locked_by!==decision.performed_by_user_name) blocked();
    const audit=audits.filter(a=>a.reason===decision.reason_or_notes && a.changedBy===decision.performed_by_user_name &&
        matchesClassification(a.newValues||{},decision.final_classification) && +new Date(a.changedAt)<=+new Date(decision.performed_at))
        .sort((a,b)=>+new Date(b.changedAt)-+new Date(a.changedAt))[0];
    if(!audit || !Number.isFinite(+new Date(row.locked_at)) ||
        +new Date(row.locked_at)>+new Date(decision.performed_at) ||
        +new Date(row.locked_at)<+new Date(audit.changedAt)-5000) blocked();
    const fields=Object.keys(audit.newValues||{});
    if(fields.some(k=>!isDeepStrictEqual(row[k],audit.newValues[k])) ||
        audits.some(a=>String(a._id)!==String(audit._id) && +new Date(a.changedAt)>=+new Date(audit.changedAt) &&
            [...fields,'locked_at','locked_by'].some(k=>Object.hasOwn(a.oldValues||{},k)||Object.hasOwn(a.newValues||{},k)))) blocked();
    return {audit_id:String(audit._id),fields};
}
function restoreForDecisionSnapshot(audit) {
    return {set:{apologistiko_biblio:false},unset:Object.keys(audit.newValues||{}).filter(k=>
        k.endsWith('_apologistika') && !k.startsWith('cards_'))};
}
module.exports.planRestoreForDecision=planRestoreForDecision;
module.exports.restoreForDecisionSnapshot=restoreForDecisionSnapshot;
