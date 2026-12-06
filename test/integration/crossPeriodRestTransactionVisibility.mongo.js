'use strict';
// New transaction-boundary counterexample only. No full calculation or fingerprint reruns.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const { preflightWeeklyRepoTransferApply } = require('../../server/services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyPreflightService');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
async function main() {
    const c = await mongoose.createConnection('mongodb://127.0.0.1:27187/payroll_cross_period_test?replicaSet=payrollCrossPeriodTest&directConnection=true',
        { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 1500, maxPoolSize: 3 }).asPromise();
    try {
        const hello = await c.db.admin().command({ hello: 1 });
        const opts = (await c.db.admin().command({ getCmdLineOpts: 1 })).parsed;
        assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, 27187); assert.equal(c.name, 'payroll_cross_period_test');
        assert.equal(hello.setName, 'payrollCrossPeriodTest'); assert.equal(hello.isWritablePrimary, true);
        assert.equal(opts.net.bindIp, '127.0.0.1'); assert.equal(opts.net.port, 27187);
        assert.equal(opts.storage.dbPath, path.join(os.homedir(), '.local/share/payroll-test-mongodb/db'));
        const log = fs.readFileSync('/tmp/payroll-rest-full-after.log', 'utf8');
        const summary = log.split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } }).find(v => v?.run);
        assert.equal(summary.results.PARTIAL_OPEN_WEEK, 'PASS');
        const prefix = 'isolated_' + summary.run + '_';
        const model = name => c.model(name, new mongoose.Schema({ _id: String },
            { strict: false, autoIndex: false, autoCreate: false, bufferCommands: false }), prefix + name);
        const decision = model('decision'), execution = model('transfer');
        const existing = await decision.findOne({}).lean(); assert.ok(existing);
        const probe = { ...existing, _id: new mongoose.Types.ObjectId().toString(), request_id: 'visibility-' + Date.now() };
        const session = await c.startSession();
        try {
            session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
            await decision.create([probe], { session, ordered: true });
            assert.ok(await decision.findById(probe._id).session(session).lean());
            // Exactly the production preflight, with its existing injected local models.
            await assert.rejects(preflightWeeklyRepoTransferApply({
                session: { userStatus: 'A', userId: existing.created_by_user_id, userName: existing.created_by_user_name,
                    userRole: existing.created_by_user_role, userTeam: existing.team, companyInUse: existing.company_kod },
                payload: { decision_id: probe._id, request_id: 'visibility-apply-' + Date.now() },
                decisionModel: decision, executionModel: execution
            }), error => error.code === 'REPO_TRANSFER_APPLY_DECISION_NOT_FOUND' || error.code === 'DECISION_NOT_FOUND');
            console.log('PASS: SAME_TRANSACTION_DECISION_VISIBLE; EXISTING_PREFLIGHT_CANNOT_SEE_IT');
        } finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
        assert.equal(await decision.findById(probe._id).lean(), null);
        console.log('PASS: ROLLBACK_LEFT_NO_PROBE_DECISION');
    } finally { await c.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
