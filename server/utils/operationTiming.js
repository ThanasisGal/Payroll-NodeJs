'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
const context = new AsyncLocalStorage();
function measure(name, work) {
    return require('./employmentReviewPerformance').measure('phase.' + name,
        () => measureExisting(name, work));
}
function measureExisting(name, work) {
    const state = context.getStore();
    if (!state) return work();
    const started = performance.now();
    const finish = () => {
        const phase = state.phases[name] ||= { calls: 0, milliseconds: 0 };
        phase.calls++;
        phase.milliseconds += performance.now() - started;
    };
    try {
        const value = work();
        if (value && typeof value.then === 'function') return value.finally(finish);
        finish();
        return value;
    } catch (error) { finish(); throw error; }
}
function run(work) {
    const state = { started: performance.now(), phases: {} };
    return context.run(state, async () => {
        try { return await work(); }
        finally {
            try {
                console.info('[crossPeriodRestTiming]', JSON.stringify({
                    elapsedMs: performance.now() - state.started, phases: state.phases
                }));
            } catch { /* Diagnostics must never alter a business outcome. */ }
        }
    });
}
module.exports = { measure, run };
