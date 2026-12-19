'use strict';
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const F = require('../../../test/fixtures/employee0002HistoryProposalFixture');
const { forbidRealSettlementMongo } = require('../../../test/fixtures/forbidRealSettlementMongo');
const { startUnifiedPreviewHarness } = require('../../../test/fixtures/employeeHistoryUnifiedPreviewHttpHarness');
const { buildEmployeeHistoryProposalComparisons, PROPOSAL_GROUPS } = require('./employeeHistoryProposalComparisonService');
const { coordinateEmployeeHistorySettlement } = require('./employeeHistorySettlementCoordinatorService');
const { DISPLAY_FIELDS } = require('./employeeHistoryReconstructionPreviewService');
const { editorModel, editorContext, applyLocalCompletion } = require('./employeeHistoryProposalEditorService');
const X = require('./employeeHistoryProposalXlsxService');
const A = require('./employeeHistoryAutomaticReconstructionApplyContract');
let result, input;
const metadata = (book, key) => book.getWorksheet('Ταυτοποίηση').getSheetValues().slice(2).filter(row => row?.[1] === key).map(row => JSON.parse(row[2]));
const req = { sessionID: 'synthetic-local-xlsx-session', session: { userId: '630000000000000000000001', userTeam: 'THA', companyInUse: '' }, params: {} };

function departureFixture({ missing = false, active = false, clamp = false } = {}) {
    const f = require('../../../test/fixtures/employeeProfileTransactionStore').fixture();
    const C = require('./employeeHistoryAutomaticReconstructionContract');
    const original = f.history.at(-1);
    Object.assign(original, { [C.DEPARTURE]: missing || active ? null : new Date('2026-03-31'), [C.END]: new Date('2026-03-31') });
    Object.assign(f.employee, { [C.DEPARTURE]: active ? null : new Date('2026-03-31'), [C.END]: new Date('2026-03-31'), energos: active });
    if (clamp) f.employee.employment_departure_restore = { departure: '2026-03-31', terminal_id: original._id,
        profile_id: original._id, employee_end_clamped: true, profile_end_clamped: true };
    const input = { scope: Object.fromEntries(C.SCOPE_FIELDS.map(field => [field, f.employee[field]])),
        currentEmployee: f.employee, completeHistoryRows: f.history,
        protectedReferenceSummary: Object.fromEntries(f.history.map(row => [row._id, []])) };
    return { input, original };
}

