'use strict';
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { employeeActiveHistoryFixture } = require('../../../test/fixtures/employeeActiveHistoryFixture');
const { resolveEffectiveEmploymentProfileForReviewDate: resolve } = require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const { buildWeeklyHrLifecycleProjection: lifecycle } = require('./apasxoliseisWeeklyHrLifecycleProjectionService');
const { buildStage1Fingerprint } = require('./apasxoliseisStage1FingerprintService');
const { buildEmploymentDailyCalculationUpdate: daily } = require('./apasxoliseisEmploymentDailyCalculationAdapterService');
let operations;
before(() => {
    require('../../../test/fixtures/forbidRealSettlementMongo').forbidRealSettlementMongo(mock);
    const Module = require('node:module'), load = Module._load;
    try {
        Module._load = function(request, parent, main) {
            if (request === 'libxmljs2') return {};
            if (request === '../../config/aws') return { s3Client: {} };
            return load.call(this, request, parent, main);
        };
        operations = require('../../controllers/ergazomenoi/erganhController')
            .__orphanDailyCalculationTestHooks.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS;
    } finally { Module._load = load; }
});
after(() => mock.restoreAll());
function fixture() {
    const f = employeeActiveHistoryFixture('SYNTHETIC');
    f.history.push({ ...structuredClone(f.history[0]), _id: '507f1f77bcf86cd799439099', aa_eggrafhs: '0002' });
    return f;
}
const profile = f => resolve({ reviewDate: '2026-04-06', normalEmployee: f.employee, normalHistory: f.history });
const week = () => Array.from({ length: 7 }, (_, i) => ({ _id: 'synthetic-' + i,
    hmeromhnia: '2026-04-' + String(6 + i).padStart(2, '0'),
    kathgoria_ergasias: i < 5 ? 'ΕΡΓ' : 'ΑΝ', repo: i >= 5,
    ores_ergasias: i < 5 ? 8 : 0, cards_ores_ergasias: i < 5 ? 8 : 0,
    cards_apo_ora_01: i < 5 ? '08:00' : '', cards_eos_ora_01: i < 5 ? '16:00' : '' }));
const confirmedStage1 = rows => ({ status: 'COMPLETED',
    completion_fingerprint: buildStage1Fingerprint(rows).fingerprint, version: 1 });

