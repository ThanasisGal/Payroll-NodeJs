'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { frontendSyntheticFunctions } = require('../../../../test/fixtures/frontendSyntheticFunctions');
const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const guidanceHelpers = ['employmentReviewGuidanceAttributes', 'employmentReviewGuidanceInfo']
    .map(name => source.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n}'))?.[0]).join('\n');
const view = fs.readFileSync(path.join(__dirname,
    '../../../../views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../../../../public/css/main.css'), 'utf8');

assert.match(view, /id="weeklyHrStage1Container"/);
assert.match(source, /weekly-hr-stage1-table/);
const indexWarningHelper = source.match(
    /function weeklyHrStage1IndexWarning\([\s\S]*?\n}/)?.[0];
assert.ok(indexWarningHelper);
const indexWarningSandbox = {
    EmploymentReviewGuidanceUi: require('./employmentReviewGuidanceUi')
};
vm.runInNewContext(`${indexWarningHelper}\nthis.warning = weeklyHrStage1IndexWarning;`,
    indexWarningSandbox);
assert.equal(indexWarningSandbox.warning({ write_enabled: undefined,
    code: 'INCOMPLETE_NATURAL_WEEK' }), '');
assert.equal(indexWarningSandbox.warning({ write_enabled: true }), '');
const indexWarning = indexWarningSandbox.warning({ write_enabled: false,
    write_disabled_code: 'WEEKLY_HR_WORKFLOW_INDEXES_NOT_READY' });
assert.match(indexWarning, /Δεν είναι διαθέσιμη η ασφαλής αποθήκευση/);
assert.ok(indexWarning.includes(require('./employmentReviewGuidance')
    .describe('WEEKLY_HR_WORKFLOW_INDEXES_NOT_READY').message));
assert.match(indexWarning, /<ol>/);
assert.match(indexWarning, /δεν αποθήκευσε επιχειρησιακές αλλαγές/);
assert.doesNotMatch(indexWarning, /WEEKLY_HR_WORKFLOW_INDEXES_NOT_READY/);
assert.equal(indexWarningSandbox.warning({ write_enabled: false,
    write_disabled_code: 'OTHER_FAILURE' }), '');
assert.match(source, /<tr class="weekly-hr-stage1-card"/);
assert.match(source, /<th>Δευ<\/th>.*<th>Κυρ<\/th>/s);
assert.match(source, /weekly-hr-stage1-day-classification/);
assert.match(source, /UNCLASSIFIED.*LEAVE.*SICKNESS.*ABSENCE/s);
assert.doesNotMatch(source.match(/function renderStage1DayEditor[\s\S]*?\n}/)?.[0] || '',
    /<option value="REPO"/);
assert.match(source, /weekly-hr-select-all-days/);
assert.match(source, /weekly-hr-clear-all-days/);
assert.match(source, /data-classification="LEAVE">Άδεια/);
assert.match(source, /data-classification="SICKNESS">Ασθένεια/);
assert.match(source, /data-classification="ABSENCE">Απουσία/);
assert.doesNotMatch(source, /Επιλεγμένες → ΡΕΠΟ/);
assert.match(source, /data-classification="UNCLASSIFIED">Καθαρισμός/);
assert.match(source, /Αποθήκευση \$\{counts\.drafts\}/);
assert.match(source, /\/api\/dropdown\/ergazomenoi\/kathgoria_adeias/);
assert.match(source,
    /Κάθε επιλεγμένη Άδεια ή Ασθένεια πρέπει να έχει πραγματική κατηγορία/);
