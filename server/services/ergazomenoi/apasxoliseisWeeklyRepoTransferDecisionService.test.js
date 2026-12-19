const assert = require('assert');
const {
    validateCommand,
    DECISION_ALLOWED_ROLES,
    isWeeklyRepoTransferDecisionRoleAllowed,
    createWeeklyRepoTransferDecision,
    listWeeklyRepoTransferDecisions,
    MAX_COMMAND_BYTES
} = require('./apasxoliseisWeeklyRepoTransferDecisionService');
const { canonicalSerialize, fingerprintSnapshot } = require('./apasxoliseisWeeklyRepoTransferDecisionReconstructionService');
const { isWeeklyRepoTransferWithinPeriod } = require('./apasxoliseisPeriodControlService');

const SOURCE = '507f1f77bcf86cd799439011';
const TARGET = '507f1f77bcf86cd799439012';
const session = { userTeam: 'team-a', companyInUse: 'company-a', yearInUse: '2026', userId: '507f191e810c19729de860ea', userName: 'HR User', userRole: 'HR', userStatus: 'A' };
const command = { proposal_id: 'policy-preview-paired-group-test', expected_source_id: SOURCE, expected_target_id: TARGET, expected_proposal_version: 'repo-transfer-single-pair-proposal:v1', expected_choice_code: 'TRANSFER_REPO_WITHIN_WEEK_SINGLE_PAIR', decision_code: 'APPROVE_PROPOSAL', notes: '', request_id: 'request-0001' };

function reconstruction(fingerprint = 'a'.repeat(64)) {
    return {
        fingerprint,
        snapshot: {
            snapshot_version: 'weekly-repo-transfer-decision-snapshot:v1', proposal_id: command.proposal_id,
            canonical_group_key: 'safe-key', ypokatasthma: '0001', employee_id: '507f191e810c19729de860eb',
            employee_kodikos: '001', week_start: '2026-06-15', week_end: '2026-06-21',
            source: { prodhlomena_oraria_id: SOURCE, hmeromhnia: '2026-06-16' },
            target: { prodhlomena_oraria_id: TARGET, hmeromhnia: '2026-06-17' }
        }
    };
}

function atomicReconstruction(fingerprint = 'a'.repeat(64)) {
    const base = reconstruction(fingerprint);
    return {
        ...base,
        group: {
            group_id: command.proposal_id,
            group_key: 'safe-key',
            group_type: 'ATOMIC_PAIRED_PROPOSAL',
            decision_grain: 'ATOMIC_LINKED_SET',
            team: session.userTeam,
            company_kod: session.companyInUse,
            ypokatasthma: '0001',
            scenario_code: 'REPO_TRANSFER_WITHIN_WEEK_SINGLE_PAIR',
            action_type: 'PAIRED_PROPOSAL',
            count: 2,
            decision_units_count: 1,
            pair_contract: {
                atomic_pair_required: true,
                choice_code: 'TRANSFER_REPO_WITHIN_WEEK_SINGLE_PAIR',
                proposal_version: 'repo-transfer-single-pair-proposal:v4'
            },
            atomic_reusable_context: {
                primary_policy_code: 'WEEKLY_REPO_BALANCE',
                secondary_policy_code: 'DECLARED_REPO_OR_NON_WORK_WITH_CARDS',
                policy_versions: { primary: 'foundation:v3', secondary: 'foundation:v3' },
                source_conditions: { current_category: 'ΑΝ', required_result_category: 'ΕΡΓ' },
                target_conditions: { current_category: 'ΕΡΓ', required_result_category: 'ΑΝ' },
                employment_profile_class: { type: 'FULL_TIME', weekly_days: 5 },
                effective_parameters: { expected_repo: 2, weekly_days: 5 },
                thresholds: { linked_member_count: 2, decision_units_count: 1 },
                role_structure: {
                    SOURCE_BECOMES_WORK: { transition: 'REPO_OR_NON_WORK_TO_WORK' },
                    TARGET_BECOMES_REPO: { transition: 'WORK_TO_REPO_OR_NON_WORK' }
                },
                target_repo_category_rule: 'FULL_TIME_REPO_DAY',
                target_category: 'ΑΝ',
                week_boundary_semantics: 'MONDAY_TO_SUNDAY_SAME_NATURAL_WEEK'
            },
            items: [
                { role: 'SOURCE_BECOMES_WORK', prodhlomena_oraria_id: SOURCE,
                    employee_kodikos: '001', hmeromhnia: '2026-06-15' },
                { role: 'TARGET_BECOMES_REPO', prodhlomena_oraria_id: TARGET,
                    employee_kodikos: '001', hmeromhnia: '2026-06-19' }
            ]
        }
    };
}

