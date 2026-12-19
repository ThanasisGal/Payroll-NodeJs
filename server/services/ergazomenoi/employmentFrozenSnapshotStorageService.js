'use strict';

const crypto = require('node:crypto');
const { BSON } = require('mongoose').mongo;
const { isDeepStrictEqual } = require('node:util');
const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { hashCanonical, assertFrozenSnapshotSize, frozenRowOrder } = require('./apasxoliseisPeriodFrozenSnapshotService');

const COLLECTION = 'Apasxoliseis_Period_Frozen_Snapshot_Parts';
const STORAGE_VERSION = 'employment-frozen-parts:v1';
const PART_BUDGET = 6 * 1024 * 1024;
const MAX_PART_BYTES = 15 * 1024 * 1024;
const MONTH_DAYS = 'daily_results';
const WEEK_DAYS = 'weekly_calculation_context.rows';
const reviewSections = new Set([MONTH_DAYS, WEEK_DAYS, 'employees', 'weekly_calculation_context.profile_history',
    'deviations', 'payroll_results', 'canonical_decisions', 'applied_repo_transfers']);
const reviewCode = row => String(row.kodikos ?? row.employee_kodikos ?? '');

function reviewPartDirectory(part) {
    const days = new Map();
    for (const row of part.rows) {
        const code = reviewCode(row);
        const day = part.section === MONTH_DAYS ? Number(dateKeyUtc(row.hmeromhnia).slice(-2)) : 0;
        days.set(code, (days.get(code) || 0) | (day ? 1 << (day - 1) : 0));
    }
    return [...days];
}

const referenceCollection = 'Apasxoliseis_Period_Frozen_Snapshots';
const digest = value => crypto.createHash('sha256').update(BSON.serialize(value)).digest('hex');
const scopedKeys = ['team', 'company_kod', 'ypokatasthma', 'period_start', 'period_end'];
const storageId = (scope, request, reason, contentHash) => new BSON.ObjectId(hashCanonical([
    scopedKeys.map(key => scope[key]), request, reason, contentHash
]).slice(0, 24));
const partId = (id, index) => `${id}:${String(index).padStart(8, '0')}`;

function integrityError() {
    return Object.assign(new Error('Η ανάγνωση ή η οριστικοποίηση σταμάτησε επειδή δεν επιβεβαιώθηκε το πλήρες παγωμένο αποτέλεσμα. '
        + '1. Ανανεώστε την περίοδο και ελέγξτε την κατάστασή της. 2. Ζητήστε έλεγχο από την τεχνική υποστήριξη αν το πρόβλημα επαναληφθεί. '
        + 'Δεν δημοσιεύτηκε νέο αποτέλεσμα από αυτή την ενέργεια. Κωδικός αναφοράς: FINALIZED_SNAPSHOT_PART_INTEGRITY.'),
    { code: 'FINALIZED_SNAPSHOT_PART_INTEGRITY', statusCode: 409 });
}

function extractSections(snapshot) {
    const sections = new Map();
    function template(value, path) {
        if (Array.isArray(value)) {
            sections.set(path, value);
            return [];
        }
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
            .map(([key, child]) => [key, template(child, path ? `${path}.${key}` : key)]));
        return value;
    }
    const structure = template(snapshot, '');
    const daily = sections.get(MONTH_DAYS).filter(row => !isReceivedLoan(row));
    const weekly = sections.get(WEEK_DAYS);
    const weekById = new Map(weekly.map(row => [String(row._id), row]));
    const canShareDays = weekly.length === weekById.size && daily.every(row => row._id &&
        (weekById.get(String(row._id)) === row || isDeepStrictEqual(weekById.get(String(row._id)), row)));
    if (canShareDays) {
        const monthlyIds = new Set(daily.map(row => String(row._id)));
        sections.set(WEEK_DAYS, weekly.filter(row => !monthlyIds.has(String(row._id))));
    }
    return { structure, sections, sharedDays: canShareDays };
}

