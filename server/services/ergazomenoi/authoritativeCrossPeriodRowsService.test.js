'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { composeAuthoritativeCrossPeriodRows: compose, blockedWeekPayload } = require('./authoritativeCrossPeriodRowsService');
const { buildWeeklyHrLifecycleProjection } = require('./apasxoliseisWeeklyHrLifecycleProjectionService');
const { buildWeeklyHrWorkflowProjection } = require('./apasxoliseisWeeklyHrWorkflowProjectionService');
const { resolveDailyActualWorkFacts } = require('./apasxoliseisDailyActualWorkFactsService');
const { projectSavedBoundaryRepoDecisions } = require('./savedBoundaryRepoProjectionService');
const scope = { team: 'synthetic', company_kod: 'company', ypokatasthma: '0000', period_start: '2026-09-01', period_end: '2026-09-30' };
const profile = { hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40, mo_oron_hmerhsias_ergasias: 8, typos_ebdomadas: '5ΗΜΕΡΗ', typos_apasxolhshs: '0' };
function fixture(count = 1) {
    const live = [], frozen = [];
    for (let employee = 1; employee <= count; employee++) for (let index = 0; index < 7; index++) {
        const date = new Date('2026-09-28'); date.setUTCDate(date.getUTCDate() + index);
        const day = date.toISOString().slice(0, 10), rest = index === 0 || index === 6;
        const row = { _id: `${employee}-${day}`, team: scope.team, company_kod: scope.company_kod, ypokatasthma: '0000', kodikos: String(employee).padStart(4, '0'),
            hmeromhnia: date, kathgoria_ergasias: rest ? 'ΑΝ' : 'ΕΡΓ', kathgoria_ergasias_apologistika: rest ? 'ΑΝ' : 'ΕΡΓ',
            repo: rest, repo_apologistika: rest, adeia: false, adeia_apologistika: false, kathgoria_adeias_apologistika: '',
            ores_ergasias: rest ? 0 : 8, cards_ores_ergasias: rest ? 0 : 8.0666666667, ores_ergasias_apologistika: rest ? 0 : 7.57,
            cards_apo_ora_01: rest ? '' : index === 1 ? '09:55' : '09:54', cards_eos_ora_01: rest ? '' : '17:59',
            apo_ora_01_apologistika: rest ? '' : index === 1 ? '09:55' : '09:54', eos_ora_01_apologistika: rest ? '' : index === 1 ? '17:55' : '17:54',
            apologistiko_biblio: true, effective_profile_resolved: profile };
        live.push(index < 3 ? { ...row, cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '', apo_ora_01_apologistika: '', eos_ora_01_apologistika: '', repo_apologistika: false, apologistiko_biblio: false } : row);
        if (index < 3) frozen.push(row);
    }
    const snapshot = { snapshot_schema_version: 'employment-period-frozen:v3', source_calculation_version: 'synthetic', scope, daily_results: frozen, employees: [], applied_repo_transfers: [] };
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(canonicalize(snapshot))).digest('hex');
    const document = { ...scope, _id: 'frozen', frozen_snapshot: snapshot, frozen_snapshot_fingerprint: fingerprint };
    const control = { ...scope, status: 'FINALIZED', frozen_snapshot_id: 'frozen', frozen_snapshot_fingerprint: fingerprint };
    const calls = { controls: 0, snapshots: 0 };
    const query = value => ({ session() { return this; }, lean: async () => value });
    const models = { periodControlModel: { find() { calls.controls++; return query([control]); } }, frozenModel: { find() { calls.snapshots++; return query([document]); } } };
    return { live, snapshot, control, document, models, calls };
}
test('divergent live/frozen days: display intervals and all four stage evaluations equal authoritative input; no source mutation', async () => {
    const f = fixture(), before = JSON.stringify(f);
    const actual = await compose({ rows: f.live, scope, models: f.models });
    assert.deepEqual(actual.rows.slice(0, 3).map(row => [row.repo_apologistika, row.apo_ora_01_apologistika, row.eos_ora_01_apologistika]), [[true, '', ''], [false, '09:55', '17:55'], [false, '09:54', '17:54']]);
    assert.ok(actual.rows.slice(0, 3).every(row => row.authoritative_read_only && row.current_period_writable === false));
    const expected = [...f.snapshot.daily_results, ...f.live.slice(3)];
    for (const build of [buildWeeklyHrLifecycleProjection, buildWeeklyHrWorkflowProjection]) {
        const input = { effectiveProfile: profile, scope: { ...scope, week_start: '2026-09-28', week_end: '2026-10-04' }, periodScope: { period_start: '2026-10-01', period_end: '2026-10-31' } };
        assert.deepEqual(build({ ...input, weekRows: actual.rows }), build({ ...input, weekRows: expected }));
    }
    assert.deepEqual(actual.rows.map(row => resolveDailyActualWorkFacts(row)), expected.map(row => resolveDailyActualWorkFacts(row)));
    const parsed = JSON.parse(before); assert.deepEqual(JSON.parse(JSON.stringify(f.live)), parsed.live); assert.deepEqual(JSON.parse(JSON.stringify(f.snapshot)), parsed.snapshot);
    actual.rows[1].effective_profile_resolved.hmeres_ergasias_ebdomadas = 99; assert.equal(f.snapshot.daily_results[1].effective_profile_resolved.hmeres_ergasias_ebdomadas, 5);
});
test('missing/corrupt snapshot or missing day: no live fallback, only affected week blocked', async () => {
    for (const kind of ['missing', 'fingerprint', 'day']) {
        const f = fixture();
        if (kind === 'missing') f.models.frozenModel.find = () => ({ lean: async () => [] });
        if (kind === 'fingerprint') f.document.frozen_snapshot_fingerprint = '0'.repeat(64);
        if (kind === 'day') { f.snapshot.daily_results.pop(); const hash = crypto.createHash('sha256').update(JSON.stringify(canonicalize(f.snapshot))).digest('hex'); f.control.frozen_snapshot_fingerprint = hash; f.document.frozen_snapshot_fingerprint = hash; }
        await assert.rejects(compose({ rows: f.live, scope, models: f.models }), /Δεν ανακτήθηκε/);
        const extra = { ...f.live.at(-1), _id: 'other-week', hmeromhnia: new Date('2026-10-12') };
        const result = await compose({ rows: [...f.live, extra], scope, models: f.models, tolerant: true });
        assert.deepEqual(result.rows.map(row => row._id), ['other-week']); assert.equal(result.blockedWeeks.length, 1);
        const blocked = blockedWeekPayload(result.blockedWeeks[0]); assert.equal(blocked.write_enabled, false);
        assert.ok(Object.values(blocked.lifecycle_projection.stages).every(stage => stage.enabled === false));
    }
});
test('missing live day restored; open-period records stay current; request cache cannot leak mutable snapshot values', async () => {
    const f = fixture(), cache = new Map();
    const first = await compose({ rows: f.live.filter((_, i) => i !== 1), scope, models: f.models, cache });
    assert.equal(first.rows.length, 7); assert.equal(first.rows.find(row => row._id === f.live[1]._id).cards_apo_ora_01, '09:55');
    f.live[4].ores_ergasias = 3;
    const second = await compose({ rows: f.live, scope, models: f.models, cache }); assert.equal(second.rows[4].ores_ergasias, 3);
    assert.deepEqual(f.calls, { controls: 1, snapshots: 1 });
    await compose({ rows: f.live, scope, models: f.models }); assert.deepEqual(f.calls, { controls: 2, snapshots: 2 });
});
test('1000 employees: two metadata commands total, including concurrent same-request callers', async () => {
    const f = fixture(1000), cache = new Map();
    const results = await Promise.all([1, 2, 3].map(() => compose({ rows: f.live, scope, models: f.models, cache })));
    assert.ok(results.every(result => result.rows.length === 7000)); assert.deepEqual(f.calls, { controls: 1, snapshots: 1 });
});
test('approved cross-period corrective overlay still applies after frozen composition, without changing frozen evidence', async () => {
    const f = fixture(); const { rows } = await compose({ rows: f.live, scope, models: f.models });
    const { buildDeferredCrossPeriodRepoResolution } = require('./deferredCrossPeriodRepoResolutionService');
    const identity = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: '0000', employee_id: 'employee-1',
        week_start: '2026-09-28', week_end: '2026-10-04', source_period_start: '2026-09-01', source_period_end: '2026-09-30' };
    const source = { row_id: rows[2]._id, hmeromhnia: '2026-09-30' }, target = { row_id: rows[3]._id, hmeromhnia: '2026-10-01' };
    const before = JSON.stringify(f.snapshot);
    const decision = buildDeferredCrossPeriodRepoResolution({
        deferredWeek: { ...identity, deferred_week_id: JSON.stringify(Object.values(identity)) },
        fullWeekContext: { daily_rows: rows.map(row => ({ ...row, employee_id: identity.employee_id })) },
        sourcePeriod: { period_start: '2026-09-01', period_end: '2026-09-30' },
        targetPeriod: { period_start: '2026-10-01', period_end: '2026-10-31' },
        resolutionPeriod: { period_start: '2026-10-01', period_end: '2026-10-31' }, source, target,
        beforeValues: [source, target], proposedAccountingAfterValues: [
            { ...source, kathgoria_ergasias_apologistika: 'ΕΡΓ', repo_apologistika: false },
            { ...target, kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true }],
        frozenSnapshotFingerprint: f.control.frozen_snapshot_fingerprint,
        hr: { user_id: '507f191e810c19729de860ea', user_name: 'Synthetic HR', user_role: 'HR', resolved_at: '2026-10-05T09:00:00Z', resolution_reason: 'Synthetic approved correction' }
    });
    projectSavedBoundaryRepoDecisions([rows], [decision]);
    assert.equal(rows[3].kathgoria_ergasias_apologistika, 'ΑΝ'); assert.equal(rows[3].repo_apologistika, true);
    assert.equal(rows[1].apo_ora_01_apologistika, '09:55'); assert.equal(JSON.stringify(f.snapshot), before);
});
test('controller stage preparation and profile resolution preserve frozen values without consulting current terms', async () => {
    const f = fixture(); const { rows } = await compose({ rows: f.live, scope, models: f.models });
    const hooks = require('../../controllers/ergazomenoi/erganhController').__stage3DailyEmploymentProfileTestHooks;
    const row = rows[1], before = JSON.stringify(row);
    const prepared = hooks.prepareWeeklyHrStage2LifecycleRow({ row, effectiveProfile: { hmeres_ergasias_ebdomadas: 6 }, reviewPhaseCode: 'different' });
    assert.deepEqual(prepared, row);
    const resolved = hooks.resolveWeeklyHrSearchDailyProfile({ row, resolveProfileForDate() { throw new Error('Current terms must not be used'); } });
    assert.deepEqual(resolved, profile); assert.deepEqual(hooks.weeklyHrStage2LifecycleProfileFromRow(prepared), profile);
    assert.equal(JSON.stringify(row), before);
});
