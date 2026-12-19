'use strict';

// Own a temporary loopback MongoDB. Only the synthetic HTTP adapter is served.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');
const mongoose = require('mongoose');
const express = require('express');
const ejs = require('ejs');
const { chromium } = require('playwright');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { completeSyntheticEmploymentTerms } = require('../fixtures/employeeCompleteProfileFixture');
const { root, locals } = require('../fixtures/responsiveForms');
const { strip } = require('../helpers/responsiveFormsBrowser');
const { buildEmploymentPeriodFrozenSnapshot } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { COLLECTION: partsCollection, stageEmploymentFrozenSnapshot } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
const { packCorrectiveResult } = require('../../server/services/ergazomenoi/employmentCorrectiveSnapshotOverlayService');
const { hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { cardsPipelineState } = require('../../server/services/ergazomenoi/erganiDataPipelineService');
const controller = require('../../server/controllers/ergazomenoi/erganhController');
const { PeriodsModel } = require('../../server/models/stathera_arxeia');
const { CompaniesModel, YpokatasthmataModel } = require('../../server/models/companies');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');

const [binary, sizeText, output] = process.argv.slice(2);
const size = Number(sizeText);
assert.ok([11, 51, 2000].includes(size) && path.isAbsolute(binary) && output.startsWith('/tmp/'));
const id = () => new mongoose.Types.ObjectId();
const key = date => date.toISOString().slice(0, 10);
const day = n => new Date(Date.UTC(2026, 11, n));
const sampleDate = '2027-01-02T10:00:00+02:00';
const round = value => Math.round(value * 100) / 100;
const mib = value => round(value / 2 ** 20);
const activePeriod = { team: 'SYNTHETIC_PAGINATION', company_kod: String(id()), ypokatasthma: '0000', period_start: day(1), period_end: day(31) };
const { period_start, period_end, ...scope } = activePeriod;
const session = { userId: String(id()), userRole: 'HR', userStatus: 'A', userName: 'Synthetic HR',
    userTeam: scope.team, companyInUse: scope.company_kod, companyKodikos: '9000', yearInUse: '2026', periodInUse: '12', appDate: sampleDate.slice(0, 10) };
const report = { employees: size, rows: size * 31, matrix: [], browser: [], checks: [] };
const browserOnly = process.argv.includes('--browser-only');
const checksOnly = process.argv.includes('--checks-only');
const phase4b = process.argv.includes('--phase4b');
const phase4bParity = process.argv.includes('--phase4b-parity');

async function seed() {
    await Promise.all([
        PeriodsModel.collection.insertOne({ xrhsh: '2026', kodikos: '12', apo: day(1), eos: day(31) }),
        CompaniesModel.collection.insertOne({ _id: new mongoose.Types.ObjectId(scope.company_kod), team: scope.team,
            kod: '9000', apoysies_meionoyn_apodoxes: true, xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta: 0 }),
        YpokatasthmataModel.collection.insertOne({ team: scope.team, companykod_object: scope.company_kod, kodikos: '0000' }),
        ProdhlomenaOrariaModel.collection.createIndex({ team: 1, company_kod: 1, ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 }, { unique: true }),
        ProdhlomenaOrariaModel.collection.createIndex({ team: 1, company_kod: 1, ypokatasthma: 1, hmeromhnia: 1 }),
        ErgazomenoiModel.collection.createIndex({ team: 1, company_kod: 1, kodikos: 1 }),
        IstorikoProslhpseonAllagonModel.collection.createIndex({ team: 1, company_kod: 1, kodikos: 1 })
    ]);
    for (const model of [Period, require('../../server/models/apasxoliseisPeriodControlAudit'), Frozen,
        require('../../server/models/apasxoliseisPeriodCorrectiveCase'), require('../../server/models/apasxoliseisWeeklyHrWorkflowState'),
        require('../../server/models/apasxoliseisWeeklyHrWorkflowAudit')]) await model.createIndexes();
    const joined = new Date('2025-02-01');
    const employees = Array.from({ length: size }, (_, i) => ({ ...completeSyntheticEmploymentTerms(), ...scope, _id: id(),
        kodikos: String(i + 1).padStart(4, '0'), afm: String(100000000 + i), eponymo: 'ΣΥΝΘΕΤΙΚΟΣ', onoma: String(i + 1),
        hmeromhnia_proslhpshs: joined, oristikh_enhmerosh: true, energos: true, dialleima_entos_ektos_orarioy: true }));
    const history = employees.map(employee => ({ ...employee, _id: id(), afora_allagh_oron_ergasias: true, afora_proslhpsh: true,
        hmeromhnia_isxyos_oron_ergasias_apo: joined, hmeromhnia_isxyos_oron_ergasias_eos: null }));
    await ErgazomenoiModel.collection.insertMany(employees);
    await IstorikoProslhpseonAllagonModel.collection.insertMany(history);
    for (let n = 0; n <= 34; n++) {
        const date = day(n);
        const work = ![0, 6].includes(date.getUTCDay());
        await ProdhlomenaOrariaModel.collection.insertMany(employees.map(employee => {
            const hours = work ? 8 : 0;
            const start = work ? '08:00' : '', end = work ? '16:00' : '';
            const category = work ? 'ΕΡΓ' : 'ΑΝ';
            return { ...scope, _id: id(), kodikos: employee.kodikos, employee_id: employee._id, hmeromhnia: date,
                kathgoria_ergasias: category, kathgoria_ergasias_apologistika: category, repo: !work, repo_apologistika: !work,
                apo_ora_01: start, eos_ora_01: end, cards_apo_ora_01: start, cards_eos_ora_01: end,
                apo_ora_01_apologistika: start, eos_ora_01_apologistika: end, ores_ergasias: hours, cards_ores_ergasias: hours,
                ores_ergasias_apologistika: hours, ores_pragmatikhs_ergasias_apologistika: hours, is_locked: false,
                ergani_pipeline: { cards_pending: false, calculation_pending: false },
                effective_profile_resolved: { profile_employee_id: employee._id, profile_company_id: scope.company_kod,
                    hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40, mo_oron_hmerhsias_ergasias: 8,
                    typos_apasxolhshs: '0', typos_ebdomadas: '5HMERH' } };
        }));
    }
    await Period.collection.insertOne({ ...activePeriod, status: 'OPEN', version: 1,
        successful_calculation_version: 1, last_successful_calculation_at: new Date(sampleDate) });
    return { employees, history };
}

async function publish({ employees, history }, legacy = false) {
    const weeklyDailyResults = await ProdhlomenaOrariaModel.find(scope).lean();
    const dailyResults = weeklyDailyResults.filter(row => row.hmeromhnia >= day(1) && row.hmeromhnia <= day(31));
    const built = buildEmploymentPeriodFrozenSnapshot({ scope: activePeriod, dailyResults, weeklyDailyResults, employees, profileHistory: history });
    const requestId = 'synthetic-phase4-snapshot';
    const reason = 'Συνθετικό στιγμιότυπο';
    const staged = legacy ? { _id: id(), frozen_snapshot: built.snapshot } : await stageEmploymentFrozenSnapshot({
        connection: mongoose.connection, scope: activePeriod, requestId, reason, snapshot: built.snapshot });
    await Frozen.collection.insertOne({ ...activePeriod, ...staged, request_id: requestId, finalize_reason: reason,
        snapshot_schema_version: built.snapshot_schema_version, frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint });
    await Period.collection.updateOne(activePeriod, { $set: { status: 'FINALIZED', frozen_snapshot_id: staged._id,
        frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint } });
    report.snapshot = { parts: staged.storage_manifest?.parts.length, bytes: staged.storage_manifest?.partBytes };
}

async function serve() {
    const props = { ...locals, userRole: 'HR', companyId: scope.company_kod, csrfToken: 'isolated',
        script: () => 'about:blank', periodRec: { apo: key(day(1)), eos: key(day(31)) } };
    const view = strip(await ejs.renderFile(path.join(root, 'views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs'), props));
    const sidebar = strip(await ejs.renderFile(path.join(root, 'views/partials/sidebar.ejs'), props));
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.session = session; next(); });
    if (phase4b) {
        const script = '/public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js';
        const code = await fs.readFile(path.join(root, script.slice(1)));
        app.get(script, (req, res) => res.type('js').send(code));
    }
    app.use('/public', express.static(path.join(root, 'public')));
    app.use('/jquery', express.static(path.join(root, 'node_modules/jquery/dist')));
    app.use('/sweetalert', express.static(path.join(root, 'node_modules/sweetalert2/dist')));
    app.get('/', (req, res) => res.send('<!doctype html><meta charset="utf-8">' +
        ['bootstrap.min', 'main', 'navTabs', 'ergazomenoi/employmentReviewDayLeaveDropdown'].map(file =>
            `<link rel="stylesheet" href="/public/css/${file}.css">`).join('') +
        `<div class="container-fluid"><div class="row">${sidebar}<main id="testContent" class="col-md-9 ms-sm-auto col-lg-10 main-transparent payroll-form-layout">${view}</main></div></div>` +
        ['/jquery/jquery.min.js', '/public/js/bootstrap.bundle.min.js', '/sweetalert/sweetalert2.all.js',
            ...['employmentReviewGuidance', 'employmentReviewGuidanceUi', 'employmentReviewNumbers', 'accountingControlResult',
                'elegxosApasxolhseonPeriodoy.orphanQualityCheck', 'elegxosApasxolhseonPeriodoy'].map(file =>
                `/public/js/ergazomenoi/programmata/${file}.js`)].map(file => `<script src="${file}"></script>`).join('')));
    const endpoint = '/api/prodhlomena-oraria/review';
    app.get(endpoint, controller.getProdhlomenaOrariaForReview);
    app.post(`${endpoint}/period-control/:action`, controller.transitionEmploymentReviewPeriodControl);
    for (const [url, handler] of Object.entries({ 'period-control/current': 'getEmploymentReviewPeriodControl',
        'orphan-quality-check': 'getProdhlomenaOrariaOrphanQualityCheck', 'policies/preview': 'getProdhlomenaOrariaPolicyPreview',
        'policies/approvals': 'getProdhlomenaOrariaPolicyPreviewApprovals', 'policies/apply-dry-run': 'getProdhlomenaOrariaPolicyPreviewApplyDryRun',
        'repo-transfer-decisions/current': 'getWeeklyRepoTransferDecisions' })) app.get(`${endpoint}/${url}`, controller[handler]);
    app.get('/api/dropdown/ergazomenoi/kathgoria_adeias', (req, res) => res.json({ results: [] }));
    app.post('/ergazomenoi/programmata/calcApasxolhseisPeriodoy', (req, res, next) => {
        req.programmataAccessScope = { effectiveTeam: scope.team, companyId: scope.company_kod, ypokatasthma: '0000',
            dateRange: { startDate: new Date(req.body.apo_hmeromhnia), endDate: new Date(req.body.eos_hmeromhnia) } };
        next();
    }, controller.calcApasxolhseisPeriodoy);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, origin: `http://127.0.0.1:${server.address().port}`, endpoint };
}

