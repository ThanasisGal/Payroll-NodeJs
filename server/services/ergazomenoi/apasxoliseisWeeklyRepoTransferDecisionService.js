const mongoose = require('mongoose');
const crypto = require('crypto');
const DecisionModel = require('../../models/apasxoliseisWeeklyRepoTransferDecision');
const { fenceEmployeeHistoryReferences } =
    require('./employeeHistoryReferenceWriteFenceService');
const PolicyApprovalModel = require('../../models/apasxoliseisPolicyPreviewApproval');
const { validateSessionScope } = require('./apasxoliseisPolicyPreviewApprovalService');
const { reconstructWeeklyRepoTransferDecision } = require('./apasxoliseisWeeklyRepoTransferDecisionReconstructionService');
const { getAtomicPeriodRangeDiagnostic } = require('./apasxoliseisWeeklyRepoTransferAtomicPageProjectionService');
const {
    buildAtomicReusableCriteriaV5,
    isEffectiveForBothMembers
} = require('./apasxoliseisWeeklyRepoTransferAtomicReusableDecisionService');
const {
    CRITICAL_EMPLOYMENT_DECISION_ROLES,
    isCriticalEmploymentDecisionRoleAllowed
} = require('./apasxoliseisCriticalActionAuthorizationService');

const DECISION_CODES = Object.freeze(['APPROVE_PROPOSAL', 'REJECT_PROPOSAL', 'NEEDS_MORE_REVIEW']);
const DECISION_ALLOWED_ROLES = CRITICAL_EMPLOYMENT_DECISION_ROLES;
const COMMAND_KEYS = Object.freeze(['proposal_id','expected_source_id','expected_target_id','expected_proposal_version','expected_choice_code','decision_code','notes','request_id']);
const MAX_COMMAND_BYTES = 16 * 1024;

