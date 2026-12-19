'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const Module = require('node:module');
const { forbidRealSettlementMongo } = require('../../../test/fixtures/forbidRealSettlementMongo');
const evidenceService = require('./employmentCalculationEvidenceService');
let pureV2Ms = 0;
const buildResults = evidenceService.buildEmploymentTimeResults;
mock.method(evidenceService, 'buildEmploymentTimeResults', input => {
    const start = performance.now();
    const result = buildResults(input);
    pureV2Ms += performance.now() - start;
    return result;
});
const { createEmploymentPeriodCalculationService } = require('./employmentPeriodCalculationService');
const { buildWeeklyRepoPostCheckWritePlan } = require('./apasxoliseisWeeklyPostCheckWritePlanService');
const { buildWeeklyIllegalOvertimeUpdate } = require('./apasxoliseisWeeklyIllegalOvertimeCalculationService');
const { saveCorrectiveResult } = require('./apasxoliseisPeriodLifecycleService');
const { storedFrozenFingerprint } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { buildEmploymentTimeResults, withSyntheticEmploymentTimeCalculation, FLAG } =
    require('./employmentCalculationEvidenceService');
const { addDays, monday, weekday } = require('./employmentTimeIntervals');
const { range, week, regression30, declarationEvidence } = require('./fixtures/employmentTimeCalculationFixtures');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');

forbidRealSettlementMongo(mock);
const originalLoad = Module._load;
let controller;
try {
    Module._load = function (request, ...args) {
        if (request === '../../config/aws') return { s3Client: {} };
        if (request === 'libxmljs2') return {};
        return originalLoad.call(this, request, ...args);
    };
    controller = require('../../controllers/ergazomenoi/erganhController');
} finally { Module._load = originalLoad; }

const hooks = controller.__orphanDailyCalculationTestHooks;
const evaluation = Date.parse('2026-12-15T00:00:00Z') / 1000;
const scope = { team: 'SYNTHETIC', company_kod: '507f1f77bcf86cd799439012', ypokatasthma: '0000',
    period_start: new Date('2026-05-01'), period_end: new Date('2026-05-31') };
const actor = { userId: '507f191e810c19729de860ea', userRole: 'HR', userStatus: 'A', userName: 'Synthetic HR',
    yearInUse: '2026', companyKodikos: 'SYNTHETIC' };
const code = '0001';
const holidays = new Set();
const term = { type: 'FULL', workdays: 5, regime: 'GENERAL' };
const profile = { kathestos_apasxolhshs: '0', typos_apasxolhshs: '0',
    hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40,
    mo_oron_hmerhsias_ergasias: 8, hmeromhnia_proslhpshs: new Date('2026-01-01'),
    pososto_prosayxhshs_6hs_hmeras: 40, nomimoOromisthio: 7, pragmatikoOromisthio: 10 };
const holidayContext = { argiesByDateKey: new Map() };
const fixedWeek = Array.from({ length: 7 }, (_, index) => addDays('2026-05-04', index));

test('recorded historical terms select the usual regime and retain documented special regimes', () => {
    const { historicalTerms } = evidenceService;
    const historical = { ...profile, istorikoId: 'history-1', recordedWorkTerms: { ...profile } };
    for (const workdays of [5, 6]) {
        const terms = historicalTerms({ ...historical, hmeres_ergasias_ebdomadas: workdays,
            recordedWorkTerms: { ...historical.recordedWorkTerms, hmeres_ergasias_ebdomadas: workdays } });
        assert.deepEqual(terms, { type: 'FULL', workdays, regime: 'GENERAL',
            regimeSource: 'RECORDED_WORK_TERMS_GENERAL_COMPATIBILITY' });
    }
    const hotel = { ...historical, recordedWorkTerms: { ...profile, eidikh_kathgoria_ergazomenoy: '0009' } };
    assert.deepEqual(historicalTerms(hotel), { type: 'FULL', workdays: 5, regime: 'HOTEL' });
    const existingHotel = { ...historical, eidikh_kathgoria_ergazomenoy: '0009' };
    assert.equal(historicalTerms(existingHotel).regime, 'HOTEL');
    assert.equal(historicalTerms({ ...existingHotel,
        recordedWorkTerms: { ...profile, eidikh_kathgoria_ergazomenoy: '0000' } }).regime, 'GENERAL');
    assert.equal(historicalTerms(historical, { frozen: true }).regime, null);
    for (const change of [{ ores_ergasias_ebdomadas: null }, { hmeres_ergasias_ebdomadas: null },
        { ores_ergasias_ebdomadas: 35 }, { typos_apasxolhshs: '1' }]) {
        assert.equal(historicalTerms({ ...historical, recordedWorkTerms: { ...profile, ...change } }).regime, null);
    }
    assert.equal(historicalTerms({ ...historical, history_terms_unavailable: true }), null);
    assert.equal(historicalTerms(profile).regime, null);
    const partTime = { ...profile, kathestos_apasxolhshs: '1', typos_apasxolhshs: '1',
        ores_ergasias_ebdomadas: 20 };
    const partTimeTerms = historicalTerms({ ...partTime, istorikoId: 'history-2', recordedWorkTerms: partTime });
    assert.equal(partTimeTerms.regime, 'GENERAL');
    assert.equal(partTimeTerms.agreedSeconds, undefined);
});

