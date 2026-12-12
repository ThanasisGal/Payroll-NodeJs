'use strict';

// Read-only request adapter. Each facet retains its original filter, projection
// and ordering; no result survives the enclosing boundary-read request.
// A single indexed lookup can serve equal-scope daily/history reads. Retain the
// exact facet path when different predicates, projections or sort ties would
// make partitioning the results ambiguous.
async function readEmployeePartitions(model, work) {
    const partitions = new Map();
    const fallback = [];
    for (const item of work) {
        const field = item.one ? '_id' : 'kodikos';
        const value = item.filter[field];
        const sortFields = Object.keys(item.sort || {});
        if (!(field === '_id' ? value?._bsontype === 'ObjectId' : /^\d+$/.test(value ?? '')) ||
            !item.projection || Object.values(item.projection).some(flag => flag !== 1) ||
            (!item.one && !sortFields.length) || sortFields.some(key => !/^\w+$/.test(key))) {
            fallback.push(item);
            continue;
        }
        const { [field]: ignored, ...scope } = item.filter;
        const signature = JSON.stringify([field, scope, item.projection, item.sort]);
        if (!partitions.has(signature)) partitions.set(signature, { field, scope, sortFields, items: [] });
        partitions.get(signature).items.push({ ...item, value });
    }
    for (const { field, scope, sortFields, items } of partitions.values()) {
        for (let offset = 0; offset < items.length; offset += 100) {
            const group = items.slice(offset, offset + 100);
            const { projection, sort, one } = group[0];
            try {
                const needed = [field, ...sortFields].filter(key => key !== '_id' && !projection[key]);
                const pipeline = [{ $match: { ...scope, [field]: { $in: group.map(item => item.value) } } }];
                if (sortFields.length) pipeline.push({ $sort: sort });
                pipeline.push({ $project: { ...projection, ...Object.fromEntries(needed.map(key => [key, 1])) } });
                const grouped = new Map();
                for (const row of await model.aggregate(pipeline)) {
                    const value = String(row[field]);
                    if (!grouped.has(value)) grouped.set(value, []);
                    grouped.get(value).push(row);
                }
                for (const item of group) {
                    const rows = grouped.get(String(item.value)) || [];
                    if (sortFields.length && new Set(rows.map(row => JSON.stringify(sortFields.map(key => row[key])))).size !== rows.length) {
                        fallback.push(item);
                        continue;
                    }
                    for (const row of rows) for (const key of needed) delete row[key];
                    item.resolve(one ? rows[0] || null : rows);
                }
            } catch (_) {
                fallback.push(...group);
            }
        }
    }
    return fallback;
}

function batchBoundaryReadModel(model, { employeePartitions = false } = {}) {
    const pending = [];
    const results = new Map();
    let scheduled = false;
    let flushing = false;
    async function flush() {
        if (flushing) return;
        flushing = true;
        scheduled = false;
        let work = pending.splice(0);
        if (employeePartitions) work = await readEmployeePartitions(model, work);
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
