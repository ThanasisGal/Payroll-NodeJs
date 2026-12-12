'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const controller = require('../../controllers/ergazomenoi/erganhController');
const PeriodModel = require('../../models/apasxoliseisPeriodControl');
const FrozenModel = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const CorrectiveModel = require('../../models/apasxoliseisPeriodCorrectiveCase');
const { createEmploymentPeriodCalculationService } = require('./employmentPeriodCalculationService');
const { buildEmploymentPeriodFrozenSnapshot, canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { finalizeEmploymentPeriod } = require('./apasxoliseisPeriodLifecycleService');
const { declaredPipelineState, cardsPipelineState } = require('./erganiDataPipelineService');
const { athensBusinessDate, validateInterimRange, interimWeekKey } = require('./employmentInterimScopeService');

mongoose.Query.prototype.exec = () => { throw Error('DATABASE_ACCESS_FORBIDDEN'); };
const scope = { team: 'SYNTHETIC', company_kod: '507f1f77bcf86cd799439099', ypokatasthma: '0000',
    period_start: new Date('2026-12-01'), period_end: new Date('2026-12-31') };
const session = { userId: '507f1f77bcf86cd799439011', userRole: 'HR', yearInUse: '2026' };
const employee = { _id: session.userId, kodikos: '001', ypokatasthma: '0000',
    typos_apasxolhshs: 'ΠΛΗΡΗΣ', plhrhs_apasxolhsh: true, typos_ebdomadas: '5',
    hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40, mo_oron_hmerhsias_ergasias: 8 };
const day = number => `2026-12-${String(number).padStart(2, '0')}`;
const query = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; },
    session() { return this; }, async lean() { return structuredClone(value); } });
const hash = value => createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');

