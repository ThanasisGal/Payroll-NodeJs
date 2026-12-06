'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../../controllers/ergazomenoi/erganhController'), 'utf8');
const text = source.slice(source.indexOf('async function replaceWeeklyRepoDeviations('), source.indexOf('async function completeBulkSafePairTransfer('));
function fixture(mode = '') {
    const session = {}, rows = [{ value: 'old' }], receipts = [], calls = [];
    const models = {
        async deleteMany(filter, options) { calls.push(['delete', options.session]); rows.length = 0; },
        async insertMany(records, options) { calls.push(['insert', options.session]); rows.push(...structuredClone(records)); }
    };
    const runWithPeriodCalculationWriteFence = async ({ work }) => {
        const before = structuredClone(rows), oldReceipts = receipts.length;
        try { return await work({ session }); } catch (e) { rows.splice(0, rows.length, ...before); receipts.length = oldReceipts; throw e; }
    };
    const transactionEvidence = { async run(options) {
        assert.equal(options.chunkId, 'weekly:deviations'); assert.match(options.planFingerprint, /^[a-f0-9]{64}$/);
        return options.runTransaction(async ({ session: actual }) => {
            if (mode === 'owner') throw new Error('ownership lost');
            const r = await options.work({ session: actual });
            if (mode === 'receipt') throw new Error('receipt failed');
            receipts.push({ session: actual, ...r }); return r;
        });
    } };
    const replace = Function('require', 'ProdhlomenaOrariaDeviationsModel', 'fenceEmployeeHistoryReferences', 'runWithPeriodCalculationWriteFence',
        text + '\nreturn replaceWeeklyRepoDeviations;')(require, models, async ({ session: actual }) => calls.push(['history-fence', actual]), runWithPeriodCalculationWriteFence);
    const run = (withEvidence = true, records = [{ value: 'new' }]) => replace({ deviationsCleanupFilter: { company_kod: 'C' },
        deviationRecords: records, periodControlScope: { team: 'T', company_kod: 'C' }, calculationId: 'calc',
        ...(withEvidence ? { transactionEvidence } : {}) });
    return { run, rows, calls, receipts, session };
}
test('weekly deviations use one session for history fence, deletion, insertion and receipt', async () => {
    const f = fixture(); await f.run(); assert.deepEqual(f.rows, [{ value: 'new' }]); assert.equal(f.receipts.length, 1);
    assert.ok(f.calls.every(([, s]) => s === f.session)); assert.equal(f.receipts[0].session, f.session);
});
test('weekly receipt failure rolls back replacement in synthetic transaction', async () => {
    const f = fixture('receipt'); await assert.rejects(f.run()); assert.deepEqual(f.rows, [{ value: 'old' }]); assert.equal(f.receipts.length, 0);
});
test('weekly old executor cannot delete deviations', async () => {
    const f = fixture('owner'); await assert.rejects(f.run()); assert.equal(f.calls.length, 0); assert.deepEqual(f.rows, [{ value: 'old' }]);
});
test('weekly empty replacement still records the committed deletion', async () => {
    const f = fixture(); await f.run(true, []); assert.deepEqual(f.rows, []); assert.equal(f.receipts[0].modifiedCount, 0);
});
test('weekly manual replacement has unchanged write order and no receipts', async () => {
    const f = fixture(); await f.run(false); assert.deepEqual(f.calls.map(([name]) => name), ['history-fence', 'delete', 'insert']); assert.equal(f.receipts.length, 0);
});