function fakeModel(existing = []) {
    const records = [...existing];
    const queryResult = (value) => ({ lean: async () => value });
    return {
        records,
        findOne(filter) { return queryResult(records.find((row) => Object.entries(filter).every(([key, value]) => String(row[key]) === String(value))) || null); },
        async create(record) { const saved = { _id: `decision-${records.length + 1}`, created_at: new Date('2026-06-20T10:00:00Z'), ...record }; records.push(saved); return saved; },
        find() {
            let projected = records.map((record) => ({ ...record }));
            return {
                select(selection) {
                    const excluded = String(selection || '')
                        .split(/\s+/)
                        .filter((field) => field.startsWith('-'))
                        .map((field) => field.slice(1));
                    projected = projected.map((record) => {
                        const copy = { ...record };
                        excluded.forEach((field) => delete copy[field]);
                        return copy;
                    });
                    return this;
                },
                sort() {
                    projected.sort(
                        (left, right) =>
                            new Date(right.created_at || 0) - new Date(left.created_at || 0)
                    );
                    return this;
                },
                limit() { return this; },
                lean: async () => projected
            };
        }
    };
}

function assertStatus(fn, status) { assert.throws(fn, (error) => error.statusCode === status); }

async function run() {
    assert.deepStrictEqual(JSON.parse(canonicalSerialize({ b: 2, a: { d: 4, c: 3 } })), { a: { c: 3, d: 4 }, b: 2 });
    assert.strictEqual(fingerprintSnapshot({ b: 2, a: 1 }), fingerprintSnapshot({ a: 1, b: 2 }));
    ['APPROVE_PROPOSAL', 'REJECT_PROPOSAL', 'NEEDS_MORE_REVIEW'].forEach((decision_code) => assert.strictEqual(validateCommand({ ...command, decision_code }).decision_code, decision_code));
    assertStatus(() => validateCommand({ ...command, decision_code: 'APPROVE_PREFILL' }), 400);
    assertStatus(() => validateCommand({ ...command, extra: true }), 400);
    assertStatus(() => validateCommand({ ...command, '$where': 'x' }), 400);
    assertStatus(() => validateCommand({ ...command, expected_target_id: SOURCE }), 400);
    assertStatus(() => validateCommand({ ...command, notes: 'x'.repeat(2001) }), 400);
    assertStatus(() => validateCommand({ ...command, blob: 'x'.repeat(MAX_COMMAND_BYTES) }), 413);

    assert.deepStrictEqual(DECISION_ALLOWED_ROLES, ['A', 'S', 'HR']);
    ['A', 'S', 'HR', ' hr '].forEach((role) => assert.strictEqual(isWeeklyRepoTransferDecisionRoleAllowed(role), true));
    ['UNKNOWN', '', null, undefined].forEach((role) => assert.strictEqual(isWeeklyRepoTransferDecisionRoleAllowed(role), false));

    for (const role of ['A', 'S', 'HR']) {
        const allowedModel = fakeModel();
        const result = await createWeeklyRepoTransferDecision({
            session: { ...session, userRole: role },
            payload: { ...command, request_id: `allowed-${role.toLowerCase()}-request` },
            decisionModel: allowedModel,
            reconstruct: async () => reconstruction()
        });
        assert.strictEqual(result.decision.decision_code, 'APPROVE_PROPOSAL');
        assert.strictEqual(allowedModel.records.length, 1);
        assert.strictEqual(allowedModel.records[0].created_by_user_role, role);
    }

    const deniedSessions = [
        { ...session, userRole: 'UNKNOWN' },
        { ...session, userRole: '' },
        { ...session, userRole: null },
        { ...session, userRole: undefined },
        { ...session, userStatus: 'I' },
        { ...session, userId: 'invalid-user-id' },
        { ...session, userTeam: '' },
        { ...session, companyInUse: '' }
    ];
    for (const deniedSession of deniedSessions) {
        const deniedModel = fakeModel();
        let reconstructionCalls = 0;
        let createCalls = 0;
        deniedModel.create = async () => { createCalls++; throw new Error('create must not run'); };
        await assert.rejects(
            () => createWeeklyRepoTransferDecision({
                session: deniedSession,
                payload: command,
                decisionModel: deniedModel,
                reconstruct: async () => { reconstructionCalls++; return reconstruction(); }
            }),
            (error) => error.statusCode === 403 && error.code === 'DECISION_NOT_AUTHORIZED'
        );
        assert.strictEqual(reconstructionCalls, 0);
        assert.strictEqual(createCalls, 0);
        assert.strictEqual(deniedModel.records.length, 0);
    }

    for (const decision_code of ['APPROVE_PROPOSAL', 'REJECT_PROPOSAL', 'NEEDS_MORE_REVIEW']) {
        const perDecisionModel = fakeModel();
        const saved = await createWeeklyRepoTransferDecision({ session, payload: { ...command, decision_code, request_id: `request-${decision_code.toLowerCase()}` }, decisionModel: perDecisionModel, reconstruct: async () => reconstruction() });
        assert.strictEqual(saved.decision.decision_code, decision_code);
        assert.strictEqual(perDecisionModel.records.length, 1);
    }

    let reusableLookup;
    let blockedCreateCalled = false;
    const atomic = atomicReconstruction();
    const atomicFingerprint = require('./apasxoliseisWeeklyRepoTransferAtomicReusableDecisionService')
        .buildAtomicReusableCriteriaV5(atomic.group).fingerprint;
    await assert.rejects(() => createWeeklyRepoTransferDecision({
        session,
        payload: { ...command, decision_code: 'REJECT_PROPOSAL', request_id: 'atomic-reject' },
        decisionModel: {
            ...fakeModel(),
            create: async () => { blockedCreateCalled = true; }
        },
        approvalModel: {
            find(filter) {
                reusableLookup = filter;
                return { select: () => ({ lean: async () => [{
                    _id: 'active-atomic',
                    reuse_effective_from: new Date('2026-06-01T00:00:00.000Z'),
                    reuse_effective_to: null
                }] }) };
            }
        },
        reconstruct: async () => atomic
    }), (error) => error.statusCode === 409 &&
        error.code === 'ACTIVE_ATOMIC_REUSABLE_APPROVAL_ALREADY_APPLIES');
    assert.strictEqual(blockedCreateCalled, false);
    assert.strictEqual(reusableLookup.reuse_fingerprint, undefined);
    assert.strictEqual(reusableLookup.$or[0].reuse_fingerprint, atomicFingerprint);

    const model = fakeModel(); let calls = 0;
    const result = await createWeeklyRepoTransferDecision({ session, payload: command, decisionModel: model, reconstruct: async () => { calls++; return reconstruction(); } });
    assert.strictEqual(result.idempotent, false); assert.strictEqual(calls, 2); assert.strictEqual(model.records.length, 1);
    assert.strictEqual(model.records[0].decision_code, 'APPROVE_PROPOSAL');
    let guardedContext = null;
    await createWeeklyRepoTransferDecision({
        session,
        payload: { ...command, request_id: 'request-period-guard' },
        decisionModel: fakeModel(),
        reconstruct: async () => reconstruction(),
        periodGuard: async (context) => { guardedContext = context; }
    });
    assert.deepStrictEqual(guardedContext, {
        ypokatasthma: '0001', week_start: '2026-06-15', week_end: '2026-06-21',
        source_date: '2026-06-16', target_date: '2026-06-17'
    });
    const september = reconstruction();
    Object.assign(september.snapshot, { week_start: '2026-08-31', week_end: '2026-09-06' });
    september.snapshot.source.hmeromhnia = '2026-09-01';
    september.snapshot.target.hmeromhnia = '2026-09-02';
    const month = { period_start: '2026-09-01', period_end: '2026-09-30' };
    const septemberModel = fakeModel();
    const write = septemberModel.create.bind(septemberModel);
    const transaction = { inTransaction: () => true };
    septemberModel.create = async (rows, options) => {
        assert.strictEqual(options.session, transaction);
        return [await write(rows[0])];
    };
    const approval = { session, payload: { ...command, request_id: 'request-september' },
        decisionModel: septemberModel, reconstruct: async () => september,
        periodGuard: async proposal => assert.ok(isWeeklyRepoTransferWithinPeriod({ ...month, ...proposal })),
        mutationRunner: async work => work(transaction), revalidateInTransaction: true };
    assert.strictEqual((await createWeeklyRepoTransferDecision(approval)).idempotent, false);
    assert.strictEqual((await createWeeklyRepoTransferDecision(approval)).idempotent, true);
    assert.strictEqual(septemberModel.records.length, 1);
    let blockedCreate = false;
    const periodBlockedModel = fakeModel();
    periodBlockedModel.create = async () => { blockedCreate = true; };
    await assert.rejects(() => createWeeklyRepoTransferDecision({
        session,
        payload: { ...command, request_id: 'request-period-blocked' },
        decisionModel: periodBlockedModel,
        reconstruct: async () => reconstruction(),
        periodGuard: async () => { const error = new Error('locked'); error.code = 'PERIOD_CONTROL_LOCKED'; error.statusCode = 409; throw error; }
    }), (error) => error.code === 'PERIOD_CONTROL_LOCKED');
    assert.strictEqual(blockedCreate, false);
    let repoDecisionCreates = 0;
    const repoPeriodRaceModel = fakeModel();
    repoPeriodRaceModel.create = async () => { repoDecisionCreates++; };
    await assert.rejects(() => createWeeklyRepoTransferDecision({
        session, payload: { ...command, request_id: 'request-repo-period-race' },
        decisionModel: repoPeriodRaceModel, reconstruct: async () => reconstruction(),
        periodGuard: async () => ({ token: { exists: true, stored_status: 'OPEN', version: 1 } }),
        mutationRunner: async () => { const error = new Error('locked'); error.code = 'PERIOD_CONTROL_STATE_CONFLICT'; throw error; }
    }), (error) => error.code === 'PERIOD_CONTROL_STATE_CONFLICT');
    assert.strictEqual(repoDecisionCreates, 0);
    let stagedRepoDecision = null;
    const repoRollbackModel = fakeModel();
    repoRollbackModel.create = async (records, options) => {
        assert.ok(Array.isArray(records)); assert.ok(options.session);
        stagedRepoDecision = { _id: 'staged-repo-decision', ...records[0] };
        return [stagedRepoDecision];
    };
    await assert.rejects(() => createWeeklyRepoTransferDecision({
        session, payload: { ...command, request_id: 'request-repo-commit-race' },
        decisionModel: repoRollbackModel, reconstruct: async () => reconstruction(),
        periodGuard: async () => ({ token: { exists: true, stored_status: 'OPEN', version: 1 } }),
        mutationRunner: async (write) => {
            await write({ id: 'period-transaction' });
            const error = new Error('transaction rolled back'); error.code = 'PERIOD_CONTROL_STATE_CONFLICT'; throw error;
        }
    }), (error) => error.code === 'PERIOD_CONTROL_STATE_CONFLICT');
    assert.ok(stagedRepoDecision);
    assert.strictEqual(repoRollbackModel.records.length, 0);
    const retry = await createWeeklyRepoTransferDecision({ session, payload: command, decisionModel: model, reconstruct: async () => { throw new Error('retry must not reconstruct'); } });
    assert.strictEqual(retry.idempotent, true); assert.strictEqual(model.records.length, 1);
    await assert.rejects(() => createWeeklyRepoTransferDecision({ session, payload: { ...command, request_id: 'request-0002' }, decisionModel: model, reconstruct: async () => reconstruction() }), (error) => error.statusCode === 409);
    await assert.rejects(() => createWeeklyRepoTransferDecision({ session, payload: { ...command, decision_code: 'REJECT_PROPOSAL', request_id: 'request-0003' }, decisionModel: model, reconstruct: async () => reconstruction() }), (error) => error.statusCode === 409);
    await assert.rejects(() => createWeeklyRepoTransferDecision({ session, payload: { ...command, request_id: 'request-0004' }, decisionModel: fakeModel(), reconstruct: async () => reconstruction(calls++ % 2 ? 'b'.repeat(64) : 'a'.repeat(64)) }), (error) => error.statusCode === 409);
    await assert.rejects(() => createWeeklyRepoTransferDecision({ session: { ...session, userStatus: 'I' }, payload: command, decisionModel: fakeModel(), reconstruct: async () => reconstruction() }), (error) => error.statusCode === 403);

    const raceModel = fakeModel();
    raceModel.create = async () => { const error = new Error('duplicate'); error.code = 11000; throw error; };
    await assert.rejects(() => createWeeklyRepoTransferDecision({ session, payload: { ...command, request_id: 'request-race' }, decisionModel: raceModel, reconstruct: async () => reconstruction() }), (error) => error.statusCode === 409);

    const history = await listWeeklyRepoTransferDecisions({ session, filters: { ypokatasthma: '0001', apo_hmeromhnia: '2026-06-01', eos_hmeromhnia: '2026-06-30' }, decisionModel: model });
    assert.strictEqual(history.length, 1); assert.strictEqual(history[0].canonical_snapshot, undefined);
    for (const ypokatasthma of ['', 'ALL', '0001,0002']) {
        await assert.rejects(() => listWeeklyRepoTransferDecisions({ session, filters: { ypokatasthma, apo_hmeromhnia: '2026-06-01', eos_hmeromhnia: '2026-06-30' }, decisionModel: model }), (error) => error.statusCode === 400);
    }
    await assert.rejects(() => listWeeklyRepoTransferDecisions({ session, filters: { ypokatasthma: '0001', apo_hmeromhnia: '2026-99-99', eos_hmeromhnia: '2026-06-30' }, decisionModel: model }), (error) => error.statusCode === 400);
    await assert.rejects(() => listWeeklyRepoTransferDecisions({ session, filters: { ypokatasthma: '0001', apo_hmeromhnia: '2026-01-01', eos_hmeromhnia: '2026-06-30' }, decisionModel: model }), (error) => error.statusCode === 400);

    const oldRecord = { ...model.records[0], _id: 'old', snapshot_fingerprint: 'b'.repeat(64), created_at: new Date('2026-06-21') };
    const currentRecord = { ...model.records[0], _id: 'current', snapshot_fingerprint: 'a'.repeat(64), created_at: new Date('2026-06-20') };
    const versionedHistory = await listWeeklyRepoTransferDecisions({
        session,
        filters: {
            ypokatasthma: '0001', apo_hmeromhnia: '2026-06-01', eos_hmeromhnia: '2026-06-30',
            proposal_id: command.proposal_id, expected_source_id: SOURCE, expected_target_id: TARGET,
            expected_proposal_version: command.expected_proposal_version,
            expected_choice_code: command.expected_choice_code
        },
        decisionModel: fakeModel([oldRecord, currentRecord]),
        reconstruct: async () => reconstruction('a'.repeat(64))
    });
    assert.strictEqual(versionedHistory.filter((record) => record.is_current).length, 1);
    assert.strictEqual(versionedHistory.find((record) => record.is_current).id, 'current');
    assert.strictEqual(versionedHistory.find((record) => record.id === 'old').is_current, false);
    versionedHistory.forEach((record) => {
        assert.strictEqual(Object.prototype.hasOwnProperty.call(record, 'snapshot_fingerprint'), false);
        assert.strictEqual(Object.prototype.hasOwnProperty.call(record, 'canonical_snapshot'), false);
        assert.strictEqual(Object.prototype.hasOwnProperty.call(record, 'canonical_group_key'), false);
    });
    console.log('weekly repo transfer decision service tests passed');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
