'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
const context = new AsyncLocalStorage();
const installed = new WeakSet();

// Measure existing driver reads, including raw history-audit reads and index
// checks. No query/filter/document values, connection changes or extra reads.
// Cursor duration includes pool wait, network, server work and BSON decoding;
// it is not a MongoDB execution-time or wire-command count (getMore may occur).
function install(Collection) {
    if (installed.has(Collection)) return;
    installed.add(Collection);
    for (const method of ['find', 'findOne', 'aggregate', 'countDocuments', 'distinct', 'listIndexes', 'indexes']) {
        const original = Collection.prototype[method];
        if (typeof original !== 'function') continue;
        Collection.prototype[method] = function (...args) {
            const state = context.getStore();
            if (!state) return original.apply(this, args);
            const started = performance.now();
            const key = `${this.collectionName}.${method}`;
            const summary = state.reads[key] ||= { calls: 0, milliseconds: 0, errors: 0 };
            summary.calls++;
            state.active++;
            state.peakConcurrent = Math.max(state.peakConcurrent, state.active);
            let finished = false;
            const finish = failed => {
                if (finished) return;
                finished = true;
                const ended = performance.now();
                summary.milliseconds += ended - started;
                if (failed) summary.errors++;
                state.active--;
                if (state.timeline.length < 256) state.timeline.push({ operation: key,
                    startMs: started - state.started, endMs: ended - state.started, failed });
            };
            try {
                // Driver helpers may call another public method internally
                // (indexes -> listIndexes, findOne -> find). Count once.
                const result = context.run(null, () => original.apply(this, args));
                if (['find', 'aggregate', 'listIndexes'].includes(method) && typeof result?.toArray === 'function') {
                    const toArray = result.toArray;
                    result.toArray = function (...values) {
                        try { return Promise.resolve(toArray.apply(this, values))
                            .then(value => { finish(false); return value; }, error => { finish(true); throw error; }); }
                        catch (error) { finish(true); throw error; }
                    };
                    return result;
                }
                return Promise.resolve(result).then(value => { finish(false); return value; },
                    error => { finish(true); throw error; });
            } catch (error) { finish(true); throw error; }
        };
    }
}

function middleware(req, res, next) {
    if (process.env.NODE_ENV === 'production' || req.method !== 'GET') return next();
    install(require('mongoose').mongo.Collection);
    const state = { started: performance.now(), reads: {}, timeline: [], active: 0, peakConcurrent: 0 };
    res.once('finish', () => {
        try {
            const spans = state.timeline.slice().sort((a, b) => a.startMs - b.startMs);
            let until = 0, occupied = 0;
            for (const span of spans) {
                occupied += Math.max(0, span.endMs - Math.max(until, span.startMs));
                until = Math.max(until, span.endMs);
            }
            console.info('[employmentReviewReadTiming]', JSON.stringify({
                endpoint: req.route?.path || req.path, elapsedMs: performance.now() - state.started,
                driverReadOperations: Object.values(state.reads).reduce((sum, read) => sum + read.calls, 0),
                wireCommandsMeasured: false, cursorReadUnionMs: occupied,
                timelineTruncated: Object.values(state.reads).reduce((sum, read) => sum + read.calls, 0) > 256,
                unfinishedReads: state.active, peakConcurrentReads: state.peakConcurrent,
                reads: state.reads, timeline: spans
            }));
        } catch { /* Diagnostics cannot change the response. */ }
    });
    return context.run(state, next);
}
module.exports = { middleware, install };
