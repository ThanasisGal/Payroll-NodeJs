'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { middleware, install } = require('./employmentReviewReadTiming');

test('read timing isolates concurrent requests, retains errors and counts nested driver helpers once', async () => {
    class Collection {
        constructor() { this.collectionName = 'synthetic'; }
        find() { return { toArray: async () => { await new Promise(resolve => setImmediate(resolve)); return [1]; } }; }
        async findOne() { return (await this.find().toArray())[0]; }
        async distinct() { throw new Error('SYNTHETIC'); }
    }
    install(Collection);
    const logs = [], log = console.info;
    console.info = (tag, value) => { if (tag === '[employmentReviewReadTiming]') logs.push(JSON.parse(value)); };
    try {
        const collection = new Collection();
        const run = endpoint => new Promise((resolve, reject) => {
            const response = new EventEmitter();
            middleware({ method: 'GET', path: endpoint }, response, () => {
                (async () => {
                    assert.equal(await collection.findOne(), 1);
                    await assert.rejects(collection.distinct(), /SYNTHETIC/);
                    response.emit('finish'); resolve();
                })().catch(reject);
            });
        });
        await Promise.all([run('/a'), run('/b')]);
        assert.equal(logs.length, 2);
        for (const report of logs) {
            assert.equal(report.driverReadOperations, 2);
            assert.equal(report.unfinishedReads, 0);
            assert.equal(report.reads['synthetic.findOne'].calls, 1);
            assert.equal(report.reads['synthetic.distinct'].errors, 1);
            assert.ok(report.cursorReadUnionMs <= report.elapsedMs);
            assert.equal(report.wireCommandsMeasured, false);
        }
        await collection.findOne();
        assert.equal(logs.length, 2, 'unrelated work has no request context');
    } finally { console.info = log; }
});
