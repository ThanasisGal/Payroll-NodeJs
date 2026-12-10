'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const acorn = require('acorn');
const { chromium } = require('playwright');
const source = fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js', 'utf8');
const view = fs.readFileSync('views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs', 'utf8');
const names = new Set(['renderEmploymentPeriodControl', 'syncEmploymentPeriodActionsVisibility',
    'correctiveFormContext','calculateCorrectivePayroll', 'buildCorrectiveDerivedPreviewHtml', 'correctiveRowKey', 'correctiveDate', 'correctiveTime',
    'correctiveMinutes', 'correctivePayableMinutes', 'correctiveIntervals', 'correctiveComparison',
    'renderIntervalCell', 'intervalTextHtml', 'pairNo', 'hasMeaningfulValue', 'escapeHtml', 'correctiveDeltaLabels',
    'employmentReviewSwalCommonClasses', 'mergeEmploymentReviewSwalClasses', 'employmentReviewSwal']);
const script = acorn.parse(source, { ecmaVersion: 'latest' }).body
    .filter(node => names.has(node.id?.name) || node.declarations?.some(decl => names.has(decl.id.name)))
    .map(node => source.slice(node.start, node.end)).join('\n');

test('Chromium: corrective menu state matrix and submission assessment checkbox', { timeout: 30000 }, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    const panel = view.slice(view.indexOf('<div id="employmentPeriodControlPanel"'), view.indexOf('<% } else { %>'));
    await page.setContent(`<!doctype html><html lang="el"><body><aside id="sidebarMenu">Μενού</aside><main><div class="container-fluid mt-3 employment-review-page-shell">${panel}<select id="reviewEmployee"><option value="">—</option><option value="0001">0001 — Δοκιμή</option></select></div></main></body></html>`);
    await page.addStyleTag({ path: 'public/css/bootstrap.min.css' });
    await page.addStyleTag({ path: 'public/css/main.css' });
    await page.addScriptTag({ path: 'public/js/bootstrap.bundle.min.js' });
    await page.addScriptTag({ path: 'node_modules/sweetalert2/dist/sweetalert2.all.min.js' });
    await page.addScriptTag({ path: 'public/js/ergazomenoi/programmata/employmentReviewNumbers.js' });
    await page.addScriptTag({ content: `let currentReviewRowsScope=null,currentReviewRows=[];let currentEmploymentPeriodControl; let editable = true;
        const employmentPeriodModeLabels = {}, employmentSubmissionTimelinessLabels = {};
        const formatPolicyPreviewDate = value => value || '', userCanReviewEdit = () => editable;
        const renderEmploymentReviewPendingNotice = () => {}, currentCorrectiveBranch = () => '0000';
        const loadResults = async () => {}, loadEmploymentPeriodControl = async () => {};
        const csrfToken = 'synthetic';\n${script}` });
    const ids = ['openCorrectivePayrollBtn', 'calculateCorrectivePayrollBtn', 'closeCorrectivePayrollBtn', 'postCorrectivePayrollBtn'];
    const scenarios = [
        ['OPEN', null, false, false, true, []], ['LOCKED', null, false, false, true, []],
        ['FINALIZED', null, false, true, true, [ids[0]]],
        ['FINALIZED', 'ACTIVE', false, true, true, [ids[1]]],
        ['FINALIZED', 'ACTIVE', true, true, true, ids.slice(1, 3)],
        ['FINALIZED', 'CLOSED', true, true, true, [ids[0]]],
        ['FINALIZED', null, false, false, true, []], ['FINALIZED', 'ACTIVE', true, true, false, []]
    ];
    const sizes = [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[800,600]];
    for (const [width, height] of sizes) for (const sidebarOpen of [false, true]) {
        await page.setViewportSize({ width, height });
        const actual = await page.evaluate(async ({ sidebarOpen, scenarios, ids }) => {
            document.querySelector('aside').hidden = !sidebarOpen;
            document.querySelector('main').style.marginLeft = sidebarOpen ? '230px' : '0';
            const result = [];
            for (const [status, corrective, delta, open, edit] of scenarios) {
                editable = edit;
                renderEmploymentPeriodControl({ status, index_readiness: { ready: open },
                    allowed_actions: { open_corrective: open }, corrective_case: corrective && { status: corrective, has_delta: delta } });
                const buttons = ids.filter(id => !document.getElementById(id).classList.contains('d-none'));
                const dropdown = document.getElementById('employmentPeriodActionsDropdown');
                if (!dropdown.parentElement.classList.contains('d-none')) {
                    const menu = bootstrap.Dropdown.getOrCreateInstance(dropdown);
                    menu.show();
                    await menu._popper.update();
                    document.getAnimations().forEach(animation => animation.finish());
                    for (const id of buttons) {
                        const rect = document.getElementById(id).getBoundingClientRect();
                        if (!rect.width || rect.left < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1)
                            throw Error(`${id} is inaccessible at ${innerWidth}x${innerHeight}: ${JSON.stringify(rect.toJSON())}`);
                    }
                    bootstrap.Dropdown.getOrCreateInstance(dropdown).hide();
                }
                result.push(buttons);
            }
            return result;
        }, { sidebarOpen, scenarios, ids });
        assert.deepEqual(actual, scenarios.map(x => x.at(-1)));
    }
    for (const checked of [false, true]) {
        await page.evaluate(() => {
            currentEmploymentPeriodControl = { corrective_case: { case_id: 'synthetic' } };
            window.calls = [];
            window.fetch = async (url, options) => {
                window.calls.push({ url, body: JSON.parse(options.body) });
                if (!url.endsWith('/corrective/calculate')) throw Error('Unexpected request');
                return { ok: true, json: async () => ({ success: true, before: [], after: [],
                    delta: { totals: {} }, preview_fingerprint: 'a'.repeat(64) }) };
            };
            window.flow = calculateCorrectivePayroll();
        });
        const checkbox = page.getByLabel('Απαιτείται νέα υποβολή στην ΕΡΓΑΝΗ', { exact: true });
        assert.equal(await checkbox.isChecked(), false);
        if (checked) await checkbox.check();
        await page.locator('#correctiveEmployee').selectOption('0001');
        await page.locator('#correctiveDate').fill('2026-11-05');
        await page.locator('#correctiveReason').fill('Συνθετική δοκιμή');
        await page.getByRole('button', { name: 'Προεπισκόπηση αποτελεσμάτων' }).click();
        await page.getByRole('button', { name: 'Έγκριση και αποθήκευση διορθωμένου αποτελέσματος' }).click();
        await page.getByRole('heading', { name: 'Αποθηκεύτηκε το διορθωμένο αποτέλεσμα', exact: true }).waitFor();
        const calls = await page.evaluate(() => window.calls);
        assert.equal(calls.length, 2);
        assert.equal(calls[0].body.preview_only, true);
        assert.equal(calls[1].body.confirmed, true);
        assert.ok(calls.every(call => call.body.requires_new_submission === checked));
        await page.evaluate(async () => { Swal.close(); await window.flow; });
    }
});
