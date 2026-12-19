'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const { chromium } = require('playwright');
const { root, locals } = require('../fixtures/responsiveForms');
const { strip } = require('../helpers/responsiveFormsBrowser');

const sizes = [[1920,1080], [1680,1050], [1600,900], [1440,900], [1280,1024], [1280,800], [1280,720], [390,700]];
const props = { ...locals, userRole: 'HR', companyId: '0001', csrfToken: 'isolated',
    script: () => 'about:blank', periodRec: { apo: '2026-12-01', eos: '2026-12-31' } };
const scope = { period_start: '2026-12-01', period_end: '2026-12-31', ypokatasthma: '0000' };
const row = { _id: 'isolated', employee_id: 'employee-one', interim_review: true,
    interim_evidence: { from: '2026-12-01', through: '2026-12-14', day: 'synthetic-day', week: 'synthetic-week' },
    interim_week_status: 'OPEN_WEEK_PENDING_COMPLETION', hmeromhnia: '2026-12-14', ypokatasthma: '0000',
    kodikos: '001', eponymo: 'ΣΥΝΘΕΤΙΚΟΣ', onoma: 'ΕΡΓΑΖΟΜΕΝΟΣ', ores_ergasias_apologistika: 8 };
const payload = { success: true, interim_calculation: { from: '2026-12-01', through: '2026-12-14', weeks: [
    { status: 'OPEN_WEEK_PENDING_COMPLETION', week_start: '2026-12-14', week_end: '2026-12-20' },
    { status: 'COMPLETE', week_start: '2026-12-07', week_end: '2026-12-13' }
] }, period_control: { success: true, effective_mode: 'NORMAL', scope, allowed_actions: {} },
employee_group: { limit: '50', page: 1, groups: 1, population: 'synthetic-group', window: 1, windows: 1,
    employees: 1, total_employees: 1, displayed_employees: 1 },
rows: [row, { ...row, _id: 'isolated-complete', hmeromhnia: '2026-12-10', interim_week_status: 'COMPLETE' }] };

