'use strict';
// Real Mongoose schemas, middleware, casting and driver API; the driver terminal
// is replaced in memory. No MongoDB server, connection, explain or write.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
const forbidden = () => { throw new Error('NETWORK_AND_WRITES_FORBIDDEN'); };
require('node:net').Socket.prototype.connect = forbidden;
mongoose.connect = mongoose.createConnection = mongoose.startSession = forbidden;
mongoose.connection.openUri = forbidden;
const models = require('../../models/ergazomenoi');
require('../../models/employeeHistoryRepairAudit');
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const { batchBoundaryReadModel } = require('./deferredBoundaryRequestReadBatchService');
const { middleware } = require('../../utils/employmentReviewReadTiming');
const client = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:1');
client.connect = forbidden;
const db = client.db('offline_driver_boundary');
for (const model of Object.values(mongoose.models)) {
    model.collection.buffer = false;
    model.collection.collection = db.collection(model.collection.name);
    for (const method of ['create', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany']) model[method] = forbidden;
}
const history = models.IstorikoProslhpseonAllagonModel;
const documents = Array.from({ length: 11 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(),
    team: 'SYNTHETIC', company_kod: 'C', kodikos: String(i + 1), hmeromhnia_proslhpshs: new Date('2026-01-01') }));
documents.push({ ...documents[0], _id: new mongoose.Types.ObjectId(), employment_history_canonical_status: 'WITHDRAWN_ERRONEOUS' });
const match = (row, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(item => match(row, item));
    if (key === '$and') return value.every(item => match(row, item));
    if (value && typeof value === 'object' && !(value instanceof Date) && !value._bsontype)
        return Object.entries(value).every(([operator, values]) => operator === '$nin'
            ? !values.map(String).includes(String(row[key])) : operator === '$in' && values.map(String).includes(String(row[key])));
    return String(row[key]) === String(value);
});
const project = (row, fields) => !fields || !Object.values(fields).includes(1) ? { ...row }
    : Object.fromEntries(Object.entries(row).filter(([field]) => fields[field] === 1 || field === '_id' && fields._id !== 0));
const cursor = rows => ({ project() { return this; }, sort() { return this; }, toArray: async () => rows });
mongoose.mongo.Collection.prototype.find = function (filter, options = {}) {
    return cursor(this.collectionName === history.collection.name
        ? documents.filter(row => match(row, filter)).map(row => project(row, options.projection)) : []);
};
mongoose.mongo.Collection.prototype.aggregate = function (pipeline) {
    const rows = documents.filter(row => match(row, pipeline[0].$match));
    return cursor([Object.fromEntries(Object.entries(pipeline[1].$facet).map(([name, stages]) => {
        let selected = rows;
        for (const stage of stages) {
            if (stage.$match) selected = selected.filter(row => match(row, stage.$match));
            if (stage.$project) selected = selected.map(row => project(row, stage.$project));
            if (stage.$limit) selected = selected.slice(0, stage.$limit);
        }
        return [name, selected];
    }))]);
};

test('real history queries perform an extra audit read; eleven batched employee queries reach one aggregate', async () => {
    const reports = [], original = console.info;
    console.info = (tag, value) => { if (tag === '[employmentReviewReadTiming]') reports.push(JSON.parse(value)); };
    try {
        const run = work => new Promise((resolve, reject) => {
            const response = new EventEmitter();
            middleware({ method: 'GET', path: '/synthetic-read-path' }, response, () => {
                work().then(value => { response.emit('finish'); resolve(value); }, reject);
            });
        });
        const filter = { team: 'SYNTHETIC', company_kod: 'C', kodikos: mongoose.trusted({ $in: documents.slice(0, 11).map(row => row.kodikos) }) };
        const result = await run(() => readOperationalHistory(history.find(filter).lean()));
        assert.equal(result.length, 11, 'real find middleware excludes the withdrawn artifact');
        assert.equal(reports[0].driverReadOperations, 2, 'audit verification plus actual history read');
        const batched = batchBoundaryReadModel(history);
        const grouped = await run(() => Promise.all(documents.slice(0, 11).map(employee =>
            batched.find({ team: 'SYNTHETIC', company_kod: 'C', kodikos: employee.kodikos }).select('_id kodikos').lean())));
        assert.equal(reports[1].driverReadOperations, 1);
        assert.equal(reports[1].reads[history.collection.name + '.aggregate'].calls, 1);
        assert.deepEqual(grouped.map(rows => rows.map(row => row.kodikos)), documents.slice(0, 11).map(row => [row.kodikos]));
        assert.equal(mongoose.get('autoIndex'), false); assert.equal(mongoose.get('autoCreate'), false);
    } finally { console.info = original; }
});
