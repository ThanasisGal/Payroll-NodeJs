const assert = require('assert');
const mongoose = require('mongoose');
const {
    validateBatchFilters,
    loadWeeklyRepoTransferDecisionBatch
} = require('./apasxoliseisWeeklyRepoTransferDecisionBatchService');
const { buildWeeklyHrLifecycleProjection } = require(
    './apasxoliseisWeeklyHrLifecycleProjectionService');
const { buildWeeklyRepoTransferAtomicInputs } = require(
    './apasxoliseisWeeklyRepoTransferAtomicPageProjectionService');
const { resolveWeeklyRepoTransferDecisionFromPreparedWeek } = require(
    './apasxoliseisWeeklyRepoTransferPreparedStage2ResolverService');

function query(result, counter, name) {
    counter[name] = (counter[name] || 0) + 1;
    return {
        select() { return this; },
        sort() { return this; },
        lean: async () => result
    };
}

function date(start, offset) {
    const value = new Date(`${start}T00:00:00.000Z`);
    value.setUTCDate(value.getUTCDate() + offset);
    return value;
}

function week(start, employeeCode) {
    const rows = Array.from({ length: 7 }, (_, offset) => ({
        _id: new mongoose.Types.ObjectId(),
        team: 'THA',
        company_kod: '507f1f77bcf86cd799439099',
        ypokatasthma: '0000',
        kodikos: employeeCode,
        hmeromhnia: date(start, offset),
        kathgoria_ergasias: 'ΕΡΓ',
        ores_ergasias: 8,
        cards_ores_ergasias: 8,
        cards_apo_ora_01: '09:00',
        cards_eos_ora_01: '17:00',
        repo: false,
        is_locked: false
    }));
    Object.assign(rows[1], { kathgoria_ergasias: 'ΑΝ', ores_ergasias: 0, cards_ores_ergasias: 8 });
    Object.assign(rows[4], { cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '' });
    Object.assign(rows[6], { kathgoria_ergasias: 'ΑΝ', ores_ergasias: 0, cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '' });
    return rows;
}

const session = {
    userTeam: 'THA',
    companyInUse: '507f1f77bcf86cd799439099',
    companyKodikos: '0004',
    yearInUse: '2026',
    userId: '507f1f77bcf86cd799439088',
    userName: 'HR',
    userRole: 'HR',
    userStatus: 'A'
};

function dependencies(rows, decisions = [], executions = [], options = {}) {
    const counter = { filters: {} };
    const employeeCodes = [...new Set(rows.map((row) => row.kodikos))];
    const employees = employeeCodes.map((kodikos) => ({
        _id: new mongoose.Types.ObjectId(),
        team: 'THA',
        company_kod: session.companyInUse,
        ypokatasthma: '0000',
        kodikos,
        energos: true,
        archived: false,
        kathestos_apasxolhshs: 'PLHRHS',
        typos_apasxolhshs: 'PLHRHS', hmeres_ergasias_ebdomadas: 5,
        mo_oron_hmerhsias_ergasias: 8,
        ...(options.employeeOverrides || {})
    }));
    const borrowingEmployees = options.borrowingEmployees || [];
    return {
        counter,
        models: {
            prodhlomenaModel: { find: (filter) => { counter.filters.rows = filter; return query(rows, counter, 'rows'); } },
            employeeModel: { find: (filter) => {
                const borrowedLookup = filter.company_kod && typeof filter.company_kod === 'object';
                if (!borrowedLookup) counter.filters.employees = filter;
                return query(borrowedLookup ? borrowingEmployees : employees, counter,
                    borrowedLookup ? 'borrowingEmployees' : 'employees');
            } },
            historyModel: { find: (filter) => {
                const borrowedLookup = filter.company_kod && typeof filter.company_kod === 'object';
                if (!borrowedLookup) counter.filters.histories = filter;
                return query(borrowedLookup ? options.borrowingHistories || [] : [], counter,
                    borrowedLookup ? 'borrowingHistories' : 'histories');
            } },
            companiesModel: { find: () => query(options.borrowingCompanies || [], counter,
                'borrowingCompanies') },
            auditModel: { find: (filter) => { counter.filters.audits = filter; return query([], counter, 'audits'); } },
            decisionModel: { find: (filter) => { counter.filters.decisions = filter; return query(decisions, counter, 'decisions'); } },
            executionModel: { find: (filter) => { counter.filters.executions = filter; return query(executions, counter, 'executions'); } }
        },
        holidayContextBuilder: async ({ companyId }) => {
            counter.holidays = (counter.holidays || 0) + 1;
            counter.holidayCompanyIds = [...(counter.holidayCompanyIds || []), companyId];
            return {
                companyFlags: {
                    apasxolhsh_kata_tis_argies: false,
                    leitoyrgia_stis_mh_ypoxreotikes_argies: false
                },
                company_kodikos: '0004',
                argiesByDateKey: new Map()
            };
        }
    };
}

