'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const root = resolve(__dirname, '../..');
const reviews = resolve(root, 'docs/reviews');
const originalName = 'issue15-protected-sha256.json';
const interimName = 'issue15-protected-sha256-interim-employment.json';
const service = 'server/services/ergazomenoi/employmentPeriodCalculationService.js';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const active = JSON.parse(readFileSync(resolve(reviews, 'issue15-protected-sha256-interim-employment-final.json'), 'utf8'));

function readHistoricalManifest(name) {
    const bytes = readFileSync(resolve(reviews, name));
    assert.equal(sha256(bytes), active.historical_manifests[name], name);
    return JSON.parse(bytes);
}

function readProtectedSource(entry) {
    const [file, functionName] = entry.split('#');
    const bytes = readFileSync(resolve(root, file));
    if (!functionName) return bytes;
    // The historical manifest hashes a top-level declaration through its closing brace.
    const functionPattern = new RegExp(`^function ${functionName}\\([\\s\\S]*?^}`, 'gm');
    const matches = [...bytes.toString('utf8').matchAll(functionPattern)];
    assert.equal(matches.length, 1, entry);
    return matches[0][0];
}

assert.equal(active.version, 3);
assert.deepEqual(Object.keys(active.historical_manifests).sort(), [originalName, interimName].sort());
const original = readHistoricalManifest(originalName);
const interim = readHistoricalManifest(interimName);
const transition = active.approved_transition;
assert.equal(transition.path, service);
const originalCheck = original.checks.find(check => check.path === service);
const interimCheck = interim.checks.find(check => check.path === service);
assert.equal(interimCheck.before, originalCheck.after);
assert.equal(interimCheck.approved_exception, true);
assert.equal(transition.before, interimCheck.after);
assert.match(transition.after, /^[0-9a-f]{64}$/);

const retained = original.checks.filter(check => check.path !== service);
assert.equal(retained.length, 12);
assert.deepEqual(interim.checks.filter(check => check.path !== service), retained);
for (const check of retained) {
    assert.equal(check.unchanged, true, check.path);
    assert.equal(check.before, check.after, check.path);
    assert.equal(sha256(readProtectedSource(check.path)), check.after, check.path);
}

const source = readProtectedSource(service);
assert.equal(sha256(source), transition.after, service);
const { path, sections } = interim.protected_calculation_sections;
assert.equal(path, service);
assert.equal(sections.length, 6);
const text = source.toString('utf8');
for (const { start, end, lastStart, sha256: expected, purpose } of sections) {
    const endIndex = text.indexOf(end);
    const startIndex = lastStart ? text.lastIndexOf(start, endIndex) : text.indexOf(start);
    assert.ok(startIndex >= 0 && endIndex > startIndex, purpose);
    assert.equal(sha256(text.slice(startIndex, endIndex)), expected, purpose);
}

console.log(`SHA-256 ${transition.after}`);
console.log('PASS 12/12 αρχικά αποτυπώματα και 6/6 προστατευόμενα υπολογιστικά τμήματα');
