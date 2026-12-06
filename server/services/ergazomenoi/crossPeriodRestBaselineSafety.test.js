'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw new Error('REAL_DB_FORBIDDEN'); };
const { createCrossPeriodRestBusinessAdapters } = require('./crossPeriodRestBusinessAdapters');
const { fingerprintRows, SOURCE_FIELDS, RESULT_FIELDS } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { planCanonicalDailyClassification } = require('./apasxoliseisCanonicalDailyClassificationWriterService');
const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000' };
const dates = ['2026-09-29'];
const original = { ...scope, _id: 'day', kodikos: '001', hmeromhnia: new Date('2026-10-02'),
    is_locked: false, kathgoria_ergasias_apologistika: 'ΕΡΓ', repo_apologistika: false };
const source = row => fingerprintRows([row], SOURCE_FIELDS);
const result = row => fingerprintRows([row], RESULT_FIELDS);
function fixture(row = original, dependency = 'b'.repeat(64)) {
    const control = { ...scope, period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31'),
        version: 8, status: 'OPEN', historical_reconstruction_status: 'COMPLETED',
        historical_source_fingerprint: source(original), historical_result_fingerprint: result(original),
        historical_dependency_fingerprint: 'b'.repeat(64), historical_holiday_dependency_fingerprint: 'c'.repeat(64) };
    let reads = 0;
    const adapters = createCrossPeriodRestBusinessAdapters({
        models: { period: { find() { reads++; return { session() { return this; }, lean: async () => [
            { ...scope, period_start: new Date('2026-09-01'), period_end: new Date('2026-09-30'), version: 1, status: 'OPEN' }, control
        ] }; } } },
        loadStage3Context: async () => { throw new Error('UNEXPECTED_CONTEXT_READ'); },
        writerBuilders: Object.fromEntries(['Classification', 'Undo', 'Transfer'].map(k => [k, async () => { throw new Error('WRITE_FORBIDDEN'); }])),
        readTransaction: work => work({ inTransaction: () => true }),
        fingerprintResolver: async () => ({ source_fingerprint: source(row), result_fingerprint: result(row),
            dependency_fingerprint: dependency, holiday_dependency_fingerprint: 'c'.repeat(64) })
    });
    return { adapters, control, reads: () => reads,
        periods: () => adapters.affected({ scope, dates: [...dates, '2026-10-02'], session: {} }) };
}
test('baseline: legitimate canonical source/result mutation stays blocked without complete historical proof', async () => {
    const updates = planCanonicalDailyClassification({ row: original, classification: 'REST_REPO' });
    assert.equal(Object.hasOwn(updates, 'is_locked'), false, 'canonical audit updates do not witness the lock write');
    const f = fixture({ ...original, ...updates, is_locked: true });
    const periods = await f.periods();
    assert.equal(periods[1].current, true, 'existing dependency validity remains CURRENT');
    assert.notEqual(periods[1].fingerprints.source, periods[1].historicalFingerprints.source);
    assert.notEqual(periods[1].fingerprints.result, periods[1].historicalFingerprints.result);
    assert.throws(() => f.adapters.assertActionPeriodsReady(periods, dates), { code: 'REASSESSMENT_BASELINE_INCONSISTENT' });
    assert.equal(f.reads(), 1);
});
test('baseline: a real dependency mismatch remains stale before any writer runs', async () => {
    const f = fixture(original, 'e'.repeat(64)), periods = await f.periods();
    assert.equal(periods[1].current, false);
    assert.throws(() => f.adapters.assertActionPeriodsReady(periods, dates), { code: 'PREEXISTING_STALE_PERIOD' });
});
test('baseline: an unexplained source/result change cannot be authorized by a caller flag', async () => {
    const f = fixture({ ...original, is_locked: true, ores_ergasias_apologistika: 999 }), periods = await f.periods();
    periods[1].authorized = true;
    assert.throws(() => f.adapters.assertActionPeriodsReady(periods, dates), { code: 'REASSESSMENT_BASELINE_INCONSISTENT' });
    assert.equal(f.control.historical_source_fingerprint, source(original));
    assert.equal(f.control.historical_result_fingerprint, result(original));
});
test('baseline: live action comparison rejects a concurrent third-party row mutation', async () => {
    const f = fixture(), periods = await f.periods();
    f.adapters.assertActionPeriodsReady(periods, dates);
    const row = { _id: 'action', repo_apologistika: false }, other = { _id: 'other', is_locked: false };
    const before = { periods, readAt: 1, dailyRows: [row, other],
        expectedChanges: [{ id: 'action', set: { repo_apologistika: true }, unset: [] }] };
    const after = { affectedPeriods: periods, readAt: 2,
        dailyRows: [{ ...row, repo_apologistika: true }, other] };
    await f.adapters.assertExplainedChanges({ plan: { dates }, before, after });
    after.dailyRows[1] = { ...other, is_locked: true };
    await assert.rejects(f.adapters.assertExplainedChanges({ plan: { dates }, before, after }), { code: 'ACTION_CHANGES_UNVERIFIED' });
});