test('ordinary compatibility is traceable and a certified arrangement takes precedence', () => {
    const historical = { ...profile, istorikoId: 'history-1', recordedWorkTerms: { ...profile } };
    const input = week([500, 0, 0, 0, 0, 0, 0]);
    const evidence = getEvidence(input);
    const recorded = evidence.attendanceByDate.get(input.from);
    const calculate = terms => {
        evidence.attendanceByDate.set(input.from, { ...recorded, terms });
        return buildResults({ entries: [{ row: createRow(input.from), profile: historical, origin: 'OPEN' }],
            evidenceByEmployee: new Map([[code, evidence]]), from: input.from, through: input.through,
            asOf: evaluation }).values().next().value;
    };
    const ordinary = calculate({ ...term, regime: null });
    assert.equal(ordinary.categories.REGULAR, 8 * 3600);
    assert.equal(ordinary.provenance.regimeSource, 'RECORDED_WORK_TERMS_GENERAL_COMPATIBILITY');
    assert.equal(ordinary.provenance.profileReference, historical.istorikoId);
    const arrangement = calculate({ ...term, regime: 'ARRANGEMENT',
        arrangement: { reference: 'recorded-agreement', verified: true, authorizedWorkSeconds: 9 * 3600 } });
    assert.equal(arrangement.categories.ARRANGED, 20 * 60);
    assert.equal(arrangement.provenance.regimeSource, undefined);
});

function createRow(date, kodikos = code) {
    const works = weekday(date) >= 1 && weekday(date) <= 5;
    return { ...scope, _id: `${kodikos}|${date}`, kodikos, hmeromhnia: new Date(date),
        kathgoria_ergasias: works ? 'ΕΡΓ' : 'ΑΝ', repo: !works,
        ores_ergasias: works ? 8 : 0, apo_ora_01: works ? '08:00' : '', eos_ora_01: works ? '16:00' : '',
        cards_apo_ora_01: works ? '08:00' : '', cards_eos_ora_01: works ? '16:00' : '',
        cards_ores_ergasias: works ? 8 : 0, ergani_pipeline: { cards_pending: false } };
}

function getEvidence(input) {
    const intervals = Map.groupBy(input.intervals, item => item.workDate ?? item.sourceRef.slice(10, 20));
    return { attendanceByDate: new Map(input.days.map(day => [day.date, {
        ...day, verified: true, reference: 'fixture:' + day.date,
        intervals: intervals.get(day.date) ?? []
    }])), overtime: input.evidence };
}

function callV2(model, evidenceByEmployee, work, extra = {}) {
    const previous = process.env[FLAG];
    process.env[FLAG] = 'TRUE';
    const loadEvidenceBatch = ({ employeeCodes }) => new Map(employeeCodes.filter(code => evidenceByEmployee.has(code))
        .map(code => [code, evidenceByEmployee.get(code)]));
    return Promise.resolve().then(() => withSyntheticEmploymentTimeCalculation({
        asOf: evaluation, model, loadEvidenceBatch, ...extra
    }, work)).finally(() => {
        if (previous === undefined) delete process.env[FLAG];
        else process.env[FLAG] = previous;
    });
}

