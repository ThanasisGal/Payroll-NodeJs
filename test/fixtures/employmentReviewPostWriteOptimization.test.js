'use strict';
// Focused orchestration comparison, not a reconstruction/MongoDB benchmark.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const current = fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js', 'utf8');
const before = current.replace(/    \/\/ loadResults performs a fresh post-write read with include_period_control,\n    \/\/ and retains its independent fallback if that complete state is absent.\n    await loadResults\(\);/,
    '    await loadEmploymentPeriodControl(branch);\n    await loadResults();');
assert.notEqual(before, current, 'the comparison must restore the exact previous two-read orchestration');
const extract = source => source.slice(source.indexOf('async function runHistoricalReconstruction()'),
    source.indexOf('function currentCorrectiveBranch()'));
const loading = current.slice(current.indexOf('async function loadResults('),
    current.indexOf('        const hasAuthoritativeResult =', current.indexOf('async function loadResults('))) +
    '\nreturn true; } finally { window.AppLoader?.end(); } }';
async function run(source, { bundled = true, confirmed = true, fail = '', delay = 0 } = {}) {
    let writeCompleted = false, reads = 0, requests = 0, rendered = null;
    const bodies = [];
    const state = { success: true, version: 2, marker: 'fresh-after-write' };
    const read = async () => {
        assert.equal(writeCompleted, true, 'state must be loaded after successful write completion');
        reads++;
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        return { ...state };
    };
    const elements = { ypokatasthma_stathera_advanced: { value: '0000' },
        apo_hmeromhnia: { value: '2026-10-01' }, eos_hmeromhnia: { value: '2026-10-31' }, kodikos: { value: '' } };
    const sandbox = { URLSearchParams, Map, performance, console, csrfToken: 'synthetic',
        Date: { now: () => 1 }, Math: { random: () => .5 },
        currentEmploymentPeriodControl: { allowed_actions: {} },
        currentReviewLoadGeneration: 0, currentWeeklyHrStage2BulkLastResultDetails: [],
        currentReviewLifecycleProjectionReady: false, currentEmploymentReviewBoundaryContextPreflight: null,
        currentAtomicRepoTransferProjection: null, currentPolicyPreviewRowsById: null,
        currentPreCalculationDataIssueGroups: [], weeklyHrStage1LazyLoad: null,
        historicalReconstructionDefaultReasons: { reconstruction: 'synthetic reason' },
        getActiveEmploymentReviewScope: () => ({ ypokatasthma: '0000', apo_hmeromhnia: '2026-10-01', eos_hmeromhnia: '2026-10-31' }),
        employmentReviewSwal: async () => ({ isConfirmed: confirmed, value: 'synthetic reason' }),
        document: { getElementById: id => elements[id] || null }, window: { AppLoader: { begin() {}, end() {} } },
        resetWeeklyHrStage3BulkState() {}, loadWeeklyHrLeaveCategories: async () => [],
        fetchPolicyPreviewGrouping: async () => ({}), fetchRepoTransferDecisionRecords: async () => ({}),
        renderEmploymentPeriodControl: value => { rendered = value; },
        loadEmploymentPeriodControl: async () => { requests++; return read(); },
        fetch: async (url, options) => {
            requests++;
            if (options?.method === 'POST') {
                bodies.push(JSON.parse(options.body));
                const authorization = url.includes('/authorize');
                const ok = fail !== (authorization ? 'authorize' : 'calculate');
                if (!authorization && ok) writeCompleted = true;
                return { ok, json: async () => ({ success: ok, message: 'synthetic failure', historical_reconstruction_version: 1 }) };
            }
            const state = bundled ? await read() : undefined;
            return { ok: true, json: async () => ({ success: true, period_control: state }) };
        } };
    vm.createContext(sandbox);
    vm.runInContext(loading + '\n' + extract(source) + '\nthis.run=runHistoricalReconstruction;', sandbox);
    const start = performance.now(); let rejected = false;
    try { await sandbox.run(); } catch { rejected = true; }
    return { reads, requests, bodies, rendered: rendered && JSON.parse(JSON.stringify(rendered)),
        rejected, elapsedMs: performance.now() - start };
}
(async () => {
    const a = await run(before), b = await run(current);
    assert.equal(a.reads, 2); assert.equal(b.reads, 1);
    assert.equal(a.requests, 4); assert.equal(b.requests, 3);
    assert.deepEqual(b.rendered, a.rendered); assert.deepEqual(b.bodies, a.bodies);
    const fallback = await run(current, { bundled: false });
    assert.equal(fallback.reads, 1); assert.equal(fallback.requests, 4);
    assert.deepEqual(fallback.rendered, b.rendered);
    for (const fail of ['authorize', 'calculate']) {
        const failed = await run(current, { fail }); assert.equal(failed.rejected, true); assert.equal(failed.reads, 0);
    }
    const cancelled = await run(current, { confirmed: false }); assert.equal(cancelled.requests, 0);
    const samples = { before: [], after: [] };
    for (let n = 0; n < 5; n++) for (const label of n % 2 ? ['after', 'before'] : ['before', 'after']) {
        samples[label].push((await run(label === 'before' ? before : current, { delay: 15 })).elapsedMs);
    }
    const median = values => [...values].sort((a,b) => a-b)[2];
    const report = { scope: 'SYNTHETIC frontend orchestration only; each state read has controlled 15ms latency',
        samples, medianBeforeMs: median(samples.before), medianAfterMs: median(samples.after),
        syntheticHttpRequestsBefore: 4, syntheticHttpRequestsAfter: 3,
        syntheticStateReadsBefore: 2, syntheticStateReadsAfter: 1,
        samePostBodiesAndFinalState: true, freshFallbackAndFailuresPreserved: true,
        realDatabaseAccess: false, realReconstructionExecuted: false };
    fs.writeFileSync('/tmp/payroll-opt001-frontend-comparison.json', JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
})().catch(error => { console.error(error); process.exitCode = 1; });
