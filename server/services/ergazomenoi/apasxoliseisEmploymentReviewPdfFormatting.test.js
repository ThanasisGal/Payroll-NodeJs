'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildEmploymentReviewReportProjection, buildEmploymentReviewPdf, buildEmploymentReviewWorkbook,
    DAILY_NUMBER_FIELDS, TOTAL_NUMBER_FIELDS, COUNT_FIELDS, buildSimplePdfSummaryRows } = require('./apasxoliseisEmploymentReviewReportService');
test('PDF only: missing numbers print zero, zero explanations disappear and numeric/Excel/source values stay unchanged', async () => {
    const report = buildEmploymentReviewReportProjection({ rows: [{ kodikos:'0002', employeeName:'ΔΟΚΙΜΗ',
        ypokatasthma:'0000', hmeromhnia:'2026-10-05', kathgoria_ergasias:'ΕΡΓ', kathgoria_ergasias_apologistika:'ΕΡΓ',
        ...Object.fromEntries(DAILY_NUMBER_FIELDS.map(([field]) => [field, null])) }],
        metadata: { frozenFingerprint:'original', team:'THA', companyCode:'0002', companyName:'ΔΟΚΙΜΗ', branch:'0000', periodStart:'2026-10-01', periodEnd:'2026-10-31' } });
    const missing = [null, undefined, '', ' ', 'Μη διαθέσιμο'];
    DAILY_NUMBER_FIELDS.forEach(([field], index) => { report.daily[0].values[field] = missing[index % missing.length]; });
    TOTAL_NUMBER_FIELDS.forEach(([field], index) => { report.employees[0].totals[field] = missing[index % missing.length]; report.summary.totals[field] = null; });
    COUNT_FIELDS.forEach(([field]) => { report.employees[0].counts[field] = null; report.summary.counts[field] = null; });
    report.daily[0].values.ores_ergasias_apologistika = 11.25;
    report.employees[0].totals.ores_ergasias_apologistika = 11.25;
    report.employees[0].totals.ores_yperergasias_apologistika = 2.5;
    const overtime = buildSimplePdfSummaryRows(report).employees[0].overwork;
    assert.match(overtime, /^Σύνολο: 0,00/); assert.match(overtime, /Απλή: 2,50/);
    const before = JSON.stringify(report);
    const excelValues = workbook => workbook.worksheets.map(sheet => ({ name: sheet.name, values: sheet.getSheetValues() }));
    const workbookBefore = excelValues(await buildEmploymentReviewWorkbook(report));
    const texts = [];
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    for (const dossier of [false, true]) {
        const doc = buildEmploymentReviewPdf(report, { dossier }); const chunks = [];
        const complete = new Promise((resolve, reject) => { doc.on('data', chunk => chunks.push(chunk)); doc.on('end', resolve); doc.on('error', reject); });
        doc.end(); await complete;
        const pdf = await pdfjs.getDocument({ data:new Uint8Array(Buffer.concat(chunks)), useSystemFonts:true }).promise;
        let text = '';
        for (let page=1; page<=pdf.numPages; page++) text += (await (await pdf.getPage(page)).getTextContent()).items.map(item=>item.str).join(' ');
        assert.doesNotMatch(text, /Μη διαθέσιμο|FINALIZED_HISTORY_VALUES_UNAVAILABLE|Διορθωμένη αναγνωστική|Πεδία που παραμένουν/);
        assert.match(text, /0\.00/); assert.match(text, /11\.25/);
        assert.doesNotMatch(text, /Απολογιστικά:/);
        texts.push(text);
    }
    assert.equal(JSON.stringify(report), before);
    const workbookAfter = excelValues(await buildEmploymentReviewWorkbook(report));
    assert.deepEqual(workbookAfter, workbookBefore);
    assert.equal(texts.length,2);
});