function periodHarness(rows, { period = scope, frozenRows = [], legacyPostCheck = false } = {}) {
    const writes = [];
    const releases = [];
    const codes = [...new Set(rows.map(row => row.kodikos))];
    const employees = codes.map(kodikos => ({ ...period, ...profile, kodikos }));
    const byId = new Map(rows.map(row => [String(row._id), row]));
    const stats = { readsMs: 0, reads: 0, pureLegacyMs: 0, projectionV2Ms: 0 };
    const query = get => ({ select() { return this; }, sort() { return this; }, async lean() {
        const started = performance.now();
        const value = get();
        stats.readsMs += performance.now() - started;
        stats.reads++;
        return value;
    } });
    const model = { find: filter => query(() => {
        const allowed = new Set(filter.kodikos.$in);
        return rows.filter(row => allowed.has(row.kodikos) &&
            row.hmeromhnia >= filter.hmeromhnia.$gte && row.hmeromhnia <= filter.hmeromhnia.$lte);
    }), async bulkWrite(operations) {
        for (const { updateOne } of operations) {
            const row = byId.get(String(updateOne.filter._id));
            assert.ok(row && !row.is_locked);
            writes.push(updateOne);
            Object.assign(row, updateOne.update.$set);
        }
        return { matchedCount: operations.length, modifiedCount: operations.length };
    } };
    const deps = { ...controller.employmentPeriodCalculationDependencies(),
        ErgazomenoiModel: { find: filter => query(() => filter.kodikos?.$in
            ? employees.filter(employee => filter.kodikos.$in.includes(employee.kodikos)) : employees) },
        IstorikoProslhpseonAllagonModel: null,
        ProdhlomenaOrariaModel: model,
        Models_A: { KathgoriesAdeiasModel: { find: () => query(() => []) } },
        acquirePeriodCalculationOwnership: async () => ({ historical: false, calculationId: 'fixture' }),
        releasePeriodCalculationOwnership: async options => { releases.push(options); },
        runWithPeriodCalculationWriteFence: ({ work }) => work({ session: Object.freeze({ fixture: true }) }),
        loadAppliedRepoTransferProtectionContext: async () => ({ entriesByRowId: {} }),
        preloadBorrowedEmploymentProfileContexts: async () => new Map(),
        preloadEffectiveHolidayContextProvider: async () => ({
            resolveForEmployeeDate: () => ({ effectiveProfile: profile, holidayContext }),
            resolveArrangementForEmployeeDate: () => null
        }),
        buildNoCardsDisplayContext: async () => holidayContext,
        loadInterimFrozenContext: async () => frozenRows,
        getWeeklyRepoTransferApplyRuntimeState: () => ({ enabled: false }),
        completeCalculationPipeline: async () => {},
        buildEmploymentDailyPreliminaryUpdate(options) {
            const start = performance.now();
            const result = require('./apasxoliseisEmploymentDailyCalculationAdapterService').buildEmploymentDailyPreliminaryUpdate(options);
            stats.pureLegacyMs += performance.now() - start;
            return result;
        },
        buildStage1EffectiveHolidayDailyCalculationUpdate(options) {
            const start = performance.now();
            const result = require('./apasxoliseisEmploymentDailyCalculationAdapterService')
                .buildStage1EffectiveHolidayDailyCalculationUpdate(options);
            if (options.employmentTimeResult) stats.projectionV2Ms += performance.now() - start;
            else stats.pureLegacyMs += performance.now() - start;
            return result;
        },
        async runWeeklyRepoPostCheck({ apoDate, eosDate, interim }) {
            if (!legacyPostCheck) assert.fail('Unexpected legacy weekly classification');
            const started = performance.now();
            const plan = buildWeeklyRepoPostCheckWritePlan({ sessionTeam: period.team, companyId: period.company_kod,
                apoDate, eosDate, employees, rows, weeklyContextRows: rows, postCheckArgiesDateSet: holidays,
                resolveWorkMinutes: hooks.getPayrollDailyWorkMinutes, buildWeeklyIllegalOvertimeUpdate,
                ...(interim ? { sameRunDailyCalculatedRowIds: new Set(interim.dailyUpdates.keys()) } : {}) });
            stats.pureLegacyMs += performance.now() - started;
            await model.bulkWrite(plan.bulkOps);
            return { recordsUpdated: plan.bulkOps.length, recordsChecked: rows.length, deviations: plan.deviations };
        }
    };
    const run = ({ from = dateKeyUtc(period.period_start), through = dateKeyUtc(period.period_end), interim = false } = {}) =>
        createEmploymentPeriodCalculationService(deps)({
            input: { apo_hmeromhnia: from, eos_hmeromhnia: through, ...(interim ? { calculation_mode: 'INTERIM' } : {}) },
            accessScope: { effectiveTeam: period.team, companyId: period.company_kod, ypokatasthma: period.ypokatasthma,
                dateRange: { startDate: new Date(from), endDate: new Date(through) } },
            resolvePeriodScope: async () => period, actorSession: actor, now: new Date(evaluation * 1000)
        });
    return { model, writes, releases, stats, run, deps };
}

function correctiveHarness(rows) {
    const snapshot = { snapshot_schema_version: 'employment-period-frozen:v3', scope,
        daily_results: rows.map(row => ({ ...row, hmeromhnia: dateKeyUtc(row.hmeromhnia) })),
        weekly_calculation_context: { rows: rows.map(row => ({ ...row, effective_profile_resolved: profile })) },
        employees: [{ ...profile, kodikos: code }], deviations: [], applied_repo_transfers: [],
        policy_context: { suspicious_short_card_policy: {
            apoysies_meionoyn_apodoxes: false, xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta: 0
        } } };
    const fingerprint = storedFrozenFingerprint(snapshot);
    const query = value => ({ session() { return this; }, async lean() { return value; } });
    const model = { findOne: () => query({ baseline_snapshot_reference: 'fixture', baseline_fingerprint: fingerprint }),
        updateOne() { assert.fail('Corrective preview attempted a write'); } };
    const document = { ...scope, _id: 'fixture', frozen_snapshot: snapshot, frozen_snapshot_fingerprint: fingerprint };
    const run = () => saveCorrectiveResult({ session: actor, scope, caseId: 'fixture', reason: 'Συνθετική δοκιμή',
        requestId: 'fixture', previewOnly: true,
        corrections: [{ employee_kodikos: code, date: fixedWeek[2], type: 'RECALCULATE_DERIVED_RESULTS' }],
        runAuthoritativeWeek: hooks.runFrozenAuthoritativeEmploymentWeek,
        correctiveModel: model, frozenModel: { findOne: () => query(document) },
        transactionRunner: work => work(null) });
    return { snapshot, model, run };
}

function resultOfWrite(operation) {
    const update = operation.update.$set;
    return update.employment_time_result ?? update['ergani_pipeline.interim']?.fields?.employment_time_result;
}
const byDate = (writes, date) => writes.map(resultOfWrite).find(result => result?.date === date);

test('normal period calculation writes the V2 overtime tail apart from the first eight hours of a sixth day', async () => {
    const input = week([480, 480, 0, 480, 480, 480, 494], { dates: fixedWeek,
        terms: { regime: 'HOTEL' }, roles: { 2: 'REST', 5: 'REGULAR', 6: 'REGULAR' } });
    const model = periodHarness(fixedWeek.map(date => createRow(date)));
    const out = await callV2(model.model, new Map([[code, getEvidence(input)]]), () => model.run());
    assert.equal(out.statusCode, 200);
    const sixth = byDate(model.writes, fixedWeek[6]);
    assert.equal(sixth.categories.SIXTH, 480 * 60);
    assert.equal(sixth.categories.OVERTIME, 14 * 60);
    assert.equal(sixth.categories.OVERWORK, 0);
    assert.equal(sixth.combinations.BUSINESS_RULE_ILLEGAL.HOLIDAY, 14 * 60);
    assert.equal(sixth.combinations.INSUFFICIENT_EVIDENCE.HOLIDAY, 0);
    assert.ok(!sixth.pending.includes('PAYROLL_SIXTH_DAY_EXCESS_120'));
    const saved = model.writes.find(operation => resultOfWrite(operation)?.date === fixedWeek[6]).update.$set;
    assert.equal(saved.ores_paranomhs_yperorias_argion_apologistika, 14 / 60);
    assert.equal(saved.ores_nominhs_yperorias_argion_apologistika, 0);
    assert.equal(saved.ores_eidika_egkekrimenhs_yperorias_argion_apologistika, 0);
    assert.equal(sixth.categories.SIXTH + sixth.categories.OVERTIME, sixth.actualSeconds);
});

