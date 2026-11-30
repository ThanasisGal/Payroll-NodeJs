'use strict';
const crypto = require('node:crypto');
const A = require('./employeeHistoryAutomaticReconstructionApplyContract');
const C = require('./employeeHistoryAutomaticReconstructionContract');
const OPERATION = 'EMPLOYEE_HISTORY_APPROVED_XLSX_APPLY';
const FLAG = 'PAYROLL_EMPLOYEE_HISTORY_APPROVED_XLSX_APPLY_ENABLED';
const VERSION = 'approved-history-proposal:v6';
const transactionOptions = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' };
const proofs = new WeakSet();
const permittedFields = Object.freeze([...C.PROFILE_FIELDS, C.CHANGE, C.START, C.END, C.CONTRACT_END, C.DEPARTURE,
    'hmeromhnia_allaghs_orarioy_apo', 'hmeromhnia_allaghs_orarioy_eos']);
const enabled = (env = process.env) => env[FLAG] === 'true';
function failure(reason, statusCode = 409) {
    return Object.assign(Error(reason), { reason, code: `${OPERATION}_${reason}`, statusCode });
}
function exactKeys(value, keys) {
    return value && typeof value === 'object' && !Array.isArray(value) && A.equal(Object.keys(value).sort(), [...keys].sort());
}
function request(value) {
    if (!exactKeys(value, ['selection', 'completion']) || typeof value.selection !== 'string' ||
        value.selection && !/^(UPDATE:[a-f\d]{24}|INSERT:history-case-[A-Za-z\d_-]{24})$/i.test(value.selection) ||
        !exactKeys(value.completion, ['caseId', 'snapshotFingerprint', 'context', 'changes'])) throw failure('REQUEST', 400);
    return value;
}
function sign(payload, secret) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${data}.${crypto.createHmac('sha256', secret).update(data).digest('base64url')}`;
}
function verify(token, secret) {
    if (typeof token !== 'string' || token.length > 4096) throw failure('APPROVAL', 400);
    const [data, signature, extra] = token.split('.');
    if (!data || !signature || extra || !A.tokenMatches(signature, crypto.createHmac('sha256', secret).update(data).digest('base64url')))
        throw failure('APPROVAL', 409);
    let payload;
    try { payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { throw failure('APPROVAL'); }
    if (payload.version !== VERSION || !/^[a-f\d]{64}$/.test(payload.approvalId || '') || !Number.isSafeInteger(payload.expiresAt)) throw failure('APPROVAL');
    return payload;
}
function sealExecution(proof) { proofs.add(proof); return proof; }
function assertExecution(proof, { currentBefore, filter, employeeId, session, currentPatch, deleteCurrent }) {
    if (!proofs.has(proof) || !proof.isEnabled() || !session?.inTransaction() || deleteCurrent || Object.keys(currentPatch).length ||
        !A.equal(proof.current, currentBefore) || !A.equal(proof.scope, filter) || String(currentBefore._id) !== String(employeeId) ||
        !A.equal(currentBefore, { ...proof.originalCurrent,
            employee_profile_mutation_sequence: (proof.originalCurrent.employee_profile_mutation_sequence || 0) + 1 }) ||
        proof.payload.executionEnabled !== true || proof.payload.approved !== true || proof.payload.fingerprint !== proof.fingerprint ||
        proof.payload.binding.actorUserId !== proof.actorUserId || proof.payload.binding.employeeId !== String(employeeId) ||
        !A.equal(proof.payload.binding.scope, filter) || typeof proof.evidence !== 'string' || proof.evidence.length > 4000 || proof.declaration !== 'Ναι' ||
        !proof.rowApproval || proof.certification || proof.certificationApproval ||
        Object.keys(proof.patch).some(field => !permittedFields.includes(field) ||
            (require('./employeeHistoryRowApprovalService').blank(proof.patch[field]) &&
                !(field === C.END && proof.patch[field] === null && proof.explicit[field] === null))) ||
        proof.before.some(row => !C.SCOPE_FIELDS.every(field => row[field] === filter[field])) ||
        new Set(proof.before.map(row => String(row._id))).size !== proof.before.length)
        throw failure('BOUNDARY');
    if (Object.hasOwn(proof.patch, C.DEPARTURE) !== Boolean(proof.departureCorrection) ||
        proof.departureCorrection && (proof.operation !== 'UPDATE' ||
            proof.rowApproval.mode !== 'CORRECTION_EDITION' ||
            proof.departureCorrection.missing && !proof.evidence.trim() ||
            proof.departureCorrection.operation !== 'HISTORY_DEPARTURE_DATE_CORRECTION' ||
            !/^[a-f\d]{64}$/.test(proof.departureCorrection.plannerFingerprint || '') ||
            Object.keys(proof.departureCorrection.currentPatch).length &&
                (!proof.originalCurrent[C.DEPARTURE] ||
                !A.equal(proof.departureCorrection.currentPatch[C.DEPARTURE], proof.candidate[C.DEPARTURE])) ||
            // Bind the isolated temporal plan and every reviewed field to one
            // sealed candidate. The planner's narrow master patch stays intact.
            !A.equal(proof.departureCorrection.temporalPatch, Object.fromEntries(Object.entries(proof.patch)
                .filter(([field]) => [C.DEPARTURE, C.END].includes(field)))) ||
            proof.departureCorrection.candidateFingerprint !== A.hash(proof.candidate) ||
            Object.keys(proof.departureCorrection.currentPatch).some(field =>
                ![C.DEPARTURE, C.END, 'employment_departure_restore'].includes(field) ||
                field === C.END && !A.equal(proof.patch[C.END], proof.departureCorrection.currentPatch[C.END])) ||
            !A.equal(proof.candidate[C.DEPARTURE], new Date(proof.departureCorrection.newDeparture)))) throw failure('BOUNDARY');
    if (!A.equal(proof.candidate, { ...proof.reviewedOriginal, ...proof.patch })) throw failure('BOUNDARY');
    if (proof.operation === 'UPDATE') {
        if (!proof.before.some(row => String(row._id) === proof.targetHistoryId) ||
            !['PHYSICAL_UPDATE', 'CORRECTION_EDITION', 'APPROVAL_ONLY'].includes(proof.rowApproval.mode)) throw failure('BOUNDARY');
    } else if (proof.operation === 'INSERT') {
        if (proof.targetHistoryId !== null || proof.rowApproval.mode !== 'INSERT' ||
            proof.candidate.afora_proslhpsh !== false || proof.candidate.afora_allagh_oron_ergasias !== true ||
            !C.SCOPE_FIELDS.every(field => proof.candidate[field] === filter[field])) throw failure('BOUNDARY');
    } else throw failure('BOUNDARY');
}
module.exports = { VERSION, FLAG, OPERATION, enabled, failure, exactKeys, request, sign, verify,
    transactionOptions, permittedFields, sealExecution, assertExecution };
