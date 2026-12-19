'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { once } = require('node:events');
const { mkdir } = require('node:fs/promises');
const express = require('express');
const ejs = require('ejs');
const mongoose = require('mongoose');
const { chromium } = require('playwright');
const User = require('../../server/models/userModel');
const { UserPrivilegesModel } = require('../../server/models/privileges');
const { CompaniesModel, YpokatasthmataModel } = require('../../server/models/companies');
const UserPrivilegeFormCatalog = require('../../server/models/userPrivilegeFormCatalog');
const { buildCatalogSeedOperations } = require('../../server/seeds/seedUserPrivilegeFormCatalog');
const { USER_PRIVILEGE_FORM_CATALOG_SEED } = require('../../server/seeds/userPrivilegeFormCatalogSeedData');
const { createEmploymentOvertimeApprovalManagement, forms, route } =
    require('../../server/services/ergazomenoi/employmentOvertimeApprovalManagementService');
const { registerEmploymentOvertimeApprovalRoutes } = require('../../server/routes/employmentOvertimeApprovalRoutes');
const { createEmploymentOvertimeApprovalStore } = require('../../server/services/ergazomenoi/employmentOvertimeApprovalStore');
const { calculateEmploymentTime } = require('../../server/services/ergazomenoi/employmentTimeCalculationService');
const { applyAbsenceCoverage } = require('../../server/services/ergazomenoi/employmentOvertimeAbsenceEvidence');
const { addDays, monday, localBoundary } = require('../../server/services/ergazomenoi/employmentTimeIntervals');
const { week, declarationEvidence } = require('../../server/services/ergazomenoi/fixtures/employmentTimeCalculationFixtures');