function harness({ frozenRows = [], status = 'OPEN' } = {}) {
    const rows = new Map(Array.from({ length: 31 }, (_, i) => {
        const date = day(i + 1);
        const row = { _id: date, team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
            kodikos: employee.kodikos, hmeromhnia: new Date(date),
            kathgoria_ergasias: 'ΕΡΓ', apo_ora_01: '08:00', eos_ora_01: '16:00', ores_ergasias: 8,
            cards_apo_ora_01: i === 4 ? '' : '08:00', cards_eos_ora_01: i === 4 ? '' : '16:00',
            cards_ores_ergasias: i === 4 ? 0 : 8 };
        row.ergani_pipeline = declaredPipelineState(null, row);
        return [date, row];
    }));
    const currentControl = { ...scope, status, active_calculation_id: '', successful_calculation_version: 0 };
    const checks = [];
    let counter = 0;
    let wait = null;
    const deps = { ...controller.employmentPeriodCalculationDependencies(),
        ErgazomenoiModel: { find: () => query([employee]) },
        IstorikoProslhpseonAllagonModel: null,
        preloadBorrowedEmploymentProfileContexts: async () => new Map(),
        preloadEffectiveHolidayContextProvider: async () => ({
            resolveForEmployeeDate: () => ({ effectiveProfile: employee, holidayContext: { argiesByDateKey: new Map() } }),
            resolveArrangementForEmployeeDate: () => ({ arrangementEffective: false })
        }),
        buildNoCardsDisplayContext: async () => ({ companySettings: {} }),
        Models_A: { KathgoriesAdeiasModel: { find: () => query([]) } },
        loadAppliedRepoTransferProtectionContext: async () => ({ entriesByRowId: {} }),
        getWeeklyRepoTransferApplyRuntimeState: () => ({ enabled: false }),
        loadInterimFrozenContext: async () => frozenRows,
        ProdhlomenaOrariaModel: { find({ hmeromhnia }) {
            return query([...rows.values()].filter(row => row.hmeromhnia >= hmeromhnia.$gte && row.hmeromhnia <= hmeromhnia.$lte));
        }, async bulkWrite(operations, options) {
            assert.ok(options.session);
            for (const { updateOne } of operations) {
                const row = rows.get(updateOne.filter._id);
                assert.ok(row);
                assert.equal(updateOne.upsert, false);
                const fields = updateOne.update.$set;
                if (fields['ergani_pipeline.interim']) row.ergani_pipeline.interim = fields['ergani_pipeline.interim'];
                else Object.assign(row, fields);
            }
            return { matchedCount: operations.length, modifiedCount: operations.length };
        } },
        async acquirePeriodCalculationOwnership({ scope: owner }) {
            assert.deepEqual(owner, scope);
            if (currentControl.status === 'FINALIZED') throw Object.assign(Error(), { code: 'PERIOD_CONTROL_FINALIZED', statusCode: 409 });
            if (currentControl.active_calculation_id) throw Object.assign(Error(), { code: 'PERIOD_CONTROL_CALCULATION_IN_PROGRESS', statusCode: 409 });
            currentControl.active_calculation_id = `operation-${++counter}`;
            if (wait) await wait;
            return { calculationId: currentControl.active_calculation_id };
        },
        async runWithPeriodCalculationWriteFence({ scope: owner, calculationId, work }) {
            assert.deepEqual(owner, scope);
            assert.equal(calculationId, currentControl.active_calculation_id);
            return work({ session: {} });
        },
        async releasePeriodCalculationOwnership({ scope: owner, calculationId, successful, transactionRunner }) {
            assert.deepEqual(owner, scope);
            assert.equal(calculationId, currentControl.active_calculation_id);
            if (successful) currentControl.successful_calculation_version++;
            if (transactionRunner) await transactionRunner(async dbSession => assert.ok(dbSession));
            currentControl.active_calculation_id = '';
        },
        async runWeeklyRepoPostCheck(options) {
            checks.push(options);
            const interimUpdates = new Map();
            for (const [id] of options.interim?.dailyUpdates || []) {
                const row = rows.get(id);
                const week = options.interim.weeks.get(interimWeekKey(row));
                interimUpdates.set(id, { synthetic_week_result: week === 'COMPLETE' ? 8 : null });
            }
            return { interimUpdates, recordsChecked: 0, recordsUpdated: 0, deviations: [] };
        }
    };
    const calc = createEmploymentPeriodCalculationService(deps);
    return { rows, checks, currentControl, wait: value => { wait = value; }, receiveCards(through) {
        for (const [date, row] of rows) if (date <= through) row.ergani_pipeline = cardsPipelineState(row, row);
    }, run({ until = day(10), mode = 'INTERIM', now = new Date('2026-12-10T22:00:00Z') } = {}) {
        return calc({ input: { apo_hmeromhnia: day(1), eos_hmeromhnia: until, calculation_mode: mode },
            accessScope: { effectiveTeam: scope.team, companyId: scope.company_kod, ypokatasthma: scope.ypokatasthma,
                dateRange: { startDate: scope.period_start, endDate: new Date(until) } },
            resolvePeriodScope: async () => scope, actorSession: session, enforceBusinessDate: true, now });
    } };
}