for (const workdays of [5, 6]) for (const [minutes, base, excess, status] of [
    [475, 475, 0, null], [480, 480, 0, null], [494, 480, 14, 'CONFIRMED_LEGAL'],
    [495, 480, 15, 'SPECIAL_APPROVAL'], [570, 480, 90, 'CONFIRMED_ILLEGAL']
]) {
    test('seventh day V2 matrix: ' + workdays + ' days, ' + minutes + ' minutes', async () => {
        const { calculateEmploymentTime } = require('./employmentTimeCalculationService');
        const { projectSearchPayable } = require('./employmentReviewPayableProjectionService');
        const { assessWeeklyRestEvidence } = require('./apasxoliseisWeeklyRestEvidenceService');
        const stage4 = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
        const earlier = workdays === 5 ? 480 : 400;
        const input = week([...Array(6).fill(earlier), minutes], { dates: fixedWeek, workdays,
            roles: { ...(workdays === 5 ? { 5: 'SIXTH' } : {}), 6: 'SEVENTH' } });
        const seventhDate = fixedWeek[6];
        const shift = range(seventhDate, '14:00', minutes);
        input.intervals[6] = shift;
        for (const day of input.days) day.payableSeconds = day.recognizedSeconds = (day.date === seventhDate ? minutes : earlier) * 60;
        input.evidence = declarationEvidence(input, {
            declarations: false,
            usedSeconds: minutes >= 495 ? 150 * 3600 : 0,
            rest: minutes === 570 ? 'FAIL' : 'PASS',
            approvals: minutes >= 495 ? [{ ...shift, sourceRef: 'seventh-day-authorization', verified: true, allowAnnualExcess: true }] : []
        });
        input.evidence.declarations = [{ ...shift, sourceRef: 'seventh-day-declaration',
            active: true, mode: 'PREDECLARED', received: shift.start - 60 }];
        const raw = calculateEmploymentTime(input).days.at(-1);
        const attendance = getEvidence(input);
        attendance.contextualByDate = new Map();
        const rows = fixedWeek.map(date => createRow(date));
        const normal = periodHarness(rows, { period: { ...scope,
            period_start: new Date(fixedWeek[0]), period_end: new Date(seventhDate) } });
        const execution = await callV2(normal.model, new Map([[code, attendance]]), () => normal.run());
        assert.equal(execution.statusCode, 200);
        const stored = byDate(normal.writes, seventhDate);
        for (const field of ['actualSeconds', 'categories', 'overtime', 'combinations'])
            assert.deepEqual(stored[field], raw[field], field);
        assert.equal(stored.actualSeconds, minutes * 60);
        assert.equal(stored.categories.SEVENTH, base * 60);
        assert.equal(stored.categories.OVERTIME, excess * 60);
        assert.equal(stored.categories.OVERWORK, 0);
        assert.equal(stored.categories.SEVENTH + stored.categories.OVERTIME, stored.actualSeconds);
        assert.equal(stored.premiums.sundaySeconds, stored.actualSeconds);
        assert.equal(stored.premiums.nightSeconds, excess * 60);
        assert.equal(stored.restEvidence.weekCoverage, 'CERTIFIED');
        assert.equal(stored.restEvidence.legalStatus, 'UNKNOWN');
        assert.ok(stored.intervals.filter(span => span.category === 'SEVENTH').every(span =>
            span.legalStatus === undefined && (workdays === 5 || span.dayRule === 'PAYROLL_SEVENTH_DAY_SIX_DAY_PROVISIONAL')));
        if (status) assert.equal(stored.combinations[status].HOLIDAY_NIGHT, excess * 60);
        if (minutes === 570) assert.equal(stored.intervals.at(-1).statusReason, 'REST_VIOLATION');
        const present = rows.at(-1);
        assert.equal(present.seventh_day_hours, base / 60);
        assert.equal(stage4.read(present).seventh, base * 60);
        const legacyCategories = { ...stored.categories, OVERTIME: stored.actualSeconds };
        delete legacyCategories.SEVENTH;
        const legacy = { ...present, employment_time_result: { ...stored, categories: legacyCategories,
            ruleVersion: 'GR-employment-time:2026-10:v4', intervals: stored.intervals.map(span => ({ ...span,
                category: 'OVERTIME', overtimeOrigin: 'SEVENTH_DAY', dailyOvertime: false,
                legalStatus: 'BUSINESS_RULE_ILLEGAL', statusReason: 'SEVENTH_DAY_LEGAL_BASIS_NOT_FULLY_CERTIFIED'
            })) } };
        const actualProfile = { ...profile, hmeres_ergasias_ebdomadas: workdays,
            typos_ebdomadas: workdays === 5 ? '5ΗΜΕΡΗ' : '6ΗΜΕΡΗ' };
        const legal = minutes === 494 ? {} : { ...input.evidence, annual: input.evidence.annual.map(checkpoint =>
            ({ ...checkpoint, before: seventhDate + 'T00:00:00+03:00' })) };
        const frozen = { ...legacy, _id: code + '|frozen-seventh', period_finalized: true };
        const [searched, unrevised] = await projectSearchPayable({ rows: [legacy, frozen], scope,
            currentDate: '2026-05-09', dependencies: normal.deps,
            loadTimeEvidence: async () => new Map([[code, { overtime: legal,
                contextualByDate: new Map([[seventhDate, { row: legacy, profile: actualProfile, source: { kind: 'OPEN' } }]]) }]]) });
        const projected = searched.search_v2_day_result;
        assert.ok(projected);
        assert.equal(projected.categories.SEVENTH, base * 60);
        assert.equal(projected.categories.OVERTIME, excess * 60);
        assert.equal(projected.actualSeconds, minutes * 60);
        if (minutes === 494) assert.equal(projected.combinations.INSUFFICIENT_EVIDENCE.HOLIDAY_NIGHT, 14 * 60);
        else if (status) assert.equal(projected.combinations[status].HOLIDAY_NIGHT, excess * 60);
        assert.equal(searched.employment_time_result, legacy.employment_time_result);
        assert.equal(unrevised, frozen);
        if (minutes === 494) {
            const archived = calculateEmploymentTime({ ...input, days: input.days.map(day => day.date === seventhDate
                ? { ...day, legacySeventhDay: true } : day) }).days.at(-1);
            assert.equal(archived.overtime.byStatus.BUSINESS_RULE_ILLEGAL, minutes * 60);
        }
        const fullyWorked = rows.map(row => ({ ...row, repo: false, repo_apologistika: false,
            kathgoria_ergasias: 'ΕΡΓ', kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_ergasias: 8,
            apo_ora_01: '08:00', eos_ora_01: '16:00', cards_apo_ora_01: '08:00', cards_eos_ora_01: '16:00', cards_ores_ergasias: 8 }));
        const rest = assessWeeklyRestEvidence({ rows: fullyWorked, effectiveProfile: actualProfile, expectedDateKeys: fixedWeek });
        assert.equal(rest.missing_count, 7 - workdays);
        assert.equal(rest.recognized_count, 0);
    });
}

