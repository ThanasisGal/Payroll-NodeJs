'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { readFile, mkdir } = require('node:fs/promises');
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');
const express = require('express');
const ejs = require('ejs');
const mongoose = require('mongoose');
const { chromium } = require('playwright');
const { YpokatasthmataModel, PasswordsModel } = require('../../server/models/companies');
const { calculateEmploymentTime } = require('../../server/services/ergazomenoi/employmentTimeCalculationService');
const { projectEmploymentTimeResult } = require('../../server/services/ergazomenoi/employmentTimeResultProjection');
const { loadWtoOvertimeDataset } = require('../../server/services/ergazomenoi/wtoOvertimeDatasetService');
const { buildWtoOvertimePayload } = require('../../server/services/ergazomenoi/wtoOvertimeSubmissionService');
const { claimWtoSubmission } = require('../../server/services/ergazomenoi/wtoSubmissionCoverageService');
const { createWtoOvertimeController, previewFingerprint } = require('../../server/controllers/ergazomenoi/wtoOvertimeController').__testHooks;
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { projectStoredFrozenReview, applyVersionedCorrectiveReview } = require('../../server/services/ergazomenoi/apasxoliseisStoredReviewReadService');
const { buildEmploymentReviewReportProjection, buildEmploymentReviewWorkbook, buildEmploymentReviewPdf } =
    require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const { addDays, monday, localBoundary } = require('../../server/services/ergazomenoi/employmentTimeIntervals');
const { week, declarationEvidence, range, regression30, DATES } = require('../../server/services/ergazomenoi/fixtures/employmentTimeCalculationFixtures');
const shared = require('../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');

const branch = '0001', date = '2026-10-12';
const octoberOpen = Date.parse('2026-11-18T12:00:00+02:00') / 1000;
const octoberClosed = Date.parse('2026-12-01T00:00:00+02:00') / 1000;
const id = () => new mongoose.Types.ObjectId();
const root = path.resolve(__dirname, '../..');

function calculation({ day = date, minutes = 360, annual = 100, source, holidays, approvals = [], declared = false } = {}) {
    const dates = Array.from({ length: 7 }, (_, index) => addDays(monday(day), index));
    const input = week([], { dates, workdays: 6, holidays });
    input.intervals = source || [range(day, '06:00', 480 + minutes, day >= '2026-10-25' ? '+02:00' : '+03:00')];
    input.evidence = declarationEvidence(input, { usedSeconds: annual * 3600, mode: 'RETROSPECTIVE',
        declarations: declared, approvals });
    input.evidence.annual[0].before = localBoundary(dates[0], 0);
    if (declared) input.evidence.declarations = input.intervals.map(span => ({
        ...span, active: true, mode: 'RETROSPECTIVE', received: span.end + 1
    }));
    return calculateEmploymentTime(input);
}

function daily(result, day = date) {
    const summary = result.days.find(value => value.date === day);
    return { ...summary, version: result.version, ruleVersion: result.ruleVersion, unit: result.unit, timeZone: result.timeZone,
        asOf: octoberOpen, dayRole: 'REGULAR', intervals: result.intervals.filter(value => value.date === day) };
}

