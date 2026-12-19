'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { spawnSync } = require('node:child_process');
const { frontendSyntheticFunctions } = require('../../../test/fixtures/frontendSyntheticFunctions');
const readProjection = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const { buildEmploymentReviewReportProjection, buildEmploymentReviewWorkbook, buildEmploymentReviewPdf } =
    require('./apasxoliseisEmploymentReviewReportService');
const fields = readProjection.contractExcessColumns.map(column => column.field);
const source = readFileSync(require.resolve('../../../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy'), 'utf8');
const ui = { EmploymentTimeReadProjection: readProjection, EmploymentReviewNumbers: numbers, calculateHolidayDisplayHours: () => 0 };
const functions = ['stage4DayValues', 'renderStoredOvertimeDetails', 'createEmptyTotals', 'addRowToTotals', 'renderStoredOvertimeTotalsDetails'];
runInNewContext(frontendSyntheticFunctions(source, functions, Object.keys(ui)) + '\nObject.assign(this, {' + functions.join(',') + '});', ui);
const variants = ['DAY', 'NIGHT', 'HOLIDAY', 'HOLIDAY_NIGHT'];
const values = [1800, 900, 2700, 3600];
function row(date, buckets, { internal = 9000, overwork = 0 } = {}) {
    const eligible = Object.fromEntries(variants.map((variant, index) => [variant, buckets[index]]));
    const combinations = { CONTRACT_EXCESS: eligible, OVERWORK: { DAY: overwork }, CONFIRMED_LEGAL: {},
        CONFIRMED_ILLEGAL: {}, SPECIAL_APPROVAL: {}, BUSINESS_RULE_ILLEGAL: {} };
    return { hmeromhnia: date, kodikos: '0001', ypokatasthma: '0000', employeeName: 'ΣΥΝΘΕΤΙΚΗ ΔΟΚΙΜΗ',
        normal_v2_review: true, ores_ergasias_apologistika: 8, ores_pragmatikhs_ergasias_apologistika: 8,
        ores_yperergasias_apologistika: overwork / 3600,
        ...Object.fromEntries(fields.map((field, index) => [field, buckets[index] === null ? null : buckets[index] / 3600])),
        employment_time_result: { date, version: 'employment-time:v1', ruleVersion: 'GR-employment-time:2026-10:v6',
            unit: 'seconds', timeZone: 'Europe/Athens', coverage: 'CERTIFIED', dayRole: 'REGULAR',
            actualSeconds: 28800, recognizedSeconds: 28800, payableSeconds: 28800,
            intervals: [{ date, start: 0, end: 28800, seconds: 28800, category: 'REGULAR', dayRole: 'REGULAR' }],
            categories: { ADDITIONAL: 0, CONTRACT_EXCESS: internal, OVERTIME: 0, SIXTH: 0, SEVENTH: 0 },
            combinations, premiums: { nightSeconds: 0 }, pending: [] } };
}
function group(html) { return html.match(/<details class="stage4-analysis-group stage4-analysis-group--contract-excess"[\s\S]*?<\/details>/)?.[0]; }

test('Stage 4 uses the four eligible V2 values, handles zero and unknown, and totals once', () => {
    const positive = row('2026-11-02', values);
    positive[fields[0]] = 5; // a stale flat field cannot replace certified seconds
    const parts = ui.stage4DayValues(positive, 0);
    assert.deepEqual(fields.map(field => parts.analysis[field].seconds), values);
    assert.equal(parts.display.actual.seconds, 28800);
    assert.match(group(ui.renderStoredOvertimeDetails(parts.analysis)), /02:30 · 2,50/);
    const notEligible = row('2026-11-03', [0, 0, 0, 0], { internal: 1800 });
    const reallocated = row('2026-11-04', [0, 0, 0, 0], { internal: 0, overwork: 1800 });
    assert.match(group(ui.renderStoredOvertimeDetails(ui.stage4DayValues(notEligible, 0).analysis)), /00:00 · 0,00/);
    assert.equal(ui.stage4DayValues(reallocated, 0).analysis.ores_yperergasias_apologistika.seconds, 1800);
    const unknown = row('2026-11-05', [null, 0, 0, 0]);
    const pending = group(ui.renderStoredOvertimeDetails(ui.stage4DayValues(unknown, 0).analysis));
    assert.match(pending, /Εκκρεμεί/);
    assert.doesNotMatch(pending, /—/);
    const totals = ui.createEmptyTotals();
    [positive, notEligible, reallocated].forEach(entry => ui.addRowToTotals(totals, entry));
    assert.deepEqual(fields.map(field => totals.analysis[field].seconds), values);
    assert.equal(totals.display.actual.seconds, 3 * 28800);
    assert.match(group(ui.renderStoredOvertimeTotalsDetails(totals, '')), /02:30 · 2,50/);
    assert.equal(group(ui.renderStoredOvertimeDetails(ui.stage4DayValues(row('2026-10-31', values), 0).analysis)), undefined);
});

test('report totals, serialized Excel and rendered PDF expose eligible values and preserve October', async () => {
    const report = buildEmploymentReviewReportProjection({ rows: [row('2026-10-31', values),
        row('2026-11-02', values), row('2026-11-03', [null, 0, 0, 0]), row('2026-11-04', [0, 0, 0, 0])] });
    assert.equal(report.daily[0].values[fields[0]], undefined);
    assert.deepEqual(fields.map(field => report.daily[1].values[field]), [0.5, 0.25, 0.75, 1]);
    assert.deepEqual(fields.map(field => report.summary.totals[field]), [null, 0.25, 0.75, 1]);
    assert.deepEqual(fields.map(field => report.employees[0].totals[field]), [null, 0.25, 0.75, 1]);
    const workbook = buildEmploymentReviewWorkbook(report);
    const ExcelJS = require('exceljs');
    const roundTrip = new ExcelJS.Workbook();
    await roundTrip.xlsx.load(await workbook.xlsx.writeBuffer());
    const sheet = roundTrip.getWorksheet('ΥΠΕΡΒΑΣΗ ΣΥΜΒΑΤΙΚΟΥ ΩΡΑΡΙΟΥ');
    assert.equal(sheet.getRow(2).getCell(3).value, 0.5);
    assert.equal(sheet.getRow(2).getCell(7).value, 2.5);
    assert.equal(sheet.getRow(3).getCell(7).value, 'Εκκρεμεί');
    assert.equal(sheet.getRow(sheet.rowCount).getCell(3).value, 'Εκκρεμεί');
    const doc = buildEmploymentReviewPdf(report);
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    const output = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
    doc.end();
    await output;
    const buffer = Buffer.concat(chunks);
    assert.equal(buffer.subarray(0, 4).toString(), '%PDF');
    const pdf = spawnSync('pdftotext', ['-layout', '-', '-'], { input: buffer, encoding: 'utf8' });
    if (pdf.error?.code !== 'ENOENT') {
        assert.equal(pdf.status, 0, pdf.stderr);
        assert.match(pdf.stdout, /Υπέρβαση Συμβατικού Ωραρίου Νύχτας Αργιών/);
        assert.match(pdf.stdout, /Σύνολο περιόδου/);
        assert.match(pdf.stdout, /Εκκρεμεί/);
    }
    const october = buildEmploymentReviewReportProjection({ rows: [row('2026-10-31', values)] });
    assert.equal(buildEmploymentReviewWorkbook(october).getWorksheet('ΥΠΕΡΒΑΣΗ ΣΥΜΒΑΤΙΚΟΥ ΩΡΑΡΙΟΥ'), undefined);
});