test('the three real calculation entry points agree on certified seconds and weekly output', async () => {
    const input = week([480, 480, 530, 480, 480, 0, 0], { dates: fixedWeek });
    input.intervals[2].end += 17;
    input.evidence = declarationEvidence(input, { completeAnnual: false });
    const evidence = new Map([[code, getEvidence(input)]]);
    const generateRows = () => fixedWeek.map(date => createRow(date));
    const normal = periodHarness(generateRows());
    const interim = periodHarness(generateRows());
    const corrective = correctiveHarness(generateRows());
    const frozenBefore = structuredClone(corrective.snapshot);
    const a = await callV2(normal.model, evidence, () => normal.run());
    const b = await callV2(interim.model, evidence, () => interim.run({ from: fixedWeek[0], through: fixedWeek[6], interim: true }));
    const c = await callV2(corrective.model, evidence, corrective.run);
    assert.deepEqual([a.statusCode, b.statusCode, c.certification], [200, 200, 'SYNTHETIC_ONLY']);
    assert.equal(c.can_submit_correction, false);
    assert.deepEqual(corrective.snapshot, frozenBefore);
    for (const date of fixedWeek) {
        const first = byDate(normal.writes, date);
        const second = byDate(interim.writes, date);
        const third = c.after.find(row => dateKeyUtc(row.hmeromhnia) === date).employment_time_result;
        assert.deepEqual(first, second);
        assert.deepEqual(first.dayRole, third.dayRole);
        for (const field of ['actualSeconds', 'intervals', 'categories', 'overtime', 'combinations', 'weeklySettlement'])
            assert.deepEqual(first[field], third[field], field);
    }
    const daily = byDate(normal.writes, fixedWeek[2]);
    assert.equal(daily.actualSeconds, 530 * 60 + 17);
    assert.equal(daily.payableSeconds, null);
    assert.ok(normal.releases.every(release => release.successful !== true));
    assert.ok(interim.releases.every(release => release.successful !== true));
});

test('missing future days and annual balance stay pending with known daily overtime', () => {
    const input = week([600, 0, 0, 0, 0, 0, 0]);
    input.evidence = declarationEvidence(input, { completeAnnual: false });
    const through = input.from;
    const results = buildEmploymentTimeResults({
        entries: [{ row: createRow(through), profile, origin: 'OPEN' }],
        evidenceByEmployee: new Map([[code, getEvidence(input)]]), from: through, through, asOf: evaluation
    });
    const result = results.values().next().value;
    assert.equal(result.actualSeconds, 600 * 60);
    assert.equal(result.overtime.knownDailySeconds, 60 * 60);
    assert.equal(result.overtime.knownByStatus.INSUFFICIENT_EVIDENCE, 60 * 60);
    assert.equal(result.weeklySettlement.generalSeconds, null);
    assert.equal(result.weeklySettlement.status, 'PENDING');
    assert.equal(result.weeklySettlement.targetMonth, '2026-09');
    assert.equal(result.weeklySettlement.missingDates.length, 6);
});