function errorWithStatus(message, statusCode, code = 'INVALID_REPO_DECISION_COMMAND') { const error = new Error(message); error.statusCode = statusCode; error.code = code; return error; }
function decisionAuthorizationError() {
    const error = errorWithStatus('Δεν έχετε δικαίωμα καταγραφής απόφασης.', 403);
    error.code = 'DECISION_NOT_AUTHORIZED';
    return error;
}
function text(value, max) { return String(value ?? '').trim().slice(0, max); }
function isWeeklyRepoTransferDecisionRoleAllowed(role) {
    return isCriticalEmploymentDecisionRoleAllowed(role);
}
function assertWeeklyRepoTransferDecisionAuthorization(session = {}) {
    let scope;
    try {
        scope = validateSessionScope(session);
    } catch {
        throw decisionAuthorizationError();
    }
    if (!isWeeklyRepoTransferDecisionRoleAllowed(scope.created_by_user_role)) {
        throw decisionAuthorizationError();
    }
    return scope;
}
function validateCommand(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw errorWithStatus('Μη έγκυρη εντολή απόφασης.', 400);
    let bytes; try { bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8'); } catch { throw errorWithStatus('Μη έγκυρη εντολή απόφασης.', 400); }
    if (bytes > MAX_COMMAND_BYTES) throw errorWithStatus('Η εντολή απόφασης υπερβαίνει το επιτρεπτό μέγεθος.', 413, 'REPO_DECISION_COMMAND_TOO_LARGE');
    const unknown = Object.keys(payload).filter((key) => !COMMAND_KEYS.includes(key));
    if (unknown.length || Object.keys(payload).some((key) => key.startsWith('$') || key.includes('.'))) throw errorWithStatus('Η εντολή περιέχει μη επιτρεπτά πεδία.', 400, 'REPO_DECISION_FIELDS_NOT_ALLOWED');
    const command = {
        proposal_id: text(payload.proposal_id, 200), expected_source_id: text(payload.expected_source_id, 50),
        expected_target_id: text(payload.expected_target_id, 50), expected_proposal_version: text(payload.expected_proposal_version, 100),
        expected_choice_code: text(payload.expected_choice_code, 100), decision_code: text(payload.decision_code, 50).toUpperCase(),
        notes: text(payload.notes, 2001), request_id: text(payload.request_id, 100)
    };
    if (!command.proposal_id || !command.expected_proposal_version || !command.expected_choice_code || !command.request_id) throw errorWithStatus('Λείπουν απαραίτητα στοιχεία της απόφασης.', 400, 'REPO_DECISION_FIELDS_REQUIRED');
    if (!mongoose.isValidObjectId(command.expected_source_id) || !mongoose.isValidObjectId(command.expected_target_id) || command.expected_source_id === command.expected_target_id) throw errorWithStatus('Μη έγκυρες εγγραφές της πρότασης.', 400, 'REPO_DECISION_ROWS_INVALID');
    if (!DECISION_CODES.includes(command.decision_code)) throw errorWithStatus('Η απόφαση δεν υποστηρίζεται.', 400, 'REPO_DECISION_CHOICE_INVALID');
    if (command.notes.length > 2000) throw errorWithStatus('Οι σημειώσεις υπερβαίνουν το επιτρεπτό μήκος.', 400, 'REPO_DECISION_NOTES_TOO_LONG');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,99}$/.test(command.request_id)) throw errorWithStatus('Μη έγκυρο request_id.', 400, 'REPO_DECISION_REQUEST_ID_INVALID');
    return command;
}
function scopeFromSession(session) {
    const base = assertWeeklyRepoTransferDecisionAuthorization(session);
    return {
        ...base,
        year: text(session.yearInUse, 10),
        company_kodikos: text(session.companyKodikos, 100)
    };
}
function isDuplicateKey(error) { return error?.code === 11000 || error?.name === 'MongoServerError' && error?.code === 11000; }
function commandIdentity(command) {
    const normalized = COMMAND_KEYS.reduce((result, key) => {
        if (key !== 'request_id') result[key] = command[key];
        return result;
    }, {});
    return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
function presentation(record, currentFingerprint = null) { return { id: String(record._id || ''), proposal_id: record.proposal_id, decision_code: record.decision_code, decision_status: record.decision_status, notes: record.notes || '', ypokatasthma: record.ypokatasthma, employee_kodikos: record.employee_kodikos, week_start: record.week_start, week_end: record.week_end, created_by_user_name: record.created_by_user_name, created_at: record.created_at, is_current: Boolean(currentFingerprint && record.snapshot_fingerprint === currentFingerprint) }; }

async function createWeeklyRepoTransferDecision({ session, payload, decisionModel = DecisionModel, approvalModel = PolicyApprovalModel,
    reconstruct = reconstructWeeklyRepoTransferDecision, periodGuard, mutationRunner,
    referenceFence = fenceEmployeeHistoryReferences,
    revalidateInTransaction = false,
    claimReconstructedInputs = false,
    preloadedDecisionByRequestId = null, preloadedDecisionByProposalIdentity = null, dbSession = null }) {
    if (dbSession && (!dbSession.inTransaction?.() || mutationRunner))
        throw errorWithStatus('TRANSACTIONS_UNAVAILABLE', 503, 'TRANSACTIONS_UNAVAILABLE');
    const read = query => (dbSession ? query.session(dbSession) : query).lean();
    const scope = scopeFromSession(session); const command = validateCommand(payload);
    const normalizedCommandIdentity = commandIdentity(command);
    const retry = !dbSession && preloadedDecisionByRequestId instanceof Map
        ? preloadedDecisionByRequestId.get(command.request_id) || null
        : await read(decisionModel.findOne({
        team: scope.team,
        company_kod: scope.company_kod,
        request_id: command.request_id
    }));
    if (retry) {
        if (retry.command_identity === normalizedCommandIdentity) return { decision: presentation(retry, retry.snapshot_fingerprint), idempotent: true };
        throw errorWithStatus('Το αναγνωριστικό αιτήματος έχει ήδη χρησιμοποιηθεί.', 409, 'REPO_DECISION_REQUEST_ID_CONFLICT');
    }
    const initial = await reconstruct({ scope, command, session: dbSession });
    const final = await reconstruct({ scope, command, session: dbSession });
    if (typeof periodGuard === 'function') {
        await periodGuard({
            ypokatasthma: final.snapshot?.ypokatasthma || final.group?.ypokatasthma,
            week_start: final.snapshot?.week_start,
            week_end: final.snapshot?.week_end,
            source_date: final.snapshot?.source?.hmeromhnia,
            target_date: final.snapshot?.target?.hmeromhnia
        });
    }
    if (initial.fingerprint !== final.fingerprint) throw errorWithStatus('Τα στοιχεία της πρότασης έχουν αλλάξει. Ανανεώστε τον έλεγχο πριν καταγράψετε απόφαση.', 409, 'REPO_DECISION_INPUT_CHANGED');
    if (command.decision_code !== 'APPROVE_PROPOSAL' &&
        final.group?.decision_grain === 'ATOMIC_LINKED_SET') {
        const reusable = buildAtomicReusableCriteriaV5(final.group);
        if (!reusable.fingerprint) {
            throw errorWithStatus('Η πρόταση δεν είναι ασφαλής για έλεγχο επαναχρησιμοποιήσιμης πολιτικής.', 409, 'REPO_REUSABLE_PROPOSAL_NOT_ELIGIBLE');
        }
        const reusableCandidates = await read(approvalModel.find({
            team: scope.team,
            company_kod: scope.company_kod,
            ypokatasthma: final.group.ypokatasthma,
            reuse_scope: 'FUTURE_IDENTICAL',
            reuse_status: 'ACTIVE',
            decision_status: 'RECORDED',
            decision_type: 'APPROVE_PROPOSAL',
            $or: [
                { reuse_fingerprint: reusable.fingerprint },
                { reuse_fingerprints: mongoose.trusted({ $in: [reusable.fingerprint] }) }
            ]
        }).select('_id reuse_effective_from reuse_effective_to'));
        const applicable = reusableCandidates.find((approval) =>
            isEffectiveForBothMembers(approval, reusable.validation.canonical_items)
        );
        if (applicable) {
            const error = errorWithStatus(
                'Υπάρχει ενεργή επαναχρησιμοποιήσιμη έγκριση για την πρόταση και πρέπει πρώτα να ανακληθεί.',
                409
            );
            error.code = 'ACTIVE_ATOMIC_REUSABLE_APPROVAL_ALREADY_APPLIES';
            error.existingApproval = { _id: applicable._id };
            throw error;
        }
    }
    const snapshot = final.snapshot;
    const existingDecision = !dbSession && preloadedDecisionByProposalIdentity instanceof Map
        ? preloadedDecisionByProposalIdentity.get(final.fingerprint) || null
        : await read(decisionModel.findOne({
        team: scope.team,
        company_kod: scope.company_kod,
        ypokatasthma: snapshot.ypokatasthma,
        proposal_identity: final.fingerprint,
        decision_status: 'RECORDED'
    }));
    if (existingDecision) throw errorWithStatus('Έχει ήδη καταγραφεί απόφαση για αυτή την πρόταση.', 409, 'REPO_DECISION_ALREADY_RECORDED');
    const record = {
        proposal_identity: final.fingerprint, proposal_id: snapshot.proposal_id, canonical_group_key: snapshot.canonical_group_key,
        snapshot_version: snapshot.snapshot_version, snapshot_fingerprint: final.fingerprint, canonical_snapshot: snapshot,
        decision_code: command.decision_code, decision_status: 'RECORDED', notes: command.notes, request_id: command.request_id,
        command_identity: normalizedCommandIdentity,
        team: scope.team, company_kod: scope.company_kod, ypokatasthma: snapshot.ypokatasthma,
        employee_id: snapshot.employee_id, employee_kodikos: snapshot.employee_kodikos,
        week_start: new Date(`${snapshot.week_start}T00:00:00.000Z`), week_end: new Date(`${snapshot.week_end}T00:00:00.000Z`),
        source_prodhlomena_oraria_id: snapshot.source.prodhlomena_oraria_id, target_prodhlomena_oraria_id: snapshot.target.prodhlomena_oraria_id,
        created_by_user_id: scope.created_by_user_id, created_by_user_name: scope.created_by_user_name, created_by_user_role: scope.created_by_user_role
    };
    try {
        const createRecord = async (dbSession = null) => {
            if (revalidateInTransaction) {
                if (!dbSession?.inTransaction()) throw errorWithStatus(
                    'Η απόφαση δεν αποθηκεύτηκε επειδή δεν είναι διαθέσιμη η ασφαλής καταγραφή.\n1. Ανανεώστε τη σελίδα.\n2. Δοκιμάστε ξανά ή επικοινωνήστε με τον διαχειριστή.\nΚωδικός αναφοράς: REPO_DECISION_TRANSACTION_REQUIRED.',
                    503, 'REPO_DECISION_TRANSACTION_REQUIRED');
                // The caller already owns the existing period fence.
                // Rebuild from that transaction's snapshot on EVERY driver retry.
                const current = await reconstruct({ scope, command, session: dbSession });
                if (current.fingerprint !== final.fingerprint) throw errorWithStatus(
                    'Η πρόταση μεταφοράς ρεπό άλλαξε πριν αποθηκευτεί η απόφασή σας. Η καταγραφή σταμάτησε για να ελεγχθούν τα νέα στοιχεία. Δεν αποθηκεύτηκε καμία αλλαγή.\n1. Ανανεώστε τον έλεγχο απασχολήσεων.\n2. Ελέγξτε τη νέα πρόταση και καταχωρίστε ξανά την απόφασή σας.\nΚωδικός αναφοράς: REPO_DECISION_INPUT_CHANGED.',
                    409, 'REPO_DECISION_INPUT_CHANGED');
                if (claimReconstructedInputs) await require('./apasxoliseisWeeklyRepoTransferInputWriteFenceService')
                    .claimWeeklyRepoTransferInputs({ rebuilt: current, scope, session: dbSession });
            }
            await referenceFence({ collectionName: 'Apasxoliseis_Weekly_Repo_Transfer_Decisions',
                documents: [record], session: dbSession });
            if (!dbSession) return decisionModel.create(record);
            const created = await decisionModel.create([record], { session: dbSession });
            return Array.isArray(created) ? created[0] : created;
        };
        const created = dbSession ? await createRecord(dbSession) : typeof mutationRunner === 'function'
            ? await mutationRunner((dbSession) => createRecord(dbSession))
            : await createRecord();
        if (!dbSession && preloadedDecisionByRequestId instanceof Map) {
            preloadedDecisionByRequestId.set(command.request_id, created);
        }
        if (!dbSession && preloadedDecisionByProposalIdentity instanceof Map) {
            preloadedDecisionByProposalIdentity.set(final.fingerprint, created);
        }
        return { decision: presentation(created, final.fingerprint), idempotent: false };
    }
    catch (error) {
        if (dbSession || !isDuplicateKey(error)) throw error;
        const racedRetry = await read(decisionModel.findOne({ team: scope.team, company_kod: scope.company_kod, request_id: command.request_id }));
        if (racedRetry && racedRetry.command_identity === normalizedCommandIdentity) return { decision: presentation(racedRetry, racedRetry.snapshot_fingerprint), idempotent: true };
        throw errorWithStatus('Έχει ήδη καταγραφεί απόφαση για αυτή την πρόταση.', 409, 'REPO_DECISION_ALREADY_RECORDED');
    }
}

function parseDate(value, label) { const key = text(value, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw errorWithStatus(`Μη έγκυρη τιμή για ${label}.`, 400, 'INVALID_PERIOD_SCOPE'); const date = new Date(`${key}T00:00:00.000Z`); if (Number.isNaN(date.getTime()) || date.toISOString().slice(0,10) !== key) throw errorWithStatus(`Μη έγκυρη τιμή για ${label}.`, 400, 'INVALID_PERIOD_SCOPE'); return date; }
async function listWeeklyRepoTransferDecisions({ session, filters = {}, employeeCodes = null, decisionModel = DecisionModel, reconstruct = reconstructWeeklyRepoTransferDecision }) {
    const scope = scopeFromSession(session); const ypokatasthma = text(filters.ypokatasthma, 20);
    if (!ypokatasthma || ypokatasthma.toUpperCase() === 'ALL' || ypokatasthma.includes(',')) throw errorWithStatus('Επιλέξτε συγκεκριμένο υποκατάστημα.', 400, 'SPECIFIC_BRANCH_REQUIRED');
    const start = parseDate(filters.apo_hmeromhnia, 'apo_hmeromhnia'); const end = parseDate(filters.eos_hmeromhnia, 'eos_hmeromhnia');
    if (getAtomicPeriodRangeDiagnostic({ periodStart: start, periodEnd: end })) throw errorWithStatus('Το επιλεγμένο εύρος ημερομηνιών δεν υποστηρίζεται.', 400, 'INVALID_PERIOD_SCOPE');
    const query = { team: scope.team, company_kod: scope.company_kod, ypokatasthma, decision_status: 'RECORDED', week_start: mongoose.trusted({ $lte: end }), week_end: mongoose.trusted({ $gte: start }) };
    if (employeeCodes) query.employee_kodikos = mongoose.trusted({ $in: employeeCodes });
    const proposalId = text(filters.proposal_id, 200); if (proposalId) query.proposal_id = proposalId;
    let currentFingerprint = null;
    if (proposalId) {
        const command = validateCommand({
            proposal_id: proposalId,
            expected_source_id: filters.expected_source_id,
            expected_target_id: filters.expected_target_id,
            expected_proposal_version: filters.expected_proposal_version,
            expected_choice_code: filters.expected_choice_code,
            decision_code: 'NEEDS_MORE_REVIEW',
            notes: '',
            request_id: 'history-current-probe'
        });
        currentFingerprint = (await reconstruct({ scope, command })).fingerprint;
    }
    const records = await decisionModel
        .find(query)
        .select('-canonical_snapshot -canonical_group_key')
        .sort({ created_at: -1 })
        .limit(200)
        .lean();
    return records.map((record) => presentation(record, currentFingerprint));
}

module.exports = { DECISION_CODES, DECISION_ALLOWED_ROLES, COMMAND_KEYS, MAX_COMMAND_BYTES, validateCommand, isWeeklyRepoTransferDecisionRoleAllowed, assertWeeklyRepoTransferDecisionAuthorization, scopeFromSession, commandIdentity, createWeeklyRepoTransferDecision, listWeeklyRepoTransferDecisions, presentation };