async function main() {
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.set('sanitizeFilter', true);
    const db = await startApprovedProposalMongo(binary, { serverArgs: ['--wiredTigerCacheSizeGB', '0.5'] });
    const RealDate = global.Date;
    global.Date = new Proxy(RealDate, { construct(target, args, receiver) {
        return Reflect.construct(target, args.length ? args : [sampleDate], receiver);
    } });
    let server, browser, bench;
    const persist = () => fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
    try {
        mongoose.connection.setClient(db.connection.getClient());
        const fixture = await seed();
        const http = await serve();
        server = http.server;
        const url = `${http.origin}${http.endpoint}`;
        db.connection.getClient().on('commandStarted', ({ commandName, command }) => {
            if (!bench) return;
            bench.commands[commandName] = (bench.commands[commandName] || 0) + 1;
            if (bench.collections) {
                const key = `${commandName}:${command.collection || command[commandName]}`;
                bench.collections[key] = (bench.collections[key] || 0) + 1;
            }
        });
        async function read(from, to, limit, page = 1, population = '', mode = '') {
            const qs = new URLSearchParams({ apo_hmeromhnia: key(day(from)), eos_hmeromhnia: key(day(to)), ypokatasthma: '0000',
                employee_limit: limit, employee_page: limit === 'all' ? 1 : page,
                ...(limit === 'all' && page > 1 ? { employee_window: page } : {}), include_period_control: 'true', ...(population ? { employee_population: population } : {}),
                ...(mode ? { calculation_mode: mode } : {}) });
            const response = await fetch(`${url}?${qs}`);
            const body = await response.text();
            return { status: response.status, payload: JSON.parse(body), bytes: Buffer.byteLength(body), timing: response.headers.get('server-timing') };
        }
        if (phase4b) {
            browser = await chromium.launch({ headless: true });
            const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            await page.route('**/*', route => route.request().url().startsWith(http.origin + '/') ? route.continue() : route.abort());
            await page.clock.setFixedTime(new RealDate(sampleDate));
            await page.goto(http.origin);
            const requestDiagnostics = [];
            page.on('requestfinished', request => {
                const pathname = new URL(request.url()).pathname;
                if (!pathname.startsWith(http.endpoint)) return;
                requestDiagnostics.push((async () => {
                    const response = await request.response();
                    const size = await request.sizes();
                    return { path: pathname, httpMs: round(request.timing().responseEnd), bytes: size.responseBodySize,
                        spans: await response.headerValue('server-timing') };
                })());
            });
            const sizes = phase4bParity ? [[1, 31, '100', 1]] : size === 11 ? [[7, 13, '100', 1], [1, 31, '100', 1]] :
                [[1, 31, '50', 1], [1, 31, '50', 21], [1, 31, '50', 40],
                    [1, 31, '100', 1], [1, 31, '100', 11], [1, 31, '100', 20], [7, 13, '200', 1]];
            report.focus = [];
            const readFocusPage = async (from, to, limit, employeePage, employeePopulation = '') => page.evaluate(
                async ({ from, to, limit, employeePage, employeePopulation }) => {
                    document.getElementById('ypokatasthma_stathera_advanced').value = '0000';
                    document.getElementById('apo_hmeromhnia').value = from;
                    document.getElementById('eos_hmeromhnia').value = to;
                    document.getElementById('employmentEmployeeLimit').value = limit;
                    const workflow = document.querySelector('[data-workflow-stage-header="STAGE1"]');
                    const priorProgress = workflow?.firstElementChild;
                    performance.clearResourceTimings();
                    const start = performance.now();
                    let firstPaint;
                    let frame;
                    const detectNewRows = () => {
                        const first = workflow?.firstElementChild;
                        if (first && first !== priorProgress && workflow.getClientRects().length) {
                            firstPaint = performance.now() - start;
                        } else frame = requestAnimationFrame(detectNewRows);
                    };
                    frame = requestAnimationFrame(detectNewRows);
                    try {
                        if (!await loadResults({ employeePage, employeePopulation })) throw new Error('Search failed');
                        if (currentEmployeeGroup.page !== employeePage || !currentReviewRows.length) throw new Error('Incorrect group');
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        return { readyMs: performance.now() - start, firstPresentationFrameMs: firstPaint,
                            population: currentEmployeeGroup.population, rows: currentReviewRows.length };
                    } finally { cancelAnimationFrame(frame); }
                }, { from: key(day(from)), to: key(day(to)), limit, employeePage, employeePopulation });
            const population = new Map();
            for (const [from, to, limit, group] of sizes) {
                const scenario = `${from}:${to}:${limit}`;
                for (let run = 1; run <= (phase4bParity ? 1 : 5); run++) {
                    requestDiagnostics.length = 0;
                    const tracker = bench = { commands: {}, collections: {}, rss: process.memoryUsage().rss };
                    const watch = setInterval(() => { tracker.rss = Math.max(tracker.rss, process.memoryUsage().rss); }, 10);
                    let sample;
                    try { sample = await readFocusPage(from, to, limit, group, population.get(scenario)); }
                    finally { clearInterval(watch); bench = null; }
                    population.set(scenario, sample.population);
                    assert.equal(sample.rows, (to - from + 1) * Math.min(Number(limit), size));
                    const metric = { days: to - from + 1, limit, group, run, readyMs: round(sample.readyMs),
                        firstPresentationFrameMs: round(sample.firstPresentationFrameMs), requests: await Promise.all(requestDiagnostics),
                        mongoCommands: Object.values(tracker.commands).reduce((sum, n) => sum + n, 0),
                        commandBreakdown: tracker.commands, collections: tracker.collections,
                        peakNodeMiB: mib(Math.max(tracker.rss, process.memoryUsage().rss)) };
                    report.focus.push(metric);
                    await persist();
                    console.log('FOCUS', [size, metric.days, limit, group, run, metric.requests.find(item => item.path === http.endpoint)?.httpMs, metric.readyMs, metric.mongoCommands, metric.peakNodeMiB].join(' '));
                }
            }
            if (phase4bParity) {
                const params = new URLSearchParams({ apo_hmeromhnia: key(day(1)), eos_hmeromhnia: key(day(31)),
                    ypokatasthma: '0000', employee_limit: '100', employee_page: '1', include_period_control: 'true' });
                const legacy = await (await fetch(`${url}?${params}`)).json();
                params.set('compact_stage1', 'true');
                const compact = await (await fetch(`${url}?${params}`)).json();
                assert.deepEqual(compact.rows, legacy.rows);
                assert.deepEqual(compact.canonicalLifecycleProjections, legacy.canonicalLifecycleProjections);
                assert.equal(compact.storedStage1Payloads.length, legacy.storedStage1Payloads.length);
                for (const [index, item] of compact.storedStage1Payloads.entries()) {
                    const legacyItem = legacy.storedStage1Payloads[index];
                    const { lifecycle_projection, repo_undo_candidate_ids, repo_undo_items, ...detail } = legacyItem;
                    assert.deepEqual(item, detail);
                }
                for (const [width, height] of [[1920,1080], [1680,1050], [1600,900], [1440,900], [1280,1024], [1280,800], [1280,720], [390,700]]) {
                    await page.setViewportSize({ width, height });
                    for (const open of [true, false]) {
                        assert.ok(await page.evaluate(open => {
                            document.getElementById('sidebarMenu').classList.toggle('d-none', !open);
                            document.getElementById('testContent').style.width = open ? '' : '100%';
                            const results = document.getElementById('employmentEmployeeGroups');
                            return results.offsetHeight > 0 && results.scrollWidth <= results.clientWidth + 2;
                        }, open), `${width}x${height}, sidebar=${open}`);
                    }
                }
                report.checks.push('same daily rows, lifecycle and Stage 1 facts; responsive in both sidebar states');
                await persist();
            }
            if (size === 2000) {
                await readFocusPage(1, 31, '100', 1);
                const result = await page.evaluate(async () => {
                    const header = document.querySelector('#resultsTable .employee-group-row');
                    const selector = `#resultsTable .employee-detail-row[data-group-id="${header.dataset.groupId}"]`;
                    const initially = document.querySelectorAll(selector).length;
                    header.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
                    const expanded = [...document.querySelectorAll(selector)].filter(row => !row.classList.contains('d-none')).length;
                    await loadPreparedWeeklyHrStage1();
                    const restored = [...weeklyHrStage1Payloads.values()].every(item => Boolean(item.lifecycle_projection));
                    return { initially, expanded, restored, stage1Count: weeklyHrStage1Payloads.size };
                });
                assert.deepEqual(result, { initially: 0, expanded: 31, restored: true, stage1Count: 500 });
                report.checks.push('lazy keyboard expansion and reconstructed Stage 1 payloads');
                await persist();
            }
            return;
        }
        async function matrix(state) {
            for (const [from, to] of [[7, 13], [1, 31]]) for (const limit of ['50', '100', '200', '500', 'all']) {
                global.gc?.();
                const batch = { state, days: to - from + 1, limit, samples: [] };
                const seen = new Set();
                let groups = 1, population = '';
                for (let index = 1; index <= groups; index++) {
                    const tracker = bench = { commands: {}, rss: process.memoryUsage().rss };
                    const watch = setInterval(() => { tracker.rss = Math.max(tracker.rss, process.memoryUsage().rss); }, 10);
                    const start = performance.now();
                    let readout;
                    try { readout = await read(from, to, limit, index, population); }
                    finally { clearInterval(watch); bench = null; }
                    const { payload, status, bytes, timing } = readout;
                    assert.equal(status, 200, JSON.stringify(payload).slice(0, 800));
                    const group = payload.employee_group;
                    groups = limit === 'all' ? group.windows : group.groups;
                    population ||= group.population;
                    assert.equal(group.population, population);
                    assert.equal(group.total_employees, size);
                    const unique = new Set(payload.rows.map(row => row.kodikos));
                    assert.equal(unique.size, group.displayed_employees);
                    assert.equal(payload.rows.length, unique.size * (to - from + 1));
                    for (const code of unique) { assert.ok(!seen.has(code), code); seen.add(code); }
                    batch.samples.push({ page: index, elapsedMs: round(performance.now() - start), bytes,
                        mongoCommands: Object.values(tracker.commands).reduce((total, x) => total + x, 0), commands: tracker.commands,
                        peakNodeMiB: mib(Math.max(tracker.rss, process.memoryUsage().rss)),
                        frozenReadMs: Number(timing?.match(/review_frozen_slice;dur=([\d.]+)/)?.[1]) || null, timing });
                }
                assert.equal(seen.size, size);
                batch.totalMs = round(batch.samples.reduce((sum, item) => sum + item.elapsedMs, 0));
                report.matrix.push(batch);
                await persist();
                console.log('MATRIX', state, batch.days, limit, batch.totalMs, batch.samples[0]?.elapsedMs);
            }
        }
        async function useBrowser(state) {
            browser ||= await chromium.launch({ headless: true });
            const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.route('**/*', route => route.request().url().startsWith(http.origin + '/') ? route.continue() : route.abort());
            await page.clock.setFixedTime(new RealDate(sampleDate));
            await page.goto(http.origin);
            for (const [from, to] of [[7, 13], [1, 31]]) for (const limit of ['50', '100', '200', '500', 'all']) {
                const elapsedMs = await page.evaluate(async ({ from, to, limit }) => {
                    document.getElementById('ypokatasthma_stathera_advanced').value = '0000';
                    document.getElementById('apo_hmeromhnia').value = from;
                    document.getElementById('eos_hmeromhnia').value = to;
                    document.getElementById('employmentEmployeeLimit').value = limit;
                    const start = performance.now();
                    if (!await loadResults({ employeePage: 1 })) throw new Error('Search failed');
                    if (!currentReviewRows.length) throw new Error('Results unavailable');
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    return performance.now() - start;
                }, { from: key(day(from)), to: key(day(to)), limit });
                report.browser.push({ state, days: to - from + 1, limit, elapsedMs: round(elapsedMs) });
                await persist();
                console.log('BROWSER', state, to - from + 1, limit, round(elapsedMs));
            }
            for (const [width, height] of [[1920,1080], [1680,1050], [1600,900], [1440,900], [1280,1024], [1280,800], [1280,720], [390,700]]) {
                await page.setViewportSize({ width, height });
                for (const open of [true, false]) {
                    await page.evaluate(open => {
                        document.getElementById('sidebarMenu').classList.toggle('d-none', !open);
                        document.getElementById('testContent').style.width = open ? '' : '100%';
                    }, open);
                    assert.ok(await page.locator('#employmentEmployeeGroups').evaluate(node =>
                        node.offsetHeight > 0 && node.scrollWidth <= node.clientWidth + 2), `${width}x${height}, sidebar=${open}`);
                }
            }
            if (size === 51) {
                await page.selectOption('#employmentEmployeeLimit', '50');
                await page.waitForFunction(() => currentEmployeeGroup?.limit === '50');
                await page.click('#employmentNextGroup');
                await page.waitForFunction(() => currentEmployeeGroup?.page === 2);
                assert.equal(await page.locator('#employmentEmployeeGroupStatus').innerText(), 'Εργαζόμενος 51 από 51');
                await page.click('#employmentPreviousGroup');
                await page.waitForFunction(() => currentEmployeeGroup?.page === 1);
                await page.evaluate(() => { document.getElementById('kodikos').value = '0051'; });
                await page.click('#searchBtn');
                await page.waitForFunction(() => currentEmployeeGroup?.total_employees === 1);
                assert.equal(await page.locator('#employmentNextGroup').isDisabled(), true);
            }
            assert.deepEqual(errors, []);
            await page.close();
        }
        if (size === 11 && checksOnly) {
            report.smallCompany = [];
            for (const [from, to] of [[7, 13], [1, 31]]) {
                const params = new URLSearchParams({ apo_hmeromhnia: key(day(from)), eos_hmeromhnia: key(day(to)),
                    ypokatasthma: '0000', limit: '5000', include_period_control: 'true' });
                const start = performance.now();
                const legacyResponse = await fetch(`${url}?${params}`);
                const legacy = await legacyResponse.json();
                const legacyMs = performance.now() - start;
                const groupStart = performance.now();
                const { payload: grouped } = await read(from, to, '100');
                const groupedMs = performance.now() - groupStart;
                assert.equal(legacy.success, true);
                assert.equal(grouped.success, true);
                const facts = rows => rows.map(row => [row._id, row.ores_ergasias_apologistika,
                    row.ores_pragmatikhs_ergasias_apologistika, row.kathgoria_ergasias_apologistika]);
                assert.deepEqual(facts(grouped.rows), facts(legacy.rows));
                report.smallCompany.push({ days: to - from + 1, legacyMs: round(legacyMs), groupedMs: round(groupedMs) });
            }
        }
        if (size === 51 && !browserOnly) {
            const first = await read(7, 13, '50', 1, '', 'INTERIM');
            assert.equal(first.payload.employee_group.employees, 50, JSON.stringify(first.payload).slice(0, 600));
            assert.equal(first.payload.coverage.rows_current, 0);
            const second = await read(7, 13, '50', 2, first.payload.employee_group.population, 'INTERIM');
            assert.equal(second.payload.employee_group.employees, 1);
            assert.equal((await read(7, 14, '50', 2, first.payload.employee_group.population, 'INTERIM')).status, 409);
            const input = { apo_hmeromhnia: key(day(7)), eos_hmeromhnia: key(day(13)), ypokatasthmata_stathera: '0000',
                employee_limit: '50', employee_page: 2, employee_population: first.payload.employee_group.population };
            const send = async payload => (await fetch(http.origin + '/ergazomenoi/programmata/calcApasxolhseisPeriodoy', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, ...payload }) })).json();
            const plan = await send({ employee_batch: 'preview' });
            assert.ok(plan.success, JSON.stringify(plan));
            const command = { employee_batch: 'apply', employee_batch_index: 0, employee_batch_confirmation: plan.confirmation };
            const targets = { ...scope, kodikos: '0051', hmeromhnia: day(9) };
            const protectedDay = { ...scope, kodikos: '0001', hmeromhnia: day(8) };
            await ProdhlomenaOrariaModel.collection.updateOne(protectedDay, { $set: { is_locked: true, ores_ergasias_apologistika: 6 } });
            const protectedBefore = await ProdhlomenaOrariaModel.collection.findOne(protectedDay);
            await Period.collection.updateOne(activePeriod, { $set: {
                active_calculation_id: 'employee-batch:01234567-89ab-cdef-0123-456789abcdef',
                active_calculation_started_at: new Date('2027-01-02T07:40:00Z') } });
            const concurrent = await Promise.all([send(command), send(command)]);
            assert.equal(concurrent.reduce((sum, item) => sum + (item.recordsUpdated || 0), 0), 7, JSON.stringify(concurrent));
            assert.equal((await send(command)).recordsUpdated, 0);
            assert.deepEqual(await ProdhlomenaOrariaModel.collection.findOne(protectedDay), protectedBefore);
            const old = await ProdhlomenaOrariaModel.collection.findOne(targets);
            const changed = { ...old, cards_eos_ora_01: '17:00', cards_ores_ergasias: 9 };
            await ProdhlomenaOrariaModel.collection.updateOne(targets, { $set: { cards_eos_ora_01: changed.cards_eos_ora_01,
                cards_ores_ergasias: changed.cards_ores_ergasias, ergani_pipeline: cardsPipelineState(old, changed) } });
            const stale = await read(7, 13, '50', 2, first.payload.employee_group.population, 'INTERIM');
            assert.equal(stale.payload.coverage.rows_current, 0);
            assert.equal((await send(command)).recordsUpdated, 7);
            const after = await ProdhlomenaOrariaModel.collection.findOne(targets);
            assert.equal(after.ergani_pipeline.interim.fields.ores_pragmatikhs_ergasias_apologistika, 9);
            const fresh = await read(7, 13, '50', 2, first.payload.employee_group.population, 'INTERIM');
            assert.equal(fresh.payload.coverage.rows_current, 7, JSON.stringify(fresh.payload).slice(0, 600));
            assert.equal(await ProdhlomenaOrariaModel.countDocuments({ ...scope, 'ergani_pipeline.interim': mongoose.trusted({ $exists: true }) }), 7);
            assert.equal((await Period.findOne(activePeriod).lean()).successful_calculation_version, 1);
            report.checks.push('last non-full group, scope changes, transactional persistence, concurrent retry, interim coverage, card revision, preserved independent approval');
            const master = await ErgazomenoiModel.collection.findOne({ ...scope, kodikos: '0051' });
            await ErgazomenoiModel.collection.updateOne({ _id: master._id }, { $set: { oristikh_enhmerosh: false } });
            const staleRoster = await read(7, 13, '50', 2, first.payload.employee_group.population, 'INTERIM');
            assert.equal(staleRoster.payload.code, 'EMPLOYMENT_EMPLOYEE_POPULATION_CHANGED');
            await ErgazomenoiModel.collection.updateOne({ _id: master._id }, { $set: { oristikh_enhmerosh: true } });
            if (checksOnly) {
                await Period.collection.updateOne(activePeriod, { $set: { successful_calculation_version: 0 } });
                const lock = await fetch(`${url}/period-control/lock`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ypokatasthma: '0000', reason: 'Συνθετική δοκιμή', request_id: 'phase4-test-lock' }) });
                assert.equal(lock.status, 409, await lock.text());
                const full = { ...input, apo_hmeromhnia: key(day(1)), eos_hmeromhnia: key(day(31)),
                    employee_limit: 'all', employee_page: 1, employee_population: '' };
                const fullPlan = await send({ ...full, employee_batch: 'preview' });
                assert.ok(fullPlan.success && fullPlan.employee_group.employees === 51, JSON.stringify(fullPlan));
                const fullResult = await send({ ...full, employee_batch: 'apply', employee_batch_index: 0,
                    employee_batch_confirmation: fullPlan.confirmation });
                assert.ok(fullResult.success, JSON.stringify(fullResult));
                const coverage = await read(1, 31, 'all', 1, '', 'INTERIM');
                assert.equal(coverage.payload.coverage.rows_current, size * 31, JSON.stringify(coverage.payload.coverage));
                assert.ok(coverage.payload.interim_calculation.weeks.some(item => item.status !== 'COMPLETE'));
                assert.equal((await Period.findOne(activePeriod).lean()).successful_calculation_version, 0);
                const regularInterim = await send({ employee_batch: undefined, calculation_mode: 'INTERIM' });
                assert.equal(regularInterim.recordsUpdated, 0, JSON.stringify(regularInterim));
                assert.equal(await ProdhlomenaOrariaModel.countDocuments({ ...scope, hmeromhnia: day(32),
                    'ergani_pipeline.interim': mongoose.trusted({ $exists: true }) }), 0);
                report.checks.push('31 dates/all workers, ungrouped interim reuse, pending natural week, monthly lock blocked');
            }
        }
        if (!checksOnly) {
            if (!browserOnly) await matrix('OPEN');
            await useBrowser('OPEN');
        }
        await publish(fixture, size === 11);
        if (!checksOnly && !browserOnly) await matrix('FINALIZED');
        if (checksOnly) {
            const selected = await read(7, 13, '50');
            assert.equal(selected.payload.rows.length, Math.min(size, 50) * 7);
            assert.equal(selected.payload.finalized, true);
            const document = await Frozen.findOne(activePeriod).lean();
            const baseline = document.frozen_snapshot.daily_results;
            const changed = baseline.find(row => row.kodikos === '0001' && String(row.hmeromhnia).slice(0, 10) === key(day(9)));
            const corrected_result = { daily_results: baseline.map(row => row === changed
                ? { ...row, ores_ergasias_apologistika: 9 } : row), deviations: [] };
            const corrected_result_fingerprint = hashCanonical(corrected_result);
            const built = { corrected_result, corrected_result_fingerprint, corrective_delta: {
                rows: [{ key: `${changed.kodikos}|${changed.hmeromhnia.slice(0, 10)}`, payable_minutes: 60 }] } };
            const overlay = size === 11 ? built : packCorrectiveResult(document, built);
            await require('../../server/models/apasxoliseisPeriodCorrectiveCase').collection.insertOne({ ...activePeriod,
                case_id: 'phase4-synthetic-correction', status: 'CLOSED', opened_at: new Date(),
                baseline_snapshot_reference: document._id, baseline_fingerprint: document.frozen_snapshot_fingerprint, ...overlay });
            const corrected = (await read(7, 13, '50')).payload;
            assert.equal(corrected.corrective.corrective_delta.rows[0].payable_minutes, 60);
            const match = row => row.kodikos === changed.kodikos && String(row.hmeromhnia).slice(0, 10) === changed.hmeromhnia.slice(0, 10);
            assert.equal(corrected.rows.find(match).ores_ergasias_apologistika, 8);
            assert.equal(corrected.corrective.corrected_result.daily_results.find(match).ores_ergasias_apologistika, 9);
            report.checks.push(size === 11 ? 'legacy inline baseline and corrective result' : 'segmented baseline and authenticated corrective overlay');
            if (document.storage_manifest) {
                const first = document.storage_manifest.parts.find(part => part.section === 'daily_results');
                await mongoose.connection.collection(partsCollection).updateOne({ _id: first.id },
                    { $set: { 'rows.0.ores_ergasias_apologistika': 999 } });
                assert.equal((await read(7, 13, '50')).payload.code, 'FINALIZED_SNAPSHOT_PART_INTEGRITY');
                report.checks.push('selected snapshot part corruption rejected');
            }
        } else await useBrowser('FINALIZED');
        await persist();
    } finally {
        global.Date = RealDate;
        await browser?.close();
        if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
        await db.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