test('leading frozen evidence wins over live rows and uses the verified corrected version', async () => {
    const input = regression30();
    const [first, ...rest] = input.days;
    const evidence = getEvidence(input);
    const live = createRow(first.date);
    const change = { ...evidence.attendanceByDate.get(first.date), reference: 'verified-correction',
        intervals: [range(first.date, '08:00', 460)] };
    const frozen = { ...live, is_locked: true, effective_profile_resolved: { ...profile },
        employment_time_result: { provenance: { input: change } } };
    const previous = structuredClone(frozen);
    evidence.attendanceByDate.set(first.date, { ...change, terms: { ...term, workdays: 6 },
        intervals: [range(first.date, '08:00', 490)] });
    const september = { ...scope, period_start: new Date(rest[0].date), period_end: new Date('2026-09-30') };
    const h = periodHarness([live, ...rest.map(({ date }) => createRow(date))], { period: september, frozenRows: [frozen] });
    const outcome = await callV2(h.model, new Map([[code, evidence]]), h.run);
    assert.equal(outcome.statusCode, 200);
    assert.deepEqual(frozen, previous);
    assert.equal(byDate(h.writes, first.date), undefined);
    const results = h.writes.map(resultOfWrite);
    const sunday = results.at(-1);
    const saturday = results.at(-2);
    const measured = { actual: (results.reduce((sum, day) => sum + day.knownActualSeconds, 0) +
        (change.intervals[0].end - change.intervals[0].start)) / 60,
        general: sunday.weeklySettlement.knownGeneralSeconds / 60, sixth: sunday.categories.SIXTH / 60,
        sunday: sunday.premiums.sundaySeconds / 60, sundayOverwork: sunday.categories.OVERWORK / 60,
        sundayOvertime: sunday.categories.OVERTIME / 60, saturdayExcess: saturday.overtime.dailySeconds / 60,
        overworkCandidate: saturday.weeklySettlement.candidateOverworkSeconds / 60 };
    assert.deepEqual(measured, { actual: 3104, general: 2629, sixth: 475, sunday: 475, sundayOverwork: 0,
        sundayOvertime: 0, saturdayExcess: 98, overworkCandidate: 151 });
    assert.equal(saturday.categories.OVERWORK, null);
    console.log('#30', JSON.stringify(measured));
});

test('unknown sixth, part-time, rotational, and changed terms preserve uncertainty', () => {
    const input = week([300, 540, 360, 480, 420, 475, 0], { dates: fixedWeek });
    input.days[0].terms = { ...term, type: 'PARTIAL', agreedSeconds: 240 * 60, comparableSeconds: 480 * 60 };
    input.days[1].terms = { ...term, type: 'ROTATIONAL', agreedSeconds: 480 * 60, comparableSeconds: 480 * 60 };
    input.days[3].terms = { ...term, workdays: 6 };
    input.days[5].role = 'UNKNOWN';
    const evidence = new Map([[code, getEvidence(input)]]);
    const results = [...buildEmploymentTimeResults({ entries: fixedWeek.map(date => ({ row: createRow(date),
        profile, origin: 'OPEN' })), evidenceByEmployee: evidence, ...{ from: input.from, through: input.through },
        asOf: evaluation }).values()];
    assert.equal(results[0].knownCategorySeconds.ADDITIONAL, 60 * 60);
    assert.ok(results[1].intervals.some(interval => interval.interpretation === 'LITERAL_INTERPRETATION_UNCERTIFIED'));
    assert.equal(results[5].categories.SIXTH, null);
    assert.equal(results[5].knownActualSeconds, 475 * 60);
    assert.ok(results[3].weeklySettlement.reasons.includes('MIXED_WEEKLY_TERMS'));
});

test('certified cards without a schedule count in daily and weekly work and retain overtime violations', () => {
    const input = week([600, 480, 480, 480, 480, 0, 0], { dates: fixedWeek });
    input.days[0] = { ...input.days[0], role: 'UNKNOWN', declaredSeconds: null };
    input.evidence = declarationEvidence(input);
    input.evidence.days[0].rest = 'FAIL';
    const entries = fixedWeek.map(date => ({ row: createRow(date), profile, origin: 'OPEN' }));
    Object.assign(entries[0].row, { kathgoria_ergasias: 'ΜΕ', apo_ora_01: '', eos_ora_01: '', ores_ergasias: 0,
        cards_eos_ora_01: '18:00', cards_ores_ergasias: 10 });
    const evidenceByEmployee = new Map([[code, getEvidence(input)]]);
    const calculate = () => [...buildEmploymentTimeResults({ entries, evidenceByEmployee,
        from: input.from, through: input.through, asOf: evaluation }).values()][0];
    const result = calculate();
    assert.equal(result.declaredSeconds, null);
    assert.equal(result.actualSeconds, 10 * 3600);
    assert.equal(result.weeklySettlement.generalSeconds, 42 * 3600);
    assert.equal(result.dayRole, 'REGULAR');
    assert.ok(result.intervals.some(interval => interval.category === 'OVERTIME' &&
        interval.legalStatus === 'CONFIRMED_ILLEGAL' && interval.statusReason === 'REST_VIOLATION'));
    entries[0].row.repo = true;
    const explicitRest = calculate();
    assert.ok(explicitRest.pending.includes('WORK_DAY_IDENTITY_UNVERIFIED'));
    assert.equal(explicitRest.actualSeconds, 10 * 3600);
    Object.assign(entries[0].row, { kathgoria_ergasias: 'ΑΝ', kathgoria_ergasias_apologistika: 'ΕΡΓ', repo_apologistika: false });
    entries[0].origin = 'VERIFIED_FROZEN';
    entries[0].row.employment_time_result = { provenance: { input: evidenceByEmployee.get(code).attendanceByDate.get(input.from) } };
    const frozen = structuredClone(entries[0].row);
    const currentDay = calculate();
    assert.equal(currentDay.date, fixedWeek[1]);
    assert.equal(currentDay.weeklySettlement.generalSeconds, 42 * 3600);
    assert.deepEqual(entries[0].row, frozen);
});