function* makeParts(snapshotId, sections) {
    let index = 0;
    for (const [section, items] of sections) {
        let part;
        let bytes;
        for (const item of items) {
            if (!part) {
                part = { _id: partId(snapshotId, index++), section, rows: [] };
                bytes = BSON.calculateObjectSize(part);
            }
            // Measure the exact BSON array element including its numeric key.
            let itemBytes = BSON.calculateObjectSize({ [part.rows.length]: item }) - 5;
            if (part.rows.length && bytes + itemBytes > PART_BUDGET) {
                yield part;
                part = { _id: partId(snapshotId, index++), section, rows: [] };
                bytes = BSON.calculateObjectSize(part);
                itemBytes = BSON.calculateObjectSize({ 0: item }) - 5;
            }
            bytes += itemBytes;
            if (bytes >= MAX_PART_BYTES) assertFrozenSnapshotSize(bytes + 1024 * 1024);
            part.rows.push(item);
        }
        if (part) yield part;
    }
}

function describe(part) {
    return { id: part._id, section: part.section, count: part.rows.length,
        bytes: BSON.calculateObjectSize(part), sha256: digest(part) };
}

async function stageEmploymentFrozenSnapshot({ connection, scope, requestId, reason, snapshot, onPart = null, session = null }) {
    const exactSha256 = hashCanonical(snapshot);
    const id = storageId(scope, requestId, reason, exactSha256);
    const { structure, sections, sharedDays } = extractSections(snapshot);
    const collection = connection.collection(COLLECTION);
    const parts = [];
    const reviewDirectory = {};
    for (const part of makeParts(id, sections)) {
        const expected = describe(part);
        if (expected.bytes >= MAX_PART_BYTES) throw integrityError();
        try { await collection.insertOne(part, session ? { session } : { writeConcern: { w: 'majority' } }); }
        catch (error) {
            if (session || error.code !== 11000) throw error;
            const previous = await collection.findOne({ _id: part._id });
            if (!previous || !isDeepStrictEqual(describe(previous), expected)) throw integrityError();
        }
        if (reviewSections.has(part.section)) reviewDirectory[part._id] = reviewPartDirectory(part);
        parts.push(expected);
        if (onPart) await onPart(expected, parts.length);
    }
    const historyRefs = require('./employeeHistoryReferenceDefinitionsService')
        .extractEmployeeHistoryReferences(referenceCollection, [{ ...scope, frozen_snapshot: snapshot }])
        .map(({ kodikos, historyId }) => ({ kodikos, historyId }));
    const manifest = { version: STORAGE_VERSION, structure, exactSha256, sharedDays, parts, reviewDirectory,
        counts: Object.fromEntries([...sections].map(([key, rows]) => [key, rows.length])),
        dailyRows: snapshot.daily_results.length, weeklyRows: snapshot.weekly_calculation_context.rows.length,
        partBytes: parts.reduce((total, part) => total + part.bytes, 0), historyRefs };
    const last = dateKeyUtc(scope.period_end);
    const sunday = dateKeyUtc(endOfWeekSundayUtc(last));
    if (sunday > last) {
        const monday = dateKeyUtc(startOfWeekMondayUtc(last));
        const people = new Map(snapshot.employees.map(employee => [String(employee.kodikos), employee]));
        const affected = new Map();
        for (const row of snapshot.daily_results) {
            if (isReceivedLoan(row) || dateKeyUtc(row.hmeromhnia) < monday) continue;
            const code = String(row.kodikos);
            const employeeId = people.get(code)?._id || row.effective_profile_resolved?.profile_employee_id;
            affected.set(code, { kodikos: code, ...(employeeId ? { employee_id: String(employeeId) } : {}) });
        }
        manifest.weeklyHandoff = { week_start: monday, week_end: sunday, target_month: sunday.slice(0, 7),
            status: 'PENDING', amount: null, employees: [...affected.values()] };
    }
    manifest.sha256 = hashCanonical(manifest);
    assertFrozenSnapshotSize(BSON.calculateObjectSize({ storage_manifest: manifest }) + 16 * 1024);
    return { _id: id, storage_manifest: manifest };
}