test('A–I, K: partial receipts, daily/weekly calculation, extension, expiry and full month', async () => {
    const frozenRows = [{ ...employee, _id: 'november', hmeromhnia: new Date('2026-11-30'),
        effective_profile_resolved: employee, is_locked: true, ores_pragmatikhs_ergasias_apologistika: 8 }];
    const frozenBefore = structuredClone(frozenRows);
    const h = harness({ frozenRows });
    h.receiveCards(day(10));
    assert.equal(h.rows.get(day(5)).ergani_pipeline.cards_pending, false, 'A: confirmed without punches');
    assert.equal(h.rows.get(day(11)).ergani_pipeline.cards_pending, true, 'A: schedule without receipt');
    const future = structuredClone([...h.rows.values()].slice(10));
    assert.equal((await h.run()).result.success, true, 'B');
    assert.equal(h.currentControl.successful_calculation_version, 0, 'B');
    assert.equal(h.rows.get(day(1)).ergani_pipeline.interim.week_status, 'COMPLETE', 'D');
    assert.equal(h.rows.get(day(1)).ergani_pipeline.interim.fields.synthetic_week_result, 8, 'D');
    assert.equal(h.rows.get(day(7)).ergani_pipeline.interim.week_status, 'OPEN_WEEK_PENDING_COMPLETION', 'E');
    assert.equal(h.rows.get(day(7)).ergani_pipeline.interim.fields.synthetic_week_result, null, 'E');
    assert.deepEqual([...h.rows.values()].slice(10), future, 'F');
    assert.ok([...h.rows.values()].every(row => row.repo_apologistika === undefined), 'F');
    assert.deepEqual(frozenRows, frozenBefore, 'L');
    assert.equal((await h.run({ until: day(11) })).result.code, 'EMPLOYMENT_INTERIM_DAY_NOT_COMPLETE', 'F');
    h.receiveCards(day(11));
    const grown = { until: day(11), now: new Date('2026-12-11T22:00:00Z') };
    assert.equal((await h.run(grown)).result.success, true, 'G');
    assert.equal(h.rows.get(day(11)).ergani_pipeline.interim.through, day(11), 'G');
    const results = [...h.rows.values()].map(row => row.ergani_pipeline.interim?.fields);
    assert.equal((await h.run(grown)).result.success, true, 'I');
    assert.deepEqual([...h.rows.values()].map(row => row.ergani_pipeline.interim?.fields), results, 'I');
    const edited = h.rows.get(day(2));
    edited.ergani_pipeline = declaredPipelineState(edited, { ...edited, apo_ora_01: '09:00' });
    assert.equal(edited.ergani_pipeline.interim, undefined, 'H');
    edited.ergani_pipeline = cardsPipelineState(edited, edited);
    assert.equal((await h.run(grown)).result.success, true, 'H');
    edited.ergani_pipeline = cardsPipelineState(edited, { ...edited, cards_eos_ora_01: '17:00' });
    assert.equal(edited.ergani_pipeline.interim, undefined, 'H');
    h.receiveCards(day(31));
    const monthly = await h.run({ until: day(31), mode: 'MONTHLY', now: new Date('2026-12-31T22:00:00Z') });
    assert.equal(monthly.result.success, true, 'K');
    assert.equal(h.currentControl.successful_calculation_version, 1, 'K');
    assert.equal(h.checks.at(-1).deferFollowingMonth, true, 'K');
    assert.equal(h.rows.get(day(11)).ergani_pipeline.interim, undefined, 'K');
});

