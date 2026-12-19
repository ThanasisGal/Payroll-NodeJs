'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { frontendSyntheticFunctions } = require('../../../../test/fixtures/frontendSyntheticFunctions');
const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const viewSource = fs.readFileSync(path.join(__dirname,
    '../../../../views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs'), 'utf8');
const cssSource = fs.readFileSync(path.join(__dirname, '../../../../public/css/main.css'), 'utf8');
const defaultStage2Reason =
    'Εφαρμογή των ασφαλών αυτόματων τακτοποιήσεων του Σταδίου 2, όπως προτάθηκαν από τον Έλεγχο Απασχολήσεων.';
const start = source.indexOf('function stage2BulkChangeUnavailableReason');
const end = source.indexOf('async function completeWeeklyHrStage2BulkFromUi');
assert.ok(start >= 0 && end > start);
const guidanceSource = ['stage1DateKey', 'employmentReviewGuidanceButton', 'employmentReviewInlineGuidance']
    .map((name) => {
        const implementation = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))?.[0];
        assert.ok(implementation, `${name} must exist`);
        return implementation;
    }).join('\n');
const renderSource = source.slice(start, end);
let permission = true; let periodAllowsChanges = true; let modalOptions = null;
let modalAction = 'cancel'; let completionCalls = 0;
let fetchResult = { ok: true, body: { success: true, page: 1, page_count: 1,
    details: [{ employee: '0001 — ΔΟΚΙΜΗ ΧΡΗΣΤΗΣ', week_start: '2026-05-04',
        week_end: '2026-05-10', date: '2026-05-06', before: 'Πιθανή άδεια',
        after: 'Ρεπό', safety_reason: 'Μονοσήμαντη αλλαγή.' },
    { employee: '0001 — ΔΟΚΙΜΗ ΧΡΗΣΤΗΣ', week_start: '2026-05-04',
        week_end: '2026-05-10', date: '2026-05-08', before: 'Εργασία',
        after: 'Ρεπό', safety_reason:
            'Η αλλαγή προκύπτει μονοσήμαντα από τον ολοκληρωμένο εβδομαδιαίο έλεγχο.' }] } };
const fetchCalls = [];
function fakeElement(id) {
    return { id, innerHTML: '', textContent: '', value: '', disabled: false, onclick: null,
        listeners: {}, validityMessage: '', validityReports: 0, focused: false,
        classList: { add() {}, remove() {}, toggle() {} },
        setCustomValidity(value) { this.validityMessage = value; },
        reportValidity() { this.validityReports++; }, focus() { this.focused = true; },
        addEventListener(type, listener, options) {
            this.listeners[type] = { listener, once: options?.once === true };
        },
        dispatch(type) {
            const registered = this.listeners[type];
            if (!registered) return;
            if (registered.once) delete this.listeners[type];
            return registered.listener();
        } };
}
const elements = Object.fromEntries([
    'weeklyHrStage2BulkPreviewModal', 'weeklyHrStage2PreviewReason',
    'weeklyHrStage2PreviewPrevious', 'weeklyHrStage2PreviewNext',
    'weeklyHrStage2PreviewApply', 'weeklyHrStage2BulkPreviewBody',
    'weeklyHrStage2PreviewCaseCount', 'weeklyHrStage2PreviewEmployeeCount',
    'weeklyHrStage2PreviewWeekCount', 'weeklyHrStage2PreviewDayCount',
    'weeklyHrStage2PreviewPageLabel'
].map((id) => [id, fakeElement(id)]));
const modalInstance = { show() {
    queueMicrotask(() => {
        if (modalAction === 'apply') {
            elements.weeklyHrStage2PreviewReason.value = 'Ελεγμένη προεπισκόπηση';
            elements.weeklyHrStage2PreviewApply.onclick();
        } else if (modalAction === 'paginate') {
            elements.weeklyHrStage2PreviewReason.value = 'Χειροκίνητη αιτιολογία HR';
            Promise.resolve(elements.weeklyHrStage2PreviewNext.onclick()).then(() =>
                elements.weeklyHrStage2BulkPreviewModal.dispatch('hidden.bs.modal'));
        } else if (modalAction === 'validate-empty') {
            elements.weeklyHrStage2PreviewReason.value = '';
            elements.weeklyHrStage2PreviewApply.onclick();
            elements.weeklyHrStage2BulkPreviewModal.dispatch('hidden.bs.modal');
        } else elements.weeklyHrStage2BulkPreviewModal.dispatch('hidden.bs.modal');
    });
}, hide() { elements.weeklyHrStage2BulkPreviewModal.dispatch('hidden.bs.modal'); } };
const stage3Container = {
    innerHTML: '', buttons: [],
    prepend(button) { this.buttons.unshift(button); },
    insertAdjacentHTML() {}, querySelectorAll: () => []
};
let decisionResult = { isConfirmed: false, isDenied: false };
let transferDecision = null;
let appliedTransfer = null;
const sandbox = { currentWeeklyHrStage2BulkPreview: null,
    userCanApplyRepoTransferDecision: () => false,
    submitRepoTransferApply: async (group, id) => {
        appliedTransfer = { group, id }; return true;
    },
    weeklyHrStage1Key: item => item.employee_id + '|' + item.week_start,
    weeklyHrStage1Payloads: new Map(),
    pruneWeeklyHrStage3BulkSelection: () => {}, renderWeeklyHrStage3BulkToolbar: () => '',
    renderWeeklyHrRepoCandidatesSummary: () => '',
    loadedEmploymentReviewFilters: 'current-search', employmentReviewSearchLoading: false,
    employmentReviewFilterKey: () => 'current-search', TextDecoder, Uint8Array,
    renderStage3RepoUndoActions: () => {}, initializeStage3Dropdowns: () => {},
    currentCanonicalLifecyclePayloads: [], currentReviewRows: [],
    employmentReviewGuidanceAttributes: () => '', employmentReviewGuidanceInfo: () => '',
    EmploymentReviewGuidanceUi: require('./employmentReviewGuidanceUi'),
    weeklyHrStage2BulkSubmitting: false, userCanRecordCanonicalDecision: () => true,
    userCanRecordRepoTransferDecision: () => false,
    canRecordEmploymentDecisionForCurrentPeriod: () => periodAllowsChanges,
    document: { getElementById: (id) => ['canReviewEdit', 'canRecordRepoTransferDecision'].includes(id)
        ? { value: permission ? '1' : '0' } : id === 'weeklyHrStage3Container' ? stage3Container : elements[id] || null,
        createElement: id => fakeElement(id) },
    bootstrap: { Modal: { getOrCreateInstance: () => modalInstance } },
    employmentReviewSwal: async (options) => { modalOptions = options;
        return decisionResult; },
    completeWeeklyHrStage2BulkFromUi: async () => { completionCalls++; },
    submitRepoTransferDecision: async (group, decision) => {
        transferDecision = { group, decision }; return true;
    }, loadResults: async () => {},
    getActiveEmploymentReviewScope: () => ({ apo_hmeromhnia: '2026-05-01',
        eos_hmeromhnia: '2026-05-31', ypokatasthma: '0001' }),
    URLSearchParams, csrfToken: 'token', Swal: { close: () => {} }, queueMicrotask,
    fetch: async (url, options = {}) => { fetchCalls.push({ url, options }); return {
        ok: fetchResult.ok, json: async () => fetchResult.body }; },
    escapeHtml: (value) => String(value), formatStage1DateKey: (value) => {
        const [year, month, day] = String(value).slice(0, 10).split('-');
        return year && month && day ? `${day}/${month}/${year}` : String(value);
    },
    stage2LifecycleClassificationLabel: (value) => ({ 'ΕΡΓ': 'Εργασία', 'ΑΝ': 'Ρεπό',
        'ΜΕ': 'Μη εργασία' }[String(value)] || String(value || '')),
    getStage2LifecycleReasonLabel: (value, showUnknown = true) => showUnknown
        ? String(value) : 'Η περίπτωση χρειάζεται έλεγχο πριν γίνει οποιαδήποτε αλλαγή.' };
