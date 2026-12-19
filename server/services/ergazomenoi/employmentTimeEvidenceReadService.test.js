'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { CompaniesModel } = require('../../models/companies');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel, ErgazomenoiErganhModel } =
    require('../../models/ergazomenoi');
const PeriodControl = require('../../models/apasxoliseisPeriodControl');
const Frozen = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../models/apasxoliseisPeriodCorrectiveCase');
const HistoryAudit = require('../../models/employeeHistoryRepairAudit');
const { buildWtoOvertimePayload } = require('./wtoOvertimeSubmissionService');
const { stageEmploymentFrozenSnapshot, COLLECTION } = require('./employmentFrozenSnapshotStorageService');
const { storedFrozenFingerprint, hashCanonical, canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { packCorrectiveResult } = require('./employmentCorrectiveSnapshotOverlayService');
const { loadEmploymentTimeEvidence } = require('./employmentTimeEvidenceReadService');
const { buildEmploymentTimeResults, withSyntheticEmploymentTimeCalculation, FLAG,
    createEmploymentTimeEvidenceWorkspace } = require('./employmentCalculationEvidenceService');
const { calculateIncrementalEmploymentTime } = require('./employmentTimeIncrementalEvidence');
const { addDays, monday, localBoundary } = require('./employmentTimeIntervals');
const { regression30, range } = require('./fixtures/employmentTimeCalculationFixtures');

const oid = value => new mongoose.Types.ObjectId(value.toString(16).padStart(24, '0'));
const team = 'SYNTHETIC_1404';
const company = String(oid(1)), sibling = String(oid(2)), foreign = String(oid(3));
const afm = '123456789';
const branch = '0001';
const from = '2026-08-31';
const through = '2026-09-06';
const asOf = Date.parse('2026-10-10T12:00:00Z') / 1000;
const scope = { team, company_kod: company, ypokatasthma: branch,
    period_start: new Date('2026-09-01'), period_end: new Date('2026-09-30') };
const previous = { ...scope, period_start: new Date('2026-08-01'), period_end: new Date(from) };
const term = { type: 'FULL', workdays: 5, regime: 'GENERAL' };
const employee = { _id: oid(11), ...scope, afm, kodikos: '001', hmeromhnia_proslhpshs: new Date('2026-01-01'),
    kathestos_apasxolhshs: '0', typos_apasxolhshs: '0', hmeres_ergasias_ebdomadas: 5,
    ores_ergasias_ebdomadas: 40, mo_oron_hmerhsias_ergasias: 8,
    dialleima_entos_ektos_orarioy: false, dialleima_se_lepta: 45 };
const equals = (value, wanted) => {
    if (wanted instanceof Date || wanted?._bsontype) return String(value) === String(wanted);
    if (value?._bsontype) return String(value) === String(wanted);
    return value === wanted;
};
function matches(document, filter) {
    return Object.entries(filter).every(([key, condition]) => {
        if (key === '$or') return condition.some(item => matches(document, item));
        if (key === '$and') return condition.every(item => matches(document, item));
        const value = key.split('.').reduce((result, part) => result?.[part], document);
        if (condition == null) return value == null;
        if (typeof condition !== 'object' || condition instanceof Date || condition._bsontype)
            return equals(value, condition);
        return Object.entries(condition).every(([op, expected]) => {
            if (op === '$in') return expected.some(item => equals(value, item));
            if (op === '$nin') return expected.every(item => !equals(value, item));
            if (op === '$ne') return !equals(value, expected);
            if (op === '$gte') return value >= expected;
            if (op === '$lte') return value <= expected;
            if (op === '$lt') return value < expected;
            if (op === '$exists') return (value !== undefined) === expected;
            return false;
        });
    });
}

const clone = value => mongoose.mongo.BSON.deserialize(mongoose.mongo.BSON.serialize({ value })).value;
function cursor(values, options = {}) {
    let rows = values.map(clone);
    const applySort = sorting => {
        for (const [field, direction] of Object.entries(sorting ?? {}).reverse()) {
            rows.sort((a, b) => direction * (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0));
        }
    };
    applySort(options.sort);
    return { sort(fields) { applySort(fields); return this; }, project() { return this; },
        async toArray() { return rows; }, async *[Symbol.asyncIterator]() { yield* rows; } };
}

function schedule(date, extra = {}) {
    return { ...scope, _id: oid(Number(date.replaceAll('-', ''))), kodikos: '001', hmeromhnia: new Date(date),
        kathgoria_ergasias: 'ΕΡΓ', cards_apo_ora_01: '08:00', cards_eos_ora_01: '16:10',
        apo_ora_01: '08:00', eos_ora_01: '16:00', ergani_pipeline: { cards_pending: false }, ...extra };
}

function work(date, minutes) {
    return { verified: true, reference: 'attendance:' + date, coverage: 'CERTIFIED', role: 'REGULAR',
        terms: term, intervals: [range(date, '08:00', minutes)] };
}

function snapshotRow(minutes) {
    return schedule(from, { is_locked: true, cards_eos_ora_01: '15:40',
        effective_profile_resolved: { ...employee, dialleima_se_lepta: 0 },
        employment_time_result: { provenance: { input: work(from, minutes) } },
        ores_pragmatikhs_ergasias_apologistika: minutes / 60 });
}

function protocol(id, { active = true, fromTime = '17:00', toTime = '17:38', environment = 'trial' } = {}) {
    const payload = buildWtoOvertimePayload({ branch, canonicalRows: [{ date: '2026-09-05', afm,
        eponymo: 'ΔΟΚΙΜΗ', onoma: 'Α', f_type: 'ΥΠ', f_from: fromTime, f_to: toTime }] });
    return { _id: oid(id), team, companykod_object: oid(1), ypokatasthma_kodikos: branch,
        environment, submission_code: 'WTOOvA', protocol: String(id), submit_date: new Date('2026-09-07T10:00:00Z'),
        submit_date_text: '2026-09-07T13:00:00+03:00', employment_period_start: new Date('2026-09-05'),
        employment_period_end: new Date('2026-09-05'), is_final: true, submission_status: 'SUCCESS',
        document_status: active ? 'ACTIVE' : 'CANCELLED', request_payload: payload };
}

async function database(t, { corrected = false, corrupt = false, fragmented = false, students = 1 } = {}) {
    assert.equal(mongoose.connection.readyState, 0);
    t.mock.method(mongoose, 'connect', () => assert.fail('Απαγορεύεται σύνδεση πραγματικής βάσης.'));
    const lookup = new Map(), commands = [];
    const storage = mongoose.connection.collection(COLLECTION);
    const snapshot = canonicalize({ snapshot_schema_version: 'employment-period-frozen:v3', scope: previous,
        daily_results: [snapshotRow(corrected ? 430 : 460)], weekly_calculation_context: { rows: [] },
        employees: [employee], applied_repo_transfers: [] });
    const fingerprint = storedFrozenFingerprint(snapshot);
    let doc = { ...previous, _id: oid(20), frozen_snapshot: snapshot,
        snapshot_schema_version: snapshot.snapshot_schema_version, frozen_snapshot_fingerprint: fingerprint };
    if (fragmented) {
        const parts = [];
        const requestId = 'synthetic-request', reason = 'Συνθετικό στιγμιότυπο';
        const staged = await stageEmploymentFrozenSnapshot({ connection: { collection: () => ({
            insertOne: async item => parts.push(item)
        }) }, scope: previous, requestId, reason, snapshot });
        doc = { ...doc, ...staged, request_id: requestId, finalize_reason: reason };
        delete doc.frozen_snapshot;
        if (corrupt) parts[0].rows[0].ores_pragmatikhs_ergasias_apologistika = 999;
        lookup.set(storage, parts);
    }
    const final = { ...previous, _id: oid(21), status: 'FINALIZED', frozen_snapshot_id: doc._id,
        frozen_snapshot_fingerprint: corrupt && !fragmented ? 'incorrect' : fingerprint };
    const correctionResult = canonicalize({ daily_results: [snapshotRow(460)] });
    const packed = corrected && packCorrectiveResult({ ...doc, frozen_snapshot: snapshot },
        { corrected_result: correctionResult, corrected_result_fingerprint: hashCanonical(correctionResult) });
    const loan = schedule('2026-09-02', { is_locked: true,
        ergani_pipeline: { cards_pending: false, employment_loan: { receipt: {} } } });
    lookup.set(CompaniesModel.collection, [{ _id: oid(1), team, afm: '999999999' },
        { _id: oid(2), team, afm: '999999999' }, { _id: oid(3), team: 'FOREIGN', afm: '999999999' }]);
    lookup.set(ErgazomenoiModel.collection, [employee,
        { ...employee, _id: oid(12), company_kod: sibling, kodikos: '002', ypokatasthma: '0003' },
        { ...employee, _id: oid(13), company_kod: foreign, team: 'FOREIGN' },
        ...Array.from({ length: students - 1 }, (_, index) => ({ ...employee,
            _id: oid(index + 300), afm: String(index + 210000000), kodikos: String(index + 100) }))]);
    lookup.set(IstorikoProslhpseonAllagonModel.collection, [{ ...employee, _id: oid(22), afora_allagh_oron_ergasias: true,
        hmeromhnia_isxyos_oron_ergasias_apo: new Date('2026-09-01') }]);
    lookup.set(HistoryAudit.collection, []);
    lookup.set(ProdhlomenaOrariaModel.collection, [schedule(from), schedule('2026-09-01'), loan,
        schedule('2026-02-01', { company_kod: sibling, ypokatasthma: '0003', kodikos: '002', ores_nominhs_yperorias_apologistika: 2 }),
        schedule('2026-02-01', { company_kod: foreign, team: 'FOREIGN', ores_nominhs_yperorias_apologistika: 100 })]);
    lookup.set(PeriodControl.collection, [final]);
    lookup.set(Frozen.collection, [doc]);
    lookup.set(Corrective.collection, corrected ? [{ ...previous, ...packed, _id: oid(23), status: 'CLOSED',
        closed_at: new Date('2026-09-14'), baseline_snapshot_reference: doc._id, baseline_fingerprint: fingerprint }] : []);
    lookup.set(ErgazomenoiErganhModel.collection, [protocol(31), protocol(32), protocol(33, { active: false, fromTime: '16:00' }),
        protocol(34, { environment: 'cross-environment', fromTime: '15:00' })]);
    for (const [collection, rows] of lookup) {
        t.mock.method(collection, 'find', (filter, options) => {
            commands.push(collection.name);
            return cursor(rows.filter(row => matches(row, filter)), options);
        });
    }
    return { commands, snapshot, loan, doc, storage };
}

function runReader(employeeCodes = ['001', 'UNAUTHORIZED']) {
    return loadEmploymentTimeEvidence({ scope, employeeCodes, from, through, asOf, environment: 'trial' });
}

test('real schema reads remain batched while the group grows; approved correction wins over the live row', async t => {
    const { commands, snapshot, loan } = await database(t, { students: 80, corrected: true });
    const before = clone(snapshot);
    const receipt = clone(loan);
    const single = await runReader();
    const count = commands.length;
    const many = await runReader(['001', ...Array.from({ length: 79 }, (_, index) => String(index + 100))]);
    assert.equal(many.size, 80);
    assert.deepEqual([...single.keys()], ['001']);
    assert.equal(commands.length, 2 * count);
    assert.equal(count, 11);
    const result = single.get('001');
    assert.equal(result.contextualByDate.get(from).source.correction, String(oid(23)));
    assert.equal(result.contextualByDate.get(from).row.ores_pragmatikhs_ergasias_apologistika, 460 / 60);
    assert.equal(result.contextualByDate.get('2026-09-02'), undefined);
    assert.equal(result.annualHistory[0].recordedHours.legal.ores_nominhs_yperorias_apologistika, 2);
    assert.equal(result.annualHistory[0].annualLimitConsumptionSeconds, null);
    assert.equal(result.annualCoverageByYear.get('2026').status, 'UNKNOWN');
    assert.equal(result.overtime.annual.length, 0);
    assert.equal(result.overtime.declarations.length, 1);
    assert.equal(result.overtime.declarations[0].protocol, '31');
    assert.equal(result.overtime.declarations[0].end - result.overtime.declarations[0].start, 38 * 60);
    assert.equal(result.sources.declarationMode, 'UNKNOWN');
    assert.equal(result.sources.specialApprovals, 'UNKNOWN');
    assert.deepEqual(snapshot, before);
    assert.deepEqual(loan, receipt);
    console.log('Αναγνώσεις πραγματικών σχημάτων με συνθετικούς οδηγούς', count, 'ανά ομάδα των 1 και 80');
});

test('bad multipart evidence reserves the finalized date, independently of live values', async t => {
    const { commands, storage } = await database(t, { fragmented: true, corrupt: true });
    const batch = await runReader();
    const outcome = batch.get('001');
    assert.deepEqual(outcome.contextualByDate.get(from), { blocked: 'FROZEN_EVIDENCE_UNVERIFIED' });
    assert.equal(commands.filter(name => name === storage.name).length, 2);
    assert.ok(outcome.contextualByDate.has('2026-09-01'));
});

test('#30 uses the verified 460-minute frozen result instead of 490 live minutes and a newer break', async t => {
    const { snapshot, commands, storage } = await database(t, { fragmented: true });
    const before = clone(snapshot);
    const regression = regression30();
    const model = {};
    const previousFlag = process.env[FLAG];
    process.env[FLAG] = 'TRUE';
    try {
        await withSyntheticEmploymentTimeCalculation({ asOf, model, evidenceReadOptions: { environment: 'trial' } }, async () => {
            const context = require('./employmentCalculationEvidenceService').employmentTimeCalculationContext(model);
            const batch = await context.loadEvidenceBatch({ scope, employeeCodes: ['001'], from, through, asOf });
            const evidence = batch.get('001');
            assert.equal(evidence.contextualByDate.get(from).row.effective_profile_resolved.dialleima_se_lepta, 0);
            const newer = evidence.contextualByDate.get('2026-09-01');
            assert.equal(newer.profile.dialleima_se_lepta, 45);
            assert.equal(evidence.contextualByDate.get('2026-09-02'), undefined);
            evidence.attendanceByDate = new Map(regression.days.map(day => [day.date, { ...day,
                verified: true, reference: 'regression:' + day.date,
                intervals: regression.intervals.filter(interval => interval.sourceRef.includes(day.date)) }]));
            const entries = regression.days.map(day => ({ row: schedule(day.date), profile: employee, origin: 'OPEN' }));
            entries[0].row.cards_eos_ora_01 = '16:10';
            const plan = [...buildEmploymentTimeResults({ entries, evidenceByEmployee: batch, from, through, asOf }).values()];
            const sunday = plan.find(row => row.date === through), saturday = plan.find(row => row.date === '2026-09-05');
            assert.equal(plan.some(day => day.date === from), false);
            const actual = 460 * 60 + plan.reduce((seconds, row) => seconds + row.knownActualSeconds, 0);
            assert.deepEqual([actual, sunday.weeklySettlement.generalSeconds, sunday.categories.SIXTH, sunday.premiums.sundaySeconds,
                sunday.categories.OVERWORK, sunday.categories.OVERTIME, saturday.overtime.dailySeconds,
                saturday.weeklySettlement.candidateOverworkSeconds], [3104, 2629, 475, 475, 0, 0, 98, 151].map(x => x * 60));
            assert.equal(saturday.categories.OVERWORK, null);
            assert.equal(commands.filter(name => name === storage.name).length, 2);
            assert.deepEqual(snapshot, before);
        });
    } finally { if (previousFlag === undefined) delete process.env[FLAG]; else process.env[FLAG] = previousFlag; }
});

test('week cache runs only the changed worker/week and neighboring rest evidence', () => {
    const starts = ['2026-08-03', '2026-08-10', '2026-08-17'];
    const last = '2026-08-23';
    const workspace = createEmploymentTimeEvidenceWorkspace();
    const counts = [];
    function fixture() {
        const days = new Map();
        for (let date = starts[0]; date <= last; date = addDays(date, 1)) {
            const row = schedule(date);
            days.set(date, { day: { date, ...work(date, 480) }, source: { reference: String(row._id) },
                entry: { row, origin: 'OPEN' } });
        }
        return days;
    }
    const a = fixture(), b = fixture();
    const evaluate = (code, days, supplied = undefined) => calculateIncrementalEmploymentTime({
        workspace, scopeKey: team, code, supplied, days, holidays: new Set(), from: starts[0], through: last, asOf
    }, input => {
        counts.push([code, input.from]);
        const values = input.days.get(input.from).day.intervals;
        return new Map([[input.from, { asOf: input.asOf, restEvidence: input.rest(input.from),
            intervals: values.map(value => ({ ...value, category: input.from === starts[1] ? 'OVERTIME' : 'REGULAR' })) }]]);
    });
    evaluate('a', a); evaluate('b', b);
    assert.equal(counts.length, 6);
    counts.length = 0;
    evaluate('a', a); evaluate('b', b);
    assert.deepEqual(counts, []);
    a.get('2026-08-12').day.intervals[0].end += 60;
    evaluate('a', a); evaluate('b', b);
    assert.deepEqual(counts, [['a', starts[1]]]);
    counts.length = 0;
    a.get('2026-08-09').day.intervals[0].end += 60;
    evaluate('a', a); evaluate('b', b);
    assert.deepEqual(counts, [['a', starts[0]], ['a', starts[1]]]);

    const checkpoint = (date, usedSeconds) => ({ year: '2026', before: localBoundary(date, 0), usedSeconds,
        complete: true, reference: 'verified-fixture' });
    const overtimeByStart = new Map(starts.map(date => [date, { annual: [checkpoint(date, 120)] }]));
    counts.length = 0;
    evaluate('a', a, { overtimeByStart }); evaluate('b', b);
    assert.deepEqual(counts, [['a', starts[1]]]);
    counts.length = 0;
    overtimeByStart.set(starts[1], { annual: [checkpoint(starts[1], 240)] });
    overtimeByStart.set(starts[2], { annual: [checkpoint(starts[2], 240)] });
    evaluate('a', a, { overtimeByStart }); evaluate('b', b);
    assert.deepEqual(counts, [['a', starts[1]]]);
});

test('missing history preserves verified absence of cards and presence intervals without inventing net time', () => {
    const noCard = schedule('2026-09-03', { cards_apo_ora_01: '', cards_eos_ora_01: '' });
    const present = schedule('2026-09-04');
    const material = { source: { kind: 'OPEN' }, profile: { history_terms_unavailable: true }, origin: 'OPEN' };
    const plan = [...buildEmploymentTimeResults({ entries: [{ ...material, row: noCard }, { ...material, row: present }],
        from: '2026-09-03', through: '2026-09-04', asOf }).values()];
    assert.equal(plan[0].actualSeconds, 0);
    assert.equal(plan[1].actualSeconds, null);
    assert.equal(plan[1].overtime.durationSeconds, null);
    assert.equal(plan[1].provenance.verifiedPresence[0].end - plan[1].provenance.verifiedPresence[0].start, 490 * 60);
    assert.ok(plan[1].pending.includes('HISTORICAL_BREAK_UNVERIFIED'));
});
