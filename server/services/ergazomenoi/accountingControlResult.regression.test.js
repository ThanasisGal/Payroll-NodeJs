'use strict';
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const result = require('../../../public/js/ergazomenoi/programmata/accountingControlResult');
const reportService = require('./apologistikosPinakasControlReportService');
const { fingerprint, RESOLUTION_KIND } = require('./deferredCrossPeriodRepoResolutionService');
const { projectionFingerprint } = require('./wtoDailyAccountingOverlayService');
const { generatePdf } = require('./apologistikosPinakasControlPdfService');
const query = value => ({ select() { return this; }, sort() { return this; }, async lean() { return value; } });
(async () => {
    const rows = [1, 2, 3, 4].map(day => ({ _id: `row-${day}`, kodikos: '0004', ypokatasthma: '0000',
        hmeromhnia: `2026-10-0${day}`, kathgoria_ergasias_apologistika: 'ΕΡΓ', apologistiko_biblio: day === 3,
        kathgoria_adeias_apologistika: day === 1 ? 'POSSIBLE_LEAVE' : '',
        ...(day === 3 ? { apo_ora_01_apologistika: '14:03', eos_ora_01_apologistika: '22:03' } : {}) }));
    assert.equal(result(rows[1]).text, '');
    assert.equal(result(rows[2]).text, '14:03 – 22:03');
    assert.equal(result({ ...rows[2], apologistiko_biblio: false }).text, '14:03 – 22:03');
    assert.equal(result({ ...rows[2], apo_ora_02_apologistika: '23:00', eos_ora_02_apologistika: '23:30' }).intervals.length, 2);
    assert.equal(result({ apologistiko_biblio: true, kathgoria_ergasias_apologistika: 'ΜΕ' }).text, 'ΜΗ ΕΡΓΑΣΙΑ');
    const identity = { resolution_kind: RESOLUTION_KIND, deferred_week_id: 'week' };
    const canonical_snapshot = { identity };
    const projection = { period_start: '2026-10-01', period_end: '2026-10-31', side: 'TARGET',
        accounting_rows: [{ row_id: 'row-1', hmeromhnia: '2026-10-01', apologistiko_biblio: true,
            kathgoria_ergasias_apologistika: 'ΑΝ', kathgoria_adeias_apologistika: '' }] };
    projection.projection_fingerprint = projectionFingerprint(projection);
    const decision = { resolution_kind: RESOLUTION_KIND, resolution_status: 'RESOLVED', deferred_week_id: 'week',
        proposal_identity: fingerprint(identity), canonical_snapshot, resolution_fingerprint: fingerprint(canonical_snapshot),
        period_projections: [projection] };
    const report = await reportService.buildReport({ team: 'TEST', company_kod: 'TEST',
        input: { ypokatasthma: '0000', apo_hmeromhnia: '2026-10-01', eos_hmeromhnia: '2026-10-31' }, models: {
            ProdhlomenaOrariaModel: { find: filter => { assert.equal(filter.apologistiko_biblio, undefined); return query(rows); } },
            RepoDecisionModel: { find: () => query([decision]) },
            ErgazomenoiModel: { find: () => query([{ kodikos: '0004', afm: '123456789', eponymo: 'ΔΟΚΙΜΗ', onoma: 'ΕΛΕΝΗ' }]) }
        } });
    assert.deepEqual(report.rows.map(row => [row.hmeromhnia, row.category]), [['01/10/2026', 'ΑΝ'], ['03/10/2026', 'ΕΡΓ']]);
    assert.equal(report.canonicalRows[0].intervals.length, 0);
    assert.equal(report.rows[1].zeugos1, '14:03 – 22:03');
    const buffer = await generatePdf({ ...report, companyName: 'ΣΥΝΘΕΤΙΚΗ ΔΟΚΙΜΗ' });
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
    let text = '';
    for (let page = 1; page <= pdf.numPages; page++) text += (await (await pdf.getPage(page)).getTextContent()).items.map(item => item.str).join(' ');
    for (const expected of ['01/10/2026', 'ΑΝ', '03/10/2026', 'ΕΡΓ', '14:03', '22:03']) assert.ok(text.includes(expected), expected);
    assert.ok(!text.includes('02/10/2026')); assert.ok(!text.includes('04/10/2026'));
    console.log('PASS synthetic saved decision before filtering, empty ERG, all intervals, AN/ME, and extracted PDF contents');
})().catch(error => { console.error(error); process.exitCode = 1; });