const stageRenderers = frontendSyntheticFunctions(source,
    ['stage2TransferActionable', 'renderWeeklyHrStage3', 'fetchEmploymentReviewWrite'], Object.keys(sandbox));
vm.runInNewContext(`${guidanceSource}\n${renderSource}\n${stageRenderers}\n` +
    'this.render = renderWeeklyHrStage2BulkSummary; this.renderStage3 = renderWeeklyHrStage3;' +
    'this.unavailableReason = stage2BulkChangeUnavailableReason; this.reviewException = reviewWeeklyHrStage2Exception; this.previewBulk = previewWeeklyHrStage2BulkFromUi;', sandbox);
const transferButtons = [];
const container = {
    innerHTML: '',
    querySelectorAll(selector) {
        assert.equal(selector, '.weekly-hr-stage2-exception-review');
        transferButtons.length = 0;
        for (const [, index] of this.innerHTML.matchAll(/data-exception-index="(\d+)"/g)) {
            const button = fakeElement('transfer-' + index);
            button.dataset = { exceptionIndex: index };
            transferButtons.push(button);
        }
        return transferButtons;
    }
};
const transferCase = {
    employee_id: 'employee-1', employee_kodikos: '0001', ypokatasthma: '0001',
    week_start: '2026-05-04', week_end: '2026-05-10',
    transfer: {
        source: { date: '2026-05-05' }, target: { date: '2026-05-08' },
        canonical_source: { current_category: 'ΑΝ', proposed_values: { kathgoria_ergasias_apologistika: 'ΕΡΓ' } },
        canonical_target: { current_category: 'ΕΡΓ', proposed_values: { kathgoria_ergasias_apologistika: 'ΑΝ' } },
        command: { proposal_id: 'proposal-1', expected_source_id: 'row-1', expected_target_id: 'row-2',
            expected_proposal_version: 'v2', expected_choice_code: 'ONLY_PAIR' }
    }
};
sandbox.currentWeeklyHrStage2BulkPreview = { safe_bulk_count: 2, safe_pair_count: 2, safe_automatic_count: 0,
    transfer_cases: [transferCase, { ...transferCase, employee_id: 'employee-2', employee_kodikos: '0002' }] };
sandbox.userCanRecordRepoTransferDecision = () => true;
assert.equal(sandbox.render(container), true);
assert.match(container.innerHTML, /Προεπισκόπηση μαζικής μεταφοράς/);
assert.match(container.innerHTML, /05\/05\/2026[\s\S]*08\/05\/2026/);
assert.equal(transferButtons.length, 2);
assert.ok(transferButtons.every(button => button.listeners.click));
assert.match(container.innerHTML, /aria-label="Μεταφορές ΡΕΠΟ"/);
assert.match(container.innerHTML, /Εργαζόμενος[\s\S]*Εβδομάδα[\s\S]*Ενέργεια/);
assert.match(container.innerHTML, />Εξέταση μεταφοράς<\/button>/);
assert.doesNotMatch(container.innerHTML, /disabled|Απόφαση HR/);
permission = false;
assert.match(sandbox.unavailableReason(), /Δεν έχετε δικαίωμα αλλαγής/);
permission = true;
periodAllowsChanges = false;
assert.match(sandbox.unavailableReason(), /Η κατάσταση της περιόδου δεν επιτρέπει αλλαγές/);
periodAllowsChanges = true;
assert.equal(sandbox.unavailableReason(), '');
sandbox.userCanRecordRepoTransferDecision = () => false;
sandbox.render(container);
assert.equal(transferButtons.length, 0);
assert.doesNotMatch(container.innerHTML, /weekly-hr-stage2-bulk-complete/);

