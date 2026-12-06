'use strict';

const assert = require('node:assert/strict');
const { inspectAutomaticMaterialization, buildWeeklyHrStage2FingerprintInput,
    fingerprint, stage1AttestationForStage2, completeWeeklyHrWorkflowStage2 } = require(
    './apasxoliseisWeeklyHrWorkflowStage2CompletionService'
);

const FP1 = 'a'.repeat(64); const FP2 = 'b'.repeat(64);
function context(classification = 'REST_REPO') {
    const date = classification === 'REST_REPO' ? '2026-06-09' : '2026-06-16';
    return { scope: { team: 'THA', company_kod: 'company', ypokatasthma: '0000',
        employee_id: '507f191e810c19729de860eb', employee_kodikos: '0009',
        week_start: new Date('2026-06-08Z'), week_end: new Date('2026-06-14Z') },
    rows: [{ _id: classification === 'REST_REPO' ? '6a7c515e6aeaefb3c8764c7c' :
        '507f191e810c19729de860ec', hmeromhnia: new Date(`${date}T00:00:00Z`),
    updatedAt: new Date('2026-08-18Z'), repo: classification === 'REST_REPO',
    kathgoria_ergasias: classification === 'REST_REPO' ? 'ΑΝ' : 'ΕΡΓ',
    cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0,
    apologistiko_biblio: false, repo_apologistika: false,
    kathgoria_ergasias_apologistika: '',
    kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE',
    adeia_apologistika: false, astheneia_apologistika: false,
    apousia_apologistika: null, ores_ergasias_apologistika: 0 }],
    effectiveProfilesByDate: { [date]: { typos_apasxolhshs:
        classification === 'REST_REPO' ? '0' : '1', typos_ebdomadas: '5ΗΜΕΡΗ',
        hmeres_ergasias_ebdomadas: classification === 'REST_REPO' ? 5 : 4 } },
    lifecycle: { stages: { stage3: { stage2_automatic_resolution_items: [
        { date, classification }
    ] } } }, upstream: { stage1_current_fingerprint: FP1 } };
}
function harness(classification, failure = '') {
    const initial = context(classification);
    const committed = { daily: [], state: { stage1: { status: 'COMPLETED',
        completion_fingerprint: FP1, effective_fingerprint: FP1, version: 1 } }, audits: [] };
    let staged;
    const session = {};
    const transactionRunner = async (work) => {
        staged = structuredClone(committed);
        try { const result = await work(session); Object.assign(committed, staged); return result; }
        catch (error) { throw error; }
    };
    const stateModel = { findOne: () => ({ session() { return this; },
        async lean() { return staged.state; } }), collection: { async updateOne(_filter, update) {
        if (failure === 'state') throw new Error('state');
        Object.assign(staged.state, update.$set); return { matchedCount: 1 };
    } } };
    const auditModel = { findOne: (filter) => ({ session() { return this; },
        async lean() { return staged.audits.find((item) =>
            item.request_id === filter.request_id) || null; } }), async create(records) {
        if (failure === 'audit') throw new Error('audit'); staged.audits.push(...records);
    } };
    const writeDaily = async (input) => {
        if (failure === 'daily') throw new Error('daily');
        staged.daily.push(input); return { unchanged: false };
    };
    const post = { ...initial, lifecycle: { stages: { stage3: {
        stage2_automatic_resolution_items: [] } } },
    upstream: { stage1_current_fingerprint: FP2 } };
    return { initial, post, committed, args: { initialContext: initial,
        actor: { user_id: '507f191e810c19729de860ea', user_name: 'HR', role: 'HR' },
        reason_or_notes: 'Deterministic Stage 2 materialization',
        request_id: `stage2-${classification.toLowerCase()}-0001`, transactionRunner,
        loadFreshContext: async () => initial, loadPostWriteContext: async () => post,
        writeDaily, stateModel, auditModel } };
}

