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

test('Ενεργό Ιστορικό μετά τη διαγραφή: κοινή προεπισκόπηση, εφαρμογή και επανέλεγχος', { skip: !binary, timeout: 180000 }, async t => {
    const db = await startApprovedProposalMongo(binary); t.after(db.close);
    const Archive = require('../../server/services/ergazomenoi/employeeHistoryArchiveService');
    const State = require('../../server/services/ergazomenoi/employeeHistoryArchiveStateService');
    const Read = require('../../server/services/ergazomenoi/employeeHistoryProposalReadService');
    const Maintenance = require('../../server/services/ergazomenoi/employeeHistoryMaintenanceApprovalService');
    let sequence = 9000;
    async function fixture({ deleted = true } = {}) {
        const f = await seedApprovedProposal(db, { employeeCode: String(++sequence) });
        const selected = f.history.at(-1);
        await db.historyModel.collection.updateOne({ _id: selected._id }, { $set: {
            [C.DEPARTURE]: null, [C.END]: null } });
        await db.employeeModel.collection.updateOne({ _id: f.employee._id }, { $set: {
            [C.DEPARTURE]: date('2026-03-31'), [C.END]: date('2026-03-31'), energos: false } });
        const source = await db.historyModel.collection.findOne({ _id: selected._id });
        const other = { ...source, _id: new (require('mongoose').Types.ObjectId)(), aa_eggrafhs: '0004',
            hmeres_ergasias_ebdomadas: 3, ores_ergasias_ebdomadas: 24, pragmatikosMisthos: 1234 };
        await db.historyModel.collection.insertOne(other);
        const read = f.input;
        f.input = async () => Maintenance.loadMaintenanceApprovalInput(await read(), db.auditModel);
        if (deleted) await Archive.createEmployeeHistoryArchiveService(db).archive(f.req, {
            ...Archive.descriptor(f.req, await f.input(), other), confirmed: true });
        f.history = [selected, ...f.history.slice(0, -1), other];
        f.dependencies.logger = { info() {}, error() {}, warn() {} };
        return { ...f, other };
    }
    const values = { [C.DEPARTURE]: '2026-03-31', [C.END]: '2026-03-31',
        nomimosMisthos: '1456', evelikth_proselefsh: '10' };
    await t.test('Και τα 13 είδη συμπλήρωσης μαζί: αποχώρηση, ΕΩΣ, απασχόληση, διάλειμμα και λοιποί όροι', async () => {
        const f = await fixture(), service = create(f.dependencies);
        const completion = { [C.DEPARTURE]: '2026-03-31', [C.END]: '2026-03-31',
            pososto_prosayxhshs_6hs_hmeras: 0, typos_apasxolhshs: '0', typos_ebdomadas: '5HMERH',
            eidikh_kathgoria_ergazomenoy: '0001', afora_egkekrimenh_rythmish_ergasias: false,
            dialleima_se_lepta: 0, dialleima_entos_ektos_orarioy: false, synexes_diakekomeno: false,
            typos_orarioy: false, evelikth_proselefsh: 10, symbatikes_ores_ergasias: 40 };
        await db.historyModel.collection.updateOne({ _id: f.history[0]._id }, {
            $set: Object.fromEntries(Object.keys(completion).map(field => [field, null])) });
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(await f.input(), f.catalogs, { selection: `UPDATE:${f.history[0]._id}` });
        const controls = E.editorModel(baseline, f.catalogs).rows.filter(row => row.control).map(row => row.control);
        const entries = Object.fromEntries(Object.entries(completion).map(([field, value]) => {
            const control = controls.find(control => control.fieldId === field);
            assert.ok(control, field);
            if (!control.options.length) return [field, String(value)];
            const index = control.options.findIndex(option => A.equal(option.rawValue, value));
            assert.notEqual(index, -1, field);
            return [field, String(index)];
        }));
        const proposal = await approvedProposalBody(f, { values: entries }), before = await f.snapshot();
        const preview = await service.preview(f.req, proposal);
        assert.equal(await f.snapshot(), before);
        assert.deepEqual(preview.rows.map(row => row.fieldId).sort(), Object.keys(completion).sort());
        const applied = await service.apply(f.req, approved(proposal, preview));
        assert.equal(applied.selectedCaseStatus, Row.STATUS);
        const audit = await db.auditModel.findById(applied.auditId).lean();
        assert.deepEqual(audit.diagnostics.approvedFields.sort(), Object.keys(completion).sort());
        assert.equal((await service.reconcile(f.req, { proposal, token: preview.approval.token })).selectedCaseStatus, Row.STATUS);
        assert.equal(Read.proposalHistoryState(await f.input()).historyRows.some(row => String(row._id) === String(f.other._id)), false);
    });
    await t.test('Διαφορετικές ημέρες, ώρες και αποδοχές διαγραμμένης εγγραφής δεν εμποδίζουν την ενεργή', async () => {
        const f = await fixture(), input = await f.input();
        assert.equal(State.archivedIds(input).has(String(f.other._id)), true);
        assert.equal(Read.proposalHistoryState(input).historyRows.some(r => String(r._id) === String(f.other._id)), false);
        const original = await db.historyModel.collection.findOne({ _id: f.other._id }, { raw: true });
        const proposal = await approvedProposalBody(f, { values }), service = create(f.dependencies), before = await f.snapshot();
        const preview = await service.preview(f.req, proposal);
        assert.equal(await f.snapshot(), before);
        assert.deepEqual(preview.rows.map(r => r.fieldId).sort(), Object.keys(values).sort());
        const applied = await service.apply(f.req, approved(proposal, preview));
        assert.equal(applied.selectedCaseStatus, Row.STATUS);
        const reconciled = await service.reconcile(f.req, { proposal, token: preview.approval.token });
        assert.equal(reconciled.selectedCaseStatus, Row.STATUS);
        assert.deepEqual(await db.historyModel.collection.findOne({ _id: f.other._id }, { raw: true }), original);
        assert.equal(Read.proposalHistoryState(await f.input()).historyRows.some(r => String(r._id) === String(f.other._id)), false);
    });
    await t.test('Χωρίς διαγραφή οι ίδιες διαφορετικές εγγραφές παραμένουν πραγματική σύγκρουση', async () => {
        const f = await fixture({ deleted: false }), proposal = await approvedProposalBody(f, { values }), before = await f.snapshot();
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), e => e.blockedChecks?.includes('CONFLICTING_PROFILE_EVENTS'));
        assert.equal(await f.snapshot(), before);
    });
    await t.test('XLSX, μία έγκριση/συναλλαγή, οριστικοποιημένες αναφορές και επόμενη διόρθωση χωρίς επαναφορά της διαγραμμένης', async () => {
        const f = await fixture();
        const frozen = await seedLegacyFrozen(f, { historyIndex: 3, finalized: true, from: '2026-03-01', to: '2026-03-31' });
        const frozenBefore = await frozen.raw();
        const originals = await db.historyModel.collection.find(f.scope).sort({ _id: 1 }).toArray();
        const priorAudits = await db.auditModel.collection.find({ 'employeeScope.employee_id': f.employee._id }).toArray();
        const input = await f.input(), baseline = await X.buildEmployeeHistoryProposalWorkbook(input, f.catalogs, { selection: `UPDATE:${f.history[0]._id}` });
        const proposal = await approvedProposalBody(f, { values });
        E.applyLocalCompletion(baseline, proposal.completion, f.req, f.catalogs);
        const imported = await I.previewEmployeeHistoryProposalImport({ buffer: await X.serializeEmployeeHistoryProposalWorkbook(baseline.workbook), input, catalogs: f.catalogs, req: f.req });
        assert.equal(imported.success, true);
        assert.equal(baseline.workbook.getWorksheet('Αρχικό Ιστορικό').getSheetValues().some(r => r?.includes(String(f.other._id))), false);
        const commands = [], monitor = e => commands.push(e);
        db.connection.getClient().on('commandStarted', monitor);
        const service = create(f.dependencies), preview = await service.preview(f.req, proposal);
        const applied = await service.apply(f.req, approved(proposal, preview));
        db.connection.getClient().off('commandStarted', monitor);
        const audit = await db.auditModel.findById(applied.auditId).lean();
        assert.deepEqual(audit.diagnostics.approvedFields.sort(), Object.keys(values).sort());
        const insert = commands.find(e => e.commandName === 'insert' && e.command.insert === db.auditModel.collection.name);
        assert.ok(insert);
        assert.equal(commands.filter(e => e.commandName === 'commitTransaction' && A.equal(e.command.lsid, insert.command.lsid) &&
            String(e.command.txnNumber) === String(insert.command.txnNumber)).length, 1);
        assert.equal((await service.reconcile(f.req, { proposal, token: preview.approval.token })).selectedCaseStatus, Row.STATUS);
        const after = await f.snapshot();
        await service.apply(f.req, approved(proposal, preview)); assert.equal(await f.snapshot(), after);
        const next = await approvedProposalBody(f, { values: { nomimosMisthos: '1501' } });
        const second = await service.preview(f.req, next);
        await service.apply(f.req, approved(next, second));
        assert.equal((await service.reconcile(f.req, { proposal: next, token: second.approval.token })).selectedCaseStatus, Row.STATUS);
        assert.equal(Read.proposalHistoryState(await f.input()).historyRows.some(r => String(r._id) === String(f.other._id)), false);
        assert.deepEqual(await frozen.raw(), frozenBefore);
        assert.deepEqual(await db.historyModel.collection.find(f.scope).sort({ _id: 1 }).toArray(), originals);
        for (const row of priorAudits) assert.deepEqual(await db.auditModel.collection.findOne({ _id: row._id }), row);
    });
    await t.test('Αποτυχία μετά την πραγματική εγγραφή Audit ακυρώνει όλες τις συνδυασμένες διορθώσεις', async () => {
        const f = await fixture(), proposal = await approvedProposalBody(f, { values });
        let inserted = false;
        const auditModel = new Proxy(db.auditModel, { get(target, key) {
            if (key === 'create') return async (...args) => { await target.create(...args); inserted = true; throw Error('SYNTHETIC_ROLLBACK'); };
            const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
        } });
        const service = create({ ...f.dependencies, auditModel }), preview = await service.preview(f.req, proposal), before = await f.snapshot();
        await assert.rejects(service.apply(f.req, approved(proposal, preview)), /SYNTHETIC_ROLLBACK/);
        assert.equal(inserted, true); assert.equal(await f.snapshot(), before);
    });
    await t.test('Πολλαπλές παλιές διαγραφές λειτουργούν με ακριβές φυσικό ID, χωρίς νέα σήμανση ή αλλαγή αρίθμησης', async () => {
        const f = await fixture(), source = await db.historyModel.collection.findOne({ _id: f.other._id });
        const extra = { ...source, _id: new (require('mongoose').Types.ObjectId)(), aa_eggrafhs: '0098', nomimosMisthos: 999 };
        await db.historyModel.collection.insertOne(extra);
        await Archive.createEmployeeHistoryArchiveService(db).archive(f.req, { ...Archive.descriptor(f.req, await f.input(), extra), confirmed: true });
        const input = await f.input(), active = Read.proposalHistoryState(input).historyRows;
        assert.equal(State.archivedIds(input).size, 2);
        assert.equal(active.length, 3);
        assert.ok(!active.some(r => [String(extra._id), String(f.other._id)].includes(String(r._id))));
        const proposal = await approvedProposalBody(f, { values }), service = create(f.dependencies);
        await service.apply(f.req, approved(proposal, await service.preview(f.req, proposal)));
        assert.equal((await f.input()).completeHistoryRows.length, 5);
    });
    await t.test('Μη επαληθευμένη ή ξένη διαγραφή δεν εξαιρεί ενεργή εγγραφή', async () => {
        const f = await fixture(), input = await f.input();
        for (const change of [a => a.employeeScope.team = 'OTHER', a => a.employeeScope.company_kod = 'other-company',
            a => a.employeeScope.employee_id = new (require('mongoose').Types.ObjectId)(),
            a => a.diagnostics.targetHistoryId = '0004', a => a.diagnostics.originalRowHash = 'invalid',
            a => a.diagnostics.outcome = 'PENDING']) {
            const forged = require('mongoose').mongo.BSON.deserialize(require('mongoose').mongo.BSON.serialize(input));
            change(forged.archiveAudits[0]);
            assert.ok(Read.proposalHistoryState(forged).historyRows.some(r => String(r._id) === String(f.other._id)));
        }
    });
    await t.test('Νέα διαγραφή μετά την προεπισκόπηση ακυρώνει την παλιά έγκριση και το παλιό XLSX', async () => {
        const f = await fixture(), service = create(f.dependencies), proposal = await approvedProposalBody(f, { values });
        const preview = await service.preview(f.req, proposal);
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(await f.input(), f.catalogs, { selection: proposal.selection });
        E.applyLocalCompletion(baseline, proposal.completion, f.req, f.catalogs);
        const buffer = await X.serializeEmployeeHistoryProposalWorkbook(baseline.workbook);
        const earlier = (await f.input()).completeHistoryRows.find(r => r.aa_eggrafhs === '0001');
        await Archive.createEmployeeHistoryArchiveService(db).archive(f.req, { ...Archive.descriptor(f.req, await f.input(), earlier), confirmed: true });
        const before = await f.snapshot();
        await assert.rejects(service.apply(f.req, approved(proposal, preview)), e => e.reason === 'STALE');
        await assert.rejects(I.previewEmployeeHistoryProposalImport({ buffer, input: await f.input(), catalogs: f.catalogs, req: f.req }), e => e.importReason === 'STALE');
        assert.equal(await f.snapshot(), before);
    });
    await t.test('Η διαγραφή πραγματικής περιόδου αφήνει ορατό κενό κάλυψης, χωρίς επινόηση όρων ή ψευδές CLEAN', async () => {
        const f = await fixture(), input = await f.input(), selected = input.completeHistoryRows.find(r => String(r._id) === String(f.history[0]._id));
        await Archive.createEmployeeHistoryArchiveService(db).archive(f.req, { ...Archive.descriptor(f.req, input, selected), confirmed: true });
        const final = await f.input(), historyRows = Read.proposalHistoryState(final).historyRows;
        const checked = require('../../server/services/ergazomenoi/employeeHistorySaveValidationService').inspectEmployeeHistorySave({
            scope: f.scope, currentEmployee: final.currentEmployee, historyRows, approvedHistoryInput: final, includeIssueDetails: true });
        assert.notEqual(checked.status, 'CLEAN'); assert.notEqual(checked.status, 'MANAGEMENT_RESOLVED');
        assert.ok(checked.verification.coverageGaps.length);
        assert.deepEqual(historyRows.map(r => String(r._id)).sort(), f.history.slice(1, 3).map(r => String(r._id)).sort());
    });
});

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
    await t.test('Συγκρουόμενοι ενεργοί όροι: ακριβείς εγγραφές/πεδία και διατήρηση όλων των συμπληρώσεων', async () => {
        const f = await fixture({ missing: true });
        const terminal = await db.historyModel.collection.findOne({ _id: f.history[0]._id });
        const other = { ...terminal, _id: new (require('mongoose').Types.ObjectId)(), aa_eggrafhs: '0004',
            hmeres_ergasias_ebdomadas: 3, ores_ergasias_ebdomadas: 24, pragmatikosMisthos: 1234 };
        await db.historyModel.collection.insertOne(other);
        const read = f.input;
        f.input = async () => require('../../server/services/ergazomenoi/employeeHistoryMaintenanceApprovalService')
            .loadMaintenanceApprovalInput(await read(), db.auditModel);
        const values = { [C.DEPARTURE]: '2026-03-31', nomimosMisthos: '1456', evelikth_proselefsh: '10' };
        const proposal = await approvedProposalBody(f, { values }), before = await f.snapshot(), filled = A.stringify(proposal);
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => {
            assert.equal(error.reason, 'DEPARTURE_PROTECTED', JSON.stringify({ reason: error.reason, problems: error.problems, guidance: error.departureGuidance }));
            assert.deepEqual(error.blockedChecks, ['CONFLICTING_PROFILE_EVENTS']);
            const { sendFailure } = require('../../server/controllers/ergazomenoi/employeeHistoryApprovedProposalController');
            let response; const res = { set() { return this; }, status() { return this; }, json(body) { response = body; } };
            sendFailure(res, error, 'preview');
            assert.match(response.message, /0003.*0004/);
            assert.match(response.message, /Εβδομαδιαίες Ώρες Εργασίας|Ώρες Εργασίας Εβδομάδας/);
            assert.match(response.message, /Πραγματικός Μισθός/);
            assert.doesNotMatch(response.message, /αρχειοθετημένη|διαγραμμένη/);
            assert.doesNotMatch(response.message, /ειδική διαδικασία αποχώρησης/);
            assert.equal(response.saved, false);
            assert.match(response.message, /1\. .*\n2\. /);
            return true;
        });
        assert.equal(await f.snapshot(), before); assert.equal(A.stringify(proposal), filled);
        const sample = await xlsx(f, values);
        await assert.rejects(I.previewEmployeeHistoryProposalImport({ buffer: sample.buffer, input: sample.input, catalogs: f.catalogs, req: f.req }), error => {
            assert.deepEqual(error.blockedChecks, ['CONFLICTING_PROFILE_EVENTS']);
            assert.equal(error.departureGuidance.type, 'PROFILE_CONFLICT');
            return true;
        });
        const http = await startApprovedProposalHttp(f, create(f.dependencies), { csrf: true });
        const browser = await chromium.launch({ headless: true });
        try {
            const page = await browser.newPage();
            await page.route('**/*', route => new URL(route.request().url()).origin === http.origin ? route.continue() : route.abort());
            await page.goto(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-editor?selection=UPDATE:${f.history[0]._id}`);
            for (const [name, value] of Object.entries({ ...values, EVIDENCE: 'Συνθετική αιτιολογία' }))
                await page.locator(`[data-field-id="${name}"]`).fill(value);
            const inputs = () => page.locator('[data-edit-index]').evaluateAll(nodes => nodes.map(node => [node.dataset.editIndex, node.value]));
            const filledInputs = await inputs();
            const response = page.waitForResponse(r => r.url().endsWith('/history-proposal-apply-preview'));
            await page.locator('#previewProposalApply').click();
            assert.match((await (await response).json()).message, /0003.*0004/);
            for (const [width, height] of [[1440, 900], [900, 450], [480, 700]]) for (const sidebar of [false, true]) {
                await page.setViewportSize({ width, height });
                await page.evaluate(open => document.querySelector('.proposal-page').style.width = open ? 'calc(100% - 230px)' : '', sidebar);
                assert.deepEqual(await inputs(), filledInputs);
                assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
            }
        } finally { await browser.close(); await http.close(); }
        assert.equal(await f.snapshot(), before);
    });
    await t.test('Κενό ΕΩΣ σε ήδη κλεισμένη σχέση: ακριβής ημερομηνία από τον αυστηρό έλεγχο, χωρίς αυτόματη συμπλήρωση', async () => {
        const f = await fixture({ missing: true });
        await db.historyModel.collection.updateOne({ _id: f.history[0]._id }, { $set: { [C.END]: null } });
        const values = { [C.DEPARTURE]: '2026-03-31', nomimosMisthos: '1456' };
        const proposal = await approvedProposalBody(f, { values }), before = await f.snapshot();
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => {
            assert.equal(error.departureGuidance.type, 'END_REQUIRED');
            assert.equal(error.departureGuidance.requiredDate, '2026-03-31');
            assert.match(require('../../server/services/ergazomenoi/employeeHistoryProposalDepartureGuidance').presentation(error), /στήλη ΜΕΤΑ με 31\/03\/2026/);
            return true;
        });
        assert.equal(await f.snapshot(), before);
        const sample = await xlsx(f, values);
        await assert.rejects(I.previewEmployeeHistoryProposalImport({ buffer: sample.buffer, input: sample.input, catalogs: f.catalogs, req: f.req }), error => {
            assert.equal(error.departureGuidance.type, 'END_REQUIRED');
            assert.equal(error.departureGuidance.requiredDate, '2026-03-31');
            return true;
        });
        const { preview } = await submit(f, { ...values, [C.END]: '2026-03-31' });
        assert.deepEqual(preview.rows.map(r => r.fieldId).sort(), [C.DEPARTURE, C.END, 'nomimosMisthos'].sort());
    });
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
    const commandLog = [];
    db.connection.getClient().on('commandStarted', event => commandLog.push(event));
    async function allData() {
        const collections = await db.connection.db.collections(), state = {};
        for (const collection of collections) state[collection.collectionName] =
            (await collection.find({}).sort({ _id: 1 }).toArray()).map(row => require('mongoose').mongo.BSON.serialize(row).toString('base64'));
        return A.stringify(state);
    }
    async function xlsx(f, values) {
        const input = await f.input(), selection = `UPDATE:${f.history[0]._id}`;
        const baseline = await X.buildEmployeeHistoryProposalWorkbook(input, f.catalogs, { selection });
        const proposal = await approvedProposalBody(f, { values });
        E.applyLocalCompletion(baseline, proposal.completion, f.req, f.catalogs);
        return { baseline, proposal, input, buffer: await X.serializeEmployeeHistoryProposalWorkbook(baseline.workbook) };
    }
    for (const scenario of [
        { name: 'Α. αποχώρηση μόνο', values: { [C.DEPARTURE]: '2026-03-31' } },
        { name: 'Β. αποχώρηση και ΕΩΣ', clamp: true, values: { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02' } },
        { name: 'Γ. αποχώρηση και άλλες έγκυρες διορθώσεις', values: { [C.DEPARTURE]: '2026-03-31', nomimosMisthos: '1456,78', evelikth_proselefsh: '10' } },
        { name: 'Δ. αποχώρηση, ΕΩΣ και πολλές έγκυρες διορθώσεις', clamp: true, values: { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02',
            nomimosMisthos: '1456,78', pragmatikosMisthos: '1555', evelikth_proselefsh: '10', ores_ergasias_ebdomadas: '35', mo_oron_hmerhsias_ergasias: '7' } }
    ]) await t.test(`Ενιαία διόρθωση ${scenario.name}: μία υπογραφή, ένα επιχειρησιακό commit και κοινό audit`, async () => {
        const f = await fixture({ clamp: scenario.clamp });
        const originals = await db.historyModel.collection.find(f.scope).sort({ _id: 1 }).toArray();
        const originalCurrent = await db.employeeModel.collection.findOne({ _id: f.employee._id });
        const start = commandLog.length, { proposal, preview, result, service, audit } = await submit(f, scenario.values);
        const expectedFields = Object.keys(scenario.values).sort();
        assert.deepEqual(preview.rows.map(row => row.fieldId).sort(), expectedFields);
        assert.deepEqual(audit.diagnostics.approvedFields.sort(), expectedFields);
        assert.equal(audit.diagnostics.departureCorrection.candidateFingerprint, A.hash(audit.diagnostics.rowApproval.approvedContent));
        assert.deepEqual(Object.keys(audit.diagnostics.departureCorrection.temporalPatch).sort(), expectedFields.filter(field => [C.DEPARTURE, C.END].includes(field)));
        const payload = require('../../server/services/ergazomenoi/employeeHistoryApprovedProposalContract').verify(preview.approval.token, f.dependencies.approvalSecret);
        assert.equal(payload.requestHash, A.hash(proposal)); assert.equal(payload.approved, true);
        for (const row of preview.rows) assert.deepEqual(audit.diagnostics.rowApproval.approvedContent[row.fieldId], row.after);
        assert.deepEqual(await db.historyModel.collection.find(f.scope).sort({ _id: 1 }).toArray(), originals);
        const current = await db.employeeModel.collection.findOne({ _id: f.employee._id });
        for (const field of expectedFields.filter(field => ![C.DEPARTURE, C.END].includes(field)))
            assert.deepEqual(current[field], originalCurrent[field], 'Οι διορθώσεις Ιστορικού δεν αλλάζουν σιωπηρά τα Σταθερά Στοιχεία');
        const events = commandLog.slice(start), inserted = events.find(event => event.commandName === 'insert' &&
            event.command.insert === db.auditModel.collection.name && String(event.command.documents[0]._id) === result.auditId);
        assert.ok(inserted); assert.equal(inserted.command.autocommit, false);
        const transaction = event => A.equal(event.command.lsid, inserted.command.lsid) && String(event.command.txnNumber) === String(inserted.command.txnNumber);
        assert.equal(events.filter(event => transaction(event) && event.commandName === 'commitTransaction').length, 1);
        if (scenario.clamp) assert.ok(events.some(event => transaction(event) && event.commandName === 'update' &&
            event.command.update === db.employeeModel.collection.name && event.command.updates.some(update => update.u.$set?.[C.DEPARTURE])));
        const committed = await allData();
        await service.apply(f.req, approved(proposal, preview));
        assert.equal(await allData(), committed, 'Η επανάληψη της ίδιας έγκρισης δεν ξαναγράφει διορθώσεις');
        assert.equal(await db.auditModel.countDocuments({ 'employeeScope.employee_id': f.employee._id }), 1);
    });
    await t.test('Ε. μη έγκυρο πεδίο ή ασύμβατες ώρες: πλήρης απόρριψη Editor και XLSX', async () => {
        for (const invalid of [{ nomimosMisthos: '-2' }, { ores_ergasias_ebdomadas: '33', mo_oron_hmerhsias_ergasias: '8' }]) {
            const f = await fixture(), values = { [C.DEPARTURE]: '2026-03-31', nomimosMisthos: '1456', ...invalid };
            const proposal = await approvedProposalBody(f, { values }), before = await allData();
            await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => ['VALUE', 'INCOMPLETE'].includes(error.reason));
            assert.equal(await allData(), before);
            if (!Object.hasOwn(invalid, 'nomimosMisthos')) {
                const sample = await xlsx(f, values);
                await assert.rejects(I.previewEmployeeHistoryProposalImport({ buffer: sample.buffer, input: sample.input, catalogs: f.catalogs, req: f.req }),
                    error => error.importReason === 'WORK_TERMS' && error.problems.some(problem => problem.check === 'WEEKLY_HOURS_PRODUCT_MISMATCH'));
                assert.equal(await allData(), before);
            }
        }
    });
    await t.test('ΣΤ/Ζ. ελλείπον ΕΩΣ ή αιτιολογία: σαφές μήνυμα και αμετάβλητες συμπληρώσεις', async () => {
        for (const [options, values, required] of [
            [{ clamp: true }, { [C.DEPARTURE]: '2026-04-02', nomimosMisthos: '1456' }, /Ημ\/νία Ισχύος Όρων Εργασίας Έως.*στήλη ΜΕΤΑ με 02\/04\/2026/],
            [{ missing: true }, { [C.DEPARTURE]: '2026-03-31', nomimosMisthos: '1456', EVIDENCE: '' }, /Αιτιολογία μεταβολών.*τέλος του πίνακα/]
        ]) {
            const f = await fixture(options), proposal = await approvedProposalBody(f, { values });
            const before = await allData(), completions = A.stringify(proposal);
            await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => {
                const message = require('../../server/services/ergazomenoi/employeeHistoryProposalDepartureGuidance').presentation(error);
                assert.match(message, required); assert.match(message, /Δεν αποθηκεύτηκε καμία αλλαγή/);
                assert.doesNotMatch(message, /χωριστά από|Αφήστε κενά τα ΜΕΤΑ/); return true;
            });
            const sample = await xlsx(f, values);
            await assert.rejects(I.previewEmployeeHistoryProposalImport({ buffer: sample.buffer, input: sample.input, catalogs: f.catalogs, req: f.req }), error => {
                let response; const res = { set() { return this; }, status() { return this; }, json(body) { response = body; } };
                I.sendImportFailure(res, error); assert.match(response.message, required);
                assert.match(response.message, /Επιλέξτε αρχείο/); return true;
            });
            assert.equal(A.stringify(proposal), completions); assert.equal(await allData(), before);
        }
    });
    await t.test('Η. σύγκρουση επαναπρόσληψης και άλλη έγκυρη διόρθωση: καμία εγγραφή', async () => {
        const f = await fixture({ matching: true }), input = await f.input();
        const next = { ...input.completeHistoryRows.at(-1), _id: new (require('mongoose').Types.ObjectId)(), aa_eggrafhs: '0004',
            [C.HIRE]: date('2026-04-01'), [C.START]: date('2026-04-01'), [C.END]: null, [C.DEPARTURE]: null, afora_proslhpsh: true };
        await db.historyModel.collection.insertOne(next);
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-04-02', nomimosMisthos: '1456' } }), before = await allData();
        await assert.rejects(create(f.dependencies).preview(f.req, proposal), error => error.blockedChecks?.includes('HIRE_OR_REHIRE_BETWEEN_DEPARTURES'));
        assert.equal(await allData(), before);
    });
    await t.test('Θ. τεχνητή αποτυχία μετά την εγγραφή του πλήρους audit: πραγματικό rollback όλων των συλλογών', async () => {
        const f = await fixture({ clamp: true }), proposal = await approvedProposalBody(f, { values: {
            [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02', nomimosMisthos: '1456', pragmatikosMisthos: '1555' } });
        let injected = false;
        const auditModel = new Proxy(db.auditModel, { get(target, key) {
            if (key === 'create') return async (...args) => {
                await target.create(...args); injected = true;
                throw require('../../server/services/ergazomenoi/employeeHistoryApprovedProposalContract').failure('AUDIT_FAILED');
            };
            const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
        } });
        const service = create({ ...f.dependencies, auditModel }), preview = await service.preview(f.req, proposal);
        const before = await allData(), start = commandLog.length;
        await assert.rejects(service.apply(f.req, approved(proposal, preview)), error => error.reason === 'AUDIT_FAILED');
        assert.equal(injected, true); assert.equal(await allData(), before);
        const events = commandLog.slice(start);
        assert.ok(events.some(event => event.commandName === 'update' && event.command.update === db.employeeModel.collection.name &&
            event.command.updates.some(update => update.u.$set?.[C.DEPARTURE])));
        assert.ok(events.some(event => event.commandName === 'abortTransaction'));
        assert.equal(events.some(event => event.commandName === 'commitTransaction'), false);
    });
    await t.test('Ι. αλλαγή δεδομένων ή αιτήματος μετά την έγκριση: ασφαλής απόρριψη όλων', async () => {
        const f = await fixture({ clamp: true }), service = create(f.dependencies);
        const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02', nomimosMisthos: '1456' } });
        const preview = await service.preview(f.req, proposal), edited = structuredClone(proposal);
        edited.completion.changes[2].value = '1555';
        const before = await allData();
        await assert.rejects(service.apply(f.req, approved(edited, preview)), error => error.reason === 'APPROVAL');
        assert.equal(await allData(), before);
        await db.historyModel.collection.updateOne({ _id: f.history[1]._id }, { $set: { updatedAt: date('2026-10-01') } });
        const changed = await allData();
        await assert.rejects(service.apply(f.req, approved(proposal, preview)), error => error.reason === 'STALE');
        assert.equal(await allData(), changed);
    });
    await t.test('ΙΑ. ίδιο πλήρες σύνολο διορθώσεων Editor/XLSX και μία τελική εφαρμογή', async () => {
        const f = await fixture({ clamp: true }), values = { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02',
            nomimosMisthos: '1456,78', pragmatikosMisthos: '1555', evelikth_proselefsh: '10', ores_ergasias_ebdomadas: '35', mo_oron_hmerhsias_ergasias: '7' };
        const sample = await xlsx(f, values), service = create(f.dependencies), before = await allData();
        const editor = await service.preview(f.req, sample.proposal);
        const imported = await I.previewEmployeeHistoryProposalImport({ buffer: sample.buffer, input: sample.input, catalogs: f.catalogs, req: f.req });
        const byField = new Map(imported.editorValues.values.map(item => [item.fieldId, item.value]));
        const proposal = { ...sample.proposal, completion: { ...sample.proposal.completion, changes: sample.baseline.editableCells.map((entry, index) => {
            const raw = byField.get(entry.canonicalField || entry.fieldId), choices = E.editorChoices(entry, f.catalogs);
            return { index, value: raw == null ? '' : choices.length ? String(choices.findIndex(choice => A.equal(choice.id, raw))) : raw };
        }) } };
        const preview = await service.preview(f.req, proposal);
        assert.deepEqual(preview.rows, editor.rows); assert.deepEqual(preview.departureCorrection, editor.departureCorrection);
        assert.equal(await allData(), before);
        const result = await service.apply(f.req, approved(proposal, preview)); assert.equal(result.selectedCaseStatus, Row.STATUS);
        assert.equal(await db.auditModel.countDocuments({ 'employeeScope.employee_id': f.employee._id }), 1);
    });
    await t.test('ΙΒ. προηγούμενος εργασιακός κύκλος, αρχικές εγγραφές και οριστικοποιημένες αναφορές παραμένουν ανέπαφα', async () => {
        const f = await fixture({ clamp: true }), input = await f.input();
        const old = { ...input.completeHistoryRows[0], _id: new (require('mongoose').Types.ObjectId)(), aa_eggrafhs: '0000',
            [C.HIRE]: date('2025-12-01'), [C.START]: date('2025-12-01'), [C.CHANGE]: date('2025-12-01'),
            [C.END]: date('2025-12-31'), [C.DEPARTURE]: date('2025-12-31'), [C.CONTRACT_END]: date('2025-12-31'), afora_proslhpsh: true };
        await db.historyModel.collection.insertOne(old);
        const frozen = await seedLegacyFrozen(f, { finalized: true, from: '2026-03-01', to: '2026-03-31' }), rawFrozen = await frozen.raw();
        const rawOld = await db.historyModel.collection.findOne({ _id: old._id }, { raw: true });
        const rawHistory = await db.historyModel.collection.find(f.scope).sort({ _id: 1 }).toArray();
        const controls = await db.periodControlModel.collection.find({ company_kod: f.scope.company_kod }).toArray();
        await submit(f, { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02', nomimosMisthos: '1456', evelikth_proselefsh: '10' });
        assert.deepEqual(await frozen.raw(), rawFrozen);
        assert.deepEqual(await db.historyModel.collection.findOne({ _id: old._id }, { raw: true }), rawOld);
        assert.deepEqual(await db.historyModel.collection.find(f.scope).sort({ _id: 1 }).toArray(), rawHistory);
        assert.deepEqual(await db.periodControlModel.collection.find({ company_kod: f.scope.company_kod }).toArray(), controls);
    });
    await t.test('Προηγούμενη έγκριση: νέα ενιαία διόρθωση χωρίς μεταβολή πρωτοτύπου ή παλαιάς απόφασης', async () => {
        const f = await fixture({ clamp: true });
        const original = await db.historyModel.collection.findOne({ _id: f.history[0]._id }, { raw: true });
        const first = await submit(f, { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02', nomimosMisthos: '1456' });
        const firstAudit = await db.auditModel.collection.findOne({ _id: first.audit._id }, { raw: true });
        const second = await submit(f, { [C.DEPARTURE]: '2026-04-03', [C.END]: '2026-04-03', pragmatikosMisthos: '1555' });
        assert.equal(second.audit.diagnostics.rowApproval.approvedContent.nomimosMisthos, 1456);
        assert.equal(second.audit.diagnostics.rowApproval.approvedContent.pragmatikosMisthos, 1555);
        assert.equal(await db.auditModel.countDocuments({ 'employeeScope.employee_id': f.employee._id }), 2);
        assert.deepEqual(await db.auditModel.collection.findOne({ _id: first.audit._id }, { raw: true }), firstAudit);
        assert.deepEqual(await db.historyModel.collection.findOne({ _id: f.history[0]._id }, { raw: true }), original);
    });
    await t.test('Αρχειοθέτηση ή ανάκληση δικαιώματος πεδίου μετά την έγκριση απορρίπτει ολόκληρο το σύνολο', async () => {
        for (const action of ['archive', 'rights']) {
            const f = await fixture({ clamp: true }), service = create(f.dependencies);
            const proposal = await approvedProposalBody(f, { values: { [C.DEPARTURE]: '2026-04-02', [C.END]: '2026-04-02', nomimosMisthos: '1456' } });
            const preview = await service.preview(f.req, proposal);
            if (action === 'rights') await db.privilegeModel.collection.updateOne({ userId: String(f.actor), form: 'ErgazomenoiApodoxes' }, { $set: { 'privileges.update': false } });
            else {
                const Archive = require('../../server/services/ergazomenoi/employeeHistoryArchiveService');
                const input = await require('../../server/services/ergazomenoi/employeeHistoryMaintenanceApprovalService').loadMaintenanceApprovalInput(await f.input(), db.auditModel);
                const row = input.completeHistoryRows.find(row => String(row._id) === String(f.history[0]._id));
                await Archive.createEmployeeHistoryArchiveService(db).archive(f.req, { ...Archive.descriptor(f.req, input, row), confirmed: true });
            }
            const before = await allData();
            await assert.rejects(service.apply(f.req, approved(proposal, preview)), error => action === 'rights' ? error.statusCode === 403 : ['STALE', 'CASE'].includes(error.reason));
            assert.equal(await allData(), before);
        }
    });
    await t.test('Chromium: όλες οι συμπληρώσεις διατηρούνται σε απορρίψεις Editor/XLSX και εγκρίνονται μαζί', async () => {
        const f = await fixture({ clamp: true }), service = create(f.dependencies), http = await startApprovedProposalHttp(f, service, { csrf: true });
        const browser = await chromium.launch({ headless: true }), before = await allData();
        const folder = await fs.mkdtemp('/tmp/payroll-combined-departure-browser-');
        try {
            const page = await browser.newPage(), errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.route('**/*', route => new URL(route.request().url()).origin === http.origin ? route.continue() : route.abort());
            await page.goto(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-editor?selection=UPDATE:${f.history[0]._id}`);
            const field = name => page.locator(`[data-field-id="${name}"]`);
            const values = { [C.DEPARTURE]: '2026-04-02', nomimosMisthos: '1456', pragmatikosMisthos: '1555',
                evelikth_proselefsh: '10', ores_ergasias_ebdomadas: '35', mo_oron_hmerhsias_ergasias: '7', EVIDENCE: 'Συνθετική ενιαία διόρθωση' };
            for (const [name, value] of Object.entries(values)) await field(name).fill(value);
            await field('DECLARATION').selectOption({ label: 'Ναι' });
            const inputs = () => page.locator('[data-edit-index]').evaluateAll(nodes => nodes.map(node => [node.dataset.editIndex, node.value]));
            const filled = await inputs(), preview = () => {
                const response = page.waitForResponse(response => response.url().endsWith('/history-proposal-apply-preview'));
                return page.locator('#previewProposalApply').click().then(() => response);
            };
            const rejected = await preview(); assert.equal(rejected.status(), 422);
            assert.match((await rejected.json()).message, /στήλη ΜΕΤΑ με 02\/04\/2026/);
            assert.deepEqual(await inputs(), filled); assert.equal(await allData(), before);
            const sample = await xlsx(f, values);
            const importResponse = page.waitForResponse(response => response.url().endsWith('/history-proposal-import-preview'));
            await page.locator('#proposalImportFile').setInputFiles({ name: 'synthetic-combined.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: sample.buffer });
            const imported = await importResponse; assert.equal(imported.status(), 422);
            assert.match((await imported.json()).message, /Οι υπόλοιπες διορθώσεις σας διατηρούνται/);
            assert.deepEqual(await inputs(), filled); assert.equal(await allData(), before);
            for (const [width, height] of [[1440, 900], [900, 700], [480, 700], [900, 450]]) for (const sidebar of [false, true]) {
                await page.setViewportSize({ width, height });
                await page.locator('.proposal-page').evaluate((node, sidebar) => { node.style.width = sidebar ? 'calc(100% - 160px)' : ''; node.style.marginLeft = sidebar ? '160px' : ''; }, sidebar);
                await field(C.DEPARTURE).scrollIntoViewIfNeeded();
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
                assert.ok(await field(C.DEPARTURE).evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 13.6));
                await page.screenshot({ path: `${folder}/${width}x${height}-${sidebar}.png` });
            }
            // Send an invalid number past the native constraint to verify the server boundary.
            await field('nomimosMisthos').evaluate(node => node.removeAttribute('min'));
            await field(C.END).fill('2026-04-02'); await field('nomimosMisthos').fill('-1');
            const invalidInputs = await inputs(), invalid = await preview();
            assert.equal(invalid.status(), 422); assert.equal((await invalid.json()).saved, false);
            assert.deepEqual(await inputs(), invalidInputs); assert.equal(await allData(), before);
            await field('nomimosMisthos').fill('1456');
            const accepted = await preview(), result = await accepted.json();
            assert.equal(accepted.status(), 200, JSON.stringify(result)); assert.equal(result.rows.length, 7);
            const proposal = accepted.request().postDataJSON();
            const noCsrf = await page.request.post(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-apply`, { data: approved(proposal, result) });
            assert.equal(noCsrf.status(), 403); assert.equal(await allData(), before);
            const appliedResponse = page.waitForResponse(response => response.url().endsWith('/history-proposal-apply'));
            await page.locator('#approveProposalApply').click();
            const applied = await appliedResponse; assert.equal(applied.status(), 200);
            assert.equal((await applied.json()).selectedCaseStatus, Row.STATUS);
            const audit = await db.auditModel.findOne({ 'employeeScope.employee_id': f.employee._id }).lean();
            assert.equal(audit.diagnostics.approvedFields.length, 7);
            assert.equal(audit.diagnostics.rowApproval.approvedContent.nomimosMisthos, 1456);
            assert.equal(audit.diagnostics.rowApproval.approvedContent[C.END].toISOString().slice(0, 10), '2026-04-02');
            assert.deepEqual(errors, []);
            console.log(`Εικόνες συνδυασμένων διορθώσεων και διατήρησης τιμών: ${folder}`);
        } finally { await browser.close(); await http.close(); }
    });
    await t.test('Chromium: ελλείπουσα αιτιολογία διατηρεί όλες τις υπόλοιπες διορθώσεις', async () => {
        const f = await fixture({ missing: true }), http = await startApprovedProposalHttp(f, create(f.dependencies));
        const browser = await chromium.launch({ headless: true });
        try {
            const page = await browser.newPage();
            await page.route('**/*', route => new URL(route.request().url()).origin === http.origin ? route.continue() : route.abort());
            await page.goto(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-editor?selection=UPDATE:${f.history[0]._id}`);
            await page.locator(`[data-field-id="${C.DEPARTURE}"]`).fill('2026-03-31');
            await page.locator('[data-field-id="nomimosMisthos"]').fill('1456');
            const values = await page.locator('[data-edit-index]').evaluateAll(nodes => nodes.map(node => [node.dataset.editIndex, node.value])), before = await allData();
            const response = page.waitForResponse(response => response.url().endsWith('/history-proposal-apply-preview'));
            await page.locator('#previewProposalApply').click();
            const result = await (await response).json(); assert.equal(result.saved, false);
            assert.match(result.message, /Αιτιολογία μεταβολών.*τέλος του πίνακα/);
            assert.deepEqual(await page.locator('[data-edit-index]').evaluateAll(nodes => nodes.map(node => [node.dataset.editIndex, node.value])), values);
            assert.equal(await allData(), before);
        } finally { await browser.close(); await http.close(); }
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

test('Τρεις στοχευμένες διορθώσεις: υποβληθείσα περίοδος, εκκρεμότητα και ρητό κενό Editor/XLSX', { skip: !binary, timeout: 120000 }, async t => {
    const db = await startApprovedProposalMongo(binary); t.after(db.close);
    const f = await seedApprovedProposal(db), target = f.history.at(-1);
    const end = date('2027-01-31');
    await db.historyModel.collection.updateOne({ _id: target._id }, { $set: { [C.END]: end, [C.CONTRACT_END]: end }, $unset: { krathsh_01: '' } });
    await db.employeeModel.collection.updateOne({ _id: f.employee._id }, { $set: { [C.END]: end, [C.CONTRACT_END]: end } });
    const untouched = await db.historyModel.collection.find({ _id: { $ne: target._id } }).toArray();
    f.history = [target, ...f.history.filter(row => String(row._id) !== String(target._id))];
    f.dependencies.logger = {info(){},warn(){},error(){}};
    const service = create(f.dependencies), http = await startApprovedProposalHttp(f, service); t.after(http.close);
    const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
    const page = await browser.newPage();
    const source = await fs.readFile('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js', 'utf8');
    const render = source.slice(source.indexOf('let employmentInterimPeriod = null;'), source.indexOf('async function loadEmploymentInterimIndicator')) + '\n' +
        source.slice(source.indexOf('function renderEmploymentPeriodControl(state)'), source.indexOf('\nasync function runHistoricalReconstruction')) + '\n' + source.slice(source.indexOf('function renderEmploymentReviewPendingNotice()'), source.indexOf('function compactStage1DateRange')) + '\n' + source.slice(source.indexOf('function escapeHtml('), source.indexOf('\nfunction ', source.indexOf('function escapeHtml(') + 1));
    await page.setContent('<style>.d-none{display:none}</style>' + ['employmentPeriodControlPanel','employmentPeriodControlStatus','employmentPeriodControlDeadline','employmentHistoricalReconstructionStatus','employmentPeriodFinalizedAt','employmentPeriodSubmission','employmentPeriodProtocol','employmentPeriodControlMessage'].map(id => `<div id="${id}"></div>`).join(''));
    await page.addScriptTag({ content: `let currentEmploymentPeriodControl; const currentEmploymentReviewBoundaryContextDialogHtml=""; const employmentPeriodModeLabels={}, employmentSubmissionTimelinessLabels={}; const formatPolicyPreviewDate=v=>v||'',userCanReviewEdit=()=>true,syncEmploymentPeriodActionsVisibility=()=>{}; ${render}` });
    for (const [width,height] of [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[640,480]]) for (const sidebar of [false,true]) {
        await page.setViewportSize({width,height});
        await page.evaluate(sidebar => {
            document.body.style.marginLeft = sidebar ? '160px' : '0';
            renderEmploymentPeriodControl({status:'FINALIZED',effective_mode:'FINALIZED',deadline:'2026-11-30',finalized_at:'2026-11-01',submission_status:'SUCCESS',submission_protocol:'SYNTHETIC-PROTOCOL',final_submission_summary:{validation_error:{message:'DEFERRED_RESOLUTION_FULL_WEEK_REQUIRED'}}});
        }, sidebar);
        assert.equal(await page.locator('#employmentPeriodControlMessage').isVisible(), false);
        assert.equal(await page.locator('#employmentPeriodControlMessage').textContent(), '');
        assert.equal(await page.locator('#employmentPeriodProtocol').textContent(), 'SYNTHETIC-PROTOCOL');
        assert.equal(await page.locator('#employmentPeriodSubmission').textContent(), 'Υποβλήθηκε στο ΕΡΓΑΝΗ');
    }
    await page.evaluate(() => renderEmploymentPeriodControl({final_submission_summary:{validation_error:{message:'DEFERRED_RESOLUTION_FULL_WEEK_REQUIRED'}}}));
    assert.equal(await page.locator('#employmentPeriodControlMessage').isVisible(), true);
    const url = `${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-editor`;
    await page.goto(url);
    assert.equal(await page.locator('#proposalSelection option[value^="UPDATE:"]').count(), 1);
    assert.equal(await page.locator('#proposalSelection').inputValue(), `UPDATE:${target._id}`);
    const control = page.locator(`[data-field-id="${C.END}"]`);
    await control.fill('');
    const blankProposal = await approvedProposalBody(f, {values:{[C.END]:''}});
    assert.equal((await service.preview(f.req, blankProposal)).rows.some(row=>row.fieldId===C.END), false);
    await page.locator('button[data-clear-until]').click();
    assert.match(await page.locator('[data-clear-until-status]').textContent(), /κενό μετά την έγκριση/);
    const download = page.waitForEvent('download'); await page.locator('#saveProposalXlsx').click();
    const bytes = await fs.readFile(await (await download).path());
    const imported = await I.previewEmployeeHistoryProposalImport({buffer:bytes,input:await f.input(),catalogs:f.catalogs,req:f.req});
    assert.equal(imported.editorValues.values.find(row=>row.fieldId===C.END).value,'Διαγραφή τιμής');
    const file = page.locator('#proposalImportFile');
    await file.setInputFiles({name:'proposal.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes});
    await page.locator('#confirmProposalSwitch').click();
    await page.waitForFunction(() => document.getElementById('proposalImportStatus').textContent.includes('ολοκληρώθηκε επιτυχώς'));
    assert.match(await page.locator('[data-clear-until-status]').textContent(), /κενό μετά την έγκριση/);
    await page.locator('[data-field-id="DECLARATION"]').selectOption('1');
    const before = await f.snapshot();
    await page.locator('#previewProposalApply').click();
    await page.waitForFunction(() => !document.getElementById('approveProposalApply').disabled);
    assert.match(await page.locator('#proposalApplyPreview').textContent(), /Κενό|κενό/);
    assert.equal(await f.snapshot(), before);
    const appliedResponse = page.waitForResponse(response => response.url().endsWith('/history-proposal-apply'));
    await page.locator('#approveProposalApply').click();
    const applied = await (await appliedResponse).json();
    assert.equal(applied.saved, true, JSON.stringify(applied));
    assert.equal(applied.selectedCaseStatus, Row.STATUS, JSON.stringify(applied));
    await page.waitForFunction(() => document.getElementById('proposalSelectionStatus').textContent.includes('Δεν υπάρχουν άλλες εγγραφές προς διόρθωση'), null, {timeout:5000}).catch(async error => { throw new Error(await page.locator('#proposalSelectionStatus').textContent() + ' / ' + await page.locator('#proposalApplyStatus').textContent(), {cause:error}); });
    const input = await f.input(), reviewed = Row.reviewedRow(input,input.completeHistoryRows.find(row=>String(row._id)===String(target._id)));
    assert.equal(reviewed[C.END],null); assert.equal(+reviewed[C.CONTRACT_END],+end);
    assert.equal(+reviewed[C.START],+date(target[C.START]));
    assert.deepEqual(await db.historyModel.collection.find({ _id: { $ne: target._id } }).toArray(),untouched);
    assert.equal(await page.locator('#proposalSelection option[value^="UPDATE:"]').count(),0);
});

test('ΜΕΤΑ: όλοι οι επιτρεπόμενοι τύποι, προτάσεις και Όχι σε UPDATE/INSERT μέσω Editor και XLSX', {skip:!binary,timeout:120000}, async t => {
    const db=await startApprovedProposalMongo(binary);t.after(db.close);
    const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
    const types=require('../../server/services/ergazomenoi/employeeHistoryProposalFieldTypes');
    for(const insert of [false,true]) {
        const f=await seedApprovedProposal(db,{insert,employeeCode:insert?'0192':'0191'});
        f.dependencies.logger={info(){},warn(){},error(){}};
        const service=create(f.dependencies),http=await startApprovedProposalHttp(f,service);t.after(http.close);
        const initial=await f.input(),current={...initial.currentEmployee};
        const initialBook=await X.buildEmployeeHistoryProposalWorkbook(initial,f.catalogs);
        const selection=insert?`INSERT:${initialBook.caseSelection.cases.find(row=>row.operation==='INSERT').id}`:`UPDATE:${f.history[0]._id}`;
        const baseline=await X.buildEmployeeHistoryProposalWorkbook(initial,f.catalogs,{selection});
        const page=await browser.newPage();
        await page.goto(`${http.origin}/api/ergazomenoi/${f.employee._id}/history-proposal-editor?selection=${encodeURIComponent(selection)}`);
        assert.equal(await page.locator('.proposal-before input,.proposal-before select,.proposal-before textarea').count(),0);
        for(const entry of baseline.editableCells.filter(entry=>entry.role==='ANSWER')) {
            const field=page.locator(`[data-field-id="${entry.canonicalField}"]`);assert.equal(await field.count(),1,entry.canonicalField);
            assert.equal(await field.isEnabled(),true,entry.canonicalField);
            const type=types[entry.canonicalField]||'Date';
            if(entry.options?.length||entry.catalog||type==='Boolean'||type==='Array'||await field.evaluate(node=>node.tagName==='SELECT'))
                assert.equal(await field.evaluate(node=>node.tagName),'SELECT');
            else assert.equal(await field.getAttribute('type'),type==='Number'?'number':type==='Date'?'date':/^(dialleima_(apo|eos)_ora_|diakoph_(apo|eos)_ora_)/.test(entry.canonicalField)?'time':'text');
            if(type==='Boolean')assert.deepEqual(await field.locator('option[data-raw-value]').allTextContents(),['Όχι','Ναι']);
        }
        const start=page.locator(`[data-field-id="${C.START}"]`);
        assert.equal(await start.inputValue(),baseline.caseSelection.selectedCase.period.from);
        await start.fill(await start.inputValue());
        const changed=insert?'2026-02-02':'2026-01-02';
        await page.locator(`[data-field-id="${C.CHANGE}"]`).fill(changed);
        for(const field of ['afora_proslhpsh','afora_allagh_dialleimatos','afora_allagh_oron_ergasias'])await page.locator(`[data-field-id="${field}"]`).selectOption('0');
        await page.locator('[data-field-id="dialleima_se_lepta"]').fill('25');
        await page.locator('[data-field-id="DECLARATION"]').selectOption('1');
        const downloading=page.waitForEvent('download');await page.locator('#saveProposalXlsx').click();
        const buffer=await fs.readFile(await(await downloading).path());
        const imported=await I.previewEmployeeHistoryProposalImport({buffer,input:await f.input(),catalogs:f.catalogs,req:f.req});
        for(const field of ['afora_proslhpsh','afora_allagh_dialleimatos','afora_allagh_oron_ergasias'])assert.equal(imported.editorValues.values.find(row=>row.fieldId===field).value,false);
        assert.equal(imported.editorValues.values.find(row=>row.fieldId===C.CHANGE).value,changed);
        const before=await f.snapshot();
        await page.locator('#previewProposalApply').click();
        await page.waitForFunction(()=>!document.getElementById('approveProposalApply').disabled);
        assert.match(await page.locator('#proposalApplyPreview').textContent(),/Όχι/);assert.equal(await f.snapshot(),before);
        const response=page.waitForResponse(response=>response.url().endsWith('/history-proposal-apply'));
        await page.locator('#approveProposalApply').click();const applied=await(await response).json();assert.equal(applied.saved,true,JSON.stringify(applied));
        const input=await f.input(),audit=await db.auditModel.findById(applied.auditId).lean(),content=audit.diagnostics.rowApproval.approvedContent;
        for(const field of ['afora_proslhpsh','afora_allagh_dialleimatos','afora_allagh_oron_ergasias'])assert.equal(content[field],false);
        assert.equal(content[C.CHANGE].toISOString().slice(0,10),changed);
        assert.equal(content.dialleima_se_lepta,25);
        const after={...input.currentEmployee};delete after.employee_profile_mutation_sequence;delete current.employee_profile_mutation_sequence;
        assert.deepEqual(after,current);await page.close();
    }
});
