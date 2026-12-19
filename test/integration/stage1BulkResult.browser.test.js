'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');

const source = fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js', 'utf8');
const renderer = source.slice(source.indexOf('function renderWeeklyHrStage1BulkResult('),
    source.indexOf('async function completeWeeklyHrStage1BulkFromUi('));
const swal = source.slice(source.indexOf('const employmentReviewSwalCommonClasses'),
    source.indexOf('\n}', source.indexOf('function employmentReviewSwal(')) + 2);

test('bulk completion result fits desktop and narrow viewports with accessible actions', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route('**/*', route => route.abort());
        await page.setContent('<nav id="sidebar" style="width:220px;position:fixed;inset:0 auto 0 0"></nav>');
        await page.addStyleTag({ path: 'public/css/main.css' });
        await page.addScriptTag({ path: require.resolve('sweetalert2') });
        await page.addScriptTag({ content: `
            const escapeHtml = value => String(value);
            const formatStage1DateKey = value => String(value || '');
            const currentCanonicalLifecyclePayloads = [];
            const completed = [];
            for (let index = 0; index < 11; index++) {
                const scope = { employee_id: String(index), ypokatasthma: '0000',
                    week_start: '2026-09-07', week_end: '2026-09-13' };
                completed.push({ scope, status: 'COMPLETED' });
                currentCanonicalLifecyclePayloads.push({ scope, lifecycle_projection: { stages: { stage1: {
                    pending_dates: index < 5 ? ['2026-09-08'] : [],
                    reviewed_possible_leave_dates: index === 0 ? ['2026-09-08'] : []
                } } } });
            }
            ${swal}
            ${renderer}
            window.showResult = (partial = false) => {
                const results = [...completed];
                if (partial) results[10] = { ...results[10], status: 'FAILED' };
                void employmentReviewSwal({ ...renderWeeklyHrStage1BulkResult({
                    requested_count: results.length, completed_count: partial ? 10 : 11,
                    failed_count: partial ? 1 : 0, results
                }), animation: false });
            };` });
        for (const [width, height] of [[1920, 1080], [1680, 1050], [1600, 900], [1440, 900],
            [1280, 1024], [1280, 800], [1280, 720], [360, 360]]) {
            await page.setViewportSize({ width, height });
            for (const sidebarOpen of [true, false]) {
                await page.evaluate(open => {
                    document.querySelector('#sidebar').hidden = !open;
                    showResult();
                }, sidebarOpen);
                const popup = page.locator('.weekly-hr-stage1-result-popup');
                assert.equal(await popup.locator('.swal2-title').textContent(), 'Ολοκληρώθηκε το Στάδιο 1');
                assert.deepEqual(await popup.locator('dd').allTextContents(), ['11/11', '5']);
                assert.equal(await popup.locator('.swal2-icon.swal2-success').isVisible(), true);
                const box = await popup.boundingBox();
                const button = await popup.locator('.swal2-confirm').boundingBox();
                assert.ok(box.width <= Math.min(600, width - 16) + 1);
                assert.ok(button.y >= 0 && button.y + button.height <= height);
                await page.evaluate(() => Swal.close());
            }
        }
        await page.evaluate(() => showResult(true));
        const popup = page.locator('.weekly-hr-stage1-result-popup');
        assert.equal(await popup.locator('.swal2-icon.swal2-warning').isVisible(), true);
        assert.match(await popup.locator('.swal2-title').textContent(), /Μερική ολοκλήρωση/);
        assert.equal(await popup.locator('dd').first().textContent(), '10/11');
        assert.ok(await popup.locator('.table-responsive').evaluate(el => el.scrollWidth > el.clientWidth));
        await popup.locator('.swal2-confirm').click();
    } finally { await browser.close(); }
});
