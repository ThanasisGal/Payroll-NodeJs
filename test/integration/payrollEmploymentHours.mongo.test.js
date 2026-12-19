'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const fs = require('node:fs');
const vm = require('node:vm');
const { frontendSyntheticFunctions } = require('../fixtures/frontendSyntheticFunctions');
const { dateKeyUtc } = require('../../server/utils/date/mondaySundayWeek');
const { projectStoredFrozenReview } = require('../../server/services/ergazomenoi/apasxoliseisStoredReviewReadService');
const { detectPayrollPhasesForDateRange } = require('../../server/services/kinhseis/phaseDetectorService');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const { ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
const { getTotalValues } = require('../../server/controllers/Kinhseis/kinhseisController');
const { loadPayrollWeeklyTimeSettlements, buildReadyWorkFactsPayload } =
    require('../../server/services/kinhseis/workFactsPrecalcService');
const { dailyPayrollHours, resolvePayrollEvidence } = require('../../server/services/kinhseis/payrollEmploymentHoursService');
const { columns } = require('../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { stageEmploymentFrozenSnapshot } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const oid = () => new mongoose.Types.ObjectId();
const variants = ['DAY', 'NIGHT', 'HOLIDAY', 'HOLIDAY_NIGHT'];
const statuses = [...new Set(columns.flatMap(column => column.statuses))];

function stage4Projection() {
    const source = fs.readFileSync(require.resolve('../../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js'), 'utf8');
    const context = {
        EmploymentReviewNumbers: require('../../public/js/ergazomenoi/programmata/employmentReviewNumbers'),
        EmploymentTimeReadProjection: require('../../public/js/ergazomenoi/programmata/employmentTimeReadProjection')
    };
    const code = frontendSyntheticFunctions(source, ['stage4DayValues'], Object.keys(context));
    return vm.runInNewContext(`${code}
stage4DayValues`, context);
}


test('payroll reads frozen V2 hours and detached weekly records without writes', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    const identity = { team: 'SYNTHETIC_PAYROLL_HOURS', company_kod: String(oid()), ypokatasthma: '0000' };
    const scope = { ...identity, period_start: new Date('2026-11-01'), period_end: new Date('2026-11-30') };
    const kodikos = '0001';
    const rows = ['2026-11-01', '2026-11-02', '2026-11-07'].map((day, index) => {
        const id = oid();
        const leave = index === 1;
        const role = ['SEVENTH', 'REGULAR', 'SIXTH'][index];
        const combinations = Object.fromEntries(statuses.map(status =>
            [status, Object.fromEntries(variants.map(variant => [variant, index ? 0 : 60]))]));
        const start = Date.parse(day) / 1000 + 30000;
        const result = { version: 'employment-time:v1', ruleVersion: 'GR-employment-time:2026-10:v6',
            unit: 'seconds', timeZone: 'Europe/Athens', date: day, coverage: 'CERTIFIED',
            dayRole: role, declaredSeconds: 28800,
            actualSeconds: leave ? 0 : 3600, payableSeconds: leave ? 28800 : 3600,
            recognizedSeconds: leave ? 0 : 3600,
            categories: { ADDITIONAL: index ? 0 : 600, SIXTH: role === 'SIXTH' ? 3600 : 0,
                SEVENTH: role === 'SEVENTH' ? 3600 : 0 },
            premiums: { nightSeconds: index ? 0 : 1200 }, combinations,
            provenance: { payable: { deductibleAbsenceSeconds: index ? 0 : null } },
            intervals: leave ? [] : [{ start, end: start + 3600, seconds: 3600, sourceRef: String(id),
                date: day, dayRole: role, sunday: role === 'SEVENTH' }] };
        return { ...identity, _id: id, kodikos, hmeromhnia: new Date(day), employment_time_result: result,
            ores_ergasias_apologistika: 999, ores_pragmatikhs_ergasias_apologistika: 999,
            ores_adeias_pistomenes_apologistika: leave ? 8 : 0, adeia_apologistika: leave,
            ...(leave && { kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' }) };
    });
    const novemberBoundary = { scopeMonth: '2026-11', amount: null, status: 'TIME_SETTLED',
        settlementId: hashCanonical([identity, kodikos, '2026-10-26']),
        resultFingerprint: hashCanonical(['synthetic-certified-november-week']) };
    rows[0].employment_time_result.weeklySettlement = {
        week: '2026-10-26', targetMonth: '2026-11', status: 'DETERMINED', generalSeconds: 148000
    };
    rows[0].employment_time_result.timeSettlementReceipt = novemberBoundary;
    const detachedCode = '0002';
    const facts = { employeeCode: detachedCode, employeeId: String(oid()), week: '2026-10-26', sunday: '2026-11-01',
        scopeMonth: '2026-11', actualSeconds: 150000, generalSeconds: 140400, status: 'TIME_SETTLED', amount: null };
    const settlement = { ...facts, settlementId: hashCanonical([identity, detachedCode, facts.week]),
        resultFingerprint: hashCanonical(facts) };
    const certificate = { calculation_id: 'synthetic-verified-v2', calculation_version: 1 };
    const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({ scope, dailyResults: rows,
        normalResultCertificate: certificate, weeklyTimeSettlements: [settlement] });
    const requestId = 'synthetic-payroll-hours', reason = 'Συνθετικό πιστοποιημένο στιγμιότυπο';
    const frozen = await stageEmploymentFrozenSnapshot({ connection: mongoose.connection, scope, requestId, reason, snapshot });
    await Frozen.collection.insertOne({ ...scope, ...frozen, request_id: requestId, finalize_reason: reason, frozen_snapshot_fingerprint });
    await Period.collection.insertOne({ ...scope, status: 'FINALIZED', frozen_snapshot_id: frozen._id,
        normal_result_certification: certificate, frozen_snapshot_fingerprint });
    const live = rows.map(row => ({ ...row, ergani_pipeline: { calculation_pending: true } }));
    await ProdhlomenaOrariaModel.collection.insertMany(live);
    const before = await Frozen.collection.findOne({ _id: frozen._id });
    const get = code => getTotalValues(identity.team, identity.company_kod, '0000', code, '2026-11-01', '2026-11-30');
    const totals = await get(kodikos);
    assert.equal(totals.total_ores_ergasias, 10);
    assert.equal(totals.total_ores_pragmatikhs_ergasias, 2);
    assert.equal(totals.total_ores_adeias_pistomenes, 8);
    assert.deepEqual(totals.weeklyTimeSettlements, [{ ...novemberBoundary, sunday: '2026-11-01',
        ypokatasthma: '0000', generalSeconds: 148000 }]);
    const october = await getTotalValues(identity.team, identity.company_kod, '0000', kodikos, '2026-10-01', '2026-10-31');
    assert.deepEqual(october, {});
    assert.equal(totals.total_ores_apoysias, null);
    assert.equal(totals.total_sixth_day_hours, 1);
    assert.equal(totals.total_seventh_day_hours, 1);
    const evidence = await resolvePayrollEvidence({ ...identity, kodikos, from: scope.period_start, through: scope.period_end, rows: live });
    const detectorResult = await detectPayrollPhasesForDateRange({ ...identity, kodikos, apo: '2026-11-01',
        eos: '2026-11-07', asOfDate: '2026-12-19', preparedContext: { rows: live, workingTermsHistoryRows: [],
            contractStatusHistoryRows: [], employee: { kodikos, hmeromhnia_proslhpshs: new Date('2026-11-01'),
                karta_ergasias: true, typos_apasxolhshs: 'PLHRHS', hmeres_ergasias_ebdomadas: 5,
                ores_ergasias_ebdomadas: 40 } } });
    const detected = new Map(detectorResult.phases.flatMap(phase => phase.daily).map(day => [day.date, day]));
    const savedSnapshot = await Frozen.findById(frozen._id).lean();
    const reviewed = projectStoredFrozenReview({ snapshot: savedSnapshot.frozen_snapshot, scope, kodikos }).rows;
    const stage4 = stage4Projection();
    const displayFields = { actual: 'actualWorkHours', payable: 'workingHours', absence: 'absenceHours',
        night: 'nightHours', sixth: 'sixthDayHours', seventh: 'seventhDayHours' };
    const seconds = hours => hours === null ? null : Math.round(hours * 3600);
    for (const [raw, fields] of evidence.projected.entries()) {
        const date = raw.employment_time_result.date;
        const row = reviewed.find(entry => dateKeyUtc(entry.hmeromhnia) === date);
        const { display, analysis } = stage4({ ...row, normal_v2_review: true }, 0);
        const payroll = dailyPayrollHours(fields);
        assert.deepEqual(detected.get(date).approvedPayrollHours, payroll);
        assert.deepEqual(row.employment_time_result, raw.employment_time_result);
        for (const [metric, field] of Object.entries(displayFields)) {
            assert.equal(seconds(payroll[field]), display[metric].seconds, date + ' ' + metric);
        }
        assert.equal(seconds(payroll.holidayHours + payroll.holidayWorkHours), display.holiday.seconds, date);
        assert.equal(seconds(payroll.prosthetiErgasiaHours), analysis.additional.seconds, date);
        for (const { field } of columns) {
            assert.equal(seconds(payroll[field]), analysis[field].seconds, date + ' ' + field);
        }
        assert.equal(payroll.leaveHours, date === '2026-11-02' ? 8 : 0);
    }
    const workFacts = buildReadyWorkFactsPayload({ input: { ...identity, kodikos }, normalizedScope: 'MONTHLY', detectorResult });
    assert.equal(workFacts.totals.workingHours, 10);
    assert.equal(workFacts.totals.actualWorkHours, 2);
    assert.equal(workFacts.totals.leaveHours, 8);
    assert.equal(workFacts.totals.absenceHours, null);
    assert.equal(workFacts.totals.sixthDayHours, 1);
    assert.equal(workFacts.totals.seventhDayHours, 1);
    for (const { field } of columns) {
        const key = 'total_' + field.replace(/_apologistika$/, '').replace('nominhs', 'nomimhs');
        const expected = field.includes('paranomhs') ? 2 / 60 : 1 / 60;
        assert.equal(totals[key], expected, key);
        assert.equal(workFacts.totals[field], +expected.toFixed(4), field);
    }
    const detached = await get(detachedCode);
    assert.deepEqual(detached.weeklyTimeSettlements, [{ ...settlement, ypokatasthma: '0000' }]);
    assert.deepEqual(await get(detachedCode), detached);
    assert.deepEqual(await loadPayrollWeeklyTimeSettlements({ ...identity, kodikos: detachedCode,
        apo: '2026-11-01', eos: '2026-11-30' }), detached.weeklyTimeSettlements);
    await t.test('native November–December premium is counted only in the receiving month', async () => {
        const december = { ...identity, period_start: new Date('2026-12-01'), period_end: new Date('2026-12-31') };
        const boundary = { scopeMonth: '2026-12', amount: null, status: 'TIME_SETTLED',
            settlementId: hashCanonical([identity, kodikos, '2026-11-30']),
            resultFingerprint: hashCanonical(['synthetic-certified-december-week']) };
        const date = '2026-12-06';
        const start = Date.parse(date) / 1000 + 30000;
        const combinations = Object.fromEntries(statuses.map(status =>
            [status, Object.fromEntries(variants.map(variant =>
                [variant, status === 'CONFIRMED_LEGAL' && variant === 'HOLIDAY' ? 3600 : 0]))]));
        const receivingRow = { ...rows[2], _id: oid(), hmeromhnia: new Date(date),
            employment_time_result: { ...rows[2].employment_time_result, date, dayRole: 'REGULAR', combinations,
                categories: { ADDITIONAL: 0, SIXTH: 0, SEVENTH: 0 },
                intervals: [{ start, end: start + 3600, seconds: 3600, date, dayRole: 'REGULAR',
                    category: 'OVERTIME', legalStatus: 'CONFIRMED_LEGAL', premiumVariant: 'HOLIDAY',
                    sourceRef: 'synthetic-weekly-premium', sunday: true }],
                weeklySettlement: { week: '2026-11-30', targetMonth: '2026-12', status: 'DETERMINED', generalSeconds: 148000 },
                timeSettlementReceipt: boundary } };
        const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
            scope: december, dailyResults: [receivingRow], normalResultCertificate: certificate });
        const requestId = 'synthetic-receiving-month', reason = 'Συνθετικό τεκμήριο Δεκεμβρίου';
        const frozenDecember = await stageEmploymentFrozenSnapshot({ connection: mongoose.connection, scope: december,
            requestId, reason, snapshot });
        await Frozen.collection.insertOne({ ...december, ...frozenDecember, request_id: requestId,
            finalize_reason: reason, frozen_snapshot_fingerprint });
        await Period.collection.insertOne({ ...december, status: 'FINALIZED', frozen_snapshot_id: frozenDecember._id,
            normal_result_certification: certificate, frozen_snapshot_fingerprint });
        const result = await getTotalValues(identity.team, identity.company_kod, '0000', kodikos, '2026-12-01', '2026-12-31');
        assert.equal(result.total_ores_nomimhs_yperorias_argion, 1);
        assert.equal(result.total_ores_ergasias, 1);
        assert.deepEqual(result.weeklyTimeSettlements, [{ ...boundary, sunday: date, ypokatasthma: '0000', generalSeconds: 148000 }]);
        assert.equal((await get(kodikos)).total_ores_nomimhs_yperorias_argion, 1 / 60);
        assert.deepEqual((await get(kodikos)).weeklyTimeSettlements, totals.weeklyTimeSettlements);
    });
    assert.deepEqual(await Frozen.collection.findOne({ _id: frozen._id }), before);
    assert.deepEqual(await ProdhlomenaOrariaModel.collection.find({}).sort({ hmeromhnia: 1 }).toArray(), live);
});
