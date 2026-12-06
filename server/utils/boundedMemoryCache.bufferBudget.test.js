'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { serialize } = require('node:v8');
const { BoundedMemoryCache } = require('./boundedMemoryCache');

test('buffer packet admission matches exact V8 size, including aliases and cycles', () => {
    const shared = Buffer.alloc(300, 7), cyclic = [shared];
    cyclic.push(cyclic, shared);
    for (const packet of [Buffer.alloc(5000), [0, Buffer.alloc(5000)],
        [1, [[0, Buffer.alloc(500)], [0, Buffer.alloc(500)]]],
        Array(10).fill(shared), cyclic, [0, Buffer.alloc(20)], [{ data: Buffer.alloc(5000) }]]) {
        const cache = new BoundedMemoryCache({ enabled: true, maxBytes: 1024 });
        const expected = serialize(packet).length + Buffer.byteLength('packet') + 128 <= cache.maxBytes;
        assert.equal(cache.set('packet', packet), expected);
        if (expected) assert.deepEqual(cache.get('packet'), packet);
        assert.ok(cache.stats().estimatedBytes <= cache.maxBytes);
    }
});

test('oversized concurrent snapshots still coalesce, then reload fresh with private decoded copies', async () => {
    const codec = require('./requestReadSnapshotCodec');
    const cache = new BoundedMemoryCache({ enabled: true, maxBytes: 1024 });
    let value = 1, loads = 0;
    const load = () => { loads++; return codec.serialize({ value, evidence: 'x'.repeat(5000) }); };
    const [a, b] = await Promise.all([cache.getOrLoad('large', load), cache.getOrLoad('large', load)]);
    assert.equal(loads, 1);
    assert.equal(cache.stats().entries, 0);
    const first = codec.deserialize(a), second = codec.deserialize(b);
    first.value = -1;
    assert.equal(second.value, 1);
    value = 2;
    assert.equal(codec.deserialize(await cache.getOrLoad('large', load)).value, 2);
    assert.equal(loads, 2);
});
