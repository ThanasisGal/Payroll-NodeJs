'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { BoundedMemoryCache } = require('../../utils/boundedMemoryCache');
const mongoose = require('mongoose');
const frozenId = new mongoose.Types.ObjectId();
const source = fs.readFileSync(__dirname + '/erganhController.js', 'utf8');
const start = source.indexOf('async function readPresentationPeriodControl(');
const end = source.indexOf('// Only live, unfiltered boundary contexts', start);
let calls = 0;
const read = vm.runInNewContext('(' + source.slice(start, end).trim() + ')', {
 require: () => ({ BoundedMemoryCache }), process, performance, mongoose,
 dateKeyUtc: value => String(value).slice(0, 10),
 getPeriodControl: async options => { calls++; return { scope: options.scope, stale: true, can_submit: false, frozen_snapshot_id: frozenId }; }
});
(async () => {
 const req = () => ({ method: 'GET', path: '/api/prodhlomena-oraria/review', session: { userId: 'actual-scope-test', userRole: 'HR', userStatus: 'A' } });
 const options = { scope: { team: 'THA', company_kod: '0004', ypokatasthma: '0000', period_start: '2026-10-01', period_end: '2026-10-31' } };
 const request = req();
 const [a,b] = await Promise.all([read(request, options),read(request, options)]);
 assert.equal(request.__periodReadCounters.misses, 2);
 assert.equal(request.__periodReadCounters.coalesced, 1, 'two misses can represent one shared MongoDB load');
 assert.equal(calls, 1); assert.equal(a.stale, true); assert.equal(b.can_submit, false);
 const cached = await read(request, options);
 assert.deepEqual(cached, a); assert.equal(calls, 1);
 for (const state of [a, b, cached]) {
  assert.ok(state.frozen_snapshot_id instanceof mongoose.Types.ObjectId);
  assert.equal(state.frozen_snapshot_id.toHexString(), frozenId.toHexString());
 }
 await read(req(), options); assert.equal(calls, 2, 'a new HTTP request always rereads MongoDB');
 await read(request, { scope: { ...options.scope, team: 'OTHER' } }); assert.equal(calls, 3);
 const write = { ...req(), method: 'POST' }; await read(write,options); await read(write,options); assert.equal(calls,5);
 const other = { ...req(), path: '/api/unrelated' }; await read(other,options); await read(other,options); assert.equal(calls,7);
 const old = process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED;
 try { process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED='false'; await read(request,options); await read(request,options); assert.equal(calls,9); }
 finally { if(old===undefined)delete process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED;else process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED=old; }
 const ui=fs.readFileSync(__dirname+'/../../../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const search=ui.slice(ui.indexOf('async function loadResults('),ui.indexOf('\nfunction pairNo(',ui.indexOf('async function loadResults(')));
 assert.ok(!search.includes('fetchScenarioClassifications('));
 assert.ok(ui.includes("getElementById('loadReviewScenarioButton')?.addEventListener('click'"));
 assert.ok(source.includes('await assertErganiScopeCurrent(ProdhlomenaOrariaModel, filter);'));
 console.log('PASS synthetic request reuse, scope isolation, fresh new requests, mutation bypass, disabled mode, explicit scenario loading and retained freshness guard');
})().catch(error=>{console.error(error);process.exitCode=1;});
