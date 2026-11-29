'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {harness,fullForm} = require('../fixtures/employeeGeneralHistoryFormHarness');
const R = require('../../server/utils/ergazomenoi/historicalProfileComparison');
const UI = require('../../public/js/ergazomenoi/genika/employeeApprovedHistoryAtomicSaveUi');

test('unchanged approved employee: missing sixth-day rate echoes zero without historical action or History writes', async () => {
    // Real case 6a438040651b88e0f3f3021c: the optional sixth-day rate is
    // absent, the edit control is blank, and Save serializes it as numeric 0.
    // Synthetic transaction store only; no application/database connection.
    const h = await harness({approveCurrent:true,independent:false,alter(input) {
        delete input.currentEmployee.pososto_prosayxhshs_6hs_hmeras;
    }});
    const before = h.db.state(), employee = before.employees[0];
    const formData = fullForm(employee);
    assert.equal(formData.pososto_prosayxhshs_6hs_hmeras, 0);
    const baselineNode = {dataset:{
        atomicDays:String(employee.hmeres_ergasias_ebdomadas),
        atomicWeek:employee.typos_ebdomadas || '',
        atomicContract:employee.apasxolhsh_basei_symbashs,
        atomicHours:String(employee.ores_ergasias_ebdomadas),
        atomicDaily:String(employee.mo_oron_hmerhsias_ergasias),
        profileBaseline:JSON.stringify(R.clientBaseline(employee))
    }};
    const unexpected = async () => {throw Error('Unchanged Save must not request a historical action/date');};
    assert.deepEqual(await UI.createClient().tryHandle({formData,baselineNode,
        employeeId:String(employee._id),csrfToken:'synthetic',swal:{fire:unexpected},fetcher:unexpected}),{handled:false});
    const saved = await h.save({});
    assert.equal(saved.statusCode,200,JSON.stringify(saved.body));
    assert.equal(saved.body.success,true,JSON.stringify(saved.body));
    assert.deepEqual(h.db.state().history,before.history);
    assert.deepEqual(h.db.state().audits,before.audits);
});
