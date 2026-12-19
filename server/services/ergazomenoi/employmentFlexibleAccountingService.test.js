'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { recordedFlexibleArrival } = require('../../utils/ergazomenoi/recordedFlexibleArrival');
const { resolveFlexibleAccounting } = require('./employmentFlexibleAccountingService');
const { projectSearchPayable } = require('./employmentReviewPayableProjectionService');
const { resolveEffectiveEmploymentProfileForReviewDate } = require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const { buildEmploymentDailyPreliminaryUpdate } = require('./apasxoliseisEmploymentDailyCalculationAdapterService');
const { AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS: operations } =
    require('../../controllers/ergazomenoi/erganhController').employmentPeriodCalculationDependencies();

const profile = { evelikth_proselefsh: 120, flexible_arrival_recorded_independently: true };
const continuous = {
    apo_ora_01: '10:00', eos_ora_01: '18:00',
    cards_apo_ora_01: '12:00', cards_eos_ora_01: '20:07',
    apologistiko_biblio: true, apo_ora_01_apologistika: '12:00', eos_ora_01_apologistika: '20:00',
    ergani_pipeline: { cards_pending: false }, employment_time_result: { dayRole: 'REGULAR', payableSeconds: 28800 }
};

test('historical flexibility includes the exact limit and only clears a reproducible automatic pair', () => {
    const result = resolveFlexibleAccounting(continuous, profile, 0);
    assert.equal(result.shift, 120);
    assert.equal(result.update.apologistiko_biblio, false);
    assert.equal(result.update.apo_ora_01_apologistika, '');
    assert.equal(continuous.employment_time_result.payableSeconds, 28800);
    for (const change of [{ cards_apo_ora_01: '12:01' }, { cards_apo_ora_01: '09:59' },
        { eos_ora_01_apologistika: '19:42' }, { is_locked: true }, { period_finalized: true },
        { hr_daily_actual_work_resolution: { status: 'HR_APPROVED' } }]) {
        assert.equal(resolveFlexibleAccounting({ ...continuous, ...change }, profile, 0), null);
    }
    assert.equal(resolveFlexibleAccounting(continuous, profile, 0, true), null);
    assert.equal(resolveFlexibleAccounting(continuous, { ...profile, evelikth_proselefsh: 0 }, 0), null);
    assert.equal(resolveFlexibleAccounting(continuous, { evelikth_proselefsh: 120 }, 0), null);
});

test('split shifts use one common offset and only the final departure tolerance', () => {
    const row = { ...continuous, eos_ora_01: '13:00', apo_ora_02: '16:00', eos_ora_02: '21:00',
        cards_apo_ora_01: '12:00', cards_eos_ora_01: '15:00',
        cards_apo_ora_02: '18:00', cards_eos_ora_02: '22:50',
        eos_ora_01_apologistika: '15:00', apo_ora_02_apologistika: '18:00', eos_ora_02_apologistika: '23:00' };
    assert.equal(resolveFlexibleAccounting(row, profile, 10)?.update.apologistiko_biblio, false);
    assert.equal(resolveFlexibleAccounting(row, profile, 9), null);
    for (const change of [{ cards_apo_ora_02: '18:01' }, { cards_eos_ora_01: '14:59' },
        { cards_apo_ora_02: '', cards_eos_ora_02: '' }]) {
        assert.equal(resolveFlexibleAccounting({ ...row, ...change }, profile, 10), null);
    }
});

test('the historical value follows effective dates, including explicitly recorded zero', () => {
    const hire = { hmeromhnia_proslhpshs: '2026-01-01' };
    const history = [{ ...hire, evelikth_proselefsh: 120 },
        { ...hire, hmeromhnia_allaghs_orarioy_apo: '2026-10-04', evelikth_proselefsh: 0 }];
    const employee = { ...hire, evelikth_proselefsh: 25 };
    const historyOnly = { historyOnly: true };
    assert.equal(recordedFlexibleArrival('2026-10-03', history, employee, historyOnly), 120);
    assert.equal(recordedFlexibleArrival('2026-10-04', history, employee, historyOnly), 0);
    assert.equal(recordedFlexibleArrival('2026-10-04', [], employee, historyOnly), null);
});

