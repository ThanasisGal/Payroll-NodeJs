'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const { chromium } = require('playwright');
const path = require('node:path');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { completeSyntheticEmploymentTerms } = require('../fixtures/employeeCompleteProfileFixture');
const { EMPLOYEE_FORM_TABS } = require('../../server/constants/employeeFormTabPrivileges');
const { resolveEmployeeFormTabAccess } = require('../../server/services/ergazomenoi/employeeFormTabAccessService');
const Management = require('../../server/services/userPrivilegesManagementService');
const Catalog = require('../../server/models/userPrivilegeFormCatalog');
const { USER_PRIVILEGE_FORM_CATALOG_SEED } = require('../../server/seeds/userPrivilegeFormCatalogSeedData');
const { ErgazomenoiModel: E, IstorikoProslhpseonAllagonModel: H } = require('../../server/models/ergazomenoi');
const U = require('../../server/models/userModel');
const { UserPrivilegesModel: V } = require('../../server/models/privileges');
const { CompaniesModel: C } = require('../../server/models/companies');
const binary = process.env.PAYROLL_EMPLOYEE_TAB_TEST_MONGOD;
const root = path.resolve(__dirname, '../..');

test('Employee tab authorization: isolated Mongo, real HTTP controllers and Chromium', { skip: !binary, timeout: 120000 }, async t => {
    const db = await startApprovedProposalMongo(binary); t.after(db.close);
    // Connect the production controller models only to this test-owned, verified process.
    assert.equal(mongoose.connection.readyState, 0);
    await mongoose.connect(db.connection._connectionString, { autoIndex: false });
    t.after(() => mongoose.disconnect());
    await require('../../server/services/ergazomenoi/employeeHistoryRepairAuditSetupService')
        .setupEmployeeHistoryRepairAuditStorage({ db: mongoose.connection.db });
    const actor = new mongoose.Types.ObjectId(), company = new mongoose.Types.ObjectId();
    await U.collection.insertOne({ _id: actor, team: 'TABTEST', situation: 'A', privileges: 'HR' });
    await C.collection.insertOne({ _id: company, team: 'TABTEST', kod: 'TEST', eponymia: 'ΣΥΝΘΕΤΙΚΗ ΕΤΑΙΡΕΙΑ', users: [actor] });
    await V.create({ userId: String(actor), form: 'Ergazomenoi', privileges: { read: true, update: true, create: true } });
    await Catalog.insertMany(USER_PRIVILEGE_FORM_CATALOG_SEED);
    const employee = { _id: new mongoose.Types.ObjectId(), team: 'TABTEST', company_kod: String(company), kodikos: '0001',
        ...completeSyntheticEmploymentTerms(), eponymo: 'ΠΡΟΣΤΑΤΕΥΜΕΝΟΕΠΩΝΥΜΟ', onoma: 'ΔΟΚΙΜΗ', afm: '199999999', amka: '12345678901',
        oristikh_enhmerosh: false, hmeromhnia_proslhpshs: new Date('2026-10-01'),
        hmeromhnia_allaghs_symbashs: new Date('2026-10-01'), hmeromhnia_isxyos_oron_ergasias_apo: new Date('2026-10-01'),
        hmeromhnia_allaghs_orarioy_apo: new Date('2026-10-01'), hmeromhnia_allaghs_orarioy_eos: new Date('2026-10-01'),
        allo_proson: 'ΠΡΟΣΤΑΤΕΥΜΕΝΗΚΑΤΑΡΤΙΣΗ', parathrhseis: 'ΑΡΧΙΚΗ ΣΗΜΕΙΩΣΗ',
        arithmos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia: 'ΠΡΟΣΤΑΤΕΥΜΕΝΗΑΔΕΙΑ',
        employee_draft_schedule: [] };
    await E.collection.insertOne(employee);
    const session = { userId: String(actor), userTeam: 'TABTEST', companyInUse: String(company), yearInUse: 2026 };
    const controller = require('../../server/controllers/ergazomenoi/ergazomenoiController');
    const app = express(); app.use(express.json()); app.use((req, res, next) => { req.session = session; next(); });
    app.set('views', path.join(root, 'views')); app.set('view engine', 'ejs');
    app.use((req, res, next) => { Object.assign(res.locals, {
        script: name => '/static/js/' + name + '.js', companyInUse: String(company), userTeam: 'TABTEST',
        userRole: 'HR', NODE_ENV: 'development', nonce: '', csrfToken: 'synthetic', CONFIG: { EGGRAFES: 20 }
    }); next(); });
    app.use('/static', express.static(path.join(root, 'public')));
    app.get('/edit/:id', controller.editErgazomenoiForm); app.get('/add', controller.addErgazomenoiForm);
    app.get('/employee/:id', controller.getErgazomenosById);
    app.get('/employees', controller.getAllErgazomenoiWithUrls);
    app.post('/afm', controller.checkAfmErgazomenoy);
    app.post('/update/:ergazomenoiId', controller.postErgazomenoiUpdate); app.post('/add', controller.postErgazomenoiForm);
    app.post('/schedules', controller.getOrariaAnaErgazomeno);
    app.use((error, req, res, next) => { console.error(error); res.status(500).json({ error: error.message }); });
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const get = async url => { const r = await fetch(origin + url); return { status: r.status, text: await r.text() }; };
    const post = async (url, body) => {
        if (url.startsWith('/update/')) body = { ...body, expectedEmployeeStateToken: require('../../server/utils/ergazomenoi/employeeSaveState').employeeStateToken(await E.findById(employee._id).lean()) };
        const r = await fetch(origin + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    const tab = async (key, read, update) => V.updateOne({ userId: String(actor), form: EMPLOYEE_FORM_TABS.find(x => x.key === key).form }, { $set: { privileges: { read, update } } }, { upsert: true });
    const payload = formData => ({ saveMode: 'temporary', formData: { pososto_prosayxhshs_6hs_hmeras: 0, ...formData }, filesToUpdate: {} });

    await t.test('legacy inheritance survives an unchanged privileges-table save', async () => {
        const access = await resolveEmployeeFormTabAccess({ actorUserId: actor, privilegeModel: V });
        assert.ok(Object.values(access).every(tab => tab.read && tab.update && tab.inherited));
        const catalog = await Catalog.find({ active: true, showInPrivileges: true }).lean();
        const docs = await V.find({ userId: String(actor) }).lean();
        const rows = Management.serializePrivilegeDocuments(catalog, docs).rows;
        assert.ok(rows.filter(row => row.form.startsWith('ErgazomenoiTab')).every(row => row.inherited && row.privileges.read && row.privileges.update));
        await Management.updateAllPrivilegesAtomically({ userId: String(actor), payload: { rows: rows.map(({ id, form, privileges }) => ({ id, form, privileges })) } });
        assert.equal(await V.countDocuments({ userId: String(actor), form: /^ErgazomenoiTab/ }), 0);
        assert.ok(Object.values(await resolveEmployeeFormTabAccess({ actorUserId: actor, privilegeModel: V })).every(tab => tab.update));
    });
    await t.test('explicit denial removes protected values from HTML and all employee JSON endpoints', async () => {
        await tab('allodapoi', false, false); await tab('katartish', false, false);
        for (const result of [await get('/edit/' + employee._id), await get('/employee/' + employee._id), await get('/employees')]) {
            assert.equal(result.status, 200, result.text.slice(0, 300));
            assert.ok(!result.text.includes('ΠΡΟΣΤΑΤΕΥΜΕΝΗΑΔΕΙΑ')); assert.ok(!result.text.includes('ΠΡΟΣΤΑΤΕΥΜΕΝΗΚΑΤΑΡΤΙΣΗ'));
        }
        const result = await post('/afm', { afm: employee.afm });
        assert.equal(result.status, 200); assert.equal(result.body.allo_proson, undefined);
    });
    await t.test('direct HTTP mutation denied; omitted and unchanged restricted values preserved', async () => {
        await tab('apodoxes', true, false);
        const before = await E.findById(employee._id).lean();
        let result = await post('/update/' + employee._id, payload({ pragmatikosMisthos: 9999 }));
        assert.equal(result.status, 403, JSON.stringify(result));
        assert.equal((await E.findById(employee._id).lean()).pragmatikosMisthos, before.pragmatikosMisthos);
        const addMutation = await post('/add', { formData: { afm_ergazomenoyHidden: employee.afm,
            hmeromhnia_proslhpshs: '2026-10-01', pragmatikosMisthos: 9999, pososto_prosayxhshs_6hs_hmeras: 0 }, filesToUpdate: {} });
        assert.equal(addMutation.status, 403, JSON.stringify(addMutation));

        result = await post('/update/' + employee._id, payload({ parathrhseis: 'ΕΠΙΤΡΕΠΤΗ ΜΕΤΑΒΟΛΗ', pragmatikosMisthos: String(before.pragmatikosMisthos) }));
        assert.equal(result.status, 200, JSON.stringify(result)); assert.equal(result.body.success, true, JSON.stringify(result));
        let saved = await E.findById(employee._id).lean();
        assert.equal(saved.pragmatikosMisthos, before.pragmatikosMisthos); assert.equal(saved.allo_proson, before.allo_proson);
        assert.equal(saved.parathrhseis, 'ΕΠΙΤΡΕΠΤΗ ΜΕΤΑΒΟΛΗ');
        result = await post('/update/' + employee._id, payload({ parathrhseis: 'ΔΕΥΤΕΡΗ ΜΕΤΑΒΟΛΗ' }));
        assert.equal(result.body.success, true, JSON.stringify(result)); saved = await E.findById(employee._id).lean();
        assert.equal(saved.pragmatikosMisthos, before.pragmatikosMisthos); assert.equal(saved.krathsh_01, before.krathsh_01);
        assert.equal(await H.countDocuments({ team: 'TABTEST' }), 0);
    });
    await t.test('two authorized users independently complete pay and withholdings without clearing the other tab', async () => {
        const payActor = new mongoose.Types.ObjectId();
        await U.collection.insertOne({ _id: payActor, team: 'TABTEST', situation: ' a ', privileges: 'HR' });
        await V.create({ userId: String(payActor), form: 'Ergazomenoi', privileges: { read: true, update: true } });
        await V.create({ userId: String(payActor), form: 'ErgazomenoiTabKrathseis', privileges: { read: true, update: false } });
        session.userId = String(payActor);
        try {
            const denied = await post('/update/' + employee._id, payload({ krathsh_01: '0102' })); assert.equal(denied.status, 403);
            const result = await post('/update/' + employee._id, payload({ pragmatikosMisthos: 1350 }));
            assert.equal(result.body.success, true, JSON.stringify(result));
            assert.equal((await E.findById(employee._id).lean()).krathsh_01, employee.krathsh_01);
        } finally { session.userId = String(actor); }
        const result = await post('/update/' + employee._id, payload({ krathsh_01: '0102' }));
        assert.equal(result.body.success, true, JSON.stringify(result));
        const saved = await E.findById(employee._id).lean();
        assert.equal(saved.pragmatikosMisthos, 1350); assert.equal(saved.krathsh_01, '0102');
        employee.pragmatikosMisthos = 1350; employee.krathsh_01 = '0102';
    });
    await t.test('final save completes with readonly pay and denied training/foreign-worker tabs', async () => {
        const result = await post('/update/' + employee._id, { saveMode: 'final', expectedTemporary: true,
            formData: { parathrhseis: 'ΟΡΙΣΤΙΚΗ ΑΠΟΘΗΚΕΥΣΗ', pososto_prosayxhshs_6hs_hmeras: 0 }, filesToUpdate: {} });
        assert.equal(result.status, 200, JSON.stringify(result)); assert.equal(result.body.success, true, JSON.stringify(result));
        assert.equal((await E.findById(employee._id).lean()).oristikh_enhmerosh, true);
        assert.equal((await E.findById(employee._id).lean()).pragmatikosMisthos, employee.pragmatikosMisthos);
    });
    await t.test('pending-history presentation retains its effective date and hides the stored snapshot', async () => {
        await E.collection.updateOne({ _id: employee._id }, { $set: { employee_pending_history: {
            id: 'synthetic-pending', status: 'PENDING', effectiveFrom: new Date('2026-10-02'), missingFields: [],
            proposedRow: { secret: 'ΠΡΟΣΤΑΤΕΥΜΕΝΟΕΚΚΡΕΜΕΣΣΤΙΓΜΙΟΤΥΠΟ' }
        } } });
        const result = await get('/edit/' + employee._id); assert.equal(result.status, 200, result.text.slice(0, 400));
        assert.ok(result.text.includes('data-effective-from="2026-10-02"'));
        assert.ok(!result.text.includes('ΠΡΟΣΤΑΤΕΥΜΕΝΟΕΚΚΡΕΜΕΣΣΤΙΓΜΙΟΤΥΠΟ'));
        await E.collection.updateOne({ _id: employee._id }, { $unset: { employee_pending_history: '' } });
    });
    await t.test('general rights, group, company and forged ownership remain restrictive', async () => {
        let result = await post('/update/' + employee._id, payload({ team: 'OTHER', parathrhseis: 'FORGED' })); assert.equal(result.status, 403);
        await V.updateOne({ userId: String(actor), form: 'Ergazomenoi' }, { $set: { 'privileges.update': false } });
        await tab('diafora', true, true);
        result = await post('/update/' + employee._id, payload({ parathrhseis: 'FORGED' })); assert.equal(result.status, 403);
        await V.updateOne({ userId: String(actor), form: 'Ergazomenoi' }, { $set: { 'privileges.update': true } });
        session.userTeam = 'OTHER'; assert.equal((await get('/employee/' + employee._id)).status, 403); session.userTeam = 'TABTEST';
        session.companyInUse = String(new mongoose.Types.ObjectId()); assert.equal((await get('/employee/' + employee._id)).status, 403); session.companyInUse = String(company);
        result = await post('/schedules', { team: 'OTHER', company_kod: String(company) }); assert.equal(result.status, 403);
    });
    await t.test('Chromium: first permitted tab, read-only controls, Add restrictions and no available tabs', async () => {
        await tab('stathera', false, false);
        const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
        const page = await browser.newPage();
        // Exercise server-generated HTML and the real tab coordinator offline; no external requests.
        await page.route('**/*', route => route.abort());
        const load = async url => {
            const result = await get(url); assert.equal(result.status, 200, result.text.slice(0, 400));
            assert.ok(!result.text.includes(employee.eponymo));
            await page.setContent(result.text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''));
            await page.evaluate(() => { document.body.dataset.context = 'ergazomenoi'; document.body.dataset.mode = 'edit'; document.querySelectorAll('[inert]').forEach(e => e.inert = false); });
            await page.addStyleTag({ path: path.join(root, 'public/css/bootstrap.min.css') });
            await page.addStyleTag({ path: path.join(root, 'public/css/main.css') });
            await page.addScriptTag({ path: path.join(root, 'public/js/common/sectionsVisible.js') });
            await page.evaluate(() => document.dispatchEvent(new Event('DOMContentLoaded')));
        };
        for (const width of [1440, 800, 390]) {
            await page.setViewportSize({ width, height: 800 }); await load('/edit/' + employee._id);
            assert.equal(await page.locator('.menu_Links li.active').innerText(), 'Αποδοχές');
            assert.equal(await page.locator('.sections section.visible').count(), 1);
            assert.equal(await page.locator('[name="pragmatikosMisthos"]').isDisabled(), true);
            await page.locator('.menu_Links li').first().dispatchEvent('click');
            assert.equal(await page.locator('.menu_Links li.active').innerText(), 'Αποδοχές');
        }
        await load('/add');
        for (const index of [6, 7]) assert.equal(await page.locator('.menu_Links li').nth(index).getAttribute('aria-disabled'), 'true');
        if (process.env.PAYROLL_PERIOD_EMPLOYEES_TOM_VENDOR_DIR) {
            const realApp = require('../helpers/employeeDraftBrowserApp').browserApp({ session });
            const realServer = await new Promise(resolve => { const s = realApp.listen(0, '127.0.0.1', () => resolve(s)); });
            t.after(() => new Promise(resolve => realServer.close(resolve)));
            const realOrigin = `http://127.0.0.1:${realServer.address().port}`;
            const realPage = await browser.newPage(); const errors = [];
            realPage.on('pageerror', error => errors.push(error.stack));
            await realPage.route('**/*', route => new URL(route.request().url()).origin === realOrigin ? route.continue() : route.abort());
            await realPage.goto(realOrigin + '/ergazomenoi/ergazomenoi/edit/' + employee._id);
            try { await realPage.waitForFunction(() => document.querySelector('[data-employee-form-state]')?.dataset.employeeFormState === 'ready', null, { timeout: 15000 }); }
            catch (error) { console.error('Synthetic form startup', errors, await realPage.evaluate(() => ({ state: document.querySelector('[data-employee-form-state]')?.dataset, ready: window.EmployeeFormReadiness?.snapshot?.() }))); throw error; }
            assert.deepEqual(errors, []);
            assert.equal(await realPage.locator('.menu_Links li.active').innerText(), 'Αποδοχές');
            assert.equal(await realPage.locator('[data-employee-tab="apodoxes"] select.tom-dropdown').first().evaluate(select => select.tomselect.isDisabled), true);
            // One ordinary Save uses the real serializer, preview and explicit approval.
            await realPage.locator('.menu_Links li').nth(5).click();
            await realPage.locator('[name="parathrhseis"]').fill('ΑΠΟΘΗΚΕΥΣΗ ΜΕ ΔΙΚΑΙΩΜΑΤΑ ΚΑΡΤΕΛΩΝ');
            await realPage.locator('[data-save-mode="final"]:visible').first().click();
            await realPage.locator('.swal2-popup').waitFor();
            if (/Ελλιπές Εβδομαδιαίο Ωράριο/.test(await realPage.locator('.swal2-popup').innerText())) {
                await realPage.locator('.swal2-confirm').click();
                await realPage.waitForTimeout(100);
            }
            assert.match(await realPage.locator('.swal2-popup').innerText(), /ΕΝΗΜΕΡΩΣΗ ΕΡΓΑΝΗ|Ενημέρωση ΕΡΓΑΝΗ/);
            await realPage.locator('.swal2-popup input[type="checkbox"]').evaluateAll(inputs => inputs.forEach(input => { input.checked = false; }));
            const preflight = realPage.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/api/ergazomenoi/update/'));
            await realPage.locator('.swal2-confirm').click();
            const preflightResponse = await preflight;
            const preview = await preflightResponse.json();
            if (!preview.success) {
                const form = preflightResponse.request().postDataJSON().formData;
                const stored = await E.findById(employee._id).lean();
                const access = await resolveEmployeeFormTabAccess({ actorUserId: actor, privilegeModel: V });
                const { tabForField, canonicalField } = require('../../server/constants/employeeFormTabFields');
                const { equal } = require('../../server/services/ergazomenoi/employeeFormTabHttpPolicy');
                console.error('Synthetic rejected field names', Object.keys(form).filter(field => !access[tabForField(field)].update && !equal(field, form[field], stored[canonicalField(field)])));
            }
            assert.equal(preview.success, true, JSON.stringify(preview));
            if (preview.preflight === true) {
                assert.notEqual((await E.findById(employee._id).lean()).parathrhseis, 'ΑΠΟΘΗΚΕΥΣΗ ΜΕ ΔΙΚΑΙΩΜΑΤΑ ΚΑΡΤΕΛΩΝ');
                const savedResponse = realPage.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/api/ergazomenoi/update/'));
                await realPage.getByRole('button', { name: 'Έγκριση και αποθήκευση', exact: true }).click();
                const saved = await (await savedResponse).json(); assert.equal(saved.success, true, JSON.stringify(saved));
            } else {
                assert.equal(preview.historyAlreadyClean, true, JSON.stringify(preview));
            }
            assert.equal((await E.findById(employee._id).lean()).parathrhseis, 'ΑΠΟΘΗΚΕΥΣΗ ΜΕ ΔΙΚΑΙΩΜΑΤΑ ΚΑΡΤΕΛΩΝ');
            assert.equal((await E.findById(employee._id).lean()).pragmatikosMisthos, employee.pragmatikosMisthos);
            for (const definition of EMPLOYEE_FORM_TABS) await tab(definition.key, false, false);
            const emptyPage = await browser.newPage(); const emptyErrors = [];
            emptyPage.on('pageerror', error => emptyErrors.push(error.message));
            await emptyPage.route('**/*', route => new URL(route.request().url()).origin === realOrigin ? route.continue() : route.abort());
            await emptyPage.goto(realOrigin + '/ergazomenoi/ergazomenoi/edit/' + employee._id);
            await emptyPage.waitForFunction(() => document.querySelector('[data-employee-form-state]')?.dataset.employeeFormState === 'ready', null, { timeout: 15000 });
            assert.deepEqual(emptyErrors, []); assert.equal(await emptyPage.locator('.sections input').count(), 0);


        }
        for (const definition of EMPLOYEE_FORM_TABS) await tab(definition.key, false, false);
        await load('/edit/' + employee._id);
        assert.equal(await page.locator('.sections section.visible').count(), 0);
        assert.equal(await page.locator('.sections input').count(), 0);
    });
});
