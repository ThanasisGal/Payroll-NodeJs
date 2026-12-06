'use strict';

// Temporary DEV telemetry. Never include request/document contents in records.
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');
const context = new AsyncLocalStorage();
const FLAG = 'PAYROLL_EMPLOYEE_SAVE_TIMING_ENABLED';
const enabled = () => process.env.NODE_ENV === 'development' && process.env[FLAG] === 'true';
const noop = () => {};
function start(stage) {
    const current = context.getStore();
    if (!current) return noop;
    const before = performance.now();
    let ended = false;
    return (count = 0) => {
        if (ended) return;
        ended = true;
        try {
            require('../logger').info('EMPLOYEE_SAVE_TIMING', {
                traceId: current.traceId, stage: current.phase + '.' + stage,
                durationMs: Number((performance.now() - before).toFixed(3)),
                count: Number.isSafeInteger(count) && count >= 0 ? count : 0
            });
        } catch { /* Diagnostic output must not change a save outcome. */ }
    };
}
function measure(stage, work, count = 0) {
    if (!context.getStore()) return work();
    const stop = start(stage);
    return (async () => { try { return await work(); } finally { stop(count); } })();
}
function stateNumber() {
    const current = context.getStore();
    return current ? ++current.states : 0;
}
function referenceCheck() {
    const current = context.getStore();
    if (current) current.references++;
}
const referenceCount = () => context.getStore()?.references || 0;
function middleware(req, res, next) {
    if (!enabled()) return next();
    const submitted = req.get('X-Employee-Save-Trace');
    const traceId = typeof submitted === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submitted)
        ? submitted : randomUUID();
    const current = { traceId, phase: req.body?.historyPreflight === true ? 'preflight' : 'save',
        states: 0, references: 0 };
    context.run(current, () => {
        res.set('X-Employee-Save-Trace', traceId);
        const stopHttp = start('server_http');
        let stopPost = noop;
        req.employeeSaveTiming = { postTransaction() { stopPost = start('post_transaction'); } };
        const finish = () => { stopPost(); stopHttp(current.references); };
        res.once('finish', finish);
        res.once('close', finish);
        next();
    });
}
module.exports = { FLAG, enabled, start, measure, stateNumber, referenceCheck, referenceCount, middleware };