assert.match(source, /isHrSelectableLeaveCategoryOption/);
assert.match(source, /value !== 'POSSIBLE_LEAVE'/);
assert.doesNotMatch(source, /<option value="POSSIBLE_LEAVE" selected>ΠΙΘΑΝΗ ΑΔΕΙΑ<\/option>/);
assert.match(source, /bulk-classify-days/);
assert.match(source, /function updateAuthoritativeReviewDailyRow/);
assert.match(source, /if \(item\.record\) \{[\s\S]*updateAuthoritativeReviewDailyRow\(item\.record\)/);
assert.match(source, /if \(reviewRowsUpdated\) renderCurrentReviewRows\(\)/);
const renderDetailRow = source.match(/function createReviewDetailRow\([\s\S]*?\n}/)?.[0];
assert.ok(renderDetailRow);
assert.match(renderDetailRow, /const \{ exact, analysis, display \} = stage4DayValues\(row, argiaHoursValue\);/);
assert.match(renderDetailRow, /row\.normal_v2_review && \(!exact \|\| display\.payable\.seconds === 0\)\s*\? stage4DurationHtml\(display\.payable, true\) : renderHoursCell\(row, exact, display\.payable\.reason\)/);
assert.match(source, /await refreshWeeklyHrStage1Scope\(affectedScope\)/);
assert.match(source, /showDetailsModal\(row\)/);
assert.match(source, /weekly-hr-bulk-complete/);
assert.match(source, /weekly-hr-bulk-complete[^>]*>Μαζική ολοκλήρωση/);
assert.doesNotMatch(source, /weekly-hr-complete[^\s]*[\s\S]*data-row-id/);
const dailySaveFunction = source.match(/async function saveStage1DailyClassificationDrafts\([\s\S]*?\n}/)?.[0] || '';
assert.doesNotMatch(dailySaveFunction, /loadResults\(|location\.reload/);
assert.match(dailySaveFunction, /html: renderStage1DailyClassificationSaveResult\(result\)/);
const dailySaveResultHelper = source.match(
    /function renderStage1DailyClassificationSaveResult\([\s\S]*?\n}/)?.[0] || '';
const dailySaveResultSandbox = { Map, escapeHtml: (value) => String(value)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') };
vm.runInNewContext(`${dailySaveResultHelper}\nthis.render = renderStage1DailyClassificationSaveResult;`,
    dailySaveResultSandbox);
const groupedFailureHtml = dailySaveResultSandbox.render({ requested_count: 4, saved_count: 1,
    unchanged_count: 1, failed_count: 2, results: [
        { status: 'SAVED' },
        { status: 'UNCHANGED' },
        { status: 'FAILED', code: 'EMPLOYMENT_REVIEW_UPDATE_FAILED',
            message: 'Η ημερήσια αλλαγή δεν αποθηκεύτηκε.' },
        { status: 'FAILED', code: 'EMPLOYMENT_REVIEW_UPDATE_FAILED',
            message: 'Η ημερήσια αλλαγή δεν αποθηκεύτηκε.' }
    ] });
assert.match(groupedFailureHtml, /Αποθηκεύτηκαν 1 από 4 ημέρες/);
assert.match(groupedFailureHtml, /1 ήταν ήδη ίδια/);
assert.match(groupedFailureHtml, /2 αλλαγές δεν επιβεβαιώθηκαν/);
assert.doesNotMatch(groupedFailureHtml, /EMPLOYMENT_REVIEW_UPDATE_FAILED|Η ημερήσια αλλαγή δεν αποθηκεύτηκε/);
assert.match(groupedFailureHtml, /1\. Εκτελέστε νέα «Αναζήτηση»/);
Object.assign(dailySaveResultSandbox, {
    EmploymentReviewGuidanceUi: require('./employmentReviewGuidanceUi'),
    weeklyHrStage1RowsById: new Map()
});
const distinctFailureHtml = dailySaveResultSandbox.render({ requested_count: 3,
    saved_count: 0, unchanged_count: 0, failed_count: 3, results: [
        { status: 'FAILED', code: 'INVALID_DECLARED_HOURS', message: 'SECRET' },
        { status: 'FAILED', code: 'INVALID_DECLARED_HOURS', message: 'SECRET' },
        { status: 'REVIEW_REQUIRED', code: 'CATEGORY_REPO_CONFLICT', message: '<SECRET>' }
    ] });
for (const code of ['INVALID_DECLARED_HOURS', 'CATEGORY_REPO_CONFLICT'])
    assert.ok(distinctFailureHtml.includes(require('./employmentReviewGuidance').describe(code).message));
assert.match(distinctFailureHtml, /3 αλλαγές δεν επιβεβαιώθηκαν/);
assert.doesNotMatch(distinctFailureHtml, /row_id|SECRET|INVALID_DECLARED_HOURS|CATEGORY_REPO_CONFLICT/);

const scopeHelpers = source.slice(source.indexOf('function stage1DateKey'),
    source.indexOf('async function fetchWeeklyHrStage1'));
const scopeSandbox = { currentEmploymentPeriodControl: { scope: {
    period_start: '2026-06-01', period_end: '2026-06-30' } } };
vm.runInNewContext(`${scopeHelpers}\nthis.helpers = { buildWeeklyHrStage1Scopes, formatStage1DateKey };`, scopeSandbox);
const juneRows = Array.from({ length: 30 }, (_, index) => ({
    _id: `row-${index + 1}`, employee_id: 'employee-x', kodikos: '0004',
    ypokatasthma: '0000', hmeromhnia: `2026-06-${String(index + 1).padStart(2, '0')}`,
    kathgoria_adeias_apologistika: [2, 11, 26].includes(index + 1) ? 'POSSIBLE_LEAVE' : ''
}));
function weekKeys(start, end) {
    return [...scopeSandbox.helpers.buildWeeklyHrStage1Scopes(juneRows, start, end).values()]
        .map((scope) => `${scope.week_start}/${scope.week_end}`).sort();
}
const juneWeeks = ['2026-06-01/2026-06-07', '2026-06-08/2026-06-14',
    '2026-06-15/2026-06-21', '2026-06-22/2026-06-28', '2026-06-29/2026-07-05'];
assert.deepEqual(weekKeys('2026-06-01', '2026-06-30'), juneWeeks);
const crossMonthScope = [...scopeSandbox.helpers.buildWeeklyHrStage1Scopes(
    juneRows, '2026-06-01', '2026-06-30').values()]
    .find((scope) => scope.week_start === '2026-06-29');
assert.deepEqual(JSON.parse(JSON.stringify(crossMonthScope)), {
    ypokatasthma: '0000', employee_id: 'employee-x', employee_kodikos: '0004',
    week_start: '2026-06-29', week_end: '2026-07-05',
    period_start: '2026-06-01', period_end: '2026-06-30'
});
assert.equal(scopeSandbox.helpers.formatStage1DateKey('2026-06-02'), '02/06/2026');

function lifecyclePayload(employeeKodikos, weekStart, status, pendingCount = 0) {
    return {
        scope: { employee_kodikos: employeeKodikos, week_start: weekStart },
        lifecycle_projection: { stages: { stage1: {
            business_status: status, pending_count: pendingCount
        } } }
    };
}
const cardOnlyRows = [
    { _id: '0008-row', employee_id: 'employee-0008', kodikos: '0008',
        ypokatasthma: '0000', hmeromhnia: '2026-04-24' },
    { _id: '0009-row', employee_id: 'employee-0009', kodikos: '0009',
        ypokatasthma: '0000', hmeromhnia: '2026-04-26' },
    { _id: '0010-row', employee_id: 'employee-0010', kodikos: '0010',
        ypokatasthma: '0000', hmeromhnia: '2026-04-28' }
];
const blockedLifecyclePayloads = [
    lifecyclePayload('0008', '2026-04-20', 'BLOCKED'),
    lifecyclePayload('0009', '2026-04-20', 'BLOCKED'),
    lifecyclePayload('0010', '2026-04-27', 'BLOCKED')
];
const cardOnlyScopes = scopeSandbox.helpers.buildWeeklyHrStage1Scopes(
    cardOnlyRows,
    '2026-04-01',
    '2026-04-30',
    blockedLifecyclePayloads
);
assert.equal(cardOnlyScopes.size, 3);
assert.deepEqual([...cardOnlyScopes.values()].map((scope) => scope.employee_kodikos).sort(),
    ['0008', '0009', '0010']);

const possibleLeaveAndLifecycle = [{
    ...cardOnlyRows[0], kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE'
}];
assert.equal(scopeSandbox.helpers.buildWeeklyHrStage1Scopes(
    possibleLeaveAndLifecycle,
    '2026-04-01',
    '2026-04-30',
    [blockedLifecyclePayloads[0]]
).size, 1);

assert.equal(scopeSandbox.helpers.buildWeeklyHrStage1Scopes(
    [cardOnlyRows[0]],
    '2026-04-01',
    '2026-04-30',
    [lifecyclePayload('0008', '2026-04-20', 'COMPLETED')]
).size, 0);

const comparatorStart = source.indexOf('function compareWeeklyHrStage1Payloads');
const comparatorEnd = source.indexOf('function stage1RowForDate', comparatorStart);
const comparatorSandbox = {};
vm.runInNewContext(`${source.slice(comparatorStart, comparatorEnd)}\n` +
    'this.compare = compareWeeklyHrStage1Payloads;', comparatorSandbox);
const mixedStage1 = [
    { scope: { week_start: '2026-06-08', week_end: '2026-06-14', employee_kodikos: '0002' } },
    { scope: { week_start: '2026-06-15', week_end: '2026-06-21', employee_kodikos: '0001' } },
    { scope: { week_start: '2026-06-01', week_end: '2026-06-07', employee_kodikos: '0002' } },
    { scope: { week_start: '2026-06-08', week_end: '2026-06-14', employee_kodikos: '0001' } },
    { scope: { week_start: '2026-06-01', week_end: '2026-06-07', employee_kodikos: '0001' } }
].sort(comparatorSandbox.compare);
assert.deepEqual(mixedStage1.map((item) => [item.scope.employee_kodikos,
    item.scope.week_start, item.scope.week_end]), [
    ['0001', '2026-06-01', '2026-06-07'],
    ['0001', '2026-06-08', '2026-06-14'],
    ['0001', '2026-06-15', '2026-06-21'],
    ['0002', '2026-06-01', '2026-06-07'],
    ['0002', '2026-06-08', '2026-06-14']
]);

const factsStart = source.indexOf('function stage1DailyPresentationForDate');
const factsEnd = source.indexOf('function stage1LeaveCategoryOptions');
const factsSandbox = { escapeHtml: String,
    formatStage1DateKey: scopeSandbox.helpers.formatStage1DateKey,
    formatAtomicRepoTransferHours: (value) => Number(value).toFixed(2).replace('.', ',') };
vm.runInNewContext(`${source.slice(factsStart, factsEnd)}\nthis.helpers = {
    renderStage1DayFacts, stage1IntervalsText, stage1CurrentClassificationLabel
};`, factsSandbox);
const juneCrossPayload = { stage1_daily_presentation: [{ date: '2026-06-29',
    employment_label: 'Πλήρης', declared_intervals: [{ start: '10:00', end: '15:00' }],
    declared_hours: 5, actual_work_hours: 0, card_intervals: [], card_hours: 0,
    current_apologistiko_classification: 'POSSIBLE_LEAVE' }, { date: '2026-06-30',
    employment_label: 'Πλήρης', declared_intervals: [], declared_hours: 0,
    actual_work_hours: 8.62,
    card_intervals: [{ start: '14:07', end: '23:14' }], card_hours: 9.116666,
    current_apologistiko_classification: 'ΕΡΓ' }] };
const pendingFacts = factsSandbox.helpers.renderStage1DayFacts(juneCrossPayload, '2026-06-29');
assert.match(pendingFacts, /Καθεστώς:<\/strong> Πλήρης/);
assert.match(pendingFacts, /Προδηλωμένο:<\/strong> 10:00–15:00\s*\/ 5,00 ώρες/);
assert.match(pendingFacts, /Πραγματική εργασία:<\/strong>\s*0,00 ώρες/);
assert.match(pendingFacts, /Κάρτες:<\/strong> Δεν υπάρχουν/);
assert.match(pendingFacts, /Ώρες βάσει καρτών:<\/strong>\s*0,00 ώρες/);
assert.match(pendingFacts, /ΠΙΘΑΝΗ ΑΔΕΙΑ/);
const informationalFacts = factsSandbox.helpers.renderStage1DayFacts(
    juneCrossPayload, '2026-06-30', { informational: true });
assert.match(informationalFacts, /30\/06\/2026/);
assert.match(informationalFacts, /Πληροφοριακά/);
assert.match(informationalFacts, /Κάρτες:<\/strong> 14:07–23:14/);
assert.match(informationalFacts, /Πραγματική εργασία:<\/strong>\s*8,62 ώρες/);
const previewStart = source.indexOf('function stage1ClassificationForRow');
const previewEnd = source.indexOf('function renderStage1ReviewDay');
const previewSandbox = { weeklyHrStage1DayDrafts: new Map(), escapeHtml: String,
    stage1DateKey: (value) => String(value || '').slice(0, 10),
    formatStage1DateKey: scopeSandbox.helpers.formatStage1DateKey,
    formatAtomicRepoTransferHours: (value) => Number(value).toFixed(2).replace('.', ',') };
vm.runInNewContext(`${source.slice(previewStart, previewEnd)}\nthis.helpers = {
    renderStage1NoClassificationPreview
};`, previewSandbox);
const previewPayload = (preview, row = {}) => ({ rows: [{ _id: 'preview-row',
    hmeromhnia: '2026-06-02', kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE', ...row }],
    lifecycle_projection: { stage1_no_classification_preview_items: [preview] } });
assert.match(previewSandbox.helpers.renderStage1NoClassificationPreview(previewPayload({
    date: '2026-06-02', safe: true, classification: 'NON_WORK' }), '2026-06-02'),
    /Αν δεν επιλεγεί χαρακτηρισμός:[\s\S]*Θα επιλυθεί ως ΜΗ ΕΡΓΑΣΙΑ\./);
assert.match(previewSandbox.helpers.renderStage1NoClassificationPreview(previewPayload({
    date: '2026-06-02', safe: true, classification: 'REST_REPO',
    source_date: '2026-06-05' }), '2026-06-02'),
    /Θα επιλυθεί ως ΑΝΑΠΑΥΣΗ \/ ΡΕΠΟ\.[\s\S]*Μεταφορά ρεπό από 05\/06\/2026\./);
assert.match(previewSandbox.helpers.renderStage1NoClassificationPreview(previewPayload({
    date: '2026-06-02', safe: false, requires_further_review: true }), '2026-06-02'),
    /Δεν υπάρχει ασφαλής αυτόματη επίλυση\.[\s\S]*περαιτέρω έλεγχο/);
const immutablePreviewPayload = previewPayload({ date: '2026-06-02', safe: true,
    classification: 'NON_WORK' });
const immutablePreviewBefore = JSON.stringify(immutablePreviewPayload);
previewSandbox.helpers.renderStage1NoClassificationPreview(
    immutablePreviewPayload, '2026-06-02');
assert.equal(JSON.stringify(immutablePreviewPayload), immutablePreviewBefore);
assert.equal(previewSandbox.helpers.renderStage1NoClassificationPreview(previewPayload({
    date: '2026-06-02', safe: true, classification: 'REST_REPO' }, {
        adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ'
    }), '2026-06-02'), '');
assert.match(source, /const weekDates = stage1NaturalWeekDates\(scope\.week_start\)/);
assert.match(source, /renderStage1MatrixDayCell\([\s\S]*payload, date, relevantDates/);
assert.match(source, /const editable = actionable && relevantDates\.includes\(date\) && Boolean\(row\)/);
assert.doesNotMatch(source.match(/function renderStage1DayFacts[\s\S]*?\n}/)?.[0] || '',
    /context_only_dates/);

const editorStart = source.indexOf('function stage1ClassificationForRow');
const editorEnd = source.indexOf('async function loadWeeklyHrLeaveCategories');
const sandbox = { weeklyHrLeaveCategories: [
    { value: 'ΑΔΚΑΝ', label: 'Κανονική άδεια' },
    { value: 'ΑΔΑΝΕΥΑΠ', label: 'Ασθένεια χωρίς αποδοχές' }
],
    weeklyHrStage1DayDrafts: new Map(), weeklyHrStage1DaySelected: new Set(),
    escapeHtml: String, formatStage1DateKey: scopeSandbox.helpers.formatStage1DateKey,
    stage1DateKey: (value) => String(value).slice(0, 10) };
vm.runInNewContext(`${source.slice(editorStart, editorEnd)}\nthis.helpers = { stage1ClassificationForRow, renderStage1DayEditor };`, sandbox);
const payload = { workflow: { unclassified_stage2_candidates: [
    { date: '2026-06-02', label: 'Προς εξέταση ως ΑΝΑΠΑΥΣΗ / ΡΕΠΟ' }
] }, rows: [
    { _id: 'u', hmeromhnia: '2026-06-02', kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' },
    { _id: 'l', hmeromhnia: '2026-06-04', adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' },
    { _id: 's', hmeromhnia: '2026-06-05', astheneia_apologistika: true,
        kathgoria_adeias_apologistika: 'ΑΔΑΝΕΥΑΠ' },
    { _id: 'a', hmeromhnia: '2026-06-06', apousia_apologistika: true }
] };
assert.equal(sandbox.helpers.stage1ClassificationForRow(payload.rows[0]), 'UNCLASSIFIED');
assert.equal(sandbox.helpers.stage1ClassificationForRow(payload.rows[1]), 'LEAVE');
assert.equal(sandbox.helpers.stage1ClassificationForRow(payload.rows[2]), 'SICKNESS');
assert.equal(sandbox.helpers.stage1ClassificationForRow(payload.rows[3]), 'ABSENCE');
const editors = payload.rows.map((row) => sandbox.helpers.renderStage1DayEditor(payload,
    String(row.hmeromhnia).slice(0, 10))).join('');
assert.equal((editors.match(/weekly-hr-stage1-day d-inline-flex/g) || []).length, 4);
assert.match(editors, />—<\/option>/);
assert.match(editors, />Άδεια<\/option>/);
assert.match(editors, /value="ΑΔΚΑΝ" selected>Κανονική άδεια/);
assert.match(editors, />Ασθένεια<\/option>/);
assert.match(editors, />Απουσία<\/option>/);
assert.doesNotMatch(editors, />ΡΕΠΟ<\/option>/);
assert.match(editors, /Προς εξέταση ως ΑΝΑΠΑΥΣΗ \/ ΡΕΠΟ/);
const nonWorkEditor = sandbox.helpers.renderStage1DayEditor({ ...payload,
    workflow: { unclassified_stage2_candidates: [{ date: '2026-06-02',
        label: 'Προς εξέταση ως ΜΗ ΕΡΓΑΣΙΑ' }] } }, '2026-06-02');
assert.match(nonWorkEditor, /Προς εξέταση ως ΜΗ ΕΡΓΑΣΙΑ/);
assert.doesNotMatch(source, /Οι αχαρακτήριστες ημέρες θα εξεταστούν στο επόμενο στάδιο ως πιθανό ΡΕΠΟ/);
const sicknessEditor = sandbox.helpers.renderStage1DayEditor(payload, '2026-06-05');
assert.match(sicknessEditor, /weekly-hr-stage1-leave-category/);
assert.doesNotMatch(sicknessEditor, /disabled aria-disabled="true"/);
assert.match(sicknessEditor, /value="ΑΔΑΝΕΥΑΠ" selected/);
assert.match(source, /function formatStage1LeaveCategoryLabel/);
const labelHelper = vm.runInNewContext(`(() => { ${source.match(/function formatStage1LeaveCategoryLabel[\s\S]*?\n}/)?.[0]} return formatStage1LeaveCategoryLabel; })()`);
assert.equal(labelHelper('ΑΔΑΠΕΜ..... - Περιγραφή'), 'ΑΔΑΠΕΜ. - Περιγραφή');
assert.equal(labelHelper('ΑΔΚΑΝ - Κανονική άδεια'), 'ΑΔΚΑΝ - Κανονική άδεια');
assert.match(editors, /value="ΑΔΚΑΝ" selected>Κνονική άδεια|value="ΑΔΚΑΝ" selected>Κανονική άδεια/);
assert.match(css, /weekly-hr-stage1-leave-category[\s\S]*width:\s*30rem/);

const eligibilityStart = source.indexOf('function isWeeklyHrStage1Selectable');
const eligibilityEnd = source.indexOf('const workflowStageNames');
const eligibilitySandbox = { weeklyHrStage1DayDrafts: new Map() };
vm.runInNewContext(`${source.slice(eligibilityStart, eligibilityEnd)}\nthis.helpers = {
    isWeeklyHrStage1Selectable, isWeeklyHrStage1Completable,
    weeklyHrStage1BusinessStatus };`, eligibilitySandbox);
const completedDerived = { stage1_status: 'OPEN', write_enabled: true, rows: [{ _id: 'r1' }],
    workflow: { next_required_hr_stage: 'REPO_RESOLUTION' },
    lifecycle_projection: { stages: { stage1: {
        business_status: 'COMPLETED', pending_count: 0
    } } } };
assert.equal(eligibilitySandbox.helpers.weeklyHrStage1BusinessStatus(completedDerived),
    'COMPLETED');
assert.equal(eligibilitySandbox.helpers.isWeeklyHrStage1Selectable(completedDerived), false);
const activeDerived = { ...completedDerived,
    lifecycle_projection: { stages: { stage1: { business_status: 'OPEN' } } } };
assert.equal(eligibilitySandbox.helpers.isWeeklyHrStage1Selectable(activeDerived), true);
assert.equal(eligibilitySandbox.helpers.isWeeklyHrStage1Completable(activeDerived), true);
eligibilitySandbox.weeklyHrStage1DayDrafts.set('r1', { classification: 'LEAVE' });
assert.equal(eligibilitySandbox.helpers.isWeeklyHrStage1Selectable(activeDerived), true);
assert.equal(eligibilitySandbox.helpers.isWeeklyHrStage1Completable(activeDerived), false);
assert.match(source, /Αποθηκεύστε πρώτα τους χαρακτηρισμούς και μετά ολοκληρώστε το Στάδιο 1/);

// 0014-shaped integration: three OPEN scopes are eligible and selected, while
// the already completed week remains ineligible. Positive daily classification
// is deliberately not part of completion eligibility.
const toolbarStart = source.indexOf('function isWeeklyHrStage1Selectable');
const toolbarEnd = source.indexOf('function updateWeeklyHrStage1BulkToolbar');
const weeklyPayloads = new Map();
const weeklySelected = new Set();
const toolbarSandbox = {
    weeklyHrStage1Payloads: weeklyPayloads,
    weeklyHrStage1Selected: weeklySelected,
    weeklyHrStage1DayDrafts: new Map(),
    weeklyHrStage1DaySelected: new Set(),
    weeklyHrStage1BulkSubmitting: false,
    weeklyHrStage1DaySaving: false,
    weeklyHrStage1AttentionTooltip: 'Πληροφορίες Σταδίου 1',
    stage1DisplayFilters: { employeeQuery: '', status: 'ALL',
        leave: false, sickness: false, absence: false },
    stage1PayloadsForDisplay: () => [...weeklyPayloads.values()],
    stage1ApplyDisplayFilters: (payloads) => payloads.filter((payload) => {
        const selected = toolbarSandbox.stage1DisplayFilters.status;
        const status = payload.lifecycle_projection.stages.stage1.business_status;
        return selected === 'ALL' || (selected === 'NEEDS_ACTION' && status === 'OPEN') ||
            selected === status;
    }).map((payload) => ({ payload })),
    compareWeeklyHrStage1Payloads: () => 0,
    weeklyHrStage1Key: (scope) => scope.key,
    escapeHtml: String
};
vm.runInNewContext(`${source.slice(toolbarStart, toolbarEnd)}\nthis.helpers = {
    isWeeklyHrStage1Selectable, isWeeklyHrStage1Completable,
    weeklyHrStage1Counts, renderWeeklyHrStage1BulkToolbar,
    visibleWeeklyHrStage1Payloads, pruneHiddenWeeklyHrStage1Selections
};`, toolbarSandbox);
const openPayload = (id) => ({ scope: { key: id }, stage1_status: 'OPEN', write_enabled: true,
    rows: [{ _id: id, kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' }],
    workflow: { next_required_hr_stage: 'LEAVE_CLASSIFICATION' },
    lifecycle_projection: { stages: { stage1: { business_status: 'OPEN' } } } });
for (const [key, item] of [['w1', openPayload('03')], ['w2', openPayload('09')],
    ['w4', openPayload('22')], ['w3', { ...completedDerived, scope: { key: 'w3' } }]]) {
    item.scope.key = key;
    weeklyPayloads.set(key, item);
}
for (const key of ['w1', 'w2', 'w4']) weeklySelected.add(key);
const enabledToolbar = toolbarSandbox.helpers.renderWeeklyHrStage1BulkToolbar();
assert.equal(toolbarSandbox.helpers.weeklyHrStage1Counts().selected, 3);
const enabledButton = enabledToolbar.match(
    /<button[^>]*weekly-hr-bulk-complete[\s\S]*?<\/button>/)?.[0] || '';
assert.match(enabledButton, /Μαζική ολοκλήρωση/);
assert.doesNotMatch(enabledButton, /disabled/);
toolbarSandbox.weeklyHrStage1DayDrafts.set('03', { classification: 'LEAVE',
    kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' });
assert.equal(toolbarSandbox.helpers.isWeeklyHrStage1Selectable(weeklyPayloads.get('w1')), true);
toolbarSandbox.helpers.pruneHiddenWeeklyHrStage1Selections();
assert.equal(weeklySelected.has('w1'), true);
const toolbarWithDraft = toolbarSandbox.helpers.renderWeeklyHrStage1BulkToolbar();
assert.match(toolbarWithDraft.match(
    /<button[^>]*weekly-hr-bulk-complete[\s\S]*?<\/button>/)?.[0] || '', /disabled/);
assert.doesNotMatch(toolbarWithDraft.match(
    /<button[^>]*weekly-hr-save-day-classifications[\s\S]*?<\/button>/)?.[0] || '',
    /disabled/);
assert.match(toolbarWithDraft, /⚠ 1 μη αποθηκευμένη αλλαγή/);
toolbarSandbox.weeklyHrStage1DayDrafts.clear();
assert.equal(weeklySelected.has('w1'), true);
assert.doesNotMatch(toolbarSandbox.helpers.renderWeeklyHrStage1BulkToolbar().match(
    /<button[^>]*weekly-hr-bulk-complete[\s\S]*?<\/button>/)?.[0] || '', /disabled/);
assert.equal(toolbarSandbox.helpers.isWeeklyHrStage1Selectable(completedDerived), false);
weeklySelected.clear();
assert.match(toolbarSandbox.helpers.renderWeeklyHrStage1BulkToolbar()
    .match(/<button[^>]*weekly-hr-bulk-complete[\s\S]*?<\/button>/)?.[0] || '', /disabled/);
const blockedPayload = { ...openPayload('blocked'),
    workflow: { next_required_hr_stage: 'BLOCKED' } };
assert.equal(toolbarSandbox.helpers.isWeeklyHrStage1Selectable(blockedPayload), false);
weeklyPayloads.clear();
const hiddenCompletedPayload = { ...completedDerived,
    scope: { key: 'hidden-completed', employee_kodikos: '0001' } };
const visibleActivePayload = { ...openPayload('visible'),
    scope: { key: 'visible-active', employee_kodikos: '0002' } };
weeklyPayloads.set('hidden-completed', hiddenCompletedPayload);
weeklyPayloads.set('visible-active', visibleActivePayload);
assert.equal(JSON.stringify(toolbarSandbox.helpers.weeklyHrStage1Counts()), JSON.stringify({
    total: 2, needsAction: 1, open: 1, stale: 0, completed: 1, blocked: 0,
    visible: 2, selected: 0, selectedDays: 0, drafts: 0, selectedDrafts: 0
}));
weeklySelected.add('hidden-completed');
weeklySelected.add('visible-active');
toolbarSandbox.helpers.pruneHiddenWeeklyHrStage1Selections();
assert.deepEqual([...weeklySelected], ['visible-active']);
assert.equal(toolbarSandbox.helpers.weeklyHrStage1Counts().visible, 2);
assert.equal(toolbarSandbox.helpers.weeklyHrStage1Counts().selected, 1);
toolbarSandbox.stage1DisplayFilters.status = 'BLOCKED';
weeklyPayloads.set('visible-blocked', { ...blockedPayload,
    scope: { key: 'visible-blocked', employee_kodikos: '0003' },
    lifecycle_projection: { stages: { stage1: { business_status: 'BLOCKED' } } } });
toolbarSandbox.helpers.pruneHiddenWeeklyHrStage1Selections();
assert.equal(toolbarSandbox.helpers.weeklyHrStage1Counts().visible, 1);
assert.equal(toolbarSandbox.helpers.weeklyHrStage1Counts().selected, 1);
assert.deepEqual([...weeklySelected], ['visible-active']);
assert.match(source, /visibleWeeklyHrStage1Payloads\(\)\.forEach\(\(payload\)/);
assert.match(source, /const visibleEligibleKeys = pruneHiddenWeeklyHrStage1Selections\(\)/);
assert.doesNotMatch(source.match(/function isWeeklyHrStage1Selectable[\s\S]*?\n}/)?.[0] || '',
    /classificationForRow|LEAVE|SICKNESS|ABSENCE/);
assert.match(source, /id="stage1EmployeeSearch"/);
assert.match(source, /placeholder="Όνομα ή κωδικός εργαζομένου"/);
assert.match(source, /id="stage1StatusFilter"/);
assert.match(source, /value="ALL"/);
assert.match(source, /value="NEEDS_ACTION"/);
assert.match(source, /value="BLOCKED"/);
assert.match(source, /value="STALE"/);
assert.match(source, /value="COMPLETED"/);
assert.match(source, /id="stage1FilterLeave"/);
assert.match(source, /id="stage1FilterSickness"/);
assert.match(source, /id="stage1FilterAbsence"/);

const filterHelpersStart = source.indexOf('function stage1ClassificationForRow');
const filterHelpersEnd = source.indexOf('function stage1RelevantDates', filterHelpersStart);
const businessStatusFunction = source.match(
    /function weeklyHrStage1BusinessStatus\([\s\S]*?\n}/)?.[0] || '';
const cardRendererSource = source.match(
    /function renderWeeklyHrStage1Card\([\s\S]*?\n}/)?.[0];
assert.ok(cardRendererSource);
const cardSandbox = {
    weeklyHrStage1Key: () => 'deferred-week',
    weeklyHrHasOnlyOrphanBlockers: () => false,
    weeklyHrBlockedExplanation: () => '',
    isWeeklyHrStage1Selectable: () => false,
    weeklyHrStage1Selected: new Set(),
    weeklyHrStage1IndexWarning: () => '',
    stage1RelevantDates: () => [],
    stage1NaturalWeekDates: () => [],
    renderStage1MatrixDayCell: () => '',
    weeklyHrOrphanRows: () => [],
    renderWeeklyHrOrphanItem: () => '',
    weeklyHrZeroLengthRows: () => [],
    renderWeeklyHrZeroLengthItem: () => '',
    weeklyHrSuspiciousShortRows: () => [],
    renderWeeklyHrSuspiciousShortItem: () => '',
    formatStage1DateKey: scopeSandbox.helpers.formatStage1DateKey,
    escapeHtml: String
};
vm.runInNewContext(`${guidanceHelpers}\n${businessStatusFunction}\n${cardRendererSource}\n` +
    'this.render = renderWeeklyHrStage1Card;', cardSandbox);
const deferredCard = cardSandbox.render({
    scope: { employee_kodikos: '0001', week_start: '2026-06-29', week_end: '2026-07-05' },
    lifecycle_projection: { stages: { stage1: {
        business_status: 'DEFERRED_TO_NEXT_PERIOD'
    } } }
});
assert.match(deferredCard,
    /<span class="badge bg-secondary">Θα μεταφερθεί στην επόμενη περίοδο<\/span>/);
assert.doesNotMatch(deferredCard, /DEFERRED_TO_NEXT_PERIOD/);

const filterSandbox = {};
vm.runInNewContext(`${source.match(/function stage1DateKey[\s\S]*?\n}/)?.[0]}\n` +
    `${businessStatusFunction}\n${source.slice(filterHelpersStart, filterHelpersEnd)}\n` +
    'this.helpers = { stage1ApplyDisplayFilters, stage1FilteredDatesForPayload, ' +
    'stage1PayloadsForDisplay };',
filterSandbox);
const filterPayload = (status, id, rows = [], employeeName = '') => ({
    scope: { employee_kodikos: id, week_start: `2026-06-${id}`, week_end: `2026-06-${id}` },
    employee_name: employeeName,
    stage1_status: status,
    lifecycle_projection: { stages: { stage1: { business_status: status } } },
    rows
});
const classifiedRows = [
    { _id: 'leave', hmeromhnia: '2026-06-01', adeia_apologistika: true,
        kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' },
    { _id: 'possible', hmeromhnia: '2026-06-02', adeia_apologistika: false,
        kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' },
    { _id: 'sickness', hmeromhnia: '2026-06-03', astheneia_apologistika: true },
    { _id: 'absence', hmeromhnia: '2026-06-04', apousia_apologistika: true },
    { _id: 'none', hmeromhnia: '2026-06-05' }
];
const statusPayloads = [
    filterPayload('OPEN', '01', classifiedRows, 'Γιώργος Παπαδόπουλος'),
    filterPayload('STALE', '08', [], 'Μαρία Νικολάου'),
    filterPayload('COMPLETED', '15',
        [classifiedRows[0], classifiedRows[2], classifiedRows[3]], 'Ελένη Δημητρίου'),
    filterPayload('BLOCKED', '22', [classifiedRows[0], classifiedRows[3]], 'Νίκος Πέτρου')
];
const applyFilters = (filters) => filterSandbox.helpers.stage1ApplyDisplayFilters(
    statusPayloads, filters);
const defaultFilters = { employeeQuery: '', status: 'ALL',
    leave: false, sickness: false, absence: false };
assert.match(source, /const stage1DisplayFilters = \{[\s\S]*?status: 'ALL',/);
assert.deepEqual(applyFilters(defaultFilters).map(({ payload }) => payload.stage1_status),
    ['OPEN', 'STALE', 'COMPLETED', 'BLOCKED']);
assert.deepEqual(applyFilters({ ...defaultFilters, status: 'STALE' })
    .map(({ payload }) => payload.stage1_status), ['STALE']);
assert.deepEqual(applyFilters({ ...defaultFilters, status: 'NEEDS_ACTION' })
    .map(({ payload }) => payload.stage1_status), ['OPEN']);
assert.deepEqual(applyFilters({ ...defaultFilters, status: 'BLOCKED' })
    .map(({ payload }) => payload.stage1_status), ['BLOCKED']);
assert.deepEqual(applyFilters({ ...defaultFilters, status: 'COMPLETED' })
    .map(({ payload }) => payload.stage1_status), ['COMPLETED']);
assert.deepEqual(applyFilters({ ...defaultFilters, employeeQuery: 'παπαδοπουλος' })
    .map(({ payload }) => payload.scope.employee_kodikos), ['01']);
assert.deepEqual(applyFilters({ ...defaultFilters, employeeQuery: '  08  ' })
    .map(({ payload }) => payload.scope.employee_kodikos), ['08']);
assert.deepEqual(applyFilters({ ...defaultFilters, employeeQuery: 'ΓΙΏΡΓΟΣ' })
    .map(({ payload }) => payload.scope.employee_kodikos), ['01']);
assert.equal(applyFilters({ ...defaultFilters, employeeQuery: 'Παπαδόπουλος',
    status: 'BLOCKED' }).length, 0);
assert.deepEqual(applyFilters({ ...defaultFilters, employeeQuery: 'Πέτρου',
    status: 'BLOCKED' }).map(({ payload }) => payload.scope.employee_kodikos), ['22']);
assert.deepEqual(applyFilters({ ...defaultFilters, employeeQuery: '' })
    .map(({ payload }) => payload.scope.employee_kodikos), ['01', '08', '15', '22']);
const leaveResults = applyFilters({ ...defaultFilters, leave: true });
assert.deepEqual(leaveResults.map(({ payload }) => payload.stage1_status),
    ['OPEN', 'COMPLETED', 'BLOCKED']);
assert.deepEqual(Array.from(leaveResults[0].dates), ['2026-06-01']);
assert.equal(filterSandbox.helpers.stage1ApplyDisplayFilters([
    filterPayload('OPEN', '29', [classifiedRows[1]])
], { ...defaultFilters, leave: true }).length, 0);
const leaveSickness = applyFilters({ ...defaultFilters, leave: true, sickness: true });
assert.deepEqual(Array.from(leaveSickness[0].dates), ['2026-06-01', '2026-06-03']);
assert.deepEqual(applyFilters({ ...defaultFilters, sickness: true })
    .map(({ payload }) => payload.stage1_status), ['OPEN', 'COMPLETED']);
const absence = applyFilters({ ...defaultFilters, absence: true });
assert.deepEqual(Array.from(absence[0].dates), ['2026-06-04']);
assert.equal(absence.some(({ payload }) => payload.stage1_status === 'COMPLETED'), true);
assert.deepEqual(absence.map(({ payload }) => payload.stage1_status),
    ['OPEN', 'COMPLETED', 'BLOCKED']);

const completedLeavePayload = (kodikos, date) => filterPayload('COMPLETED', kodikos, [{
    _id: `${kodikos}-leave`, hmeromhnia: date, employee_id: `employee-${kodikos}`,
    kodikos, adeia_apologistika: true,
    kathgoria_adeias_apologistika: 'ΑΔΚΑΝ'
}]);
const employee0031 = completedLeavePayload('0031', '2026-06-01');
employee0031.scope.week_start = '2026-06-01';
employee0031.scope.week_end = '2026-06-07';
const employee0015 = completedLeavePayload('0015', '2026-06-30');
const allEmployeesPayloads = new Map([
    ['0031|2026-06-01', employee0031], ['0015|2026-06-30', employee0015]
]);
filterSandbox.weeklyHrStage1Payloads = allEmployeesPayloads;
filterSandbox.visibleWeeklyHrPayloads = () => [employee0015];
filterSandbox.stage1DisplayFilters = { ...defaultFilters, leave: true };
const allCompletedLeaveResults = filterSandbox.helpers.stage1ApplyDisplayFilters(
    filterSandbox.helpers.stage1PayloadsForDisplay(), filterSandbox.stage1DisplayFilters);
assert.deepEqual(Array.from(allCompletedLeaveResults,
    ({ payload }) => payload.scope.employee_kodikos),
    ['0031', '0015']);
assert.deepEqual(Array.from(allCompletedLeaveResults[0].dates), ['2026-06-01']);
filterSandbox.stage1DisplayFilters = defaultFilters;
assert.deepEqual(Array.from(filterSandbox.helpers.stage1PayloadsForDisplay(),
    (payload) => payload.scope.employee_kodikos), ['0031', '0015']);

const manyEmployeePayloads = [
    completedLeavePayload('0001', '2026-06-01'),
    completedLeavePayload('0002', '2026-06-02'),
    filterPayload('OPEN', '0003'),
    filterPayload('BLOCKED', '0004'),
    completedLeavePayload('0010', '2026-06-10'),
    completedLeavePayload('0030', '2026-06-30'),
    employee0031
];
manyEmployeePayloads[1].rows[0].adeia_apologistika = false;
manyEmployeePayloads[1].rows[0].kathgoria_adeias_apologistika = 'POSSIBLE_LEAVE';
const statusCodes = (filters) => Array.from(
    filterSandbox.helpers.stage1ApplyDisplayFilters(manyEmployeePayloads, filters),
    ({ payload }) => payload.scope.employee_kodikos
);
assert.deepEqual(statusCodes({ ...defaultFilters, status: 'COMPLETED' }),
    ['0001', '0002', '0010', '0030', '0031']);
assert.deepEqual(statusCodes({ ...defaultFilters, status: 'NEEDS_ACTION' }), ['0003']);
assert.deepEqual(statusCodes({ ...defaultFilters, status: 'BLOCKED' }), ['0004']);
assert.deepEqual(statusCodes(defaultFilters),
    ['0001', '0002', '0003', '0004', '0010', '0030', '0031']);
assert.deepEqual(statusCodes({ ...defaultFilters, leave: true }),
    ['0001', '0010', '0030', '0031']);

const countsSandbox = {
    weeklyHrStage1Payloads: new Map(statusPayloads.map((payload, index) =>
        [String(index), payload])),
    weeklyHrStage1Selected: new Set(),
    isWeeklyHrStage1Selectable: () => false,
    weeklyHrStage1DraftCount: () => 0,
    weeklyHrStage1DaySelected: new Set(),
    weeklyHrStage1DayDrafts: new Map(),
    stage1PayloadsForDisplay: () => statusPayloads,
    visibleWeeklyHrStage1Payloads: () => statusPayloads,
    weeklyHrStage1Key: (scope) => scope.employee_kodikos
};
vm.runInNewContext(`${businessStatusFunction}\n` +
    `${source.match(/function weeklyHrStage1Counts\([\s\S]*?\n}/)?.[0]}\n` +
    'this.counts = weeklyHrStage1Counts;', countsSandbox);
const countsBefore = JSON.stringify(countsSandbox.counts());
applyFilters({ ...defaultFilters, leave: true });
assert.equal(JSON.stringify(countsSandbox.counts()), countsBefore);

const toolbarSource = source.slice(source.indexOf('function renderWeeklyHrStage1BulkToolbar'),
    source.indexOf('function updateWeeklyHrStage1BulkToolbar'));
for (const legacyControl of ['weekly-hr-select-all', 'weekly-hr-clear-all',
    'weekly-hr-bulk-complete', 'weekly-hr-select-all-days', 'weekly-hr-clear-all-days',
    'weekly-hr-classify-selected', 'weekly-hr-save-day-classifications']) {
    assert.match(toolbarSource, new RegExp(legacyControl));
}
const legacyBulkControls = toolbarSource.match(
    /<div class="[^"]*weekly-hr-legacy-bulk-controls[^"]*">[\s\S]*?<\/div>/)?.[0] || '';
assert.match(legacyBulkControls, /class="d-flex/);
assert.doesNotMatch(legacyBulkControls, /\bd-none\b/);
assert.match(legacyBulkControls, /Επιλογή όλων/);
assert.match(legacyBulkControls, /Αποεπιλογή όλων/);
assert.match(toolbarSource, /Μαζική ολοκλήρωση/);
assert.doesNotMatch(toolbarSource, /d-none border-top[\s\S]*weekly-hr-day-bulk-toolbar/);
assert.match(toolbarSource, /Αναζήτηση εργαζομένου/);
assert.match(toolbarSource, /Όνομα ή κωδικός εργαζομένου/);
assert.match(toolbarSource, /Κατάσταση/);
assert.match(source, /renderWeeklyHrStage1Card\(payload, filteredDates = null\)/);
assert.match(source, /renderStage1MatrixDayCell\([\s\S]*payload, date, relevantDates/);
assert.match(source, /function stage1PayloadsForDisplay\(\) \{\s*return \[\.\.\.weeklyHrStage1Payloads\.values\(\)\];\s*}/);
assert.match(source.match(/function weeklyHrStage1Counts[\s\S]*?\n}/)?.[0] || '',
    /stage1PayloadsForDisplay\(\)/);
assert.match(source.match(/function renderWeeklyHrStage1Presentation[\s\S]*?\n}/)?.[0] || '',
    /stage1PayloadsForDisplay\(\)/);
assert.match(source.match(/function updateEmploymentReviewWorkflowPresentation[\s\S]*?\n}/)?.[0] || '',
    /derivePeriodLifecyclePresentation\(allPayloads, currentEmploymentPeriodControl,/);
assert.match(source, /weekly-hr-select-all-days'[\s\S]*?visibleWeeklyHrStage1Payloads\(\)/);
const stage1PresentationSource = source.match(
    /function renderWeeklyHrStage1Presentation\(\)[\s\S]*?\n}/)?.[0] || '';
assert.match(stage1PresentationSource, /Δεν βρέθηκαν εγγραφές με τα επιλεγμένα φίλτρα/);
assert.match(stage1PresentationSource,
    /stage1PayloadsForDisplay\(\)\.length > 0 && filtered\.length === 0/);
const employeeSearchHandler = source.match(
    /document\.addEventListener\('input', \(event\) => \{\n\s*if \(!event\.target\.closest\('#stage1EmployeeSearch'\)\)[\s\S]*?^\}\);/m
)?.[0] || '';
assert.match(employeeSearchHandler, /stage1DisplayFilters\.employeeQuery = event\.target\.value/);
assert.doesNotMatch(employeeSearchHandler, /fetch\s*\(/);
for (const internalStatus of ['OPEN', 'BLOCKED', 'STALE', 'COMPLETED']) {
    assert.match(source, new RegExp(`weeklyHrStage1BusinessStatus\\(payload\\).*${internalStatus}`,
        's'));
}
const stage1ToolbarCss = css.match(/\.weekly-hr-stage1-bulk-toolbar\s*\{[^}]*\}/)?.[0] || '';
assert.ok(stage1ToolbarCss, 'Stage 1 toolbar CSS contract must exist');
assert.match(stage1ToolbarCss, /position:\s*sticky/);
const stage1TableHeaderCss = css.match(
    /\.weekly-hr-stage1-table\s*>\s*thead\s*>\s*tr\s*>\s*th\s*\{[^}]*\}/
)?.[0] || '';
assert.ok(stage1TableHeaderCss, 'Stage 1 table-header CSS contract must exist');
assert.match(stage1TableHeaderCss, /position:\s*sticky/);
assert.match(css, /\.weekly-hr-stage1-bulk-toolbar \.weekly-hr-bulk-complete\s*\{[\s\S]*?height:\s*auto/);

const resultRendererSource = source.match(
    /function renderWeeklyHrStage1BulkResult\([\s\S]*?\n}/)?.[0] || '';
const resultPayloads = [];
const resultRenderer = vm.runInNewContext(`(() => { ${resultRendererSource}
    return renderWeeklyHrStage1BulkResult; })()`, {
    escapeHtml: String,
    EmploymentReviewGuidanceUi: require('./employmentReviewGuidanceUi'),
    currentCanonicalLifecyclePayloads: resultPayloads,
    formatStage1DateKey: scopeSandbox.helpers.formatStage1DateKey
});
const failedBulk = resultRenderer({ requested_count: 3, completed_count: 0,
    already_completed_count: 0, failed_count: 3, blocked_count: 0,
    results: [{ scope: { week_start: '2026-06-01', week_end: '2026-06-07' },
        status: 'FAILED', code: 'PERIOD_CONTROL_HISTORICAL_RECONSTRUCTION_REQUIRED',
        message: 'Απαιτείται ρητή ανακατασκευή ή επανεκτίμηση της εκπρόθεσμης περιόδου.' }] });
assert.match(failedBulk.html, /Εβδομάδα/);
assert.match(failedBulk.html, /Αποτέλεσμα/);
assert.match(failedBulk.html, /Αιτία/);
assert.match(failedBulk.html, /01\/06\/2026–07\/06\/2026/);
assert.ok(failedBulk.html.includes(require('./employmentReviewGuidance').describe(
    'PERIOD_CONTROL_HISTORICAL_RECONSTRUCTION_REQUIRED').message));
assert.doesNotMatch(failedBulk.html, /PERIOD_CONTROL_HISTORICAL_RECONSTRUCTION_REQUIRED/);
const resultScope = { employee_id: '0039-id', ypokatasthma: '0000',
    week_start: '2026-09-07', week_end: '2026-09-13' };
resultPayloads.push({ scope: { ...resultScope, week_start: '2026-09-14' },
    lifecycle_projection: { stages: { stage1: { reviewed_possible_leave_dates: ['2026-09-15'] } } } });
resultPayloads.push({ scope: resultScope, lifecycle_projection: { stages: { stage1: {
    reviewed_possible_leave_dates: ['2026-09-12', '2026-09-13'], pending_dates: [] } } } });
const completedResult = { requested_count: 1, completed_count: 1,
    results: [{ scope: resultScope, status: 'COMPLETED' }] };
const pendingResult = resultRenderer(completedResult);
assert.equal(pendingResult.icon, 'success');
assert.equal(pendingResult.title, 'Ολοκληρώθηκε το Στάδιο 1');
assert.match(pendingResult.html, /<dd>1\/1<\/dd>/);
assert.match(pendingResult.html, /Ημέρες προς εξέταση<\/dt><dd>2<\/dd>/);
assert.match(pendingResult.html, /Στάδιο 2/);
assert.match(pendingResult.html, /Στάδιο 3/);
assert.equal(failedBulk.icon, 'warning');
const repeatedResult = resultRenderer({ ...completedResult, completed_count: 0,
    already_completed_count: 1, results: [{ scope: resultScope, status: 'ALREADY_COMPLETED' }] });
assert.equal(repeatedResult.icon, 'success');
assert.match(repeatedResult.html, /Ήδη ολοκληρωμένες: 1/);
assert.match(repeatedResult.html, /Δεν αποθηκεύτηκε νέα ολοκλήρωση/);
const noRefresh = resultRenderer(completedResult, { refreshSucceeded: false });
assert.equal(noRefresh.icon, 'success');
assert.match(noRefresh.html, /Η νέα κατάσταση των ημερών δεν επιβεβαιώθηκε/);
assert.match(noRefresh.html, /Ημέρες προς εξέταση<\/dt><dd>Εκκρεμεί επιβεβαίωση/);
resultPayloads[1].lifecycle_projection.stages.stage1.reviewed_possible_leave_dates = [];
const settledResult = resultRenderer(completedResult);
assert.match(settledResult.html, /Ημέρες προς εξέταση<\/dt><dd>0<\/dd>/,
    'other weeks must not contaminate the result');
assert.match(source, /Τελική εξέταση πιθανής άδειας στο Στάδιο 3\./);
assert.match(source, /Δεν υπάρχουν ανέλεγκτες πιθανές άδειες\./);

const expectedDefaultReason =
    'Επιβεβαίωση εβδομαδιαίου ελέγχου Σταδίου 1 βάσει των ήδη αποθηκευμένων χαρακτηρισμών.';
const bulkFunctionSource = source.slice(
    source.indexOf('async function completeWeeklyHrStage1BulkFromUi'),
    source.indexOf("document.addEventListener('click'", source.indexOf('async function completeWeeklyHrStage1BulkFromUi'))
);
const submittedReasons = [];
const submittedScopes = [];
const bulkEvents = [];
const bulkPresentations = [];
let editedReason = null;
let bulkResponse = { ok: true, body: { success: true, requested_count: 1,
    completed_count: 1, already_completed_count: 0, failed_count: 0,
    blocked_count: 0, results: [] } };
let loadResultsCalls = 0;
let scopeRefreshCalls = 0;
let loadResultsOutcome = true;
const searchFilters = {
    ypokatasthma: { value: '0000' }, apo_hmeromhnia: { value: '2026-06-01' },
    eos_hmeromhnia: { value: '2026-06-30' }, kodikos: { value: '0014' },
    employmentEmployeeLimit: { value: '200' }
};
const bulkSandbox = {
    document: { getElementById: id => searchFilters[id] },
    loadedEmploymentReviewFilters: null,
    employmentReviewSearchLoading: false,
    weeklyHrStage1BulkSubmitting: false,
    weeklyHrStage1DaySaving: false,
    weeklyHrStage1Selected: new Set(['week-1']),
    weeklyHrStage1Payloads: new Map([['week-1', {}]]),
    weeklyHrStage1Scopes: new Map([['week-1', { ypokatasthma: '0000',
        employee_id: 'employee-14', week_start: '2026-06-01', week_end: '2026-06-07' }]]),
    isWeeklyHrStage1Eligible: () => true,
    weeklyHrStage1DraftCount: () => 0,
    pruneHiddenWeeklyHrStage1Selections: () => new Set(['week-1']),
    updateWeeklyHrStage1BulkToolbar: () => {},
    employmentReviewSwal: async (options) => options.input === 'textarea'
        ? { isConfirmed: true, value: editedReason ?? options.inputValue }
        : (bulkEvents.push(`alert:${options.title}`), { isConfirmed: true }),
    fetch: async (_url, options) => { const body = JSON.parse(options.body);
        submittedReasons.push(body.reason_or_notes);
        submittedScopes.push(body.scopes[0]);
        bulkEvents.push('bulk-response');
        return { ok: bulkResponse.ok, json: async () => bulkResponse.body }; },
    csrfToken: 'csrf', crypto: { randomUUID: () => 'request-id' },
    loadResults: async () => { loadResultsCalls++; bulkEvents.push('load-results');
        return loadResultsOutcome; },
    refreshWeeklyHrStage1Scope: async () => { scopeRefreshCalls++; },
    weeklyHrStage1Key: () => 'week-1',
    renderWeeklyHrStage1BulkResult: (_result, options) => {
        bulkPresentations.push(options);
        return { icon: 'success', title: 'Ολοκληρώθηκε το Στάδιο 1', html: 'ok' };
    },
    console
};
const writeGuard = frontendSyntheticFunctions(source, ['fetchEmploymentReviewWrite'],
    ['loadedEmploymentReviewFilters', 'employmentReviewSearchLoading']);
vm.runInNewContext(`${writeGuard}\n${bulkFunctionSource}\n
    loadedEmploymentReviewFilters = employmentReviewFilterKey();
    this.runBulk = completeWeeklyHrStage1BulkFromUi;`, bulkSandbox);
assert.equal(bulkSandbox.loadedEmploymentReviewFilters, '0000|2026-06-01|2026-06-30|0014|200');
(async () => {
    await bulkSandbox.runBulk();
    editedReason = 'Νέα αιτιολογία HR';
    await bulkSandbox.runBulk();
    bulkSandbox.weeklyHrStage1Scopes.set('week-1', { ypokatasthma: '0000',
        employee_id: 'employee-14', week_start: '2026-06-29', week_end: '2026-07-05',
        period_start: '2026-06-01', period_end: '2026-06-30' });
    await bulkSandbox.runBulk();
    assert.equal(loadResultsCalls, 3);
    assert.equal(scopeRefreshCalls, 0);
    assert.ok(bulkEvents.indexOf('bulk-response') < bulkEvents.indexOf('load-results'));
    assert.deepEqual(submittedReasons,
        [expectedDefaultReason, 'Νέα αιτιολογία HR', 'Νέα αιτιολογία HR']);
    assert.deepEqual(submittedScopes[0], { ypokatasthma: '0000',
        employee_id: 'employee-14', week_start: '2026-06-01', week_end: '2026-06-07' });
    assert.deepEqual(submittedScopes[2], { ypokatasthma: '0000',
        employee_id: 'employee-14', week_start: '2026-06-29', week_end: '2026-07-05',
        period_start: '2026-06-01', period_end: '2026-06-30' });

    bulkResponse = { ok: true, body: { success: true, requested_count: 2,
        completed_count: 1, already_completed_count: 0, failed_count: 1,
        blocked_count: 0, results: [{ status: 'COMPLETED', scope: {} },
            { status: 'FAILED', scope: {}, message: 'Χρειάζεται επανέλεγχο.' }] } };
    bulkSandbox.weeklyHrStage1Selected.add('week-1');
    await bulkSandbox.runBulk();
    assert.equal(loadResultsCalls, 4);
    assert.equal(scopeRefreshCalls, 0);

    loadResultsOutcome = false;
    bulkSandbox.weeklyHrStage1Selected.add('week-1');
    await bulkSandbox.runBulk();
    assert.equal(loadResultsCalls, 5);
    assert.ok(bulkEvents.includes('alert:Ολοκληρώθηκε το Στάδιο 1'));
    assert.equal(bulkPresentations.at(-1).refreshSucceeded, false);
    assert.equal(bulkEvents.filter(event => event === 'alert:Ολοκληρώθηκε το Στάδιο 1').length, 5);

    bulkResponse = { ok: false, body: { success: false,
        message: 'Αποτυχία μαζικής ολοκλήρωσης.' } };
    loadResultsOutcome = true;
    bulkSandbox.weeklyHrStage1Selected.add('week-1');
    await bulkSandbox.runBulk();
    assert.equal(loadResultsCalls, 5);
    assert.equal(scopeRefreshCalls, 0);
})().catch((error) => { console.error(error); process.exitCode = 1; });
assert.match(bulkFunctionSource, new RegExp(`inputValue: '${expectedDefaultReason}'`));
assert.match(bulkFunctionSource,
    /customClass:\s*\{ confirmButton: 'weekly-hr-stage1-bulk-confirm' \}/);
assert.equal((bulkFunctionSource.match(/await loadResults\(\)/g) || []).length, 1);
assert.doesNotMatch(bulkFunctionSource, /refreshWeeklyHrStage1Scope\(/);
const singleCompletionSource = source.slice(
    source.indexOf('async function completeWeeklyHrStage1FromUi'),
    source.indexOf('function renderWeeklyHrStage1BulkResult')
);
assert.match(singleCompletionSource, /await refreshWeeklyHrStage1Scope\(scope\)/);
const stageHeaderFunction = source.slice(source.indexOf('const workflowStageNames'),
    source.indexOf('function compareLifecyclePendingItems')) + source.slice(
    source.indexOf('function renderEmploymentReviewStageHeader'),
    source.indexOf('function updateEmploymentReviewWorkflowPresentation'));
const stageHeaderSandbox = { escapeHtml: String };
vm.runInNewContext(`${stageHeaderFunction}\nthis.render = renderEmploymentReviewStageHeader;`, stageHeaderSandbox);
const stageHeader = {};
stageHeaderSandbox.render(stageHeader, { stage: 'STAGE1', business_status: 'BLOCKED',
    presentation_status: 'BLOCKED', pending_count: 0 }, 'STAGE1');
assert.match(stageHeader.innerHTML, /Χρειάζεται διόρθωση/);
assert.doesNotMatch(stageHeader.innerHTML, /0 εκκρεμότητες/);
stageHeaderSandbox.render(stageHeader, { stage: 'STAGE1', business_status: 'OPEN',
    presentation_status: 'ACTIVE', pending_count: 2 }, 'STAGE1');
assert.match(stageHeader.innerHTML, /2 εκκρεμότητες/);
assert.match(source, /Εκκρεμότητες χαρακτηρισμού: <strong>\$\{counts\.needsAction}/);
assert.doesNotMatch(source, />Εκκρεμότητες: <strong>\$\{counts\.needsAction}/);
assert.match(source, /ΥΠΟΠΤΑ ΜΙΚΡΟ ΔΙΑΣΤΗΜΑ ΚΑΡΤΑΣ/);
assert.match(source, /Προδηλωμένο ωράριο:/);
assert.match(source, /Αρχικά χτυπήματα κάρτας:/);
assert.match(source, /Έλεγχος πραγματικής ημέρας/);
const blockedExplanationSource = source.match(
    /function weeklyHrBlockedExplanation\([\s\S]*?\n}/)?.[0] || '';
const orphanOnlySource = source.match(
    /function weeklyHrHasOnlyOrphanBlockers\([\s\S]*?\n}/)?.[0] || '';
const explanationSandbox = { EmploymentReviewGuidanceUi: require('./employmentReviewGuidanceUi') };
vm.runInNewContext(`${blockedExplanationSource}\n${orphanOnlySource}\nthis.explain = weeklyHrBlockedExplanation;this.onlyOrphan = weeklyHrHasOnlyOrphanBlockers;`,
    explanationSandbox);
const suspiciousPayload = { lifecycle_projection: { stages: { stage1: {
    business_status: 'BLOCKED', blockers: [
        'SUSPICIOUS_SHORT_CARD_INTERVAL_REQUIRES_HR_DECISION'
    ] } } } };
assert.match(explanationSandbox.explain(suspiciousPayload), /μικρότερο από το όριο ελέγχου της εταιρείας/);
assert.equal(explanationSandbox.onlyOrphan(suspiciousPayload), false);
assert.match(css,
    /\.employment-review-swal-popup \.swal2-confirm\.weekly-hr-stage1-bulk-confirm\s*\{[\s\S]*?white-space:\s*nowrap/);
assert.doesNotMatch(css, /\.swal2-confirm\s*\{[^}]*white-space:\s*nowrap/);
console.log('weekly HR Stage 1 compact/bulk classification UI tests passed');