(async () => {
    {
        const h = harness('REST_REPO');
        h.committed.state.stage1.status = 'OPEN';
        h.committed.state.stage1.effective_fingerprint = '';
        await completeWeeklyHrWorkflowStage2(h.args);
        assert.equal(h.committed.state.stage1.status, 'OPEN');
        assert.equal(h.committed.daily.length, 1);
        assert.equal(h.committed.audits.length, 1);
    }
    {
        const h = harness('REST_REPO');
        const slice = { period_start: '2026-06-01', period_end: '2026-06-30',
            actionable_dates: ['2026-06-09'], context_only_dates: ['2026-05-31'],
            context_fingerprint: 'c'.repeat(64), completion_fingerprint: FP1,
            status: 'COMPLETED', version: 2 };
        h.initial.lifecycle.stages.stage1 = { attestation_scope: 'PERIOD_SLICE',
            current_context_fingerprint: slice.context_fingerprint, period_slice: slice };
        h.committed.state.stage1 = { status: 'OPEN', version: 4, effective_fingerprint: '',
            period_slices: [slice, { ...slice, period_start: '2026-05-01', period_end: '2026-05-31' }] };
        h.post.lifecycle.stages.stage1 = { current_context_fingerprint: 'd'.repeat(64) };
        assert.equal(stage1AttestationForStage2(h.initial, h.committed.state.stage1).scope, 'PERIOD_SLICE');
        for (const change of [
            { status: 'OPEN' }, { context_fingerprint: 'e'.repeat(64) },
            { effective_fingerprint: 'e'.repeat(64) }, { period_end: '2026-06-29' }
        ]) assert.equal(stage1AttestationForStage2(h.initial, { period_slices: [{ ...slice, ...change }] }), null);
        await completeWeeklyHrWorkflowStage2(h.args);
        const stage1 = h.committed.state.stage1;
        assert.equal(stage1.status, 'OPEN', 'a slice must not attest the entire week');
        assert.equal(stage1.effective_fingerprint, '');
        assert.equal(stage1.period_slices[0].effective_fingerprint, FP2);
        assert.equal(stage1.period_slices[0].context_fingerprint, 'd'.repeat(64));
        assert.equal(stage1.period_slices[0].version, 3);
        assert.deepEqual(stage1.period_slices[1], { ...slice, period_start: '2026-05-01', period_end: '2026-05-31' });
    }
    {
        const minimal = context('REST_REPO');
        const expanded = structuredClone(minimal);
        expanded.effectiveProfilesByDate['2026-06-09'] = {
            typos_apasxolhshs: '0', typos_ebdomadas: '5ΗΜΕΡΗ',
            hmeres_ergasias_ebdomadas: 5, loader_metadata: 'representation only' };
        const minimalItems = inspectAutomaticMaterialization(minimal).items;
        const expandedItems = inspectAutomaticMaterialization(expanded).items;
        assert.deepEqual(buildWeeklyHrStage2FingerprintInput(minimal, minimalItems),
            buildWeeklyHrStage2FingerprintInput(expanded, expandedItems));
        assert.equal(fingerprint(minimal, minimalItems), fingerprint(expanded, expandedItems));
        const changed = structuredClone(minimal);
        changed.upstream.stage1_current_fingerprint = FP2;
        const changedItems = inspectAutomaticMaterialization(changed).items;
        assert.notEqual(fingerprint(minimal, minimalItems), fingerprint(changed, changedItems));
    }
    for (const [classification, expected] of [['REST_REPO', ['ΑΝ', true]],
        ['NON_WORK', ['ΜΕ', false]]]) {
        const h = harness(classification);
        const result = await completeWeeklyHrWorkflowStage2(h.args);
        assert.equal(result.materialized_count, 1);
        assert.equal(h.committed.daily[0].classification, classification);
        assert.strictEqual(h.committed.daily[0].session !== undefined, true);
        assert.equal(h.committed.audits[0].stage, 'STAGE2');
        assert.equal(h.committed.audits[0].stage2_resolution_items[0].classification,
            classification);
        assert.deepEqual(expected, classification === 'REST_REPO' ? ['ΑΝ', true] : ['ΜΕ', false]);
    }
    for (const [system, days, classification] of [
        ['5ΗΜΕΡΗ', 5, 'REST_REPO'], ['5ΗΜΕΡΗ', 4, 'NON_WORK'],
        ['6ΗΜΕΡΗ', 6, 'REST_REPO'], ['6ΗΜΕΡΗ', 5, 'NON_WORK']
    ]) {
        const candidate = context(classification);
        const date = candidate.lifecycle.stages.stage3.stage2_automatic_resolution_items[0].date;
        candidate.effectiveProfilesByDate[date] = { typos_apasxolhshs: '1',
            typos_ebdomadas: system, hmeres_ergasias_ebdomadas: days };
        assert.equal(inspectAutomaticMaterialization(candidate).status,
            'READY_TO_MATERIALIZE', `${system}/${days}/${classification}`);
    }
    const noAction = context(); noAction.lifecycle.stages.stage3
        .stage2_automatic_resolution_items = [];
    const none = await completeWeeklyHrWorkflowStage2({ ...harness('REST_REPO').args,
        initialContext: noAction });
    assert.equal(none.materialized_count, 0);
    for (const failure of ['daily', 'state', 'audit']) {
        const h = harness('REST_REPO', failure);
        await assert.rejects(() => completeWeeklyHrWorkflowStage2(h.args));
        assert.equal(h.committed.daily.length, 0);
        assert.equal(h.committed.audits.length, 0);
        assert.equal(h.committed.state.stage2, undefined);
    }
    {
        const h = harness('REST_REPO');
        await completeWeeklyHrWorkflowStage2(h.args);
        const replay = await completeWeeklyHrWorkflowStage2(h.args);
        assert.equal(replay.idempotent, true);
        assert.equal(h.committed.daily.length, 1);
        assert.equal(h.committed.audits.length, 1);
        const changed = context('NON_WORK');
        changed.scope = h.initial.scope;
        changed.rows[0]._id = h.initial.rows[0]._id;
        await assert.rejects(() => completeWeeklyHrWorkflowStage2({ ...h.args,
            initialContext: changed }), { code: 'STAGE2_REQUEST_ID_CONFLICT' });
    }
    {
        const h = harness('REST_REPO');
        const changedClassification = context('NON_WORK');
        changedClassification.scope = h.initial.scope;
        changedClassification.rows[0]._id = h.initial.rows[0]._id;
        await assert.rejects(() => completeWeeklyHrWorkflowStage2({ ...h.args,
            loadFreshContext: async () => changedClassification }),
        { code: 'STAGE2_INPUT_CHANGED' });
    }
    {
        const h = harness('NON_WORK');
        const changedRow = structuredClone(h.initial);
        changedRow.rows[0].kathgoria_ergasias_apologistika = 'ΜΕ';
        await assert.rejects(() => completeWeeklyHrWorkflowStage2({ ...h.args,
            loadFreshContext: async () => changedRow }),
        { code: 'STAGE2_CANONICAL_ROW_CHANGED' });
    }
    {
        const h = harness('REST_REPO');
        const changedStage1 = structuredClone(h.initial);
        changedStage1.upstream.stage1_current_fingerprint = 'c'.repeat(64);
        await assert.rejects(() => completeWeeklyHrWorkflowStage2({ ...h.args,
            loadFreshContext: async () => changedStage1 }),
        { code: 'STAGE2_INPUT_CHANGED' });
    }
    {
        const fullDateWins = context('REST_REPO');
        fullDateWins.effectiveProfile = { typos_apasxolhshs: '1' };
        assert.equal(inspectAutomaticMaterialization(fullDateWins).status,
            'READY_TO_MATERIALIZE');
        const nonFullDateWins = context('NON_WORK');
        nonFullDateWins.effectiveProfile = { typos_apasxolhshs: '0' };
        assert.equal(inspectAutomaticMaterialization(nonFullDateWins).status,
            'READY_TO_MATERIALIZE');
        const unknown = context('REST_REPO');
        unknown.effectiveProfile = { typos_apasxolhshs: '0' };
        unknown.effectiveProfilesByDate['2026-06-09'] = {};
        assert.equal(inspectAutomaticMaterialization(unknown).code,
            'STAGE2_DAILY_PROFILE_CHANGED');
    }
    {
        const h = harness('NON_WORK');
        h.initial.lifecycle.stages.stage3.pending_dates = ['2026-06-16'];
        await assert.rejects(() => completeWeeklyHrWorkflowStage2(h.args),
            { code: 'STAGE2_DATE_MOVED_TO_STAGE3' });
    }
    {
        const h = harness('NON_WORK');
        const changedProfile = structuredClone(h.initial);
        changedProfile.effectiveProfilesByDate['2026-06-16'].typos_apasxolhshs = '2';
        await assert.rejects(() => completeWeeklyHrWorkflowStage2({ ...h.args,
            loadFreshContext: async () => changedProfile }),
        { code: 'STAGE2_INPUT_CHANGED' });
    }
    {
        const h = harness('NON_WORK');
        const actualWork = structuredClone(h.initial);
        actualWork.rows[0].cards_apo_ora_01 = '08:00';
        actualWork.rows[0].cards_eos_ora_01 = '12:00';
        actualWork.rows[0].cards_ores_ergasias = 4;
        await assert.rejects(() => completeWeeklyHrWorkflowStage2({ ...h.args,
            loadFreshContext: async () => actualWork }),
        { code: 'STAGE2_ACTUAL_WORK_OR_CARD_EVIDENCE' });
    }
    {
        const h = harness('REST_REPO');
        h.initial.scope.employee_id = '507f191e810c19729de860eb';
        h.initial.scope.week_start = '2026-06-08';
        h.initial.scope.week_end = '2026-06-14';
        const persistedEmployeeId = { bsonType: 'ObjectId', value: '507f191e810c19729de860eb' };
        const persistedWeekStart = new Date('2026-06-08T00:00:00Z');
        const persistedWeekEnd = new Date('2026-06-14T00:00:00Z');
        const persistedState = { team: 'THA', company_kod: 'company', ypokatasthma: '0000',
            employee_id: persistedEmployeeId, week_start: persistedWeekStart,
            week_end: persistedWeekEnd, stage1: { status: 'COMPLETED',
                completion_fingerprint: FP1, effective_fingerprint: FP1, version: 4 } };
        let updateFilter;
        h.args.stateModel = { findOne: () => ({ session() { return this; },
            async lean() { return persistedState; } }), collection: { async updateOne(filter) {
            updateFilter = filter; return { matchedCount: 1 };
        } } };
        const result = await completeWeeklyHrWorkflowStage2(h.args);
        assert.equal(result.completed, true);
        assert.strictEqual(updateFilter.employee_id, persistedEmployeeId);
        assert.strictEqual(updateFilter.week_start, persistedWeekStart);
        assert.strictEqual(updateFilter.week_end, persistedWeekEnd);
        assert.equal(updateFilter['stage1.version'], 4);
        assert.deepEqual(updateFilter['stage2.version'], { $exists: false });

        const conflict = harness('REST_REPO');
        conflict.initial.scope.employee_id = '507f191e810c19729de860eb';
        conflict.initial.scope.week_start = '2026-06-08';
        conflict.initial.scope.week_end = '2026-06-14';
        conflict.args.stateModel = { findOne: () => ({ session() { return this; },
            async lean() { return { ...persistedState, stage2: { status: 'OPEN', version: 2 } }; } }),
        collection: { async updateOne(filter) {
            assert.strictEqual(filter.employee_id, persistedEmployeeId);
            assert.equal(filter['stage1.version'], 4);
            assert.equal(filter['stage2.version'], 2);
            return { matchedCount: 0 };
        } } };
        await assert.rejects(() => completeWeeklyHrWorkflowStage2(conflict.args),
            { code: 'STAGE2_VERSION_CONFLICT' });
    }
    console.log('weekly HR Stage-2 atomic materialization tests passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
