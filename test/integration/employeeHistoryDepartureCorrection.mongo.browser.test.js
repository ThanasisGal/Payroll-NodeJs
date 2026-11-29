'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');
const { startApprovedProposalMongo, seedApprovedProposal, approvedProposalBody,
    startApprovedProposalHttp } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { seedLegacyFrozen } = require('../fixtures/employeeHistoryLegacyStructure');
const { createEmployeeHistoryApprovedProposalService: create } = require('../../server/services/ergazomenoi/employeeHistoryApprovedProposalService');
const X = require('../../server/services/ergazomenoi/employeeHistoryProposalXlsxService');
const E = require('../../server/services/ergazomenoi/employeeHistoryProposalEditorService');
const I = require('../../server/services/ergazomenoi/employeeHistoryProposalImportService');
const C = require('../../server/services/ergazomenoi/employeeHistoryAutomaticReconstructionContract');
const A = require('../../server/services/ergazomenoi/employeeHistoryAutomaticReconstructionApplyContract');
const Row = require('../../server/services/ergazomenoi/employeeHistoryRowApprovalService');
const binary = process.env.PAYROLL_APPROVED_PROPOSAL_TEST_MONGOD;
const date = value => new Date(value);
const approved = (proposal, preview) => ({ proposal, approval: { token: preview.approval.token, confirmed: true } });