function assertHistoryRemainsProvisional(result) {
    assert.equal(result.history_pending, true);
    assert.equal(result.all_results_documented, false);
    assert.equal(result.weekly_analysis_presentation_status, 'PROVISIONAL');
    for (const stage of Object.values(result.stages)) {
        assert.equal(stage.history_pending, true);
        assert.equal(stage.all_results_documented, false);
        assert.equal(stage.independent_checks_executed, true);
        assert.equal(stage.final_weekly_analysis_available, false);
        assert.ok(stage.read_warnings.some(item => item.code === 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'));
        assert.ok(!stage.blockers.includes('EMPLOYEE_HISTORY_COVERAGE_REQUIRED'));
        assert.ok(!stage.pending_reasons.includes('EMPLOYEE_HISTORY_COVERAGE_REQUIRED'));
    }
    assert.equal(result.stages.stage4.business_status, 'OPEN');
    assert.equal(result.stages.stage4.final_weekly_analysis, undefined);
}

test('both ambiguous observations remain immutable, no schema or ordering makes one trustworthy', () => {
    const f = fixture(), before = structuredClone(f);
    for (const history of [f.history, [...f.history].reverse(), f.history.map(row => ({ ...row, employment_profile_schema_version: undefined }))]) {
        const result = resolve({ reviewDate: '2026-04-06', normalEmployee: f.employee, normalHistory: history });
        assert.equal(result.resolution_blocked, false); assert.equal(result.history_terms_unavailable, true);
        assert.equal(result.hmeres_ergasias_ebdomadas, 5);
        assert.equal(result.ores_ergasias_ebdomadas, 40);
        assert.equal(result.mo_oron_hmerhsias_ergasias, 8);
        assert.equal(result.kathestos_apasxolhshs, '0');
        assert.equal(result.legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
        assert.equal(result.pragmatikoOromisthio, null);
    }
    assert.deepEqual(f, before);
});
test('all four stages execute independent checks; history alone creates no Stage 2 or 3 task', () => {
    const input = { weekRows: week(), effectiveProfile: profile(fixture()) }, before = structuredClone(input);
    const result = lifecycle(input);
    assertHistoryRemainsProvisional(result);
    assert.equal(result.stages.stage1.business_status, 'OPEN');
    assert.equal(result.stages.stage1.weekly_confirmation_required, true);
    assert.equal(result.stages.stage1.pending_count, 1);
    assert.deepEqual(result.stages.stage1.pending_dates, []);
    assert.deepEqual(result.stages.stage1.pending_reasons, ['STAGE1_WEEKLY_CONFIRMATION_REQUIRED']);
    assert.equal(result.current_stage, 'STAGE1');
    assert.equal(result.requires_hr_action, true);
    assert.equal(result.total_pending_count, 1);
    for (const key of ['stage2', 'stage3']) {
        const stage = result.stages[key];
        assert.equal(stage.business_status, 'COMPLETED');
        assert.equal(stage.pending_count, 0);
        assert.deepEqual(stage.pending_dates, []);
        assert.deepEqual(stage.pending_items, []);
        assert.deepEqual(stage.pending_reasons, []);
    }
    assert.equal(result.stages.stage2.resolution_route, undefined);
    for (const stage of Object.values(result.stages)) assert.deepEqual(stage.blockers, []);
    assert.deepEqual(input, before);
});
test('a recorded weekly confirmation clears Stage 1 without documenting unavailable history', () => {
    const rows = week();
    const input = { weekRows: rows, effectiveProfile: profile(fixture()), persistedStage1State: confirmedStage1(rows) };
    const before = structuredClone(input), result = lifecycle(input);
    assertHistoryRemainsProvisional(result);
    for (const key of ['stage1', 'stage2', 'stage3']) {
        assert.equal(result.stages[key].business_status, 'COMPLETED');
        assert.equal(result.stages[key].pending_count, 0);
        assert.deepEqual(result.stages[key].pending_reasons, []);
        assert.deepEqual(result.stages[key].blockers, []);
    }
    assert.equal(result.stages.stage1.weekly_confirmation_required, false);
    assert.equal(result.current_stage, null);
    assert.equal(result.requires_hr_action, false);
    assert.equal(result.total_pending_count, 0);
    assert.deepEqual(input, before);
});
test('independent invalid card evidence remains a real blocker with legacy uncertainty', () => {
    const rows = week(); rows[0].cards_eos_ora_01 = '08:00';
    const result = lifecycle({ weekRows: rows, effectiveProfile: profile(fixture()) });
    assertHistoryRemainsProvisional(result);
    for (const key of ['stage1', 'stage2', 'stage3']) {
        assert.equal(result.stages[key].business_status, 'BLOCKED');
        assert.ok(result.stages[key].blockers.includes('ZERO_LENGTH_CARD_INTERVAL_REQUIRES_HR_DECISION'));
    }
});
test('a real rest/work contradiction blocks Stages 2 and 3 independently of history', () => {
    const rows = week();
    Object.assign(rows[0], { repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ' });
    const result = lifecycle({ weekRows: rows, effectiveProfile: profile(fixture()) });
    assertHistoryRemainsProvisional(result);
    for (const key of ['stage2', 'stage3']) {
        const stage = result.stages[key];
        assert.equal(stage.business_status, 'BLOCKED');
        assert.equal(stage.pending_count, 1);
        assert.deepEqual(stage.blockers, ['REST_CLASSIFICATION_REVIEW_REQUIRED']);
        assert.ok(stage.diagnostics.some(item => item.code === 'REST_CLASSIFICATION_WORK_CONFLICT' &&
            item.dates.includes('2026-04-06')));
    }
    assert.deepEqual(result.stages.stage2.pending_dates, ['2026-04-06']);
});
test('incomplete card evidence blocks all three checks and retains the affected date', () => {
    const rows = week(); rows[0].cards_eos_ora_01 = '';
    const result = lifecycle({ weekRows: rows, effectiveProfile: profile(fixture()) });
    assertHistoryRemainsProvisional(result);
    for (const key of ['stage1', 'stage2', 'stage3']) {
        const stage = result.stages[key];
        assert.equal(stage.business_status, 'BLOCKED');
        assert.ok(stage.blockers.includes('UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));
        assert.ok(stage.diagnostics.some(item => item.code === 'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE' &&
            item.dates.includes('2026-04-06')));
    }
    assert.deepEqual(result.stages.stage2.pending_dates, ['2026-04-06']);
});
test('ambiguous unclassified days still require dated HR decisions after weekly confirmation', () => {
    const rows = week();
    for (const row of rows.slice(4, 6)) Object.assign(row, { repo: false, kathgoria_ergasias: 'ΕΡΓ',
        cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0, ores_ergasias: 8,
        kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' });
    const input = { weekRows: rows, effectiveProfile: profile(fixture()), persistedStage1State: confirmedStage1(rows) };
    const before = structuredClone(input), result = lifecycle(input);
    assertHistoryRemainsProvisional(result);
    assert.equal(result.stages.stage1.business_status, 'COMPLETED');
    assert.equal(result.stages.stage1.weekly_confirmation_required, false);
    assert.equal(result.current_stage, 'STAGE2');
    assert.equal(result.requires_hr_action, true);
    assert.equal(result.total_pending_count, 2);
    for (const key of ['stage2', 'stage3']) {
        assert.equal(result.stages[key].business_status, 'OPEN');
        assert.equal(result.stages[key].pending_count, 2);
        assert.deepEqual(result.stages[key].pending_dates, ['2026-04-10', '2026-04-11']);
        assert.deepEqual(result.stages[key].blockers, []);
    }
    assert.equal(result.stages.stage2.resolution_route, 'STAGE3_HUMAN_DECISION');
    assert.deepEqual(result.stages.stage2.pending_reasons, ['AMBIGUOUS_WEEKLY_REST_DATES']);
    assert.deepEqual(result.stages.stage3.pending_reasons, ['REMAINING_POSSIBLE_LEAVE_REVIEW_REQUIRED']);
    assert.deepEqual(result.stages.stage3.pending_items.map(item => item.date), ['2026-04-10', '2026-04-11']);
    for (const item of result.stages.stage3.pending_items) {
        assert.deepEqual(item.allowed_classifications, ['LEAVE', 'SICKNESS', 'ABSENCE']);
        assert.match(item.input_fingerprint, /^[a-f0-9]{64}$/);
    }
    assert.deepEqual(input, before);
});
test('independent split schedule gives eight actual hours with provisional classification and no pay', () => {
    const row = { ...week()[0], apo_ora_01: '08:00', eos_ora_01: '12:00',
        apo_ora_02: '16:00', eos_ora_02: '20:00', cards_eos_ora_01: '12:00',
        cards_apo_ora_02: '16:00', cards_eos_ora_02: '20:00' };
    const result = daily({ row, effectiveEmployee: profile(fixture()), operations, argiesDateSet: new Set(),
        weeklyState: { weeklyRegularCardsMinutes: 480, processedRegularMinutes: 0,
            weeklyOverworkCapMinutes: 300, weeklyLegalLimitMinutes: 2400, usedOverworkMinutes: 0 } });
    assert.equal(result.sanitizedUpdate.ores_pragmatikhs_ergasias_apologistika, 8);
    assert.equal(result.sanitizedUpdate.ores_paranomhs_yperorias_apologistika, 0);
    assert.equal(result.sanitizedUpdate.compensation_breakdown_apologistika.total_amount, null);
});
test('temporary execution terms calculate card hours explicitly and preserve source punches and locked results', () => {
    const row = week()[0], before = structuredClone(row), effectiveEmployee = profile(fixture());
    const result = daily({ row, effectiveEmployee, operations, argiesDateSet: new Set() });
    assert.equal(result.sanitizedUpdate.ores_pragmatikhs_ergasias_apologistika, 8);
    assert.equal(result.sanitizedUpdate.compensation_breakdown_apologistika.status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(result.sanitizedUpdate.compensation_breakdown_apologistika.observed_card_minutes, 480);
    const compensation = result.sanitizedUpdate.compensation_breakdown_apologistika;
    assert.equal(compensation.all_results_documented, false);
    assert.equal(compensation.total_amount, null);
    assert.deepEqual(compensation.rates, { paidHourlyRate: null, legalHourlyRate: null });
    assert.deepEqual(compensation.amounts, { baseActualWorkAmount: null, premiumTotalAmount: null, grossWorkAmount: null });
    assert.deepEqual(row, before);
    assert.deepEqual(daily({ row: { ...row, is_locked: true }, effectiveEmployee, operations }).sanitizedUpdate, {});
});

test('the daily calculator preserves a recorded rotational regime over the temporary full-time assumption', () => {
    const row = { ...week()[0], kathestos_apasxolhshs_hmeras: '2' };
    let checked = false;
    const result = daily({ row, effectiveEmployee: profile(fixture()), argiesDateSet: new Set(),
        operations: { ...operations, checkNightHours(context) {
            checked = true;
            assert.equal(context.ergazomenos.kathestos_apasxolhshs, '2');
            return operations.checkNightHours(context);
        } } });
    assert.equal(checked, true);
    assert.equal(result.sanitizedUpdate.compensation_breakdown_apologistika.assumed_work_terms.kathestos_apasxolhshs, undefined);
    assert.equal(result.sanitizedUpdate.compensation_breakdown_apologistika.amounts.grossWorkAmount, null);
});

test('legacy partial terms retain recorded type and days without borrowing missing hours from today', () => {
    const history = [{ _id: 'legacy-partial', afora_allagh_oron_ergasias: true,
        hmeromhnia_isxyos_oron_ergasias_apo: '2026-01-01',
        kathestos_apasxolhshs: '1', typos_ebdomadas: '5ΗΜΕΡΗ', hmeres_ergasias_ebdomadas: 4 }];
    const before = structuredClone(history);
    const result = resolve({ reviewDate: '2026-04-06', normalHistory: history,
        normalEmployee: { ores_ergasias_ebdomadas: 99, mo_oron_hmerhsias_ergasias: 19 } });
    assert.equal(result.kathestos_apasxolhshs, '1');
    assert.equal(result.hmeres_ergasias_ebdomadas, 4);
    assert.equal(result.ores_ergasias_ebdomadas, 40);
    assert.equal(result.mo_oron_hmerhsias_ergasias, 8);
    assert.deepEqual(result.assumed_work_terms, { ores_ergasias_ebdomadas: 40,
        mo_oron_hmerhsias_ergasias: 8 });
    assert.equal(result.history_terms_unavailable, true);
    assert.equal(result.resolution_blocked, false);
    assert.deepEqual(history, before);
});

test('legacy daily average uses its own recorded weekly hours and days; V1 still requires the field', () => {
    const f = fixture(); f.history = [f.history[0]];
    delete f.history[0].mo_oron_hmerhsias_ergasias;
    const strict = profile(f);
    assert.equal(strict.history_terms_unavailable, true);
    assert.equal(strict.mo_oron_hmerhsias_ergasias, 8);
    assert.equal(strict.legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(strict.resolution_blocked, false);
    delete f.history[0].employment_profile_schema_version;
    // A V1 employee still requires recorded daily hours in an unversioned row.
    const mixed = profile(f);
    assert.equal(mixed.history_terms_unavailable, true);
    assert.equal(mixed.mo_oron_hmerhsias_ergasias, 8);
    assert.equal(mixed.resolution_blocked, false);

    // Pure legacy compatibility requires both observations to predate V1.
    const legacy = structuredClone(f);
    delete legacy.employee.employment_profile_schema_version;
    legacy.employee.ores_ergasias_ebdomadas = 99;
    legacy.employee.mo_oron_hmerhsias_ergasias = 19;
    const before = structuredClone(legacy);
    const compatible = profile(legacy);
    assert.equal(compatible.hmeres_ergasias_ebdomadas, 5);
    assert.equal(compatible.ores_ergasias_ebdomadas, 40);
    assert.equal(compatible.mo_oron_hmerhsias_ergasias, 8);
    assert.equal(String(compatible.istorikoId), String(f.history[0]._id));
    assert.deepEqual(legacy, before);
    assert.equal(compatible.legacy_fallback_status, undefined);
});

test('empty unverified history still supplies deterministic execution terms and nonblocking search warnings', () => {
    const f = { employee: { employment_profile_schema_version: 1 }, history: [] };
    const resolved = profile(f);
    assert.equal(resolved.legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(resolved.resolution_blocked, false);
    assert.equal(resolved.hmeres_ergasias_ebdomadas, 5);
    assert.equal(resolved.ores_ergasias_ebdomadas, 40);
    const warnings = [];
    const shown = require('./apasxoliseisStoredReviewReadService').resolveProfileForStoredRead(
        () => resolved, { warnings });
    assert.equal(shown, resolved);
    assert.equal(warnings.length, 1);
    for (const stage of Object.values(lifecycle({ weekRows: week(), effectiveProfile: resolved }).stages))
        assert.deepEqual(stage.blockers, []);
});

test('temporary assumptions within a week do not invent a change to verified work terms', () => {
    const assumed = profile(fixture());
    const verified = { hmeres_ergasias_ebdomadas: 6, ores_ergasias_ebdomadas: 40,
        mo_oron_hmerhsias_ergasias: 40 / 6, kathestos_apasxolhshs: '0',
        typos_apasxolhshs: '0', typos_ebdomadas: '6HMERH', source: 'ISTORIKO' };
    const result = require('./apasxoliseisWeeklyRepoTransferAuthoritativeContextService').getWeeklyRepoProfileInfo({
        week: { weekStart: new Date('2026-04-06'), weekEnd: new Date('2026-04-12') },
        resolveProfileForDate: date => new Date(date).getUTCDate() === 8 ? assumed : verified });
    assert.equal(result.expectedWeeklyRepo, 1);
    assert.equal(result.profileChangedInsideWeek, false);
    assert.equal(result.effectiveProfile.legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(result.effectiveProfile.history_terms_unavailable, true);
});

function payableDay(extra = {}) {
    return { _id: '507f1f77bcf86cd799439088', team: 'SYNTHETIC', company_kod: 'SYNTHETIC',
        ypokatasthma: '0000', kodikos: 'SYNTHETIC', hmeromhnia: '2026-10-06',
        kathgoria_ergasias: 'ΕΡΓ', kathgoria_ergasias_apologistika: 'ΕΡΓ',
        apo_ora_01: '10:00', eos_ora_01: '18:00', ores_ergasias: 8,
        cards_apo_ora_01: '09:56', cards_eos_ora_01: '17:54', cards_ores_ergasias: 478 / 60,
        apo_ora_01_apologistika: '09:56', eos_ora_01_apologistika: '17:54',
        ores_ergasias_apologistika: 478 / 60, ores_pragmatikhs_ergasias_apologistika: 478 / 60,
        ores_apoysias_apologistika: 0.03, repo: false, repo_apologistika: false,
        adeia: false, adeia_apologistika: false, astheneia: false, astheneia_apologistika: false,
        apousia_apologistika: false, ...extra };
}

function payableProfile(legacy = false) {
    const terms = { hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40,
        mo_oron_hmerhsias_ergasias: 8, kathestos_apasxolhshs: '0', typos_apasxolhshs: '0',
        typos_ebdomadas: '5HMERH', dialleima_se_lepta: 0, evelikth_proselefsh: 0,
        typos_ergazomenon: 'Μ', pragmatikoOromisthio: 10, nomimoOromisthio: 8 };
    return legacy ? { ...terms, source: 'LEGACY_FALLBACK_ASSUMED',
        legacy_fallback_status: 'LEGACY_FALLBACK_ASSUMED', history_terms_unavailable: true,
        assumed_work_terms: { ...terms }, pragmatikoOromisthio: null, nomimoOromisthio: null,
        history_warning: { diagnostics: [{ code: 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED' }] } } : terms;
}

function payableWeeklyPlan(row, reducesPay, legacy = false, resolveWorkMinutes = () => 478) {
    const effective = payableProfile(legacy);
    return require('./apasxoliseisWeeklyPostCheckWritePlanService').buildWeeklyRepoPostCheckWritePlan({
        sessionTeam: row.team, companyId: row.company_kod, apoDate: new Date(row.hmeromhnia),
        eosDate: new Date(row.hmeromhnia), rows: [row],
        employees: [{ ...effective, kodikos: row.kodikos, ypokatasthma: row.ypokatasthma,
            hmeromhnia_proslhpshs: new Date('2026-01-01') }],
        resolveProfileForDate: () => effective, companySettings: { apoysies_meionoyn_apodoxes: reducesPay },
        resolveWorkMinutes, appliedProtectionContext: { entriesByRowId: {} },
        buildWeeklyIllegalOvertimeUpdate: () => { throw new Error('Unexpected overtime in payable fixture'); }
    });
}

for (const reducesPay of [false, true]) for (const legacy of [false, true]) {
    test(`fresh payable survives weekly calculation: reducesPay=${reducesPay}, legacy=${legacy}`, () => {
        const row = payableDay(), before = structuredClone(row);
        const result = payableWeeklyPlan(row, reducesPay, legacy);
        const update = result.bulkOps.find(op => String(op.updateOne.filter._id) === row._id).updateOne.update.$set;
        const compensation = update.compensation_breakdown_apologistika;
        assert.equal(compensation.payable.payableHours, reducesPay ? 478 / 60 : 8);
        assert.equal(compensation.payable.deductibleAbsenceHours, reducesPay ? 2 / 60 : 0);
        assert.equal(compensation.hours.actualWorkHours, 478 / 60);
        if (legacy) {
            assert.equal(compensation.status, 'LEGACY_FALLBACK_ASSUMED');
            assert.equal(compensation.history_terms_unavailable, true);
            assert.equal(compensation.all_results_documented, false);
            assert.equal(compensation.rates.paidHourlyRate, null);
            assert.equal(compensation.amounts.grossWorkAmount, null);
        }
        assert.deepEqual(row, before);
    });
}

test('legacy wrapper accepts only an explicit complete fresh payable, never stale stored evidence', () => {
    const { buildLegacyFallbackCompensation: wrap } = require('./apasxoliseisLegacyHistoryCompatibilityService');
    const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
    const row = payableDay(), profile = payableProfile(true);
    const payable = numbers.buildPayableResult(row, { companySettings: { apoysies_meionoyn_apodoxes: false },
        actualWorkMinutes: 478, absenceMinutes: 2 });
    const stale = { ...row, compensation_breakdown_apologistika: { payable } };
    const before = structuredClone(stale);
    for (const invalid of [undefined, null, {}, { ...payable, payableMinutes: null },
        { ...payable, actualHours: NaN }, { ...payable, deductibleAbsenceHours: -1 }]) {
        assert.equal(Object.hasOwn(wrap({ profile, row: stale, payable: invalid }), 'payable'), false);
    }
    const wrapped = wrap({ profile, row: stale, payable });
    assert.equal(wrapped.payable, payable);
    assert.deepEqual(wrapped.diagnostics, profile.history_warning.diagnostics);
    assert.equal(wrapped.calculation_executed, true);
    assert.equal(wrapped.all_results_documented, false);
    assert.deepEqual(stale, before);
    for (const resolveMinutes of [() => null, () => NaN, () => -1]) {
        const plan = payableWeeklyPlan(stale, false, true, resolveMinutes);
        assert.equal(Object.hasOwn(plan.bulkOps[0].updateOne.update.$set.compensation_breakdown_apologistika, 'payable'), false);
    }
});

test('legacy compensation retains full absence, approved hourly leave, rest, leave and sickness semantics', () => {
    const { buildDailyCompensationBreakdown: calculate } = require('./apasxoliseisDailyCompensationBreakdownService');
    const { buildLegacyFallbackCompensation: wrap } = require('./apasxoliseisLegacyHistoryCompatibilityService');
    const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
    const cases = [
        { name: 'full HR absence', row: { apousia_apologistika: true, ores_ergasias_apologistika: 8,
            ores_pragmatikhs_ergasias_apologistika: 0, ores_apoysias_apologistika: 8 }, minutes: 0, absence: 480, paid: 0, deductible: 8 },
        { name: 'approved hourly leave with a residual shortage', row: { egkekrimenh_oroadeia_apologistika: true,
            explicit_hourly_leave_hours: 1, egkekrimena_diastimata_oroadeias_apologistika: [{ apo_lepto: 720, eos_lepto: 780 }],
            ores_ergasias_apologistika: 6, ores_pragmatikhs_ergasias_apologistika: 6,
            ores_apoysias_apologistika: 1 }, minutes: 360, absence: 60, paid: 7, deductible: 0 },
        ...[{ repo_apologistika: true }, { adeia_apologistika: true }, { astheneia_apologistika: true }]
            .map((row, i) => ({ name: ['rest', 'leave', 'sickness'][i], row, minutes: 478, absence: 2,
                paid: 478 / 60, deductible: 0.03 }))
    ];
    for (const scenario of cases) for (const reducesPay of [false, true]) {
        const row = payableDay(scenario.row), before = structuredClone(row);
        const calculated = calculate({ row, companySettings: { apoysies_meionoyn_apodoxes: reducesPay },
            actualWorkMinutes: scenario.minutes, absenceMinutes: scenario.absence,
            calculatedWorkHoursAuthoritative: true });
        const wrapped = wrap({ profile: payableProfile(true), row, hours: calculated.hours, payable: calculated.payable });
        const projected = { ...row, compensation_breakdown_apologistika: wrapped };
        const expectedPaid = reducesPay && !row.apousia_apologistika ? row.ores_ergasias_apologistika : scenario.paid;
        const excluded = row.repo_apologistika || row.adeia_apologistika || row.astheneia_apologistika;
        const expectedDeductible = reducesPay && !excluded ? scenario.absence / 60 : reducesPay ? row.ores_apoysias_apologistika : scenario.deductible;
        assert.equal(numbers.dailyNumber(projected, 'ores_ergasias_apologistika'), expectedPaid, scenario.name);
        assert.equal(numbers.dailyNumber(projected, 'ores_apoysias_apologistika'), expectedDeductible, scenario.name);
        assert.deepEqual(row, before);
    }
});

test('locked HR and finalized stored rows retain their existing payable and classifications', () => {
    const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
    const row = payableDay({ is_locked: true, adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' });
    row.compensation_breakdown_apologistika = { payable: numbers.buildPayableResult(
        payableDay(), { companySettings: { apoysies_meionoyn_apodoxes: true }, actualWorkMinutes: 478, absenceMinutes: 2 }) };
    const before = structuredClone(row);
    assert.deepEqual(payableWeeklyPlan(row, false, true).bulkOps, []);
    assert.deepEqual(daily({ row, effectiveEmployee: payableProfile(true), operations,
        argiesDateSet: new Set(), weeklyState: {} }).sanitizedUpdate, {});
    assert.deepEqual(numbers.buildPayableResult(row, { companySettings: { apoysies_meionoyn_apodoxes: false } }),
        row.compensation_breakdown_apologistika.payable);
    assert.deepEqual(row, before);
});

test('daily preliminary legacy calculation cannot reuse payable from an earlier stored calculation', () => {
    const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
    const row = payableDay();
    row.compensation_breakdown_apologistika = { payable: numbers.buildPayableResult(row, {
        companySettings: { apoysies_meionoyn_apodoxes: true }, actualWorkMinutes: 478, absenceMinutes: 2 }) };
    const before = structuredClone(row);
    const plan = daily({ row, effectiveEmployee: payableProfile(true), operations,
        argiesDateSet: new Set(), weeklyState: {} });
    assert.equal(Object.hasOwn(plan.sanitizedUpdate.compensation_breakdown_apologistika, 'payable'), false);
    assert.equal(plan.sanitizedUpdate.compensation_breakdown_apologistika.status, 'LEGACY_FALLBACK_ASSUMED');
    assert.deepEqual(row, before);
});

test('legacy payable reaches daily and weekly totals, Excel, PDF and downstream payroll unchanged', async () => {
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const { execFileSync } = require('node:child_process');
    const reports = require('./apasxoliseisEmploymentReviewReportService');
    const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
    const { buildDailyCompensationBreakdown: calculate } = require('./apasxoliseisDailyCompensationBreakdownService');
    const { buildLegacyFallbackCompensation: wrap } = require('./apasxoliseisLegacyHistoryCompatibilityService');
    for (const reducesPay of [false, true]) {
        const row = payableDay(), before = structuredClone(row);
        const calculated = calculate({ row, companySettings: { apoysies_meionoyn_apodoxes: reducesPay },
            actualWorkMinutes: 478, absenceMinutes: 2, calculatedWorkHoursAuthoritative: true });
        const projected = { ...row, compensation_breakdown_apologistika: wrap({ profile: payableProfile(true),
            row, hours: calculated.hours, payable: calculated.payable }) };
        const report = reports.buildEmploymentReviewReportProjection({ rows: [projected],
            metadata: { companyName: 'Συνθετική εταιρεία', periodStart: '2026-10-01', periodEnd: '2026-10-31' } });
        const expected = reducesPay ? 478 / 60 : 8, absence = reducesPay ? 2 / 60 : 0;
        assert.equal(numbers.dailyNumber(projected, 'ores_ergasias_apologistika'), expected);
        assert.ok(Math.abs(report.summary.totals.ores_ergasias_apologistika - expected) < 0.0051);
        assert.equal(report.summary.totals.ores_apoysias_apologistika, Number(absence.toFixed(2)));
        assert.ok(Math.abs(report.employees[0].totals.ores_ergasias_apologistika - expected) < 0.0051);
        assert.ok(Math.abs(report.employees[0].weeks[0].totals.ores_ergasias_apologistika - expected) < 0.0051);
        const sheet = reports.buildEmploymentReviewWorkbook(report).getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ');
        assert.ok(Math.abs(sheet.getRow(2).getCell(7).value - expected) < 0.0051);
        assert.equal(sheet.getRow(2).getCell(8).value, Number(absence.toFixed(2)));
        const detector = await require('../kinhseis/phaseDetectorService').detectPayrollPhasesForDateRange({
            team: row.team, company_kod: row.company_kod, kodikos: row.kodikos,
            apo: row.hmeromhnia, eos: row.hmeromhnia, asOfDate: '2026-10-31',
            preparedContext: { employee: { ...payableProfile(), kodikos: row.kodikos,
                karta_ergasias: true, hmeromhnia_proslhpshs: '2020-01-01' },
            contractStatusHistoryRows: [], workingTermsHistoryRows: [], rows: [projected] }
        });
        const payrollDay = detector.phases[0].daily[0];
        assert.equal(payrollDay.payHours, expected);
        assert.equal(payrollDay.absenceHours, row.ores_apoysias_apologistika);
        assert.equal(payrollDay.deductibleAbsenceHours, absence);
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'payable-legacy-'));
        try {
            for (const dossier of [false, true]) {
                const doc = reports.buildEmploymentReviewPdf(report, { dossier }), chunks = [];
                doc.on('data', chunk => chunks.push(chunk));
                const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
                doc.end(); await done;
                const filename = path.join(folder, 'report.pdf'); fs.writeFileSync(filename, Buffer.concat(chunks));
                const text = execFileSync('pdftotext', ['-layout', filename, '-'], { encoding: 'utf8' });
                assert.match(text, reducesPay ? /7[.,]97/ : /8[.,]00/);
            }
        } finally { fs.rmSync(folder, { recursive: true, force: true }); }
        assert.deepEqual(row, before);
    }
});


test('frozen corrective calculation uses only captured payable policy and preserves its baseline', () => {
    const runFrozenWeek = require('../../controllers/ergazomenoi/erganhController')
        .__orphanDailyCalculationTestHooks.runFrozenAuthoritativeEmploymentWeek;
    for (const reducesPay of [false, true, undefined]) for (const legacy of [false, true]) {
        const effective = payableProfile(legacy);
        const row = payableDay({ kodikos: '0001', effective_profile_resolved: effective });
        const frozenRows = [row];
        const baselineSnapshot = { scope: { team: row.team, company_kod: row.company_kod,
            ypokatasthma: row.ypokatasthma, period_start: row.hmeromhnia, period_end: row.hmeromhnia },
            employees: [{ ...effective, kodikos: row.kodikos }], daily_results: frozenRows,
            weekly_calculation_context: { profile_history: [], calendar_facts: [] },
            policy_context: { rules: [], suspicious_short_card_policy:
                reducesPay === undefined ? {} : { apoysies_meionoyn_apodoxes: reducesPay } } };
        const before = structuredClone({ baselineSnapshot, frozenRows });
        const result = runFrozenWeek({ employeeKodikos: row.kodikos,
            weekStart: '2026-10-05', frozenRows, baselineSnapshot });
        const compensation = result.correctedRows[0].compensation_breakdown_apologistika;
        if (legacy && reducesPay === undefined) assert.equal(Object.hasOwn(compensation, 'payable'), false);
        else if (reducesPay !== undefined) {
            assert.equal(compensation.payable.payableMinutes, reducesPay ? compensation.payable.actualHours * 60 : 480);
            assert.equal(compensation.payable.deductibleAbsenceHours, reducesPay ? 2 / 60 : 0);
        }
        if (legacy) {
            assert.equal(compensation.status, 'LEGACY_FALLBACK_ASSUMED');
            assert.equal(compensation.all_results_documented, false);
        }
        assert.deepEqual({ baselineSnapshot, frozenRows }, before);
    }
});

function semanticsStore(initial) {
    let record = structuredClone(initial);
    const audits = [];
    let writes = 0;
    const matches = filter => Object.entries(filter).every(([key, value]) => {
        if (key === '$or') return value.some(matches);
        if (value && value.$exists !== undefined) return (record[key] !== undefined) === value.$exists;
        if (value && Array.isArray(value.$in)) return value.$in.includes(record[key] ?? null);
        if (value instanceof Date) return +new Date(record[key]) === +value;
        return String(record[key] ?? '') === String(value ?? '');
    });
    return { get record() { return record; }, get writes() { return writes; }, audits,
        model: {
            findOne(filter) { return { session() { return this; },
                async lean() { return matches(filter) ? structuredClone(record) : null; } }; },
            async findOneAndUpdate(filter, update) {
                if (!matches(filter)) return null;
                writes += 1;
                Object.assign(record, structuredClone(update.$set || {}));
                for (const [field, value] of Object.entries(update.$inc || {})) record[field] = (record[field] || 0) + value;
                return structuredClone(record);
            }
        }, audit: { async create(values) { audits.push(...structuredClone(values)); } }
    };
}

async function semanticsFixture() {
    const H = require('./apasxoliseisHistoricalPeriodReconstructionService');
    const scope = { team: 'SYNTHETIC', company_kod: 'SYNTHETIC', ypokatasthma: '0000',
        period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
    const rows = ['2026-09-29', '2026-10-06', '2026-10-17', '2026-10-28'].map((date, index) =>
        payableDay({ _id: 'synthetic-semantics-' + index, hmeromhnia: new Date(date),
            ...(index > 1 ? { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' } : {}) }));
    const sourceModel = { find(filter) {
        return { select() { return this; }, sort() { return this; }, session() { return this; },
            async lean() { return structuredClone(rows.filter(row => row.hmeromhnia >= filter.hmeromhnia.$gte &&
                row.hmeromhnia <= filter.hmeromhnia.$lte)); } };
    } };
    const calculate = options => H.calculateHistoricalFingerprints({ scope, ...options,
        prodhlomenaModel: sourceModel, models: { companyModel: { findOne() {
            return { select() { return this; }, session() { return this; },
                async lean() { return { apoysies_meionoyn_apodoxes: false }; } };
        } } }, holidayDependencyResolver: async () => ({ fingerprint: 'synthetic-holiday', legacy_compatible: true }) });
    const current = await calculate();
    const oldDependency = H.fingerprintRows(rows.filter(row => row.hmeromhnia < scope.period_start), H.DEPENDENCY_FIELDS,
        { calculationSemanticsVersion: 'employment-calculation-semantics:v5' });
    const old = { ...current, dependency_fingerprint: require('node:crypto').createHash('sha256')
        .update(JSON.stringify([oldDependency, false])).digest('hex') };
    const record = { ...scope, status: 'OPEN', version: 10, active_calculation_id: '',
        historical_reconstruction_status: 'COMPLETED', historical_reconstruction_version: 3,
        historical_reconstruction_pending_version: 0,
        historical_source_fingerprint: old.source_fingerprint,
        historical_dependency_fingerprint: old.dependency_fingerprint,
        historical_holiday_dependency_fingerprint: old.holiday_dependency_fingerprint,
        historical_result_fingerprint: old.result_fingerprint };
    const command = { scope, session: { userRole: 'HR', userId: '507f1f77bcf86cd799439011', userName: 'Synthetic HR' },
        reason: 'Payable calculation semantics v6', requestId: 'synthetic-semantics-v6-001', confirmation: true,
        now: new Date('2026-12-08'), transactionRunner: work => work({ inTransaction: () => true }),
        fingerprintResolver: calculate };
    return { H, scope, rows, record, old, current, calculate, command };
}

test('v6 enables explicit v3 reassessment and successful v4 stays CURRENT without changing HR facts', async () => {
    const f = await semanticsFixture(), P = require('./apasxoliseisPeriodControlService');
    assert.equal(f.H.EMPLOYMENT_CALCULATION_SEMANTICS_VERSION, 'employment-calculation-semantics:v6');
    const before = structuredClone({ record: f.record, rows: f.rows });
    const project = (record, fingerprints) => P.projectPeriodControl({ scope: f.scope, record,
        dependencyFingerprint: fingerprints.dependency_fingerprint, now: f.command.now });
    // CURRENT remains eligible for an explicit, impact-documented request;
    // authorization without that evidence still rejects unchanged inputs.
    assert.equal(project(f.record, f.old).can_historical_reassess, true);
    assert.equal(project(f.record, f.current).effective_mode, 'HISTORICAL_RECONSTRUCTION_STALE');
    assert.equal(project(f.record, f.current).can_historical_reassess, true);
    assert.deepEqual({ record: f.record, rows: f.rows }, before);
    const s = semanticsStore(f.record);
    assert.equal(s.writes, 0);
    const command = { ...f.command, periodControlModel: s.model, auditModel: s.audit };
    const authorization = await f.H.authorizeHistoricalReconstruction(command);
    assert.equal(authorization.record.historical_reconstruction_pending_version, 4);
    assert.equal(s.record.historical_dependency_fingerprint, f.old.dependency_fingerprint);
    const owner = await P.acquirePeriodCalculationOwnership({ ...command,
        calculationId: 'synthetic-calculation-v4', historicalRequestId: f.command.requestId,
        indexGuard: async () => ({ ready: true }) });
    const completed = await f.H.completeHistoricalReconstruction({ ...command,
        calculationId: owner.calculationId, requestId: f.command.requestId });
    assert.equal(completed.record.historical_reconstruction_version, 4);
    assert.equal(completed.record.historical_reconstruction_pending_version, 0);
    await P.releasePeriodCalculationOwnership({ ...command,
        calculationId: owner.calculationId, successful: true, indexGuard: async () => ({ ready: true }) });
    const fresh = await f.calculate();
    assert.equal(project(s.record, fresh).dependency_status, 'CURRENT');
    assert.equal(project(s.record, fresh).can_historical_reassess, true);
    const writes = s.writes;
    await assert.rejects(f.H.authorizeHistoricalReconstruction({ ...command,
        requestId: 'synthetic-semantics-v6-second' }), { code: 'HISTORICAL_RECONSTRUCTION_DEPENDENCY_CURRENT' });
    assert.equal(s.writes, writes);
    assert.deepEqual(f.rows, before.rows);
    assert.deepEqual(f.rows.slice(2).map(row => row.kathgoria_adeias_apologistika), ['ΑΔΚΑΝ', 'ΑΔΚΑΝ']);
});

test('v6 never authorizes locked, finalized, frozen or active periods or bypasses actor confirmation', async () => {
    const f = await semanticsFixture(), P = require('./apasxoliseisPeriodControlService');
    const cases = [
        { patch: { status: 'LOCKED' }, code: 'PERIOD_CONTROL_LOCKED' },
        { patch: { status: 'FINALIZED', frozen_snapshot_id: 'synthetic-frozen' }, code: 'PERIOD_CONTROL_FINALIZED' },
        { patch: { frozen_snapshot_id: 'synthetic-frozen' }, code: 'PERIOD_CONTROL_FINALIZED' },
        { patch: { active_calculation_id: 'synthetic-running' }, code: 'PERIOD_CONTROL_CALCULATION_IN_PROGRESS' },
        { patch: {}, command: { confirmation: false }, code: 'HISTORICAL_RECONSTRUCTION_CONFIRMATION_REQUIRED' },
        { patch: {}, command: { session: { ...f.command.session, userRole: 'U' } }, code: 'CRITICAL_EMPLOYMENT_DECISION_NOT_AUTHORIZED' }
    ];
    for (const scenario of cases) {
        const initial = { ...f.record, ...scenario.patch }, s = semanticsStore(initial);
        await assert.rejects(f.H.authorizeHistoricalReconstruction({ ...f.command,
            ...scenario.command, periodControlModel: s.model, auditModel: s.audit }), { code: scenario.code });
        assert.equal(s.writes, 0); assert.deepEqual(s.audits, []); assert.deepEqual(s.record, initial);
        if (['FINALIZED', 'LOCKED'].includes(initial.status)) {
            assert.equal(P.projectPeriodControl({ scope: f.scope, record: initial,
                dependencyFingerprint: f.current.dependency_fingerprint, now: f.command.now }).can_historical_reassess, false);
        }
    }
});

test('v6 preserves September to October dependencies and ignores payable-only output additions', async () => {
    const f = await semanticsFixture();
    assert.equal(f.current.dependency_window_start.toISOString().slice(0, 10), '2026-09-28');
    assert.equal(f.current.dependency_window_end.toISOString().slice(0, 10), '2026-09-30');
    const before = structuredClone(f.rows);
    f.rows[0].compensation_breakdown_apologistika = { status: 'LEGACY_FALLBACK_ASSUMED',
        payable: { policyVersion: 'payable-absence:v2', payableHours: 8, deductibleAbsenceHours: 0 } };
    const payableOnly = await f.calculate();
    assert.deepEqual(payableOnly, f.current);
    f.rows[0].repo_apologistika = true;
    const changed = await f.calculate();
    assert.notEqual(changed.dependency_fingerprint, f.current.dependency_fingerprint);
    assert.equal(changed.source_fingerprint, f.current.source_fingerprint);
    assert.equal(changed.result_fingerprint, f.current.result_fingerprint);
    Object.assign(f.rows[0], before[0]); delete f.rows[0].compensation_breakdown_apologistika;
    assert.deepEqual(await f.calculate(), f.current);
    assert.deepEqual(f.rows, before);
});
