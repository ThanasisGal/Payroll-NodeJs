'use strict';
// Read-only real snapshot benchmark against existing capacity fixtures. No provisioning.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const mongoose = require('mongoose');
const timing = require('../../server/utils/operationTiming');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
const file = path.resolve(__dirname, '../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService.js');
const current = require(file).calculateHistoricalFingerprints;
// Compare the previous calendar read policy, preserving all fingerprint semantics.
const previousSource = fs.readFileSync(file, 'utf8').replace(/        if \(session\?\.inTransaction\?\.\(\)\) \{[\s\S]*?        if \(session \|\| !requestReadCache\)/,
    '        if (session || !requestReadCache)');
const previousModule = new Module(file, module);
previousModule.filename = file; previousModule.paths = Module._nodeModulePaths(path.dirname(file));
previousModule._compile(previousSource, file);
const previous = previousModule.exports.calculateHistoricalFingerprints;
const counts = {}; let phase = '';
mongoose.set('debug', (collection, method) => {
    if (!phase) return;
    const key = `${collection.replace(/^isolated_[a-f0-9]+_/, '')}.${method}`;
    const metrics = counts[phase] ||= {};
    metrics[key] = (metrics[key] || 0) + 1;
});
async function main() {
    const c = await mongoose.createConnection('mongodb://127.0.0.1:27187/payroll_cross_period_test?replicaSet=payrollCrossPeriodTest&directConnection=true',
        { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 1500, maxPoolSize: 2 }).asPromise();
    try {
        const opts = (await c.db.admin().command({ getCmdLineOpts: 1 })).parsed;
        assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, 27187);
        assert.equal(c.name, 'payroll_cross_period_test');
        assert.equal(opts.replication.replSet, 'payrollCrossPeriodTest');
        assert.equal(opts.net.bindIp, '127.0.0.1');
        assert.equal(opts.storage.dbPath, path.join(os.homedir(), '.local/share/payroll-test-mongodb/db'));
        const names = (await c.db.listCollections({}, { nameOnly: true }).toArray()).map(v => v.name);
        const schema = () => new mongoose.Schema({}, { strict: false, autoIndex: false, autoCreate: false });
        let prefix;
        for (const name of names.filter(n => /^isolated_[a-f0-9]+_employee$/.test(n))) {
            if (await c.db.collection(name).countDocuments({}) === 11) { prefix = name.replace(/employee$/, ''); break; }
        }
        assert.ok(prefix, 'Existing capacity fixture required');
        const model = name => c.model(name, schema(), name === 'Companies' ? name : prefix + name);
        const daily = model('daily'), period = model('period');
        const control = await period.findOne({}).lean(); assert.ok(control);
        const scope = Object.fromEntries(['team','company_kod','ypokatasthma','period_start','period_end'].map(k => [k, control[k]]));
        const models = { employeeModel: model('employee'), historyModel: model('history'), companiesModel: model('Companies'), argiesModel: model('holidays') };
        assert.equal(await models.employeeModel.countDocuments({}), 11);
        const session = await c.startSession();
        try {
            await session.withTransaction(async () => {
                for (let i = 0; i < 3; i++) {
                    const results = [];
                    for (const [label, resolve] of [['before', previous], ['after', current]]) {
                        phase = label;
                        const start = performance.now();
                        results.push(await resolve({ scope, session, models, prodhlomenaModel: daily }));
                        console.log('FINGERPRINT_SAMPLE', label, performance.now() - start);
                    }
                    assert.deepEqual(results[1], results[0]);
                }
            }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
        } finally { phase = ''; await session.endSession(); }
        console.log('REAL_SNAPSHOT_PARITY_PASS', JSON.stringify(counts));
    } finally { await c.close(); }
}
timing.run(main).catch(e => { console.error(e); process.exitCode = 1; });