const root = path.resolve(__dirname, '../..');
const now = () => new Date('2026-12-01T10:00:00Z');
const team = 'SYNTHETIC_1405A2';
const ids = () => new mongoose.Types.ObjectId();
const branch = '0001';
const employee = '0001';
const testPdf = { name: 'synthetic-evidence.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };

async function prepare(db) {
    const management = createEmploymentOvertimeApprovalManagement({ database: db.database, now });
    await management.initialize();
    const raw = model => db.connection.db.collection(model.collection.name);
    const company = ids(), otherCompany = ids(), officer = ids(), reader = ids(), outsider = ids();
    await raw(User).insertMany([officer, reader, outsider].map(_id => ({ _id, team, situation: 'A' })));
    await raw(CompaniesModel).insertMany([{ _id: company, team, eponymia: 'Συνθετική εταιρεία Α', kod: 'A' },
        { _id: otherCompany, team, eponymia: 'Συνθετική εταιρεία Β', kod: 'B' }]);
    await raw(YpokatasthmataModel).insertMany([company, otherCompany].map(companyId => ({
        team, companykod_object: String(companyId), kodikos: branch, perigrafh: 'Κεντρική εγκατάσταση'
    })));
    await db.models.employees.collection.insertMany(['0001', '0002'].map(kodikos => ({
        team, company_kod: String(company), ypokatasthma: branch, kodikos,
        eponymo: 'Συνθετικός', onoma: kodikos, oristikh_enhmerosh: true
    })));
    const permission = (user, form, privileges) => ({ userId: String(user), form, privileges });
    await raw(UserPrivilegesModel).insertMany([
        permission(officer, forms.read, { read: true, create: true, update: true, export: true }),
        permission(officer, forms.verify, { update: true }), permission(officer, forms.revoke, { update: true }),
        permission(reader, forms.read, { read: true })
    ]);
    const scope = { team, employerId: String(company), ypokatasthma: branch };
    await db.connection.db.collection('Employment_Overtime_Approval_Access').insertMany([
        { team, employerId: String(company), userId: String(officer), establishmentId: branch, employeeIds: ['0001', '0002'], wholeEstablishment: true },
        { team, employerId: String(company), userId: String(reader), establishmentId: branch, employeeIds: ['0001'] }
    ]);
    return { management, scope, company: String(company), otherCompany: String(otherCompany),
        users: { officer, reader, outsider }, raw };
}

async function serve(db, fixtures) {
    const app = express();
    app.locals.employmentOvertimeApprovalDatabase = db.database;
    app.use('/static', express.static(path.join(root, 'public')));
    const sessions = new Map(Object.entries(fixtures.users).map(([role, id]) =>
        [role, { userId: String(id), companyInUse: fixtures.company }]));
    app.use((req, res, next) => {
        const role = /(?:^|; *)tester=(officer|reader|outsider)(?:;|$)/.exec(req.get('cookie') || '')?.[1];
        req.session = sessions.get(role);
        res.locals.userId = req.session?.userId || '';
        next();
    });
    const checkAuth = (req, res, next) => req.session ? next() : res.sendStatus(401);
    async function render(req, res, view, locals = {}) {
        const common = { ...res.locals, ...locals, userRole: 'HR', NODE_ENV: 'development',
            nonce: '', isAdminOrSupervisorRole: () => false, script: name => '/static/js/' + name + '.js' };
        const sidebar = await ejs.renderFile(path.join(root, 'views/partials/sidebar.ejs'), common);
        const body = view ? await ejs.renderFile(path.join(root, 'views', view + '.ejs'), common) : '<h1>Τοπικό δοκιμαστικό περιβάλλον</h1>';
        res.type('html').send('<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="stylesheet" href="/static/css/bootstrap.min.css"><script defer src="/static/js/common/getUserRole.js"></script>' +
            '<style>.fixture-layout{display:grid;grid-template-columns:16rem minmax(0,1fr);gap:1rem;padding:1rem}' +
            '.fixture-layout:has(aside[hidden]){grid-template-columns:minmax(0,1fr)}aside{max-height:85vh;overflow:auto}' +
            '@media(max-width:650px){.fixture-layout{grid-template-columns:minmax(0,1fr)}aside{max-height:12rem}}</style>' +
            '<div class="fixture-layout"><aside ' + (req.query.sidebar === 'closed' ? 'hidden' : '') + '>' + sidebar +
            '</aside><main>' + body + '</main></div></html>');
    }
    app.use((req, res, next) => {
        res.render = (view, locals) => render(req, res, view, locals).catch(next);
        next();
    });
    app.get('/api/login/getRoles', checkAuth, async (req, res) => {
        const records = await fixtures.raw(UserPrivilegesModel).find({ userId: req.session.userId }).toArray();
        res.json({ permissions: Object.fromEntries(records.map(row => [row.form, row.privileges])) });
    });
    registerEmploymentOvertimeApprovalRoutes(app, { checkAuth, now });
    app.get('/', (req, res) => res.render(null));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, home: 'http://127.0.0.1:' + server.address().port };
}

async function send(page, target, payload, csrf) {
    return page.evaluate(async ({ target, payload, csrf }) => {
        const body = new FormData();
        body.set('payload', JSON.stringify(payload));
        const res = await fetch(target, { method: 'POST', headers: { 'X-Overtime-CSRF': csrf }, body });
        return { status: res.status, data: await res.json().catch(() => null) };
    }, { target, payload, csrf });
}
async function waitContains(page, selector, text) {
    try {
        await page.waitForFunction(({ selector, text }) =>
            document.querySelector(selector)?.textContent.includes(text), { selector, text }, { timeout: 5000 });
    } catch (error) {
        throw new Error(`Αναμενόμενο «${text}» στο ${selector}. Μηνύματα: ${await page.locator(
            '[role=status]').allTextContents()}`, { cause: error });
    }
}

