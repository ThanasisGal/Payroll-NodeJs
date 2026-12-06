 'use strict';
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const authoritative = require('./deferredCrossPeriodRepoAuthoritativeService');
let assessments = 0;
authoritative.assessDeferredCrossPeriodRequirement = async () => {
    assessments++; await new Promise(resolve => setImmediate(resolve));
    return { requirement_status: 'REQUIRED', source_candidates: [], target_candidates: [] };
};
const { loadWtoDailyDeferredBoundaryContext } = require('./wtoDailyDeferredBoundaryContextService');
const { resolveWtoDailyDeferredBoundaryReadiness } = require('./wtoDailyDeferredBoundaryReadinessService');
const { BoundedMemoryCache } = require('../../utils/boundedMemoryCache');
const employee = { _id: new mongoose.Types.ObjectId(), kodikos: '001' };
const query = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000', period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
let rowReads = 0, employeeReads = 0;
const models = { rowModel: { find: () => { rowReads++; return query([]); } }, employeeModel: { find: () => { employeeReads++; return query([employee]); } },
    historyModel: { find: () => query([]) }, workflowModel: { find: () => query([{ employee_id: employee._id,
        employee_kodikos: '001', week_start: new Date('2026-09-28'), week_end: new Date('2026-10-04') }]) },
    decisionModel: { find: () => query([]) } };
(async () => {
    const requestReadCache = new BoundedMemoryCache({ enabled: true });
    const a = await loadWtoDailyDeferredBoundaryContext({ scope, models, requestReadCache });
    const b = await loadWtoDailyDeferredBoundaryContext({ scope: { ...scope, period_end: new Date('2026-10-31T23:59:59Z') }, models, requestReadCache });
    assert.equal(assessments, 1, 'same full deferred identity is assessed once across distinct read contexts');
    assert.equal(employeeReads, 1, 'identical employee read is shared despite distinct period end times');
    assert.equal(rowReads, 2, 'different row time bounds remain independent');
    const fresh = await loadWtoDailyDeferredBoundaryContext({ scope, models });
    assert.equal(assessments, 2);
    assert.deepEqual(a, fresh); assert.deepEqual(b, fresh);
    const readiness = context => resolveWtoDailyDeferredBoundaryReadiness({ ...context, periodStart: scope.period_start, periodEnd: scope.period_end });
    assert.deepEqual(readiness(a), readiness(fresh));
    assert.equal(readiness(a).status, 'WTODAILY_DEFERRED_BOUNDARY_RESOLUTION_REQUIRED');
    await loadWtoDailyDeferredBoundaryContext({ scope: { ...scope, company_kod: 'OTHER' }, models, requestReadCache });
    assert.equal(assessments, 3);
    // Reproduce the scheduling change with ten identities, measuring actual
    // model invocations independently from cache hits/misses/coalesced counters.
    const employees = Array.from({ length: 10 }, (_, index) => ({
        _id: new mongoose.Types.ObjectId(), kodikos: String(index + 1).padStart(3, '0') }));
    const workflows = employees.map(item => ({ employee_id: item._id, employee_kodikos: item.kodikos,
        week_start: new Date('2026-09-28'), week_end: new Date('2026-10-04') }));
    const run = async parallel => {
        assessments = 0;
        const counts = { rows: 0, employees: 0, history: 0, workflow: 0, decisions: 0 };
        const delayed = value => ({ select() { return this; }, sort() { return this; },
            async lean() { await new Promise(resolve => setImmediate(resolve)); return value; } });
        const fixture = {
            rowModel: { find() { counts.rows++; return delayed([]); } },
            employeeModel: { find() { counts.employees++; return delayed(employees); } },
            historyModel: { find() { counts.history++; return delayed([]); } },
            workflowModel: { find() { counts.workflow++; return delayed(workflows); } },
            decisionModel: { find() { counts.decisions++; return delayed([]); } }
        };
        const cache = new BoundedMemoryCache({ enabled: true });
        const load = period_end => loadWtoDailyDeferredBoundaryContext({
            scope: { ...scope, period_end }, models: fixture, requestReadCache: cache });
        const ends = [scope.period_end, new Date('2026-10-31T23:59:59.999Z')];
        const results = parallel ? await Promise.all(ends.map(load)) : [await load(ends[0]), await load(ends[1])];
        const stats = cache.stats();
        return { results, counts, assessments, hits: stats.hits, misses: stats.misses, coalesced: stats.coalesced };
    };
    const sequential = await run(false), parallel = await run(true);
    assert.deepEqual(parallel.results, sequential.results);
    assert.deepEqual(parallel.counts, sequential.counts);
    assert.deepEqual(parallel.counts, { rows: 2, employees: 1, history: 2, workflow: 2, decisions: 2 });
    assert.equal(parallel.assessments, 10); assert.equal(sequential.assessments, 10);
    assert.equal(sequential.hits - parallel.hits, 11);
    assert.equal(parallel.misses - sequential.misses, 11);
    assert.equal(parallel.coalesced - sequential.coalesced, 11);
    assert.equal(parallel.misses - parallel.coalesced, sequential.misses - sequential.coalesced);
    assert.deepEqual(readiness(parallel.results[1]), readiness(sequential.results[1]));
    console.log(JSON.stringify({ sequential: { hits: sequential.hits, misses: sequential.misses, coalesced: sequential.coalesced },
        parallel: { hits: parallel.hits, misses: parallel.misses, coalesced: parallel.coalesced },
        modelReadsEach: parallel.counts, assessmentsEach: parallel.assessments }));
    console.log('Verified concurrent boundary reuse: eleven hits become coalesced misses with identical model reads and readiness');

})().catch(error => { console.error(error); process.exitCode = 1; });