test('September rest, leave and completed work are immutable inputs to the October week', () => {
    const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-09-28', index));
    const frozenRows = [
        { kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true, ores_pragmatikhs_ergasias_apologistika: 0 },
        { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ', ores_pragmatikhs_ergasias_apologistika: 0,
            ores_ergasias_apologistika: 8 },
        { kathgoria_ergasias: 'ΑΝ', repo: true, kathgoria_ergasias_apologistika: 'ΕΡΓ', repo_apologistika: false,
            ores_pragmatikhs_ergasias_apologistika: 452 / 60 }
    ].map((row, index) => ({ ...createRow(dates[index]), cards_apo_ora_01: '07:53', cards_eos_ora_01: '',
        ergani_pipeline: { calculation_pending: true }, ...row }));
    const preserved = structuredClone(frozenRows);
    const input = week([0, 0, 0, 430, 457, 440, 455], { dates, roles: { 5: 'REGULAR', 6: 'REGULAR' } });
    const entries = dates.slice(3).map(date => ({ row: createRow(date), profile, origin: 'OPEN' }));
    const results = buildEmploymentTimeResults({ entries, frozenRows, evidenceByEmployee: new Map([[code, getEvidence(input)]]),
        from: dates[0], through: dates.at(-1), asOf: evaluation });
    assert.equal(results.size, 4);
    for (const result of results.values()) {
        assert.equal(result.weeklySettlement.status, 'DETERMINED');
        assert.deepEqual(result.weeklySettlement.reasons, []);
        assert.equal(result.weeklySettlement.generalSeconds, 134040);
        assert.equal(Object.keys(result.weeklySettlement.frozenDays).length, 3);
    }
    assert.deepEqual(frozenRows, preserved);

    const hotelProfile = { ...profile, eidikh_kathgoria_ergazomenoy: '0009' };
    const hotelRows = frozenRows.map(row => ({ ...row, effective_profile_resolved: hotelProfile }));
    const hotelBefore = structuredClone(hotelRows);
    const hotelInput = week([0, 0, 0, 430, 457, 440, 494], {
        dates, terms: { regime: 'HOTEL' }, roles: { 5: 'REGULAR', 6: 'REGULAR' }
    });
    const hotelSunday = frozenRows => buildEmploymentTimeResults({
        entries: entries.map(entry => ({ ...entry, profile: hotelProfile })),
        frozenRows, evidenceByEmployee: new Map([[code, getEvidence(hotelInput)]]),
        from: dates[0], through: dates.at(-1), asOf: evaluation
    }).get(`${code}|${dates[6]}`);
    const sunday = hotelSunday(hotelRows);
    assert.equal(sunday.dayRole, 'SIXTH');
    assert.equal(sunday.actualSeconds, 494 * 60);
    assert.equal(sunday.categories.SIXTH, 480 * 60);
    assert.equal(sunday.categories.OVERTIME, 14 * 60);
    assert.equal(sunday.combinations.BUSINESS_RULE_ILLEGAL.HOLIDAY, 14 * 60);
    assert.equal(sunday.weeklySettlement.generalSeconds, (452 + 430 + 457 + 440) * 60);
    assert.deepEqual(hotelRows, hotelBefore);
    assert.equal(hotelSunday(hotelRows.map((row, index) => index === 1
        ? { ...row, kathgoria_adeias_apologistika: 'ΑΔΑΣ' } : row)).dayRole, 'REGULAR');
});

test('October clock change keeps both occurrences of a repeated hour distinct', () => {
    const date = '2026-10-25';
    const exact = { intervals: [
        { start: date + 'T03:01:07+03:00', end: date + 'T03:25:30+03:00', sourceRef: 'first', workDate: date },
        { start: date + 'T03:01:07+02:00', end: date + 'T03:25:30+02:00', sourceRef: 'second', workDate: date }
    ], coverage: 'CERTIFIED', reference: 'fixture', verified: true, role: 'REST', terms: term };
    const evidenceByEmployee = new Map([[code, { attendanceByDate: new Map([[date, exact]]) }]]);
    const [result] = buildEmploymentTimeResults({ entries: [{ row: createRow(date), origin: 'OPEN', profile }],
        evidenceByEmployee, from: monday(date), through: date, asOf: evaluation }).values();
    assert.equal(result.actualSeconds, 2926);
    assert.equal(result.intervals[1].start - result.intervals[0].start, 3600);
});

test('FALSE preserves the existing planner and TRUE stays within the synthetic capability', async () => {
    const row = createRow(fixedWeek[0]);
    const h = periodHarness([row], { legacyPostCheck: true });
    const old = await h.run();
    assert.equal(old.statusCode, 200);
    assert.ok(h.writes.length);
    assert.ok(h.writes.every(write => resultOfWrite(write) === undefined));
    assert.ok(h.releases.some(release => release.successful === true));
    const wrong = periodHarness([createRow(fixedWeek[0])]);
    const attempt = await callV2(h.model, new Map(), wrong.run);
    assert.equal(attempt.result.code, 'EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION');
    assert.equal(wrong.writes.length, 0);
});