function core(plan, used, overtime, complete = false, date = '2026-10-12') {
    const dates = Array.from({ length: 7 }, (_, index) => addDays(monday(date), index));
    const entries = Array(7).fill(0);
    entries[dates.indexOf(date)] = 480 + overtime * 60;
    const input = week(entries, { workdays: 6, dates, offset: date >= '2026-10-25' ? '+02:00' : '+03:00' });
    const evidence = declarationEvidence(input, { usedSeconds: used * 3600, approvals: plan.candidates(employee, branch) });
    evidence.annual[0].before = localBoundary(dates[0], 0);
    evidence.asOf = now().getTime() / 1000;
    evidence.days.find(item => item.date === date).approvalsComplete = complete;
    evidence.unverifiedApprovals = plan.unverifiedCandidates(employee, branch);
    input.evidence = applyAbsenceCoverage(evidence, plan.absenceCoverage.get(employee));
    const key = String(ids());
    input.evidence.allocateApproval = (part, candidates) => plan.allocate({ start: part.start, end: part.end,
        employeeId: employee, establishmentId: branch, rowId: key }, candidates.map(candidate => candidate.sourceRef));
    const result = calculateEmploymentTime(input);
    return { summary: result.overtime.knownByStatus, day: { ...result.days.find(item => item.date === date),
        intervals: result.intervals.filter(item => item.date === date) }, key };
}

