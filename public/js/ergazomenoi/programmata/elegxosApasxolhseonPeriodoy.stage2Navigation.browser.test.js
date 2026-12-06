'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const navigation = source.slice(source.indexOf('async function reviewWeeklyHrStage2Exception('),
    source.indexOf('\nfunction renderWeeklyHrStage2BulkSummary('));
const weekKey = source.slice(source.indexOf('function stage3WeekKey('),
    source.indexOf('\nfunction stage3PayloadForItem('));

test('HR navigation preserves employee, week and exact pending date in Chromium', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        for (const [width, height] of [[1920,1080],[1680,1050],[1600,900],[1440,900],
            [1280,1024],[1280,800],[1280,720],[800,600]]) {
            await page.setViewportSize({ width, height });
            for (const sidebar of [true, false]) {
                await page.setContent(`<main style="margin-left:${sidebar ? 230 : 0}px">
                    <div class="collapse" id="employmentReviewStage3Collapse">
                    <section class="stage3-week-group" data-stage3-week-key="first|2026-09-28|2026-10-04"><div data-stage3-row-id="first">0001</div></section>
                    <section class="stage3-week-group" data-stage3-week-key="target|2026-10-05|2026-10-11"><div data-stage3-row-id="wrong-week">0005 άλλη εβδομάδα</div></section>
                    <section class="stage3-week-group" data-stage3-week-key="target|2026-09-28|2026-10-04"><div tabindex="-1" data-stage3-row-id="other-date">30/09</div><div tabindex="-1" data-stage3-row-id="target-date">29/09</div></section>
                    </div></main>`);
                await page.addScriptTag({ path: path.resolve(__dirname, '../../bootstrap.bundle.min.js') });
                await page.addScriptTag({ content: `${weekKey}\n${navigation}\n
                    window.cancelledAutoOpen = 0;
                    window.cancelEmploymentReviewCurrentStageAutoOpen = () => cancelledAutoOpen++;
                    window.escapeHtml = value => String(value);
                    window.formatStage1DateKey = value => String(value);
                    window.currentEmploymentReviewLifecyclePresentation = {stages:{STAGE3:{pending_items:[
                        {row_id:'other-date',date:'2026-09-30'}, {row_id:'target-date',date:'2026-09-29'}]}}};
                    window.employmentReviewSwal = async options => { window.notice=options; return {isConfirmed:window.confirmNavigation}; };
                    window.command = {resolution_route:'STAGE3_HUMAN_DECISION',employee_id:'target',employee_kodikos:'0005',week_start:'2026-09-28',week_end:'2026-10-04',dates:['2026-09-29']};` });
                assert.equal(await page.evaluate(async () => {
                    window.confirmNavigation = false;
                    return reviewWeeklyHrStage2Exception(command);
                }), false);
                assert.equal(await page.locator('#employmentReviewStage3Collapse').getAttribute('class'), 'collapse');
                assert.equal(await page.evaluate(async () => {
                    window.confirmNavigation = true;
                    return reviewWeeklyHrStage2Exception(command);
                }), true);
                await page.waitForFunction(() => document.activeElement?.dataset.stage3RowId === 'target-date');
                const result = await page.evaluate(() => ({active:document.activeElement.dataset.stage3RowId,
                    notice:notice.html,cancelled:cancelledAutoOpen}));
                assert.equal(result.active, 'target-date');
                assert.match(result.notice, /0005/);
                assert.match(result.notice, /2026-09-29/);
                assert.match(result.notice, /Δεν αποθηκεύτηκε καμία αλλαγή/);
                assert.equal(result.cancelled, 1);
                // The already-open path must retain the same exact target.
                await page.evaluate(() => reviewWeeklyHrStage2Exception(command));
                assert.equal(await page.evaluate(() => document.activeElement.dataset.stage3RowId), 'target-date');
                // Missing cases must never fall back to another employee.
                assert.equal(await page.evaluate(() => reviewWeeklyHrStage2Exception({...command,employee_id:'missing'})), false);
                assert.match(await page.evaluate(() => notice.html), /Αναζήτηση/);
            }
        }
        await page.close();
    } finally { await browser.close(); }
});
