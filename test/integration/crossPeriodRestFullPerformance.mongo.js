'use strict';
// Full persisted 11-employee fixture. No app bootstrap, dotenv, external service or default connection.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { AsyncLocalStorage } = require('node:async_hooks');
const assert = require('node:assert/strict');
const timing = require('../../server/utils/operationTiming');
const context = new AsyncLocalStorage();
const phases = {}, commands = {}, fullReads = {}, evidenceReads = {};
const metrics = name => phases[name] ||= { calls: 0, milliseconds: 0, operations: 0 };
const originalMeasure = timing.measure;
timing.measure = (name, work) => {
    const start = performance.now(); metrics(name).calls++;
    const finish = () => { metrics(name).milliseconds += performance.now() - start; };
    return originalMeasure(name, () => context.run([...(context.getStore() || []), name], () => {
        try { const result = work(); if (result?.then) return result.finally(finish); finish(); return result; }
        catch (error) { finish(); throw error; }
    }));
};
async function provision(c) {
    // Independently verify identity BEFORE any createCollection/createIndex.
    const hello = await c.db.admin().command({ hello: 1 });
    const options = (await c.db.admin().command({ getCmdLineOpts: 1 })).parsed;
    assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, 27187);
    assert.equal(c.name, 'payroll_cross_period_test');
    assert.equal(hello.setName, 'payrollCrossPeriodTest'); assert.equal(hello.isWritablePrimary, true);
    assert.equal(options.net.bindIp, '127.0.0.1'); assert.equal(options.net.port, 27187);
    assert.equal(options.replication.replSet, 'payrollCrossPeriodTest');
    assert.equal(options.storage.dbPath, path.join(os.homedir(), '.local/share/payroll-test-mongodb/db'));
    for (const name of ['Cross_Period_Rest_Reassessment_Executions', 'Cross_Period_Rest_Reassessment_Evidence']) {
        if (!(await c.db.listCollections({ name }, { nameOnly: true }).toArray()).length) await c.db.createCollection(name);
    }
    const evidence = c.db.collection('Cross_Period_Rest_Reassessment_Evidence');
    const indexes = await evidence.listIndexes().toArray();
    if (!indexes.some(i => i.unique === true && Object.keys(i.key).length === 2 && i.key.parent_id === 1 && i.key.sequence === 1))
        await evidence.createIndex({ parent_id: 1, sequence: 1 }, { unique: true, name: 'rest_evidence_parent_sequence' });
    console.log('TEST_MONGODB_READY');
    c.getClient().on('commandStarted', event => {
        if (['hello', 'endSessions'].includes(event.commandName)) return;
        const stack = [...new Set(context.getStore() || [])];
        for (const name of stack) metrics(name).operations++;
        const key = event.commandName;
        commands[key] = (commands[key] || 0) + 1;
        const cmd = event.command;
        if (key === 'find' && /^isolated_.*_daily$/.test(cmd.find) && cmd.filter?.hmeromhnia && !cmd.filter.kodikos && !cmd.filter._id) {
            for (const name of stack) fullReads[name] = (fullReads[name] || 0) + 1;
        }
        if (key === 'find' && cmd.find === 'Cross_Period_Rest_Reassessment_Evidence') {
            for (const name of stack) evidenceReads[name] = (evidenceReads[name] || 0) + 1;
        }
    });
}
const benchmark = { provision, measure: timing.measure, report() {
    console.log('FULL_PERFORMANCE', JSON.stringify({ phases, commands, fullReads, evidenceReads,
        note: 'Phase counters overlap for nested fingerprint/chunk/evidence/final checks. Full reads count unfiltered employee date-range find commands.' }));
} };
globalThis.__payrollRestFullBenchmark = benchmark;
const filename = path.join(__dirname, 'crossPeriodRestCapacity.mongo.js');
let code = fs.readFileSync(filename, 'utf8');
code = 'const benchmark = globalThis.__payrollRestFullBenchmark;\n' + code;
code = code.replace("const DBPATH = '/tmp/payroll-cross-period-mongo.GvIzaAVK/db';",
    `const DBPATH = ${JSON.stringify(path.join(os.homedir(), '.local/share/payroll-test-mongodb/db'))};`);
code = code.replace('serverSelectionTimeoutMS: 1500,', 'monitorCommands: true, serverSelectionTimeoutMS: 1500,');
code = code.replace("  console.log('ISOLATION PASS',", "  await benchmark.provision(c);\n  console.log('ISOLATION PASS',");
code = code.replace('const before = compact(await resolver({ scope: period }));',
    "const before = compact(await benchmark.measure('preview', () => resolver({ scope: period }))); ");
code = code.replace('const claim = await store.claim(plan);', "const claim = await benchmark.measure('approval', () => store.claim(plan));");
code = code.replace('(await store.applyClassification(applyArgs)).saved', "(await benchmark.measure('phase1', () => store.applyClassification(applyArgs))).saved");
code = code.replace('if (abcOnly) await reassess(plan, store);', "if (abcOnly) await benchmark.measure('phase2', () => reassess(plan, store));");
code = code.replace('    await history.authorizeHistoricalReconstruction(', '    await history.authorizeHistoricalReconstruction(');
// Keep recorder capabilities frozen; instrument the actual module source in this test process.
for (const [name, transform] of [
    ['crossPeriodRestReassessmentExecutionStore', source => source
        .replace('const committed = await runTransaction(async ({ session }) => {',
            "const committed = await require('../../utils/operationTiming').measure('chunks', () => runTransaction(async ({ session }) => {")
        .replace('return { token: updated, result };\n                    });', 'return { token: updated, result };\n                    }));')
        .replace('return ownTransaction(async ({ session }) => {', "return require('../../utils/operationTiming').measure('finalVerification', () => ownTransaction(async ({ session }) => {")
        .replace("committedChunks: chunks.map(e => e.chunkId), periodVerified: verified };\n                });", "committedChunks: chunks.map(e => e.chunkId), periodVerified: verified };\n                }));")],
    ['employmentPeriodCalculationService', source => source.replace('} catch (error) {\n            if (transactionEvidence',
        "} catch (error) {\n            console.error('BENCHMARK_CALC_ERROR', error.stack);\n            if (transactionEvidence")]
]) {
    const target = path.resolve(__dirname, '../../server/services/ergazomenoi/' + name + '.js');
    const loaded = new Module(target, module); loaded.filename = target;
    loaded.paths = Module._nodeModulePaths(path.dirname(target));
    require.cache[target] = loaded; loaded._compile(transform(fs.readFileSync(target, 'utf8')), target);
}
// All test storage adapters must stay on the verified isolated connection.
code = code.replace("if(request==='../../models/ergazomenoi')", "if(request==='./apasxoliseisHistoricalPeriodReconstructionService')return {...history,assertLegacyRestWriteAllowed:args=>history.assertLegacyRestWriteAllowed({...args,periodControlModel:m.period})};if(request==='../../models/ergazomenoi')");
code = code.replace('main().catch(e =>', "require('../../server/utils/operationTiming').run(() => benchmark.measure('fixtureTotal', main)).finally(benchmark.report).catch(e =>");
const fixture = new Module(filename, module);
fixture.filename = filename; fixture.paths = Module._nodeModulePaths(__dirname);
fixture._compile(code, filename);