async function run(t, db) {
    const fixtures = await prepare(db);
    const { management, scope, company, otherCompany, users } = fixtures;
    const store = createEmploymentOvertimeApprovalStore({ database: db.database });
    const browser = await chromium.launch({ headless: true });
    const { server, home } = await serve(db, fixtures);
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const screenshots = process.env.PAYROLL_1405A2_SCREENSHOTS;
    if (screenshots) await mkdir(screenshots, { recursive: true });
    const sessions = new Map();
    async function pageFor(role, viewport = { width: 1440, height: 900 }) {
        const context = await browser.newContext({ viewport, acceptDownloads: true });
        await context.route('**/*', request => request.request().url().startsWith(home + '/') ? request.continue() : request.abort());
        await context.addCookies([{ name: 'tester', value: role, url: home }]);
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        sessions.set(role, page);
        page.on('pageerror', error => console.error('CHROMIUM', error.message));
        return page;
    }
    const preview = (from = '2026-10-12', through = '2026-10-16') => store.preview({ scope, employeeIds: [employee],
        from, through, asOf: now().getTime() / 1000 });

    await t.test('catalog grant entries update idempotently; unauthorized menu remains hidden', async () => {
        require('../../server/contracts/userPrivilegeSidebarHierarchy.contract.test');
        const model = db.connection.model(UserPrivilegeFormCatalog.modelName, UserPrivilegeFormCatalog.schema,
            UserPrivilegeFormCatalog.collection.name);
        await model.createCollection();
        await model.createIndexes();
        const entries = USER_PRIVILEGE_FORM_CATALOG_SEED.filter(item => Object.values(forms).includes(item.form));
        const first = await model.bulkWrite(buildCatalogSeedOperations(entries));
        const second = await model.bulkWrite(buildCatalogSeedOperations(entries));
        assert.deepEqual([first.upsertedCount, second.upsertedCount, second.modifiedCount], [3, 0, 0]);
        const { serializePrivilegeDocuments } = require('../../server/services/userPrivilegesManagementService');
        const catalog = await model.find({ active: true, showInPrivileges: true }).lean();
        const fullView = serializePrivilegeDocuments([
            ...USER_PRIVILEGE_FORM_CATALOG_SEED.filter(item => !Object.values(forms).includes(item.form) && item.showInPrivileges),
            ...catalog
        ], []);
        assert.ok(Object.values(forms).every(form => fullView.rows.some(item => item.form === form)));
        for (const form of [forms.verify, forms.revoke])
            assert.deepEqual(fullView.rows.find(item => item.form === form).applicableKeys, ['admin', 'update']);
        const officer = await pageFor('officer');
        const outsider = await pageFor('outsider');
        await officer.goto(home + '/');
        await officer.locator('#employmentOvertimeApprovals.enabled').waitFor({ state: 'attached' });
        assert.equal(await officer.locator('#li2362').getAttribute('hidden'), null);
        const roleResponse = outsider.waitForResponse(response => response.url().endsWith('/api/login/getRoles'), { timeout: 5000 });
        await outsider.goto(home + '/');
        await roleResponse;
        assert.equal(await outsider.locator('#li2362').isHidden(), true);
        assert.equal((await outsider.request.get(home + route)).status(), 403);
    });

    await t.test('Chromium registers, edits, verifies, inspects, exports and revokes an isolated decision', async () => {
        const page = sessions.get('officer');
        await page.goto(home + route);
        await waitContains(page, '#overtimeStatus', '0 αποφάσεις');
        await page.locator('#newOvertimeDecision').click();
        const editor = page.locator('#overtimeDecisionForm');
        for (const [field, value] of Object.entries({ decisionNumber: 'ΣΥΝΘ-01', protocolNumber: 'ΣΥΝΘ-ΠΡ-01', authority: 'Συνθετική αρχή',
            issuedAt: '2026-10-01', validFrom: '2026-10-01', validThrough: '2026-11-30', approved: '03:00:00',
            reason: 'Συνθετική καταχώριση', employeeLimits: '0001 03:00:00' })) await editor.locator('[name=' + field + ']').fill(value);
        await editor.locator('[name=establishmentIds]').selectOption(branch);
        await editor.locator('[name=employeeIds]').selectOption(employee);
        await editor.locator('[name=document]').setInputFiles(testPdf);
        await editor.getByRole('button', { name: 'Αποθήκευση προς επαλήθευση' }).click();
        await waitContains(page, '#overtimeDecisionRows', 'Σε επαλήθευση');
        let [record] = await store.list(scope);
        assert.equal(record.status, 'PENDING');
        assert.equal(record.history.length, 1);
        await page.getByRole('button', { name: 'Προβολή ΣΥΝΘ-01' }).click();
        await page.locator('#overtimeDetail').getByRole('button', { name: 'Επεξεργασία' }).click();
        await editor.locator('[name=authority]').fill('Συνθετική αρμόδια αρχή');
        await editor.locator('[name=reason]').fill('Διόρθωση εκδούσας αρχής');
        await editor.getByRole('button', { name: 'Αποθήκευση προς επαλήθευση' }).click();
        await editor.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Προβολή ΣΥΝΘ-01' }).click();
        await waitContains(page, '#overtimeDetailContent', 'Συνθετική αρμόδια αρχή');
        await page.locator('#overtimeDetail').getByRole('button', { name: 'Επαλήθευση' }).click();
        await page.locator('#overtimeActionForm [name=reviewed]').check();
        await page.locator('#overtimeActionForm [name=reason]').fill('Ρητός έλεγχος πρωτοτύπου');
        await page.locator('#overtimeActionForm button').first().click();
        await waitContains(page, '#overtimeDecisionRows', 'Επαληθευμένη');
        [record] = await store.list(scope);
        assert.deepEqual(record.history.map(item => item.action), ['REGISTER', 'EDIT', 'VERIFY']);
        const pdf = await page.request.get(home + route + '/document/' + record.proofRef.slice(4));
        assert.equal(pdf.status(), 200);
        assert.match(pdf.headers()['content-disposition'], /^attachment/);
        assert.deepEqual(await pdf.body(), testPdf.buffer);

        for (const [used, overtime, expected] of [[100, 3, [10800, 0, 0]], [147, 3, [10800, 0, 0]],
            [149, 3, [3600, 7200, 0]], [150, 3, [0, 10800, 0]], [100, 5, [14400, 0, 3600]]]) {
            const result = core(await preview(), used, overtime, true).summary;
            assert.deepEqual([result.CONFIRMED_LEGAL, result.SPECIAL_APPROVAL, result.CONFIRMED_ILLEGAL], expected);
        }
        const plan = await preview();
        const charged = core(plan, 150, 2, true);
        await store.transaction(session => store.commit({ scope, session, preview: plan,
            audit: { actorId: String(users.officer), at: now(), reason: 'Συνθετικός υπολογισμός' }, results: [{
                rowId: charged.key, employeeId: employee, establishmentId: branch, date: '2026-10-12',
                resultVersion: 'synthetic-a2', result: charged.day
            }] }));
        await page.locator('#overtimeDetail [data-close]').click();
        await page.getByRole('button', { name: 'Αναζήτηση', exact: true }).click();
        await waitContains(page, '#overtimeDecisionRows', '02:00:00');
        await page.getByRole('button', { name: 'Προβολή ΣΥΝΘ-01' }).click();
        await waitContains(page, '#overtimeDetailContent', 'Χρέωση');
        if (screenshots) await page.screenshot({ path: path.join(screenshots, 'egkriseis-desktop.png'), fullPage: true });
        const exportResponse = await page.request.get(home + route + '/export?company=' + company);
        assert.equal(exportResponse.status(), 200);
        assert.equal((await exportResponse.json()).decisions[0].balance.availableSeconds, 3600);
        const [afterView] = await store.list(scope);
        assert.deepEqual(afterView.balance, { approvedSeconds: 10800, usedSeconds: 7200, availableSeconds: 3600,
            employeeLimits: [{ employeeId: employee, approvedSeconds: 10800, usedSeconds: 7200, availableSeconds: 3600 }] });
        assert.equal((await store.history(scope)).length, 1);

        const reader = await pageFor('reader', { width: 390, height: 844 });
        await reader.goto(home + route + '?sidebar=closed');
        await waitContains(reader, '#overtimeDecisionRows', 'ΣΥΝΘ-01');
        assert.equal(await reader.locator('#newOvertimeDecision').count(), 0);
        const readerToken = await reader.locator('#overtimeApprovals').getAttribute('data-token');
        for (const endpoint of ['/decision', '/decision/' + record._id + '/verify', '/decision/' + record._id + '/revoke', '/absence']) {
            assert.equal((await send(reader, route + endpoint, {}, readerToken)).status, 403);
        }
        await fixtures.raw(UserPrivilegesModel).updateOne({ userId: String(users.reader), form: forms.read },
            { $set: { 'privileges.create': true, 'privileges.update': true } });
        for (const endpoint of ['/decision/' + record._id + '/verify', '/decision/' + record._id + '/revoke']) {
            assert.equal((await send(reader, route + endpoint, {}, readerToken)).status, 403);
        }
        await fixtures.raw(UserPrivilegesModel).updateOne({ userId: String(users.reader), form: forms.read },
            { $set: { 'privileges.create': false, 'privileges.update': false } });
        assert.equal((await send(page, route + '/decision', {}, 'invalid-token')).status, 403);
        assert.equal((await reader.request.get(home + route + '/export')).status(), 403);
        assert.equal((await reader.request.get(home + route + '/search?company=' + otherCompany)).status(), 404);
        assert.equal((await reader.request.get(home + route + '/search?employeeId=0002')).status(), 404);
        const restricted = await management.authorize({ userId: String(users.officer) }, company, 'create');
        const [, privateRecord] = await Promise.all([
            reader.locator('#overtimeApprovals').evaluate(el => {
                if (el.scrollWidth > el.clientWidth + 1) throw new Error('page overflow');
            }),
            management.saveDecision(restricted, { authority: 'Συνθετική', decisionNumber: 'ΣΥΝΘ-02', protocolNumber: 'ΠΡ-02',
                issuedAt: '2026-10-01', validFrom: '2026-10-01', validThrough: '2026-11-30', establishmentIds: [branch],
                employeeIds: ['0002'], shared: true, approvedSeconds: 3600, allowAnnualExcess: true, allowDailyExcess: false,
                reason: 'Άλλη ομάδα' }, { ...testPdf, mimetype: testPdf.mimeType })
        ]);
        assert.equal((await reader.request.get(home + route + '/decision/' + privateRecord._id)).status(), 404);
        assert.equal((await reader.request.get(home + route + '/document/' + privateRecord.proofId)).status(), 404);
        if (screenshots) await reader.screenshot({ path: path.join(screenshots, 'egkriseis-mobile.png'), fullPage: true });

        await page.locator('#overtimeDetail').getByRole('button', { name: 'Ανάκληση' }).click();
        await page.locator('#overtimeActionForm [name=effectiveDate]').fill('2026-11-01');
        await page.locator('#overtimeActionForm [name=reason]').fill('Μελλοντική συνθετική ανάκληση');
        await page.locator('#overtimeActionForm button').first().click();
        await waitContains(page, '#overtimeDecisionRows', 'Ανακληθείσα');
        await page.locator('#overtimeDetail [data-close]').click();
        assert.equal((await store.history(scope)).length, 1);
    });

    await t.test('Chromium records bounded absence, certifies excess and reverses the evidence without blocking known hours', async () => {
        const page = sessions.get('officer');
        const scopeNoDecision = { ...scope, employeeIds: ['0001'] };
        const unknownPlan = await store.preview({ scope: scopeNoDecision, employeeIds: [employee],
            from: '2026-10-12', through: '2026-10-16', asOf: 0 });
        const unknown = core(unknownPlan, 149, 3).summary;
        assert.equal(unknown.CONFIRMED_LEGAL, 3600);
        assert.equal(unknown.INSUFFICIENT_EVIDENCE, 7200);

        await page.locator('#newOvertimeAbsence').click();
        const form = page.locator('#overtimeAbsenceForm');
        await form.locator('[name=establishmentId]').selectOption(branch);
        await form.locator('[name=employeeIds]').selectOption(employee);
        for (const [field, value] of Object.entries({ from: '2026-11-09', through: '2026-11-09',
            source: 'Συνθετικό αρχείο ελέγχου', evidenceVersion: 'v1' })) await form.locator('[name=' + field + ']').fill(value);
        await form.locator('[name=reviewed]').check();
        await form.getByRole('button', { name: 'Καταχώριση επιβεβαίωσης' }).click();
        await waitContains(page, '#overtimeAbsenceRows', 'Συνθετικό αρχείο ελέγχου');
        const active = core(await preview('2026-11-09', '2026-11-09'), 149, 3, false, '2026-11-09').summary;
        assert.deepEqual([active.CONFIRMED_LEGAL, active.SPECIAL_APPROVAL, active.CONFIRMED_ILLEGAL],
            [3600, 0, 7200]);
        const csrf = await page.locator('#overtimeApprovals').getAttribute('data-token');
        const invalid = await send(page, route + '/absence', { establishmentId: branch, employeeIds: [],
            from: '2026-01-01', through: '2026-10-15', source: 'Καθολική δήλωση', evidenceVersion: 'v1', reviewed: true }, csrf);
        assert.equal(invalid.status, 400);
        const conflicting = await send(page, route + '/absence', { establishmentId: branch, employeeIds: [employee],
            from: '2026-10-13', through: '2026-10-13', source: 'Ασυμφωνία', evidenceVersion: 'v1', reviewed: true }, csrf);
        assert.equal(conflicting.status, 409);
        if (screenshots) await page.screenshot({ path: path.join(screenshots, 'apousia-kalypsis.png'), fullPage: true });
        await page.getByRole('button', { name: 'Ακύρωση επιβεβαίωσης' }).click();
        await page.locator('#overtimeActionForm [name=reason]').fill('Ακύρωση συνθετικού τεκμηρίου');
        await page.locator('#overtimeActionForm button').first().click();
        await waitContains(page, '#overtimeAbsenceRows', 'Ακύρωση συνθετικού τεκμηρίου');
        const after = core(await preview('2026-11-09', '2026-11-09'), 149, 3, false, '2026-11-09').summary;
        assert.deepEqual([after.CONFIRMED_LEGAL, after.SPECIAL_APPROVAL, after.INSUFFICIENT_EVIDENCE],
            [3600, 0, 7200]);
        assert.equal((await store.history(scope)).length, 1);
    });
}

module.exports = { run };
