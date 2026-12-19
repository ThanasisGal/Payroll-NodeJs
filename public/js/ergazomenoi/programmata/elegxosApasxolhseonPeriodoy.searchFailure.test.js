'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { frontendSyntheticFunctions } = require('../../../../test/fixtures/frontendSyntheticFunctions');

const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');

function reviewHarness() {
    const elements = {
        apo_hmeromhnia: { value: '2026-10-01', defaultValue: '2026-10-01' },
        eos_hmeromhnia: { value: '2026-10-31', defaultValue: '2026-10-31' },
        ypokatasthma_stathera_advanced: { value: '0000' },
        kodikos: { value: '' },
        employmentEmployeeLimit: { value: 'all' }
    };
    const scope = { period_start: '2026-10-01', period_end: '2026-10-31', ypokatasthma: '0000' };
    const oldPeriod = { scope, deadline: '2026-11-30', status: 'OPEN' };
    const oldRows = [{ hmeromhnia: '2026-10-02', kodikos: '0005' }];
    const calls = [];
    const response = { ok: true, json: async () => ({ success: true, period_control: { success: true, scope,
        pending_result_certification: true }, rows: [{ hmeromhnia: '2026-10-03', kodikos: '0005' }] }) };
    let read = async () => response;
    let interim = false;
    let fallback = async () => ({ success: true, scope });
    let dialog;
    const ignore = () => {};
    const context = {
        console: { error() {}, warn() {} }, URLSearchParams, performance, document: { getElementById: key => elements[key] },
        window: {}, csrfToken: 'test', currentReviewLoadGeneration: 0, currentReviewRows: oldRows,
        currentEmploymentPeriodControl: oldPeriod, loadedEmploymentReviewFilters: null, employmentReviewSearchLoading: false,
        currentCorrectiveResults: null, currentApprovalHistoryFilters: {},
        currentEmploymentReviewLifecyclePresentation: null, currentEmployeeGroup: null, currentEmployeeGroupParams: null,
        weeklyHrStage1Payloads: new Map(), currentPolicyPreviewRowsById: new Map(),
        resetWeeklyHrStage3BulkState: ignore, presentInterimReviewTable: ignore, ensureReviewTableStructure: ignore,
        showEmploymentEmployeeGroup: ignore, loadWeeklyHrLeaveCategories: async () => {},
        setCorrectiveResults: ignore, renderPolicyPreviewGroups: ignore, prepareWeeklyHrStage1LazyLoad: ignore,
        renderCurrentReviewRows: ignore, renderReviewRows: ignore, renderEmploymentReviewReadWarnings: ignore,
        beginBoundaryInfoSearchResult: ignore, cancelEmploymentReviewCurrentStageAutoOpen: ignore,
        requestEmploymentReviewCurrentStageAutoOpen: ignore, recordEmploymentSearchTiming: ignore,
        renderWeeklyHrStage2LifecycleFallback: ignore, updateEmploymentReviewWorkflowPresentation: () => ({}),
        completedPartialEmploymentRange: () => false, loadEmploymentInterimIndicator: async () => {},
        syncEmploymentInterimIndicator: () => interim, hasAuthoritativeEmploymentCalculation: () => false,
        stage1DateKey: value => String(value).slice(0, 10),
        fetch(url, options) {
            calls.push([url, options?.method]);
            return options?.method === 'PATCH' ? Promise.resolve({ ok: true }) : read();
        },
        renderEmploymentPeriodControl(state) { context.currentEmploymentPeriodControl = state; },
    };
    context.loadEmploymentPeriodControl = () => fallback();
    context.employmentReviewSwal = options => { dialog = options; return Promise.resolve({ isConfirmed: false }); };
    const roots = ['loadResults', 'employmentReviewFilterKey', 'employmentReviewResultsMatchFilters',
        'fetchEmploymentReviewWrite', 'isCurrentPeriodReviewDate'];
    vm.createContext(context);
    vm.runInContext(frontendSyntheticFunctions(source, roots, Object.keys(context)), context);
    context.loadedEmploymentReviewFilters = context.employmentReviewFilterKey();
    return { context, elements, oldPeriod, oldRows, calls, response, dialog: () => dialog,
        read: callback => { read = callback; }, interim: () => { interim = true; },
        fallback: callback => { fallback = callback; } };
}

test('failed search keeps the loaded period and rows and offers a Greek retry', async () => {
    const h = reviewHarness();
    h.read(async () => { throw new TypeError('Failed to fetch'); });
    assert.equal(await h.context.loadResults(), false);
    assert.equal(h.context.currentEmploymentPeriodControl, h.oldPeriod);
    assert.equal(h.context.currentReviewRows, h.oldRows);
    assert.equal(h.context.isCurrentPeriodReviewDate(h.oldRows[0]), true);
    assert.equal(h.context.isCurrentPeriodReviewDate({ hmeromhnia: '2026-09-30' }), false);
    assert.equal(h.dialog().confirmButtonText, 'Επανάληψη αναζήτησης');
    assert.doesNotMatch(h.dialog().text, /Failed to fetch/);
});

test('changing filters blocks writes until the matching search succeeds', async () => {
    const h = reviewHarness();
    const previousFilters = h.context.loadedEmploymentReviewFilters;
    h.elements.kodikos.value = '0005';
    await assert.rejects(h.context.fetchEmploymentReviewWrite('/write', { method: 'PATCH' }), /προηγούμενη αναζήτηση/);
    assert.equal(h.calls.length, 0);
    assert.equal(await h.context.loadResults(), true);
    await assert.rejects(h.context.fetchEmploymentReviewWrite('/write', { method: 'PATCH' }, previousFilters));
    await h.context.fetchEmploymentReviewWrite('/write', { method: 'PATCH' });
    assert.equal(h.calls.filter(([, method]) => method === 'PATCH').length, 1);
    assert.equal(h.context.currentReviewRows[0].hmeromhnia, '2026-10-03');
});

test('confirming retry loads the results through the same search', async () => {
    const h = reviewHarness();
    let attempts = 0;
    h.read(async () => {
        if (++attempts === 1) throw new TypeError('Failed to fetch');
        return h.response;
    });
    h.context.employmentReviewSwal = () => Promise.resolve({ isConfirmed: true });
    assert.equal(await h.context.loadResults(), false);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 2);
    assert.equal(h.context.currentReviewRows[0].hmeromhnia, '2026-10-03');
    assert.equal(h.context.employmentReviewSearchLoading, false);
});

test('a rejected fallback period read, an interim refusal and a late response keep the previous view', async () => {
    const h = reviewHarness();
    h.read(async () => ({ ok: true, json: async () => ({ success: true, rows: [] }) }));
    h.fallback(async () => { throw new TypeError('Failed to fetch'); });
    assert.equal(await h.context.loadResults(), false);
    assert.equal(h.context.currentEmploymentPeriodControl, h.oldPeriod);
    assert.equal(h.context.currentReviewRows, h.oldRows);
    h.interim();
    h.read(async () => ({ ok: false, json: async () => ({ success: false }) }));
    assert.equal(await h.context.loadResults(), false);
    assert.equal(h.context.currentEmploymentPeriodControl, h.oldPeriod);
    assert.equal(h.context.currentReviewRows, h.oldRows);
    h.read(async () => {
        h.elements.kodikos.value = '0006';
        return h.response;
    });
    assert.equal(await h.context.loadResults(), false);
    assert.equal(h.context.currentReviewRows, h.oldRows);
});