async function setup(db, name, rows = []) {
    const bind = model => db.connection.models[model.modelName] ?? db.connection.model(model.modelName, model.schema, model.collection.name);
    const Branch = bind(YpokatasthmataModel), Password = bind(PasswordsModel), company = id();
    const scope = { team: 'SYNTHETIC_1405B_' + name, company_kod: String(company), ypokatasthma: branch };
    await db.models.companies.collection.insertOne({ _id: company, team: scope.team, kod: 'SYN', eponymia: 'Συνθετική εταιρεία' });
    await Branch.collection.insertOne({ team: scope.team, companykod_object: String(company), kodikos: branch, perigrafh: 'Κεντρικό' });
    await Password.collection.insertOne({ team: scope.team, companykod_object: String(company), kodikos: '0002', username: 'MOCK_ONLY', password: 'MOCK_ONLY' });
    const data = rows.map(([day, result, code = '0001']) => ({
        ...scope, _id: id(), kodikos: code, hmeromhnia: new Date(day),
        ergani_pipeline: { calculation_pending: false, cards_pending: false },
        kathgoria_ergasias_apologistika: 'ΕΡΓ', ...projectEmploymentTimeResult(result)
    }));
    const codes = [...new Set(data.map(row => row.kodikos))];
    if (codes.length) await db.models.employees.collection.insertMany(codes.map(code =>
        ({ ...scope, kodikos: code, afm: '90000' + code, eponymo: 'Συνθετικός', onoma: code })));
    if (data.length) await db.models.schedule.collection.insertMany(data);
    const models = { YpokatasthmataModel: Branch, ErgazomenoiModel: db.models.employees, ProdhlomenaOrariaModel: db.models.schedule,
        ErgazomenoiErganhModel: db.models.protocols, periodControlModel: db.models.periods,
        frozenModel: db.models.frozen, correctiveModel: db.models.corrections };
    const load = (asOf = octoberOpen, from = date, to = date) => loadWtoOvertimeDataset({ scope, models, asOf,
        environment: 'trial', input: { from_date: from, to_date: to, ypokatasthma: branch } });
    return { scope, data, models, Password, load };
}

function actualPayload(dataset) {
    return dataset.payload?.WTOS.WTO[0].Ergazomenoi.ErgazomenoiWTO.flatMap(item => item.ErgazomenosAnalytics.ErgazomenosWTOAnalytics)
        .map(item => [item.f_from, item.f_to]) || [];
}

function protocol(fixture, from, to, { protocol = 'SYN-1', document_status = 'ACTIVE', submission_status = 'SUCCESS',
    submitDate = '2026-11-02T09:00:00+02:00', relates, date: day = date } = {}) {
    const payload = buildWtoOvertimePayload({ branch, canonicalRows: [{ date: day, afm: '900000001',
        eponymo: 'Συνθετικός', onoma: '0001', f_from: from, f_to: to, f_type: 'ΥΠ' }] });
    if (relates) Object.assign(payload.WTOS.WTO[0], { f_rel_protocol: relates, f_rel_date: '02/11/2026' });
    return { team: fixture.scope.team, companykod_object: new mongoose.Types.ObjectId(fixture.scope.company_kod),
        ypokatasthma_kodikos: branch, submission_code: 'WTOOvA', environment: 'trial', protocol, document_status,
        submission_status, is_final: submission_status === 'SUCCESS', submit_date: new Date(submitDate),
        employment_period_start: new Date(day), employment_period_end: new Date(day), request_payload: payload };
}

async function freeze(db, fixture, entries, from, through) {
    const scope = { ...fixture.scope, period_start: new Date(from), period_end: new Date(through) };
    const built = buildEmploymentPeriodFrozenSnapshot({ dailyResults: entries, scope });
    const frozen = id();
    await db.models.frozen.collection.insertOne({ ...scope, _id: frozen, frozen_snapshot: built.snapshot,
        frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint, snapshot_schema_version: built.snapshot_schema_version });
    await db.models.periods.collection.insertOne({ ...scope, status: 'FINALIZED', frozen_snapshot_id: frozen,
        frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint });
    return { ...built, frozen, scope };
}

function responder() {
    return { statusCode: 200, status(value) { this.statusCode = value; return this; },
        json(value) { this.body = value; return this; } };
}

