'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { frontendSyntheticFunctions } = require('../../../../test/fixtures/frontendSyntheticFunctions');
const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const start = source.indexOf('async function completeWeeklyHrStage1BulkFromUi()');
const functionSource = source.slice(start, source.indexOf("document.addEventListener('click'", start));

test('bulk completion owns the confirmation window until cancellation or response', async () => {
    const prompts = [], requests = [], errors = [];
    const filters = {
        ypokatasthma: { value: '0000' }, apo_hmeromhnia: { value: '2026-09-01' },
        eos_hmeromhnia: { value: '2026-09-30' }, kodikos: { value: '0001' },
        employmentEmployeeLimit: { value: '200' }
    };
    const sandbox = {
        weeklyHrStage1BulkSubmitting: false, weeklyHrStage1DaySaving: false,
        weeklyHrStage1Selected: new Set(['one']), weeklyHrStage1Payloads: new Map([['one', {}]]),
        weeklyHrStage1Scopes: new Map([['one', { employee_id: 'employee', week_start: '2026-09-07', week_end: '2026-09-13' }]]),
        pruneHiddenWeeklyHrStage1Selections: () => new Set(['one']), weeklyHrStage1DraftCount: () => 0,
        updateWeeklyHrStage1BulkToolbar() {},
        employmentReviewSwal: options => {
            if (options.input === 'textarea') return new Promise(resolve => prompts.push(resolve));
            if (options.icon === 'error') errors.push(options.text);
            return Promise.resolve({});
        },
        document: { getElementById: id => filters[id] },
        loadedEmploymentReviewFilters: null, employmentReviewSearchLoading: false,
        fetch: async (url, options) => { requests.push({ url, method: options.method,
            csrf: options.headers['CSRF-Token'], body: JSON.parse(options.body) }); return { ok: true,
            json: async () => ({ success: true, results: [] }) }; },
        csrfToken: 'synthetic', crypto: { randomUUID: () => 'synthetic-id' },
        loadResults: async () => true, renderWeeklyHrStage1BulkResult: () => ({ text: 'done' }), console
    };
    const writeGuard = frontendSyntheticFunctions(source, ['fetchEmploymentReviewWrite'],
        ['loadedEmploymentReviewFilters', 'employmentReviewSearchLoading']);
    vm.runInNewContext(writeGuard + '\n' + functionSource + '\n' +
        'loadedEmploymentReviewFilters = employmentReviewFilterKey(); this.runBulk = completeWeeklyHrStage1BulkFromUi;', sandbox);
    assert.equal(sandbox.loadedEmploymentReviewFilters, '0000|2026-09-01|2026-09-30|0001|200');
    const first = sandbox.runBulk();
    const duplicate = sandbox.runBulk();
    assert.equal(prompts.length, 1, 'Two clicks must share one active confirmation');
    assert.equal(requests.length, 0);
    assert.equal(sandbox.weeklyHrStage1BulkSubmitting, true);
    prompts[0]({ isConfirmed: false });
    await Promise.all([first, duplicate]);
    assert.equal(sandbox.weeklyHrStage1BulkSubmitting, false, 'Cancel must release the action');
    const reopened = sandbox.runBulk();
    const repeated = sandbox.runBulk();
    assert.equal(prompts.length, 2);
    prompts[1]({ isConfirmed: true, value: 'Συνθετική επιβεβαίωση' });
    await Promise.all([reopened, repeated]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-complete');
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].csrf, 'synthetic');
    assert.equal(requests[0].body.reason_or_notes, 'Συνθετική επιβεβαίωση');
    assert.equal(requests[0].body.bulk_request_id, 'stage1-bulk-ui:synthetic-id');
    assert.deepEqual(errors, []);
    assert.equal(sandbox.weeklyHrStage1BulkSubmitting, false);

    requests.length = 0;
    const stale = sandbox.runBulk();
    assert.equal(prompts.length, 3);
    filters.kodikos.value = '0002';
    prompts[2]({ isConfirmed: true, value: 'Συνθετική επιβεβαίωση' });
    await stale;
    assert.equal(requests.length, 0);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /αποτελέσματα αφορούν προηγούμενη αναζήτηση/);
    assert.equal(sandbox.weeklyHrStage1BulkSubmitting, false);
});
