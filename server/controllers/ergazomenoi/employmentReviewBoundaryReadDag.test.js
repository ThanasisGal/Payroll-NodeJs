 'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/erganhController.js', 'utf8');
const start = source.indexOf('            const loadReviewBoundaryContext =');
const end = source.indexOf('            const [rows, total, deviationContextRows]', start);
const joinStart = source.indexOf('            const boundaryPendingContext = await (earlyReviewBoundaryContext');
const joinEnd = source.indexOf(';', joinStart) + 1;
assert.ok(start > source.indexOf("await timeReviewRead(req, 'review_freshness'"));
assert.ok(joinStart > end);
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
const create = (withDates = true) => {
    const boundary = deferred(), daily = deferred(), events = [], calls = [];
    const req = { session: { marker: 'same-request' } };
    const first = new Date('2026-10-01'), last = new Date('2026-10-31T23:59:59.999Z');
    const context = { req, sessionTeam: 'T', companyId: 'C', ypokatasthma: '0000',
        requestedPeriodStart: withDates ? first : null, requestedPeriodEnd: withDates ? last : null,
        reviewPeriodStart: first, reviewPeriodEnd: last,
        timeReviewRead: (request, name, read) => { assert.equal(request, req); events.push(name); return read(); },
        readPresentationBoundaryContext: (request, options) => { assert.equal(request, req); calls.push(options); return boundary.promise; },
        daily: daily.promise, events };
    const run = vm.runInNewContext('(async () => { ' + source.slice(start,end) +
        "events.push('daily-start'); await daily; " + source.slice(joinStart,joinEnd) +
        " events.push('complete'); return boundaryPendingContext; })", context);
    return { run, boundary, daily, events, calls, first, last };
};
(async () => {
    const a = create(), loading = a.run();
    assert.deepEqual(a.events, ['review_boundary', 'daily-start']);
    assert.equal(a.calls.length, 1);
    assert.equal(a.calls[0].scope.period_start, a.first);
    assert.equal(a.calls[0].scope.period_end, a.last);
    assert.equal(a.calls[0].scope.team, 'T'); assert.equal(a.calls[0].scope.company_kod, 'C');
    let completed = false; loading.then(() => { completed = true; });
    a.daily.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(completed, false, 'final response must wait for boundary readiness');
    const expected = { deferredWeeks: [{ requirement_status: 'REQUIRED' }], decisions: [] };
    a.boundary.resolve(expected); assert.equal(await loading, expected);
    assert.equal(a.calls.length, 1, 'starting early must not duplicate a read');
    const fallback = create(false), fallbackLoading = fallback.run();
    assert.equal(fallback.calls.length, 0, 'missing dates keep the existing row-derived fallback');
    fallback.daily.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(fallback.calls.length, 1);
    fallback.boundary.resolve(expected); assert.equal(await fallbackLoading, expected);
    const failed = create(), failure = failed.run();
    failed.boundary.reject(new Error('boundary unavailable'));
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!failed.events.includes('complete'));
    failed.daily.resolve(); await assert.rejects(failure, /boundary unavailable/);
    console.log('Verified early independent boundary read, unchanged dates/scope, final barrier, fallback and error propagation');
})().catch(error => { console.error(error); process.exitCode = 1; });