async function run(t, db) {
    const current = daily(calculation());
    const main = await setup(db, 'main', [[date, current]]);
    await t.test('180/240 historical caps, 6:00 and 4:01, annual remaining 1:00 and exhausted annual balance', async () => {
        for (const [label, day, minutes, annual, eligible, illegal] of [
            ['six', date, 360, 100, 240, 120], ['fourOne', date, 241, 100, 240, 1],
            ['historic', '2025-10-13', 241, 100, 180, 61], ['oneLeft', date, 180, 149, 60, 120],
            ['exhausted', date, 180, 150, 0, 180]
        ]) {
            const result = daily(calculation({ day, minutes, annual }), day);
            const test = await setup(db, label, [[day, result]]);
            const response = await test.load(day < date ? Date.parse('2025-11-01T12:00:00Z') / 1000 : octoberOpen, day, day);
            assert.equal(response.response.total_submittable_seconds, eligible * 60, label);
            assert.equal(response.response.rows[0].grouped_seconds.illegal, illegal * 60, label);
            assert.equal(shared.read(test.data[0]).actual, (480 + minutes) * 60, label);
            assert.equal(test.data[0].ores_paranomhs_yperorias_apologistika, illegal / 60, label);
            if (label === 'six') assert.deepEqual(actualPayload(response), [['14:00', '18:00']]);
            if (label === 'historic') assert.deepEqual(actualPayload(response), [['14:00', '17:00']]);
        }
        const closed = await main.load(octoberClosed);
        assert.equal(closed.payload, null);
        assert.ok(closed.response.rows[0].spans.some(item => item.state === 'DEADLINE_EXPIRED'));
        const inconsistent = structuredClone(current);
        inconsistent.intervals.find(item => item.submissionStatus === 'SUBMITTABLE').submissionBounds.annualRemainingSeconds = 3600;
        const guarded = await setup(db, 'guard', [[date, inconsistent]]);
        const rejected = await guarded.load();
        assert.equal(rejected.payload, null);
        assert.ok(rejected.response.rows[0].spans.some(item => item.state === 'GENERAL_LIMIT_UNVERIFIED'));
    });

    await t.test('40% and 60% four combinations from the same authority; special and sub-minute stay out of payload', async () => {
        const dates = ['2026-10-26', '2026-10-28'];
        const source = dates.map(day => range(day, '13:58', 484, '+02:00'));
        const options = { day: dates[0], source, holidays: [dates[1]], declared: true };
        const proofs = source.map(span => ({ start: span.end - 240, end: span.end, sourceRef: 'synthetic-approval',
            allowAnnualExcess: true, verified: true }));
        for (const [kind, annual] of [['general', 0], ['special', 150]]) {
            const result = calculation({ ...options, annual, approvals: kind === 'special' ? proofs : [] });
            const sample = await setup(db, kind, dates.map(day => [day, daily(result, day)]));
            const shown = await sample.load(octoberOpen, dates[0], dates[1]);
            assert.equal(shown.payload, null);
            const actual = Object.fromEntries(shared.columns.filter(column => column.kind === kind).map(column =>
                [column.variant, shown.response.rows.reduce((total, row) => total + row.seconds_by_field[column.field], 0)]));
            assert.deepEqual(actual, { DAY: 120, NIGHT: 120, HOLIDAY: 120, HOLIDAY_NIGHT: 120 });
            if (kind === 'special') assert.ok(shown.response.rows.every(row => row.spans.every(span => span.state === 'SPECIAL_SCHEMA_PENDING')));
        }
        const subMinute = daily(calculation({ minutes: 45 + 1 / 60 }));
        const sample = await setup(db, 'seconds', [[date, subMinute]]);
        const shown = await sample.load();
        assert.equal(shown.payload, null);
        assert.ok(shown.response.rows[0].spans.some(span => span.state === 'PRECISION_SCHEMA_PENDING' && span.seconds === 2701));
        const overnight = daily(calculation({ source: [range(date, '14:00', 660)] }));
        const crossing = await setup(db, 'midnight', [[date, overnight]]);
        const checked = await crossing.load();
        assert.equal(checked.payload, null);
        assert.ok(checked.response.rows[0].spans.some(span => span.state === 'MIDNIGHT_SCHEMA_PENDING'));
    });

    await t.test('separate intervals, union of protocol coverage, cancelled, replaced and uncertain protocols', async () => {
        const result = daily(calculation({ source: [range(date, '10:00', 525), range(date, '20:00', 45)] }));
        const fixture = await setup(db, 'coverage', [[date, result]]);
        const prior = await fixture.load();
        assert.deepEqual(actualPayload(prior), [['18:00', '18:45'], ['20:00', '20:45']]);
        assert.equal(prior.response.total_submittable_seconds, 5400);
        const collection = db.models.protocols.collection;
        await collection.insertMany([
            protocol(fixture, '18:00', '18:20'), protocol(fixture, '18:05', '18:25', { protocol: 'SYN-2' }),
            protocol(fixture, '20:00', '20:45', { protocol: 'SYN-CANCELLED', document_status: 'CANCELLED' })
        ]);
        const part = await fixture.load();
        assert.deepEqual(actualPayload(part), [['18:25', '18:45'], ['20:00', '20:45']]);
        assert.equal(part.response.total_covered_seconds, 1500);
        await collection.insertOne(protocol(fixture, '20:15', '20:30', { protocol: 'SYN-REPLACE', relates: 'SYN-1' }));
        const replaced = await fixture.load();
        assert.deepEqual(actualPayload(replaced), [['18:00', '18:05'], ['18:25', '18:45'], ['20:00', '20:15'], ['20:30', '20:45']]);
        await collection.insertOne(protocol(fixture, '20:30', '20:45', { protocol: 'SYN-UNKNOWN', submission_status: 'TEMPORARY' }));
        const uncertain = await fixture.load();
        assert.deepEqual(actualPayload(uncertain), [['18:00', '18:05'], ['18:25', '18:45'], ['20:00', '20:15']]);
        assert.equal(uncertain.response.rows[0].coverage_unknown_seconds, 900);
        assert.equal((await collection.countDocuments({ team: fixture.scope.team })), 5);
    });

    await t.test('mock submission claims once, rejects stale source, and preserves legal and illegal results', async () => {
        const Log = db.models.protocols;
        await Log.createIndexes();
        let uploads = 0;
        const controller = createWtoOvertimeController({ localDatabase: db.database, datasetModels: main.models,
            CompaniesModel: db.models.companies, PasswordsModel: main.Password, ErgazomenoiErganhModel: Log,
            now: () => octoberOpen * 1000,
            claimWtoSubmission: options => claimWtoSubmission({ ...options, connection: db.connection, transactionRunner: db.tx,
                serialize: ({ session }) => db.models.companies.collection.updateOne({ _id: new mongoose.Types.ObjectId(main.scope.company_kod) },
                    { $inc: { synthetic_submission_fence: 1 } }, { session }) }),
            uploadJsonDocumentToErgani: async ({ payload }) => {
                uploads++;
                assert.deepEqual(actualPayload({ payload }), [['14:00', '18:00']]);
                return { success: true, submission: { code: 'WTOOvA', id: 233 }, id: 'TEST', protocol: 'SYN-REAL-MOCK',
                    submitDate: '18/11/2026 14:00:00', raw: {} };
            },
            saveWtoOvertimePdf: async () => ({}) });
        const req = { body: { ypokatasthma: branch, from_date: date, to_date: date }, programmataAccessScope: main.scope,
            session: { userId: String(id()), userRole: 'HR' } };
        const receive = async (action, input = req) => { const res = responder(); await controller[action](input, res); return res; };
        const preview = await receive('preview');
        assert.equal(preview.statusCode, 200);
        const make = fingerprint => ({ ...req, body: { ...req.body, request_id: 'synthetic-test-request', preview_fingerprint: fingerprint } });
        const row = main.data[0];
        await db.models.schedule.updateOne({ _id: row._id }, { $set: { 'employment_time_result.provenance': { revision: 'updated' } } });
        const stale = await receive('submit', make(preview.body.preview_fingerprint));
        assert.equal(stale.statusCode, 409);
        assert.equal(uploads, 0);
        const fresh = await receive('preview');
        const sent = await receive('submit', make(fresh.body.preview_fingerprint));
        assert.equal(sent.statusCode, 201, JSON.stringify(sent.body));
        assert.equal(uploads, 1);
        assert.equal((await receive('submit', make(fresh.body.preview_fingerprint))).statusCode, 409);
        assert.equal(uploads, 1);
        const stored = await db.models.schedule.findById(row._id).lean();
        assert.equal(shared.read(stored).grouped.illegal, 7200);
        assert.equal((await receive('preview')).body.total_covered_seconds, 14400);
        await Log.updateOne({ team: main.scope.team, protocol: 'SYN-REAL-MOCK' }, { $set: { is_cancelled: true, document_status: 'CANCELLED' } });
        const renewed = await receive('preview');
        assert.notEqual(renewed.body.preview_fingerprint, fresh.body.preview_fingerprint);
        assert.equal((await receive('submit', make(fresh.body.preview_fingerprint))).statusCode, 409);
        assert.equal((await receive('submit', make(renewed.body.preview_fingerprint))).statusCode, 201);
        assert.equal(uploads, 2);
    });

    await t.test('frozen precedence across months, approved correction, legacy open view, loan exclusion and export parity', async () => {
        const september = '2026-09-28';
        const result = daily(calculation({ day: september, minutes: 60 }), september);
        const fixture = await setup(db, 'frozen', [[september, result], [date, current],
            [date, current, '0002']]);
        const owned = fixture.data.find(row => row.kodikos === '0001' && +row.hmeromhnia === +new Date(date));
        const legacy = { ...fixture.data[0], employment_time_result: undefined, ores_nominhs_yperorias_apologistika: 1 };
        const archived = await freeze(db, fixture, [owned, fixture.data.at(-1)], '2026-10-01', '2026-10-31');
        await freeze(db, fixture, [legacy], '2026-09-01', '2026-09-30');
        await db.models.schedule.updateOne({ _id: owned._id }, { $set: { 'employment_time_result.actualSeconds': 1 } });
        await db.models.employees.updateOne({ team: fixture.scope.team, kodikos: '0002' }, { $set: {
            afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: false,
            hmnia_enarxhs_daneismoy: new Date(date), hmnia_lhxhs_daneismoy: new Date(date)
        } });
        const amended = { ...owned, ...projectEmploymentTimeResult(daily(calculation({ minutes: 241 }))) };
        const corrected_result = { daily_results: [amended, fixture.data.at(-1)] };
        await db.models.corrections.collection.insertOne({ ...archived.scope, status: 'CLOSED', closed_at: new Date(),
            baseline_snapshot_reference: archived.frozen, baseline_fingerprint: archived.frozen_snapshot_fingerprint,
            corrected_result, corrected_result_fingerprint: hashCanonical(corrected_result) });
        const view = await fixture.load(octoberOpen, september, date);
        assert.deepEqual(view.response.rows.map(row => [row.date, row.employee_code, row.legacy]), [
            [september, '0001', true], [date, '0001', false]
        ]);
        assert.equal(view.response.rows[1].grouped_seconds.illegal, 60);
        assert.deepEqual(actualPayload(view), [['14:00', '18:00']]);
        const original = projectStoredFrozenReview({ snapshot: archived.snapshot, scope: archived.scope });
        assert.equal(shared.read(original.rows[0]).grouped.illegal, 7200);
        applyVersionedCorrectiveReview(original, [amended]);
        assert.equal(shared.read(original.rows[0]).grouped.illegal, view.response.rows[1].grouped_seconds.illegal);
        const report = buildEmploymentReviewReportProjection({ rows: [original.rows[0]],
            metadata: { periodStart: date, periodEnd: date, companyName: 'Συνθετική', branch } });
        const workbook = buildEmploymentReviewWorkbook(report);
        const sheet = workbook.getWorksheet('ΑΚΡΙΒΕΙΑ ΧΡΟΝΟΥ');
        assert.equal(sheet.getRow(2).getCell('ores_paranomhs_yperorias_apologistika').value, view.response.rows[1].grouped_seconds.illegal);
        assert.equal(sheet.rowCount, 4);
        const pdf = buildEmploymentReviewPdf(report);
        const chunks = [];
        pdf.on('data', chunk => chunks.push(chunk));
        pdf.end();
        await once(pdf, 'end');
        assert.equal(Buffer.concat(chunks).subarray(0, 4).toString(), '%PDF');
    });

    await t.test('Regression #30 keeps confirmed sixth-day Sunday general overtime at zero', () => {
        const result = calculateEmploymentTime(regression30());
        const sunday = daily(result, DATES[6]);
        assert.equal(sunday.categories.SIXTH, 475 * 60);
        assert.equal(shared.read({ employment_time_result: sunday }).grouped.general, 0);
    });

    await t.test('Chromium and MongoDB timing for 11 and 80 workers with fixed read commands', async () => {
        await browserScenario(main, db, current, setup);
    });
}