test('invalid new evidence fails before writes and received loan rows are preserved', async () => {
    const row = createRow(fixedWeek[0]);
    const received = { ...createRow(fixedWeek[1]), ergani_pipeline: { cards_pending: true,
        employment_loan: { receipt: { reference: 'fixture' } } } };
    const before = structuredClone(received);
    const h = periodHarness([row, received]);
    const input = week([480, 0, 0, 0, 0, 0, 0], { dates: fixedWeek });
    const duplicate = getEvidence({ ...input, intervals: [...input.intervals, ...input.intervals] });
    const rejected = await callV2(h.model, new Map([[code, duplicate]]), h.run);
    assert.equal(rejected.result.code, 'OVERLAPPING_INTERVALS');
    assert.equal(h.writes.length, 0);
    const completed = await callV2(h.model, new Map([[code, getEvidence(input)]]), h.run);
    assert.equal(completed.statusCode, 200);
    assert.equal(h.writes.length, 1);
    assert.deepEqual(received, before);
});

test('the frozen loader validates the snapshot and approved corrective fingerprint', async t => {
    const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
    const controlModel = require('../../models/apasxoliseisPeriodControl');
    const frozenModel = require('../../models/apasxoliseisPeriodFrozenSnapshot');
    const correctionModel = require('../../models/apasxoliseisPeriodCorrectiveCase');
    const previousScope = { ...scope, period_start: new Date('2026-08-01'), period_end: new Date('2026-08-31') };
    const previous = { ...createRow('2026-08-31'), ores_pragmatikhs_ergasias_apologistika: 7 };
    const snapshot = { snapshot_schema_version: 'employment-period-frozen:v3', daily_results: [previous], scope: previousScope };
    const fingerprint = storedFrozenFingerprint(snapshot);
    const approved = { daily_results: [{ ...previous, ores_pragmatikhs_ergasias_apologistika: 460 / 60 }] };
    const correction = { corrected_result: approved, corrected_result_fingerprint: hashCanonical(approved) };
    const query = value => ({ limit() { return this; }, select() { return this; }, sort() { return this; },
        session() { return this; }, async lean() { return value; } });
    t.mock.method(controlModel, 'find', () => query([{ ...previousScope, frozen_snapshot_id: 'fixture',
        frozen_snapshot_fingerprint: fingerprint }]));
    t.mock.method(frozenModel, 'findOne', () => query({ ...previousScope, _id: 'fixture',
        frozen_snapshot_fingerprint: fingerprint, frozen_snapshot: snapshot }));
    t.mock.method(correctionModel, 'findOne', filter => {
        assert.equal(filter.status, 'CLOSED');
        assert.equal(filter.baseline_fingerprint, fingerprint);
        return query(correction);
    });
    const load = controller.__interimCalculationTestHooks.loadInterimFrozenContext;
    const args = { scope, rows: [createRow('2026-09-01')], from: '2026-08-31', to: '2026-09-01' };
    const before = structuredClone(snapshot);
    assert.deepEqual(await load(args), approved.daily_results);
    correction.corrected_result_fingerprint = 'invalid';
    assert.deepEqual(await load(args), []);
    assert.deepEqual(snapshot, before);
});

test('monthly 11 and 1000 employee comparison, in memory', async () => {
    for (const employees of [11, 1000]) {
        const rows = [];
        const evidence = new Map();
        const from = dateKeyUtc(scope.period_start);
        const through = dateKeyUtc(scope.period_end);
        for (let employee = 1; employee <= employees; employee++) {
            const id = String(employee).padStart(4, '0');
            const days = new Map();
            for (let date = from; date <= through; date = addDays(date, 1)) {
                const row = createRow(date, id);
                rows.push(row);
                days.set(date, { reference: row._id, verified: true, coverage: 'CERTIFIED',
                    role: row.repo ? 'REST' : 'REGULAR', terms: term, intervals: row.repo ? []
                        : [range(date, '08:00', 480, '+03:00', { sourceRef: row._id, workDate: date })] });
            }
            evidence.set(id, { attendanceByDate: days });
        }
        const legacy = periodHarness(structuredClone(rows), { legacyPostCheck: true });
        const modern = periodHarness(rows);
        let start = performance.now();
        const a = await legacy.run();
        const legacyMs = performance.now() - start;
        pureV2Ms = 0;
        start = performance.now();
        let evidenceMs = 0;
        let evidenceBatches = 0;
        const b = await callV2(modern.model, evidence, modern.run, { loadEvidenceBatch({ employeeCodes }) {
            const started = performance.now();
            evidenceBatches++;
            const batch = new Map(employeeCodes.map(code => [code, evidence.get(code)]));
            evidenceMs += performance.now() - started;
            return batch;
        } });
        const modernMs = performance.now() - start;
        assert.deepEqual([a.statusCode, b.statusCode, evidenceBatches], [200, 200, 1]);
        assert.equal(modern.writes.length, employees * 31);
        const round = number => Math.round(number * 100) / 100;
        console.log('BENCHMARK', JSON.stringify({ employees, rows: rows.length, evidenceBatches, mongoCommands: 0,
            legacy: { readMs: round(legacy.stats.readsMs), readCalls: legacy.stats.reads,
                calculateMs: round(legacy.stats.pureLegacyMs), totalMs: round(legacyMs) },
            v2: { readMs: round(modern.stats.readsMs + evidenceMs), readCalls: modern.stats.reads,
                calculateMs: round(pureV2Ms + modern.stats.projectionV2Ms), totalMs: round(modernMs) },
            deltaMs: round(modernMs - legacyMs) }));
    }
});