test('Διόρθωση αποχώρησης: Editor/XLSX, εγκρίσεις και προστασίες σε απομονωμένη MongoDB', { skip: !binary, timeout: 180000 }, async t => {
    const db = await startApprovedProposalMongo(binary); t.after(db.close);
    let code = 8000;
    async function fixture({ missing = false, matching = false, active = false, clamp = false } = {}) {
        const f = await seedApprovedProposal(db, { employeeCode: String(++code) });
        const terminal = f.history.at(-1);
        await db.historyModel.collection.updateOne({ _id: terminal._id }, { $set: {
            [C.DEPARTURE]: missing || active ? null : date(matching || clamp ? '2026-03-31' : '2026-03-30'),
            [C.END]: date('2026-03-31') } });
        await db.employeeModel.collection.updateOne({ _id: f.employee._id }, { $set: {
            [C.DEPARTURE]: active ? null : date('2026-03-31'), [C.END]: date('2026-03-31'), energos: active,
            ...(clamp ? { employment_departure_restore: { departure: '2026-03-31', terminal_id: String(terminal._id),
                profile_id: String(terminal._id), employee_end_clamped: true, profile_end_clamped: true,
                employee_end_before: null, profile_end_before: null } } : {}) } });
        f.dependencies.logger = { info() {}, error() {}, warn() {} };
        f.history = [terminal, ...f.history.slice(0, -1)];
        return f;
    }
    async function submit(f, values = { [C.DEPARTURE]: '2026-03-31' }) {
        const proposal = await approvedProposalBody(f, { values }), service = create(f.dependencies);
        const before = await f.snapshot(), preview = await service.preview(f.req, proposal);
        assert.equal(await f.snapshot(), before, 'Η προεπισκόπηση δεν αποθηκεύει');
        const result = await service.apply(f.req, approved(proposal, preview));
        assert.equal(result.selectedCaseStatus, Row.STATUS);
        const reconciled = await service.reconcile(f.req, { proposal, token: preview.approval.token });
        assert.equal(reconciled.selectedCaseStatus, Row.STATUS);
        assert.equal(reconciled.reconciledReadOnly, true);
        return { proposal, service, preview, result, audit: await db.auditModel.findById(result.auditId).lean() };
    }
    await t.test('Λανθασμένη ιστορική ημερομηνία: χωριστή έκδοση, ΠΡΙΝ/ΜΕΤΑ και επαληθευμένη ολοκλήρωση', async () => {
        const f = await fixture(), physicalBefore = await db.historyModel.collection.findOne({ _id: f.history[0]._id }, { raw: true });
        const { preview, audit } = await submit(f);
        assert.deepEqual(preview.departureCorrection, { oldDeparture: '2026-03-30', newDeparture: '2026-03-31', missing: false });
        assert.equal(preview.rows[0].fieldId, C.DEPARTURE);
        assert.equal(preview.rows[0].before.toISOString().slice(0, 10), '2026-03-30');
        assert.equal(preview.rows[0].after.toISOString().slice(0, 10), '2026-03-31');
        assert.equal(audit.diagnostics.rowApproval.mode, 'CORRECTION_EDITION');
        assert.deepEqual(await db.historyModel.collection.findOne({ _id: f.history[0]._id }, { raw: true }), physicalBefore);
        assert.equal(audit.diagnostics.rowApproval.approvedContent[C.DEPARTURE].toISOString().slice(0, 10), '2026-03-31');
    });
    await t.test('Συμπλήρωση κενής ημερομηνίας με ήδη αποθηκευμένη αποχώρηση εργαζομένου', async () => {
        const { preview } = await submit(await fixture({ missing: true }));
        assert.equal(preview.departureCorrection.missing, true);
        assert.equal(preview.rows[0].before, null);
        const f = await fixture({ missing: true });
        const earlier = f.history[1];
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(await f.input(), f.catalogs, { selection: `UPDATE:${earlier._id}` });
        assert.equal(baseline.editableCells.some(entry => entry.canonicalField === C.DEPARTURE), false);
    });
    await t.test('Ειδικός σχεδιαστής αποχώρησης: ρητή έγκριση αποδεδειγμένης λήξης, καμία σιωπηρή ημερομηνία', async () => {
        const f = await fixture({ clamp: true }), before = await f.snapshot();
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-04-02' } });
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => error.reason === 'DEPARTURE_SEPARATE');
        assert.equal(await f.snapshot(), before);
        const { preview, audit } = await submit(f, { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02' });
        assert.deepEqual(preview.rows.map(row => row.fieldId).sort(), [C.DEPARTURE, C.END].sort());
        const employee = await db.employeeModel.findById(f.employee._id).lean();
        assert.equal(employee[C.DEPARTURE].toISOString().slice(0, 10), '2026-04-02');
        assert.equal(employee[C.END].toISOString().slice(0, 10), '2026-04-02');
        assert.equal(employee.energos, false);
        assert.equal(audit.diagnostics.departureCorrection.operation, 'HISTORY_DEPARTURE_DATE_CORRECTION');
    });
    await t.test('Αποχώρηση πριν από πρόσληψη: απόρριψη χωρίς εγγραφή', async () => {
        const f = await fixture(), before = await f.snapshot();
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2025-12-31' } });
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => error.reason === 'DATES');
        assert.equal(await f.snapshot(), before);
    });
    await t.test('Σύγκρουση με επόμενη πρόσληψη: απόρριψη χωρίς εγγραφή', async () => {
        const f = await fixture({ matching: true }), input = await f.input();
        const next = { ...input.completeHistoryRows[0], _id: new (require('mongoose').Types.ObjectId)(),
            [C.HIRE]: date('2026-04-01'), [C.START]: date('2026-04-01'), [C.END]: null,
            [C.DEPARTURE]: null, afora_proslhpsh: true, aa_eggrafhs: '0004' };
        await db.historyModel.collection.insertOne(next);
        const before = await f.snapshot(), proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-04-02' } });
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => error.blockedChecks?.includes('HIRE_OR_REHIRE_BETWEEN_DEPARTURES'));
        assert.equal(await f.snapshot(), before);
    });
    await t.test('Κενό ΜΕΤΑ: δεν διαγράφεται η υπάρχουσα ημερομηνία', async () => {
        const f = await fixture({ matching: true }), { preview, audit } = await submit(f, { [C.DEPARTURE]: '' });
        assert.equal(preview.rows.length, 0);
        assert.equal(Object.hasOwn(audit.diagnostics.explicitChanges, C.DEPARTURE), false);
        assert.equal(audit.diagnostics.actualAfter[C.DEPARTURE].toISOString().slice(0, 10), '2026-03-31');
    });
    await t.test('Ενεργός εργαζόμενος: απουσία επεξεργάσιμης αποχώρησης και απόρριψη πλαστού αιτήματος', async () => {
        const f = await fixture({ active: true }), input = await f.input();
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(input, f.catalogs, { selection: `UPDATE:${f.history[0]._id}` });
        assert.equal(baseline.editableCells.some(entry => entry.canonicalField === C.DEPARTURE), false);
        const before = await f.snapshot();
        assert.throws(() => require('../../server/services/ergazomenoi/employeeHistoryProposalDepartureService').prepare({ input,
            original: input.completeHistoryRows.at(-1), candidate: { ...input.completeHistoryRows.at(-1), [C.DEPARTURE]: date('2026-03-31') },
            patch: { [C.DEPARTURE]: date('2026-03-31') }, evidence: 'Νέα πραγματική αποχώρηση' }), /LIFECYCLE/);
        assert.equal(await f.snapshot(), before);
    });
    await t.test('Ελλιπές τεκμήριο και μη εξουσιοδοτημένος χρήστης: απόρριψη', async () => {
        const f = await fixture(), proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-03-31' } });
        const missing = await fixture({ missing: true });
        const noEvidence = await approvedProposalBody(missing, { values: { [C.DEPARTURE]: '2026-03-31', EVIDENCE: '' } });
        const before = await f.snapshot();
        await assert.rejects(create(missing.dependencies).preview(missing.req, noEvidence), error => error.reason === 'DEPARTURE_EVIDENCE');
        await db.userModel.collection.updateOne({ _id: f.actor }, { $set: { privileges: 'U' } });
        const deniedBefore = await f.snapshot();
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => error.statusCode === 403);
        assert.equal(await f.snapshot(), deniedBefore); assert.equal(before, deniedBefore);
        await submit(await fixture(), { [C.DEPARTURE]: '2026-03-31', EVIDENCE: '' });
    });
    await t.test('HR και Supervisor: ίδια ελεγχόμενη διαδρομή, με υποχρεωτικά δικαιώματα καρτελών', async () => {
        for (const role of ['HR', 'S']) {
            const f = await fixture();
            await db.userModel.collection.updateOne({ _id: f.actor }, { $set: { privileges: role } });
            const { result } = await submit(f);
            assert.equal(result.selectedCaseStatus, Row.STATUS);
        }
        const f = await fixture();
        await db.privilegeModel.collection.updateOne({ userId: String(f.actor), form: 'ErgazomenoiApodoxes' }, { $set: { 'privileges.update': false } });
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-03-31', nomimosMisthos: '2000' } });
        const before = await f.snapshot();
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => error.statusCode === 403);
        assert.equal(await f.snapshot(), before);
    });
    await t.test('Απαιτείται ρητή έγκριση και η μεταβολή μετά την προεπισκόπηση απορρίπτεται', async () => {
        const f = await fixture(), service = create(f.dependencies);
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-03-31', DECLARATION: '0' } });
        const preview = await service.preview(f.req, proposal), before = await f.snapshot();
        await assert.rejects(service.apply(f.req, approved(proposal, preview)), error => error.reason === 'APPROVAL_REQUIRED');
        assert.equal(await f.snapshot(), before);
        const actual = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-03-31' } });
        const signed = await service.preview(f.req, actual);
        await db.historyModel.collection.updateOne({ _id: f.history[0]._id }, { $set: { updatedAt: date('2026-04-01') } });
        const changed = await f.snapshot();
        await assert.rejects(service.apply(f.req, approved(actual, signed)), error => error.reason === 'STALE');
        assert.equal(await f.snapshot(), changed);
    });
    await t.test('Εξαρτώμενα αρχεία και οριστικοποιημένα αποτελέσματα διατηρούν το αρχικό BSON', async () => {
        const f = await fixture();
        const frozen = await seedLegacyFrozen(f, { finalized: true, from: '2026-03-01', to: '2026-03-31' });
        const rawFrozen = await frozen.raw();
        const controls = await db.periodControlModel.collection.find({ company_kod: f.scope.company_kod }).toArray();
        const rawControls = await Promise.all(controls.map(row => db.periodControlModel.collection.findOne({ _id: row._id }, { raw: true })));
        await submit(f);
        assert.deepEqual(await frozen.raw(), rawFrozen);
        assert.deepEqual(await Promise.all(controls.map(row => db.periodControlModel.collection.findOne({ _id: row._id }, { raw: true }))), rawControls);
    });
    await t.test('XLSX εξαγωγή/εισαγωγή: ημερομηνία, κλειδωμένο ΠΡΙΝ, ίδια εγκεκριμένη εφαρμογή', async () => {
        const f = await fixture(), input = await f.input(), selection = `UPDATE:${f.history[0]._id}`;
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(input, f.catalogs, { selection });
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-03-31' } });
        E.applyLocalCompletion(baseline, proposal.completion, f.req, f.catalogs);
        const entry = baseline.editableCells.find(entry => entry.canonicalField === C.DEPARTURE);
        const cell = baseline.workbook.getWorksheet(entry.sheet).getCell(entry.cell);
        assert.equal(cell.dataValidation.type, 'date'); assert.equal(cell.numFmt, 'dd/mm/yyyy');
        assert.notEqual(cell.worksheet.getCell(`B${cell.row}`).protection?.locked, false);
        const before = await f.snapshot();
        const imported = await I.previewEmployeeHistoryProposalImport({ buffer: await X.serializeEmployeeHistoryProposalWorkbook(baseline.workbook), input, catalogs: f.catalogs, req: f.req });
        assert.equal(imported.editorValues.values.find(item => item.fieldId === C.DEPARTURE).value, '2026-03-31');
        assert.equal(await f.snapshot(), before);
        await submit(f, { [C.DEPARTURE]: imported.editorValues.values.find(item => item.fieldId === C.DEPARTURE).value });
    });
    await t.test('XLSX με ρητή διόρθωση αποδεδειγμένης λήξης: ίδιοι κανόνες με τον Editor', async () => {
        const f = await fixture({ clamp: true }), input = await f.input(), selection = `UPDATE:${f.history[0]._id}`;
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(input, f.catalogs, { selection });
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02' } });
        E.applyLocalCompletion(baseline, proposal.completion, f.req, f.catalogs);
        const imported = await I.previewEmployeeHistoryProposalImport({ buffer: await X.serializeEmployeeHistoryProposalWorkbook(baseline.workbook), input, catalogs: f.catalogs, req: f.req });
        const values = Object.fromEntries(imported.editorValues.values.filter(item => [C.DEPARTURE, C.END].includes(item.fieldId)).map(item => [item.fieldId, item.value]));
        assert.deepEqual(values, { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02' });
        const { result } = await submit(f, values);
        assert.equal(result.selectedCaseStatus, Row.STATUS);
    });
    await t.test('Chromium: πραγματικό πεδίο ημερομηνίας, προσαρμογή πλάτους και πλήρης διαδρομή έως Reconcile', async () => {
        const f = await fixture(), service = create(f.dependencies), http = await startApprovedProposalHttp(f, service);
        const browser = await chromium.launch({ headless: true });
        const folder = await fs.mkdtemp('/tmp/payroll-departure-chromium-');
        try {
            const page = await browser.newPage(); const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.route('**/*', route => new URL(route.request().url()).origin === http.origin ? route.continue() : route.abort());
            await page.goto(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-editor?selection=UPDATE:${f.history[0]._id}`);
            const field = page.locator(`[data-field-id="${C.DEPARTURE}"]`);
            assert.equal(await field.getAttribute('type'), 'date');
            const row = field.locator('xpath=ancestor::tr');
            assert.match(await row.locator('.proposal-before').textContent(), /30\/03\/2026/);
            assert.equal(await row.locator('.proposal-before input').count(), 0);
            await field.fill('2026-03-31');
            for (const [width, height] of [[1440, 900], [900, 700], [480, 700], [900, 450]]) for (const sidebar of [false, true]) {
                await page.setViewportSize({ width, height });
                await page.locator('.proposal-page').evaluate((node, sidebar) => { node.style.width = sidebar ? 'calc(100% - 160px)' : ''; node.style.marginLeft = sidebar ? '160px' : ''; }, sidebar);
                await field.scrollIntoViewIfNeeded();
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
                assert.ok(await field.evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 13.6));
                await page.screenshot({ path: `${folder}/${width}x${height}-${sidebar}.png` });
            }
            await page.setViewportSize({ width: 1440, height: 900 });
            await page.locator('.proposal-page').evaluate(node => { node.style.width = ''; node.style.marginLeft = ''; });
            await page.locator('[data-field-id="EVIDENCE"]').fill('Συνθετικό τεκμήριο παλαιάς αποχώρησης');
            await page.locator('[data-field-id="DECLARATION"]').selectOption({ label: 'Ναι' });
            const previewResponse = page.waitForResponse(response => response.url().endsWith('/history-proposal-apply-preview'));
            await page.locator('#previewProposalApply').click();
            const response = await previewResponse, preview = await response.json();
            assert.equal(response.status(), 200, JSON.stringify(preview));
            assert.equal(preview.rows[0].fieldId, C.DEPARTURE);
            assert.match(await page.locator('#proposalApplyPreview').textContent(), /2026-03-30/);
            assert.match(await page.locator('#proposalApplyPreview').textContent(), /2026-03-31/);
            const proposal = response.request().postDataJSON();
            const appliedResponse = page.waitForResponse(response => response.url().endsWith('/history-proposal-apply'));
            await page.locator('#approveProposalApply').click();
            const applied = await (await appliedResponse).json();
            assert.equal(applied.selectedCaseStatus, Row.STATUS, JSON.stringify(applied));
            const reconciledResponse = await page.request.post(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-apply-reconcile`, {
                data: { proposal, token: preview.approval.token }, headers: { 'X-CSRF-Token': 'synthetic-approved-csrf' } });
            assert.equal(reconciledResponse.status(), 200);
            assert.equal((await reconciledResponse.json()).selectedCaseStatus, Row.STATUS);
            assert.deepEqual(errors, []);
            console.log(`Στοχευμένες εικόνες Chromium: ${folder}`);
        } finally { await browser.close(); await http.close(); }
    });
    assert.equal(require('mongoose').connection.readyState, 0);
});
