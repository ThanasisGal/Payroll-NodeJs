'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const fixturePath = path.join(__dirname, 'apasxoliseisWeeklyHrWorkflowStage3BulkApplyService.test.js');
const fixtureSource = fs.readFileSync(fixturePath, 'utf8');
const fixture = new Module(fixturePath, module);
fixture.filename = fixturePath;
fixture.paths = Module._nodeModulePaths(__dirname);
fixture._compile(fixtureSource.slice(0, fixtureSource.indexOf('(async () => {')) +
    '\nmodule.exports = {makeWeek,item,commandWithPreview,harness,apply};', fixturePath);
const { makeWeek, item, commandWithPreview, harness, apply } = fixture.exports;

test('bulk reuses only the first validated transactional read; later items reload', async () => {
    const contexts = makeWeek({ dates: ['2026-06-03','2026-06-04','2026-06-05'] });
    const selected = contexts.slice(0,2).map(item);
    const command = await commandWithPreview(contexts, selected);
    const h = harness(contexts);
    const unselectedBefore = structuredClone(h.store.contexts[2].row);
    const load = h.loadAuthoritativeContext;
    const reads = [];
    h.loadAuthoritativeContext = async (...args) => {
        reads.push({id:args[0].row_id,writes:h.store.resolveCalls});
        return load(...args);
    };
    const result = await apply(command, h);
    assert.equal(result.applied_count, 2);
    assert.equal(reads.length, 3); // two preflight reads, one after the first write
    assert.equal(reads.filter(read => read.writes === 0).length, 2);
    assert.equal(reads.filter(read => read.writes > 0).length, 1);
    assert.deepEqual(h.store.contexts[2].row, unselectedBefore);
    const readCount = reads.length;
    assert.equal((await apply(command, h)).idempotent, true);
    assert.equal(reads.length, readCount);
    console.log('Simulated loader calls: 4 -> 3; actual MongoDB transactions: not exercised');
});

test('failure after the first simulated write retains atomic rollback', async () => {
    const contexts = makeWeek({ dates: ['2026-06-03','2026-06-04'] });
    const command = await commandWithPreview(contexts, contexts.map(item));
    const h = harness(contexts, {failAt:2});
    await assert.rejects(() => apply(command, h), {code:'WRITER_FAILED'});
    assert.deepEqual(h.store.canonicalWrites, []);
    assert.deepEqual(h.store.workflowAudits, []);
});
