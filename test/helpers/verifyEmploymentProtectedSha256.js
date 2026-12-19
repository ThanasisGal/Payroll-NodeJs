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

assert.equal(active.version, 4);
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
const { phase, approval, files, sections: approvedSections } = active.approved_v2_transition;
assert.equal(phase, 'Α.8.3β');
assert.equal(approval, 'Ρητή έγκριση χρήστη');
assert.deepEqual(Object.keys(files).sort(), [
    'server/controllers/ergazomenoi/erganhController.js#calculateAdditionalAndOverworkForDay',
    'server/services/ergazomenoi/apasxoliseisEmploymentDailyCalculationAdapterService.js',
    'server/services/ergazomenoi/apasxoliseisWeeklyPostCheckWritePlanService.js',
    service,
    'server/services/kinhseis/workFactsPrecalcService.js'
].sort());
assert.deepEqual(Object.keys(approvedSections).sort(), [
    'Επιλογή εργαζομένων',
    'διατήρηση εγκεκριμένων χαρακτηρισμών',
    'κοινός εβδομαδιαίος συγκεντρωτής',
    'κοινός ημερήσιος προγραμματισμός'
].sort());


const payrollWorkFacts = 'server/services/kinhseis/workFactsPrecalcService.js';
const contractExcess = active.approved_contract_excess_transition;
assert.equal(contractExcess.phase, 'Β.5β');
assert.equal(contractExcess.approval, 'Ρητή έγκριση χρήστη');
assert.deepEqual(Object.keys(contractExcess.files), [payrollWorkFacts]);

function approvedDigest(approvals, entry, previous) {
    if (!Object.hasOwn(approvals, entry)) return previous;
    const { before, after } = approvals[entry];
    assert.equal(before, previous, entry);
    assert.match(after, /^[0-9a-f]{64}$/, entry);
    assert.notEqual(after, previous, entry);
    return after;
}

for (const check of retained) {
    assert.equal(check.unchanged, true, check.path);
    assert.equal(check.before, check.after, check.path);
    const approvedPhaseA = approvedDigest(files, check.path, check.after);
    const expected = approvedDigest(contractExcess.files, check.path, approvedPhaseA);
    assert.equal(sha256(readProtectedSource(check.path)), expected, check.path);
}

const source = readProtectedSource(service);
const expectedService = approvedDigest(files, service, transition.after);
assert.equal(sha256(source), expectedService, service);
const { path, sections } = interim.protected_calculation_sections;
assert.equal(path, service);
assert.equal(sections.length, 6);
const text = source.toString('utf8');
for (const { start, end, lastStart, sha256: previous, purpose } of sections) {
    const endIndex = text.indexOf(end);
    const startIndex = lastStart ? text.lastIndexOf(start, endIndex) : text.indexOf(start);
    assert.ok(startIndex >= 0 && endIndex > startIndex, purpose);
    const expected = approvedDigest(approvedSections, purpose, previous);
    assert.equal(sha256(text.slice(startIndex, endIndex)), expected, purpose);
}

console.log(`SHA-256 ${expectedService}`);
console.log('PASS 21/21 — 2 ιστορικά μητρώα, 13 αποτυπώματα πηγαίου κώδικα και 6 προστατευόμενα υπολογιστικά τμήματα');
