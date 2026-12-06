'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCrossPeriodRestBusinessAdapters } = require('./crossPeriodRestBusinessAdapters');
const hash = n => String(n).repeat(64);
test('both periods are diagnosed; independent reads keep the same session and cannot bypass a stale baseline', async () => {
    const priorEnv = process.env.NODE_ENV, originalInfo = console.info;
    const logs = [], calls = [], session = { inTransaction: () => true };
    process.env.NODE_ENV = 'development';
    console.info = (label, value) => { if (label === '[crossPeriodRestBaselineDiagnostic]') logs.push(JSON.parse(value)); };
    const scope = { team: 'synthetic', company_kod: 'synthetic', ypokatasthma: '0000' };
    const controls = [10, 11].map(month => ({ ...scope, status: 'OPEN',
        period_start: new Date(Date.UTC(2026, month - 1, 1)), period_end: new Date(Date.UTC(2026, month, 0)),
        historical_reconstruction_status: 'COMPLETED', historical_reconstruction_version: 9,
        historical_source_fingerprint: hash(1), historical_dependency_fingerprint: hash(2),
        historical_holiday_dependency_fingerprint: hash(3), historical_result_fingerprint: hash(4) }));
    try {
        const adapters = createCrossPeriodRestBusinessAdapters({
            models: { period: { find() { return { session(actual) { assert.equal(actual, session); return this; }, lean: async () => controls }; } } },
            loadStage3Context: async () => {}, writerBuilders: { Classification: async () => {}, Undo: async () => {}, Transfer: async () => {} },
            readTransaction: work => work(session), fingerprintResolver: async args => {
                assert.equal(args.session, session); calls.push(args);
                return { source_fingerprint: hash(5), dependency_fingerprint: hash(2), holiday_dependency_fingerprint: hash(3), result_fingerprint: hash(6) };
            }
        });
        const periods = await adapters.affected({ scope, dates: ['2026-10-31'], session });
        assert.equal(periods.length, 2);
        assert.equal(logs.length, 2);
        assert.deepEqual(logs.map(v => v.period_start), ['2026-10-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z']);
        assert.ok(logs.every(v => v.reuse_equivalent && v.reconstruction_version === 9));
        assert.deepEqual(logs[0].mismatches, ['source', 'result']);
        assert.equal(calls.filter(v => v.reuseSnapshotReads === false).length, 2);
        assert.throws(() => adapters.assertActionPeriodsReady(periods, ['2026-10-31']), { code: 'REASSESSMENT_BASELINE_INCONSISTENT' });
    } finally { console.info = originalInfo; if (priorEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = priorEnv; }
});
