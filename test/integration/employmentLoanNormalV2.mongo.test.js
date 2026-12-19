'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { CompaniesModel } = require('../../server/models/companies');
const { ErgazomenoiModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const { employmentLoanTransferDependencies } = require('../../server/controllers/ergazomenoi/erganhController');
const { createEmploymentLoanTransferService, collections, loadMonthlyLoanCoverage } =
    require('../../server/services/ergazomenoi/employmentLoanTransferService');
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { stageEmploymentFrozenSnapshot } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
const { loadIncrementalScope } = require('../../server/services/ergazomenoi/employmentIncrementalScopeService');
const { interimWeekKey } = require('../../server/services/ergazomenoi/employmentInterimScopeService');
const { DAILY_NUMBER_FIELDS } = require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const { dateKeyUtc, getMondaySundayWeekRange } = require('../../server/utils/date/mondaySundayWeek');
const storedTime = require('../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const oid = () => new mongoose.Types.ObjectId();
const date = day => new Date(Date.UTC(2026, 10, day));
const range = { from: dateKeyUtc(date(1)), through: dateKeyUtc(date(30)) };
const team = 'SYNTHETIC_LOAN_NORMAL_V2';
const variants = ['DAY', 'NIGHT', 'HOLIDAY', 'HOLIDAY_NIGHT'];
const statuses = [...new Set(storedTime.columns.flatMap(column => column.statuses))];

function dayResult(day, id) {
    const key = dateKeyUtc(date(day));
    const { weekStartKey, weekEndKey } = getMondaySundayWeekRange(key);
    const leave = day === 2;
    const dayRole = day === 7 ? 'SIXTH' : day === 8 ? 'SEVENTH' : day === 1 ? 'REST' : 'REGULAR';
    const baseDuration = day === 1 || leave ? 0 : 28800;
    const start = Number(date(day)) / 1000 + 8 * 3600;
    const part = (at, seconds, category, extra) => ({ start: at, end: at + seconds, date: key,
        workDate: key, sourceRef: String(id), seconds, category, dayRole, ...extra });
    const base = dayRole === 'REGULAR' ? 'REGULAR' : dayRole;
    const intervals = baseDuration ? [part(start, baseDuration, base, { sunday: dayRole === 'SEVENTH' })] : [];
    const combinations = Object.fromEntries(statuses.map(status =>
        [status, Object.fromEntries(variants.map(variant => [variant, 0]))]));
    if (day === 9) {
        for (const [index, legalStatus] of ['CONFIRMED_LEGAL', 'SPECIAL_APPROVAL', 'CONFIRMED_ILLEGAL'].entries()) {
            intervals.push(part(start + baseDuration + index * 1200, 1200, 'OVERTIME',
                { legalStatus, premiumVariant: 'DAY' }));
            combinations[legalStatus].DAY = 1200;
        }
    }
    if (day === 15) {
        const night = part(start + baseDuration, 1800, 'OVERTIME',
            { legalStatus: 'CONFIRMED_LEGAL', premiumVariant: 'HOLIDAY_NIGHT', night: true, sunday: true });
        intervals.push(night);
        combinations.CONFIRMED_LEGAL.HOLIDAY_NIGHT = night.seconds;
    }
    const knownCombinations = structuredClone(combinations);
    if (day === 30) {
        intervals.push(part(start + baseDuration, 1800, 'UNRESOLVED',
            { reason: 'WEEKLY_EVIDENCE_INCOMPLETE', premiumVariant: 'DAY' }));
        for (const status of statuses) combinations[status].DAY = null;
    }
    const actualSeconds = intervals.reduce((total, span) => total + span.seconds, 0);
    return { version: 'employment-time:v1', ruleVersion: 'GR-employment-time:2026-10:v6',
        unit: 'seconds', timeZone: 'Europe/Athens', date: key, coverage: 'CERTIFIED', dayRole,
        actualSeconds, declaredSeconds: day === 1 ? 0 : 28800,
        recognizedSeconds: leave ? 0 : actualSeconds, payableSeconds: leave ? 28800 : actualSeconds,
        categories: { ADDITIONAL: 0, SIXTH: dayRole === 'SIXTH' ? baseDuration : 0,
            SEVENTH: dayRole === 'SEVENTH' ? baseDuration : 0 },
        premiums: { nightSeconds: day === 15 ? 1800 : 0 }, intervals, combinations, knownCombinations,
        provenance: { payable: { deductibleAbsenceSeconds: 0 } },
        weeklySettlement: { week: weekStartKey, targetMonth: weekEndKey.slice(0, 7),
            status: day === 30 ? 'PENDING' : 'DETERMINED', generalSeconds: day === 30 ? null : 0,
            reasons: day === 30 ? ['WEEKLY_EVIDENCE_INCOMPLETE'] : [],
            missingDates: day === 30 ? ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
                '2026-12-05', '2026-12-06'] : [] } };
}

function expectedFacts(result, day) {
    const hours = seconds => seconds / 3600;
    const overtime = Object.fromEntries(storedTime.columns.map(({ field, variant, statuses }) => {
        const seconds = statuses.map(status => result.combinations[status][variant]);
        return [field, seconds.includes(null) ? null : hours(seconds.reduce((sum, value) => sum + value, 0))];
    }));
    return {
        ...overtime,
        ores_ergasias: hours(result.declaredSeconds),
        ores_pragmatikhs_ergasias_apologistika: hours(result.actualSeconds),
        ores_ergasias_apologistika: hours(result.payableSeconds),
        ores_adeias_pistomenes_apologistika: day === 2 ? 8 : 0,
        ores_ektakths_oroadeias_apologistika: 0, ores_argias_pistomenes_apologistika: 0,
        hmeres_apoysias_apologistika: 0, ores_apoysias_base_apologistika: 0,
        ores_apoysias_apologistika: 0, ores_nyxtas_apologistika: day === 15 ? 0.5 : 0, ores_argion_ergasia_apologistika: 0,
        ores_argion_prosayxhsh_apologistika: day === 8 ? 8 : day === 15 ? 0.5 : 0, ores_prostheths_ergasias_apologistika: 0,
        sixth_day_hours: day === 7 ? 8 : 0, seventh_day_hours: day === 8 ? 8 : 0
    };
}

test('normal November V2 publication, receipt and frozen version in isolated MongoDB', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    await Period.createIndexes();
    const daily = ProdhlomenaOrariaModel.collection;
    const publications = mongoose.connection.collection(collections.publications);
    const receipts = mongoose.connection.collection(collections.receipts);
    const service = createEmploymentLoanTransferService(mongoose.connection, employmentLoanTransferDependencies);
    const actors = ['B001', 'A001'].map((code, index) => ({ team, code, company: String(oid()), user: String(oid()),
        afm: ['087001239', '087001240'][index] }));
    const [borrower, lender] = actors;
    const people = actors.map((actor, index) => ({ team, _id: oid(), company_kod: actor.company, kodikos: actor.code,
        ypokatasthma: '0000', afm: '087001252', oristikh_enhmerosh: true, hmeromhnia_proslhpshs: date(1),
        afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: index === 0,
        hmnia_enarxhs_daneismoy: date(1), hmnia_lhxhs_daneismoy: date(30),
        afm_daneizontos_ergodoth: lender.afm, afm_daneizomenoy_ergodoth: borrower.afm,
        kodikos_ergazomenoy_alloy_ergodoth: actors[1 - index].code }));
    await CompaniesModel.collection.insertMany(actors.map((actor, index) => ({ _id: new mongoose.Types.ObjectId(actor.company),
        team, kod: index ? '2000' : '1000', afm: actor.afm, users: [new mongoose.Types.ObjectId(actor.user)] })));
    await ErgazomenoiModel.collection.insertMany(people);
    const [sourceScope, targetScope] = actors.map(actor => ({ team, company_kod: actor.company, ypokatasthma: '0000',
        period_start: date(1), period_end: date(30) }));
    const deadline = new Date();
    deadline.setUTCDate(deadline.getUTCDate() + 30);
    await Period.collection.insertMany([sourceScope, targetScope].map(scope =>
        ({ ...scope, status: 'OPEN', version: 1, write_fence_version: 0, deadline })));
    const zeroHours = Object.fromEntries(DAILY_NUMBER_FIELDS.map(([field]) => [field, 0]));
    const rows = Array.from({ length: 30 }, (_, index) => {
        const day = index + 1;
        const id = oid();
        return { ...zeroHours, _id: id, team, company_kod: borrower.company, ypokatasthma: '0000', kodikos: borrower.code,
            hmeromhnia: date(day), kathgoria_ergasias_apologistika: '', ores_ergasias: 99,
            ores_pragmatikhs_ergasias_apologistika: 99, ores_ergasias_apologistika: 99,
            sixth_day_hours: 0, seventh_day_hours: 0, compensation_breakdown_apologistika: null,
            repo_apologistika: day === 1, repo_effective_identity: day === 1, kyriakes_apologistika: day === 8,
            argia_apologistika: false, adeia_apologistika: day === 2, astheneia_apologistika: false,
            ...(day === 2 && { kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' }),
            ergani_pipeline: { calculation_pending: false, cards_pending: false }, employment_time_result: dayResult(day, id) };
    });
    await daily.insertMany(rows);
    const previous = { _id: oid(), team, company_kod: lender.company, kodikos: lender.code, ypokatasthma: '0000',
        hmeromhnia: date(0), is_locked: true, ores_ergasias_apologistika: 7 };
    await daily.insertOne(previous);
    const evidence = 'Συνθετική συμφωνία V2';
    const { agreement } = await service.propose(lender, { ...range, code: lender.code, evidence });
    await service.approve(borrower, { agreement, evidence });

    const interim = { agreement, from: dateKeyUtc(date(2)), through: dateKeyUtc(date(8)), mode: 'INTERIM' };
    await t.test('current interim result is published and received before any monthly success', async () => {
        const evidence = await loadIncrementalScope({ scope: sourceScope, ...interim, employeeCode: borrower.code });
        for (const row of rows.slice(1, 8)) {
            const week = evidence.weeks.get(interimWeekKey(row));
            await daily.updateOne({ _id: row._id }, { $set: { 'ergani_pipeline.interim': {
                from: interim.from, through: interim.through, calculationId: 'approved-interim',
                input_revision: week.inputRevision, available: true, fields: row
            } } });
        }
        assert.equal((await service.publish(borrower, interim)).changed, 7);
        const preview = await service.preview(lender, interim);
        assert.equal(preview.completeness.ready, 7);
        assert.deepEqual(preview.completeness.modes, ['INTERIM']);
        assert.equal(preview.rows[0].facts.ores_ergasias_apologistika, 8);
        assert.equal((await service.receive(lender, { ...interim, confirmation: preview.confirmation })).changed, 7);
    });

    const selection = { ...range, agreement };
    const position = await loadIncrementalScope({ scope: sourceScope, ...range, monthly: true, verifyMonthlyLoanCoverage: true });
    const calculation = 'normal-v2-november';
    await Period.collection.updateOne(sourceScope, { $set: { successful_calculation_version: 1,
        last_successful_calculation_id: calculation, last_successful_calculation_at: new Date('2026-12-01T10:00:00Z'),
        incremental_month_calculation_id: calculation, incremental_month_revision: position.monthlyRevision } });
    const lockedBefore = await daily.findOne({ _id: previous._id });
    const lockedScope = { ...targetScope, period_start: new Date('2026-10-01'), period_end: date(0) };
    await Period.collection.insertOne({ ...lockedScope, status: 'LOCKED', version: 3, write_fence_version: 2 });
    const lockedPeriod = await Period.collection.findOne(lockedScope);
    await t.test('monthly 30/30, exact data, totals, concurrent and repeat receipt', async () => {
        assert.equal((await service.publish(borrower, selection)).changed, 30);
        assert.equal((await service.publish(borrower, selection)).changed, 0);
        const preview = await service.preview(lender, { ...selection, page: 'all' });
        assert.equal(preview.targetMode, 'NORMAL');
        assert.equal(preview.completeness.ready, 30);
        assert.deepEqual(preview.completeness.modes, ['APPROVED']);
        assert.ok(preview.completeness.pendingWeeks.includes('2026-11-30'));
        const expected = rows.map((row, i) => expectedFacts(row.employment_time_result, i + 1));
        for (const [i, { facts }] of preview.rows.entries()) {
            const original = rows[i].employment_time_result;
            assert.deepEqual(facts.employment_time_result, original);
            assert.deepEqual(Object.fromEntries(Object.keys(expected[i]).map(field => [field, facts[field]])), expected[i]);
        }
        assert.equal(preview.rows[1].facts.kathgoria_adeias_apologistika, 'ΑΔΚΑΝ');
        assert.equal(preview.rows[8].facts.compensation_breakdown_apologistika.amounts, null);
        for (const [field, total] of Object.entries(preview.totals)) {
            if (!Object.hasOwn(expected[0], field)) continue;
            const values = expected.map(facts => facts[field]);
            const type = preview.columns.find(column => column.key === field).type;
            assert.equal(total, values.includes(null) ? null : values.reduce((sum, value) =>
                sum + (type === 'hours' ? Math.round(value * 60) : value), 0), field);
        }
        const approval = { ...selection, confirmation: preview.confirmation };
        const results = await Promise.all([service.receive(lender, approval), service.receive(lender, approval)]);
        assert.deepEqual(results.map(result => result.changed).sort((a, b) => a - b), [0, 30]);
        assert.equal((await service.receive(lender, approval)).changed, 0);
        const stored = await receipts.find({ agreement }).sort({ day: 1 }).toArray();
        const materialized = await daily.find({ company_kod: lender.company, hmeromhnia: { $gte: date(1) } }).sort({ hmeromhnia: 1 }).toArray();
        assert.equal(materialized.length, 30);
        assert.equal(stored.length, 30);
        for (const [i, { facts }] of preview.rows.entries()) {
            assert.deepEqual(stored[i].facts, facts);
            assert.deepEqual(Object.fromEntries(Object.keys(facts).map(field => [field, materialized[i][field]])), facts);
        }
        assert.equal((await loadMonthlyLoanCoverage({ connection: mongoose.connection, scope: targetScope })).length, 30);
        const { getTotalValues } = require('../../server/controllers/Kinhseis/kinhseisController');
        const { generateWorkFactsForEmployeePeriod } = require('../../server/services/kinhseis/workFactsPrecalcService');
        const payroll = await getTotalValues(team, lender.company, '0000', lender.code, range.from, range.through);
        const facts = await generateWorkFactsForEmployeePeriod({ team, company_kod: lender.company, kodikos: lender.code,
            ypokatasthma: '0000', apo: range.from, eos: range.through, asOfDate: '2026-12-19' });
        const payable = expected.reduce((sum, day) => sum + day.ores_ergasias_apologistika, 0);
        const actual = expected.reduce((sum, day) => sum + day.ores_pragmatikhs_ergasias_apologistika, 0);
        assert.equal(payroll.total_ores_ergasias, payable);
        assert.equal(payroll.total_ores_pragmatikhs_ergasias, actual);
        assert.equal(payroll.total_ores_adeias_pistomenes, 8);
        assert.equal(payroll.total_sixth_day_hours, 8);
        assert.equal(payroll.total_seventh_day_hours, 8);
        assert.equal(payroll.total_ores_nomimhs_yperorias, null);
        assert.equal(facts.status, 'READY', JSON.stringify(facts.warnings));
        assert.equal(facts.dailyFacts.length, 30);
        assert.equal(new Set(facts.dailyFacts.map(day => day.date)).size, 30);
        assert.equal(facts.totals.workingHours, payable);
        assert.equal(facts.totals.actualWorkHours, actual);
        assert.equal(facts.totals.leaveHours, 8);
        assert.equal(facts.totals.sixthDayHours, 8);
        assert.equal(facts.totals.seventhDayHours, 8);
        assert.equal(facts.totals.ores_nominhs_yperorias_apologistika, null);
        assert.deepEqual(facts.weeklyCarryOverDifferences, []);

    });

    await t.test('rejects altered source, missing card coverage and altered publication', async () => {
        const day = { ...selection, through: selection.from };
        await daily.updateOne({ _id: rows[0]._id }, { $set: { 'employment_time_result.actualSeconds': 1 } });
        assert.equal((await service.preview(lender, day)).rows[0].state, 'STALE');
        await assert.rejects(service.publish(borrower, day), { code: 'LOAN_RESULTS_PENDING' });
        await daily.updateOne({ _id: rows[0]._id }, { $set: { employment_time_result: rows[0].employment_time_result } });
        await daily.updateOne({ _id: rows[0]._id }, { $set: { 'ergani_pipeline.cards_pending': true } });
        await assert.rejects(service.publish(borrower, day), { code: 'EMPLOYMENT_CALCULATION_INPUTS_CHANGED' });
        await daily.updateOne({ _id: rows[0]._id }, { $set: { 'ergani_pipeline.cards_pending': false } });
        await daily.updateOne({ _id: rows[0]._id }, { $set: { 'employment_time_result.holidayCreditedSeconds': null } });
        await assert.rejects(service.publish(borrower, day), error => error.code === 'LOAN_RESULTS_PENDING' &&
            error.message.includes('Πιστωμένες ώρες αργίας'));
        await daily.updateOne({ _id: rows[0]._id }, { $set: { employment_time_result: rows[0].employment_time_result } });
        const head = await publications.findOne({ _id: `head:${agreement}:${day.from}` });
        await publications.updateOne({ _id: head.publication }, { $set: { 'facts.ores_ergasias': 89 } });
        await assert.rejects(service.preview(lender, day), { code: 'LOAN_PREVIEW_STALE' });
        await publications.updateOne({ _id: head.publication }, { $set: { 'facts.ores_ergasias': 0 } });
    });

    await t.test('frozen V2, concurrent receipt, downgrade rejection and preserved old rows', async () => {
        const requestId = 'synthetic-v2-finalized';
        const reason = 'Συνθετική οριστικοποίηση V2';
        const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
            scope: sourceScope, employees: [people[0]], dailyResults: rows });
        const frozen = await stageEmploymentFrozenSnapshot({ connection: mongoose.connection, scope: sourceScope,
            requestId, reason, snapshot });
        await Frozen.collection.insertOne({ ...frozen, ...sourceScope, request_id: requestId,
            finalize_reason: reason, frozen_snapshot_fingerprint });
        await Period.collection.updateOne(sourceScope, { $set: { status: 'FINALIZED', frozen_snapshot_id: frozen._id,
            frozen_snapshot_fingerprint } });
        const before = await Frozen.collection.findOne({ _id: frozen._id });
        assert.equal((await service.publish(borrower, selection)).changed, 30);
        const preview = await service.preview(lender, { ...selection, page: 'all' });
        assert.deepEqual(preview.completeness.modes, ['FINALIZED']);
        assert.equal(preview.completeness.ready, 30);
        const approval = { ...selection, confirmation: preview.confirmation };
        const results = await Promise.all([service.receive(lender, approval), service.receive(lender, approval)]);
        assert.deepEqual(results.map(result => result.changed).sort((a, b) => a - b), [0, 30]);
        await assert.rejects(service.publish(borrower, interim), { code: 'LOAN_RESULTS_PENDING' });
        assert.equal(await receipts.countDocuments({ agreement, mode: 'FINALIZED' }), 30);
        assert.equal(hashCanonical(await Frozen.collection.findOne({ _id: frozen._id })), hashCanonical(before));
        assert.deepEqual(await daily.findOne({ _id: previous._id }), lockedBefore);
        assert.deepEqual(await Period.collection.findOne(lockedScope), lockedPeriod);
    });
});
