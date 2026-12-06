'use strict';
const fs = require('node:fs'), crypto = require('node:crypto'), Module = require('node:module');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const mongoose = require('mongoose'); mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw Error('REAL_DB_FORBIDDEN'); };
const { boundaryEmployeeLookups, runBoundaryLookups } = require('./boundaryEmployeeLookups');
const file = require.resolve('../../server/services/ergazomenoi/wtoDailyDeferredBoundaryContextService');
const source = fs.readFileSync(process.argv[2], 'utf8');
assert.equal(crypto.createHash('sha256').update(source).digest('hex'),
    '1a01e59019c2a0266fcf384aaa8953814eb82ebd4d3e9358994098db55a7c1ef');
const baseline = new Module(file, module); baseline.filename = file;
baseline.paths = Module._nodeModulePaths(require('node:path').dirname(file)); baseline._compile(source, file);
const before = baseline.exports.loadWtoDailyDeferredBoundaryContext;
const after = require(file).loadWtoDailyDeferredBoundaryContext;
(async () => {
    const results = [];
    for (const employees of [55, 1000]) {
        const fixture = boundaryEmployeeLookups(employees), original = structuredClone(fixture);
        const times = { before: [], after: [] };
        let queryCounts;
        for (let run = 0; run < 7; run++) {
            const outputs = {};
            for (const [name, load] of run % 2 ? [['after', after], ['before', before]] : [['before', before], ['after', after]]) {
                const started = performance.now();
                outputs[name] = await runBoundaryLookups(load, fixture);
                const elapsed = performance.now() - started;
                if (run >= 2) times[name].push(elapsed);
            }
            assert.deepEqual(outputs.after, outputs.before);
            assert.equal(outputs.after.result.deferredWeeks.length, employees);
            queryCounts = outputs.after.reads;
        }
        assert.deepEqual(fixture, original);
        const median = values => values.sort((a, b) => a - b)[2];
        const beforeMs = median(times.before), afterMs = median(times.after);
        assert.ok(afterMs < beforeMs, 'retain only measured improvements');
        results.push({ operation: 'boundary_employee_lookup_context', employees, beforeMs, afterMs,
            gainPercent: 100 * (1 - afterMs / beforeMs), queriesBefore: queryCounts.history + queryCounts.workflows,
            queriesAfter: queryCounts.history + queryCounts.workflows, samples: 5, identicalResults: true });
    }
    // Duplicate master codes, branch fallback and explicit profile identity must
    // retain Array.find's first-record behavior and the same owned dates.
    for (const mode of ['duplicate', 'branch', 'explicit', 'workflow']) {
        const fixture = boundaryEmployeeLookups(2);
        const first = fixture.frozenSnapshot.employees[0];
        const duplicate = { ...first, _id: 'duplicate', hmeromhnia_proslhpshs: '2026-10-03' };
        fixture.frozenSnapshot.employees.unshift(duplicate);
        if (mode === 'branch') duplicate.ypokatasthma = '0001';
        if (mode === 'explicit') for (const row of fixture.frozenSnapshot.daily_results)
            if (row.kodikos === first.kodikos) row.effective_profile_employee_id = first._id;
        if (mode === 'workflow') fixture.workflows = [{ employee_id: 'missing', employee_kodikos: first.kodikos,
            week_start: new Date('2026-09-28'), week_end: new Date('2026-10-04') }];
        assert.deepEqual(await runBoundaryLookups(after, fixture), await runBoundaryLookups(before, fixture));
    }
    console.log(JSON.stringify({ baseline: '1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2',
        scope: 'local service CPU; in-memory query adapters without network latency', results }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