const automaticPreview = { total_scopes: 10000, safe_bulk_count: 9500, safe_pair_count: 0,
    safe_automatic_count: 9500, safe_employee_count: 9500, safe_week_count: 9500, safe_day_change_count: 9500,
    manual_exception_count: 500, exception_page: 1, exception_page_count: 10, transfer_cases: [],
    preview_fingerprint: 'a'.repeat(64),
    exceptions: Array.from({ length: 50 }, (_, index) => ({
        employee_kodikos: String(index), week_start: '2026-05-04', week_end: '2026-05-10',
        code: 'MANUAL_REVIEW' })) };
sandbox.currentWeeklyHrStage2BulkPreview = automaticPreview;
sandbox.render(container);
assert.equal(transferButtons.length, 0);
assert.doesNotMatch(container.innerHTML, /weekly-hr-stage2-bulk-complete/);
assert.equal((container.innerHTML.match(/<li>\d+ · /g) || []).length, 50);
assert.doesNotMatch(container.innerHTML, /MANUAL_REVIEW/);
assert.match(container.innerHTML, /04\/05\/2026–10\/05\/2026/);
assert.match(container.innerHTML, /Περιπτώσεις που χρειάζονται έλεγχο στοιχείων/);
assert.match(container.innerHTML, /04\/05\/2026–10\/05\/2026/);
assert.match(container.innerHTML, /weekly-hr-stage2-exceptions-prev[^>]*disabled[^>]*>Προηγούμενη/);
assert.match(container.innerHTML, /weekly-hr-stage2-exceptions-next[^>]*>Επόμενη/);
assert.doesNotMatch(container.innerHTML, /<article|employment-review-stage2-proposal|checkbox/);
sandbox.currentWeeklyHrStage2BulkPreview = { ...automaticPreview, exceptions: [], stage3_referrals: [],
    technical_conflicts: [{ ...transferCase, code: 'UNCONFIRMED_WEEKLY_REST_DATES' }] };
sandbox.render(container);
assert.match(container.innerHTML, /Περιπτώσεις που χρειάζονται έλεγχο στοιχείων/);
assert.doesNotMatch(container.innerHTML, /UNCONFIRMED_WEEKLY_REST_DATES/);
assert.equal(transferButtons.length, 0);
const referral = { ...transferCase, date: '2026-05-04', resolution_route: 'STAGE3_HUMAN_DECISION' };
sandbox.currentWeeklyHrStage2BulkPreview = { ...automaticPreview, safe_automatic_count: 0,
    exceptions: [referral], stage3_referrals: [referral] };
sandbox.render(container);
assert.doesNotMatch(container.innerHTML, /<details|weekly-hr-stage2-bulk-complete/);
sandbox.renderStage3({ stages: { STAGE3: { pending_items: [referral] } } });
assert.match(stage3Container.innerHTML, /Κωδικός: 0001[\s\S]*1 προς απόφαση/);

