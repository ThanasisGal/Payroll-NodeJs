 'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const mongoose = require('mongoose');
const { BoundedMemoryCache } = require('../../utils/boundedMemoryCache');
const source = fs.readFileSync(__dirname + '/erganhController.js', 'utf8');
const start = source.indexOf('async function readPresentationBoundaryContext(');
const end = source.indexOf('async function assertActiveEmploymentReviewPeriodReadable(', start);
let reads = 0;
const id = new mongoose.Types.ObjectId();
const context = { deferredWeeks: [], decisions: [], employees: [{ _id: id }], dailyResults: [{ hmeromhnia: new Date('2026-10-01') }] };
const read = vm.runInNewContext('(' + source.slice(start, end).trim() + ')', {
    require: () => ({ BoundedMemoryCache }), process, mongoose,
    loadWtoDailyDeferredBoundaryContext: async () => { reads++; return context; }
});
const request = () => ({ method: 'GET', path: '/api/prodhlomena-oraria/review', session: { userId: 'test', userRole: 'HR' } });
const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000', period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
(async () => {
    const req = request();
    const [a, b] = await Promise.all([read(req, { scope }), read(req, { scope })]);
    assert.equal(reads, 1);
    assert.deepEqual(a, context); assert.deepEqual(b, context);
    a.employees[0]._id = null;
    assert.equal(String((await read(req, { scope })).employees[0]._id), String(id));
    await read(req, { scope: { ...scope, company_kod: 'OTHER' } }); assert.equal(reads, 2);
    await read(req, { scope: { ...scope, period_end: new Date('2026-10-31T23:59:59Z') } }); assert.equal(reads, 3);
    await read(request(), { scope }); assert.equal(reads, 4);
    await read({ ...req, method: 'POST' }, { scope }); assert.equal(reads, 5);
    await read(req, { scope, frozenSnapshot: {} }); assert.equal(reads, 6);
    console.log('Verified boundary reuse, timestamp/company/request isolation, BSON identity, immutable copies and write/frozen bypass');
})().catch(error => { console.error(error); process.exitCode = 1; });
