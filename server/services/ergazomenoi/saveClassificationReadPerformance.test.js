'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { invocationReadModel } = require('../../utils/invocationReadModels');
const { withConcurrentIndexReads, readOperationIndexes } = require('../../utils/operationIndexReads');
const { saveStage1DailyClassificationsBulk, serializeStage1Writes } = require('./apasxoliseisStage1DailyClassificationBulkService');
const { getPeriodControlIndexState, REQUIRED_INDEX } = require('./apasxoliseisPeriodControlIndexGuardService');
const tick = () => new Promise(resolve => setImmediate(resolve));
test('thirteen classifications prepare concurrently and share one writer without sharing transactions', async () => {
    let active = 0;
    const attempts = [];
    const write = serializeStage1Writes(async ({ row_id }) => {
        assert.equal(++active, 1);
        attempts.push(row_id);
        try {
            await tick();
            if (row_id === '5') throw Object.assign(new Error('Synthetic stale record'), {
                code: 'DAILY_REVIEW_INPUT_CHANGED', statusCode: 409
            });
            return { record: { _id: row_id } };
        } finally { active--; }
    });
    const result = await saveStage1DailyClassificationsBulk({ reason: 'Synthetic benchmark',
        changes: Array.from({ length: 13 }, (_, index) => ({ row_id: String(index),
            classification: 'LEAVE', kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' })),
        applyOne: (item) => write(item) });
    assert.equal(new Set(attempts).size, 13);
    assert.equal(result.saved_count, 12);
    assert.equal(result.results[5].status, 'REVIEW_REQUIRED');
    assert.equal(result.results[12].status, 'SAVED');
});
test('index reads coalesce only while pending, within one operation; every guard still validates; failures retry fresh', async () => {
    let calls = 0, present = true;
    const collection = { async indexes() { calls++; await tick(); return present ? [{ ...REQUIRED_INDEX, unique: true }] : []; } };
    const guard = () => getPeriodControlIndexState({ indexLoader: () => readOperationIndexes(collection) });
    await withConcurrentIndexReads(async () => {
        assert.ok((await Promise.all(Array.from({ length: 12 }, guard))).every(state => state.ready)); assert.equal(calls, 1);
        present = false; assert.equal((await guard()).ready, false); assert.equal(calls, 2);
    });
    await withConcurrentIndexReads(guard); assert.equal(calls, 3);
    let fail = true;
    const failing = { async indexes() { if (fail) throw new Error('test'); return []; } };
    await withConcurrentIndexReads(async () => { await assert.rejects(readOperationIndexes(failing)); fail = false; assert.deepEqual(await readOperationIndexes(failing), []); });
});
test('read memo preserves projections, filters and caller isolation; next phase sees changed documents', async () => {
    let calls = 0, version = 1;
    const model = { findOne() { return { select() { return this; }, async lean() { calls++; return { version, nested: { ok: true } }; } }; } };
    const phase = invocationReadModel(model);
    const [a,b] = await Promise.all([phase.findOne({ code: 'A' }).select('version').lean(), phase.findOne({ code: 'A' }).select('version').lean()]);
    a.nested.ok = false; assert.equal(b.nested.ok, true); assert.equal(calls, 1);
    await phase.findOne({ code: 'B' }).select('version').lean(); await phase.findOne({ code: 'A' }).select('other').lean(); assert.equal(calls, 3);
    version = 2; assert.equal((await invocationReadModel(model).findOne({ code: 'A' }).select('version').lean()).version, 2);
});
async function bulk(count, optimized) {
    let commands = 0, active = 0, maximum = 0;
    const model = { findOne() { return { select() { return this; }, async lean() { commands++; await tick(); return { _id: 'category' }; } }; } };
    const reader = optimized ? invocationReadModel(model) : model;
    const collection = { async indexes() { commands++; await tick(); return [{ ...REQUIRED_INDEX, unique: true }]; } };
    const run = () => saveStage1DailyClassificationsBulk({ reason: 'Synthetic benchmark',
        changes: Array.from({ length: count }, (_, i) => ({ row_id: String(i), classification: 'LEAVE', kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' })),
        applyOne: async item => {
            maximum = Math.max(maximum, ++active);
            try {
                assert.ok(await reader.findOne({ code: item.leave_category }).select('_id').lean());
                const state = await getPeriodControlIndexState({ indexLoader: () => optimized ? readOperationIndexes(collection) : collection.indexes() });
                assert.equal(state.ready, true);
                return { record: { _id: item.row_id, ...item.updates }, unchanged: false };
            } finally { active--; }
        } });
    const start = performance.now(); const result = await (optimized ? withConcurrentIndexReads(run) : run());
    return { result, commands, maximum, ms: +(performance.now()-start).toFixed(3) };
}
for (const count of [1,100,1000]) test(`bulk ${count}: identical saved records/statuses, bounded concurrency and fewer read commands`, async () => {
    const before = await bulk(count, false), after = await bulk(count, true);
    assert.deepEqual(after.result, before.result); assert.ok(after.maximum <= 12); assert.ok(after.commands <= before.commands);
    console.log(JSON.stringify({ syntheticBulkReadPhases: count, beforeMs: before.ms, afterMs: after.ms, beforeMockReads: before.commands, afterMockReads: after.commands, equivalent: true }));
});
