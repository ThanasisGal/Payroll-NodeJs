'use strict';

// Opt-in diagnostics only. Never log query arguments, HTTP bodies, session/user
// identities, business errors, or result documents. No database writes/profiler.
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
const { randomUUID, randomBytes, createHmac } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TELEMETRY_PATH = '/api/prodhlomena-oraria/review/dev-performance';
const FRONTEND_FUNCTIONS = Object.freeze([
    'runHistoricalReconstruction', 'loadResults', 'loadEmploymentPeriodControl',
    'renderEmploymentPeriodControl', 'renderPolicyPreviewGroups',
    'renderEmploymentReviewReadWarnings', 'updateEmploymentReviewWorkflowPresentation',
    'renderWeeklyHrStage1', 'renderWeeklyHrStage2', 'renderWeeklyHrStage3',
    'fetchPolicyPreviewGrouping', 'fetchRepoTransferDecisionRecords',
    'loadWeeklyHrLeaveCategories', 'ensureReviewTableStructure',
    'transitionEmploymentPeriod', 'runEmploymentPeriodLifecycleAction',
    'calculateCorrectivePayroll', 'submitFinalWTODayilyA',
    'saveStage1DailyClassificationDrafts', 'completeWeeklyHrStage1BulkFromUi',
    'completeWeeklyHrStage1FromUi', 'classifySelectedStage1Days',
    'showDetailsModal', 'loadAuditHistory', 'restoreFromAudit',
    'exportExcel', 'openPdfPreview', 'refreshOrphanResolutionPreview'
]);
const OPERATIONS = new Set(['historical_reconstruction', 'review_action', 'initial_load']);
const METRICS = ['clickToReadyMs', 'activeClickToReadyMs', 'confirmToReadyMs',
    'modalOpenMs', 'humanWaitMs', 'frontendFunctionMs', 'renderFunctionMs',
    'longTaskMs', 'longTaskCount', 'paintWaitMs', 'totalFetchMs', 'fetchCount',
    'httpErrorCount', 'abortedCount', 'droppedRequests', 'droppedFunctions'];
const loopback = value => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(value);
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(Math.min(value, 1e12) * 1000) / 1000 : null;

