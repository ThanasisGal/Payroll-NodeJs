'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const text = fs.readFileSync(require.resolve('./apasxoliseisWeeklyRepoTransferAtomicWriterService.test'), 'utf8');
const start = text.search(/\(async\s*\(\)\s*=>/);
assert.ok(start > 0);
const harness = Function('require', text.slice(0, start) + '\nreturn harness;')(require);
const { writeWeeklyRepoTransferAtomically: write } = require('./apasxoliseisWeeklyRepoTransferAtomicWriterService');
test('transfer receipt uses existing writer session and commits both days with execution', async () => {
    const h = harness(); let receipts = 0;
    await write({ ...h.args, transactionRunner: async ({ session, work }) => session.withTransaction(async () => {
        const execution = await work(); assert.ok(execution); receipts++;
    }) });
    assert.equal(receipts, 1); assert.equal(h.committed.executions.length, 1); assert.equal(h.committed.audits.length, 2);
});
test('transfer receipt failure rolls back both days, both audits and execution synthetically', async () => {
    const h = harness(), before = structuredClone(h.committed);
    await assert.rejects(write({ ...h.args, transactionRunner: async ({ session, work }) => session.withTransaction(async () => {
        await work(); throw new Error('receipt failed');
    }) })); assert.deepEqual(h.committed, before);
});
