'use strict';
// Run explicitly from the repository root. Compare real service execution with
// the pinned 1.11.0 source; this is CPU time, not an Atlas/HTTP latency claim.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const Module = require('node:module');
const { reopenedRepoUndoEvidence } = require('./reopenedRepoUndoEvidence');
const filename = require.resolve('../../server/services/ergazomenoi/apasxoliseisStage3RepoUndoService');
const revision = '1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2';
// Export the pinned source with git show before running; avoid subprocesses in
// this harness so it also runs inside the restricted test environment.
const source = fs.readFileSync(process.argv[2], 'utf8');
assert.equal(crypto.createHash('sha256').update(source).digest('hex'),
    '2f62264f31050bbffcf02ce029eeb5735b954b4701034b1651f9b9bd9300dd90');
const baseline = new Module(filename, module);
baseline.filename = filename; baseline.paths = module.paths; baseline._compile(source, filename);
const before = baseline.exports.annotateReopenedRepoUndoRows;
const after = require(filename).annotateReopenedRepoUndoRows;
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const results = [];
for (const employees of [55, 1000]) {
    const fixture = reopenedRepoUndoEvidence(employees);
    const original = structuredClone(fixture);
    const times = { before: [], after: [] };
    for (let run = 0; run < 9; run++) {
        // Alternate ordering and omit first two warmups from both measurements.
        const outputs = {};
        for (const [name, annotate] of run % 2 ? [['after', after], ['before', before]] : [['before', before], ['after', after]]) {
            const rows = structuredClone(fixture.rows);
            const started = performance.now();
            outputs[name] = annotate(rows, fixture.audits, fixture.decisions);
            const elapsed = performance.now() - started;
            if (run >= 2) times[name].push(elapsed);
        }
        assert.deepEqual(outputs.after, outputs.before);
        assert.equal(outputs.after.filter(row => row.weekly_rest_reopened_after_undo).length, employees);
    }
    assert.deepEqual(fixture, original);
    const beforeMs = median(times.before), afterMs = median(times.after);
    assert.ok(afterMs < beforeMs, 'retain only measured improvements');
    results.push({ operation: 'reopened_repo_undo_evidence', employees, beforeMs, afterMs,
        gainPercent: 100 * (1 - afterMs / beforeMs), queriesBefore: 0, queriesAfter: 0,
        samples: 7, identicalResults: true });
}
console.log(JSON.stringify({ baseline: revision, scope: 'local CPU; in-memory existing legacy evidence shape', results }, null, 2));
