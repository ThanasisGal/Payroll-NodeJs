'use strict';
// Explicit local-only runner: node this-file --mongod=/absolute/path/to/mongod
// Own disposable replica set; no dotenv, application bootstrap or external URI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { settleCorrectiveWeeklyDifference: settle } = require('../../server/services/ergazomenoi/apasxoliseisCorrectiveWeeklySettlementService');
const { canonicalize } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const Ledger = require('../../server/models/apasxoliseisCorrectiveWeeklySettlement');
const Case = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
const Audit = require('../../server/models/apasxoliseisPeriodLifecycleAudit');
const sha = value => crypto.createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
const binary = process.argv.find(arg => arg.startsWith('--mongod='))?.slice(9);
test('isolated MongoDB: unique claims, concurrent transactions, signed differences and rollback', { skip: !binary, timeout: 45000 }, async t => {
    assert.ok(path.isAbsolute(binary));
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'issue15-settlement-'));
    const port = 27291, replica = 'issue15DevTest';
    const child = spawn(binary, ['--bind_ip', '127.0.0.1', '--port', String(port), '--dbpath', directory,
        '--replSet', replica, '--nounixsocket', '--logpath', path.join(directory, 'mongod.log')], { stdio: 'ignore' });
    let connection;
    t.after(async () => { if (connection) await connection.close(); child.kill('SIGTERM');
        if (child.exitCode === null) await new Promise(resolve => child.once('exit', resolve)); });
    let client;
    for (let attempt = 0; attempt < 30; attempt++) {
        try { client = await new mongoose.mongo.MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`,
            { serverSelectionTimeoutMS: 150, connectTimeoutMS: 150 }).connect(); break; }
        catch (error) { if (child.exitCode !== null || attempt === 29) throw error; await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    try {
        // Verify ownership before the first mutation, even if the chosen port
        // was already occupied. Never initialize an unrelated local server.
        const options = (await client.db('admin').command({ getCmdLineOpts: 1 })).parsed;
        assert.equal(options.storage.dbPath, directory); assert.equal(options.net.port, port);
        assert.equal(options.net.bindIp, '127.0.0.1'); assert.equal(options.replication.replSet, replica);
        await client.db('admin').command({ replSetInitiate: { _id: replica, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    }
    finally { await client.close(); }
    connection = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/issue15_disposable?replicaSet=${replica}&directConnection=true`,
        { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000 }).asPromise();
    for (let attempt = 0; ; attempt++) {
        const hello = await connection.db.admin().command({ hello: 1 });
        if (hello.isWritablePrimary) break;
        assert.ok(attempt < 100, 'Disposable replica set did not elect a primary');
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    const m = { ledger: connection.model('Ledger', Ledger.schema), cases: connection.model('Case', Case.schema),
        audit: connection.model('Audit', Audit.schema),
        target: connection.model('SyntheticPosting', new mongoose.Schema({ _id: String, amount: Number }, { autoIndex: false, autoCreate: false })),
        frozen: connection.model('SyntheticFrozen', new mongoose.Schema({ value: mongoose.Schema.Types.Mixed }, { autoIndex: false, autoCreate: false })) };
    for (const model of Object.values(m)) await model.createCollection();
    const sourceScope = { team: 'THA', company_kod: '610000000000000000000001', ypokatasthma: '0000', period_start: '2026-11-01', period_end: '2026-11-30' };
    const targetScope = { ...sourceScope, period_start: '2026-12-01', period_end: '2026-12-31' }, settlementId = 'a'.repeat(64);
    const original = { daily_results: [{ hmeromhnia: '2026-11-30', cards_apo_ora_01: '09:00', is_locked: true }] };
    const frozen = await m.frozen.create({ value: original });
    const plan = { amount: 12.5, authoritativeRevision: 1, evidenceFingerprint: 'c'.repeat(64), dailyBaseAdjustment: 0,
        weeklyAnalysis: { complete: true, status: 'READY', weekStart: '2026-11-30', weekEnd: '2026-12-06' },
        weekRows: Array.from({ length: 7 }, (_, index) => ({ ...sourceScope, kodikos: '0001', hmeromhnia: new Date(Date.UTC(2026, 10, 30 + index)) })) };
    let failAudit = false;
    const input = { session: { userRole: 'HR', userId: '630000000000000000000001' }, sourceScope, targetScope, settlementId,
        reason: 'Απομονωμένη συνθετική δοκιμή', now: new Date('2026-12-07'), correctiveModel: m.cases, settlementModel: m.ledger,
        auditModel: { async create(docs, options) { await m.audit.create(docs, options); if (failAudit) throw Error('SYNTHETIC_AUDIT_FAILED'); } },
        transactionRunner: async work => { const session = await connection.startSession();
            try { let result; await session.withTransaction(async () => { result = await work(session); },
                { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }); return result; } finally { await session.endSession(); } },
        buildAuthoritativeSettlement: async () => structuredClone(plan),
        resolveSettlementIdentity: async ({ sourceCase }) => ({ verified: true, team: 'THA', company_id: sourceScope.company_kod,
            employee_kodikos: '0001', ypokatasthma: '0000', employee_id: '620000000000000000000001',
            branch_id: '640000000000000000000001', employment_relation_id: '660000000000000000000001',
            baseline_snapshot_reference: sourceCase.baseline_snapshot_reference, baseline_fingerprint: sourceCase.baseline_fingerprint }),
        loadPreviouslySettled: async ({ identity }) => ({ verified: true, identity_fingerprint: sha(identity), amount_minor: 0,
            reference: 'synthetic-proven-zero', evidence_fingerprint: 'f'.repeat(64) }),
        applyTargetSettlement: async ({ plan: adjustment, idempotencyKey, session }) => {
            await m.target.create([{ _id: idempotencyKey, amount: adjustment.amount }], { session }); return { reference: idempotencyKey }; } };
    async function addCase(caseId) {
        await m.cases.collection.insertOne({ ...sourceScope, period_start: new Date(sourceScope.period_start), period_end: new Date(sourceScope.period_end),
            case_id: caseId, status: 'CLOSED', result_version: 1, baseline_snapshot_reference: frozen._id, baseline_fingerprint: sha(original),
            corrected_result_fingerprint: 'b'.repeat(64), corrected_context: {}, corrected_result: { weekly_settlements: [{ settlement_id: settlementId,
                employee_kodikos: '0001', week_start: '2026-11-30', week_end: '2026-12-06', target_period_start: '2026-12-01', amount: null }] } });
        return { ...input, sourceCaseId: caseId, requestId: caseId };
    }
    async function approve(command) { const preview = await settle({ ...command, previewOnly: true });
        return settle({ ...command, confirmed: true, previewFingerprint: preview.preview_fingerprint }); }
    await t.test('concurrent first claims: 12.50 + 0 and same-case replay', async () => {
        const first = await addCase('first'), second = await addCase('second');
        const commands = [first, second];
        const previews = await Promise.all(commands.map(command => settle({ ...command, previewOnly: true })));
        const results = await Promise.allSettled(commands.map((command, i) => settle({ ...command, confirmed: true, previewFingerprint: previews[i].preview_fingerprint })));
        const winner = results.findIndex(result => result.status === 'fulfilled');
        assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
        assert.equal(results[winner].value.receipt.amount, 12.5);
        assert.equal((await approve(commands[1 - winner])).receipt.amount, 0);
        assert.equal((await settle(commands[winner])).idempotent, true); assert.equal(await m.target.countDocuments(), 1);
    });
    await t.test('actual unique _id constraint rejects a duplicate ledger', async () => {
        const row = await m.ledger.findOne().lean(); await assert.rejects(m.ledger.create(row), { code: 11000 });
    });
    await t.test('later increases and decreases post +2.50 and -5.00', async () => {
        plan.amount = 15; plan.authoritativeRevision = 2; plan.evidenceFingerprint = '1'.repeat(64);
        assert.equal((await approve(await addCase('increase'))).receipt.amount, 2.5);
        plan.amount = 10; plan.authoritativeRevision = 3; plan.evidenceFingerprint = '2'.repeat(64);
        assert.equal((await approve(await addCase('decrease'))).receipt.amount, -5);
    });
    await t.test('real concurrent transactions: one winner; loser re-previews zero', async () => {
        plan.amount = 17; plan.authoritativeRevision = 4; plan.evidenceFingerprint = '3'.repeat(64);
        const commands = await Promise.all(['parallel-a', 'parallel-b'].map(addCase));
        const previews = await Promise.all(commands.map(command => settle({ ...command, previewOnly: true })));
        const results = await Promise.allSettled(commands.map((command, i) => settle({ ...command, confirmed: true, previewFingerprint: previews[i].preview_fingerprint })));
        assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
        const loser = results.findIndex(result => result.status === 'rejected');
        assert.ok(['CORRECTIVE_WEEKLY_SETTLEMENT_CONFLICT', 'CORRECTIVE_WEEKLY_SETTLEMENT_APPROVAL_REQUIRED'].includes(results[loser].reason.code));
        assert.equal((await approve(commands[loser])).receipt.amount, 0);
        assert.equal((await m.target.find().lean()).reduce((sum, row) => sum + row.amount, 0), 17);
    });
    await t.test('audit failure rolls back ledger, posting and case receipt atomically', async () => {
        plan.amount = 20; plan.authoritativeRevision = 5; plan.evidenceFingerprint = '4'.repeat(64);
        const command = await addCase('rollback');
        const before = sha({ ledger: await m.ledger.find().lean(), postings: await m.target.find().lean(), audit: await m.audit.find().lean(), cases: await m.cases.find().lean() });
        failAudit = true; await assert.rejects(approve(command), /SYNTHETIC_AUDIT_FAILED/); failAudit = false;
        assert.equal(sha({ ledger: await m.ledger.find().lean(), postings: await m.target.find().lean(), audit: await m.audit.find().lean(), cases: await m.cases.find().lean() }), before);
    });
    await t.test('original frozen and pending null remain unchanged', async () => {
        assert.equal(sha((await m.frozen.findById(frozen._id).lean()).value), sha(original));
        for (const row of await m.cases.find().lean()) assert.equal(row.corrected_result.weekly_settlements[0].amount, null);
    });
});
