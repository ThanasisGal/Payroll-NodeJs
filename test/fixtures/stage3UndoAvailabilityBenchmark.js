'use strict';
const fs = require('node:fs'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { loadUndoAvailability, stage3UndoAvailabilityEvidence } = require('./stage3UndoAvailabilityEvidence');
const source = fs.readFileSync(process.argv[2], 'utf8');
assert.equal(crypto.createHash('sha256').update(source).digest('hex'),
    '22428440f98dc9ed8e4fa6bb628970b88dee33f414897ba680a66659dd1fcca6');
const before = loadUndoAvailability(source), after = loadUndoAvailability();
const results = [];
for (const employees of [55, 1000]) {
    const f = stage3UndoAvailabilityEvidence(employees);
    const original = structuredClone(f);
    const times = { before: [], after: [] };
    for (let run = 0; run < 5; run++) {
        const outputs = {};
        for (const [name, work] of run % 2 ? [['after', after], ['before', before]] : [['before', before], ['after', after]]) {
            const started = performance.now();
            outputs[name] = f.weeks.map(rows => work(rows, f.decisions, f.dailyAudits));
            const elapsed = performance.now() - started;
            if (run >= 2) times[name].push(elapsed);
        }
        assert.deepEqual(outputs.after, outputs.before);
    }
    assert.deepEqual(f, original);
    const median = values => values.sort((a, b) => a - b)[1];
    const beforeMs = median(times.before), afterMs = median(times.after);
    assert.ok(afterMs < beforeMs, 'retain only measured improvements');
    results.push({ operation: 'stage3_undo_availability_all_weeks', employees, beforeMs, afterMs,
        gainPercent: 100 * (1 - afterMs / beforeMs), queriesBefore: 0, queriesAfter: 0,
        samples: 3, identicalResults: true });
}
console.log(JSON.stringify({ baseline: '1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2',
    scope: 'local CPU; five classifications, two decisions per day, in memory', results }, null, 2));
