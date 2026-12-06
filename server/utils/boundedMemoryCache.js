'use strict';
const { serialize, deserialize } = require('node:v8');
const os = require('node:os');
// Storage adapter contract: get/set/delete/clear/getOrLoad/stats. No singleton
// business cache is enabled: callers must explicitly opt in for safe data.
class BoundedMemoryCache {
    constructor({ enabled = false, ttlMs = 30000, maxEntries = 128, maxBytes = 8 * 1024 * 1024, now = Date.now } = {}) {
        for (const value of [ttlMs, maxEntries, maxBytes]) if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError('INVALID_CACHE_LIMIT');
        Object.assign(this, { enabled, ttlMs, maxEntries, maxBytes, now });
        this.entries = new Map(); this.pending = new Map(); this.bytes = 0;
        this.hits = 0; this.misses = 0; this.coalesced = 0; this.evictions = 0;
    }
    active() { return this.enabled && process.env.PAYROLL_MEMORY_CACHE_ENABLED !== 'false'; }
    delete(key) {
        const entry = this.entries.get(key);
        if (entry) this.bytes -= entry.bytes;
        this.entries.delete(key); this.pending.delete(key);
    }
    clear() { this.entries.clear(); this.pending.clear(); this.bytes = 0; }
    sweep() { for (const [key, entry] of this.entries) if (entry.expires <= this.now()) this.delete(key); }
    get(key) {
        if (!this.active()) { this.clear(); this.misses++; return undefined; }
        this.sweep(); const entry = this.entries.get(key);
        if (!entry) { this.misses++; return undefined; }
        this.hits++; this.entries.delete(key); this.entries.set(key, entry);
        return deserialize(entry.value);
    }
    set(key, value) {
        this.delete(key); if (!this.active()) return false;
        this.sweep(); let packed;
        try { packed = serialize(value); } catch { return false; }
        const bytes = packed.length + Buffer.byteLength(String(key)) + 128;
        if (bytes > this.maxBytes) return false;
        while (this.entries.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
            this.delete(this.entries.keys().next().value); this.evictions++;
        }
        this.entries.set(key, { value: packed, bytes, expires: this.now() + this.ttlMs }); this.bytes += bytes;
        return true;
    }
    async getOrLoad(key, loader) {
        const cached = this.get(key); if (cached !== undefined) return cached;
        if (!this.active()) return loader();
        if (this.pending.has(key)) { this.coalesced++; return this.pending.get(key); }
        if (this.pending.size >= this.maxEntries) return loader();
        const pending = Promise.resolve().then(loader).then(value => {
            if (this.pending.get(key) === pending) this.set(key, value);
            return value;
        }).finally(() => { if (this.pending.get(key) === pending) this.pending.delete(key); });
        this.pending.set(key, pending); return pending;
    }
    stats() {
        this.sweep(); const memory = process.memoryUsage();
        return { enabled: this.active(), entries: this.entries.size, estimatedBytes: this.bytes,
            maxBytes: this.maxBytes, pending: this.pending.size, hits: this.hits, misses: this.misses,
            coalesced: this.coalesced, evictions: this.evictions, heapUsed: memory.heapUsed,
            heapTotal: memory.heapTotal, rss: memory.rss, freeSystemMemory: os.freemem(),
            availableProcessMemory: process.availableMemory?.() ?? null };
    }
}
module.exports = { BoundedMemoryCache };
