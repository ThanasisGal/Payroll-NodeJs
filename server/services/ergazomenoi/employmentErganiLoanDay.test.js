'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadErganiLoanIntervals } = require('./employmentReviewLoanOwnershipService');
const { collections } = require('./employmentLoanTransferService');
const { prepareWtoDailyControlReport, prepareFinalWtoDailyInput } = require('./wtoDailyDeferredBoundaryIntegrationService');
const { flattenWtoDailyPayloadFacts, buildWTODayilyAPayload } = require('./wtoDailySubmissionProjectionService');
const { buildWtoLeaveCanonicalDataset } = require('./wtoLeaveSubmissionService');
const { buildWtoOvertimeCanonicalDataset } = require('./wtoOvertimeSubmissionService');

test('approved lending intervals exclude only their own calendar days from each Ergani dataset', async () => {
    const agreements = [
        { target: { code: '0001' }, from: '2026-08-01', through: '2027-01-15', state: 'APPROVED' },
        { target: { code: '0002' }, from: '2026-08-01', through: '2026-09-15', state: 'APPROVED' },
        { target: { code: '0003' }, from: '2026-09-15', through: '2026-10-15', state: 'APPROVED' },
        { target: { code: '0004' }, from: '2026-09-10', through: '2026-09-20', state: 'APPROVED' }
    ];
    const employeeModel = { find: () => ({ select() { return this; }, session() { return this; }, lean: async () => [] }),
        db: { collection(name) {
            assert.equal(name, collections.agreements);
            return { find(filter) {
                assert.equal(filter['target.company'], 'synthetic');
                assert.deepEqual(filter.state.$in, ['APPROVED', 'REVOKED']);
                return { toArray: async () => agreements };
            } };
        } } };
    const scope = { team: 'SYNTHETIC_27', company_kod: 'synthetic', ypokatasthma: '0000' };
    const periodStart = '2026-09-01', periodEnd = '2026-09-30';
    const employees = agreements.map(({ target: { code } }, i) => ({ kodikos: code, afm: String(100000001 + i),
        afora_daneismo_ergazomenoy: false, eponymo: 'Συνθετικός', onoma: 'Εργαζόμενος' }));
    const rows = employees.flatMap(employee => Array.from({ length: 30 }, (_, i) => ({
        _id: `${employee.kodikos}-${i + 1}`, kodikos: employee.kodikos, ypokatasthma: '0000',
        hmeromhnia: `2026-09-${String(i + 1).padStart(2, '0')}`, apologistiko_biblio: true,
        kathgoria_ergasias_apologistika: 'ΕΡΓ', apo_ora_01_apologistika: '09:00', eos_ora_01_apologistika: '17:00',
        ores_nominhs_yperorias_apologistika: 1, apo_ora_yperories: '17:00', eos_ora_yperories: '18:00',
        ...(employee.kodikos === '0004' && i === 1 && { ergani_pipeline: { employment_loan: { receipt: 'existing' } } })
    })));
    const loanIntervals = await loadErganiLoanIntervals({ scope, rows, employeeModel });
    const expected = rows.filter(row => {
        const day = Number(row.hmeromhnia.slice(-2));
        if (row.kodikos === '0002') return day > 15;
        if (row.kodikos === '0003') return day < 15;
        if (row.kodikos === '0004') return day !== 2 && (day < 10 || day > 20);
        return false;
    }).map(row => row._id).sort();
    const options = { frozenSnapshot: { scope, employees, daily_results: rows }, periodStart, periodEnd,
        branch: '0000', loanIntervals };
    const control = prepareWtoDailyControlReport(options);
    assert.deepEqual(control.canonicalRows.map(row => row.source_record_id).sort(), expected);
    const submission = prepareFinalWtoDailyInput(options);
    assert.deepEqual(submission.canonicalRows.map(row => row.source_record_id).sort(), expected);
    assert.equal(flattenWtoDailyPayloadFacts(buildWTODayilyAPayload(submission.projection)).length, expected.length);
    const overtime = buildWtoOvertimeCanonicalDataset({ sourceRows: rows, employees, loanIntervals });
    assert.deepEqual(overtime.rows.map(row => row.source_record_id).sort(), expected);
    const leaveRows = rows.map(row => ({ ...row, adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΑΣΘ' }));
    const leave = buildWtoLeaveCanonicalDataset({ sourceRows: leaveRows, employees, loanIntervals });
    assert.deepEqual(leave.rows.map(row => row.source_record_id).sort(), expected);
});
