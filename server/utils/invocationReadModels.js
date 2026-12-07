'use strict';

// Exact read results live only inside one explicitly immutable read phase.
// Each consumer receives independent BSON values. Never reuse this across writes.
const { BSON } = require('mongoose').mongo;
function invocationReadModel(model) {
    if (!model) return model;
    const reads = new Map();
    return new Proxy(model, { get(target, method) {
        if (!['find', 'findOne'].includes(method)) return Reflect.get(target, method);
        return (...args) => {
            const query = target[method](...args), steps = [];
            const adapter = new Proxy(query, { get(original, member) {
                if (member === 'lean') return async (...values) => {
                    const key = JSON.stringify([method, args, steps, values]);
                    if (!reads.has(key)) reads.set(key, Promise.resolve().then(() => original.lean(...values))
                        .then(value => BSON.serialize({ value })));
                    return BSON.deserialize(await reads.get(key)).value;
                };
                const value = Reflect.get(original, member);
                if (typeof value !== 'function') return value;
                return (...values) => {
                    steps.push([member, values]);
                    const result = value.apply(original, values);
                    return result === original ? adapter : result;
                };
            } });
            return adapter;
        };
    } });
}
module.exports = { invocationReadModel };
