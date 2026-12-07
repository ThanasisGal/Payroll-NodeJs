'use strict';
// Real Chromium, real view/CSS/Swal and the unchanged reconstruction FRONTEND.
// All HTTP responses are synthetic; no app bootstrap, dotenv, Atlas or real POST.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const ejs = require('ejs');
const { chromium } = require('playwright');
const { createDiagnostics, TELEMETRY_PATH } = require('../../../../server/utils/employmentReviewPerformance');
const root = path.resolve(__dirname, '../../../..');
const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const historical = source.slice(source.indexOf('async function runHistoricalReconstruction()'),
    source.indexOf('function currentCorrectiveBranch()'));
const view = ejs.render(fs.readFileSync(path.join(root,
    'views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs'), 'utf8'), {
    userRole: 'HR', csrfToken: 'synthetic-token', companyId: 'synthetic-company',
    periodRec: { apo: '2026-10-01', eos: '2026-10-31' }, script: () => '#'
}).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const fixture = `
const csrfToken = 'synthetic-token';
const currentEmploymentPeriodControl = {allowed_actions:{historical_reassess:false}};
const historicalReconstructionDefaultReasons = {reconstruction:'PRIVATE_REASON_DO_NOT_LOG',reassessment:'synthetic'};
function getActiveEmploymentReviewScope(){return {ypokatasthma:'0000',apo_hmeromhnia:'2026-10-01',eos_hmeromhnia:'2026-10-31'};}
function employmentReviewSwal(options){return Swal.fire(options);}
function renderEmploymentPeriodControl(){document.getElementById('employmentPeriodControlStatus').textContent='synthetic refreshed';}
function renderPolicyPreviewGroups(){document.getElementById('employmentPeriodControlMessage').textContent='PRIVATE_NAME_DO_NOT_LOG';}
async function loadEmploymentPeriodControl(){await (await fetch('/api/prodhlomena-oraria/review/period-control/current')).json();renderEmploymentPeriodControl();}
async function loadResults(){const payload=await (await fetch('/api/prodhlomena-oraria/review')).json();renderEmploymentPeriodControl(payload.period_control);renderPolicyPreviewGroups();return true;}
${historical}
document.getElementById('historicalReconstructionBtn').addEventListener('click',()=>runHistoricalReconstruction().catch(()=>{}));
`;
async function main() {
    const records = [], d = createDiagnostics({ env: { NODE_ENV: 'development',
        PAYROLL_EMPLOYMENT_REVIEW_PERFORMANCE_ENABLED: 'true' }, writeLine: line => records.push(JSON.parse(line)) });
    let posts = 0, failTelemetry = 0;
    const app = express(); app.use(d.middleware); app.use(express.json());
    app.post(TELEMETRY_PATH, (req, res) => {
        if (failTelemetry > 0) { failTelemetry--; return res.sendStatus(503); }
        return d.telemetry(req, res);
    });
    app.post('/api/prodhlomena-oraria/review/period-control/historical-reconstruction/authorize', (_req, res) => {
        posts++; res.status(201).json({ success: true, historical_reconstruction_version: 1 });
    });
    app.post('/ergazomenoi/programmata/calcApasxolhseisPeriodoy', (_req, res) => {
        posts++; res.json({ success: true });
    });
    app.get('/api/prodhlomena-oraria/review/period-control/current', (_req, res) => res.json({ success: true }));
    app.get('/api/prodhlomena-oraria/review', (_req, res) => res.json({ success: true }));
    app.get('/bootstrap.css', (_req, res) => res.sendFile(path.join(root, 'public/css/bootstrap.min.css')));
    app.get('/main.css', (_req, res) => res.sendFile(path.join(root, 'public/css/main.css')));
    app.get('/swal.js', (_req, res) => res.sendFile(require.resolve('sweetalert2/dist/sweetalert2.all.min.js')));
    app.get('/fixture.js', (_req, res) => res.type('js').send(fixture));
    app.get('/diagnostics.js', (_req, res) => res.sendFile(path.join(__dirname, 'employmentReviewPerformance.js')));
    app.get('/', (_req, res) => res.type('html').send(`<!doctype html><html><head>
        <link rel="stylesheet" href="/bootstrap.css"><link rel="stylesheet" href="/main.css">
        <style>.test-host{width:var(--test-width,100%)} .dropdown-menu{display:block;position:static}
        #employmentPeriodControlPanel,#employmentPeriodControlActions,#historicalReconstructionBtn{display:block!important}</style>
        </head><body><main class="test-host">${view}</main>
        <script src="/swal.js"></script><script src="/fixture.js"></script></body></html>`));
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        const sizes = process.env.PAYROLL_DIAGNOSTICS_BROWSER_QUICK === 'true' ? [[1280,720]] :
            [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[960,640]];
        for (const [width, height] of sizes) for (const sidebar of [false, true]) {
            await page.setViewportSize({ width, height }); await page.goto(origin);
            await page.evaluate(sidebar => document.querySelector('.test-host').style.setProperty(
                '--test-width', sidebar ? 'calc(100% - 260px)' : '100%'), sidebar);
            const before = await page.locator('.employment-review-page-shell').boundingBox();
            await page.addScriptTag({ url: origin + '/diagnostics.js' });
            const after = await page.locator('.employment-review-page-shell').boundingBox();
            assert.deepEqual(after, before, `diagnostics changed geometry ${width} sidebar=${sidebar}`);
            const priorPosts = posts;
            await page.locator('#historicalReconstructionBtn').evaluate(button => button.click());
            await page.locator('.swal2-popup').waitFor({ state: 'visible' });
            await page.waitForTimeout(70);
            assert.equal(posts, priorPosts, 'opening a confirmation must never issue a mutation POST');
            await page.locator('.swal2-cancel').click();
            await page.waitForFunction(() => window.__payrollPerformanceLastAction?.outcome === 'cancelled');
            assert.equal(posts, priorPosts);
            assert.ok(await page.evaluate(() => window.__payrollPerformanceLastAction.metrics.modalOpenMs > 0));
        }
        await page.setViewportSize({ width: 1280, height: 720 }); await page.goto(origin);
        await page.addScriptTag({ url: origin + '/diagnostics.js' });
        await page.locator('#historicalReconstructionBtn').evaluate(button => button.click());
        await page.locator('.swal2-popup').waitFor({ state: 'visible' }); await page.waitForTimeout(90);
        await page.locator('.swal2-confirm').click();
        await page.locator('.swal2-title').filter({ hasText: 'Ιστορική ανακατασκευή ολοκληρώθηκε' }).waitFor();
        assert.equal(await page.evaluate(() => window.__payrollPerformanceLastAction || null), null,
            'full ready must wait for the final blocking dialog to close');
        await page.waitForTimeout(80); await page.locator('.swal2-confirm').click();
        await page.waitForFunction(() => window.__payrollPerformanceLastAction?.outcome === 'ready');
        await page.waitForFunction(() => window.__payrollPerformanceDiagnostics.loggingHealthy === true);
        const report = await page.evaluate(() => window.__payrollPerformanceLastAction);
        assert.equal(report.operation, 'historical_reconstruction'); assert.equal(report.requests.length, 3);
        assert.equal(report.functions.runHistoricalReconstruction.calls, 1);
        assert.equal(report.functions.loadResults.calls, 1);
        assert.ok(report.metrics.confirmToReadyMs > 0); assert.ok(report.metrics.humanWaitMs > 0);
        assert.ok(report.metrics.renderFunctionMs > 0);
        const backend = records.filter(record => record.type === 'backend_request' && record.actionId === report.actionId);
        assert.equal(backend.length, 3);
        assert.deepEqual(new Set(backend.map(item => item.requestId)), new Set(report.requests.map(item => item.requestId)));
        assert.ok(!JSON.stringify(records).includes('PRIVATE_REASON_DO_NOT_LOG'));
        assert.ok(!JSON.stringify(records).includes('PRIVATE_NAME_DO_NOT_LOG'));
        failTelemetry = 1;
        await page.evaluate(() => {
            const clock = document.createElement('span'); document.body.append(clock);
            setInterval(() => { clock.textContent = String(Date.now()); }, 20);
            setInterval(() => fetch('/api/usage/heartbeat').catch(() => {}), 50);
            return loadResults();
        });
        await page.waitForFunction(() => window.__payrollPerformanceLastAction?.operation === 'review_action');
        const recoveredId = await page.evaluate(() => window.__payrollPerformanceLastAction.actionId);
        await page.reload();
        await page.addScriptTag({ url: origin + '/diagnostics.js' });
        await page.waitForFunction(() => window.__payrollPerformanceDiagnostics.loggingHealthy === true);
        assert.equal(records.filter(item => item.type === 'frontend_action' && item.actionId === recoveredId).length, 1);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ chromium: true, geometryCases: sizes.length * 2,
            cancellationDoesNotPost: true, correlatedHttpRequests: backend.length,
            frontendSpans: Object.keys(report.functions), piiExcluded: true, realDatabaseAccess: false,
            backgroundDoesNotBlock:true, queueSurvivesReloadAnd503:true, acknowledgedExactlyOnce:true }));
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