test('C/H: the review rejects incomplete or superseded scope and serves only matching interim rows', async t => {
    const h = harness();
    h.receiveCards(day(10));
    assert.equal((await h.run()).result.success, true);
    const { PeriodsModel } = require('../../models/stathera_arxeia');
    const { YpokatasthmataModel } = require('../../models/companies');
    const { ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
    const lifecycle = require('./employmentReviewLifecycleScopeService');
    t.mock.method(PeriodsModel, 'findOne', () => query({ apo: scope.period_start, eos: scope.period_end }));
    t.mock.method(YpokatasthmataModel, 'findOne', () => query({ _id: session.userId }));
    t.mock.method(PeriodModel, 'findOne', () => query(h.currentControl));
    t.mock.method(PeriodModel, 'find', () => query([]));
    t.mock.method(lifecycle, 'loadEmploymentReviewLifecycleScope', async () => ({ employees: [employee] }));
    t.mock.method(lifecycle, 'applyEmploymentReviewLifecycleScope', () => {});
    t.mock.method(ProdhlomenaOrariaModel, 'find', () => query([...h.rows.values()].slice(0, 10)));
    const realDate = Date;
    t.mock.method(globalThis, 'Date', class extends realDate {
        constructor(...args) { super(...(args.length ? args : ['2026-12-11T09:00:00+02:00'])); }
    });
    const capturedWeeks = new Map();
    const currentWeeks = () => {
        const weeks = new Map();
        for (const row of [...h.rows.values()].slice(0, 10)) {
            const key = interimWeekKey(row);
            if (!weeks.has(key)) weeks.set(key, []);
            weeks.get(key).push(row.ergani_pipeline.cards_pending);
        }
        return new Map([...weeks].map(([key, days]) => [key, { inputRevision: hash(days) }]));
    };
    for (const [key, data] of currentWeeks()) capturedWeeks.set(key, data);
    for (const row of [...h.rows.values()].slice(0, 10)) {
        row.ergani_pipeline.interim.input_revision = capturedWeeks.get(interimWeekKey(row)).inputRevision;
    }
    const read = (pagination = {}) => controller.__interimCalculationTestHooks.loadInterimEmploymentReview({
        query: { apo_hmeromhnia: day(1), eos_hmeromhnia: day(10), ypokatasthma: '0000', ...pagination },
        session: { ...session, userTeam: scope.team, companyInUse: scope.company_kod, periodInUse: '12' }
    }, async () => ({ weeks: currentWeeks() }));
    const reviewed = await read();
    assert.equal(reviewed.success, true);
    assert.equal(reviewed.rows.length, 10);
    assert.equal(reviewed.pipelineComplete, false);
    assert.ok(reviewed.rows.every(row => row.interim_review && row.interim_evidence && !row.ergani_pipeline));
    const second = await read({ page: '2', limit: '3' });
    assert.deepEqual(second.rows.map(row => row._id), [day(4), day(5), day(6)]);
    assert.equal(second.total, 10);
    assert.equal(second.totalPages, 4);
    assert.deepEqual(second.interim_calculation.weeks, reviewed.interim_calculation.weeks);
    h.rows.get(day(3)).ergani_pipeline = declaredPipelineState(h.rows.get(day(3)), { apo_ora_01: '00:01' });
    const partial = await read();
    assert.equal(partial.interim_calculation.stale_rows, 6);
    assert.equal(partial.rows.length, 4);
});

test('J: interim results cannot confer the monthly finalization authorization', async () => {
    await assert.rejects(finalizeEmploymentPeriod({ session, scope,
        reason: 'Συνθετική δοκιμή', requestId: 'interim-finalization-test', requireMonthlyCalculation: true,
        now: new Date('2026-12-31T22:00:00Z'), snapshotInput: { dailyResults: [] },
        transactionRunner: work => work({}), indexGuard: async () => {},
        frozenModel: { findOne: () => query(null), create: () => assert.fail('must not freeze') },
        periodControlModel: { findOne: () => query({ status: 'LOCKED', successful_calculation_version: 0 }) }
    }), { code: 'EMPLOYMENT_MONTH_CALCULATION_REQUIRED' });
});

test('K: a completed December may be finalized on January 1 using only December results', async () => {
    const now = new Date('2026-12-31T22:00:00Z');
    let saved;
    const snapshotInput = { dailyResults: Array.from({ length: 31 }, (_, index) => ({
        kodikos: employee.kodikos, hmeromhnia: day(index + 1), ypokatasthma: '0000',
        ergani_pipeline: { cards_pending: false, calculation_pending: false }
    })) };
    const result = await finalizeEmploymentPeriod({ session, scope,
        reason: 'Συνθετική δοκιμή', requestId: 'full-month-finalization-test', requireMonthlyCalculation: true,
        now, snapshotInput, loadFreshSnapshotInput: async () => snapshotInput,
        transactionRunner: work => work({}), indexGuard: async () => {}, referenceFence: async () => {},
        frozenModel: { findOne: () => query(null), create: async ([document]) => {
            saved = document;
            return [{ ...document, _id: session.userId }];
        } },
        auditModel: { create: async () => {} },
        periodControlModel: { findOne: () => query({ ...scope, status: 'LOCKED', version: 1,
            successful_calculation_version: 1, last_successful_calculation_at: now }),
        findOneAndUpdate: async (_filter, update) => ({ status: update.$set.status }) }
    });
    assert.equal(result.control.status, 'FINALIZED');
    assert.equal(saved.frozen_snapshot.daily_results.length, 31);
});

test('oversized monthly snapshot fails before any boundary reads, claims or frozen writes', async () => {
    const snapshotInput = { dailyResults: [{ kodikos: employee.kodikos, hmeromhnia: day(1), ypokatasthma: '0000',
        compensation_breakdown_apologistika: { synthetic_data: 'x'.repeat(9 * 1024 * 1024) } }] };
    const { assertFrozenSnapshotCompensationFits } = require('./apasxoliseisPeriodFrozenSnapshotService');
    assert.throws(() => assertFrozenSnapshotCompensationFits(snapshotInput.dailyResults, snapshotInput.dailyResults),
        error => error.code === 'EMPLOYMENT_FROZEN_SNAPSHOT_TOO_LARGE' && error.snapshotBytesIsMinimum === true);
    await assert.rejects(finalizeEmploymentPeriod({ session, scope,
        reason: 'Συνθετική δοκιμή ορίου αποθήκευσης', requestId: 'snapshot-size-regression',
        snapshotInput, indexGuard: async () => {},
        verifyFinalizationBoundary: () => assert.fail('must fail before the boundary reads'),
        transactionRunner: () => assert.fail('must fail before the write transaction')
    }), error => error.code === 'EMPLOYMENT_FROZEN_SNAPSHOT_TOO_LARGE' && error.snapshotBytes > 16 * 1024 * 1024);
});

test('L: November approved correction is read only and independently authenticated', async t => {
    const old = { ...scope, period_start: new Date('2026-11-01'), period_end: new Date('2026-11-30') };
    const daily = { ...employee, hmeromhnia: '2026-11-30', ores_ergasias_apologistika: 135 + 25 / 60 };
    const frozen = buildEmploymentPeriodFrozenSnapshot({ scope: old, dailyResults: [daily] });
    const doc = { ...old, _id: session.userId, ...frozen, frozen_snapshot: frozen.snapshot };
    const control = { ...old, frozen_snapshot_id: doc._id, frozen_snapshot_fingerprint: doc.frozen_snapshot_fingerprint };
    const corrected_result = { daily_results: [{ ...daily, ores_ergasias_apologistika: 160 + 3 / 60 }] };
    const corrected_result_fingerprint = hash(corrected_result);
    const before = structuredClone({ doc, corrected_result });
    t.mock.method(PeriodModel, 'find', () => query([control]));
    t.mock.method(FrozenModel, 'findOne', () => query(doc));
    t.mock.method(CorrectiveModel, 'findOne', filter => {
        assert.equal(filter.status, 'CLOSED');
        return query({ corrected_result, corrected_result_fingerprint });
    });
    const rows = await controller.__interimCalculationTestHooks.loadInterimFrozenContext({
        scope, rows: [employee], from: old.period_end, to: scope.period_start });
    assert.equal(rows[0].ores_ergasias_apologistika, 160 + 3 / 60);
    assert.equal(Math.round((rows[0].ores_ergasias_apologistika - daily.ores_ergasias_apologistika) * 60), 24 * 60 + 38);
    assert.deepEqual({ doc, corrected_result }, before);
});

test('M/N: only one owner, finalized periods refuse interim and Athens changes day at midnight', async () => {
    const h = harness();
    h.receiveCards(day(10));
    let resume;
    h.wait(new Promise(resolve => { resume = resolve; }));
    const first = h.run();
    await new Promise(resolve => setImmediate(resolve));
    const second = await h.run();
    assert.equal(second.result.code, 'PERIOD_CONTROL_CALCULATION_IN_PROGRESS');
    resume();
    assert.equal((await first).result.success, true);
    assert.equal(h.currentControl.active_calculation_id, '');
    const final = harness({ status: 'FINALIZED' });
    assert.equal((await final.run()).result.code, 'PERIOD_CONTROL_FINALIZED');
    assert.equal(final.checks.length, 0);
    assert.equal(athensBusinessDate(new Date('2026-12-10T21:59:59Z')), day(10));
    assert.equal(athensBusinessDate(new Date('2026-12-10T22:00:00Z')), day(11));
    assert.throws(() => validateInterimRange(scope, day(1), day(31), '2027-01-01'),
        { code: 'PERIOD_CONTROL_SCOPE_MISMATCH' });
});
