 'use strict';
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { batchBoundaryReadModel } = require('./deferredBoundaryRequestReadBatchService');
const schema = new mongoose.Schema({ team: String, employee_id: mongoose.Schema.Types.ObjectId,
    day: Date, hours: Number, secret: { type: String, select: false } });
const Model = mongoose.model('BoundaryReadBatchFixture', schema);
const a = new mongoose.Types.ObjectId(), b = new mongoose.Types.ObjectId();
const documents = [
    { _id: new mongoose.Types.ObjectId(), team: 'T', employee_id: a, day: new Date('2026-10-02'), hours: 2, secret: 'private' },
    { _id: new mongoose.Types.ObjectId(), team: 'T', employee_id: a, day: new Date('2026-10-01'), hours: 3, secret: 'private' },
    { _id: new mongoose.Types.ObjectId(), team: 'OTHER', employee_id: b, day: new Date('2026-10-01'), hours: 9 }
];
let calls = 0;
const matches = (row, filter) => Object.entries(filter).every(([key, value]) => key === '$or'
    ? value.some(part => matches(row, part)) : String(row[key]) === String(value));
function execute(rows, stages) {
    for (const stage of stages) {
        if (stage.$match) rows = rows.filter(row => matches(row, stage.$match));
        if (stage.$sort) rows = [...rows].sort((a,b) => {
            for (const [key, direction] of Object.entries(stage.$sort)) {
                if (a[key] < b[key]) return -direction; if (a[key] > b[key]) return direction;
            } return 0;
        });
        if (stage.$limit) rows = rows.slice(0, stage.$limit);
        if (stage.$project) rows = rows.map(row => {
            const project = stage.$project, included = Object.keys(project).filter(key => project[key]);
            if (included.length) return Object.fromEntries(Object.entries(row).filter(([key]) => included.includes(key) || key === '_id' && project._id !== 0));
            return Object.fromEntries(Object.entries(row).filter(([key]) => project[key] !== 0));
        });
    } return rows;
}
Model.aggregate = async pipeline => {
    calls++;
    const rows = execute(documents, [pipeline[0]]);
    return [Object.fromEntries(Object.entries(pipeline[1].$facet).map(([key, stages]) => [key, execute(rows, stages)]))];
};
(async () => {
    const batched = batchBoundaryReadModel(Model);
    const read = () => batched.find({ team: 'T', employee_id: String(a) }).select('hours day').sort({ day: 1 }).lean();
    const [first, duplicate, other] = await Promise.all([read(), read(), batched.findOne({ team: 'OTHER', employee_id: b }).lean()]);
    assert.equal(calls, 1, 'distinct reads use one aggregate, duplicate facet is omitted');
    assert.deepEqual(first, [documents[1], documents[0]].map(({ _id, hours, day }) => ({ _id, day, hours })));
    assert.deepEqual(duplicate, first);
    assert.equal(other.hours, 9); assert.equal(other.secret, undefined);
    assert.ok(first.every(row => row.secret === undefined));
    console.log('Verified batch query casting, exact projection/order, duplicate removal and company isolation');

    // Same-source submission lookups use this same findOne adapter: one
    // predicate per source period, although every employee must be assessed.
    // Exercise genuine Mongoose query casting/projection with a synthetic
    // collection driver; never connect to a real database.
    let directReads = 0;
    Model.collection.findOne = async (filter, options) => {
        directReads++;
        return execute(documents, [{ $match: filter }, { $limit: 1 },
            ...(options?.projection ? [{ $project: options.projection }] : [])])[0] || null;
    };
    const scaling = [];
    for (const employees of [1, 100, 1000]) {
        directReads = 0;
        const predicate = { team: 'T', employee_id: String(a) };
        const expected = await Promise.all(Array.from({ length: employees }, () => Model.findOne(predicate).lean()));
        assert.equal(directReads, employees);
        const previousCalls = calls;
        const requestModel = batchBoundaryReadModel(Model);
        const actual = await Promise.all(Array.from({ length: employees }, () => requestModel.findOne(predicate).lean()));
        assert.deepEqual(actual, expected);
        assert.equal(calls - previousCalls, 1);
        // A separate request gets a new adapter and must read again.
        const fresh = batchBoundaryReadModel(Model);
        await fresh.findOne(predicate).lean();
        assert.equal(calls - previousCalls, 2);
        scaling.push({ employees, beforeModelReads: employees, afterAggregateReads: 1 });
    }
    const loader = require('node:fs').readFileSync(__dirname + '/wtoDailyDeferredBoundaryContextService.js','utf8');
    assert.match(loader, /submissionModel: source\.ErgazomenoiErganhModel/);
    console.log(JSON.stringify({ syntheticModelScaling: scaling, identicalResults: true, freshRequestRereads: true,
        realDatabaseAccess: false, note: 'Same-predicate read adapter only; not full Search or Atlas timing' }));
})().catch(error => { console.error(error); process.exitCode = 1; });
