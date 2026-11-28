'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildDefaultTabAccess } = require('./employeeFormTabAccessService');
const { projectEmployee, equal, protectForm, preserveProtectedMappedFields } = require('./employeeFormTabHttpPolicy');
const { tabForField } = require('../../constants/employeeFormTabFields');
const { buildEmployeeTabCatalogPlan } = require('../../../scripts/planEmployeeFormTabCatalogUpdate');
const { USER_PRIVILEGE_FORM_CATALOG_SEED } = require('../../seeds/userPrivilegeFormCatalogSeedData');
test('canonical ownership includes mirrors, dynamic pay/withholdings, documents and schedules', () => {
    for (const [field, tab] of Object.entries({ pragmatikosMisthos: 'apodoxes', stoixeio_symbashs_01_hidden: 'apodoxes',
        krathsh_01: 'krathseis', allh_glossa_04: 'katartish', arxeio_nomimopoihtikon_eggrafon_base64: 'allodapoi',
        arxeio_apodoxhs_oysiodon_oron_path: 'diafora', apo_ora_01_01: 'oraria', night_hours_day_01: 'oraria',
        repo_01: 'oraria', employee_pending_history: 'istoriko' })) assert.equal(tabForField(field), tab, field);
});
test('typed equality permits form echoes without permitting changed numbers, booleans or dates', () => {
    assert.equal(equal('pragmatikosMisthos', '1300', 1300), true);
    assert.equal(equal('pragmatikosMisthos', '1301', 1300), false);
    assert.equal(equal('energos', 'false', false), true);
    assert.equal(equal('hmeromhnia_proslhpshs', '2026-10-01', new Date('2026-10-01')), true);
    assert.equal(equal('apo_ora_01_01', '08:01', '08:00'), false);
});
test('projection removes protected data, including internal pending snapshots', () => {
    const access = buildDefaultTabAccess({ read: true, update: true });
    access.apodoxes.read = false;
    const result = projectEmployee({ _id: 'id', pragmatikosMisthos: 1234, employee_pending_history: { id: 'pending', proposedRow: { pragmatikosMisthos: 1234 } } }, access);
    assert.equal(result.pragmatikosMisthos, undefined); assert.deepEqual(result.employee_pending_history, { id: 'pending', status: undefined });
});
test('protected omissions preserve values without becoming submitted history intent', () => {
    const access = buildDefaultTabAccess({ read: true, update: true }); access.apodoxes.update = false;
    const current = { pragmatikosMisthos: 1300, poso_symbashs_01: 44 };
    const req = { body: { formData: { pragmatikosMisthos: '1300', parathrhseis: 'allowed' } }, employeeTabPolicy: { access, current } };
    assert.equal(protectForm(req, current), true);
    const employee = { pragmatikosMisthos: 0, poso_symbashs_01: 0, poso_symbashs_02: 0, parathrhseis: 'allowed' }, history = { pragmatikosMisthos: 0 };
    preserveProtectedMappedFields(req, req.body.formData, employee, history);
    assert.equal(employee.pragmatikosMisthos, 1300); assert.equal(history.pragmatikosMisthos, 1300);
    assert.equal(employee.poso_symbashs_01, 44); assert.equal(Object.hasOwn(employee, 'poso_symbashs_02'), false);
    assert.equal(Object.hasOwn(req.body.formData, 'pragmatikosMisthos'), false);
    req.body.formData.pragmatikosMisthos = 9999; assert.equal(protectForm(req, current), false);
});
test('catalog plan adds only missing metadata, preserves existing flags and rejects collisions', () => {
    const plan = buildEmployeeTabCatalogPlan([]); assert.equal(plan.operations.length, 8); assert.equal(plan.userPrivilegeWrites, 0);
    assert.ok(plan.operations.every(op => Object.keys(op.updateOne.update).join() === '$setOnInsert'));
    assert.equal(buildEmployeeTabCatalogPlan(USER_PRIVILEGE_FORM_CATALOG_SEED).operations.length, 0);
    assert.throws(() => buildEmployeeTabCatalogPlan([{ form: 'Other', sidebarOrder: 7210 }]));
});

test('document URL map follows each owning tab, including when fixed details are denied', () => {
    const access = buildDefaultTabAccess({ read: true, update: true });
    const record = { bibliario_anhlikoy_path: 'allowed-minor-document',
        arxeio_nomimopoihtikon_eggrafon_path: 'private-residence-document',
        _pdfUrls: { 'allowed-minor-document': '/synthetic/minor.pdf', 'private-residence-document': '/synthetic/residence.pdf' } };
    access.allodapoi.read = false;
    assert.deepEqual(projectEmployee(record, access)._pdfUrls, { 'allowed-minor-document': '/synthetic/minor.pdf' });
    access.allodapoi.read = true; access.stathera.read = false;
    assert.deepEqual(projectEmployee(record, access)._pdfUrls, { 'private-residence-document': '/synthetic/residence.pdf' });
});
