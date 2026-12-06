'use strict';
const { BSON } = require('mongoose').mongo;

// Transport for the existing bounded request cache, not a separate cache.
// A period can contain more than one BSON document's worth of lean rows.
// Keep BSON cloning/type semantics without growing its global scratch buffer.
function serialize(value) {
    try { return [0, BSON.serialize({ value })]; }
    catch (error) {
        if (!(error instanceof RangeError) || error.code !== 'ERR_OUT_OF_RANGE') throw error;
    }
    if (Array.isArray(value)) {
        if (value.length === 1) return [3, value.map(serialize)];
        const parts = [];
        const width = Math.min(256, Math.ceil(value.length / 2));
        for (let index = 0; index < value.length; index += width)
            parts.push(serialize(value.slice(index, index + width)));
        return [1, parts];
    }
    if (value && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
        return [2, Object.entries(value)
            .filter(([, item]) => item !== undefined && typeof item !== 'function' && typeof item !== 'symbol')
            .map(([key, item]) => [key, serialize(item)])];
    }
    return [0, BSON.serialize({ value })];
}

function deserialize(packet) {
    const [kind, value] = packet;
    if (kind === 0) return BSON.deserialize(value).value;
    if (kind === 2) return Object.fromEntries(value.map(([key, item]) => [key, deserialize(item)]));
    if (kind === 3) return value.map(deserialize);
    const rows = [];
    for (const part of value) rows.push(...deserialize(part));
    return rows;
}
module.exports = { serialize, deserialize };
