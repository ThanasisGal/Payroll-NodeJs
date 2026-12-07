'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { MongoClient } = require('mongodb');
const { REQUIRED_INDEXES, getPeriodLifecycleIndexState, assertPeriodLifecycleIndexesReady } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleIndexGuardService');
const names = ['frozen', 'corrective', 'posting', 'balance', 'payroll'];
const indexes = name => REQUIRED_INDEXES.filter(index => index.model === name)
    .map(index => ({ name: index.name, unique: true }));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
    for (const failure of ['none', 'missing', 'nonunique', 'error']) {
        const loaders = Object.fromEntries(names.map(name => [name, async () => {
            if (name !== 'frozen') return indexes(name);
            if (failure === 'error') throw Error('synthetic unavailable metadata');
            if (failure === 'missing') return [];
            if (failure === 'nonunique') return indexes(name).map(index => ({ ...index, unique: false }));
            return indexes(name);
        }]));
        const sequential = await getPeriodLifecycleIndexState({ loaders });
        const parallel = await getPeriodLifecycleIndexState({ loaders, parallel: true });
        assert.deepEqual(parallel, sequential);
        if (failure !== 'none') await assert.rejects(() => assertPeriodLifecycleIndexesReady({ loaders, parallel: true }),
            error => error.code === 'PERIOD_LIFECYCLE_INDEXES_NOT_READY' && error.statusCode === 503);
    }
    if (process.env.PAYROLL_DIAGNOSTICS_LOCAL_MONGO_TEST !== 'true') {
        console.log('Index guard parity/fail-closed: PASS; isolated Mongo comparison requires explicit opt-in'); return;
    }
    const client = new MongoClient('mongodb://127.0.0.1:27187/payroll_performance_diagnostics_test?replicaSet=payrollPerformanceTest&directConnection=true',
        { monitorCommands: true, serverSelectionTimeoutMS: 2000 });
    try {
        await client.connect(); const db = client.db();
        const opts = (await db.admin().command({ getCmdLineOpts: 1 })).parsed;
        assert.equal(opts.net.bindIp, '127.0.0.1'); assert.equal(opts.net.port, 27187);
        assert.equal(opts.replication.replSet, 'payrollPerformanceTest');
        assert.match(opts.storage.dbPath, /^\/tmp\/payroll-performance-mongo-[a-zA-Z0-9_-]+\/db$/);
        const run = randomUUID().replaceAll('-', '');
        const collections = Object.fromEntries(names.map(name => [name, db.collection(`index_compare_${run}_${name}`)]));
        for (const name of names) await collections[name].createIndexes(indexes(name).map((index, i) =>
            ({ ...index, key: { ['synthetic_key_' + i]: 1 } })));
        const loaders = Object.fromEntries(names.map(name => [name, async () => {
            await delay(20); // Identical controlled latency for every metadata read.
            return collections[name].indexes();
        }]));
        let phase = null;
        const commands = { before: 0, after: 0 }, samples = { before: [], after: [] };
        client.on('commandStarted', event => { if (phase && event.commandName === 'listIndexes') commands[phase]++; });
        for (let n = 0; n < 3; n++) for (const label of n % 2 ? ['after', 'before'] : ['before', 'after']) {
            phase = label; const started = performance.now();
            const state = await getPeriodLifecycleIndexState({ loaders, parallel: label === 'after' });
            samples[label].push(performance.now() - started); phase = null;
            assert.equal(state.ready, true); assert.deepEqual(state.missing, []);
        }
        assert.equal(commands.before, 15); assert.equal(commands.after, 15);
        const median = values => [...values].sort((a,b) => a-b)[1];
        const report = { scope: 'ISOLATED MongoDB metadata reads only, identical indexes, controlled 20ms/read latency',
            samples, medianBeforeMs: median(samples.before), medianAfterMs: median(samples.after),
            commandsPerSampleBefore: commands.before / 3, commandsPerSampleAfter: commands.after / 3,
            sameReadinessAndFailClosed: true, realDatabaseAccess: false, reconstructionExecuted: false };
        fs.writeFileSync('/tmp/payroll-opt001-index-comparison.json', JSON.stringify(report,null,2));
        console.log(JSON.stringify(report));
    } finally { await client.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