function verifiedManifest(record) {
    const manifest = record?.storage_manifest;
    if (!manifest || manifest.version !== STORAGE_VERSION || !Array.isArray(manifest.parts)) throw integrityError();
    const { sha256, ...contents } = manifest;
    if (hashCanonical(contents) !== sha256 ||
        String(storageId(record, record.request_id, record.finalize_reason, manifest.exactSha256)) !== String(record._id)) throw integrityError();
    return manifest;
}

async function readVerifiedSections(connection, record, { session = null, collect = true } = {}) {
    const manifest = verifiedManifest(record);
    const counts = Object.fromEntries(Object.keys(manifest.counts).map(section => [section, 0]));
    const sections = new Map(Object.keys(counts).map(section => [section, []]));
    let index = 0;
    let bytes = 0;
    const cursor = connection.collection(COLLECTION).find({ _id: { $gte: `${record._id}:`, $lt: `${record._id};` } },
        { session, batchSize: 1 }).sort({ _id: 1 });
    for await (const part of cursor) {
        const expected = manifest.parts[index];
        if (!expected || part._id !== partId(record._id, index) || !Array.isArray(part.rows) ||
            !Object.hasOwn(counts, part.section) || !isDeepStrictEqual(describe(part), expected)) throw integrityError();
        counts[part.section] += part.rows.length;
        bytes += expected.bytes;
        if (collect) for (const row of part.rows) sections.get(part.section).push(row);
        index++;
    }
    if (index !== manifest.parts.length || bytes !== manifest.partBytes || !isDeepStrictEqual(counts, manifest.counts))
        throw integrityError();
    return sections;
}

