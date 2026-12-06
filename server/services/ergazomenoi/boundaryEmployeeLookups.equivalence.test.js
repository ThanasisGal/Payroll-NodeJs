'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose'); mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw Error('REAL_DB_FORBIDDEN'); };
const { loadWtoDailyDeferredBoundaryContext: load } = require('./wtoDailyDeferredBoundaryContextService');
const { boundaryEmployeeLookups, runBoundaryLookups } = require('../../../test/fixtures/boundaryEmployeeLookups');

test('boundary lookup retains 1000 independent scopes and does not change inputs or query count', async () => {
    const fixture = boundaryEmployeeLookups(1000), original = structuredClone(fixture);
    const { result, reads } = await runBoundaryLookups(load, fixture);
    assert.equal(result.deferredWeeks.length, 1000);
    assert.equal(new Set(result.deferredWeeks.map(week => week.employee_id)).size, 1000);
    assert.deepEqual(reads, { history: 1, workflows: 1, decisions: 0, assessments: 1000 });
    assert.ok(result.deferredWeeks.every(week => week.team === fixture.scope.team &&
        week.company_kod === fixture.scope.company_kod && week.ypokatasthma === '0000'));
    assert.deepEqual(fixture, original);
});

test('duplicate master codes retain the first employee and its employment dates', async () => {
    const fixture = boundaryEmployeeLookups(1), first = fixture.frozenSnapshot.employees[0];
    fixture.frozenSnapshot.employees.unshift({ ...first, _id: 'first-duplicate',
        hmeromhnia_apoxorhshs: '2026-10-02' });
    const { result } = await runBoundaryLookups(load, fixture);
    assert.equal(result.deferredWeeks.length, 1);
    assert.equal(result.deferredWeeks[0].employee_id, 'first-duplicate');
    assert.deepEqual(result.deferredWeeks[0].current_period_writable_dates, ['2026-10-01', '2026-10-02']);
});

test('explicit profile identity takes precedence over a duplicate business code', async () => {
    const fixture = boundaryEmployeeLookups(1), first = fixture.frozenSnapshot.employees[0];
    fixture.frozenSnapshot.employees.unshift({ ...first, _id: 'duplicate',
        hmeromhnia_proslhpshs: '2026-10-03' });
    for (const row of fixture.frozenSnapshot.daily_results) row.effective_profile_employee_id = first._id;
    const { result } = await runBoundaryLookups(load, fixture);
    assert.equal(result.deferredWeeks[0].employee_id, first._id);
    assert.deepEqual(result.deferredWeeks[0].current_period_writable_dates,
        ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']);
});
