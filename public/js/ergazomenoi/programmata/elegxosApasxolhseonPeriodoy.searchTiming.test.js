'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
test('search timing separates request setup, first byte, transfer and remaining client work without equating spans to queries', () => {
    const source = fs.readFileSync(__dirname + '/elegxosApasxolhseonPeriodoy.js', 'utf8');
    const from = source.indexOf('function recordEmploymentSearchTiming('), to = source.indexOf('async function loadResults(', from);
    const sandbox = { URL, location: { href: 'http://localhost/' }, window: {}, console: { info() {}, warn(error) { throw error; } },
        performance: { now: () => 400, getEntriesByType: () => [{
            name: 'http://localhost/api/prodhlomena-oraria/review', initiatorType: 'fetch',
            startTime: 110, requestStart: 120, responseStart: 270, responseEnd: 300, duration: 190,
            domainLookupStart: 110, domainLookupEnd: 112, connectStart: 112, connectEnd: 117,
            decodedBodySize: 1024, serverTiming: [{ name: 'review_read', duration: 130, description: '' }]
        }] } };
    vm.runInNewContext(source.slice(from, to) + '\nrecordEmploymentSearchTiming(100, 1, 25, true);', sandbox);
    const report = sandbox.window.__payrollSearchTiming;
    assert.equal(report.elapsedMs, 300);
    assert.equal(report.domMs, 25);
    assert.equal(report.afterLastResponseMs, 100);
    assert.equal(report.reads[0].beforeRequestMs, 10);
    assert.equal(report.reads[0].dnsMs, 2);
    assert.equal(report.reads[0].connectionMs, 5);
    assert.equal(report.reads[0].timeToFirstByteMs, 150);
    assert.equal(report.reads[0].responseTransferMs, 30);
    assert.equal(report.mongoQueries, null);
    assert.equal(report.serverSpanCountsAreQueryCounts, false);
});
