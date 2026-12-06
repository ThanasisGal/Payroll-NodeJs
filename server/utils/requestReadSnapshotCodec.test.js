'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BSON } = require('mongoose').mongo;
const codec = require('./requestReadSnapshotCodec');
const { BoundedMemoryCache } = require('./boundedMemoryCache');
const clone = value => BSON.deserialize(BSON.serialize({ value })).value;

test('small snapshots retain exact BSON values and omission semantics', () => {
    const value = { _id: new BSON.ObjectId(), date: new Date('2026-12-01'),
        amount: BSON.Decimal128.fromString('12.30'), long: BSON.Long.fromString('9007199254740993'),
        bytes: Buffer.from([1, 2, 3]), rows: [undefined, null, { absent: undefined, present: null }] };
    assert.deepEqual(codec.deserialize(codec.serialize(value)), clone(value));
});

const large = () => ({ context: { rows: Array.from({ length: 10000 }, (_, index) => ({
    _id: new BSON.ObjectId(), date: new Date('2026-12-01'), index, evidence: 'x'.repeat(2048)
})), missing: undefined, status: 'READY' } });

test('a snapshot beyond the single BSON buffer limit retains all rows, order and identities', () => {
    const value = large();
    assert.throws(() => BSON.serialize({ value }), { code: 'ERR_OUT_OF_RANGE' });
    const packet = codec.serialize(value), restored = codec.deserialize(packet);
    assert.equal(restored.context.rows.length, value.context.rows.length);
    assert.equal(restored.context.status, 'READY');
    assert.equal(Object.hasOwn(restored.context, 'missing'), false);
    for (let index = 0; index < value.context.rows.length; index++)
        assert.deepEqual(restored.context.rows[index], clone(value.context.rows[index]));
});

test('large concurrent loads coalesce without exceeding the existing cache budget or sharing decoded objects', async () => {
    const value = large(), cache = new BoundedMemoryCache({ enabled: true });
    let reads = 0;
    const load = () => { reads++; return codec.serialize(value); };
    const packets = await Promise.all([cache.getOrLoad('large', load), cache.getOrLoad('large', load)]);
    assert.equal(reads, 1);
    assert.equal(cache.stats().entries, 0);
    assert.ok(cache.stats().estimatedBytes <= cache.maxBytes);
    const first = codec.deserialize(packets[0]), second = codec.deserialize(packets[1]);
    first.context.rows[0].index = -1;
    assert.equal(second.context.rows[0].index, 0);
    assert.equal(value.context.rows[0].index, 0);
    value.context.rows[0].index = 7;
    assert.equal(codec.deserialize(await cache.getOrLoad('large', load)).context.rows[0].index, 7);
    assert.equal(reads, 2);
});