function createDiagnostics({ env = process.env, writeLine = null } = {}) {
    const context = new AsyncLocalStorage();
    const secret = randomBytes(32);
    const clients = new WeakSet();
    const sources = new Set();
    const bootId = randomUUID();
    const savedActions = new Set();
    const logPath = path.resolve(__dirname, '../../logs/employment-review-performance/measurements.jsonl');
    let stream, logError = false, lines = 0;
    const enabled = () => env.NODE_ENV === 'development' &&
        env.PAYROLL_EMPLOYMENT_REVIEW_PERFORMANCE_ENABLED !== 'false';
    const fingerprint = value => createHmac('sha256', secret).update(stable(value)).digest('hex');
    function stable(value) {
        if (value === undefined) return 'undefined';
        if (value === null || typeof value !== 'object') return JSON.stringify(value);
        if (value instanceof Date || value._bsontype) return JSON.stringify(value);
        if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    }
    function emit(type, payload, confirmed = false) {
        if (!enabled()) return;
        try {
            const line = JSON.stringify({ schema: 1, type, at: new Date().toISOString(), ...payload });
            if (writeLine) writeLine(line);
            else if (confirmed) {
                fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
                const fd = fs.openSync(logPath, 'a', 0o600);
                try { fs.writeSync(fd, line + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
            } else {
                if (!stream) {
                    fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
                    stream = fs.createWriteStream(logPath, { flags: 'a', mode: 0o600 });
                    stream.on('error', () => { logError = true; });
                }
                if (stream.writableLength > 4 * 1024 * 1024) { logError = true; return; }
                stream.write(line + '\n');
            }
            lines++;
            return true;
        } catch { logError = true; return false; }
    }
    function measure(name, work) {
        const state = context.getStore();
        if (!state || !enabled()) return work();
        const started = performance.now();
        const finish = () => {
            try {
                if (!state.functions[name] && Object.keys(state.functions).length >= 160) {
                    state.droppedFunctions++; return;
                }
                const item = state.functions[name] ||= { calls: 0, totalMs: 0, maxMs: 0 };
                const duration = performance.now() - started;
                item.calls++; item.totalMs += duration; item.maxMs = Math.max(item.maxMs, duration);
            } catch { /* Diagnostics cannot change a business result. */ }
        };
        try {
            const value = work();
            if (value && typeof value.then === 'function') return value.then(
                result => { finish(); return result; }, error => { finish(); throw error; });
            finish(); return value;
        } catch (error) { finish(); throw error; }
    }
    function instrumentFunctions(object, prefix = '') {
        if (!enabled()) return object;
        // Model constructors and non-function dependencies retain their identity.
        return Object.fromEntries(Object.entries(object).map(([name, value]) => [name,
            typeof value === 'function' && !/Model$/.test(name)
                ? function (...args) { return measure(prefix + name, () => value.apply(this, args)); }
                : value]));
    }
    function instrumentController(controller) {
        if (!enabled()) return controller;
        for (const name of Object.getOwnPropertyNames(controller)) {
            if (['length', 'name', 'prototype'].includes(name) || name.startsWith('__')) continue;
            const value = controller[name];
            if (typeof value !== 'function') continue;
            controller[name] = function (...args) {
                return measure('controller.' + name, () => value.apply(this, args));
            };
        }
        return controller;
    }
    function eligible(req) {
        return enabled() && loopback(req.socket?.remoteAddress) && loopback(req.socket?.localAddress);
    }
    function middleware(req, res, next) {
        if (!eligible(req) || req.path === TELEMETRY_PATH || req.path.startsWith('/static/')) return next();
        const action = req.get('X-Payroll-Performance-Action');
        const selected = req.path.startsWith('/api/prodhlomena-oraria/review') ||
            req.path === '/ergazomenoi/programmata/calcApasxolhseisPeriodoy';
        if (!selected && !UUID.test(action || '')) return next();
        const suppliedRequest = req.get('X-Payroll-Performance-Request');
        const state = { actionId: UUID.test(action || '') ? action : null,
            requestId: UUID.test(suppliedRequest || '') ? suppliedRequest : randomUUID(),
            started: performance.now(), functions: {}, droppedFunctions: 0,
            mongoCount: 0, mongoMs: 0, repeatedReads: 0, writes: 0, pending: 0, seen: new Map() };
        res.setHeader('X-Payroll-Performance-Request', state.requestId);
        res.setHeader('X-Payroll-Performance-Boot', bootId);
        const writeHead = res.writeHead;
        res.writeHead = function (...args) {
            try {
                const ms = (performance.now() - state.started).toFixed(3);
                const previous = res.getHeader('Server-Timing');
                res.setHeader('Server-Timing', [previous, `dev_backend;dur=${ms}`].filter(Boolean).join(', '));
            } catch { /* Preserve HTTP behavior. */ }
            return writeHead.apply(this, args);
        };
        let reported = false;
        const report = aborted => {
            if (reported) return;
            reported = true;
            emit('backend_request', { actionId: state.actionId, requestId: state.requestId,
                method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(req.method) ? req.method : 'OTHER',
                // Express supplies a route TEMPLATE, never the incoming URL/query.
                route: typeof req.route?.path === 'string' ? req.route.path : '(unmatched)',
                status: res.statusCode, aborted, totalMs: number(performance.now() - state.started),
                mongoCount: state.mongoCount, mongoMs: number(state.mongoMs),
                repeatedReadCandidates: state.repeatedReads, writes: state.writes,
                pendingCommandsAtFinish: state.pending, droppedFunctions: state.droppedFunctions,
                functions: Object.fromEntries(Object.entries(state.functions).map(([name, item]) =>
                    [name, { calls: item.calls, totalMs: number(item.totalMs), maxMs: number(item.maxMs) }])),
                spansOverlap: true });
            state.seen.clear();
        };
        res.once('finish', () => report(false));
        res.once('close', () => report(!res.writableFinished));
        return context.run(state, next);
    }
    function attachMongoClient(client, source = 'application') {
        if (!enabled() || !client?.on || clients.has(client)) return;
        clients.add(client);
        sources.add(source);
        emit('mongo_monitor_attached', { source });
        const pending = new Map();
        const key = event => `${event.connectionId}|${event.requestId}`;
        const reads = new Set(['find', 'aggregate', 'count', 'distinct', 'getMore', 'listIndexes', 'listCollections']);
        const writes = new Set(['insert', 'update', 'delete', 'findAndModify', 'bulkWrite']);
        client.on('commandStarted', event => {
            try {
                const state = context.getStore();
                if (!state || pending.size >= 10000) return;
                const command = event.command;
                const semantic = Object.fromEntries(Object.entries(command).filter(([field]) =>
                    !['lsid', 'txnNumber', '$clusterTime', 'autocommit', 'startTransaction',
                        'maxTimeMS', 'comment'].includes(field)));
                const queryFingerprint = fingerprint(semantic);
                const transaction = command.txnNumber === undefined ? 'none' :
                    fingerprint({ lsid: command.lsid, txnNumber: command.txnNumber });
                const snapshotKey = `${source}|${queryFingerprint}|${transaction}|${state.writes}`;
                const repeatOf = reads.has(event.commandName) ? state.seen.get(snapshotKey) : undefined;
                if (reads.has(event.commandName) && state.seen.size < 10000) state.seen.set(snapshotKey, state.mongoCount);
                if (repeatOf !== undefined) state.repeatedReads++;
                if (writes.has(event.commandName)) state.writes++;
                const sequence = state.mongoCount++;
                state.pending++;
                pending.set(key(event), { state, started: performance.now(), sequence,
                    command: event.commandName, queryFingerprint, transaction, repeatOf,
                    collectionFingerprint: fingerprint(command[event.commandName] ?? 'database') });
            } catch { /* Never interfere with driver commands. */ }
        });
        const completed = (event, failed) => {
            try {
                const entry = pending.get(key(event));
                if (!entry) return;
                pending.delete(key(event));
                const ms = performance.now() - entry.started;
                entry.state.mongoMs += ms; entry.state.pending--;
                emit('mongo_command', { actionId: entry.state.actionId, requestId: entry.state.requestId,
                    source, sequence: entry.sequence, command: entry.command,
                    collectionFingerprint: entry.collectionFingerprint,
                    queryFingerprint: entry.queryFingerprint, transaction: entry.transaction,
                    repeatOf: entry.repeatOf ?? null, durationMs: number(ms), failed,
                    errorCode: failed && Number.isInteger(event.failure?.code) ? event.failure.code : null });
            } catch { /* No command text/errors/documents are persisted. */ }
        };
        client.on('commandSucceeded', event => completed(event, false));
        client.on('commandFailed', event => completed(event, true));
    }
    function telemetry(req, res) {
        if (!eligible(req)) return res.sendStatus(404);
        const body = req.body;
        if (!body || !UUID.test(body.actionId || '') || !OPERATIONS.has(body.operation)) return res.sendStatus(400);
        const metrics = Object.fromEntries(METRICS.map(key => [key, number(body.metrics?.[key])]));
        const functions = {};
        for (const name of FRONTEND_FUNCTIONS) {
            const entry = body.functions?.[name];
            if (entry) functions[name] = { calls: number(entry.calls), totalMs: number(entry.totalMs), maxMs: number(entry.maxMs) };
        }
        const requests = (Array.isArray(body.requests) ? body.requests : []).slice(0, 1000)
            .filter(entry => UUID.test(entry?.requestId || '')).map(entry => ({
                requestId: entry.requestId, method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(entry.method) ? entry.method : 'OTHER',
                status: number(entry.status), startMs: number(entry.startMs), durationMs: number(entry.durationMs),
                jsonMs: number(entry.jsonMs), backendMs: number(entry.backendMs), failed: entry.failed === true }));
        const saved = savedActions.has(body.actionId) || emit('frontend_action', { actionId: body.actionId, operation: body.operation,
            outcome: ['ready', 'cancelled', 'failed', 'interrupted', 'timeout'].includes(body.outcome) ? body.outcome : 'interrupted',
            metrics, functions, requests, spansOverlap: true }, true);
        if (!saved) return res.sendStatus(503);
        savedActions.add(body.actionId);
        if (savedActions.size > 5000) savedActions.delete(savedActions.values().next().value);
        res.setHeader('X-Payroll-Performance-Ack', body.actionId);
        console.info('[PayrollPerformance] Αποθηκεύτηκε', body.actionId, metrics.activeClickToReadyMs, 'ms');
        return res.sendStatus(204);
    }
    function health(req, res) {
        if (!eligible(req)) return res.sendStatus(404);
        emit('diagnostics_health', { enabled: true });
        return res.json({ enabled: true, version: 2, bootId, logHealthy: !logError,
            mongoMonitoring: sources.has('application') && sources.has('session'), lines,
            frontendFunctions: FRONTEND_FUNCTIONS });
    }
    async function flush() {
        if (!stream || stream.destroyed || logError) return;
        await new Promise(resolve => stream.write('', resolve));
    }
    if (enabled() && !writeLine) {
        // Recover acknowledgements after nodemon: a retried browser outbox must
        // not become a second measurement. Read only a bounded tail of our log.
        try {
            const fd = fs.openSync(logPath, 'r');
            try {
                const size = fs.fstatSync(fd).size, length = Math.min(size, 8 * 1024 * 1024);
                const buffer = Buffer.alloc(length); fs.readSync(fd, buffer, 0, length, size - length);
                for (const line of buffer.toString().split('\n')) {
                    try { const record = JSON.parse(line);
                        if (record.type === 'frontend_action' && UUID.test(record.actionId || '')) savedActions.add(record.actionId);
                    } catch {}
                }
                while (savedActions.size > 5000) savedActions.delete(savedActions.values().next().value);
            } finally { fs.closeSync(fd); }
        } catch { /* A new diagnostics log has no acknowledged actions. */ }
        emit('diagnostics_boot', { bootId, pid: process.pid, version: 2 });
    }
    return { enabled, eligible, middleware, measure, instrumentFunctions, instrumentController, flush,
        attachMongoClient, telemetry, health, emit, logPath,
        mongoOptions: () => enabled() ? { monitorCommands: true } : {} };
}
const diagnostics = createDiagnostics();
module.exports = Object.assign(diagnostics, { createDiagnostics, FRONTEND_FUNCTIONS, TELEMETRY_PATH });
