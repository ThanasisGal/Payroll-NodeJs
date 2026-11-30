'use strict';
const assert = require('node:assert/strict');
const { prepareWtoDailyControlReport, prepareFinalWtoDailyInput } = require('./wtoDailyDeferredBoundaryIntegrationService');
const control = require('./apologistikosPinakasControlReportService');
const pdf = require('./apologistikosPinakasControlPdfService');
const review = require('./apasxoliseisEmploymentReviewReportService');
(async () => {
    const snapshot = { scope: { ypokatasthma: '0000' }, employees: [{ kodikos: '1', eponymo: 'ΔΟΚΙΜΗ', onoma: 'ΑΝΝΑ', afora_daneismo_ergazomenoy: false }],
        daily_results: [{ _id: 'r1', kodikos: '1', effective_profile_resolved: { profile_employee_id: 'e1' }, ypokatasthma: '0000', hmeromhnia: '2026-10-31', apologistiko_biblio: true, kathgoria_ergasias_apologistika: 'ΕΡΓ', apo_ora_01_apologistika: '08:00', eos_ora_01_apologistika: '16:00' }] };
    const options = { frozenSnapshot: snapshot, periodStart: '2026-10-01', periodEnd: '2026-10-31', decisions: [],
        deferredWeeks: [{ employee_id: 'e1', deferred_week_id: 'week1', week_start: '2026-10-26', week_end: '2026-11-01', current_period_dates: ['2026-10-31'], requirement_status: 'REQUIRED', assessment_error: { code: 'DEFERRED_RESOLUTION_FULL_WEEK_REQUIRED' } }] };
    const before = JSON.stringify(snapshot);
    const result = prepareWtoDailyControlReport(options);
    assert.equal(result.controlOnly, true);
    assert.match(result.pendingInstructions[0], /ΔΟΚΙΜΗ ΑΝΝΑ/);
    assert.match(result.pendingInstructions[0], /26\/10\/2026–01\/11\/2026/);
    assert.match(result.pendingInstructions[0], /Έλεγχο Απασχολήσεων/);
    assert.throws(() => prepareFinalWtoDailyInput(options), { code: 'WTODAILY_DEFERRED_BOUNDARY_RESOLUTION_REQUIRED' });
    const report = control.buildReportFromCanonical({ canonicalRows: result.canonicalRows, criteria: { ypokatasthma: '0000', startIso: '2026-10-01', endIso: '2026-10-31' } });
    const buffer = await pdf.generatePdf({ ...report, ...result });
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
    let printed = '';
    for (let page = 1; page <= document.numPages; page++) printed += (await (await document.getPage(page)).getTextContent()).items.map(item => item.str).join(' ');
    assert.match(printed, /ΔΟΚΙΜΗ/);
    assert.match(printed, /εκκρεμότητες/);
    assert.match(printed, /δεν αποτελεί οριστικό πίνακα/);
    for (const value of [0, 2.5, null]) {
        const row = { ...snapshot.daily_results[0], ...Object.fromEntries(review.DAILY_NUMBER_FIELDS.map(([field]) => [field, value])) };
        const projection = review.buildEmploymentReviewReportProjection({ rows: [row] });
        for (const [field] of review.DAILY_NUMBER_FIELDS) assert.equal(projection.daily[0].values[field], value);
    }
    const pendingRow = { ...snapshot.daily_results[0], ores_yperergasias_apologistika: 0, compensation_breakdown_apologistika: { history_terms_unavailable: true } };
    assert.equal(review.buildEmploymentReviewReportProjection({ rows: [pendingRow] }).daily[0].values.ores_yperergasias_apologistika, null);
    assert.equal(JSON.stringify(snapshot), before);
    console.log('PASS: pending instructions, printable control PDF, all numeric fields, immutable snapshot');
})().catch(error => { console.error(error); process.exitCode = 1; });
