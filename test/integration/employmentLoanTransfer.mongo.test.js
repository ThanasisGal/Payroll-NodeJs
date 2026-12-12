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
const { createEmploymentLoanTransferService, collections } = require('../../server/services/ergazomenoi/employmentLoanTransferService');
const { isDateWithinEmploymentReviewPeriod } = require('../../server/services/ergazomenoi/apasxoliseisEmploymentPeriodScopeService');
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { loadIncrementalScope } = require('../../server/services/ergazomenoi/employmentIncrementalScopeService');
const { interimWeekKey } = require('../../server/services/ergazomenoi/employmentInterimScopeService');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const oid = () => new mongoose.Types.ObjectId();
const key = date => date.toISOString().slice(0, 10);
const team = 'SYNTHETIC_LOAN_TRANSFER';
const afm = prefix => prefix + (Array.from(prefix).reduce((sum, digit, index) =>
    sum + Number(digit) * 2 ** (8 - index), 0) % 11 % 10);
const scope = (actor, period_start, period_end) => ({ team, company_kod: actor.company, ypokatasthma: '0000', period_start, period_end });

test('isolated loan publication, identity, authorization, delta, replay, concurrency and frozen corrections', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    await Period.createIndexes();
    const service = createEmploymentLoanTransferService();
    const source = { team, company: String(oid()), user: String(oid()) };
    const target = { team, company: String(oid()), user: String(oid()) };
    const outsider = { ...target, user: String(oid()) };
    const sourceAfm = afm('08700123'), targetAfm = afm('08700124'), personal = afm('08700125');
    const today = new Date();
    const match = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 7));
    const first = new Date(Date.UTC(match.getUTCFullYear(), match.getUTCMonth(), 1));
    const last = new Date(Date.UTC(match.getUTCFullYear(), match.getUTCMonth() + 1, 0));
    const d = number => new Date(Date.UTC(match.getUTCFullYear(), match.getUTCMonth(), number));
    const range = { from: key(d(2)), through: key(d(3)) };
    const committed = new Date();
    await CompaniesModel.collection.insertMany([
        { _id: new mongoose.Types.ObjectId(source.company), team, kod: '1000', eponymia: 'Συνθετική πηγή',
            afm: sourceAfm, users: [new mongoose.Types.ObjectId(source.user)] },
        { _id: new mongoose.Types.ObjectId(target.company), team, kod: '2000', eponymia: 'Συνθετικός προορισμός',
            afm: targetAfm, users: [new mongoose.Types.ObjectId(target.user)] }
    ]);
    const makeEmployee = (actor, sourceSide) => ({ _id: oid(), team, company_kod: actor.company, ypokatasthma: '0000',
        kodikos: sourceSide ? 'B001' : 'A001', hmeromhnia_proslhpshs: new Date(Date.UTC(2020, 0, 1)),
        afm: personal, amka: '12345678901', oristikh_enhmerosh: true, afora_daneismo_ergazomenoy: true,
        typos_ergodoth_daneismoy: sourceSide, hmnia_enarxhs_daneismoy: d(2), hmnia_lhxhs_daneismoy: d(3),
        afm_daneizontos_ergodoth: targetAfm, afm_daneizomenoy_ergodoth: sourceAfm,
        kodikos_ergazomenoy_alloy_ergodoth: sourceSide ? 'A001' : 'B001' });
    const payrollSource = makeEmployee(source, true), payrollTarget = makeEmployee(target, false);
    await ErgazomenoiModel.collection.insertMany([payrollSource, payrollTarget]);
    const sourceScope = scope(source, first, last), targetScope = scope(target, first, last);
    await Period.collection.insertMany([{ ...sourceScope, status: 'OPEN', version: 1, write_fence_version: 0,
        successful_calculation_version: 1, last_successful_calculation_at: committed },
    { ...targetScope, status: 'OPEN', version: 1, write_fence_version: 0 }]);
    const sourceRows = [2, 3].map(date => ({ _id: oid(), team, company_kod: source.company, ypokatasthma: '0000',
        kodikos: 'B001', hmeromhnia: d(date), kathgoria_ergasias_apologistika: 'ΕΡΓ',
        ores_pragmatikhs_ergasias_apologistika: 8, ores_ergasias_apologistika: 8,
        ergani_pipeline: { calculation_pending: false, cards_pending: false } }));
    await ProdhlomenaOrariaModel.collection.insertMany(sourceRows);
    await ProdhlomenaOrariaModel.collection.insertMany([1, 2, 3, 4].map(date => ({ team, company_kod: target.company,
        ypokatasthma: '0000', kodikos: 'A001', hmeromhnia: d(date), ergani_pipeline: { cards_pending: false } })));
    const input = { ...range, code: 'A001', evidence: 'Συνθετική σύμβαση 001' };
    await assert.rejects(service.propose(outsider, input), { code: 'LOAN_ACCESS' });
    await assert.rejects(service.propose(target, { ...input, from: key(d(1)) }), { code: 'LOAN_IDENTITY' });
    await ErgazomenoiModel.collection.updateOne({ _id: payrollSource._id }, { $set: { afm: afm('08700126') } });
    await assert.rejects(service.propose(target, input), { code: 'LOAN_IDENTITY' });
    await ErgazomenoiModel.collection.updateOne({ _id: payrollSource._id }, { $set: { afm: personal } });

    const { agreement } = await service.propose(target, input);
    const selection = { ...range, agreement };
    await assert.rejects(service.preview(target, selection), { code: 'LOAN_ACCESS' });
    await assert.rejects(service.approve(target, { ...input, agreement }), { code: 'LOAN_ACCESS' });
    await service.approve(source, { ...input, agreement });
    await assert.rejects(service.publish(target, selection), { code: 'LOAN_ACCESS' });
    await assert.rejects(service.preview(outsider, selection), { code: 'LOAN_ACCESS' });
    assert.equal((await service.preview(target, selection)).rows[0].state, 'MISSING');
    assert.equal((await service.publish(source, selection)).changed, 2);
    const firstPreview = await service.preview(target, selection);
    const initialReceive = { ...selection, confirmation: firstPreview.confirmation };
    const concurrent = await Promise.all([service.receive(target, initialReceive), service.receive(target, initialReceive)]);
    assert.deepEqual(concurrent.map(result => result.changed).sort(), [0, 2]);
    assert.equal((await service.receive(target, initialReceive)).changed, 0);
    const initialAuditCount = await mongoose.connection.collection(collections.audit).countDocuments({ action: 'RECEIVED' });
    assert.equal(initialAuditCount, 1);
    assert.ok((await service.receivedForReview(target, { ...selection, branch: '0000' })).rows.every(row =>
        row.state === 'RECEIVED' && row.source === 'Συνθετική πηγή'));

    await ProdhlomenaOrariaModel.collection.updateOne({ _id: sourceRows[0]._id },
        { $set: { ores_pragmatikhs_ergasias_apologistika: 9 } });
    const stale = await service.preview(target, selection);
    assert.equal(stale.rows[0].state, 'STALE');
    assert.equal(stale.rows[0].facts, null);
    await assert.rejects(service.receive(target, initialReceive), { code: 'LOAN_PREVIEW_STALE' });
    assert.equal((await service.publish(source, selection)).changed, 1);
    const update = await service.preview(target, selection);
    assert.equal((await service.receive(target, { ...selection, confirmation: update.confirmation })).changed, 1);
    assert.equal(await mongoose.connection.collection(collections.receipts).countDocuments({}), 2);
    assert.equal(isDateWithinEmploymentReviewPeriod(d(2), payrollTarget), false);
    assert.equal(isDateWithinEmploymentReviewPeriod(d(2), payrollSource), true);
    assert.equal(isDateWithinEmploymentReviewPeriod(d(1), payrollTarget), true);
    assert.equal(isDateWithinEmploymentReviewPeriod(d(1), payrollSource), false);
    const scoped = await loadIncrementalScope({ scope: targetScope, from: key(d(1)), through: key(d(4)) });
    assert.deepEqual(scoped.rows.map(row => key(row.hmeromhnia)), [key(d(1)), key(d(4))]);

    const interimInputs = await loadIncrementalScope({ scope: sourceScope, ...range, employeeCode: 'B001' });
    for (const row of sourceRows) {
        const week = interimInputs.weeks.get(interimWeekKey(row));
        await ProdhlomenaOrariaModel.collection.updateOne({ _id: row._id }, { $set: { 'ergani_pipeline.interim': {
            ...range, calculationId: 'synthetic-interim', input_revision: week.inputRevision, available: true,
            fields: { ores_pragmatikhs_ergasias_apologistika: 7 }
        } } });
    }
    assert.equal((await service.publish(source, { ...selection, mode: 'INTERIM' })).changed, 2);
    const interimPreview = await service.preview(target, selection);
    assert.ok(interimPreview.rows.every(row => row.mode === 'INTERIM' && row.facts.ores_pragmatikhs_ergasias_apologistika === 7));
    assert.equal((await service.receive(target, { ...selection, confirmation: interimPreview.confirmation })).changed, 2);

    const frozenRows = [{ ...sourceRows[0], ores_pragmatikhs_ergasias_apologistika: 9 }, sourceRows[1]];
    const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
        scope: sourceScope, employees: [payrollSource], dailyResults: frozenRows });
    const snapshotId = oid();
    await Frozen.collection.insertOne({ _id: snapshotId, ...sourceScope, frozen_snapshot: snapshot, frozen_snapshot_fingerprint });
    await Period.collection.updateOne(sourceScope, { $set: { status: 'FINALIZED', frozen_snapshot_id: snapshotId,
        frozen_snapshot_fingerprint } });
    await service.publish(source, selection);
    const frozenPreview = await service.preview(target, selection);
    await service.receive(target, { ...selection, confirmation: frozenPreview.confirmation });
    const before = await Frozen.collection.findOne({ _id: snapshotId });
    const corrected_result = { daily_results: snapshot.daily_results.map((row, i) => i ? row :
        { ...row, ores_pragmatikhs_ergasias_apologistika: 10 }) };
    await Corrective.collection.insertOne({ ...sourceScope, status: 'CLOSED', closed_at: committed,
        baseline_snapshot_reference: snapshotId, baseline_fingerprint: frozen_snapshot_fingerprint,
        corrected_result_fingerprint: hashCanonical(corrected_result), corrected_result });
    assert.equal((await service.publish(source, selection)).changed, 1);
    const corrected = await service.preview(target, selection);
    assert.equal(corrected.rows[0].mode, 'CORRECTED');
    assert.equal((await service.receive(target, { ...selection, confirmation: corrected.confirmation })).changed, 1);
    await Period.collection.updateOne(targetScope, { $set: { status: 'FINALIZED' } });
    await assert.rejects(service.receive(target, { ...selection, confirmation: corrected.confirmation }), { code: 'LOAN_TARGET_CLOSED' });
    assert.deepEqual(await Frozen.collection.findOne({ _id: snapshotId }), before);
    assert.equal(await ProdhlomenaOrariaModel.countDocuments({ company_kod: target.company }), 4);
    await service.revoke(source, { agreement });
    await assert.rejects(service.preview(target, selection), { code: 'LOAN_ACCESS' });
});
