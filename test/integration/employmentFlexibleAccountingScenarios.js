'use strict';

const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { calculateEmploymentTime, VERSION, RULE_VERSION } =
    require('../../server/services/ergazomenoi/employmentTimeCalculationService');
const { week, range } = require('../../server/services/ergazomenoi/fixtures/employmentTimeCalculationFixtures');
const { hashCanonical, storedFrozenFingerprint } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { calculateHistoricalFingerprints } =
    require('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
const { loadHistoricalV2FrozenSource } = require('../../server/services/ergazomenoi/employmentHistoricalV2FrozenSource');
const { execute, kind, planFlexibleAccountingReset, resultUpdate } =
    require('../../server/services/ergazomenoi/employmentHistoricalV2BoundedReassessment');
const { buildAutoAttendanceReset, buildFlexibleArrivalComparison } =
    require('../../server/services/ergazomenoi/apasxoliseisAttendanceDerivedScheduleService');
const { projectSearchPayable } = require('../../server/services/ergazomenoi/employmentReviewPayableProjectionService');
const stage4 = require('../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { ProdhlomenaOrariaAuditModel: rowAudit } = require('../../server/models/ergazomenoi');

const id = () => new mongoose.Types.ObjectId();
const hash = data => createHash('sha256').update(data).digest('hex');
const date = '2026-10-02';
const employee = '0004';
const previous = { from: '2026-09-28', through: '2026-09-30' };

function calculate() {
    const dates = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', date, '2026-10-03', '2026-10-04'];
    const input = week([480, 480, 480, 0, 0, 480, 0], { dates, roles: { 3: 'REST', 5: 'REGULAR' } });
    input.intervals.push(range(date, '13:42', 499));
    input.days[4].declaredSeconds = 28800;
    input.days[4].recognizedSeconds = input.days[4].payableSeconds = 29940;
    const calculation = calculateEmploymentTime(input);
    const result = calculation.days.find(day => day.date === date);
    assert.equal(result.categories.OVERWORK, 1140);
    assert.deepEqual(result.combinations.OVERWORK, { DAY: 1080, NIGHT: 60, HOLIDAY: 0, HOLIDAY_NIGHT: 0 });
    return { ...result, version: VERSION, ruleVersion: RULE_VERSION, timeZone: 'Europe/Athens', unit: 'seconds',
        dayRole: 'REGULAR', intervals: calculation.intervals.filter(interval => interval.date === date),
        pending: [], provenance: { boundedReassessment: { reference: 'synthetic-previous',
            flexibleArrival: { shift: 102, after: '13:42–21:42' } } } };
}

function testComparison(row, change, manifest) {
    const opts = { flexibleArrivalMinutes: 120 };
    for (const [arrival, departure, shift] of [
        ['12:00', '20:00', 0], ['13:42', '22:01', 102], ['14:00', '22:00', 120], ['14:01', '22:01', null],
        ['11:59', '19:59', null]
    ]) {
        const input = { ...row, cards_apo_ora_01: arrival, cards_eos_ora_01: departure };
        assert.equal(buildFlexibleArrivalComparison(input, opts)?.shift ?? null, shift);
    }
    const split = { apo_ora_01: '10:00', eos_ora_01: '13:00', apo_ora_02: '16:00', eos_ora_02: '21:00',
        cards_apo_ora_01: '10:30', cards_eos_ora_01: '13:30', cards_apo_ora_02: '16:30', cards_eos_ora_02: '21:49' };
    assert.equal(buildFlexibleArrivalComparison(split, opts).shift, 30);
    assert.equal(buildFlexibleArrivalComparison({ ...split, cards_apo_ora_02: '17:00' }, opts), null);
    assert.equal(buildFlexibleArrivalComparison({ ...split, cards_eos_ora_01: '13:31' }, opts), null);
    assert.equal(buildFlexibleArrivalComparison({ ...split, cards_apo_ora_02: '', cards_eos_ora_02: '' }, opts), null);
    for (const protectedFields of [{ is_locked: true }, { period_finalized: true }, { locked_at: new Date() },
        { egkekrimenh_oroadeia_apologistika: true }, { repo_apologistika: true }, { eos_ora_01_apologistika: '21:48' }]) {
        assert.equal(planFlexibleAccountingReset({ ...row, ...protectedFields }, change, manifest), null);
    }
    const sixthDay = { ...row.employment_time_result, dayRole: 'SIXTH' };
    const sixthRow = { ...row, employment_time_result: sixthDay };
    const resetSixth = resultUpdate(sixthRow, { ...change, result: sixthDay }, manifest);
    assert.deepEqual(resetSixth, {
        ...buildAutoAttendanceReset(),
        employment_time_result: { ...sixthDay, provenance: resetSixth.employment_time_result.provenance }
    });
    assert.equal(planFlexibleAccountingReset(sixthRow, change, manifest), null);
    assert.equal(planFlexibleAccountingReset({ ...sixthRow, cards_apo_ora_01: '14:03' },
        { ...change, result: sixthDay }, manifest), null);
}

async function run(db) {
    const { models, connection } = db;
    const identity = { team: 'SYNTHETIC_FLEXIBLE_ACCOUNTING', company_kod: String(id()), ypokatasthma: '0000' };
    const scope = { ...identity, period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
    await models.companies.collection.insertOne({ _id: new mongoose.Types.ObjectId(identity.company_kod), team: identity.team, kod: 'SYNTHETIC' });
    await models.employees.collection.insertOne({ ...identity, kodikos: employee,
        hmeromhnia_proslhpshs: new Date('2026-01-01'), oristikh_enhmerosh: true });

    const result = calculate();
    const row = { ...identity, _id: id(), kodikos: employee, hmeromhnia: new Date(date),
        kathgoria_ergasias: 'ΕΡΓ', apo_ora_01: '12:00', eos_ora_01: '20:00',
        cards_apo_ora_01: '13:42', cards_eos_ora_01: '22:01', cards_ores_ergasias: 499 / 60,
        ...buildAutoAttendanceReset(), apologistiko_biblio: true, apo_ora_01_apologistika: '13:42', eos_ora_01_apologistika: '21:42',
        is_locked: false, ergani_pipeline: { cards_pending: false, calculation_pending: true },
        employment_time_result: result, ores_pragmatikhs_ergasias_apologistika: 499 / 60 };
    await models.schedule.collection.insertOne(row);

    const frozenScope = { ...identity, period_start: new Date('2026-09-01'), period_end: new Date(previous.through) };
    const frozenRows = ['2026-09-28', '2026-09-29', '2026-09-30'].map(day =>
        ({ ...identity, kodikos: employee, hmeromhnia: day, is_locked: true }));
    const snapshot = { scope: frozenScope, snapshot_schema_version: 'employment-period-frozen:v3', daily_results: frozenRows };
    const frozenId = id(), frozenFingerprint = storedFrozenFingerprint(snapshot);
    const frozenDocument = { ...frozenScope, _id: frozenId, frozen_snapshot: snapshot,
        frozen_snapshot_fingerprint: frozenFingerprint };
    await models.frozen.collection.insertOne(frozenDocument);
    await models.periods.collection.insertOne({ ...frozenScope, status: 'FINALIZED', frozen_snapshot_id: frozenId,
        frozen_snapshot_fingerprint: frozenFingerprint });
    const fingerprints = await calculateHistoricalFingerprints({ scope });
    const controlId = id();
    await models.periods.collection.insertOne({ ...scope, _id: controlId, status: 'OPEN', version: 5, write_fence_version: 2,
        historical_reconstruction_status: 'COMPLETED', historical_reconstruction_version: 1,
        last_historical_reconstruction_request_id: 'synthetic-historical-calculation',
        ...Object.fromEntries(['source_fingerprint', 'result_fingerprint', 'dependency_fingerprint',
            'holiday_dependency_fingerprint'].map(field => ['historical_' + field, fingerprints[field]])) });
    const original = await models.schedule.collection.findOne({ _id: row._id }, { raw: true });
    const frozen = await db.tx(session => loadHistoricalV2FrozenSource({ scope, session, ...previous, employeeCodes: [employee] }));
    const change = { id: String(row._id), employee, date, beforeHash: hash(original), result,
        clearFlexibleAccountingSchedule: true };
    const manifest = { kind, requestId: 'historical-v2-bounded-' + randomUUID(), database: connection.name,
        scope: { ...identity, period_start: '2026-10-01', period_end: '2026-10-31' }, employees: [employee],
        confirmed: { flexibleArrival: { employee, minutes: 120, from: date, to: date }, earlyDepartureTolerance: 30 },
        expectedRevision: 1, expectedPeriodVersion: 5, expectedFence: 2, restDecisions: [],
        approvedCount: 1, changes: [change], backupSha256: hash(original), planHash: hashCanonical([change]),
        previewSha256: hash('synthetic-preview'),
        activeFingerprint: hashCanonical(await models.schedule.find(identity).lean()),
        frozen: { ...previous, provenance: frozen.provenance } };
    testComparison(row, change, manifest);
    const invoke = () => execute({ scope, manifest,
        accessScope: { effectiveTeam: identity.team, companyId: identity.company_kod, ypokatasthma: identity.ypokatasthma },
        actorSession: { userRole: 'HR', userId: String(id()) } });

    const submission = await models.protocols.collection.insertOne({ team: identity.team, companykod_object: new mongoose.Types.ObjectId(identity.company_kod),
        ypokatasthma_kodikos: identity.ypokatasthma, submission_code: 'WTODailyA', submission_status: 'SUCCESS',
        employment_period_start: scope.period_start, employment_period_end: scope.period_end });
    await assert.rejects(invoke, { code: 'FLEXIBLE_ACCOUNTING_ALREADY_SUBMITTED' });
    await models.protocols.deleteOne({ _id: submission.insertedId });
    const manual = await rowAudit.collection.insertOne({ ...identity, prodhlomena_oraria_id: row._id,
        newValues: { apo_ora_01_apologistika: '13:42' } });
    await assert.rejects(invoke, { code: 'FLEXIBLE_ACCOUNTING_MANUALLY_APPROVED' });
    await rowAudit.deleteOne({ _id: manual.insertedId });
    await models.periods.updateOne({ _id: controlId }, { $set: { status: 'FINALIZED' } });
    await assert.rejects(invoke, { code: 'PERIOD_PROTECTED' });
    await models.periods.updateOne({ _id: controlId }, { $set: { status: 'OPEN' } });
    assert.deepEqual(await models.schedule.collection.findOne({ _id: row._id }, { raw: true }), original);

    assert.equal((await invoke()).recordsUpdated, 1);
    const companySequence = async () => (await models.companies.collection.findOne(
        { _id: new mongoose.Types.ObjectId(identity.company_kod) })).employee_history_period_mutation_sequence;
    assert.equal(await companySequence(), 1);
    assert.equal((await invoke()).alreadyApplied, true);
    assert.equal(await companySequence(), 1);
    const saved = await models.schedule.findById(row._id).lean();
    for (const [field, value] of Object.entries(buildAutoAttendanceReset())) assert.equal(saved[field], value, field);
    for (const field of ['actualSeconds', 'payableSeconds', 'categories', 'overtime', 'combinations', 'premiums'])
        assert.deepEqual(saved.employment_time_result[field], result[field]);
    assert.deepEqual(saved.employment_time_result.provenance.boundedReassessment.flexibleArrival,
        { shift: 102, after: '13:42–21:42' });
    assert.equal(await models.audits.countDocuments({ ...scope, event_type: 'CORRECTIVE_CALCULATION' }), 0);
    const [searched] = await projectSearchPayable({ scope, rows: [saved], dependencies: {} });
    assert.deepEqual(searched, saved);
    assert.equal(stage4.read(searched).actual, 29940);
    assert.equal(stage4.read(searched).payable, 29940);
    assert.equal(stage4.read(searched).grouped.overwork, 1140);
    assert.equal(hashCanonical(await models.frozen.collection.findOne({ _id: frozenId })), hashCanonical(frozenDocument));
    console.log('PASS flexible arrival boundaries, split schedules, approved reset transaction, read projection and protections');
}

module.exports = { run };