for (const [historical, current, expected] of [[0, 120, 120], [undefined, 120, 120], [null, 120, 120],
    [60, 120, 60], [0, 0, 0]]) {
    test(`V2 effective flexibility: history ${historical}, employee ${current} → ${expected}`, () => {
        const terms = { hmeromhnia_proslhpshs: '2026-01-01', hmeres_ergasias_ebdomadas: 5,
            ores_ergasias_ebdomadas: 40, kathestos_apasxolhshs: '0' };
        const effectiveEmployee = resolveEffectiveEmploymentProfileForReviewDate({ reviewDate: '2026-10-10',
            normalEmployee: { ...terms, evelikth_proselefsh: current },
            normalHistory: historical === undefined ? [] : [{ ...terms, evelikth_proselefsh: historical }] });
        assert.equal(effectiveEmployee.evelikth_proselefsh, expected);
        const row = expected === 60 ? { ...continuous, cards_apo_ora_01: '11:00', cards_eos_ora_01: '19:07',
            apo_ora_01_apologistika: '11:00', eos_ora_01_apologistika: '19:00' } : continuous;
        const calculated = buildEmploymentDailyPreliminaryUpdate({ row, effectiveEmployee, operations });
        assert.equal(calculated.update.apologistiko_biblio, expected === 0);
        assert.equal(resolveFlexibleAccounting(row, effectiveEmployee, 0)?.update.apologistiko_biblio,
            expected === 0 ? undefined : false);
    });
}

for (const [direction, input] of [
    ['continuous declaration → split cards', { cards_eos_ora_01: '15:00', cards_apo_ora_02: '18:00', cards_eos_ora_02: '23:00' }],
    ['split declaration → continuous cards', { eos_ora_01: '13:00', apo_ora_02: '16:00', eos_ora_02: '21:00' }]
]) {
    for (const minutes of [0, 120]) test(`${direction}, ${minutes} minutes: accounting is required`, () => {
        const row = { ...continuous, ...input, ores_ergasias: 8, apologistiko_biblio: false,
            apo_ora_01_apologistika: '', eos_ora_01_apologistika: '' };
        const effectiveEmployee = { ...profile, evelikth_proselefsh: minutes };
        assert.equal(buildEmploymentDailyPreliminaryUpdate({ row, effectiveEmployee, operations }).update.apologistiko_biblio, true);
        assert.equal(resolveFlexibleAccounting(row, effectiveEmployee, 0, false, operations).update.apologistiko_biblio, true);
        assert.equal(resolveFlexibleAccounting({ ...row, period_finalized: true }, effectiveEmployee, 0, false, operations), null);
    });
}

test('Search projects stale pairs even with stored payable hours and honors an unlocked audit', async () => {
    const stored = { ...continuous, hmeromhnia: '2026-10-02', ypokatasthma: '0000', ores_ergasias_apologistika: 8 };
    const rows = [
        { ...stored, _id: '000000000000000000000001', kodikos: '01', authoritative_read_only: true },
        { ...stored, _id: '000000000000000000000002', kodikos: '02' }
    ];
    assert.equal(resolveFlexibleAccounting(rows[0], profile, 0), null);
    const result = await projectSearchPayable({ rows, currentDate: '2026-10-15', pendingHistoricalV2: true,
        scope: { team: 'synthetic', company_kod: '000000000000000000000003', period_start: '2026-10-01', period_end: '2026-10-31' },
        loadTimeEvidence: async ({ employeeCodes }) => {
            assert.deepEqual(employeeCodes, ['01', '02']);
            return new Map(rows.map(row => [row.kodikos, { contextualByDate: new Map([
                [row.hmeromhnia, { source: { kind: 'OPEN' }, row, profile }]
            ]) }]));
        },
        accountingAuditModel: { find: () => ({ select: () => ({ lean: async () => [
            { prodhlomena_oraria_id: rows[1]._id }
        ] }) }) }
    });
    assert.equal(result[0].apologistiko_biblio, false);
    assert.equal(result[0].search_v2_flexible_arrival.shift, 120);
    assert.equal(result[0].authoritative_read_only, true);
    assert.equal(result[0].employment_time_result, stored.employment_time_result);
    assert.equal(result[1], rows[1]);
    assert.equal(rows[0].apologistiko_biblio, true);
});
