'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createDiagnostics, TELEMETRY_PATH } = require('./employmentReviewPerformance');

const env = { NODE_ENV: 'development', PAYROLL_EMPLOYMENT_REVIEW_PERFORMANCE_ENABLED: 'true' };
function fixture(settings = env) {
    const lines = [];
    return { lines, d: createDiagnostics({ env: settings, writeLine: line => lines.push(JSON.parse(line)) }) };
}
function request(actionId = randomUUID(), pathname = '/api/prodhlomena-oraria/review') {
    const headers = { 'X-Payroll-Performance-Action': actionId, 'X-Payroll-Performance-Request': randomUUID() };
    return { path: pathname, method: 'GET', route: { path: '/api/prodhlomena-oraria/review' },
        socket: { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' }, get: name => headers[name], headers };
}
function response() {
    const res = new EventEmitter(); res.headers = {}; res.statusCode = 200;
    res.setHeader = (key, value) => { res.headers[key] = value; };
    res.getHeader = key => res.headers[key];
    res.writeHead = () => res;
    res.sendStatus = status => { res.statusCode = status; return res; };
    res.json = value => { res.body = value; return res; };
    return res;
}
test('production, explicit opt-out and remote clients do not activate diagnostics', () => {
    for (const settings of [{ ...env, NODE_ENV: 'production' }, { ...env, PAYROLL_EMPLOYMENT_REVIEW_PERFORMANCE_ENABLED: 'false' }]) {
        const { d, lines } = fixture(settings); let called = false;
        const value = { work() { return this; } };
        assert.deepEqual(d.mongoOptions(), {});
        assert.equal(d.instrumentFunctions(value), value);
        d.middleware(request(), response(), () => { called = true; });
        assert.equal(called, true); assert.equal(lines.length, 0);
    }
    const { d, lines } = fixture(); const req = request(); req.socket.remoteAddress = '192.0.2.1';
    const res = response(); d.middleware(req, res, () => {});
    assert.deepEqual(res.headers, {}); assert.equal(lines.length, 0);
    assert.equal(fixture({ NODE_ENV: 'development' }).d.enabled(), true);
});
test('functions preserve receiver, synchronous returns, async results and rejection identity', async () => {
    const { d, lines } = fixture(); const req = request(), res = response();
    const error = new Error('PERSONAL_ERROR_DO_NOT_LOG');
    await d.middleware(req, res, async () => {
        const object = d.instrumentFunctions({ value: 7, sync() { return this.value; },
            async asyncWork() { return 11; }, async reject() { throw error; } });
        assert.equal(object.sync(), 7); assert.equal(await object.asyncWork(), 11);
        await assert.rejects(object.reject(), candidate => candidate === error);
        res.writeHead(); res.emit('finish'); res.emit('close');
    });
    const record = lines.find(line => line.type === 'backend_request');
    assert.equal(record.functions.sync.calls, 1); assert.equal(record.functions.asyncWork.calls, 1);
    assert.equal(record.functions.reject.calls, 1); assert.equal(lines.length, 1);
    assert.match(res.headers['Server-Timing'], /dev_backend;dur=/);
    assert.ok(!JSON.stringify(lines).includes(error.message));
});
test('Mongo counts, failures, duplicate candidates, write epochs and concurrent requests stay correlated', async () => {
    const { d, lines } = fixture(), client = new EventEmitter(); d.attachMongoClient(client);
    d.attachMongoClient(client); // Exactly one listener set.
    let sequence = 0;
    const command = async (name, body, failed = false) => {
        const event = { connectionId: 'private-host', requestId: sequence++, commandName: name, command: body };
        client.emit('commandStarted', event);
        await new Promise(resolve => setTimeout(resolve, 2));
        client.emit(failed ? 'commandFailed' : 'commandSucceeded', { ...event, failure: { code: 91, message: 'SECRET_FAILURE' } });
    };
    const actionIds = [randomUUID(), randomUUID()];
    await Promise.all(actionIds.map(async actionId => {
        const req = request(actionId), res = response();
        await d.middleware(req, res, async () => {
            const body = { find: 'Private_Collection', filter: { employee: 'PRIVATE_PERSON', amount: 98765 }, $db: 'test' };
            await command('find', body); await command('find', body);
            await command('update', { update: 'Private_Collection', updates: [{ q: {}, u: { $set: { employee: 'PRIVATE_PERSON' } } }] });
            await command('find', body, true); res.emit('finish');
        });
    }));
    for (const actionId of actionIds) {
        const record = lines.find(line => line.type === 'backend_request' && line.actionId === actionId);
        assert.equal(record.mongoCount, 4); assert.equal(record.repeatedReadCandidates, 1);
        assert.equal(record.writes, 1); assert.equal(record.pendingCommandsAtFinish, 0);
        const queries = lines.filter(line => line.type === 'mongo_command' && line.actionId === actionId);
        assert.equal(queries.length, 4); assert.equal(queries[1].repeatOf, 0);
        assert.equal(queries[3].repeatOf, null); assert.equal(queries[3].failed, true);
        assert.equal(queries[0].queryFingerprint, queries[1].queryFingerprint);
    }
    const text = JSON.stringify(lines);
    for (const secret of ['PRIVATE_PERSON', 'Private_Collection', '98765', 'SECRET_FAILURE', 'private-host']) assert.ok(!text.includes(secret));
});
test('telemetry schema rejects PII and unknown fields and does not recursively trace itself', () => {
    const { d, lines } = fixture(), req = request(randomUUID(), TELEMETRY_PATH), res = response();
    req.body = { actionId: randomUUID(), operation: 'historical_reconstruction', outcome: 'ready',
        employeeName: 'PRIVATE_NAME', metrics: { clickToReadyMs: 42, employeeName: 'PRIVATE_NAME' },
        functions: { loadResults: { calls: 1, totalMs: 3, maxMs: 3, employeeName: 'PRIVATE_NAME' }, PRIVATE_NAME: {} },
        requests: [{ requestId: randomUUID(), method: 'POST', status: 200, durationMs: 3,
            url: '/private/PRIVATE_NAME', body: 'PRIVATE_NAME' }] };
    d.middleware(req, res, () => d.telemetry(req, res));
    assert.equal(res.statusCode, 204); assert.equal(lines.length, 1);
    assert.equal(lines[0].metrics.clickToReadyMs, 42);
    assert.ok(!JSON.stringify(lines).includes('PRIVATE_NAME'));
});
test('diagnostic output failure never changes a business result', async () => {
    const d = createDiagnostics({ env, writeLine() { throw Error('disk unavailable'); } });
    const req = request(), res = response();
    assert.equal(await d.middleware(req, res, async () => {
        const result = await d.measure('successfulBusinessWork', async () => 123);
        res.emit('finish'); return result;
    }), 123);
});
test('measurement acknowledgement is idempotent and withheld if persistence fails', () => {
    const { d, lines } = fixture(); const req = request();
    req.body = { actionId: randomUUID(), operation: 'review_action', outcome: 'ready', metrics: {} };
    const first = response(), retry = response();
    d.telemetry(req, first); d.telemetry(req, retry);
    assert.equal(first.statusCode, 204); assert.equal(retry.statusCode, 204);
    assert.equal(first.headers['X-Payroll-Performance-Ack'], req.body.actionId);
    assert.equal(lines.length, 1);
    const failed = createDiagnostics({ env, writeLine() { throw Error('unavailable'); } });
    const unavailable = response(); failed.telemetry(req, unavailable);
    assert.equal(unavailable.statusCode, 503);
    assert.equal(unavailable.headers['X-Payroll-Performance-Ack'], undefined);
});