async function testPreviewControls() {
    sandbox.currentWeeklyHrStage2BulkPreview = { safe_bulk_count: 19,
        safe_employee_count: 4, safe_week_count: 19, safe_day_change_count: 25,
        preview_fingerprint: 'a'.repeat(64) };
    await sandbox.previewBulk();
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0].url, /stage2\/bulk-preview/);
    assert.doesNotMatch(fetchCalls[0].url, /bulk-complete/);
    assert.equal(fetchCalls[0].options.method || 'GET', 'GET');
    assert.equal(completionCalls, 0);
    assert.equal(elements.weeklyHrStage2PreviewReason.value, defaultStage2Reason);
    assert.match(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /weekly-hr-stage2-preview-case/);
    assert.match(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /0001 — ΔΟΚΙΜΗ ΧΡΗΣΤΗΣ/);
    assert.match(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /Εβδομάδα <span>04\/05\/2026–10\/05\/2026<\/span>/);
    assert.match(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /06\/05\/2026/);
    assert.match(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /Πιθανή άδεια[\s\S]*→[\s\S]*Ρεπό/);
    assert.equal((elements.weeklyHrStage2BulkPreviewBody.innerHTML.match(
        /weekly-hr-stage2-preview-case"/g) || []).length, 1);
    assert.doesNotMatch(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /Η αλλαγή προκύπτει μονοσήμαντα από τον ολοκληρωμένο εβδομαδιαίο έλεγχο/);
    assert.equal(elements.weeklyHrStage2PreviewApply.textContent,
        'Εφαρμογή 19 ενημερώσεων');
    assert.equal(elements.weeklyHrStage2PreviewCaseCount.textContent, 19);
    assert.equal(elements.weeklyHrStage2PreviewEmployeeCount.textContent, 4);
    assert.equal(elements.weeklyHrStage2PreviewWeekCount.textContent, 19);
    assert.equal(elements.weeklyHrStage2PreviewDayCount.textContent, 25);
    assert.doesNotMatch(elements.weeklyHrStage2BulkPreviewBody.innerHTML,
        /<table|Γιατί είναι ασφαλές/);

    modalAction = 'apply';
    await sandbox.previewBulk();
    assert.equal(completionCalls, 1);

    fetchResult.body.page_count = 2;
    modalAction = 'paginate';
    const callsBeforePagination = fetchCalls.length;
    await sandbox.previewBulk();
    const paginationCalls = fetchCalls.slice(callsBeforePagination);
    assert.equal(paginationCalls.length, 2);
    assert.ok(paginationCalls.every((call) => (call.options.method || 'GET') === 'GET'));
    assert.ok(paginationCalls.every((call) => !call.url.includes('bulk-complete')));
    assert.match(paginationCalls[1].url, /page=2/);
    assert.equal(elements.weeklyHrStage2PreviewReason.value, 'Χειροκίνητη αιτιολογία HR');

    modalAction = 'validate-empty';
    const completionCallsBeforeValidation = completionCalls;
    await sandbox.previewBulk();
    assert.equal(completionCalls, completionCallsBeforeValidation);
    assert.equal(elements.weeklyHrStage2PreviewReason.validityMessage,
        'Η αιτιολογία είναι υποχρεωτική.');
    assert.ok(elements.weeklyHrStage2PreviewReason.validityReports > 0);
    assert.equal(elements.weeklyHrStage2PreviewReason.focused, true);
    modalAction = 'cancel';
    fetchResult.body.page_count = 1;

    fetchResult = { ok: false, body: { success: false, code: 'STAGE2_INPUT_CHANGED' } };
    await sandbox.previewBulk();
    assert.equal(modalOptions.title, 'Απαιτείται νέα Αναζήτηση');
    assert.match(modalOptions.text, /Τα στοιχεία έχουν αλλάξει/);

    fetchResult = { ok: false,
        body: { success: false, code: 'STAGE2_BULK_PREVIEW_FAILED' } };
    await sandbox.previewBulk();
    assert.equal(modalOptions.title, 'Η προεπισκόπηση δεν φορτώθηκε');
    assert.equal(modalOptions.text,
        'Δεν ήταν δυνατή η φόρτωση της προεπισκόπησης. Δοκιμάστε ξανά.');
    assert.doesNotMatch(modalOptions.text, /STAGE2_BULK_PREVIEW_FAILED/);

}

async function testRepoTransfers() {
    sandbox.userCanRecordRepoTransferDecision = () => true;
    await sandbox.reviewException(transferCase);
    assert.equal(modalOptions.title, 'Μεταφορά ΡΕΠΟ');
    assert.equal(modalOptions.confirmButtonText, 'Έγκριση μεταφοράς');
    assert.equal(modalOptions.denyButtonText, 'Η μεταφορά δεν ισχύει');
    assert.equal(modalOptions.cancelButtonText, 'Ακύρωση');
    assert.match(modalOptions.html, /05\/05\/2026[\s\S]*08\/05\/2026/);
    assert.doesNotMatch(modalOptions.html, /source|target|scope|fingerprint|canonical|payload|runtime|index/i);
    assert.equal(transferDecision, null);
    sandbox.currentWeeklyHrStage2BulkPreview = { safe_pair_count: 1, transfer_cases: [transferCase] };
    sandbox.render(container);
    assert.equal(transferButtons.length, 1);
    decisionResult = { isConfirmed: true, isDenied: false };
    await transferButtons[0].dispatch('click');
    assert.equal(transferDecision.decision, 'APPROVE_PROPOSAL');
    assert.equal(transferDecision.group.group_id, 'proposal-1');
    assert.equal(transferDecision.group.pair_contract.proposal_version, 'v2');
    assert.equal(transferDecision.group.pair_contract.choice_code, 'ONLY_PAIR');
    assert.deepEqual(Array.from(transferDecision.group.items, item => item.prodhlomena_oraria_id),
        ['row-1', 'row-2']);
    assert.equal(transferDecision.group.items[0].proposed_values.kathgoria_ergasias_apologistika, 'ΕΡΓ');
    assert.equal(transferDecision.group.items[1].proposed_values.kathgoria_ergasias_apologistika, 'ΑΝ');
    decisionResult = { isConfirmed: false, isDenied: true };
    await sandbox.reviewException(transferCase);
    assert.equal(transferDecision.decision, 'REJECT_PROPOSAL');

    const approved = { ...transferCase, transfer: {
        ...transferCase.transfer, approved: true, can_apply: true, decision_id: 'approved-1'
    } };
    sandbox.currentWeeklyHrStage2BulkPreview = { safe_pair_count: 1, transfer_cases: [approved] };
    sandbox.render(container);
    assert.equal(transferButtons.length, 0);
    assert.equal(appliedTransfer, null);
    sandbox.userCanApplyRepoTransferDecision = () => true;
    sandbox.render(container);
    assert.match(container.innerHTML, /Εγκρίθηκε · εκκρεμεί εφαρμογή/);
    assert.match(container.innerHTML, />Εφαρμογή μεταφοράς<\/button>/);
    assert.equal(transferButtons.length, 1);
    await transferButtons[0].dispatch('click');
    assert.equal(appliedTransfer.id, 'approved-1');
    assert.equal(appliedTransfer.group.group_id, 'proposal-1');
    appliedTransfer = null;
    sandbox.currentWeeklyHrStage2BulkPreview = { safe_pair_count: 1, transfer_cases: [
        { ...approved, transfer: { ...approved.transfer, can_apply: false } },
        { ...approved, transfer: { ...approved.transfer, approval_unverified: true } }
    ] };
    sandbox.render(container);
    assert.equal(transferButtons.length, 0);
    assert.equal(appliedTransfer, null);
}
assert.match(source, /stage2\/bulk-preview/);
assert.match(source, /stage2\/bulk-complete/);
const loadResultsSource = source.match(/async function loadResults\([\s\S]*?\n}/)?.[0] || '';
assert.match(loadResultsSource, /payload\.stage2BulkPreview/);
assert.doesNotMatch(loadResultsSource, /await loadWeeklyHrStage2BulkPreview/);
const completionStart = source.indexOf('async function completeWeeklyHrStage2BulkFromUi');
const completionEnd = source.indexOf('function renderWeeklyHrStage2LifecycleFallback',
    completionStart);
const completionSource = source.slice(completionStart, completionEnd);
const previewStart = source.indexOf('async function previewWeeklyHrStage2BulkFromUi');
const previewSource = source.slice(previewStart, completionStart);
assert.match(viewSource, /Προεπισκόπηση μαζικής ενημέρωσης ρεπό/);
assert.match(renderSource, /Εφαρμογή \$\{preview\.safe_bulk_count \|\| 0\} ενημερώσεων/);
assert.match(previewSource, /loadWeeklyHrStage2BulkDetailPage/);
assert.doesNotMatch(previewSource, /stage2\/bulk-complete/);
assert.match(viewSource, /modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable/);
assert.match(viewSource, /id="weeklyHrStage2BulkPreviewModal"/);
assert.match(viewSource, /aria-labelledby="weeklyHrStage2BulkPreviewModalLabel"/);
assert.match(viewSource, /Προεπισκόπηση μαζικής ενημέρωσης ρεπό/);
assert.match(viewSource, /Δεν έχει γίνει ακόμη καμία αλλαγή/);
assert.match(viewSource, /Εργαζόμενοι/);
assert.match(viewSource, /Ημερήσιες αλλαγές/);
assert.match(viewSource, /‹ Προηγούμενη/);
assert.match(viewSource, /Επόμενη ›/);
assert.match(viewSource, /data-bs-dismiss="modal">Ακύρωση/);
assert.match(viewSource, /Πριν από κάθε αλλαγή, το σύστημα θα ελέγξει ξανά/);
assert.match(viewSource, /weekly-hr-stage2-preview-footer[\s\S]*weekly-hr-stage2-preview-safety[\s\S]*weekly-hr-stage2-preview-controls/);
assert.match(viewSource, /weekly-hr-stage2-preview-reason[\s\S]*weekly-hr-stage2-preview-controls[\s\S]*weekly-hr-stage2-preview-actions[\s\S]*weekly-hr-stage2-preview-pagination/);
const reasonTextarea = viewSource.match(/<textarea id="weeklyHrStage2PreviewReason"[\s\S]*?<\/textarea>/)?.[0] || '';
assert.match(reasonTextarea, /employment-review-reason-textarea/);
assert.match(reasonTextarea, /\brequired\b/);
assert.doesNotMatch(reasonTextarea, /\b(?:readonly|disabled)\b/);
assert.ok(renderSource.includes(defaultStage2Reason));
assert.match(renderSource, /Επιβεβαιώνω ότι οι επιλεγμένες μεταφορές αντιστοιχούν σε πραγματικές αναπαύσεις/);
assert.doesNotMatch(previewSource, /employmentReviewSwal\(\{ icon: 'info'/);
assert.match(cssSource, /max-width: min\(1200px, 94vw\)/);
assert.match(cssSource, /\.employment-review-stage2-bulk-preview-modal \.modal-body \{[\s\S]*overflow-y: auto/);
assert.match(cssSource, /\.weekly-hr-stage2-preview-date \{[\s\S]*white-space: nowrap/);
assert.match(cssSource, /font-size: 0\.95rem/);
assert.match(cssSource, /\.weekly-hr-stage2-preview-footer \{[\s\S]*flex-direction: column/);
assert.match(cssSource, /\.weekly-hr-stage2-preview-safety \{[\s\S]*width: 100%/);
assert.match(cssSource, /\.weekly-hr-stage2-preview-controls \{[\s\S]*grid-template-columns: auto minmax\(16rem, 1fr\) auto/);
const reasonTextareaCss = cssSource.match(/\.employment-review-reason-textarea \{[\s\S]*?\n\}/)?.[0] || '';
assert.match(reasonTextareaCss, /min-height:\s*7rem/);
assert.match(reasonTextareaCss, /line-height:\s*1\.45/);
assert.match(reasonTextareaCss, /resize:\s*vertical/);
assert.match(source, /details\.slice\(0, 50\)/);
assert.match(completionSource, /while \(hasMore\)/);
assert.match(completionSource, /continuation_token: continuationToken/);
assert.match(completionSource, /processed_in_batch/);
assert.match(completionSource, /Μαζική ενημέρωση μεταφοράς ρεπό/);
assert.match(completionSource, /Επεξεργασία \$\{globalProcessed\.toLocaleString/);
assert.match(completionSource, /application\/x-ndjson/);
assert.match(completionSource, /response\.body\.getReader\(\)/);
assert.match(completionSource, /Ολοκληρώθηκαν:/);
assert.match(completionSource, /Ήταν ήδη τακτοποιημένες:/);
assert.match(completionSource, /Χρειάζονται νέο έλεγχο:/);
assert.match(completionSource, /Δεν ολοκληρώθηκαν:/);
assert.match(completionSource, /currentWeeklyHrStage2BulkLastResultDetails = resultDetails/);
assert.match(completionSource, /Αιτίες παραλείψεων/);
assert.match(completionSource, /Η κατάσταση της περιόδου άλλαξε πριν ολοκληρωθεί η ενημέρωση/);
assert.doesNotMatch(completionSource, /Μαζική ενημέρωση Stage 2|Εφαρμόστηκαν:|Παρωχημένες:|Αποτυχίες:/);
assert.match(completionSource, /processed_in_batch \|\| 0\) <= 0/);
assert.match(completionSource, /continuationToken === previousContinuationToken/);
assert.match(completionSource, /maxBatchIterations/);
assert.equal((completionSource.match(/stage2\/bulk-complete/g) || []).length, 1);
assert.match(completionSource, /await getPolicyPreviewCsrfToken\(\)/);
assert.doesNotMatch(completionSource, /\bensureCsrfToken\s*\(/);
assert.match(source, /weekly-hr-stage2-exception-review/);
assert.match(source, /reviewWeeklyHrStage2Exception/);
const reasonStart = source.indexOf('function getStage2LifecycleReasonLabel');
const reasonEnd = source.indexOf('const STAGE3_NON_WORK_DEFAULT_REASON', reasonStart);
const reasonSandbox = { policyPreviewReasonLabels: {}, atomicRepoTransferDiagnosticLabels: {},
    formatPolicyPreviewUnknownCode: (value) => value };
vm.runInNewContext(`${source.slice(reasonStart, reasonEnd)}\n` +
    'this.reasonLabel = getStage2LifecycleReasonLabel;', reasonSandbox);
assert.equal(reasonSandbox.reasonLabel('UNKNOWN_INTERNAL_REASON', false),
    'Δεν προσδιορίστηκε συγκεκριμένη αιτία. Ζητήστε τεχνικό έλεγχο πριν συνεχίσετε.');
assert.doesNotMatch(reasonSandbox.reasonLabel('UNKNOWN_INTERNAL_REASON', false),
    /UNKNOWN_INTERNAL_REASON/);

const ndjsonResponse = (events) => {
    const chunks = [Buffer.from(events.map((event) => JSON.stringify(event)).join('\n') + '\n')];
    return { ok: true, headers: { get: () => 'application/x-ndjson; charset=utf-8' },
        body: { getReader: () => ({ read: async () => chunks.length
            ? { value: new Uint8Array(chunks.shift()), done: false }
            : { value: undefined, done: true } }) } };
};
async function testStage2BulkCompletionCsrfFlow() {
    const completionFetchCalls = [];
    const completionAlerts = [];
    let csrfCalls = 0;
    let reloadCalls = 0;
    const progressUpdates = [];
    const completionSandbox = {
        currentWeeklyHrStage2BulkPreview: { safe_bulk_count: 19,
            preview_fingerprint: 'b'.repeat(64) },
        weeklyHrStage2BulkSubmitting: false,
        weeklyHrStage2BulkRequestId: 'stage2-bulk-test-request',
        currentWeeklyHrStage2BulkLastResultDetails: [],
        currentEmploymentReviewLifecyclePresentation: {},
        getActiveEmploymentReviewScope: () => ({ apo_hmeromhnia: '2026-05-01',
            eos_hmeromhnia: '2026-05-31', ypokatasthma: '0000' }),
        getPolicyPreviewCsrfToken: async () => { csrfCalls++; return 'valid-csrf-token'; },
        renderWeeklyHrStage2LifecycleFallback: () => {},
        employmentReviewSwal: async (options) => { completionAlerts.push(options); return {}; },
        Swal: { showLoading() {}, update(value) { progressUpdates.push(value); }, close() {} },
        loadResults: async () => { reloadCalls++; return true; },
        escapeHtml: (value) => String(value),
        fetchEmploymentReviewWrite: async (url, options) => {
            completionFetchCalls.push({ url, options });
            return { ok: true, json: async () => ({ success: true, applied: 19,
                already_completed: 0, stale: 0, failed: 0, skipped_manual: 0,
                processed_in_batch: 19, has_more: false, continuation_token: null }) };
        },
        Date, Math, JSON, Number, String, Error, TextDecoder, Uint8Array
    };
    vm.runInNewContext(`${completionSource}\nthis.completeBulk = completeWeeklyHrStage2BulkFromUi;`,
        completionSandbox);
    const reason = 'Ελεγμένη δοκιμή μαζικής ενημέρωσης';
    await completionSandbox.completeBulk(reason);
    assert.equal(csrfCalls, 1);
    assert.match(completionAlerts[0].html, /Επεξεργασία 0 από 19 περιπτώσεις/);
    assert.equal(completionFetchCalls.length, 1);
    const request = completionFetchCalls[0];
    assert.match(request.url, /stage2\/bulk-complete$/);
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers['CSRF-Token'], 'valid-csrf-token');
    assert.equal(request.options.headers['x-csrf-token'], 'valid-csrf-token');
    const body = JSON.parse(request.options.body);
    assert.equal(body.bulk_request_id, 'stage2-bulk-test-request');
    assert.equal(body.reason_or_notes, reason);
    assert.equal(body.expected_preview_fingerprint, 'b'.repeat(64));
    assert.equal(reloadCalls, 1);
    assert.equal(completionSandbox.weeklyHrStage2BulkSubmitting, false);

    completionFetchCalls.length = 0;
    progressUpdates.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    completionSandbox.currentWeeklyHrStage2BulkPreview.safe_bulk_count = 19;
    completionSandbox.fetchEmploymentReviewWrite = async (url, options) => {
        completionFetchCalls.push({ url, options });
        return ndjsonResponse([
            ...Array.from({ length: 19 }, (_, index) => ({ type: 'progress',
                processed_in_batch: index + 1, total_in_batch: 19 })),
            { type: 'result', success: true, applied: 19, already_completed: 0,
                stale: 0, failed: 0, skipped_manual: 0, processed_in_batch: 19,
                has_more: false, continuation_token: null }
        ]);
    };
    await completionSandbox.completeBulk(reason);
    assert.equal(completionFetchCalls.length, 1);
    assert.equal(completionFetchCalls[0].options.headers.Accept,
        'application/x-ndjson, application/json');
    assert.deepEqual(progressUpdates.map((item) => Number(item.html.match(/Επεξεργασία (\d+)/)[1])),
        Array.from({ length: 19 }, (_, index) => index + 1));

    completionFetchCalls.length = 0;
    progressUpdates.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    for (const expected of [250]) {
        completionFetchCalls.length = 0;
        progressUpdates.length = 0;
        completionSandbox.currentWeeklyHrStage2BulkPreview.safe_bulk_count = expected;

        let streamedBatch = 0;
        completionSandbox.fetchEmploymentReviewWrite = async (url, options) => {
            completionFetchCalls.push({ url, options });
            const count = Math.min(100, expected - streamedBatch * 100);
            const hasMore = ++streamedBatch * 100 < expected;
            return ndjsonResponse([
                ...Array.from({ length: count }, (_, index) => ({ type: 'progress',
                    processed_in_batch: index + 1, total_in_batch: count })),
                { type: 'result', success: true, applied: count, already_completed: 0,
                    stale: 0, failed: 0, skipped_manual: 0, processed_in_batch: count,
                    has_more: hasMore,
                    continuation_token: hasMore ? `continuation-${streamedBatch}` : null }
            ]);
        };
        await completionSandbox.completeBulk(reason);
        assert.equal(completionFetchCalls.length, Math.ceil(expected / 100));
        assert.deepEqual(completionFetchCalls.map(({ options }) => JSON.parse(options.body).continuation_token),
            Array.from({ length: Math.ceil(expected / 100) }, (_, index) => index ? `continuation-${index}` : null));
        assert.deepEqual(progressUpdates.map((item) => Number(item.html.match(/Επεξεργασία ([\d.]+)/)[1].replaceAll('.', ''))),
            Array.from({ length: expected }, (_, index) => index + 1));
    }
    completionSandbox.currentWeeklyHrStage2BulkPreview.safe_bulk_count = 19;

    completionFetchCalls.length = 0;
    completionAlerts.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    completionSandbox.fetchEmploymentReviewWrite = async (url, options) => {
        completionFetchCalls.push({ url, options });
        return { ok: true, json: async () => ({ success: true, applied: 0,
            already_completed: 0, stale: 19, failed: 0, skipped_manual: 0,
            processed_in_batch: 19, has_more: false, continuation_token: null,
            result_details: Array.from({ length: 19 }, () => ({ status: 'STALE',
                code: 'PERIOD_CONTROL_STATE_CONFLICT', scope: {} })) }) };
    };
    await completionSandbox.completeBulk(reason);
    const staleResult = completionAlerts.find((item) => /Ολοκληρώθηκαν:/.test(item.html || ''));
    assert.match(staleResult.html, /Παραλείφθηκαν επειδή άλλαξαν στοιχεία: 19/);
    assert.match(staleResult.html,
        /Η κατάσταση της περιόδου άλλαξε πριν ολοκληρωθεί η ενημέρωση: 19/);
    assert.doesNotMatch(staleResult.html, /PERIOD_CONTROL_STATE_CONFLICT/);
    assert.equal(completionSandbox.currentWeeklyHrStage2BulkLastResultDetails.length, 19);

    completionFetchCalls.length = 0;
    completionAlerts.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    completionSandbox.fetchEmploymentReviewWrite = async (url, options) => {
        completionFetchCalls.push({ url, options });
        return { ok: true, json: async () => ({ success: true, applied: 0,
            already_completed: 0, stale: 19, failed: 0, skipped_manual: 0,
            processed_in_batch: 19, has_more: false, continuation_token: null,
            result_details: [
                ...Array.from({ length: 12 }, () => ({ status: 'STALE',
                    code: 'STAGE2_INPUT_CHANGED', scope: {} })),
                ...Array.from({ length: 7 }, () => ({ status: 'STALE',
                    code: 'DAILY_REVIEW_INPUT_CHANGED', scope: {} }))
            ] }) };
    };
    await completionSandbox.completeBulk(reason);
    const mixedResult = completionAlerts.find((item) => /Ολοκληρώθηκαν:/.test(item.html || ''));
    assert.match(mixedResult.html,
        /Τα στοιχεία της εβδομάδας άλλαξαν μετά την προεπισκόπηση: 12/);
    assert.match(mixedResult.html,
        /Μία ημερήσια εγγραφή άλλαξε πριν αποθηκευτεί η ενημέρωση: 7/);
    assert.doesNotMatch(mixedResult.html,
        /STAGE2_INPUT_CHANGED|DAILY_REVIEW_INPUT_CHANGED/);

    completionFetchCalls.length = 0;
    completionAlerts.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    completionSandbox.fetchEmploymentReviewWrite = async (url, options) => {
        completionFetchCalls.push({ url, options });
        return { ok: true, json: async () => ({ success: true, applied: 19,
            already_completed: 0, stale: 0, failed: 0, skipped_manual: 0,
            processed_in_batch: 19, has_more: false, continuation_token: null }) };
    };
    completionSandbox.loadResults = async () => { reloadCalls++; return false; };
    await completionSandbox.completeBulk(reason);
    assert.equal(completionFetchCalls.length, 1);
    assert.match(completionAlerts.at(-1).text,
        /Η ενημέρωση ολοκληρώθηκε, αλλά η προβολή δεν ανανεώθηκε/);
    assert.doesNotMatch(completionAlerts.at(-1).text, /Η μαζική ενημέρωση απέτυχε/);
    assert.equal(completionSandbox.weeklyHrStage2BulkSubmitting, false);

    completionFetchCalls.length = 0;
    completionAlerts.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    completionSandbox.getPolicyPreviewCsrfToken = async () => {
        csrfCalls++; throw new Error('TOKEN_UNAVAILABLE');
    };
    await completionSandbox.completeBulk(reason);
    assert.equal(completionFetchCalls.length, 0);
    assert.equal(completionSandbox.weeklyHrStage2BulkSubmitting, false);
    assert.match(completionAlerts.at(-1).title, /Η μαζική ενημέρωση απέτυχε/);
    assert.equal(completionAlerts.at(-1).text,
        'Δεν ήταν δυνατή η ολοκλήρωση της μαζικής ενημέρωσης. Δοκιμάστε ξανά.');
    assert.doesNotMatch(completionAlerts.at(-1).text, /TOKEN_UNAVAILABLE/);

    completionFetchCalls.length = 0;
    completionAlerts.length = 0;
    completionSandbox.weeklyHrStage2BulkSubmitting = false;
    completionSandbox.getPolicyPreviewCsrfToken = async () => 'valid-csrf-token';
    completionSandbox.fetchEmploymentReviewWrite = async (url, options) => {
        completionFetchCalls.push({ url, options });
        return { ok: false, json: async () => ({ success: false,
            code: 'WEEKLY_HR_STAGE2_BULK_COMPLETION_FAILED' }) };
    };
    await completionSandbox.completeBulk(reason);
    assert.equal(completionFetchCalls.length, 1);
    assert.equal(completionSandbox.weeklyHrStage2BulkSubmitting, false);
    assert.match(completionAlerts.at(-1).title, /Η μαζική ενημέρωση απέτυχε/);
}

async function testStage3AutomaticClassifications() {
    const calls = [];
    const progress = [];
    const alerts = [];
    const reason = 'Ελεγμένη προεπισκόπηση';
    let reloads = 0;
    let batch = 0;
    let confirmationPending = true;
    Object.assign(sandbox, {
        currentWeeklyHrStage2BulkPreview: automaticPreview,
        weeklyHrStage2BulkRequestId: 'approved-stage3-bulk',
        currentEmploymentReviewLifecyclePresentation: {},
        getPolicyPreviewCsrfToken: async () => 'valid-csrf-token',
        renderWeeklyHrStage2LifecycleFallback: () => {},
        employmentReviewSwal: async options => { alerts.push(options); },
        Swal: { showLoading() {}, update(value) { progress.push(value.html); }, close() {} },
        loadResults: async () => { reloads++; return true; },
        fetch: async (url, options) => {
            calls.push({ url, options });
            if (options.method !== 'POST') {
                assert.match(url, /stage2\/bulk-preview/);
                const query = new URL(url, 'http://localhost').searchParams;
                assert.equal(query.get('page_size'), '50');
                assert.equal(query.get('preview_fingerprint'), automaticPreview.preview_fingerprint);
                return { ok: true, json: async () => ({ success: true, page: 1, page_count: 190, details: [] }) };
            }
            assert.equal(confirmationPending, false);
            const hasMore = ++batch < 95;
            return ndjsonResponse([
                ...Array.from({ length: 100 }, (_, index) => ({ type: 'progress', processed_in_batch: index + 1 })),
                { type: 'result', success: true, applied: 100, processed_in_batch: 100, has_more: hasMore,
                    continuation_token: hasMore ? `continuation-${batch}` : null }
            ]);
        }
    });
    vm.runInNewContext(completionSource, sandbox);
    const stage = { stages: { STAGE3: { pending_items: [] } } };
    const posts = () => calls.filter(({ options }) => options.method === 'POST');
    stage3Container.buttons.length = 0;
    sandbox.userCanRecordCanonicalDecision = () => false;
    sandbox.renderStage3(stage);
    assert.equal(stage3Container.buttons.length, 0);
    sandbox.userCanRecordCanonicalDecision = () => true;
    sandbox.renderStage3(stage);
    assert.equal(stage3Container.buttons.length, 1);
    const [button] = stage3Container.buttons;
    assert.equal(button.textContent, 'Προεπισκόπηση χαρακτηρισμών ημερών');

    modalAction = 'cancel';
    const preview = button.dispatch('click');
    assert.equal(posts().length, 0);
    await preview;
    assert.equal(calls.length, 1);
    assert.equal(posts().length, 0);
    assert.equal(elements.weeklyHrStage2PreviewCaseCount.textContent, 9500);
    assert.equal(elements.weeklyHrStage2PreviewDayCount.textContent, 9500);
    assert.equal(elements.weeklyHrStage2PreviewApply.textContent, 'Εφαρμογή 9500 ενημερώσεων');

    modalAction = 'validate-empty';
    await button.dispatch('click');
    assert.equal(posts().length, 0);
    assert.equal(elements.weeklyHrStage2PreviewReason.validityMessage, 'Η αιτιολογία είναι υποχρεωτική.');

    modalAction = 'apply';
    sandbox.employmentReviewFilterKey = () => 'stale-search';
    await button.dispatch('click');
    assert.equal(posts().length, 0);
    assert.equal(reloads, 0);

    sandbox.employmentReviewFilterKey = () => 'current-search';
    const before = calls.length;
    const complete = button.dispatch('click');
    assert.equal(posts().length, 0);
    confirmationPending = false;
    await complete;
    assert.match(calls[before].url, /stage2\/bulk-preview/);
    assert.equal(calls[before].options.method || 'GET', 'GET');
    assert.equal(posts().length, 95);
    posts().forEach(({ url, options }, index) => {
        assert.match(url, /stage2\/bulk-complete$/);
        assert.equal(options.headers['CSRF-Token'], 'valid-csrf-token');
        assert.equal(options.headers['x-csrf-token'], 'valid-csrf-token');
        const body = JSON.parse(options.body);
        assert.equal(body.expected_preview_fingerprint, automaticPreview.preview_fingerprint);
        assert.equal(body.bulk_request_id, 'approved-stage3-bulk');
        assert.equal(body.reason_or_notes, reason);
        assert.equal(body.continuation_token, index === 0 ? null : `continuation-${index}`);
    });
    assert.deepEqual(progress.map(html => Number(html.match(/Επεξεργασία ([\d.]+)/)[1].replaceAll('.', ''))),
        Array.from({ length: 9500 }, (_, index) => index + 1));
    assert.match(alerts.at(-1).html, /Ολοκληρώθηκαν: 9500\./);
    assert.equal(reloads, 1);
}

async function run() {
    await testRepoTransfers();
    await testPreviewControls();
    await testStage2BulkCompletionCsrfFlow();
    await testStage3AutomaticClassifications();
    console.log('Stage 2 repo transfers and Stage 3 automatic classification tests passed');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