test('C: real Chromium renders interim review and hides monthly actions at each viewport and sidebar state', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/*', route => route.abort());
    await page.clock.setFixedTime(new Date('2026-12-15T09:00:00+02:00'));
    const sidebar = strip(await ejs.renderFile(path.join(root, 'views/partials/sidebar.ejs'), props));
    const review = strip(await ejs.renderFile(path.join(root, 'views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs'), props));
    await page.setContent('<div class="container-fluid"><div class="row">' + sidebar +
        '<main id="testContent" class="col-md-9 ms-sm-auto col-lg-10 main-transparent payroll-form-layout">' + review + '</main></div></div>');
    for (const asset of ['public/css/bootstrap.min.css', 'public/css/main.css', 'public/css/navTabs.css',
        'public/css/ergazomenoi/employmentReviewDayLeaveDropdown.css']) {
        await page.addStyleTag({ path: path.join(root, asset) });
    }
    await page.addScriptTag({ path: path.join(root, 'node_modules/jquery/dist/jquery.js') });
    await page.addScriptTag({ path: path.join(root, 'public/js/bootstrap.bundle.min.js') });
    await page.addScriptTag({ path: path.join(root, 'node_modules/sweetalert2/dist/sweetalert2.all.js') });
    for (const source of ['employmentReviewGuidance', 'employmentReviewGuidanceUi', 'employmentReviewNumbers', 'employmentTimeReadProjection',
        'accountingControlResult',
        'elegxosApasxolhseonPeriodoy']) {
        await page.addScriptTag({ path: path.join(root, 'public/js/ergazomenoi/programmata', source + '.js') });
    }
    const result = await page.evaluate(async data => {
        const requests = [];
        window.interimTestRequests = requests;
        window.fetch = async (url, options) => {
            requests.push({ url: String(url), body: options?.body });
            let body = data;
            if (url.includes('interim_indicator=true')) {
                body = { success: true, scope: data.period_control.scope, status: 'OPEN', interim_eligible: true };
            } else if (url.startsWith('/api/prodhlomena-oraria/review/interim-repo-transfer')) {
                body = { success: true, source: '2026-12-12', target: '2026-12-10', fingerprint: 'synthetic-pair' };
            } else if (url.startsWith('/api/prodhlomena-oraria/review/canonical-decisions/current')) {
                body = { success: true, scope: { employee_kodikos: '001', ypokatasthma: '0000',
                    week_start: '2026-12-07', week_end: '2026-12-13' },
                    employee: { kodikos: '001' }, canonical: { status: 'NEEDS_HR_DECISION', reasons: [] },
                    index_readiness: { ready: true }, supported_actions: { card_documentary: true },
                    applicability: 'NOT_FOUND' };
            } else if (url.startsWith('/api/prodhlomena-oraria/review/canonical-decisions?')) {
                body = { success: true, records: [] };
            }
            return { ok: true, json: async () => body };
        };
        document.getElementById('eos_hmeromhnia').value = '2026-12-14';
        document.getElementById('ypokatasthma_stathera_advanced').value = '0000';
        document.getElementById('canReviewEdit').value = '1';
        const success = await loadResults();
        return { success, requests, effectiveLimit: currentEmployeeGroupParams?.get('employee_limit') };
    }, payload);
    assert.ok(result.success, errors.join('\n'));
    assert.equal(result.requests.find(request => request.url.includes('calculation_mode=INTERIM')).url,
        '/api/prodhlomena-oraria/review?apo_hmeromhnia=2026-12-01&eos_hmeromhnia=2026-12-14&ypokatasthma=0000&kodikos=&page=1&limit=5000&employee_limit=auto&employee_page=1&calculation_mode=INTERIM');
    assert.equal(result.effectiveLimit, '50');
    assert.equal(await page.locator('#employmentEmployeeLimit').inputValue(), 'auto');
    assert.equal(await page.locator('#employmentEmployeeLimit option:checked').innerText(), 'Αυτόμ.');
    assert.match(await page.locator('#employmentEmployeeLimit').getAttribute('title'), /Αυτόματο όριο: 50/);
    assert.equal(await page.locator('#resultsTable .employee-detail-row').count(), 2);
    for (const [width, height] of sizes) for (const open of [true, false]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(sidebarOpen => {
            document.getElementById('sidebarMenu').classList.toggle('d-none', !sidebarOpen);
            document.getElementById('testContent').style.width = sidebarOpen ? '' : '100%';
        }, open);
        const info = await page.locator('#employmentPeriodControlMessage').evaluate(node => ({
            text: node.textContent, fits: node.scrollWidth <= node.clientWidth + 2, visible: Boolean(node.offsetHeight)
        }));
        assert.match(info.text, /Ενδιάμεσος έλεγχος έως 14\/12\/2026/);
        assert.match(info.text, /Εκκρεμεί εβδομαδιαία εκκαθάριση/);
        assert.ok(info.fits && info.visible, `${width} × ${height}, sidebar ${open}`);
        assert.ok(await page.locator('#employmentEmployeeGroups').evaluate(node =>
            node.offsetHeight > 0 && node.scrollWidth <= node.clientWidth + 2), `${width} × ${height}, sidebar ${open}`);
        assert.equal(await page.locator('#finalizeEmploymentPeriodBtn').isVisible(), false);
        assert.equal(await page.locator('#submitFinalWTODayilyABtn').isVisible(), false);
        assert.equal(await page.locator('#employmentReviewWorkflowProgress').count(), 0);
        assert.equal(await page.locator('#recalculateInterimEmploymentBtn').isVisible(), true);
    }
    await page.locator('.employee-group-row').click();
    await page.locator('#resultsTable .employee-detail-row').filter({ hasText: '14/12/2026' }).click();
    await page.locator('#detailsModal.show').waitFor({ timeout: 3000 }).catch(error => {
        throw new Error([error.message, ...errors].join('\n'));
    });
    assert.equal(await page.locator('#saveRecordBtn').isVisible(), true);
    assert.equal(await page.locator('#interimRepoTransferBtn').count(), 0);
    assert.equal(await page.locator('#edit_repo_apologistika').isDisabled(), true);
    await page.locator('#detailsModal .btn-close').click();
    await page.locator('#detailsModal').waitFor({ state: 'hidden' });
    await page.locator('#resultsTable .employee-detail-row').filter({ hasText: '10/12/2026' }).click();
    await page.locator('#detailsModal.show').waitFor();
    assert.equal(await page.locator('#edit_repo_apologistika').isEnabled(), true);
    await page.locator('#interimRepoTransferBtn').click();
    await page.locator('.swal2-popup').filter({ hasText: 'Μεταφορά ΡΕΠΟ' }).waitFor();
    const transfer = await page.evaluate(() => JSON.parse(window.interimTestRequests
        .find(entry => entry.url.endsWith('/interim-repo-transfer')).body));
    assert.deepEqual(transfer, { ypokatasthma: '0000', employee_kodikos: '001', week_start: '2026-12-07',
        interim_row_id: 'isolated-complete', interim_day: 'synthetic-day', interim_week: 'synthetic-week' });
    await page.locator('.swal2-cancel').click();
    await page.locator('#interimCanonicalDecisionBtn').click();
    await page.locator('#canonicalDecisionModal.show #canonicalDecisionType').waitFor();
    assert.equal(await page.locator('#canonicalDecisionType').inputValue(), 'CARD_VERIFICATION_PENDING');
    assert.deepEqual(errors, []);

});