module.exports = { run };

async function browserScenario(main, db, current, setupFixture) {
    const app = express();
    app.use('/static', express.static(path.join(root, 'public')));
    app.use(express.json());
    const sources = new Map([['main', main]]);
    for (const workers of [11, 80]) {
        sources.set(String(workers), await setupFixture(db, 'browser' + workers,
            Array.from({ length: workers }, (_, index) => [date, current, String(index + 1).padStart(4, '0')])));
    }
    const rootReview = path.join(root, 'public/js/ergazomenoi/programmata');
    const stage4 = await readFile(path.join(rootReview, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
    const presentation = stage4.slice(stage4.indexOf('function renderStoredStage4Time('), stage4.indexOf('function createEmptyTotals('));
    const metrics = new Map();
    app.post('/api/ergazomenoi/programmata/wto-overtime/preview', async (req, res) => {
        const fixture = sources.get(String(req.query.group || 'main'));
        if (!fixture) return res.sendStatus(404);
        let commands = 0;
        const client = db.connection.getClient();
        const count = event => { if (['find', 'aggregate', 'getMore', 'count'].includes(event.commandName)) commands++; };
        client.on('commandStarted', count);
        const start = performance.now();
        try {
            const data = await fixture.load();
            metrics.set(req.query.group, { db_ms: performance.now() - start, commands });
            res.json({ ...data.response, submission_mode: 'LOCAL_MOCK', preview_fingerprint: previewFingerprint(data) });
        } finally { client.off('commandStarted', count); }
    });
    const surround = (body, sidebar = true) => '<!doctype html><html lang="el"><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/static/css/bootstrap.min.css">' +
        '<style>.fixture{display:grid;grid-template-columns:' + (sidebar ? 'min(16rem,20vw) minmax(0,1fr)' : 'minmax(0,1fr)') +
        ';gap:1rem;padding:.75rem}.stage4-versioned-time{font-size:.875rem;overflow-wrap:anywhere;white-space:normal}</style>' +
        '<div class="fixture">' + (sidebar ? '<aside class="border rounded p-3">Έλεγχος Απασχολήσεων</aside>' : '') +
        '<main>' + body + '</main></div></html>';
    app.get('/overtime', async (req, res) => {
        const html = await ejs.renderFile(path.join(root, 'views/ergazomenoi/programmata/apologistikosPinakasYperorion.ejs'), {
            nonce: '', csrfToken: 'SYNTHETIC', companyName: 'Συνθετική εταιρεία', userPrivileges: { export: true },
            branches: [{ kodikos: branch, perigrafh: 'Κεντρικό' }], rec: {}, periodRec: {},
            script: name => '/static/js/' + name + (name.endsWith('.js') ? '' : '.js')
        });
        res.type('html').send(surround(html, req.query.sidebar !== 'closed'));
    });
    const special = daily(calculation({ minutes: 45, annual: 150, declared: true, approvals: [
        { ...range(date, '14:00', 45), verified: true, allowAnnualExcess: true }
    ] }));
    app.get('/stage4', async (req, res) => {
        const fixture = sources.get('11');
        const rows = await db.models.schedule.find(fixture.scope).sort({ kodikos: 1 }).lean();
        rows.push({ kodikos: 'Ειδική έγκριση', employment_time_result: special });
        res.type('html').send(surround(
            '<h1 class="h4">Στάδιο 4 · Αποτελέσματα Απασχολήσεων</h1><div class="table-responsive">' +
            '<table class="table table-sm"><thead><tr><th>Εργαζόμενος</th><th>Πραγματικές ώρες</th><th>Υπερωρίες</th></tr></thead>' +
            '<tbody id="stage4"></tbody></table></div>' +
            '<script src="/static/js/ergazomenoi/programmata/employmentTimeReadProjection.js"></script><script>' + presentation +
            '\nconst rows=' + JSON.stringify(rows).replace(/</g, '\\u003c') +
            ';document.getElementById("stage4").innerHTML=rows.map(row=>{const time=EmploymentTimeReadProjection.read(row);' +
            'return "<tr><td>"+row.kodikos+"</td><td>"+EmploymentTimeReadProjection.display(time.actual)+"</td><td>"+' +
            'renderStoredStage4Time(time)+"</td></tr>";}).join("");</script>', req.query.sidebar !== 'closed'));
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({ headless: true });
    const shots = process.env.PAYROLL_1405B_SCREENSHOTS;
    if (shots) await mkdir(shots, { recursive: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        let currentGroup = '11';
        await page.route('**/*', route => {
            const request = route.request();
            if (!request.url().startsWith(origin + '/')) return route.abort();
            if (request.url().endsWith('/api/ergazomenoi/programmata/wto-overtime/preview'))
                return route.continue({ url: request.url() + '?group=' + currentGroup });
            return route.continue();
        });
        for (const workers of ['11', '80']) {
            currentGroup = workers;
            await page.goto(origin + '/overtime');
            await page.locator('#wtoOvertimeBranch').selectOption(branch);
            await page.locator('#wtoOvertimeFrom').fill(date);
            await page.locator('#wtoOvertimeTo').fill(date);
            const start = performance.now();
            await page.locator('#wtoOvertimePreviewButton').click();
            await page.waitForFunction(count =>
                document.querySelectorAll('#wtoOvertimeRows tr').length === Number(count), workers);
            await page.waitForFunction(() => document.getElementById('wtoOvertimeRows')?.textContent.includes('14:00–18:00'));
            metrics.get(workers).browser_ms = performance.now() - start;
            if (shots && workers === '11') await page.screenshot({ path: path.join(shots, 'apologistikos-yperorion.png'), fullPage: true });
        }
        assert.equal(metrics.get('11').commands, metrics.get('80').commands);
        console.log('SYNTHETIC_1405B_TIMING', JSON.stringify([...metrics]));
        for (const [width, height] of [[1920,1080], [1680,1050], [1600,900], [1440,900],
            [1280,1024], [1280,800], [1280,720], [700,540]]) {
            await page.setViewportSize({ width, height });
            for (const sidebar of ['open', 'closed']) {
                await page.goto(origin + '/stage4?sidebar=' + sidebar);
                assert.equal(await page.locator('#stage4 tr').count(), 12);
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            }
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(origin + '/stage4');
        const specialRow = page.locator('#stage4 tr').last();
        await specialRow.locator('summary').click();
        assert.match(await specialRow.innerText(), /60%.*00:45/s);
        if (shots) await page.screenshot({ path: path.join(shots, 'stadio4-eidiki-egkrisi.png'), fullPage: true });
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
