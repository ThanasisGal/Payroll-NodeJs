'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const Audit = require('../../server/models/apasxoliseisPeriodLifecycleAudit');
const { ErgazomenoiModel, ProdhlomenaOrariaModel: Daily } = require('../../server/models/ergazomenoi');
const { YpokatasthmataModel } = require('../../server/models/companies');
const { PeriodsModel } = require('../../server/models/stathera_arxeia');
const Controller = require('../../server/controllers/ergazomenoi/erganhController');
const { buildCertificationPlan } =
    require('../../server/services/ergazomenoi/employmentHistoricalResultCertification');
const { projectEmploymentOvertime, reviewedHolidayOvertime } =
    require('../../server/services/ergazomenoi/employmentTimeResultProjection');
const { calculateHistoricalFingerprints } =
    require('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
const { hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const binary = process.env.PAYROLL_CERTIFICATION_TEST_MONGOD;

function fixture() {
    return Array.from({ length: 40 }, (_, index) => {
        const date = '2026-10-0' + (index % 4 + 1);
        return { _id: new mongoose.Types.ObjectId(), kodikos: String(Math.floor(index / 4) + 1),
            hmeromhnia: new Date(date), kathgoria_ergasias: 'ΑΝ', repo: true,
            kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true,
            ores_pragmatikhs_ergasias_apologistika: 0, ores_ergasias_apologistika: 0,
            ergani_pipeline: { cards_pending: false, calculation_pending: index >= 9 },
            ...(index >= 9 && { employment_time_result: { date, actualSeconds: 0, recognizedSeconds: 0,
                payableSeconds: 0, coverage: 'CERTIFIED', intervals: [], pending: [],
                weeklySettlement: { week: '2026-09-28', missingDates: [], status: 'DETERMINED', generalSeconds: 0 } } }) };
    });
}

test('approved conservative 120% payroll treatment preserves the unverified declaration', () => {
    const { date, start, end, rate, reason, seconds } = reviewedHolidayOvertime;
    const statusReason = 'DECLARATION_MODE_OR_EVALUATION_UNVERIFIED';
    const interval = { date, start, end, seconds, sourceRef: 'cards', category: 'OVERTIME',
        premiumVariant: 'HOLIDAY', legalStatus: 'INSUFFICIENT_EVIDENCE', submissionStatus: 'NOT_ELIGIBLE', statusReason };
    const row = { ...fixture()[15], kodikos: '0010', repo: false, repo_apologistika: false,
        kathgoria_ergasias_apologistika: 'ΕΡΓ' };
    const result = row.employment_time_result = { ...row.employment_time_result,
        actualSeconds: seconds, intervals: [interval], pending: [statusReason],
        categories: { ADDITIONAL: 0 }, combinations: Object.fromEntries(['OVERWORK', 'CONFIRMED_LEGAL',
            'SPECIAL_APPROVAL', 'CONFIRMED_ILLEGAL', 'BUSINESS_RULE_ILLEGAL', 'AWAITING_DECLARATION',
            'EXPIRED_UNVERIFIED', 'INSUFFICIENT_EVIDENCE'].map(status => [status,
            { DAY: 0, NIGHT: 0, HOLIDAY: status === interval.legalStatus ? seconds : 0, HOLIDAY_NIGHT: 0 }])) };
    const certify = () => buildCertificationPlan({ rows: [row], projected: [row], periodEnd: '2026-10-31' }).days[0].reasons;
    assert.ok(certify().includes(statusReason));
    assert.equal(projectEmploymentOvertime(result).ores_paranomhs_yperorias_argion_apologistika, null);
    interval.payrollTreatment = { rate, reason };
    assert.ok(!certify().includes(statusReason));
    assert.equal(projectEmploymentOvertime(result).ores_paranomhs_yperorias_argion_apologistika, 0.05);
    assert.equal(projectEmploymentOvertime(result).ores_nominhs_yperorias_argion_apologistika, null);
    assert.equal(interval.legalStatus, 'INSUFFICIENT_EVIDENCE');
    assert.equal(interval.submissionStatus, 'NOT_ELIGIBLE');
    assert.equal(interval.declarationRef, undefined);
});

test('holds real V2 differences and uses certified legacy days without changing results', () => {
    const rows = fixture();
    const projected = rows.map(row => ({ ...row }));
    projected[9].search_v2_payable = { seconds: 3600 };
    const plan = buildCertificationPlan({ rows, projected, periodEnd: '2026-10-31' });
    assert.equal(plan.days.length, 40);
    assert.ok(plan.days.slice(0, 9).every(day => day.preserved && !day.reasons.length));
    assert.deepEqual(plan.days[9].reasons, ['EMPLOYMENT_V2_PROJECTION_NOT_STORED']);
    assert.ok(!plan.updates.has(String(rows[9]._id)));
    assert.ok([...plan.updates.values()].every(value =>
        Object.keys(value.update).join() === 'ergani_pipeline.calculation_pending'));
});

test('only defers missing week days which belong to the following month', () => {
    const [row] = fixture().slice(9);
    row.hmeromhnia = new Date('2026-10-31');
    row.employment_time_result.date = '2026-10-31';
    row.employment_time_result.pending = ['WEEKLY_EVIDENCE_INCOMPLETE'];
    const settlement = row.employment_time_result.weeklySettlement = {
        week: '2026-10-26', targetMonth: '2026-11', missingDates: ['2026-11-01'], status: 'PENDING',
        generalSeconds: null, reasons: ['WEEKLY_EVIDENCE_INCOMPLETE']
    };
    const plan = () => buildCertificationPlan({ rows: [row], projected: [row], periodEnd: '2026-10-31' });
    assert.equal(plan().updates.size, 1);
    settlement.missingDates = ['2026-10-30', '2026-11-01'];
    assert.equal(plan().updates.size, 0);
    settlement.missingDates = ['2026-11-01'];
    settlement.targetMonth = '2026-12';
    assert.equal(plan().updates.size, 0);
});

test('a verified unknown prior-month duration stays unknown without blocking current certification', () => {
    const [row] = fixture().slice(9);
    const week = row.employment_time_result.weeklySettlement;
    week.generalSeconds = null;
    week.frozenUnknownDates = ['2026-09-30'];
    week.frozenDays = { '2026-09-30': 'a'.repeat(64) };
    const plan = () => buildCertificationPlan({ rows: [row], projected: [row], periodEnd: '2026-10-31' });
    assert.equal(plan().updates.size, 1);
    assert.equal(week.generalSeconds, null);
    week.frozenDays = {};
    assert.equal(plan().updates.size, 0);
    week.frozenDays = { '2026-10-01': 'a'.repeat(64) };
    week.frozenUnknownDates = ['2026-10-01'];
    assert.equal(plan().updates.size, 0);
});

test('a locked and certified rest day does not carry stale blockers into the recalculated week', () => {
    const [rest, work] = fixture().slice(12, 14);
    rest.is_locked = true;
    Object.assign(rest.employment_time_result, { dayRole: 'REST', pending: ['HISTORICAL_WORK_TERMS_UNVERIFIED'],
        weeklySettlement: { status: 'PENDING', reasons: ['WEEKLY_EVIDENCE_INCOMPLETE'] } });
    const plan = buildCertificationPlan({ rows: [rest, work], projected: [rest, work], periodEnd: '2026-10-31' });
    assert.ok(plan.days.every(day => !day.reasons.length));
    rest.employment_time_result.recognizedSeconds = 1;
    assert.ok(buildCertificationPlan({ rows: [rest, work], projected: [rest, work], periodEnd: '2026-10-31' })
        .days[0].reasons.includes('HISTORICAL_WORK_TERMS_UNVERIFIED'));
});

test('certification, lock and finalization preserve all 40 daily results in isolated MongoDB', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    const models = {
        frozen: Frozen,
        corrective: require('../../server/models/apasxoliseisPeriodCorrectiveCase'),
        posting: require('../../server/models/apasxoliseisCorrectivePayrollPosting'),
        balance: require('../../server/models/apasxoliseisCorrectivePayrollBalance'),
        payroll: require('../../server/models/kinhseis').ApasxolhseisModel
    };
    const { REQUIRED_INDEXES } = require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleIndexGuardService');
    for (const { model, name } of REQUIRED_INDEXES) {
        const [keys, options] = models[model].schema.indexes().find(([, index]) => index.name === name);
        await models[model].collection.createIndex(keys, options);
    }
    const scope = { team: 'SYNTHETIC_CERTIFICATION', company_kod: String(new mongoose.Types.ObjectId()),
        ypokatasthma: '0000', period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
    const actor = { userRole: 'HR', userId: String(new mongoose.Types.ObjectId()), userName: 'Συνθετικός' };
    const identity = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma };
    await db.connection.collection('Companies').insertOne({ _id: new mongoose.Types.ObjectId(scope.company_kod),
        team: scope.team, kod: 'SYN' });
    await YpokatasthmataModel.collection.insertOne({ team: scope.team, companykod_object: scope.company_kod,
        kodikos: scope.ypokatasthma });
    await PeriodsModel.collection.insertOne({ xrhsh: '2026', kodikos: '10', apo: scope.period_start, eos: scope.period_end });
    await ErgazomenoiModel.collection.insertMany(Array.from({ length: 10 }, (_, index) => ({
        ...identity, kodikos: String(index + 1), oristikh_enhmerosh: true,
        hmeromhnia_proslhpshs: new Date('2026-10-01'), hmeromhnia_apoxorhshs: new Date('2026-10-04')
    })));
    await Daily.collection.insertMany(fixture().map(row => ({ ...identity, ...row })));
    const reads = () => Daily.find(identity).sort({ _id: 1 }).lean();
    const stored = await reads();
    const fingerprints = await calculateHistoricalFingerprints({ scope });
    await Period.create({ ...scope, status: 'OPEN', deadline: new Date('2026-11-30'),
        historical_reconstruction_status: 'COMPLETED', historical_reconstruction_version: 42,
        last_historical_reconstruction_request_id: 'historical-v2-synthetic',
        ...Object.fromEntries(['source_fingerprint', 'result_fingerprint', 'dependency_fingerprint', 'holiday_dependency_fingerprint']
            .map(field => ['historical_' + field, fingerprints[field]])) });
    const invoke = async (handler, body, action) => {
        const res = { statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; },
            json(payload) { this.body = payload; return this; } };
        await handler({ session: { ...actor, userTeam: scope.team, companyInUse: scope.company_kod,
            companyKodikos: 'SYN', yearInUse: '2026', periodInUse: '10' }, params: { action },
        method: body ? 'POST' : 'GET', query: { ypokatasthma: scope.ypokatasthma },
        body: body && { ypokatasthma: scope.ypokatasthma, ...body } }, res);
        return res;
    };
    const certify = command => invoke(Controller.certifyEmploymentReviewResult, command);
    const lock = async () => invoke(Controller.transitionEmploymentReviewPeriodControl, {
        reason: 'Συνθετικός έλεγχος', request_id: 'lock-synthetic-certification',
        expected_version: (await Period.findOne(scope).lean()).version
    }, 'lock');
    assert.equal((await lock()).body.code, 'EMPLOYMENT_RESULT_CERTIFICATION_REQUIRED');
    const previewResponse = await certify();
    assert.equal(previewResponse.statusCode, 200, JSON.stringify(previewResponse.body));
    const preview = previewResponse.body;
    assert.equal(preview.can_certify, true);
    assert.equal(preview.pending_days, 31);
    assert.equal(preview.preserved_legacy_days, 9);
    assert.equal(hashCanonical(await reads()), hashCanonical(stored));
    const command = { preview_hash: preview.preview_hash, reason: 'Συνθετική πιστοποίηση' };
    const edited = stored.find(row => row.employment_time_result);
    await Daily.collection.updateOne({ _id: edited._id }, { $set: { 'employment_time_result.recognizedSeconds': 1 } });
    assert.equal((await certify(command)).body.code, 'EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE');
    await Daily.collection.updateOne({ _id: edited._id }, { $set: { 'employment_time_result.recognizedSeconds': 0 } });
    assert.equal((await certify(command)).body.certified, true);
    assert.equal((await certify(command)).body.idempotent, true);
    const after = await reads();
    assert.equal(after.filter(row => row.ergani_pipeline.calculation_pending).length, 0);
    const business = rows => hashCanonical(rows.map(({ ergani_pipeline, ...row }) => row));
    assert.equal(business(after), business(stored));
    assert.equal((await Period.findOne(scope).lean()).status, 'OPEN');
    await Daily.collection.updateOne({ _id: edited._id }, { $set: { 'employment_time_result.payableSeconds': 1 } });
    assert.equal((await lock()).body.code, 'EMPLOYMENT_RESULT_CERTIFICATION_STALE');
    await Daily.collection.updateOne({ _id: edited._id }, { $set: { 'employment_time_result.payableSeconds': 0 } });
    const locked = await lock();
    assert.equal(locked.body.status, 'LOCKED', JSON.stringify(locked.body));
    const finalized = await invoke(Controller.finalizeEmploymentReviewPeriod, { reason: 'Συνθετική οριστικοποίηση',
        request_id: 'finalize-synthetic-certification' });
    assert.equal(finalized.statusCode, 201, JSON.stringify(finalized.body));
    assert.equal((await Period.findOne(scope).lean()).status, 'FINALIZED');
    assert.ok(await Frozen.exists(scope));
    assert.equal(await Audit.countDocuments({ ...scope, event_type: 'HISTORICAL_RESULT_CERTIFICATION' }), 1);
    assert.equal(business(await reads()), business(stored));

    const previous = { ...identity, _id: new mongoose.Types.ObjectId(), kodikos: '1',
        hmeromhnia: new Date('2026-09-30'), ores_ergasias_apologistika: 6,
        ergani_pipeline: { cards_pending: true, calculation_pending: true } };
    await Daily.collection.insertOne(previous);
    const frozenDay = { ...previous, ores_ergasias_apologistika: 0,
        ergani_pipeline: { cards_pending: false, calculation_pending: false } };
    const { loadEmploymentPeriodFrozenSnapshotInput } = Controller.__periodFinalizationTestHooks;
    const input = await loadEmploymentPeriodFrozenSnapshotInput({ session: { companyKodikos: 'SYN', yearInUse: '2026',
        periodInUse: '10' } }, scope, null, { segmented: true, certifiedResult: true,
        certifiedBoundary: { rows: [frozenDay] } });
    assert.deepEqual(input.weeklyDailyResults[0], frozenDay);
    assert.equal(input.dailyResults.length, 40);
    assert.ok(input.writeDependencies.find(([model]) => model === Daily)[1].every(row => row.hmeromhnia >= scope.period_start));
    assert.deepEqual(await Daily.collection.findOne({ _id: previous._id }), previous);

    const correctionScope = { ...scope, period_start: new Date('2026-06-01'), period_end: new Date('2026-06-30') };
    const juneDates = Array.from({ length: 7 }, (_, index) => `2026-06-0${index + 1}`);
    await PeriodsModel.collection.insertOne({ xrhsh: '2026', kodikos: '06', apo: correctionScope.period_start, eos: correctionScope.period_end });
    await ErgazomenoiModel.collection.insertOne({ ...identity, kodikos: '11', oristikh_enhmerosh: true,
        hmeromhnia_proslhpshs: new Date(juneDates[0]), hmeromhnia_apoxorhshs: new Date(juneDates.at(-1)) });
    const terms = { type: 'FULL', workdays: 5, regime: 'GENERAL' };
    const { calculateEmploymentTime } = require('../../server/services/ergazomenoi/employmentTimeCalculationService');
    const baseline = calculateEmploymentTime({ from: juneDates[0], through: juneDates.at(-1),
        intervals: [], days: juneDates.map(date => ({ date, terms, role: 'REST', coverage: 'CERTIFIED',
            declaredSeconds: 0, actualSeconds: 0, recognizedSeconds: 0, payableSeconds: 0 })) });
    await Daily.collection.insertMany(baseline.days.map(day => ({ ...identity, kodikos: '11', hmeromhnia: new Date(day.date),
        kathgoria_ergasias: 'ΑΝ', repo: true, kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true,
        ergani_pipeline: { cards_pending: false, calculation_pending: true },
        employment_time_result: { ...day, dayRole: 'REST', intervals: [], recognizedSeconds: 0, payableSeconds: 0,
            pending: ['WEEKLY_EVIDENCE_INCOMPLETE'], provenance: { input: { verified: true, terms } },
            weeklySettlement: { week: juneDates[0], status: 'PENDING', reasons: ['WEEKLY_EVIDENCE_INCOMPLETE'] } } })));
    const juneBefore = await calculateHistoricalFingerprints({ scope: correctionScope });
    await Period.create({ ...correctionScope, status: 'OPEN', deadline: new Date('2026-07-31'),
        historical_reconstruction_status: 'COMPLETED', historical_reconstruction_version: 1,
        last_historical_reconstruction_request_id: 'historical-v2-synthetic-june',
        ...Object.fromEntries(['source_fingerprint', 'result_fingerprint', 'dependency_fingerprint', 'holiday_dependency_fingerprint']
            .map(field => ['historical_' + field, juneBefore[field]])) });
    const juneSession = { ...actor, userTeam: scope.team, companyInUse: scope.company_kod,
        companyKodikos: 'SYN', yearInUse: '2026', periodInUse: '06' };
    const june = async (handler, body) => {
        const res = { statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; },
            json(payload) { this.body = payload; return this; } };
        await handler({ session: juneSession, method: body ? 'POST' : 'GET', query: { ypokatasthma: '0000' },
            body: body && { ypokatasthma: '0000', ...body } }, res);
        assert.equal(res.statusCode, 200, JSON.stringify(res.body));
        return res.body;
    };
    const v2 = await june(Controller.reviewHistoricalEmploymentV2);
    assert.equal(v2.changes.length, 7);
    assert.ok(v2.days.every(day => day.reasons.length === 0));
    const juneApproval = { approved: true, reason: 'Έγκριση αποτελεσμάτων V2',
        preview_hash: v2.preview_hash, as_of: v2.as_of };
    assert.equal((await june(Controller.reviewHistoricalEmploymentV2, juneApproval)).updated_days, 7);
    assert.equal((await june(Controller.reviewHistoricalEmploymentV2, juneApproval)).alreadyApplied, true);
    const juneCertification = await june(Controller.certifyEmploymentReviewResult);
    assert.equal(juneCertification.can_certify, true);
    assert.equal(juneCertification.updated_days, 7);
    assert.equal((await june(Controller.certifyEmploymentReviewResult, {
        preview_hash: juneCertification.preview_hash, reason: 'Πιστοποίηση αποθηκευμένων διορθώσεων V2'
    })).certified, true);
});