async function load(rows, decisions = [], executions = [], range = { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-19', ypokatasthma: '0000' }) {
    const deps = dependencies(rows, decisions, executions);
    const result = await loadWeeklyRepoTransferDecisionBatch({ session, filters: range, ...deps });
    return { result, counter: deps.counter };
}

async function testZeroProposalsUsesOneBatchOfQueries() {
    const { result, counter } = await load([]);
    assert.deepStrictEqual(result.records, []);
    assert.strictEqual(result.current_groups_count, 0);
    assert.strictEqual(counter.rows, 1);
    assert.strictEqual(counter.holidays || 0, 0);
    assert.strictEqual(counter.employees || 0, 0);
    assert.strictEqual(counter.histories || 0, 0);
    assert.strictEqual(counter.audits || 0, 0);
    assert.strictEqual(counter.decisions, 1);
    assert.strictEqual(counter.executions || 0, 0);
    assert.strictEqual(result.applied_only_count, 0);
    assert.strictEqual(counter.filters.rows.team, 'THA');
    assert.strictEqual(counter.filters.rows.company_kod, session.companyInUse);
    assert.strictEqual(counter.filters.rows.ypokatasthma, '0000');
    assert.ok(counter.filters.decisions.week_start.$lte instanceof Date);
    assert.ok(counter.filters.decisions.week_end.$gte instanceof Date);
}

async function testManyProposalsKeepConstantQueryCounts() {
    const rows = [
        ...week('2026-07-06', '0001'),
        ...week('2026-07-13', '0001'),
        ...week('2026-07-06', '0002')
    ];
    const { result, counter } = await load(rows);
    assert.strictEqual(result.current_groups_count, 3);
    assert.strictEqual(result.records.length, 3);
    assert.deepStrictEqual({ ...counter, filters: undefined }, {
        filters: undefined,
        rows: 1,
        employees: 1,
        histories: 1,
        audits: 1,
        holidays: 1,
        holidayCompanyIds: [session.companyInUse],
        decisions: 1
    });
    for (const name of ['rows', 'employees', 'histories', 'audits', 'decisions']) {
        assert.strictEqual(counter.filters[name].team, 'THA');
        assert.strictEqual(counter.filters[name].company_kod, session.companyInUse);
    }
    assert.strictEqual(counter.filters.rows.ypokatasthma, '0000');
    assert.strictEqual(counter.filters.decisions.ypokatasthma, '0000');
}

async function testUndecidedCurrentProposalRetainsIdentityAndCommand() {
    const rows = week('2026-07-06', '0001');
    const { result, counter } = await load(rows, [], [], {
        apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12',
        ypokatasthma: '0000', kodikos: '0001'
    });
    const record = result.records[0];
    assert.strictEqual(record.current_decision, null);
    assert.ok(record.current_proposal_fingerprint);
    assert.strictEqual(record.current_proposal.employee_kodikos, '0001');
    assert.strictEqual(record.current_proposal.week_start, '2026-07-06');
    assert.strictEqual(record.current_proposal.week_end, '2026-07-12');
    assert.strictEqual(record.current_proposal.command.proposal_id, record.proposal_id);
    assert.ok(record.current_proposal.command.expected_source_id);
    assert.ok(record.current_proposal.command.expected_target_id);
    assert.ok(record.current_proposal.command.expected_proposal_version);
    assert.ok(record.current_proposal.command.expected_choice_code);
    assert.strictEqual(record.current_proposal.source.current_category, 'ΑΝ');
    assert.strictEqual(record.current_proposal.source.proposed_classification, 'ΕΡΓ');
    assert.strictEqual(
        record.current_proposal.source.proposed_values.kathgoria_ergasias_apologistika,
        'ΕΡΓ'
    );
    assert.strictEqual(record.current_proposal.target.current_category, 'ΕΡΓ');
    assert.strictEqual(record.current_proposal.target.proposed_classification, 'ΑΝ');
    assert.strictEqual(
        record.current_proposal.target.proposed_values.kathgoria_ergasias_apologistika,
        'ΑΝ'
    );
    assert.strictEqual(counter.filters.rows.kodikos, '0001');
}

async function testCurrentAndHistoricalAssociationIsSafe() {
    const rows = week('2026-07-06', '0001');
    const initial = await load(rows);
    const proposalId = initial.result.records[0].proposal_id;
    const decisions = [
        { _id: new mongoose.Types.ObjectId(), proposal_id: proposalId,
            snapshot_fingerprint: 'current', decision_code: 'APPROVE_PROPOSAL',
            decision_status: 'RECORDED', employee_kodikos: '0001',
            week_start: date('2026-07-06', 0), week_end: date('2026-07-06', 6),
            created_by_user_name: 'Current HR', created_at: new Date('2026-07-02') },
        { _id: new mongoose.Types.ObjectId(), proposal_id: proposalId, snapshot_fingerprint: 'old', decision_code: 'REJECT_PROPOSAL', decision_status: 'RECORDED', created_by_user_name: 'Old HR', created_at: new Date('2026-07-01') }
    ];
    const deps = dependencies(rows, decisions);
    const result = await loadWeeklyRepoTransferDecisionBatch({
        session,
        filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' },
        ...deps,
        canonicalSnapshotBuilder: () => ({}),
        snapshotFingerprintBuilder: () => 'current'
    });
    assert.strictEqual(result.records[0].current_decision.decision_code, 'APPROVE_PROPOSAL');
    assert.strictEqual(result.records[0].current_decision.employee_kodikos, '0001');
    assert.strictEqual(result.records[0].current_decision.week_start.toISOString().slice(0, 10),
        '2026-07-06');
    assert.strictEqual(result.records[0].current_decision.week_end.toISOString().slice(0, 10),
        '2026-07-12');
    assert.strictEqual(result.records[0].current_decision.is_current, true);
    assert.strictEqual(result.records[0].history_count, 2);
    assert.strictEqual(deps.counter.executions, 1);
    assert.strictEqual(result.records[0].apply_state, 'RUNTIME_DISABLED');
    assert.strictEqual(result.records[0].can_apply, false);
    assert.strictEqual(result.records[0].apply_allowed, false);
    assert.deepStrictEqual(result.records[0].apply_readiness, { status: 'BLOCKED', reason: 'RUNTIME_DISABLED' });
    assert.strictEqual(result.records[0].runtime_enabled, false);
    const lifecycle = buildWeeklyHrLifecycleProjection({ weekRows: rows,
        effectiveProfile: { kathestos_apasxolhshs: 'PLHRHS',
            typos_apasxolhshs: 'PLHRHS', hmeres_ergasias_ebdomadas: 5,
            mo_oron_hmerhsias_ergasias: 8 },
        scope: { team: 'THA', company_kod: session.companyInUse,
            ypokatasthma: '0000', employee_kodikos: '0001',
            week_start: '2026-07-06', week_end: '2026-07-12' },
        persistedStage2DecisionState: result.records[0] });
    assert.strictEqual(lifecycle.stages.stage2.decision_state,
        'APPROVED_PENDING_APPLY');
    assert.strictEqual(lifecycle.stages.stage2.apply_state, 'RUNTIME_DISABLED');
    // All dates are resolved by the current Stage-2 projection; the pending
    // approval still cannot apply while its runtime is disabled (asserted above).
    assert.strictEqual(lifecycle.stages.stage3.presentation_status, 'COMPLETED');
    assert.strictEqual(lifecycle.stages.stage3.pending_count, 0);
    assert.deepStrictEqual(result.records[0].history.map((entry) => entry.is_current), [true, false]);
    assert.ok(!JSON.stringify(result).includes('snapshot_fingerprint'));
    assert.ok(!JSON.stringify(result).includes('canonical_snapshot'));
    assert.ok(!JSON.stringify(result).includes('canonical_group_key'));
}

async function testReadyAndHistoricalExecutionPrecedence() {
    const rows = week('2026-07-06', '0001');
    const initial = await load(rows);
    const proposalId = initial.result.records[0].proposal_id;
    const approvedId = new mongoose.Types.ObjectId();
    const approved = { _id: approvedId, proposal_id: proposalId, snapshot_fingerprint: 'current', decision_code: 'APPROVE_PROPOSAL', decision_status: 'RECORDED', week_start: date('2026-07-06', 0), week_end: date('2026-07-06', 6), created_at: new Date('2026-07-02') };
    const readyDeps = dependencies(rows, [approved]);
    const ready = await loadWeeklyRepoTransferDecisionBatch({
        session: { ...session, userRole: 'A' }, filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' }, ...readyDeps,
        canonicalSnapshotBuilder: () => ({}), snapshotFingerprintBuilder: () => 'current',
        runtimeStateLoader: async () => ({ enabled: true }), indexStateLoader: async () => ({ ready: true })
    });
    assert.strictEqual(ready.records[0].apply_state, 'READY_TO_APPLY');
    assert.strictEqual(ready.records[0].current_proposal_fingerprint, 'current');
    assert.strictEqual(ready.records[0].current_decision_fingerprint, 'current');
    assert.strictEqual(ready.records[0].can_apply, true);
    assert.strictEqual(ready.records[0].apply_allowed, true);
    assert.deepStrictEqual(ready.records[0].apply_readiness, { status: 'READY', reason: null });
    assert.strictEqual(ready.records[0].runtime_enabled, true);
    assert.strictEqual(ready.records[0].index_ready, true);
    assert.deepStrictEqual(ready.records[0].apply_context, {
        team: 'THA',
        company_kodikos: '0004',
        ypokatasthma: '0000',
        week_start: approved.week_start,
        week_end: approved.week_end
    });

    const execution = { _id: new mongoose.Types.ObjectId(), decision_id: approvedId, proposal_id: proposalId, execution_status: 'APPLIED', applied_at: new Date('2026-07-15'), created_by_user_name: 'Executor' };
    const appliedDeps = dependencies(rows, [approved], [execution]);
    const applied = await loadWeeklyRepoTransferDecisionBatch({
        session, filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' }, ...appliedDeps,
        canonicalSnapshotBuilder: () => ({}), snapshotFingerprintBuilder: () => 'changed',
        runtimeStateLoader: async () => ({ enabled: false }), indexStateLoader: async () => ({ ready: false })
    });
    assert.strictEqual(applied.records[0].current_decision, null);
    assert.strictEqual(applied.records[0].apply_state, 'ALREADY_APPLIED');
    assert.strictEqual(applied.records[0].can_apply, false);
    assert.strictEqual(applied.records[0].apply_allowed, false);
    assert.strictEqual(applied.records[0].current_execution.decision_id, String(approvedId));
}

async function testApprovedCapabilityFailsClosedForRuntimeIndexesAndStaleData() {
    const rows = week('2026-07-06', '0001');
    const initial = await load(rows);
    const proposalId = initial.result.records[0].proposal_id;
    const approved = {
        _id: new mongoose.Types.ObjectId(),
        proposal_id: proposalId,
        snapshot_fingerprint: 'current',
        decision_code: 'APPROVE_PROPOSAL',
        decision_status: 'RECORDED',
        week_start: date('2026-07-06', 0),
        week_end: date('2026-07-06', 6)
    };
    async function capability({ runtime, indexes, fingerprint = 'current' }) {
        const deps = dependencies(rows, [approved]);
        const result = await loadWeeklyRepoTransferDecisionBatch({
            session: { ...session, userRole: 'A' },
            filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' },
            ...deps,
            canonicalSnapshotBuilder: () => ({}),
            snapshotFingerprintBuilder: () => fingerprint,
            runtimeStateLoader: async () => ({ enabled: runtime }),
            indexStateLoader: async () => ({ ready: indexes })
        });
        return result.records[0];
    }
    const runtimeBlocked = await capability({ runtime: false, indexes: true });
    assert.strictEqual(runtimeBlocked.apply_state, 'RUNTIME_DISABLED');
    assert.strictEqual(runtimeBlocked.can_apply, false);
    assert.strictEqual(runtimeBlocked.apply_readiness.reason, 'RUNTIME_DISABLED');
    assert.strictEqual(runtimeBlocked.index_ready, false);

    const indexBlocked = await capability({ runtime: true, indexes: false });
    assert.strictEqual(indexBlocked.apply_state, 'INDEXES_NOT_READY');
    assert.strictEqual(indexBlocked.can_apply, false);
    assert.strictEqual(indexBlocked.apply_readiness.reason, 'INDEXES_NOT_READY');

    const stale = await capability({ runtime: true, indexes: true, fingerprint: 'changed' });
    assert.strictEqual(stale.apply_state, 'STALE_DECISION');
    assert.strictEqual(stale.can_apply, false);
    assert.strictEqual(stale.current_decision, null);
}

async function testResolvedProjectionReturnsAppliedOnlyRecord() {
    const decisionId = new mongoose.Types.ObjectId();
    const sourceId = new mongoose.Types.ObjectId();
    const targetId = new mongoose.Types.ObjectId();
    const decision = {
        _id: decisionId,
        proposal_id: 'resolved-proposal',
        snapshot_fingerprint: 'old',
        decision_code: 'APPROVE_PROPOSAL',
        decision_status: 'RECORDED',
        employee_kodikos: '0001',
        source_prodhlomena_oraria_id: sourceId,
        target_prodhlomena_oraria_id: targetId,
        week_start: date('2026-07-06', 0),
        week_end: date('2026-07-06', 6),
        created_by_user_name: '<HR>',
        request_id: 'secret',
        command_identity: 'secret',
        canonical_snapshot: {
            source: { prodhlomena_oraria_id: sourceId, hmeromhnia: '2026-07-06' },
            target: { prodhlomena_oraria_id: targetId, hmeromhnia: '2026-07-10' }
        }
    };
    const execution = {
        _id: new mongoose.Types.ObjectId(),
        decision_id: decisionId,
        proposal_id: decision.proposal_id,
        execution_status: 'APPLIED',
        applied_at: new Date('2026-07-15'),
        created_by_user_name: '<Executor>',
        before_snapshot: { secret: true },
        after_snapshot: {
            source: { kathgoria_ergasias_apologistika: 'ΕΡΓ' },
            target: {
                kathgoria_ergasias_apologistika: 'ΑΝ',
                repo_apologistika: true
            }
        },
        request_id: 'secret',
        command_identity: 'secret'
    };
    const deps = dependencies([], [decision], [execution]);
    const result = await loadWeeklyRepoTransferDecisionBatch({ session, filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' }, ...deps });
    assert.strictEqual(result.current_groups_count, 0);
    assert.strictEqual(result.applied_only_count, 1);
    assert.strictEqual(result.records.length, 1);
    assert.strictEqual(result.records[0].apply_state, 'ALREADY_APPLIED');
    assert.strictEqual(result.records[0].current_decision, null);
    assert.strictEqual(result.records[0].history[0].is_current, false);
    assert.deepStrictEqual(result.records[0].applied_history, {
        decision_id: String(decisionId),
        execution_id: String(execution._id),
        proposal_id: 'resolved-proposal',
        employee_id: '',
        employee_kodikos: '0001',
        employee_name: '',
        week_start: decision.week_start,
        week_end: decision.week_end,
        source: {
            prodhlomena_oraria_id: String(sourceId),
            hmeromhnia: '2026-07-06',
            result: 'ΕΡΓ'
        },
        target: {
            prodhlomena_oraria_id: String(targetId),
            hmeromhnia: '2026-07-10',
            result: 'ΑΝ',
            repo_apologistika: true
        },
        applied_at: execution.applied_at,
        applied_by_user_name: '<Executor>'
    });
    assert.strictEqual(deps.counter.decisions, 1);
    assert.strictEqual(deps.counter.executions, 1);
    for (const secret of ['canonical_snapshot','request_id','command_identity','before_snapshot','after_snapshot']) assert.ok(!JSON.stringify(result).includes(secret));
}

async function testEmployeeFilterScopesAppliedHistory() {
    const decision = {
        _id: new mongoose.Types.ObjectId(),
        proposal_id: 'employee-scoped',
        snapshot_fingerprint: 'old',
        decision_code: 'APPROVE_PROPOSAL',
        decision_status: 'RECORDED',
        employee_kodikos: '0001',
        week_start: date('2026-07-06', 0),
        week_end: date('2026-07-06', 6),
        canonical_snapshot: {}
    };
    const execution = {
        _id: new mongoose.Types.ObjectId(),
        decision_id: decision._id,
        execution_status: 'APPLIED',
        after_snapshot: {},
        applied_at: new Date('2026-07-15')
    };
    const deps = dependencies([], [decision], [execution]);
    await loadWeeklyRepoTransferDecisionBatch({
        session,
        filters: {
            apo_hmeromhnia: '2026-07-06',
            eos_hmeromhnia: '2026-07-12',
            ypokatasthma: '0000',
            kodikos: '0001'
        },
        ...deps
    });
    assert.strictEqual(deps.counter.filters.decisions.employee_kodikos, '0001');
}

async function testTwentyPeriodDecisionsUseTwoConstantQueries() {
    const decisions = Array.from({ length: 20 }, (_, index) => ({ _id: new mongoose.Types.ObjectId(), proposal_id: `resolved-${index}`, snapshot_fingerprint: `old-${index}`, decision_code: index % 2 ? 'REJECT_PROPOSAL' : 'NEEDS_MORE_REVIEW', decision_status: 'RECORDED', week_start: date('2026-07-06', 0), week_end: date('2026-07-06', 6) }));
    const executions = decisions.map((decision, index) => ({ _id: new mongoose.Types.ObjectId(), decision_id: decision._id, proposal_id: decision.proposal_id, execution_status: 'APPLIED', applied_at: new Date(Date.UTC(2026, 6, 15, 0, index)), created_by_user_name: 'Executor' }));
    const deps = dependencies([], decisions, executions);
    const result = await loadWeeklyRepoTransferDecisionBatch({ session, filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' }, ...deps });
    assert.strictEqual(deps.counter.decisions, 1);
    assert.strictEqual(deps.counter.executions, 1);
    assert.strictEqual(result.applied_only_count, 20);
    assert.strictEqual(result.records[0].current_execution.applied_at.getUTCMinutes(), 19);
    assert.deepStrictEqual(deps.counter.filters.executions.team, 'THA');
    assert.deepStrictEqual(deps.counter.filters.executions.company_kod, session.companyInUse);
}

async function testFilterAndScopeRejections() {
    for (const branch of ['', 'ALL', '0000,0001']) {
        assert.throws(() => validateBatchFilters({ apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: branch }), (error) => error.statusCode === 400);
    }
    assert.throws(() => validateBatchFilters({ apo_hmeromhnia: '2026-01-01', eos_hmeromhnia: '2026-07-11', ypokatasthma: '0000' }), (error) => error.statusCode === 400);
    for (const field of ['userTeam', 'companyInUse']) {
        await assert.rejects(() => loadWeeklyRepoTransferDecisionBatch({ session: { ...session, [field]: '' }, filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12', ypokatasthma: '0000' }, ...dependencies([]) }), (error) => error.statusCode === 403);
    }
}

async function testFirstCrossMonthWeekUsesMondayReadContextOnly() {
    const rows = week('2026-06-29', '0001');
    assert.equal(rows.length, 7);
    rows.forEach((row) => Object.assign(row, {
        kathgoria_ergasias: 'ΕΡΓ',
        ores_ergasias: 8,
        cards_ores_ergasias: 8,
        cards_apo_ora_01: '09:00',
        cards_eos_ora_01: '17:00'
    }));
    Object.assign(rows[3], {
        kathgoria_ergasias: 'ΑΝ',
        ores_ergasias: 0,
        cards_ores_ergasias: 8
    });
    Object.assign(rows[4], {
        cards_ores_ergasias: 0,
        cards_apo_ora_01: '',
        cards_eos_ora_01: ''
    });
    Object.assign(rows[6], {
        kathgoria_ergasias: 'ΑΝ',
        ores_ergasias: 0,
        cards_ores_ergasias: 0,
        cards_apo_ora_01: '',
        cards_eos_ora_01: ''
    });

    const { result, counter } = await load(rows, [], [], {
        apo_hmeromhnia: '2026-07-02',
        eos_hmeromhnia: '2026-07-05',
        ypokatasthma: '0000'
    });

    assert.equal(counter.filters.rows.hmeromhnia.$gte.toISOString(), '2026-06-29T00:00:00.000Z');
    assert.equal(counter.filters.rows.hmeromhnia.$lte.toISOString(), '2026-07-05T23:59:59.999Z');
    assert.deepStrictEqual(result.requested_period, {
        start: '2026-07-02',
        end: '2026-07-05'
    });
    assert.deepStrictEqual(result.read_context, {
        start: '2026-06-29',
        end: '2026-07-05'
    });
    assert.equal(result.current_groups_count, 1);
    assert.equal(result.reason_counts.INCOMPLETE_EMPLOYEE_WEEK || 0, 0);
    assert.equal(result.reason_counts.PARTIAL_WEEK_OUTSIDE_FILTER_RANGE || 0, 0);
    assert.ok(result.records[0]);
    assert.ok(
        result.records.every((record) =>
            !JSON.stringify(record).includes('2026-06-29') &&
            !JSON.stringify(record).includes('2026-06-30')
        )
    );
}

async function testBorrowingProfileDrivesBatchAndAmbiguityDoesNotFallback() {
    for (const [lending, borrowing, expectedRepo] of [[5, 6, 1], [6, 5, 2]]) {
        const rows = week('2026-07-06', '0001');
        const deps = dependencies(rows, [], [], {
            employeeOverrides: {
                hmeres_ergasias_ebdomadas: lending,
                afora_daneismo_ergazomenoy: true,
                typos_ergodoth_daneismoy: false,
                hmnia_enarxhs_daneismoy: new Date('2026-01-01'),
                hmnia_lhxhs_daneismoy: null,
                afm_daneizomenoy_ergodoth: '094259216',
                kodikos_ergazomenoy_alloy_ergodoth: 'B1'
            },
            borrowingCompanies: [{ _id: 'borrowing-company', afm: '094259216' }],
            borrowingEmployees: [{ _id: 'borrowing-employee', team: 'THA',
                company_kod: 'borrowing-company', kodikos: 'B1',
                kathestos_apasxolhshs: 'PLHRHS', typos_apasxolhshs: 'PLHRHS',
                hmeres_ergasias_ebdomadas: borrowing, mo_oron_hmerhsias_ergasias: 8,
                pososto_prosayxhshs_6hs_hmeras: 40 }]
        });
        const result = await loadWeeklyRepoTransferDecisionBatch({ session,
            filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12',
                ypokatasthma: '0000' }, ...deps });
        assert.equal(result.current_groups_count, expectedRepo === 1 ? 0 : 1);
        assert.deepStrictEqual(deps.counter.holidayCompanyIds, ['borrowing-company']);
    }

    const rows = week('2026-07-06', '0001');
    const deps = dependencies(rows, [], [], {
        employeeOverrides: { hmeres_ergasias_ebdomadas: 5,
            afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: false,
            hmnia_enarxhs_daneismoy: new Date('2026-01-01'), hmnia_lhxhs_daneismoy: null,
            afm_daneizomenoy_ergodoth: '094259216',
            kodikos_ergazomenoy_alloy_ergodoth: 'B1' },
        borrowingCompanies: [
            { _id: 'one', afm: '094259216' }, { _id: 'two', afm: '094259216' }
        ]
    });
    await assert.rejects(() => loadWeeklyRepoTransferDecisionBatch({ session,
        filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12',
            ypokatasthma: '0000' }, ...deps }),
    (error) => error.statusCode === 409 && error.message === 'BORROWING_COMPANY_AMBIGUOUS');
}

async function testSingleAndPreparedCoreBusinessRecordDeepEquality() {
    const rows = week('2026-07-06', '0001');
    const deps = dependencies(rows);
    const reference = await loadWeeklyRepoTransferDecisionBatch({ session,
        filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12',
            ypokatasthma: '0000' }, ...deps, canonicalSnapshotBuilder: () => ({}),
        snapshotFingerprintBuilder: () => 'same' });
    const built = buildWeeklyRepoTransferAtomicInputs({ rows,
        periodStart: '2026-07-06', periodEnd: '2026-07-12',
        resolveEmploymentProfile: () => ({ typos_apasxolhshs: 'PLHRHS',
            hmeres_ergasias_ebdomadas: 5, mo_oron_hmerhsias_ergasias: 8,
            external_break_minutes: 0 }) });
    const prepared = resolveWeeklyRepoTransferDecisionFromPreparedWeek({
        weeklyInput: built.weeklyInputs[0], scope: { team: 'THA',
            company_kod: session.companyInUse, company_kodikos: session.companyKodikos,
            ypokatasthma: '0000' }, canonicalDecisionContext: { employee: {
            _id: 'employee', kodikos: '0001' }, history: [], audits: [], companyFlags: {},
            companyKodikos: session.companyKodikos }, presentationStart: '2026-07-06',
        presentationEnd: '2026-07-12', canonicalSnapshotBuilder: () => ({}),
        snapshotFingerprintBuilder: () => 'same', applyProtection: {
            authorized: false, runtimeEnabled: false, indexReady: false } });
    assert.deepStrictEqual(prepared.record, reference.records[0]);
}

async function testNeedsReviewSinglePreparedEquality() {
    const rows = week('2026-07-06', '0001');
    Object.assign(rows[6], { cards_ores_ergasias: 8, cards_apo_ora_01: '09:00',
        cards_eos_ora_01: '17:00' });
    const deps = dependencies(rows);
    const reference = await loadWeeklyRepoTransferDecisionBatch({ session,
        filters: { apo_hmeromhnia: '2026-07-06', eos_hmeromhnia: '2026-07-12',
            ypokatasthma: '0000' }, ...deps, canonicalSnapshotBuilder: () => ({}),
        snapshotFingerprintBuilder: () => 'same' });
    const built = buildWeeklyRepoTransferAtomicInputs({ rows,
        periodStart: '2026-07-06', periodEnd: '2026-07-12',
        resolveEmploymentProfile: () => ({ typos_apasxolhshs: 'PLHRHS',
            hmeres_ergasias_ebdomadas: 5, mo_oron_hmerhsias_ergasias: 8,
            external_break_minutes: 0 }) });
    const prepared = resolveWeeklyRepoTransferDecisionFromPreparedWeek({
        weeklyInput: built.weeklyInputs[0], scope: { team: 'THA',
            company_kod: session.companyInUse, company_kodikos: session.companyKodikos,
            ypokatasthma: '0000' }, canonicalDecisionContext: { employee: {
            _id: 'employee', kodikos: '0001' }, history: [], audits: [], companyFlags: {} },
        presentationStart: '2026-07-06', presentationEnd: '2026-07-12',
        canonicalSnapshotBuilder: () => ({}), snapshotFingerprintBuilder: () => 'same' });
    assert.equal(prepared.record, null);
    assert.deepStrictEqual(reference.records, []);
    assert.deepStrictEqual(prepared.projection.reason_counts, reference.reason_counts);
    assert.ok(reference.reason_counts.MULTIPLE_SOURCE_CANDIDATES > 0);
}

async function run() {
    await testZeroProposalsUsesOneBatchOfQueries();
    await testManyProposalsKeepConstantQueryCounts();
    await testUndecidedCurrentProposalRetainsIdentityAndCommand();
    await testCurrentAndHistoricalAssociationIsSafe();
    await testReadyAndHistoricalExecutionPrecedence();
    await testApprovedCapabilityFailsClosedForRuntimeIndexesAndStaleData();
    await testResolvedProjectionReturnsAppliedOnlyRecord();
    await testEmployeeFilterScopesAppliedHistory();
    await testTwentyPeriodDecisionsUseTwoConstantQueries();
    await testFilterAndScopeRejections();
    await testFirstCrossMonthWeekUsesMondayReadContextOnly();
    await testBorrowingProfileDrivesBatchAndAmbiguityDoesNotFallback();
    await testSingleAndPreparedCoreBusinessRecordDeepEquality();
    await testNeedsReviewSinglePreparedEquality();
    console.log('weekly repo transfer decision batch tests passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
