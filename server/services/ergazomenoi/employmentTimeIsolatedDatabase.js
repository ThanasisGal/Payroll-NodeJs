'use strict';

const { realpathSync } = require('node:fs');
const mongoose = require('mongoose');
const { setTimeout: delay } = require('node:timers/promises');

const verified = new WeakMap();
const databaseName = /^payroll_employment_time_test_[a-f0-9]{16}$/;
const directoryName = /^\/tmp\/payroll-employment-time-[A-Za-z0-9]+$/;
const replicaSet = 'payrollEmploymentTimeTest';

function assertTestConnection(connection) {
    if (!process.env.NODE_TEST_CONTEXT || connection?.readyState !== 1 || connection.host !== '127.0.0.1' ||
        connection.name !== connection.db?.databaseName || !databaseName.test(connection.name) ||
        mongoose.connections.some(other => other !== connection && other.readyState !== 0)) {
        throw Object.assign(new Error('EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION'), { code: 'EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION' });
    }
}

async function verifyEmploymentTimeTestDatabase({ connection, folder, pid, port }) {
    assertTestConnection(connection);
    const dbPath = realpathSync(folder);
    const host = `127.0.0.1:${port}`;
    const admin = connection.db.admin();
    const [options, status] = await Promise.all([
        admin.command({ getCmdLineOpts: 1 }), admin.command({ serverStatus: 1 })
    ]);
    if (!directoryName.test(dbPath) || connection.port !== port || !Number.isSafeInteger(pid) || status.pid !== pid ||
        options.parsed.net?.bindIp !== '127.0.0.1' || options.parsed.net.port !== port ||
        options.parsed.replication?.replSet !== replicaSet || options.parsed.storage?.dbPath !== dbPath)
        throw new Error('EMPLOYMENT_TIME_TEST_DATABASE_IDENTITY_MISMATCH');
    const deadline = Date.now() + 7000;
    let hello;
    do {
        hello = await admin.command({ hello: 1 });
        if (hello.isWritablePrimary || Date.now() >= deadline) break;
        await delay(100);
    } while (true);
    if (hello.setName !== replicaSet || hello.isWritablePrimary !== true ||
        hello.hosts?.length !== 1 || hello.hosts[0] !== host || hello.me !== host ||
        !Number.isFinite(hello.logicalSessionTimeoutMinutes) || hello.maxWireVersion < 7)
        throw new Error('EMPLOYMENT_TIME_TEST_REPLICA_NOT_PRIMARY');
    // Prove transaction support using a read before any business collection write.
    const session = await connection.startSession();
    try {
        session.startTransaction({ readConcern: { level: 'snapshot' } });
        await connection.db.collection('Prodhlomena_Oraria').findOne({ _id: '__isolation_probe__' }, { session });
        await session.abortTransaction();
    } finally { await session.endSession(); }
    const proof = Object.freeze({ connection, client: connection.getClient(), name: connection.name });
    verified.set(connection, proof);
    return proof;
}

function assertEmploymentTimeTestDatabase(proof, models = []) {
    const connection = proof?.connection;
    assertTestConnection(connection);
    if (verified.get(connection) !== proof || connection.getClient() !== proof.client ||
        connection.name !== proof.name || models.some(model => !model || model.db !== connection))
        throw new Error('EMPLOYMENT_TIME_TEST_DATABASE_NOT_VERIFIED');
    return connection;
}

module.exports = { verifyEmploymentTimeTestDatabase, assertEmploymentTimeTestDatabase, replicaSet };