async function assertPublishedPartInventory(connection, record, session) {
    const manifest = verifiedManifest(record);
    const keys = await connection.collection(COLLECTION).find({ _id: { $gte: `${record._id}:`, $lt: `${record._id};` } },
        { session, projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
    if (keys.length !== manifest.parts.length || keys.some(({ _id }, index) => _id !== manifest.parts[index].id))
        throw integrityError();
    return manifest;
}

async function* readSelectedParts(connection, manifest, select, session) {
    const expected = new Map(manifest.parts.filter(select).map(part => [part.id, part]));
    if (!expected.size) return;
    const cursor = connection.collection(COLLECTION).find({ _id: { $in: [...expected.keys()] } },
        { session, batchSize: 1 }).sort({ _id: 1 });
    for await (const part of cursor) {
        if (!Array.isArray(part.rows) || !isDeepStrictEqual(describe(part), expected.get(part._id)) ||
            (manifest.reviewDirectory?.[part._id] &&
                !isDeepStrictEqual(reviewPartDirectory(part), manifest.reviewDirectory[part._id]))) throw integrityError();
        expected.delete(part._id);
        yield part;
    }
    if (expected.size) throw integrityError();
}

function partContainsCode(manifest, part, codes) {
    const directory = manifest.reviewDirectory?.[part.id];
    return !codes || !directory || directory.some(([code]) => codes.has(code));
}

// Weekly consumers need the daily section only.
async function readFrozenDailySlice(connection, record, { session = null, from, through, employeeCodes } = {}) {
    const manifest = await assertPublishedPartInventory(connection, record, session);
    const rows = [];
    for await (const part of readSelectedParts(connection, manifest,
        part => part.section === MONTH_DAYS && partContainsCode(manifest, part, employeeCodes), session)) {
        for (const row of part.rows) {
            const date = dateKeyUtc(row.hmeromhnia);
            if ((!from || date >= from) && (!through || date <= through) &&
                (!employeeCodes || employeeCodes.has(String(row.kodikos)))) rows.push(row);
        }
    }
    return rows;
}

async function readFrozenPayrollEvidence(connection, record, { from, through, kodikos }) {
    const manifest = await assertPublishedPartInventory(connection, record);
    const codes = new Set([kodikos]);
    const daily_results = [], weekly_time_settlements = [];
    for await (const part of readSelectedParts(connection, manifest, item =>
        item.section === 'weekly_time_settlements' ||
        item.section === MONTH_DAYS && partContainsCode(manifest, item, codes))) {
        if (part.section === MONTH_DAYS) {
            daily_results.push(...part.rows.filter(row => String(row.kodikos) === kodikos &&
                dateKeyUtc(row.hmeromhnia) >= from && dateKeyUtc(row.hmeromhnia) <= through));
        } else weekly_time_settlements.push(...part.rows.filter(row => row.employeeCode === kodikos));
    }
    return { daily_results, weekly_time_settlements };
}

// Verify the published inventory for all requested envelopes together and
// fetch only daily parts that can contain a selected employee.
async function readFrozenDailySlices(connection, requests, session = null) {
    const slices = new Map(), failures = new Map(), inventories = new Map(), expected = new Map();
    for (const request of requests) {
        const { document, employeeCodes } = request;
        const id = String(document._id);
        try {
            const manifest = verifiedManifest(document);
            inventories.set(id, { manifest, ids: [] });
            for (const part of manifest.parts) {
                if (part.section === MONTH_DAYS && partContainsCode(manifest, part, employeeCodes))
                    expected.set(part.id, { id, part, request });
            }
            slices.set(id, []);
        } catch (error) { failures.set(id, error); }
    }
    if (!inventories.size) return { slices, failures };
    const storage = connection.collection(COLLECTION);
    const keys = await storage.find({ $or: [...inventories.keys()].map(id =>
        ({ _id: { $gte: `${id}:`, $lt: `${id};` } })) }, { session, projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
    for (const { _id } of keys) inventories.get(_id.split(':')[0])?.ids.push(_id);
    for (const [id, { manifest, ids }] of inventories) {
        if (ids.length !== manifest.parts.length || ids.some((key, index) => key !== manifest.parts[index].id))
            failures.set(id, integrityError());
    }
    if (expected.size) {
        const cursor = storage.find({ _id: { $in: [...expected.keys()] } }, { session, batchSize: 1 });
        for await (const part of cursor) {
            const match = expected.get(part._id);
            if (!match) throw integrityError();
            expected.delete(part._id);
            if (failures.has(match.id)) continue;
            const directory = inventories.get(match.id).manifest.reviewDirectory?.[part._id];
            if (!Array.isArray(part.rows) || !isDeepStrictEqual(describe(part), match.part) ||
                directory && !isDeepStrictEqual(reviewPartDirectory(part), directory)) {
                failures.set(match.id, integrityError());
                continue;
            }
            const { from, through, employeeCodes } = match.request;
            for (const row of part.rows) {
                const date = dateKeyUtc(row.hmeromhnia);
                if (date && date >= from && date <= through && employeeCodes.has(String(row.kodikos)))
                    slices.get(match.id).push(row);
            }
        }
        for (const { id } of expected.values()) failures.set(id, integrityError());
    }
    for (const id of failures.keys()) slices.delete(id);
    return { slices, failures };
}

async function readFrozenReviewGroup(connection, record, { from, through, kodikos, selectGroup, session = null,
    includeLoanEvidence = false, supplementalCodes = [] }) {
    const manifest = await assertPublishedPartInventory(connection, record, session);
    const inScope = row => (!kodikos || reviewCode(row) === kodikos) &&
        dateKeyUtc(row.hmeromhnia) >= from && dateKeyUtc(row.hmeromhnia) <= through;
    const identities = new Set();
    const monthStart = dateKeyUtc(record.period_start);
    const monthEnd = dateKeyUtc(record.period_end);
    if (manifest.reviewDirectory && monthStart.slice(0, 7) === monthEnd.slice(0, 7)) {
        let requestedDays = 0;
        for (let day = Number(from.slice(-2)); day <= Number(through.slice(-2)); day++) requestedDays |= 1 << (day - 1);
        for (const part of manifest.parts.filter(item => item.section === MONTH_DAYS)) {
            if (!manifest.reviewDirectory[part.id]) throw integrityError();
            for (const [code, days] of manifest.reviewDirectory[part.id]) {
                if (code && (days & requestedDays) && (!kodikos || kodikos === code)) identities.add(code);
            }
        }
    } else {
        for await (const part of readSelectedParts(connection, manifest, part => part.section === MONTH_DAYS, session)) {
            for (const row of part.rows) if (inScope(row) && reviewCode(row)) identities.add(reviewCode(row));
        }
    }
    const group = selectGroup([...new Set([...identities, ...supplementalCodes])].map(code => [code]));
    const codes = new Set(group.codes);
    const loanSections = ['weekly_calculation_context.calendar_facts',
        'weekly_calculation_context.applied_transfer_protection.executions', 'policy_context.rules', 'payroll_phase_facts'];
    const sections = new Map([...reviewSections, ...(includeLoanEvidence ? loanSections : [])].map(section => [section, []]));
    const weekFrom = dateKeyUtc(startOfWeekMondayUtc(from));
    const weekEnd = dateKeyUtc(endOfWeekSundayUtc(through));
    for await (const part of readSelectedParts(connection, manifest,
        part => codes.size && sections.has(part.section) && (!reviewSections.has(part.section) &&
            part.section !== 'payroll_phase_facts' || partContainsCode(manifest, part, codes)), session)) {
        for (const row of part.rows) {
            if ((reviewSections.has(part.section) || part.section === 'payroll_phase_facts') &&
                !codes.has(reviewCode(row))) continue;
            if (part.section === MONTH_DAYS || part.section === WEEK_DAYS) {
                const date = dateKeyUtc(row.hmeromhnia);
                if (date < weekFrom || date > weekEnd) continue;
            }
            sections.get(part.section).push(row);
        }
    }
    const monthly = sections.get(MONTH_DAYS);
    const weekly = sections.get(WEEK_DAYS);
    const daily = monthly.filter(inScope);
    if (new Set([...daily.map(reviewCode), ...supplementalCodes.filter(code => codes.has(code))]).size !== codes.size)
        throw integrityError();
    const weeklyContext = manifest.structure.weekly_calculation_context;
    const policy = manifest.structure.policy_context;
    return { group, baselineRows: monthly, snapshot: { ...manifest.structure, employees: sections.get('employees'), daily_results: daily,
        ...(includeLoanEvidence && { payroll_phase_facts: sections.get('payroll_phase_facts'),
            policy_context: { ...policy, rules: sections.get('policy_context.rules') } }),
        weekly_calculation_context: { ...weeklyContext,
            ...(includeLoanEvidence && { calendar_facts: sections.get('weekly_calculation_context.calendar_facts'),
                applied_transfer_protection: { ...weeklyContext?.applied_transfer_protection,
                    executions: sections.get('weekly_calculation_context.applied_transfer_protection.executions') } }),
            rows: manifest.sharedDays ? [...monthly.filter(row => !isReceivedLoan(row)), ...weekly].sort(frozenRowOrder) : weekly,
            profile_history: sections.get('weekly_calculation_context.profile_history') },
        deviations: sections.get('deviations'), payroll_results: sections.get('payroll_results'),
        canonical_decisions: sections.get('canonical_decisions'), applied_repo_transfers: sections.get('applied_repo_transfers') } };
}

async function materializeEmploymentFrozenSnapshot(connection, record, session) {
    if (!record?.storage_manifest) return record;
    const sections = await readVerifiedSections(connection, record, { session });
    const { structure, sharedDays, dailyRows, weeklyRows, exactSha256 } = record.storage_manifest;
    if (sharedDays) {
        sections.set(WEEK_DAYS, [...sections.get(WEEK_DAYS),
            ...sections.get(MONTH_DAYS).filter(row => !isReceivedLoan(row))].sort(frozenRowOrder));
    }
    function fill(value, path) {
        if (Array.isArray(value)) return sections.get(path);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
            .map(([key, child]) => [key, fill(child, path ? `${path}.${key}` : key)]));
        return value;
    }
    const snapshot = fill(structure, '');
    if (snapshot.daily_results?.length !== dailyRows || snapshot.weekly_calculation_context?.rows?.length !== weeklyRows ||
        hashCanonical(snapshot) !== exactSha256) throw integrityError();
    return { ...record, frozen_snapshot: snapshot };
}

module.exports = { COLLECTION, stageEmploymentFrozenSnapshot, readVerifiedSections, assertPublishedPartInventory,
    readFrozenDailySlice, readFrozenDailySlices, readFrozenReviewGroup, readFrozenPayrollEvidence, materializeEmploymentFrozenSnapshot };
