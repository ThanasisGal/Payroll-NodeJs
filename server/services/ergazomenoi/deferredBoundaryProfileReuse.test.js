'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw Error('REAL_DB_FORBIDDEN'); };
const borrowed = require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const resolve = borrowed.resolveEffectiveEmploymentProfileForReviewDate;
let profileCalls = 0;
borrowed.resolveEffectiveEmploymentProfileForReviewDate = (...args) => { profileCalls++; return resolve(...args); };
const { loadAuthoritativeWeekContext } = require('./deferredCrossPeriodRepoAuthoritativeService');
const fixture = require('../../../test/fixtures/employeeActiveHistoryFixture').employeeActiveHistoryFixture;
const query = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
function input() {
    const f = fixture('0011'); f.employee.ypokatasthma = '0000';
    const deferredWeek = { ...f.scope, ypokatasthma: '0000', employee_id: String(f.employee._id),
        week_start: '2026-05-04', week_end: '2026-05-10', source_period_start: '2026-05-01', source_period_end: '2026-05-31' };
    const rows = Array.from({ length: 7 }, (_, index) => ({ ...f.scope, _id: 'r' + index,
        ypokatasthma: '0000', hmeromhnia: new Date(Date.UTC(2026, 4, 4 + index)) }));
    const company = { _id: f.scope.company_kod, team: f.scope.team, kod: 'SYNTHETIC' };
    return { deferredWeek, rows, models: {
        workflowModel: { findOne: () => query({ employee_id: f.employee._id, employee_kodikos: f.employee.kodikos }) },
        frozenModel: { findOne: () => query(null) }, employeeModel: { findOne: () => query(f.employee) },
        rowModel: { find: () => query(rows) }, historyModel: { find: () => query(f.history) },
        borrowedContexts: new Map(),
        companiesModel: { collection: { name: 'Companies' }, findOne: () => query(company), find: () => query([company]) },
        argiesModel: { collection: { name: 'Argies' }, find: () => query([]) }
    } };
}

test('boundary projections reuse the existing provider profiles instead of resolving the same week 37 times', async () => {
    const args = input(), before = structuredClone(args.rows);
    profileCalls = 0;
    const result = await loadAuthoritativeWeekContext(args);
    assert.equal(profileCalls, 15, '8 legacy weekly resolutions plus 7 existing provider resolutions');
    assert.equal(result.employmentProfile.hmeres_ergasias_ebdomadas, 5);
    assert.equal(result.employmentProfile.ores_ergasias_ebdomadas, 40);
    assert.equal(result.rows.length, 7);
    assert.deepEqual(args.rows, before);
});

test('snapshot employee lookup is linear and retains first matching row semantics', async () => {
    const args = input();
    let identitiesRead = 0;
    const employees = Array.from({ length: 1000 }, (_, index) => ({
        get _id() { identitiesRead++; return index === 999 ? args.deferredWeek.employee_id : 'other-' + index; },
        kodikos: index === 999 ? '0011' : 'other-' + index
    }));
    const daily_results = Array.from({ length: 1000 }, (_, index) => ({ kodikos: index === 999 ? '0011' : 'unowned-' + index }));
    args.models.workflowModel.findOne = () => query(null);
    args.models.frozenModel.findOne = () => query({ frozen_snapshot: { employees, daily_results } });
    const result = await loadAuthoritativeWeekContext(args);
    assert.equal(identitiesRead, 1001, 'one scan of masters plus the selected employee copy, independently of daily row count');
    assert.equal(result.workflow.employee_kodikos, '0011');
    assert.equal(result.rows.length, 7);
});

test('provider reuse retains direct profile results for local and borrowed employment', async () => {
    const { preloadEffectiveHolidayContextProvider } = require('./apasxoliseisEffectiveHolidayContextProviderService');
    for (const loan of [false, true]) {
        const args = input(), employee = await args.models.employeeModel.findOne().lean();
        const history = await args.models.historyModel.find().lean();
        if (loan) {
            Object.assign(employee, { afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: false,
                hmnia_enarxhs_daneismoy: '2026-05-01', hmnia_lhxhs_daneismoy: '2026-05-31' });
            args.models.borrowedContexts.set(borrowed.employeeKey(employee), {
                borrowingEmployee: { ...employee, _id: '507f1f77bcf86cd799439188', afora_daneismo_ergazomenoy: false },
                borrowingHistory: history
            });
        }
        const prepared = await loadAuthoritativeWeekContext(args);
        const provider = await preloadEffectiveHolidayContextProvider({ team: args.deferredWeek.team,
            employees: [employee], etos: '2026', periodStart: new Date('2026-05-04'), periodEnd: new Date('2026-05-10T23:59:59.999Z'),
            normalHistoryByEmployeeKey: new Map([[borrowed.employeeKey(employee), history]]),
            borrowedProfileContexts: args.models.borrowedContexts, models: args.models });
        const direct = await loadAuthoritativeWeekContext({ ...args, models: { ...args.models, holidayProvider: provider } });
        assert.deepEqual(prepared.employmentProfile, direct.employmentProfile);
        assert.deepEqual(prepared.rows, direct.rows);
        assert.deepEqual(prepared.holidayByDateKey, direct.holidayByDateKey);
    }
});
