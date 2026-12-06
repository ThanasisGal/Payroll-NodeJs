'use strict';
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
require('../../../test/fixtures/forbidRealSettlementMongo').forbidRealSettlementMongo(mock);
const { calculateHistoricalFingerprints, isHistoricalDependencyCurrent } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { getPeriodControl } = require('./apasxoliseisPeriodControlService');

test('payable absence policy changes both ways, stays stable after reassessment and leaves finalized periods frozen', async () => {
    const scope = { team: 'SYNTHETIC', company_kod: '000000000000000000000004', ypokatasthma: '0000',
        period_start: new Date('2026-06-01'), period_end: new Date('2026-06-30') };
    const rows = [{ _id: 'synthetic', kodikos: 'SYNTHETIC', hmeromhnia: new Date('2026-06-03'),
        ores_ergasias_apologistika: 7.62, ores_apoysias_apologistika: 0.38 }];
    const before = structuredClone(rows);
    let policy = true;
    const session = { inTransaction: () => true };
    const query = value => ({ select() { return this; }, sort() { return this; },
        session(actual) { assert.equal(actual, session); return this; }, async lean() { return value; } });
    const args = { scope, session, prodhlomenaModel: { find: () => query(rows) },
        models: { companyModel: { findOne: () => query({ apoysies_meionoyn_apodoxes: policy }) } },
        holidayDependencyResolver: async () => ({ fingerprint: 'synthetic-holiday', legacy_compatible: true }) };
    const first = await calculateHistoricalFingerprints(args);
    assert.deepEqual(await calculateHistoricalFingerprints(args), first);
    const stored = value => ({ historical_dependency_fingerprint: value.dependency_fingerprint,
        historical_holiday_dependency_fingerprint: value.holiday_dependency_fingerprint });
    assert.equal(isHistoricalDependencyCurrent(stored(first), first), true);
    policy = false;
    const changed = await calculateHistoricalFingerprints(args);
    assert.notEqual(changed.dependency_fingerprint, first.dependency_fingerprint);
    assert.equal(changed.legacy_dependency_fingerprint, first.legacy_dependency_fingerprint);
    assert.equal(isHistoricalDependencyCurrent(stored(first), changed), false);
    assert.equal(isHistoricalDependencyCurrent(stored(changed), await calculateHistoricalFingerprints(args)), true);
    policy = true;
    const reverted = await calculateHistoricalFingerprints(args);
    assert.equal(reverted.dependency_fingerprint, first.dependency_fingerprint);
    assert.equal(isHistoricalDependencyCurrent(stored(changed), reverted), false);
    assert.equal(isHistoricalDependencyCurrent(stored(reverted), await calculateHistoricalFingerprints(args)), true);
    const frozen = { ...scope, status: 'FINALIZED', historical_reconstruction_status: 'COMPLETED',
        frozen_snapshot_id: 'synthetic-frozen', frozen_snapshot_fingerprint: 'synthetic-frozen-fingerprint' };
    const frozenBefore = structuredClone(frozen);
    const state = await getPeriodControl({ scope, recordResolver: async () => frozen,
        historicalFingerprintResolver: async () => assert.fail('A finalized period must not be reassessed') });
    assert.equal(state.effective_mode, 'FINALIZED');
    assert.deepEqual(frozen, frozenBefore);
    assert.deepEqual(rows, before);
});
