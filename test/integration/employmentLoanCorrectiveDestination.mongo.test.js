'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { CompaniesModel } = require('../../server/models/companies');
const { ErgazomenoiModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
const LifecycleAudit = require('../../server/models/apasxoliseisPeriodLifecycleAudit');
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { createEmploymentLoanTransferService, collections } = require('../../server/services/ergazomenoi/employmentLoanTransferService');
const { closeCorrectiveCase, buildCorrectiveResult } = require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleService');
const { COLLECTION: partsCollection, stageEmploymentFrozenSnapshot } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
const { packCorrectiveResult } = require('../../server/services/ergazomenoi/employmentCorrectiveSnapshotOverlayService');
const { normalizeAfm } = require('../../server/services/ergazomenoi/daneizomenoiProdhlomenaOrariaUpdateService');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const oid = () => new mongoose.Types.ObjectId();
const day = number => `2025-11-${String(number).padStart(2, '0')}`;
const team = 'SYNTHETIC_LOAN_CORRECTIVE';
const hire = '2020-01-01';
const range = { from: day(10), through: day(11) };
const facts = hours => ({ kathgoria_ergasias_apologistika: 'ΕΡΓ',
    ores_ergasias_apologistika: hours, ores_pragmatikhs_ergasias_apologistika: hours });
const { DAILY_NUMBER_FIELDS } = require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const frozenFacts = { ...Object.fromEntries(DAILY_NUMBER_FIELDS.map(([key]) => [key, 0])), ores_ergasias: 8,
    repo_effective_identity: false, repo_apologistika: false, kyriakes_apologistika: false, argia_apologistika: false,
    adeia_apologistika: false, astheneia_apologistika: false, sixth_day_hours: 0, seventh_day_hours: 0,
    compensation_breakdown_apologistika: { policyVersion: 'synthetic-frozen-v1',
        accumulationRule: 'BASE_ONCE_PREMIUMS_CUMULATIVE', amounts: { grossWorkAmount: null }, components: [] } };
const actualDifference = differences => differences.find(item => item.field === 'ores_pragmatikhs_ergasias_apologistika');
const afm = prefix => prefix + (Array.from(prefix).reduce((sum, digit, index) =>
    sum + Number(digit) * 2 ** (8 - index), 0) % 11 % 10);
const now = new Date();
const frozenAt = new Date('2025-12-01T10:00:00Z');

test('approved borrowed correction uses an active destination case without mutating either frozen result', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    await Corrective.createIndexes();
    const store = key => mongoose.connection.collection(collections[key]);
    const service = createEmploymentLoanTransferService();
    const sourceActor = { team, company: String(oid()), user: String(oid()), role: 'HR' };
    const targetActor = { team, company: String(oid()), user: String(oid()), role: 'HR' };
    const outsider = { ...targetActor, user: String(oid()) };
    const personal = afm('08700128');
    const companyDoc = actor => ({ _id: new mongoose.Types.ObjectId(actor.company), team,
        users: [new mongoose.Types.ObjectId(actor.user)], eponymia: 'Συνθετική εταιρεία' });
    await CompaniesModel.collection.insertMany([companyDoc(sourceActor), companyDoc(targetActor)]);
    const makeSide = async (actor, code) => {
        const employee = { _id: oid(), team, company_kod: actor.company, ypokatasthma: '0000', kodikos: code,
            hmeromhnia_proslhpshs: new Date(hire), oristikh_enhmerosh: true, afm: personal };
        await ErgazomenoiModel.collection.insertOne(employee);
        return { employee, side: { company: actor.company, employee: String(employee._id), code, branch: '0000', hire,
            identity: hashCanonical([normalizeAfm(personal), String(employee._id)]) } };
    };
    const source = await makeSide(sourceActor, 'B001');
    const target = await makeSide(targetActor, 'A001');
    const scope = side => ({ team, company_kod: side.company, ypokatasthma: side.branch,
        period_start: new Date(day(1)), period_end: new Date(day(30)) });
    const row = (side, date, hours) => ({ _id: oid(), team, company_kod: side.company, ypokatasthma: side.branch,
        kodikos: side.code, hmeromhnia: new Date(date), ...frozenFacts, ...facts(hours) });
    const seal = async (identity, rows, segmented = false) => {
        const period = scope(identity.side);
        const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
            scope: period, dailyResults: rows, employees: [identity.employee]
        });
        const request_id = 'synthetic-target-freeze', finalize_reason = 'Συνθετικό πάγωμα';
        const storage = segmented ? await stageEmploymentFrozenSnapshot({ connection: mongoose.connection, scope: period,
            requestId: request_id, reason: finalize_reason, snapshot }) : { _id: oid(), frozen_snapshot: snapshot };
        const doc = { ...storage, ...period, request_id, finalize_reason, frozen_snapshot_fingerprint };
        await Frozen.collection.insertOne(doc);
        await Period.collection.insertOne({ ...period, status: 'FINALIZED', version: 5, write_fence_version: 6,
            finalized_at: frozenAt, frozen_snapshot_id: doc._id, frozen_snapshot_fingerprint });
        return { period, doc, snapshot };
    };
    const sealedSource = await seal(source, [row(source.side, day(10), 8), row(source.side, day(11), 8)]);
    const sealedTarget = await seal(target, [row(target.side, day(9), 8)], true);
    const targetBefore = await Frozen.collection.findOne({ _id: sealedTarget.doc._id });
    const parts = mongoose.connection.collection(partsCollection);
    const partIds = targetBefore.storage_manifest.parts.map(part => part.id);
    const partsBefore = await parts.find({ _id: { $in: partIds } }).sort({ _id: 1 }).toArray();
    const sourceBefore = await Frozen.collection.findOne({ _id: sealedSource.doc._id });
    const targetControlBefore = await Period.collection.findOne(sealedTarget.period);
    const agreement = hashCanonical([source.side, target.side, range]);
    await store('agreements').insertOne({ _id: agreement, team, source: source.side, target: target.side,
        ...range, state: 'APPROVED' });

    const receiptKey = date => hashCanonical([team, targetActor.company, target.side.employee, hire, date]);
    const receipts = [day(10), day(11)].map(date => ({ _id: receiptKey(date), team, agreement, company: targetActor.company,
        employee: target.side.employee, code: target.side.code, branch: '0000', employment: hire, source: sourceActor.company,
        day: date, mode: 'FINALIZED', facts: facts(8), revision: hashCanonical(['FINALIZED', date, facts(8)]),
        sourceVersion: [String(sealedSource.doc._id), sealedSource.doc.frozen_snapshot_fingerprint],
        receivedAt: new Date('2025-12-01T09:00:00Z'), receivedBy: targetActor.user }));
    await store('receipts').insertMany(receipts);
    const sourceCase = async (version, hours) => {
        const corrected_result = { daily_results: sealedSource.doc.frozen_snapshot.daily_results.map(item =>
            item.hmeromhnia.slice(0, 10) === day(10) ? { ...item, ...facts(hours) } : item) };
        await Corrective.collection.insertOne({ ...sealedSource.period, case_id: `source-${version}`,
            status: 'CLOSED', closed_at: new Date(+now + version), baseline_snapshot_reference: sealedSource.doc._id,
            baseline_fingerprint: sealedSource.doc.frozen_snapshot_fingerprint, corrected_result,
            corrected_result_fingerprint: hashCanonical(corrected_result) });
        await service.publish(sourceActor, { agreement, ...range });
    };
    const selection = { agreement, ...range };
    await sourceCase(1, 9);
    await assert.rejects(service.previewCorrective(targetActor, selection), { code: 'LOAN_CORRECTIVE_CASE_REQUIRED' });
    const newTargetCase = async case_id => Corrective.collection.insertOne({ ...sealedTarget.period, case_id,
        status: 'ACTIVE', result_version: 0, baseline_snapshot_reference: sealedTarget.doc._id,
        baseline_fingerprint: sealedTarget.doc.frozen_snapshot_fingerprint });
    await newTargetCase('destination-one');
    await assert.rejects(service.previewCorrective(outsider, selection), { code: 'LOAN_ACCESS' });
    await assert.rejects(service.previewCorrective({ ...targetActor, role: 'EMPLOYEE' }, selection), { code: 'LOAN_ACCESS' });
    await assert.rejects(service.receiveCorrective(targetActor, selection), { code: 'LOAN_PREVIEW_STALE' });
    await assert.rejects(service.receive(targetActor, selection), { code: 'LOAN_TARGET_CLOSED' });
    await store('receipts').updateOne({ _id: receiptKey(day(10)) }, { $set: { receivedAt: now } });
    await assert.rejects(service.previewCorrective(targetActor, selection), { code: 'LOAN_CORRECTIVE_BASELINE_REQUIRED' });
    await store('receipts').updateOne({ _id: receiptKey(day(10)) }, { $set: { receivedAt: receipts[0].receivedAt } });
    const first = await service.previewCorrective(targetActor, selection);
    assert.deepEqual(first.rows.map(item => [item.day, item.source_case_id, actualDifference(item.differences).difference]), [[day(10), 'source-1', 1]]);
    assert.equal(await store('correctiveApprovals').countDocuments({}), 0);

    await sourceCase(2, 10);
    await assert.rejects(service.receiveCorrective(targetActor, { ...selection, confirmed: true, confirmation: first.confirmation }),
        { code: 'LOAN_PREVIEW_STALE' });
    const current = await service.previewCorrective(targetActor, selection);
    assert.deepEqual(current.rows.map(item => [item.day, item.source_case_id, actualDifference(item.differences).difference]), [[day(10), 'source-2', 2]]);
    const command = { ...selection, confirmed: true, confirmation: current.confirmation };
    const concurrent = await Promise.all([service.receiveCorrective(targetActor, command), service.receiveCorrective(targetActor, command)]);
    assert.deepEqual(concurrent.map(result => result.changed).sort(), [0, 1]);
    assert.equal((await service.receiveCorrective(targetActor, command)).idempotent, true);
    assert.deepEqual(await store('receipts').findOne({ _id: receiptKey(day(11)) }), receipts[1]);
    assert.equal(await store('receipts').countDocuments({}), 2);
    assert.equal(await store('correctiveApprovals').countDocuments({}), 1);
    assert.equal(await store('audit').countDocuments({ action: 'CORRECTIVE_RECEIVED' }), 1);

    const saved = await Corrective.collection.findOne({ case_id: 'destination-one' });
    const [savedDay] = saved.corrected_context.loan_transfer_corrections;
    assert.equal(savedDay.source.case_id, 'source-2');
    assert.equal(savedDay.target.case_id, 'destination-one');
    assert.equal(savedDay.target.baseline, sealedTarget.doc.frozen_snapshot_fingerprint);
    assert.equal(savedDay.target.employment, hire);
    assert.equal(savedDay.before.ores_pragmatikhs_ergasias_apologistika, 8);
    assert.equal(savedDay.after.ores_pragmatikhs_ergasias_apologistika, 10);
    assert.deepEqual(saved.corrected_result.daily_results, []);
    const materialized = await Corrective.findOne({ case_id: 'destination-one' }).lean();
    assert.deepEqual(materialized.corrected_result.daily_results, sealedTarget.snapshot.daily_results);
    assert.deepEqual(saved.corrective_delta.rows, []);
    assert.deepEqual(saved.corrected_result.economic_deferral.obligations.map(item => item.amount), [null]);

    await sourceCase(3, 11);
    const renewed = await service.previewCorrective(targetActor, selection);
    assert.equal(actualDifference(renewed.rows[0].differences).difference, 1);
    await service.receiveCorrective(targetActor, { ...selection, confirmed: true, confirmation: renewed.confirmation });
    const revised = await Corrective.collection.findOne({ case_id: 'destination-one' });
    assert.equal(revised.corrected_context.loan_transfer_corrections.length, 1);
    assert.equal(revised.corrected_context.loan_transfer_corrections[0].before.ores_ergasias_apologistika, 8);
    assert.equal(actualDifference(revised.corrected_context.loan_transfer_corrections[0].differences).difference, 3);
    assert.equal(revised.corrected_result.economic_deferral.obligations.length, 1);
    const session = { userId: targetActor.user, userRole: targetActor.role };
    await closeCorrectiveCase({ session, scope: sealedTarget.period, caseId: 'destination-one', reason: 'Συνθετική ολοκλήρωση' });
    await newTargetCase('destination-two');
    const localRows = sealedTarget.snapshot.daily_results.map(item => ({ ...item, ...facts(8.5) }));
    const localCorrection = buildCorrectiveResult({ baselineSnapshot: sealedTarget.snapshot, correctedRows: localRows,
        correctedContext: {}, requiresNewSubmission: true, deadline: frozenAt });
    await Corrective.collection.updateOne({ case_id: 'destination-two' }, { $set: {
        ...packCorrectiveResult({ ...sealedTarget.doc, frozen_snapshot: sealedTarget.snapshot }, localCorrection), result_version: 1
    } });
    await sourceCase(4, 12);
    const next = await service.previewCorrective(targetActor, selection);
    assert.equal(actualDifference(next.rows[0].differences).before, 11);
    assert.equal(actualDifference(next.rows[0].differences).difference, 1);
    await service.receiveCorrective(targetActor, { ...selection, confirmed: true, confirmation: next.confirmation });
    const second = await Corrective.collection.findOne({ case_id: 'destination-two' });
    assert.equal(second.corrected_context.loan_transfer_corrections[0].before_evidence.case_id, 'destination-one');
    assert.deepEqual(second.corrective_delta.rows, localCorrection.corrective_delta.rows);
    assert.deepEqual(second.corrected_result.daily_results, localRows);
    assert.equal(second.requires_new_submission, true);

    assert.deepEqual(await Frozen.collection.findOne({ _id: sealedTarget.doc._id }), targetBefore);
    assert.deepEqual(await parts.find({ _id: { $in: partIds } }).sort({ _id: 1 }).toArray(), partsBefore);
    assert.deepEqual(await Frozen.collection.findOne({ _id: sealedSource.doc._id }), sourceBefore);
    assert.deepEqual(await Period.collection.findOne(sealedTarget.period), targetControlBefore);
    assert.equal(await ProdhlomenaOrariaModel.countDocuments({}), 0);
    assert.equal(await LifecycleAudit.countDocuments({ event_type: 'CORRECTIVE_CALCULATION' }), 3);
});