test('Οδηγίες αποχώρησης: οι πραγματικές απορρίψεις διατηρούνται και η απαιτούμενη ημερομηνία προέρχεται μόνο από τον σχεδιαστή', async t => {
    const C = require('./employeeHistoryAutomaticReconstructionContract');
    const D = require('./employeeHistoryProposalDepartureService');
    const { sendFailure } = require('../../controllers/ergazomenoi/employeeHistoryApprovedProposalController');
    const responseFor = error => {
        const res = { set() { return this; }, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
        sendFailure(res, error, 'preview'); return res;
    };
    for (const scenario of [
        { name: 'λήξη που απαιτείται', options: { clamp: true }, patch: { [C.DEPARTURE]: new Date('2026-04-02') }, reason: 'DEPARTURE_SEPARATE', match: /Ημ\/νία Ισχύος Όρων Εργασίας Έως.*στήλη ΜΕΤΑ με 02\/04\/2026/ },
        { name: 'λάθος συμπληρωμένη λήξη', options: { clamp: true }, patch: { [C.DEPARTURE]: new Date('2026-04-02'), [C.END]: new Date('2026-04-03') }, reason: 'DEPARTURE_SEPARATE', match: /στήλη ΜΕΤΑ με 02\/04\/2026/ },
        { name: 'αιτιολογία που λείπει', options: { missing: true }, patch: { [C.DEPARTURE]: new Date('2026-03-31') }, evidence: '', reason: 'DEPARTURE_EVIDENCE', match: /Αιτιολογία μεταβολών.*τέλος του πίνακα ΠΡΙΝ \/ ΜΕΤΑ/ },
        { name: 'ημερομηνία διαφορετική από τα Σταθερά Στοιχεία', options: { missing: true }, patch: { [C.DEPARTURE]: new Date('2026-04-02') }, reason: 'DEPARTURE_EVIDENCE', match: /δεν επιβεβαιώνεται.*καταχωρισμένα στοιχεία/ },
        { name: 'νέα αποχώρηση', options: { active: true }, patch: { [C.DEPARTURE]: new Date('2026-04-02') }, reason: 'LIFECYCLE', match: /Δεν υπάρχει ήδη καταχωρισμένη αποχώρηση στα Σταθερά Στοιχεία/ },
        { name: 'πριν από πρόσληψη', patch: { [C.DEPARTURE]: new Date('2025-12-31') }, reason: 'DATES', match: /αποχώρησης είναι πριν από την πρόσληψη/ }
    ]) await t.test(scenario.name, () => {
        const f = departureFixture(scenario.options), before = A.stringify(f), patch = scenario.patch;
        let rejection;
        assert.throws(() => D.prepare({ ...f, candidate: { ...f.original, ...patch }, patch,
            evidence: scenario.evidence ?? 'Συνθετική αιτιολογία' }), error => { rejection = error; return error.reason === scenario.reason; });
        const res = responseFor(rejection);
        assert.equal(res.statusCode, 422); assert.equal(res.body.saved, false); assert.equal(res.body.outcome, 'REJECTED');
        assert.match(res.body.message, scenario.match); assert.match(res.body.message, /1\. .*\n2\. /);
        assert.match(res.body.message, /Δεν αποθηκεύτηκε καμία αλλαγή/);
        assert.match(res.body.message, /Κωδικός αναφοράς: .*\.$/); assert.deepEqual(res.body.problems, []);
        assert.doesNotMatch(res.body.message.split('Κωδικός αναφοράς:')[0], /προαιρετική|DEPARTURE_|canonical|τεκμήριο/);
        if (!scenario.options?.clamp) assert.doesNotMatch(res.body.message, /στήλη ΜΕΤΑ με \d{2}\/\d{2}\/\d{4}/);
        assert.equal(A.stringify(f), before, 'Οι οδηγίες δεν μεταβάλλουν ημερομηνίες ή δεδομένα');
    });
    await t.test('σύγκρουση με επόμενη πρόσληψη', () => {
        const f = departureFixture(), next = { ...f.original, _id: '507f1f77bcf86cd799439199', aa_eggrafhs: '0004',
            [C.HIRE]: '2026-04-01', [C.START]: '2026-04-01', [C.END]: null, [C.DEPARTURE]: null, afora_proslhpsh: true };
        f.input.completeHistoryRows.push(next); f.input.protectedReferenceSummary[next._id] = [];
        const before = A.stringify(f), patch = { [C.DEPARTURE]: new Date('2026-04-02') };
        assert.throws(() => D.prepare({ ...f, patch, candidate: { ...f.original, ...patch }, evidence: '' }), error => {
            assert.equal(error.reason, 'DEPARTURE_PROTECTED');
            assert.deepEqual(error.blockedChecks, ['HIRE_OR_REHIRE_BETWEEN_DEPARTURES']);
            assert.match(responseFor(error).body.message, /συγκρούεται με άλλη περίοδο εργασίας/); return true;
        });
        assert.equal(A.stringify(f), before);
    });
    await t.test('οι έλεγχοι ημερομηνιών δείχνουν το πραγματικό πεδίο που απορρίφθηκε', async () => {
        const { input, original } = departureFixture();
        const before = A.stringify(input), C = require('./employeeHistoryAutomaticReconstructionContract');
        for (const values of [{ [C.DEPARTURE]: new Date('2025-12-31') },
            { [C.DEPARTURE]: new Date('2026-04-02'), [C.END]: new Date('2026-02-28') }]) {
            await assert.rejects(require('./employeeHistoryRowApprovalService').prepare({ input, original,
                baseline: { caseSelection: { selectedCase: { operation: 'UPDATE' } } },
                completions: Object.entries(values).map(([field, raw]) => ({ entry: { role: 'ANSWER', canonicalField: field }, raw })),
                dependencies: { historyModel: require('../../models/ergazomenoi').IstorikoProslhpseonAllagonModel },
                evidence: '', declaration: 'Όχι' }), error => {
                assert.equal(error.reason, 'DATES');
                const message = responseFor(error).body.message;
                assert.match(message, Object.hasOwn(values, C.END) ? /έναρξης είναι μετά.*λήξης/ : /πριν από την πρόσληψη/);
                assert.match(message, Object.hasOwn(values, C.END) ? /Ημ\/νία Ισχύος Όρων Εργασίας Έως/ : /Ημ\/νία Αποχώρησης/);
                assert.match(message, /στήλη ΜΕΤΑ/); assert.doesNotMatch(message, /ειδική διαδικασία/); return true;
            });
        }
        assert.equal(A.stringify(input), before);
    });
    await t.test('η πλήρης διόρθωση και η μη απαιτούμενη αιτιολογία παραμένουν αποδεκτές', () => {
        const f = departureFixture({ clamp: true }), patch = { [C.DEPARTURE]: new Date('2026-04-02'), [C.END]: new Date('2026-04-02') };
        assert.ok(D.prepare({ ...f, candidate: { ...f.original, ...patch }, patch, evidence: '' }));
        assert.equal(D.prepare({ ...f, candidate: f.original, patch: {}, evidence: '' }), null);
        const normal = departureFixture(), departureOnly = { [C.DEPARTURE]: new Date('2026-03-31') };
        normal.original[C.DEPARTURE] = new Date('2026-03-30');
        assert.ok(D.prepare({ ...normal, candidate: { ...normal.original, ...departureOnly }, patch: departureOnly, evidence: '' }));
    });
    await t.test('άλλες διορθώσεις και ρητή έγκυρη λήξη εγκρίνονται μαζί, χωρίς μεταβολή δεδομένων', () => {
        const f = departureFixture(), patch = { [C.DEPARTURE]: new Date('2026-03-31'), [C.END]: new Date('2026-03-31'), nomimosMisthos: 2000 };
        f.original[C.DEPARTURE] = new Date('2026-03-30'); f.original[C.END] = new Date('2026-03-30');
        const before = A.stringify(f), candidate = { ...f.original, ...patch };
        const correction = D.prepare({ ...f, candidate, patch, evidence: '' });
        assert.deepEqual(correction.temporalPatch, { [C.DEPARTURE]: patch[C.DEPARTURE], [C.END]: patch[C.END] });
        assert.equal(correction.candidateFingerprint, A.hash(candidate));
        assert.equal(A.stringify(f), before);
    });
    await t.test('η οδηγία λήξης δεν εμφανίζεται όταν χρειάζεται αλλαγή άλλης εγγραφής', () => {
        const G = require('./employeeHistoryProposalDepartureGuidance');
        const error = G.separateFailure({ currentPatch: { [C.END]: new Date('2026-04-02') }, historyPatches: {
            other: { [C.END]: new Date('2026-04-02') } } }, { _id: 'selected' }, {});
        assert.match(G.presentation(error), /ειδική διαδικασία/);
        assert.doesNotMatch(G.presentation(error), /συμπληρώστε και το πεδίο|02\/04\/2026/);
    });
    await t.test('η αποθηκευμένη ή αβέβαιη έκβαση δεν καλύπτεται από οδηγίες απόρριψης', () => {
        const G = require('./employeeHistoryProposalDepartureGuidance');
        const saved = G.failure('COMMITTED_VERIFICATION_REQUIRED', 'EVIDENCE_REQUIRED'); saved.saved = true;
        assert.equal(responseFor(saved).body.saved, true);
        assert.doesNotMatch(responseFor(saved).body.message, /Δεν αποθηκεύτηκε καμία αλλαγή/);
        const uncertain = G.failure('COMMIT_UNCERTAIN', 'EVIDENCE_REQUIRED');
        assert.equal(responseFor(uncertain).body.saved, null);
        assert.match(responseFor(uncertain).body.message, /Δεν επιβεβαιώθηκε αν ολοκληρώθηκε/);
    });
    await t.test('άλλα πραγματικά σφάλματα πεδίων παραμένουν διαθέσιμα', () => {
        const G = require('./employeeHistoryProposalDepartureGuidance');
        const error = G.failure('VALUE', 'DATE', { field: C.DEPARTURE, check: 'INVALID_CALENDAR_DATE' });
        error.problems = require('./employeeHistoryApprovedProposalDiagnostics').incompleteProblems({ issues: [
            { reason: 'INVALID_TEMPORAL_DATE', field: C.DEPARTURE, check: 'INVALID_CALENDAR_DATE' },
            { reason: 'INVALID_NUMERIC_PROFILE_FACT', field: 'nomimosMisthos' }
        ] });
        assert.deepEqual(responseFor(error).body.problems.map(item => item.fieldId), ['nomimosMisthos']);
        assert.match(responseFor(error).body.message, /ημερομηνία αποχώρησης δεν είναι έγκυρη/);
    });
    await t.test('έγκριση πριν από νέο έλεγχο και αποθήκευση μόνο όταν είναι διαθέσιμη', () => {
        const G = require('./employeeHistoryProposalDepartureGuidance');
        const unapproved = G.previewMessage({ approved: false, executionEnabled: false });
        assert.match(unapproved, /2\. .*επιλέξτε «Ναι»\.\n3\. Πατήστε ξανά «Έλεγχος πριν από την εφαρμογή»/);
        assert.doesNotMatch(unapproved, /Πατήστε «Εφαρμογή στο Ιστορικό»/);
        assert.match(G.previewMessage({ approved: true, executionEnabled: true }), /Πατήστε «Εφαρμογή στο Ιστορικό» για να αποθηκευτούν/);
        assert.match(G.previewMessage({ approved: true, executionEnabled: false }), /δεν είναι διαθέσιμο το κουμπί/);
    });
});
before(async () => { forbidRealSettlementMongo(mock); input = F.employee0002HistoryProposalFixture(); result = await X.buildEmployeeHistoryProposalWorkbook(input, F.catalogs);
    req.params.id = String(input.currentEmployee._id); req.session.companyInUse = input.scope.company_kod; });
after(() => mock.restoreAll());
const body = changes => ({ caseId: result.caseSelection.selectedCase.id, snapshotFingerprint: result.snapshotFingerprint,
    context: editorContext(req, result.snapshotFingerprint, result.caseSelection.selectedCase.id), changes });
const index = field => result.editableCells.findIndex(entry => entry.canonicalField === field);

test('six exact groups retain every field once and preserve source events independently of proposed business values', () => {
    assert.deepEqual(PROPOSAL_GROUPS, ['Χρονικά Στοιχεία', 'Στοιχεία Σύμβασης', 'Στοιχεία Σύμβασης / Ποσά', 'Αποδοχές', 'Κρατήσεις / Ασφάλιση', 'Λοιπά Στοιχεία']);
    const gap = F.employee0002HistoryProposalFixture();
    const first = gap.completeHistoryRows[0];
    first.eidikothta_symbashs = '01';
    const undocumented = buildEmployeeHistoryProposalComparisons(gap, coordinateEmployeeHistorySettlement(gap));
    assert.ok(undocumented.caseSelection.cases.every(item => item.operation !== 'INSERT'));
    first.hmeromhnia_isxyos_oron_ergasias_eos = first.hmeromhnia_allaghs_orarioy_eos;
    const before = A.stringify(gap), projection = buildEmployeeHistoryProposalComparisons(gap, coordinateEmployeeHistorySettlement(gap));
    assert.equal(projection.caseSelection.selectedCase.operation, 'INSERT');
    assert.equal(projection.caseSelection.selectedCase.period.missing, true);
    assert.equal(projection.comparisons.length, 1);
    for (const item of projection.comparisons) {
        assert.deepEqual([...new Set(item.values.map(value => value.group))], PROPOSAL_GROUPS);
        assert.equal(new Set(item.values.map(value => value.field)).size, item.values.length);
        for (const field of DISPLAY_FIELDS) assert.equal(item.values.filter(value => value.field === field).length, 1, field);
        const event = item.values.find(value => value.field === 'hmeromhnia_allaghs_symbashs');
        assert.equal(event.before, item.original.hmeromhnia_allaghs_symbashs);
        assert.equal(event.after, null); assert.equal(event.displayAfter, null);
        assert.equal(event.displayOnly, false); assert.equal(event.editable, true); assert.equal(item.candidate.hmeromhnia_allaghs_symbashs, null);
    }
    const model = editorModel(result);
    assert.deepEqual(model.rows.filter(row => row.kind === 'group').map(row => row.title), PROPOSAL_GROUPS);
    assert.equal(A.stringify(gap), before);
});
test('fixed equal heights, explicit OOXML customHeight, no cell notes/popups, and concise protected provenance survive serialization', async () => {
    const buffer = await X.serializeEmployeeHistoryProposalWorkbook(result.workbook), book = new ExcelJS.Workbook(); await book.xlsx.load(buffer);
    const sheet = book.getWorksheet('ΠΡΙΝ - ΜΕΤΑ'), fields = metadata(book, 'comparisonField');
    assert.equal(new Set(fields.map(field => sheet.getRow(field.row).height)).size, 1);
    assert.ok(sheet.getRow(fields[0].row).height >= 56);
    const zip = await JSZip.loadAsync(buffer), xml = await zip.file(`xl/worksheets/sheet${sheet.id}.xml`).async('string');
    for (const field of fields) {
        const row = xml.match(new RegExp(`<row r="${field.row}"[^>]*>`))[0]; assert.match(row, /customHeight="1"/);
        assert.equal(sheet.getCell(field.cell).note, undefined); assert.equal(sheet.getCell(field.cell).alignment.horizontal, 'left');
    }
    for (const entry of result.editableCells) {
        const validation = sheet.getCell(entry.cell).dataValidation;
        assert.notEqual(validation.showInputMessage, true); assert.equal(validation.showErrorMessage, true);
    }
    const provenance = book.getWorksheet('Προέλευση και εκκρεμότητες'); assert.equal(provenance.state, 'visible'); assert.equal(provenance.sheetProtection.sheet, true);
    assert.doesNotMatch(provenance.getSheetValues().flat().join(' '), /[a-f\d]{24,}|fingerprint|hmeromhnia_/);
    const recorded = fields.find(field => field.canonicalField === 'nomimosMisthos');
    assert.equal(editorModel(result).attention.some(row => row[1] === sheet.getCell(`A${recorded.row}`).text), false);
});
test('local completion validates allowlist, types, choices, duplicates, scope and snapshot before touching any workbook cell', () => {
    const original = result.workbook.getWorksheet('ΠΡΙΝ - ΜΕΤΑ').getCell(result.editableCells[index('nomimosMisthos')].cell).value;
    for (const changes of [ [{ index: -1, value: 'forged' }], [{ index: 9999, value: 'forged' }],
        [{ index: index('nomimosMisthos'), value: '123,4.5' }], [{ index: index('nomimosMisthos'), value: -1 }],
        [{ index: index('hmeres_ergasias_ebdomadas'), value: 2.5 }],
        [{ index: index('hmnia_enarxhs_egkekrimenhs_rythmishs'), value: '2026-02-30' }],
        [{ index: index('typos_orarioy'), value: '999' }], [{ index: index('hmeres_efarmoghs_egkekrimenhs_rythmishs'), value: [0, 8] }],
        [{ index: index('nomimosMisthos'), value: 5 }, { index: index('nomimosMisthos'), value: 6 }] ])
        assert.throws(() => applyLocalCompletion(result, body(changes), req), { statusCode: 400 });
    assert.throws(() => applyLocalCompletion(result, { ...body([]), snapshotFingerprint: 'stale', context: editorContext(req, 'stale', result.caseSelection.selectedCase.id) }, req), { statusCode: 409 });
    assert.throws(() => applyLocalCompletion(result, body([]), { ...req, session: { ...req.session, userTeam: 'ANOTHER' } }), { statusCode: 403 });
    assert.throws(() => applyLocalCompletion(result, body([]), { ...req, sessionID: 'another-session' }), { statusCode: 403 });
    assert.equal(result.workbook.getWorksheet('ΠΡΙΝ - ΜΕΤΑ').getCell(result.editableCells[index('nomimosMisthos')].cell).value, original);
});
test('HTTP editor and completed download reauthorize, reject stale sources with 409 and never write or approve History', async () => {
    const catalogs = structuredClone(F.catalogs);
    const h = await startUnifiedPreviewHarness({ data: input, catalogs });
    const prefix = `${h.origin}/api/ergazomenoi/${h.state.currentEmployee._id}`;
    const post = payload => fetch(`${prefix}/history-proposal.xlsx`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    try {
        const before = A.stringify(h.state), response = await fetch(`${prefix}/history-proposal-editor`), html = await response.text();
        assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.match(html, /Αποθήκευση XLSX στον υπολογιστή/); assert.doesNotMatch(html, /sourceHistoryId|rawProposed|canonicalField/);
        const saved = await post(body([{ index: index('nomimosMisthos'), value: 1234.56 }])); assert.equal(saved.status, 200);
        const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(await saved.arrayBuffer()));
        assert.equal(book.getWorksheet('ΠΡΙΝ - ΜΕΤΑ').getCell(result.editableCells[index('nomimosMisthos')].cell).value, 1234.56);
        assert.equal(metadata(book, 'localCompletion')[0].approval, false);
        assert.equal(book.getWorksheet('Ταυτοποίηση').getSheetValues().some(row => row?.[1] === 'proposalStatus' && row[2] === 'REVIEW_REQUIRED'), true);
        assert.equal(A.stringify(h.state), before); assert.equal(h.counts.applyRequests, 0);
        for (const mutate of [() => h.state.currentEmployee.updatedAt = '2026-11-15', () => h.state.completeHistoryRows[0].nomimosMisthos++,
            () => h.state.protectedReferenceSummary[String(h.state.completeHistoryRows[0]._id)].push({ collection: 'synthetic-new-reference' }),
            () => catalogs.CONTRACT_TYPE[0].label = 'Νέα συνθετική περιγραφή']) {
            mutate(); const changed = A.stringify(h.state), stale = await post(body([])); assert.equal(stale.status, 409);
            assert.match((await stale.json()).message, /Δεν αποθηκεύτηκε καμία αλλαγή/); assert.equal(A.stringify(h.state), changed);
        }
        h.access.read = false; assert.equal((await post(body([]))).status, 403);
        h.access.authenticated = false; assert.equal((await fetch(`${prefix}/history-proposal-editor`)).status, 401);
    } finally { await h.close(); }
});

test('edited catalog children are checked against edited parents and matching dropdowns reach the local workbook', async () => {
    const catalogs = structuredClone(F.catalogs);
    catalogs.CONTRACT_TYPE.push({ code: '02', label: 'Άλλη συνθετική σύμβαση' });
    catalogs.CONTRACT_CATEGORY.push({ code: '02', label: 'Άλλη κατηγορία', afora_thn_symbash: '02' });
    catalogs.CONTRACT_CATEGORY.push({ code: '01', label: 'Ίδιος κωδικός σε άλλη σύμβαση', afora_thn_symbash: '02' });
    const alternate = structuredClone(input);
    for (const row of [alternate.currentEmployee, ...alternate.completeHistoryRows]) row.symbash = '02';
    const alternateModel = editorModel(await X.buildEmployeeHistoryProposalWorkbook(alternate, catalogs), catalogs);
    const category = alternateModel.rows.find(row => row.control?.catalog === 'CONTRACT_CATEGORY').control;
    assert.equal(category.options.find(option => option.value === category.value).label, '01 - Ίδιος κωδικός σε άλλη σύμβαση');
    const fresh = await X.buildEmployeeHistoryProposalWorkbook(input, catalogs);
    const parent = fresh.editableCells.findIndex(entry => entry.canonicalField === 'symbash');
    const child = fresh.editableCells.findIndex(entry => entry.canonicalField === 'kathgoria_symbashs');
    const payload = changes => ({ caseId: fresh.caseSelection.selectedCase.id, snapshotFingerprint: fresh.snapshotFingerprint,
        context: editorContext(req, fresh.snapshotFingerprint, fresh.caseSelection.selectedCase.id), changes });
    assert.throws(() => applyLocalCompletion(fresh, payload([{ index: child, value: '1' }]), req, catalogs), { statusCode: 400 });
    applyLocalCompletion(fresh, payload([{ index: parent, value: '1' }, { index: child, value: '1' }]), req, catalogs);
    const cell = fresh.workbook.getWorksheet('ΠΡΙΝ - ΜΕΤΑ').getCell(fresh.editableCells[child].cell);
    assert.equal(cell.value, '02 - Άλλη κατηγορία'); assert.equal(cell.dataValidation.type, 'list');
    const range = fresh.workbook.definedNames.getRanges(cell.dataValidation.formulae[0]).ranges[0];
    const row = Number(range.match(/\$A\$(\d+)/)[1]);
    assert.equal(fresh.workbook.getWorksheet('Επιλογές').getRow(row).getCell(1).value, cell.value);
});

test('χειροκίνητη επιλογή μέσω HTTP επαληθεύει ξανά στόχο, εταιρεία και συνεδρία, χωρίς εγγραφή ή αποδοχή άλλης περίπτωσης', async () => {
    const data=F.employee0002HistoryProposalFixture(), h=await startUnifiedPreviewHarness({data,catalogs:F.catalogs});
    const prefix=`${h.origin}/api/ergazomenoi/${h.state.currentEmployee._id}`;
    const selection=`UPDATE:${h.state.completeHistoryRows.at(-1)._id}`;
    const local=await X.buildEmployeeHistoryProposalWorkbook(data,F.catalogs,{selection});
    const localReq={...req,session:{...req.session,companyInUse:data.scope.company_kod},params:{id:String(data.currentEmployee._id)}};
    const payload={caseId:local.caseSelection.selectedCase.id,snapshotFingerprint:local.snapshotFingerprint,
        context:editorContext(localReq,local.snapshotFingerprint,local.caseSelection.selectedCase.id),changes:[]};
    const post=(chosen,body=payload)=>fetch(`${prefix}/history-proposal.xlsx?selection=${encodeURIComponent(chosen)}`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    try {
        const before=A.stringify(h.state), page=await fetch(`${prefix}/history-proposal-editor?selection=${encodeURIComponent(selection)}`);
        const html=await page.text(); assert.equal(page.status,200); assert.match(html,/Επιλέξτε εγγραφή/);
        assert.match(html,/UPDATE/); assert.match(html,/proposalSelectionWarning/);
        const response=await post(selection); assert.equal(response.status,200);
        const header=response.headers.get('content-disposition');
        assert.equal(decodeURIComponent(header.match(/filename\*=UTF-8''([^;]+)/i)[1]),local.filename);
        assert.ok(h.counts.selections.includes('_id kod team users'));
        assert.equal((await post(`UPDATE:${data.completeHistoryRows[0]._id}`)).status,409);
        assert.equal((await post('UPDATE:630000000000000000000999')).status,404);
        assert.equal((await post(['UPDATE:630000000000000000000999'])).status,404);
        assert.equal((await post(selection,{...payload,targetHistoryId:data.completeHistoryRows[0]._id})).status,400);
        h.access.company='610000000000000000000099'; assert.equal((await post(selection)).status,404); delete h.access.company;
        h.access.team='ANOTHER'; assert.equal((await post(selection)).status,404); delete h.access.team;
        h.access.read=false; assert.equal((await post(selection)).status,403); h.access.read=true;
        assert.equal(A.stringify(h.state),before); assert.equal(h.counts.applyRequests,0);
    } finally {await h.close();}
});

test('οι πηγές του Editor είναι οι πραγματικές Κρατήσεις και Τύποι Αδειών με τα υπάρχοντα mappings', async () => {
    const { KrathseisModel, KathgoriesAdeiasModel } = require('../../models/stathera_arxeia');
    const events = [], model = rows => ({ find(filter, projection) {
        events.push({ filter, projection });
        return { select() { return this; }, sort() { return this; }, lean: async () => rows };
    } });
    const deductions = [{ kodikos: '0023', perigrafh: 'Συνθετική κράτηση' }];
    const categories = [{ kodikos: '001', perigrafh: 'Συνθετική άδεια' }];
    const a = mock.method(KrathseisModel, 'find', model(deductions).find);
    const b = mock.method(KathgoriesAdeiasModel, 'find', model(categories).find);
    try {
        const sources = await require('./employeeHistoryProposalEditorService').loadEditorSources();
        assert.deepEqual(sources.deductions, deductions); assert.deepEqual(sources.categories, categories);
        assert.deepEqual(sources.types.map(row => [row.value, row.disabled]), [
            ['APPROVED_LEAVE_INTERRUPTION', false], ['APPROVED_TIME_SHIFT_INTERRUPTION', false], ['OTHER_APPROVED_ARRANGEMENT', true]
        ]);
        assert.deepEqual(events[0], { filter: {}, projection: { _id: 0, kodikos: 1, perigrafh: 1 } });
        assert.deepEqual(events[1].filter, require('./apasxoliseisHrLeaveCategoryPolicyService').buildHrSelectableLeaveCategoryQuery());
    } finally { a.mock.restore(); b.mock.restore(); }
});

test('οι νέες επιλογές διατηρούν αρχικά μηδενικά, άγνωστα, κενά, disabled και ακριβώς τα υπάρχοντα XLSX mappings', async () => {
    const data = F.employee0002HistoryProposalFixture();
    const facts = { krathsh_02: '0023', krathsh_03: 'HISTORICAL_UNKNOWN', krathsh_04: '', krathsh_05: '0023',
        krathsh_06: null, krathsh_07: '0023', typos_egkekrimenhs_rythmishs: 'OTHER_APPROVED_ARRANGEMENT',
        kathgoria_adeias_egkekrimenhs_rythmishs: '001' };
    for (const row of [data.currentEmployee, ...data.completeHistoryRows]) Object.assign(row, facts);
    const sources = { deductions: [{ kodikos: '0023', perigrafh: 'Συνθετική κράτηση' }],
        categories: [{ kodikos: '001', perigrafh: 'Συνθετική άδεια' }],
        types: [{ value: 'OTHER_APPROVED_ARRANGEMENT', label: 'Άλλη Εγκεκριμένη Ρύθμιση', disabled: true }] };
    const fresh = await X.buildEmployeeHistoryProposalWorkbook(data, F.catalogs, { selection: `UPDATE:${data.completeHistoryRows[0]._id}` });
    const original = metadata(fresh.workbook, 'comparisonField'), model = editorModel(fresh, F.catalogs, sources);
    const row = field => model.rows.find(row => row.control?.fieldId === field);
    assert.equal(row('krathsh_02').before, '0023 - Συνθετική κράτηση');
    assert.equal(row('krathsh_03').before, 'HISTORICAL_UNKNOWN');
    assert.equal(row('krathsh_03').control.value, '-1');
    assert.equal(row('typos_egkekrimenhs_rythmishs').control.options[0].disabled, true);
    assert.equal(row('kathgoria_adeias_egkekrimenhs_rythmishs').before, '001 - Συνθετική άδεια');
    for (const [field, raw] of Object.entries(facts)) {
        assert.equal(row(field).control.rawCompletion, true);
        assert.equal(row(field).control.proposedRaw, raw);
    }
    assert.deepEqual(metadata(fresh.workbook, 'comparisonField'), original);
    const changes = Object.entries(facts).map(([field, value]) => ({ index: fresh.editableCells.findIndex(entry => entry.canonicalField === field), value: value ?? '' }));
    applyLocalCompletion(fresh, { caseId: fresh.caseSelection.selectedCase.id, snapshotFingerprint: fresh.snapshotFingerprint,
        context: editorContext(req, fresh.snapshotFingerprint, fresh.caseSelection.selectedCase.id), changes }, req, F.catalogs);
    const bytes = await X.serializeEmployeeHistoryProposalWorkbook(fresh.workbook), book = new ExcelJS.Workbook(); await book.xlsx.load(bytes);
    const completions = metadata(book, 'localCompletion');
    for (const [field, raw] of Object.entries(facts)) {
        const entry = original.find(entry => entry.canonicalField === field);
        assert.equal(book.getWorksheet(entry.sheet).getCell(entry.cell).value, raw || null);
        assert.equal(completions.find(entry => entry.canonicalField === field).value, raw || null);
    }
});
