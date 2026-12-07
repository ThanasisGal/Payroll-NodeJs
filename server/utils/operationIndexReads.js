'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const scope = new AsyncLocalStorage();
function withConcurrentIndexReads(work) { return scope.run(new Map(), work); }
function readOperationIndexes(collection) {
    const pending = scope.getStore();
    if (!pending) return collection.indexes();
    if (!pending.has(collection)) {
        const read = Promise.resolve().then(() => collection.indexes()).finally(() => {
            if (pending.get(collection) === read) pending.delete(collection);
        });
        pending.set(collection, read);
    }
    return pending.get(collection);
}
module.exports = { withConcurrentIndexReads, readOperationIndexes };
