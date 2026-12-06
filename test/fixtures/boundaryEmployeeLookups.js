'use strict';
const { employeeActiveHistoryFixture } = require('./employeeActiveHistoryFixture');

// Expand the existing employee and boundary-read fixture shapes in memory.
function boundaryEmployeeLookups(count) {
    const employees = [], rows = [];
    for (let index = 0; index < count; index++) {
        const code = String(index + 1).padStart(4, '0');
        const employee = { ...employeeActiveHistoryFixture(code).employee,
            _id: `employee-${code}`, ypokatasthma: '0000',
            hmeromhnia_proslhpshs: '2026-01-01', hmeromhnia_apoxorhshs: null };
        employees.push(employee);
        for (let day = 1; day <= 4; day++) rows.push({ _id: `${code}-${day}`,
            kodikos: code, ypokatasthma: '0000', hmeromhnia: new Date(Date.UTC(2026, 9, day)) });
    }
    return { scope: { team: 'TEST', company_kod: '610000000000000000000001',
        ypokatasthma: '0000', period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') },
        frozenSnapshot: { employees, daily_results: rows } };
}
async function runBoundaryLookups(load, fixture) {
    const reads = { history: 0, workflows: 0, decisions: 0, assessments: 0 };
    const query = value => ({ select() { return this; }, sort() { return this; }, async lean() { return value; } });
    const models = {
        historyModel: { find() { reads.history++; return query([]); } },
        workflowModel: { find() { reads.workflows++; return query(fixture.workflows || []); } },
        decisionModel: { find() { reads.decisions++; return query([]); } }
    };
    const result = await load({ ...fixture, models,
        assessor: async () => { reads.assessments++; return { requirement_status: 'NOT_REQUIRED' }; } });
    return { result, reads };
}
module.exports = { boundaryEmployeeLookups, runBoundaryLookups };
