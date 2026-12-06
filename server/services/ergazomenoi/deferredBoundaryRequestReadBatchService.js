'use strict';

// Read-only request adapter. Each facet retains its original filter, projection
// and ordering; no result survives the enclosing boundary-read request.
function batchBoundaryReadModel(model) {
    const pending = [];
    const results = new Map();
    let scheduled = false;
    let flushing = false;
    async function flush() {
        if (flushing) return;
        flushing = true;
        scheduled = false;
        const work = pending.splice(0);
        for (let offset = 0; offset < work.length; offset += 32) {
            const chunk = work.slice(offset, offset + 32);
            try {
                const facets = Object.fromEntries(chunk.map((item, index) => {
                    const stages = [{ $match: item.filter }];
                    if (item.sort && Object.keys(item.sort).length) stages.push({ $sort: item.sort });
                    if (item.one) stages.push({ $limit: 1 });
                    if (item.projection && Object.keys(item.projection).length) stages.push({ $project: item.projection });
                    return ['q' + index, stages];
                }));
                const [data] = await model.aggregate([
                    { $match: { $or: chunk.map(item => item.filter) } }, { $facet: facets }
                ]);
                chunk.forEach((item, index) => item.resolve(item.one
                    ? data?.['q' + index]?.[0] || null : data?.['q' + index] || []));
            } catch (error) { chunk.forEach(item => item.reject(error)); }
        }
        flushing = false;
        if (pending.length && !scheduled) { scheduled = true; setImmediate(flush); }
    }
    return new Proxy(model, { get(target, property) {
        if (!['find', 'findOne'].includes(property)) return Reflect.get(target, property);
        return (...args) => {
            const query = target[property](...args);
            const wrapped = new Proxy(query, { get(original, method) {
                if (method === 'lean') return async () => {
                    query.lean();
                    await target.hooks.execPre(property, query, []);
                    query.cast(target);
                    query._applyPaths();
                    const filter = query.getFilter(), projection = query._fieldsForExec();
                    const sort = query.getOptions().sort;
                    const key = JSON.stringify({ property, filter, projection, sort });
                    if (!results.has(key)) {
                        results.set(key, new Promise((resolve, reject) => {
                            pending.push({ filter, projection, sort, one: property === 'findOne', resolve, reject });
                            if (!scheduled && !flushing) { scheduled = true; setImmediate(flush); }
                        }));
                    }
                    return results.get(key);
                };
                const value = Reflect.get(original, method);
                if (typeof value !== 'function') return value;
                return (...values) => { const result = value.apply(original, values);
                    return result === original ? wrapped : result; };
            } });
            return wrapped;
        };
    } });
}
module.exports = { batchBoundaryReadModel };
