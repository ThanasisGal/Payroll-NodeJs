const { ROW_FIELDS, fingerprintSnapshot, reconstructWeeklyRepoTransferDecision } = require('./apasxoliseisWeeklyRepoTransferDecisionReconstructionService');
const { applyError, validateApplyCommand, commandIdentity, validateApplySession } = require('./apasxoliseisWeeklyRepoTransferApplyCommandService');
const { PROPOSAL_VERSION, PROPOSAL_VERSION_V2 } = require('./apasxoliseisWeeklyRepoTransferSinglePairProposalService');

const APPLY_FIELDS = Object.freeze(['kathgoria_ergasias_apologistika','repo_apologistika','apologistiko_biblio','adeia_apologistika','kathgoria_adeias_apologistika','ores_apoysias_apologistika','apo_ora_01_apologistika','eos_ora_01_apologistika','apo_ora_02_apologistika','eos_ora_02_apologistika','apo_ora_03_apologistika','eos_ora_03_apologistika','ores_ergasias_apologistika','ores_pragmatikhs_ergasias_apologistika','ores_adeias_pistomenes_apologistika','ores_argias_pistomenes_apologistika','compensation_breakdown_apologistika']);
const APPLY_FIELD_TYPES = Object.freeze({
    kathgoria_ergasias_apologistika: 'string', repo_apologistika: 'boolean', apologistiko_biblio: 'boolean',
    adeia_apologistika: 'boolean', kathgoria_adeias_apologistika: 'string',
    ores_apoysias_apologistika: 'number', apo_ora_01_apologistika: 'string',
    eos_ora_01_apologistika: 'string', apo_ora_02_apologistika: 'string',
    eos_ora_02_apologistika: 'string', apo_ora_03_apologistika: 'string',
    eos_ora_03_apologistika: 'string', ores_ergasias_apologistika: 'number',
    ores_pragmatikhs_ergasias_apologistika: 'number',
    ores_adeias_pistomenes_apologistika: 'number',
    ores_argias_pistomenes_apologistika: 'number',
    compensation_breakdown_apologistika: 'object_or_null'
});
const APPLY_FIELD_SET = new Set(APPLY_FIELDS);
const CURRENT_GUARD_EXCLUDED_FIELDS = new Set(['_id','team','company_kod','ypokatasthma','kodikos','hmeromhnia','is_locked']);
const CURRENT_GUARD_FIELDS = Object.freeze(ROW_FIELDS.filter((field) => !CURRENT_GUARD_EXCLUDED_FIELDS.has(field)));
function isPlainObject(value) { if (!value || typeof value !== 'object' || Array.isArray(value)) return false; const prototype = Object.getPrototypeOf(value); return prototype === Object.prototype || prototype === null; }
function hasExpectedType(value, expectedType, { nullable = false } = {}) {
    if (value === null) return nullable || expectedType === 'object_or_null';
    if (expectedType === 'object_or_null') return isPlainObject(value);
    if (typeof value !== expectedType) return false;
    return expectedType !== 'number' || Number.isFinite(value);
}
function lean(query) { return query && typeof query.lean === 'function' ? query.lean() : query; }
function dateKey(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10); }
function equal(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function pick(values) { return Object.fromEntries(APPLY_FIELDS.map((field) => [field, values?.[field] === undefined ? null : values[field]])); }
function pickCurrentGuardValues(values) { return Object.fromEntries(CURRENT_GUARD_FIELDS.map((field) => [field, values?.[field] === undefined ? null : values[field]])); }
function validateCurrentApplyValues(values) {
    const result = {};
    for (const field of APPLY_FIELDS) {
        const value = values?.[field] === undefined ? null : values[field]; const expectedType = APPLY_FIELD_TYPES[field];
        if (!hasExpectedType(value, expectedType, { nullable: true })) throw applyError('INVALID_CURRENT_VALUE', 409);
        result[field] = value;
    }
    return Object.freeze(result);
}
function validateProposed(values) {
    if (!isPlainObject(values)) throw applyError('UNSUPPORTED_PROPOSED_FIELD', 409);
    const keys = Object.keys(values);
    if (keys.length !== APPLY_FIELDS.length || keys.some((field) => !APPLY_FIELD_SET.has(field)) || APPLY_FIELDS.some((field) => !Object.hasOwn(values, field))) throw applyError('UNSUPPORTED_PROPOSED_FIELD', 409);
    const result = {};
    for (const field of APPLY_FIELDS) {
        const value = values[field]; const expectedType = APPLY_FIELD_TYPES[field];
        if (field === 'compensation_breakdown_apologistika' && value !== null) throw applyError('INVALID_PROPOSED_VALUE', 409);
        if (!hasExpectedType(value, expectedType)) throw applyError('INVALID_PROPOSED_VALUE', 409);
        result[field] = value;
    }
    return Object.freeze(result);
}
function preflightWeeklyRepoTransferApplyPrepared({ session, payload, requestExecution = null,
    decision = null, decisionExecution = null, rebuilt, fingerprint = fingerprintSnapshot,
    currentRowById = null }) {
    const command = validateApplyCommand(payload); const scope = validateApplySession(session); const identity = commandIdentity(command);
    if (requestExecution) {
        if (requestExecution.command_identity === identity) return { execution: requestExecution, idempotent: true };
        throw applyError('REQUEST_ID_CONFLICT', 409);
    }
    if (!decision) throw applyError('DECISION_NOT_FOUND', 404);
    if (decision.decision_code !== 'APPROVE_PROPOSAL' || decision.decision_status !== 'RECORDED') throw applyError('DECISION_NOT_APPROVED', 409);
    if (decisionExecution) throw applyError('DECISION_ALREADY_APPLIED', 409);
    const immutableSnapshot = decision.canonical_snapshot;
    if (![PROPOSAL_VERSION, PROPOSAL_VERSION_V2].includes(immutableSnapshot?.proposal_version)) {
        throw applyError('LEGACY_RECORDED_DECISION_REQUIRES_REAPPROVAL', 409);
    }
    if (!rebuilt) throw applyError('STALE_FINGERPRINT', 409);
    if (rebuilt.fingerprint !== decision.snapshot_fingerprint || fingerprint(immutableSnapshot) !== decision.snapshot_fingerprint) throw applyError('STALE_FINGERPRINT', 409);
    const current = rebuilt.snapshot;
    if (String(current.source.prodhlomena_oraria_id) !== String(immutableSnapshot.source.prodhlomena_oraria_id) || String(decision.source_prodhlomena_oraria_id) !== String(immutableSnapshot.source.prodhlomena_oraria_id)) throw applyError('PAIR_IDENTITY_MISMATCH', 409);
    if (String(current.target.prodhlomena_oraria_id) !== String(immutableSnapshot.target.prodhlomena_oraria_id) || String(decision.target_prodhlomena_oraria_id) !== String(immutableSnapshot.target.prodhlomena_oraria_id)) throw applyError('PAIR_IDENTITY_MISMATCH', 409);
    for (const field of ['team','company_kod','ypokatasthma','employee_id','employee_kodikos']) if (String(current[field]) !== String(immutableSnapshot[field]) || String(decision[field]) !== String(immutableSnapshot[field])) throw applyError('SCOPE_MISMATCH', 409);
    if (dateKey(current.week_start) !== dateKey(immutableSnapshot.week_start) || dateKey(current.week_end) !== dateKey(immutableSnapshot.week_end) || dateKey(decision.week_start) !== dateKey(immutableSnapshot.week_start) || dateKey(decision.week_end) !== dateKey(immutableSnapshot.week_end)) throw applyError('SCOPE_MISMATCH', 409);
    if (!equal(current.source.current_values, immutableSnapshot.source.current_values)) throw applyError('SOURCE_STALE', 409);
    if (!equal(current.target.current_values, immutableSnapshot.target.current_values)) throw applyError('TARGET_STALE', 409);
    if (current.source.lock_state || immutableSnapshot.source.lock_state) throw applyError('SOURCE_LOCKED', 409);
    if (current.target.lock_state || immutableSnapshot.target.lock_state) throw applyError('TARGET_LOCKED', 409);
    const sourceAfter = validateProposed(immutableSnapshot.source.proposed_values); const targetAfter = validateProposed(immutableSnapshot.target.proposed_values);
    const sourceId = String(immutableSnapshot.source.prodhlomena_oraria_id);
    const targetId = String(immutableSnapshot.target.prodhlomena_oraria_id);
    const rowVersion = (id) => {
        const value = currentRowById instanceof Map ? currentRowById.get(id)?.__v : undefined;
        return Number.isInteger(value) ? value : undefined;
    };
    return { idempotent: false, plan: Object.freeze({ decision, scope,
        source: Object.freeze({ id: sourceId, date: immutableSnapshot.source.hmeromhnia,
            before: validateCurrentApplyValues(immutableSnapshot.source.current_values),
            after: sourceAfter,
            expected_current: Object.freeze(pickCurrentGuardValues(
                immutableSnapshot.source.current_values)), version: rowVersion(sourceId) }),
        target: Object.freeze({ id: targetId, date: immutableSnapshot.target.hmeromhnia,
            before: validateCurrentApplyValues(immutableSnapshot.target.current_values),
            after: targetAfter,
            expected_current: Object.freeze(pickCurrentGuardValues(
                immutableSnapshot.target.current_values)), version: rowVersion(targetId) }),
        actor: Object.freeze({ id: scope.created_by_user_id, name: scope.created_by_user_name,
            role: scope.created_by_user_role }), request_id: command.request_id,
        command_identity: identity }) };
}

async function preflightWeeklyRepoTransferApply({ session, payload, executionModel, decisionModel, reconstruct = reconstructWeeklyRepoTransferDecision, fingerprint = fingerprintSnapshot, dbSession = null }) {
    if (dbSession && !dbSession.inTransaction?.()) throw applyError('TRANSACTIONS_UNAVAILABLE', 503);
    const read = query => lean(dbSession ? query.session(dbSession) : query);
    const command = validateApplyCommand(payload); const scope = validateApplySession(session);
    const requestExecution = await read(executionModel.findOne({ team: scope.team,
        company_kod: scope.company_kod, request_id: command.request_id }));
    if (requestExecution) return preflightWeeklyRepoTransferApplyPrepared({ session,
        payload: command, requestExecution, fingerprint });
    const decision = await read(decisionModel.findOne({ _id: command.decision_id,
        team: scope.team, company_kod: scope.company_kod }));
    if (decision && ![PROPOSAL_VERSION, PROPOSAL_VERSION_V2].includes(
        decision.canonical_snapshot?.proposal_version)) {
        return preflightWeeklyRepoTransferApplyPrepared({ session, payload: command,
            decision, fingerprint });
    }
    const decisionExecution = decision ? await read(executionModel.findOne({ team: scope.team,
        company_kod: scope.company_kod, decision_id: command.decision_id })) : null;
    let rebuilt = null;
    if (decision?.canonical_snapshot) {
        const snapshot = decision.canonical_snapshot;
        rebuilt = await reconstruct({ scope, session: dbSession, command: { proposal_id: snapshot.proposal_id,
            expected_source_id: snapshot.source.prodhlomena_oraria_id,
            expected_target_id: snapshot.target.prodhlomena_oraria_id,
            expected_proposal_version: snapshot.proposal_version,
            expected_choice_code: snapshot.choice_code } });
    }
    return preflightWeeklyRepoTransferApplyPrepared({ session, payload: command,
        requestExecution, decision, decisionExecution, rebuilt, fingerprint });
}

module.exports = { APPLY_FIELDS, APPLY_FIELD_TYPES, CURRENT_GUARD_FIELDS, pick,
    pickCurrentGuardValues, validateCurrentApplyValues, validateProposed,
    preflightWeeklyRepoTransferApplyPrepared, preflightWeeklyRepoTransferApply };
