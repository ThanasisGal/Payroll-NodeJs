'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { CompaniesModel } = require('../../server/models/companies');
const { ErgazomenoiModel, ProdhlomenaOrariaModel, ErgazomenoiErganhModel } = require('../../server/models/ergazomenoi');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
const { createEmploymentLoanTransferService, collections } = require('../../server/services/ergazomenoi/employmentLoanTransferService');
const { isDateWithinEmploymentReviewPeriod } = require('../../server/services/ergazomenoi/apasxoliseisEmploymentPeriodScopeService');
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { loadIncrementalScope } = require('../../server/services/ergazomenoi/employmentIncrementalScopeService');
const { interimWeekKey } = require('../../server/services/ergazomenoi/employmentInterimScopeService');
const UserModel = require('../../server/models/userModel');
const { UserPrivilegesModel } = require('../../server/models/privileges');
const { createEmploymentLoanTransferController } = require('../../server/controllers/ergazomenoi/employmentLoanTransferController');
const { requireUserPrivilegeAction } = require('../../server/middlewares/requireUserPrivilegeForm');
const { requireCriticalEmploymentDecisionRole } = require('../../server/services/ergazomenoi/apasxoliseisCriticalActionAuthorizationService');
const { authorizeSessionCompany } = require('../../server/middlewares/programmataAccessScope');
const { DAILY_NUMBER_FIELDS } = require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const { calculateHistoricalFingerprints } = require('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
const { stageEmploymentFrozenSnapshot } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const oid = () => new mongoose.Types.ObjectId();
const key = date => date.toISOString().slice(0, 10);
const team = 'SYNTHETIC_LOAN_TRANSFER';
const afm = prefix => prefix + (Array.from(prefix).reduce((sum, digit, index) =>
    sum + Number(digit) * 2 ** (8 - index), 0) % 11 % 10);
const scope = (actor, period_start, period_end) => ({ team, company_kod: actor.company, ypokatasthma: '0000', period_start, period_end });
const certifiedFacts = { ...Object.fromEntries(DAILY_NUMBER_FIELDS.map(([key]) => [key, 0])), ores_ergasias: 8,
    repo_effective_identity: false, repo_apologistika: false, kyriakes_apologistika: false, argia_apologistika: false,
    adeia_apologistika: false, astheneia_apologistika: false, sixth_day_hours: 0, seventh_day_hours: 0,
    compensation_breakdown_apologistika: { policyVersion: 'synthetic-frozen-v1',
        accumulationRule: 'BASE_ONCE_PREMIUMS_CUMULATIVE', amounts: { grossWorkAmount: null }, components: [] } };

test('loan previews and receives credited leave hours from declared daily and hourly evidence', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    await Period.createIndexes();
    const service = createEmploymentLoanTransferService();
    const borrower = { team, company: String(oid()), user: String(oid()), afm: afm('08700123'), code: 'B001' };
    const lender = { team, company: String(oid()), user: String(oid()), afm: afm('08700124'), code: 'A001' };
    await CompaniesModel.collection.insertMany([borrower, lender].map((actor, index) => ({
        _id: new mongoose.Types.ObjectId(actor.company), team, kod: index ? '2000' : '1000',
        afm: actor.afm, users: [new mongoose.Types.ObjectId(actor.user)]
    })));
    const d = day => new Date(Date.UTC(2024, 8, day));
    const employees = [borrower, lender].map((actor, index) => ({ _id: oid(), team, company_kod: actor.company,
        ypokatasthma: '0000', kodikos: actor.code, afm: afm('08700125'), hmeromhnia_proslhpshs: d(1),
        oristikh_enhmerosh: true, afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: index === 0,
        hmnia_enarxhs_daneismoy: d(1), hmnia_lhxhs_daneismoy: d(30),
        afm_daneizontos_ergodoth: lender.afm, afm_daneizomenoy_ergodoth: borrower.afm,
        kodikos_ergazomenoy_alloy_ergodoth: index === 0 ? lender.code : borrower.code }));
    await ErgazomenoiModel.collection.insertMany(employees);
    const sourceScope = scope(borrower, d(1), d(30)), targetScope = scope(lender, d(1), d(30));
    const daily = [
        { kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_pragmatikhs_ergasias_apologistika: 6, ores_ergasias_apologistika: 6 },
        { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ', ores_adeias_pistomenes_apologistika: 0 },
        { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΑΛ', seventh_day_hours: undefined },
        { egkekrimenh_oroadeia_apologistika: true, explicit_hourly_leave_hours: 2.5 },
        { kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' }
    ].map((facts, index) => ({ ...certifiedFacts,
        _id: oid(), team, company_kod: borrower.company, ypokatasthma: '0000', kodikos: borrower.code,
        hmeromhnia: d(index + 1), kathgoria_ergasias_apologistika: '', ores_pragmatikhs_ergasias_apologistika: 0,
        ores_ergasias: 6, ores_ergasias_apologistika: 6, apo_ora_01: '10:00', eos_ora_01: '16:00', ...facts }));
    const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
        scope: sourceScope, employees: [employees[0]], dailyResults: daily,
        calendarFacts: [{ hmeromhnia: key(d(2)), ypokatasthma: '0000', is_holiday: false }],
        policyContext: { rules: [{ policy_code: 'NIGHT_PREMIUM', rate_percent: 25 }] } });
    const requestId = 'synthetic-frozen-v1', reason = 'Συνθετικό στιγμιότυπο';
    const frozen = await stageEmploymentFrozenSnapshot({ connection: mongoose.connection, scope: sourceScope, requestId, reason, snapshot });
    const snapshotId = frozen._id;
    await Frozen.collection.insertOne({ ...frozen, ...sourceScope, request_id: requestId, finalize_reason: reason,
        frozen_snapshot_fingerprint });
    const destinationId = oid();
    await ProdhlomenaOrariaModel.collection.insertOne({ _id: destinationId, team, company_kod: lender.company,
        ypokatasthma: '0000', kodikos: lender.code, hmeromhnia: d(2), ores_ergasias_apologistika: 999,
        perioxh_palaia_timh: 'obsolete', apo_ora_yperories: '20:00', ergani_pipeline: { calculation_pending: true } });
    const historical = await calculateHistoricalFingerprints({ scope: targetScope });
    await Period.collection.insertMany([
        { ...sourceScope, status: 'FINALIZED', frozen_snapshot_id: snapshotId, frozen_snapshot_fingerprint },
        { ...targetScope, status: 'OPEN', version: 1, write_fence_version: 0, historical_reconstruction_status: 'COMPLETED',
            historical_reconstruction_version: 14, historical_reconstruction_completed_at: new Date('2024-10-01T10:00:00Z'),
            historical_dependency_fingerprint: historical.dependency_fingerprint,
            historical_holiday_dependency_fingerprint: historical.holiday_dependency_fingerprint,
            historical_source_fingerprint: historical.source_fingerprint, historical_result_fingerprint: historical.result_fingerprint }
    ]);
    await ProdhlomenaOrariaModel.collection.insertOne({ ...daily[1], ores_ergasias: 3,
        ores_pragmatikhs_ergasias_apologistika: 3, ores_ergasias_apologistika: 3, kathgoria_adeias_apologistika: '' });

    const evidence = 'Συνθετικό τεκμήριο άδειας';
    const { agreement } = await service.propose(lender, { code: lender.code, evidence, from: key(d(1)), through: key(d(30)) });
    await service.approve(borrower, { agreement, evidence });
    const legacy = { from: key(d(1)), through: key(d(1)), agreement };
    const legacyFacts = { kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_pragmatikhs_ergasias_apologistika: 6, ores_ergasias_apologistika: 6 };
    const publications = mongoose.connection.collection(collections.publications);
    const legacyPublication = { _id: `${agreement}:${legacy.from}`,
        agreement, day: legacy.from, mode: 'FINALIZED', facts: legacyFacts,
        sourceVersion: [String(snapshotId), frozen_snapshot_fingerprint],
        revision: hashCanonical(['FINALIZED', legacy.from, legacyFacts]) };
    await publications.insertOne(legacyPublication);
    const previewLegacy = await service.preview(lender, legacy);
    assert.deepEqual(previewLegacy.rows[0].facts, legacyFacts);
    assert.equal(previewLegacy.targetMode, 'HISTORICAL_RECONSTRUCTED');
    assert.equal(previewLegacy.canWrite, false);

    const selection = { agreement, from: key(d(1)), through: key(d(2)) };
    assert.equal((await service.publish(borrower, selection)).changed, 2);
    assert.equal((await service.publish(borrower, selection)).changed, 0);
    assert.deepEqual(await publications.findOne({ _id: legacyPublication._id }), legacyPublication);
    const preview = await service.preview(lender, { ...selection, page: 'all' });
    const regular = preview.rows[1].facts;
    assert.equal(preview.canWrite, true);
    assert.equal(regular.kathgoria_ergasias_apologistika, '');
    assert.equal(regular.kathgoria_adeias_apologistika, 'ΑΔΚΑΝ');
    assert.deepEqual([regular.ores_ergasias, regular.apo_ora_01, regular.eos_ora_01,
        regular.ores_pragmatikhs_ergasias_apologistika, regular.ores_ergasias_apologistika], [6, '10:00', '16:00', 0, 6]);
    assert.equal(preview.columns.filter(({ label }) => /^(Υπερεργασία|Νόμιμη Υπερωρία|Παράνομη Υπερωρία)/.test(label)).length, 12);
    assert.equal(preview.totals.ores_ergasias, 720);
    assert.equal(preview.totals.ores_ergasias_apologistika, 12);
    assert.equal(preview.totals.ores_adeias_pistomenes_apologistika, 360);
    assert.equal(preview.columns.find(column => column.key === 'ores_ergasias_apologistika').type, 'decimalHours');
    assert.equal(regular.compensation_breakdown_apologistika.amounts.grossWorkAmount, null);
    assert.equal(preview.contexts[0].boundary.status, 'PENDING');
    assert.equal(preview.contexts[0].boundary.differences, null);
    assert.equal(preview.contexts[0].policy.rules[0].rate_percent, 25);
    assert.equal(preview.contexts[1].calendar[0].is_holiday, false);
    const receipt = { ...selection, confirmation: preview.confirmation };
    await assert.rejects(service.receive(lender, { ...legacy, confirmation: previewLegacy.confirmation }),
        { code: 'LOAN_PREVIEW_STALE' });
    const concurrent = await Promise.all([service.receive(lender, receipt), service.receive(lender, receipt)]);
    assert.deepEqual(concurrent.map(result => result.changed).sort(), [0, 2]);
    assert.equal((await service.receive(lender, receipt)).changed, 0);
    const stored = await mongoose.connection.collection(collections.receipts).find({ agreement }).sort({ day: 1 }).toArray();
    assert.deepEqual(stored.map(row => row.facts), preview.rows.map(row => row.facts));
    const destination = () => ProdhlomenaOrariaModel.collection.find({ company_kod: lender.company })
        .sort({ hmeromhnia: 1 }).toArray();
    const firstDestination = await destination();
    assert.equal(firstDestination.length, 2);
    assert.deepEqual(firstDestination[1]._id, destinationId);
    assert.equal(firstDestination[1].kodikos, lender.code);
    assert.equal(firstDestination[1].ores_ergasias_apologistika, 6);
    assert.equal(firstDestination[1].apo_ora_yperories, undefined);
    assert.equal(firstDestination[1].perioxh_palaia_timh, undefined);
    assert.equal(firstDestination[1].ergani_pipeline.calculation_pending, undefined);
    assert.equal(firstDestination[1].compensation_breakdown_apologistika.amounts.grossWorkAmount, null);
    assert.equal(firstDestination[1].ores_adeias_pistomenes_apologistika, 6);
    const audits = mongoose.connection.collection(collections.audit);
    assert.deepEqual((await audits.find({ agreement, action: 'DAY_MATERIALIZED' }).sort({ 'details.day': 1 }).toArray())
        .map(row => [row.details.operation, row.details.before?.ores_ergasias_apologistika]), [['INSERT', undefined], ['REPLACE', 999]]);
    const review = await service.receivedForReview(lender, { ...selection, branch: '0000' });
    assert.deepEqual(review.rows.map(row => row.facts), preview.rows.map(row => row.facts));
    const completeMonth = { ...selection, through: key(d(30)) };
    const zeroCombinations = Object.fromEntries(
        ['OVERWORK', 'CONFIRMED_LEGAL', 'SPECIAL_APPROVAL', 'CONFIRMED_ILLEGAL', 'BUSINESS_RULE_ILLEGAL'].map(status =>
            [status, { DAY: 0, NIGHT: 0, HOLIDAY: 0, HOLIDAY_NIGHT: 0 }]));
    const nextDaily = Array.from({ length: 30 }, (_, index) => ({
        ...daily[index === 27 ? 1 : index < 4 ? index : 0], _id: daily[index]?._id ?? oid(), hmeromhnia: d(index + 1),
        ...(index === 0 && { ores_ergasias_apologistika: 7,
            ores_yperergasias_nyxtas_apologistika: 0.25, ores_nominhs_yperorias_apologistika: 0.5 }),
        ...(index === 28 && { kathgoria_ergasias_apologistika: '', argia: true, ores_pragmatikhs_ergasias_apologistika: 0,
            ores_ergasias_apologistika: 0, employment_time_result: { date: key(d(29)), coverage: 'CERTIFIED',
                version: 'employment-time:v1', ruleVersion: 'GR-employment-time:2026-10:v6', unit: 'seconds',
                timeZone: 'Europe/Athens', dayRole: 'REGULAR', declaredSeconds: 6 * 3600,
                actualSeconds: 0, recognizedSeconds: 0, payableSeconds: 0, intervals: [],
                categories: { ADDITIONAL: 0, SIXTH: 0, SEVENTH: 0 }, premiums: { nightSeconds: 0 },
                combinations: zeroCombinations } })
    }));
    const nextFrozen = buildEmploymentPeriodFrozenSnapshot({ scope: sourceScope, employees: [employees[0]],
        dailyResults: nextDaily });
    const nextId = oid();
    await Frozen.collection.insertOne({ _id: nextId, ...sourceScope, frozen_snapshot: nextFrozen.snapshot,
        frozen_snapshot_fingerprint: nextFrozen.frozen_snapshot_fingerprint });
    await Period.collection.updateOne(sourceScope, { $set: { frozen_snapshot_id: nextId,
        frozen_snapshot_fingerprint: nextFrozen.frozen_snapshot_fingerprint } });
    assert.equal((await service.publish(borrower, completeMonth)).changed, 30);
    const newPreview = await service.preview(lender, { ...completeMonth, page: 'all' });
    assert.equal(newPreview.rows[0].state, 'READY');
    const frozenHoliday = newPreview.rows.find(row => row.day === key(d(29)));
    assert.equal(frozenHoliday.state, 'READY');
    assert.equal(frozenHoliday.facts.ores_pragmatikhs_ergasias_apologistika, 0);
    assert.equal(newPreview.completeness.ready, 30);
    assert.equal(newPreview.rows[0].facts.ores_adeias_pistomenes_apologistika, 0);
    assert.equal(newPreview.rows[3].facts.ores_adeias_pistomenes_apologistika, 2.5);
    assert.equal(newPreview.rows[27].facts.ores_adeias_pistomenes_apologistika, 6);
    assert.equal(newPreview.totals.ores_adeias_pistomenes_apologistika, 1230);
    assert.equal(Object.hasOwn(newPreview.rows[2].facts, 'seventh_day_hours'), false);
    assert.equal(newPreview.rows[0].facts.ores_yperergasias_nyxtas_apologistika, 0.25);
    assert.equal(newPreview.rows[0].facts.ores_nominhs_yperorias_apologistika, 0.5);
    assert.equal(newPreview.contexts.at(-1).boundary.status, 'PENDING');
    await assert.rejects(service.receive(lender, receipt), { code: 'LOAN_PREVIEW_STALE' });
    assert.equal((await service.receive(lender, { ...completeMonth, confirmation: newPreview.confirmation })).changed, 30);
    const received = await service.receivedForReview(lender, { ...completeMonth, branch: '0000' });
    assert.deepEqual(received.rows.map(row => row.facts), newPreview.rows.map(row => row.facts));
    assert.ok(received.rows.every(row => row.is_locked && row.completed_stages.join(',') === '1,2,3'));
    const totals = await service.receivedForReview(lender, { ...completeMonth, branch: '0000', summary: 'true' });
    assert.equal(totals.days, 30);
    assert.equal(totals.facts.ores_ergasias_apologistika, 175);
    assert.equal(totals.facts.ores_adeias_pistomenes_apologistika, 20.5);
    const finalDestination = await destination();
    assert.equal(finalDestination.length, 30);
    assert.deepEqual(finalDestination.slice(0, 2).map(row => row._id), firstDestination.map(row => row._id));
    assert.equal(finalDestination[0].ores_ergasias_apologistika, 7);
    assert.equal(finalDestination[3].ores_adeias_pistomenes_apologistika, 2.5);
    assert.equal(finalDestination[27].ores_adeias_pistomenes_apologistika, 6);
    assert.ok(finalDestination.every(row => row.is_locked));
    assert.equal(Object.hasOwn(finalDestination[2], 'seventh_day_hours'), false);
    const rowFilter = { _id: finalDestination[0]._id };
    const unlock = { $set: { is_locked: false, ores_ergasias_apologistika: 99 } };
    assert.equal((await ProdhlomenaOrariaModel.updateOne(rowFilter, unlock)).matchedCount, 0);
    assert.equal((await ProdhlomenaOrariaModel.bulkWrite([{ updateOne: { filter: rowFilter, update: unlock } }])).matchedCount, 0);
    assert.equal((await ProdhlomenaOrariaModel.deleteOne(rowFilter)).deletedCount, 0);
    await assert.rejects(ProdhlomenaOrariaModel.findOneAndUpdate(rowFilter, unlock, { upsert: true }),
        { code: 'LOAN_RECEIVED_RECORD_LOCKED' });
    assert.deepEqual(await destination(), finalDestination);
    assert.equal((await Period.collection.findOne(targetScope)).historical_reconstruction_version, 14);
    assert.equal(await ErgazomenoiErganhModel.countDocuments({ team }), 0);
});

test('isolated loan authorization permits the same or different authorized users for each explicit stage', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    await Period.createIndexes();

    const [admin, supervisor, hr, regular, unprivileged, nonmember] = ['A', 'S', 'HR', 'U', 'A', 'A']
        .map(role => ({ _id: oid(), team, privileges: role, situation: 'A' }));
    await UserModel.collection.insertMany([admin, supervisor, hr, regular, unprivileged, nonmember]);
    await UserPrivilegesModel.collection.insertMany([admin, supervisor, hr, regular, nonmember].map(user => ({
        userId: String(user._id), form: 'EmploymentLoanTransfer', privileges: { read: true, update: true }
    })));
    const users = [admin, supervisor, hr, regular, unprivileged].map(user => user._id);
    const borrower = { _id: oid(), team, kod: '1000', afm: afm('08700123'), users };
    const lender = { _id: oid(), team, kod: '2000', afm: afm('08700124'), users };
    await CompaniesModel.collection.insertMany([borrower, lender]);
    const date = day => new Date(Date.UTC(2024, 8, day));
    const deadline = new Date(Date.now() + 2 * 86400000);
    const employee = { team, ypokatasthma: '0000', hmeromhnia_proslhpshs: date(1), afm: afm('08700125'),
        oristikh_enhmerosh: true, afora_daneismo_ergazomenoy: true, hmnia_enarxhs_daneismoy: date(1),
        hmnia_lhxhs_daneismoy: date(30), afm_daneizontos_ergodoth: lender.afm, afm_daneizomenoy_ergodoth: borrower.afm };
    await ErgazomenoiModel.collection.insertMany([
        { ...employee, company_kod: String(borrower._id), kodikos: 'B001', typos_ergodoth_daneismoy: true,
            kodikos_ergazomenoy_alloy_ergodoth: 'A001' },
        { ...employee, company_kod: String(lender._id), kodikos: 'A001', typos_ergodoth_daneismoy: false,
            kodikos_ergazomenoy_alloy_ergodoth: 'B001' }
    ]);
    const sourceScope = scope({ company: String(borrower._id) }, date(1), date(30));
    const snapshotId = oid();
    const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
        scope: sourceScope, employees: [{ ...employee, kodikos: 'B001' }],
        dailyResults: [5, 6, 7, 8].map(day => ({ ...certifiedFacts, ypokatasthma: '0000', kodikos: 'B001',
            hmeromhnia: date(day), kathgoria_ergasias_apologistika: 'ΕΡΓ',
            ores_pragmatikhs_ergasias_apologistika: 8, ores_ergasias_apologistika: 8 }))
    });
    await Frozen.collection.insertOne({ _id: snapshotId, ...sourceScope, frozen_snapshot: snapshot, frozen_snapshot_fingerprint });
    await Period.collection.insertMany([
        { ...sourceScope, status: 'FINALIZED', frozen_snapshot_id: snapshotId, frozen_snapshot_fingerprint },
        { ...scope({ company: String(lender._id) }, date(1), date(30)), status: 'OPEN', deadline, version: 1, write_fence_version: 0 }
    ]);

    const controller = createEmploymentLoanTransferController();
    const read = requireUserPrivilegeAction('EmploymentLoanTransfer', 'read');
    const update = requireUserPrivilegeAction('EmploymentLoanTransfer', 'update');
    async function run(user, company, command, input) {
        const req = { session: { userId: String(user._id), userRole: user.privileges, companyInUse: String(company._id) },
            params: { command }, body: input, query: input };
        const res = { statusCode: 200, status(statusCode) { this.statusCode = statusCode; return this; },
            send(payload) { this.payload = payload; return this; }, json(payload) { return this.send(payload); }, setHeader() {} };
        const pipeline = command === 'preview' ? [read, authorizeSessionCompany, controller.preview]
            : [update, requireCriticalEmploymentDecisionRole, authorizeSessionCompany, controller.command];
        await pipeline.reduceRight((next, handle) => () => handle(req, res, next), () => {})();
        return res;
    }

    for (const [day, requester, approver] of [[5, admin, admin], [6, supervisor, supervisor], [7, hr, hr], [8, admin, supervisor]]) {
        const from = key(date(day));
        const evidence = 'Συνθετικό τεκμήριο δανεισμού';
        const proposal = { from, through: from, evidence, code: 'A001' };
        const request = await run(requester, lender, 'propose', proposal);
        assert.equal(request.statusCode, 200);
        const approval = { agreement: request.payload.agreement, evidence };
        const selection = { agreement: approval.agreement, from, through: from };
        if (day === 5) {
            assert.deepEqual((await run(requester, lender, 'propose', proposal)).payload, request.payload);
            for (const [user, company] of [[regular, borrower], [unprivileged, borrower], [nonmember, borrower], [admin, lender]]) {
                assert.equal((await run(user, company, 'approve', approval)).statusCode, 403);
            }
            assert.equal((await run(admin, borrower, 'approve', { ...approval, evidence: 'Άλλο τεκμήριο' })).statusCode, 403);
            assert.equal((await run(admin, borrower, 'publish', selection)).statusCode, 403);
        }
        assert.equal((await run(approver, borrower, 'approve', approval)).payload.state, 'APPROVED');
        assert.equal((await run(approver, borrower, 'publish', selection)).payload.changed, 1);
        const preview = await run(requester, lender, 'preview', selection);
        assert.equal(preview.payload.canWrite, true);
        const receive = await run(requester, lender, 'receive', { ...selection, confirmation: preview.payload.confirmation });
        assert.equal(receive.payload.changed, 1);

        const audits = await mongoose.connection.collection(collections.audit).find({
            agreement: approval.agreement, action: { $ne: 'DAY_MATERIALIZED' }
        }).toArray();
        assert.deepEqual(Object.fromEntries(audits.map(row => [row.action, row.actor])), {
            REQUESTED: String(requester._id), APPROVED: String(approver._id), PUBLISHED: String(approver._id), RECEIVED: String(requester._id)
        });
        assert.equal(audits.length, 4);
    }
});

test('loan materializes interim results without inheriting stale fields or downgrading a frozen version', { skip: !binary }, async t => {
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
    const sourceRows = [2, 3].map(date => ({ ...certifiedFacts, _id: oid(), team, company_kod: source.company, ypokatasthma: '0000',
        kodikos: 'B001', hmeromhnia: d(date), kathgoria_ergasias_apologistika: 'ΕΡΓ',
        ores_pragmatikhs_ergasias_apologistika: 8, ores_ergasias_apologistika: 8,
        ergani_pipeline: { calculation_pending: false, cards_pending: false } }));
    await ProdhlomenaOrariaModel.collection.insertMany(sourceRows);
    await ProdhlomenaOrariaModel.collection.insertMany([1, 2, 4].map(date => ({ team, company_kod: target.company,
        ypokatasthma: '0000', kodikos: 'A001', hmeromhnia: d(date), apo_ora_yperories: '20:00',
        ergani_pipeline: { cards_pending: false } })));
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
    assert.equal(firstPreview.canWrite, true);
    assert.equal((await service.receive(target, initialReceive)).changed, 2);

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
            fields: { ...certifiedFacts, kathgoria_ergasias_apologistika: 'ΕΡΓ',
                ores_pragmatikhs_ergasias_apologistika: 7, ores_ergasias_apologistika: 7.25, apo_ora_yperories: '18:15' }
        } } });
    }
    assert.equal((await service.publish(source, { ...selection, mode: 'INTERIM' })).changed, 2);
    const interimPreview = await service.preview(target, selection);
    assert.ok(interimPreview.rows.every(row => row.mode === 'INTERIM' && row.facts.ores_pragmatikhs_ergasias_apologistika === 7));
    assert.equal((await service.receive(target, { ...selection, confirmation: interimPreview.confirmation })).changed, 2);
    const imported = () => ProdhlomenaOrariaModel.collection.findOne({ company_kod: target.company, hmeromhnia: d(2) });
    const interimRow = await imported();
    assert.equal(interimRow.ergani_pipeline.employment_loan.mode, 'INTERIM');
    assert.equal(interimRow.ores_ergasias_apologistika, 7.25);
    assert.equal(interimRow.apo_ora_yperories, '18:15');

    const frozenRows = [
        { ...certifiedFacts, ...sourceRows[0], kathgoria_ergasias_apologistika: null, ores_pragmatikhs_ergasias_apologistika: 9 },
        { ...certifiedFacts, ...sourceRows[1], kathgoria_ergasias_apologistika: '', ores_pragmatikhs_ergasias_apologistika: 0 }
    ];
    const { snapshot, frozen_snapshot_fingerprint } = buildEmploymentPeriodFrozenSnapshot({
        scope: sourceScope, employees: [payrollSource], dailyResults: frozenRows });
    const snapshotId = oid();
    await Frozen.collection.insertOne({ _id: snapshotId, ...sourceScope, frozen_snapshot: snapshot, frozen_snapshot_fingerprint });
    await Period.collection.updateOne(sourceScope, { $set: { status: 'FINALIZED', frozen_snapshot_id: snapshotId,
        frozen_snapshot_fingerprint } });
    await ProdhlomenaOrariaModel.collection.updateOne({ _id: sourceRows[0]._id },
        { $set: { ores_pragmatikhs_ergasias_apologistika: 11 } });
    await assert.rejects(service.publish(source, selection), error => error.code === 'LOAN_RESULTS_PENDING' &&
        error.message.includes(`Δεν τεκμηριώθηκε αποτέλεσμα για τις ημερομηνίες ${key(d(3)).split('-').reverse().join('/')}.`));
    assert.equal((await service.preview(target, selection)).rows[0].state, 'STALE');
    const finalizedDay = { ...selection, through: selection.from };
    assert.equal((await service.publish(source, finalizedDay)).changed, 1);
    const frozenPreview = await service.preview(target, finalizedDay);
    assert.equal(frozenPreview.rows[0].mode, 'FINALIZED');
    assert.equal(frozenPreview.rows[0].facts.ores_pragmatikhs_ergasias_apologistika, 9);
    assert.equal(frozenPreview.rows[0].facts.kathgoria_ergasias_apologistika, null);
    await service.receive(target, { ...finalizedDay, confirmation: frozenPreview.confirmation });
    const finalRow = await imported();
    assert.deepEqual(finalRow._id, interimRow._id);
    assert.equal(finalRow.ergani_pipeline.employment_loan.mode, 'FINALIZED');
    assert.equal(finalRow.apo_ora_yperories, undefined);
    await assert.rejects(service.publish(source, { ...finalizedDay, mode: 'INTERIM' }), { code: 'LOAN_RESULTS_PENDING' });
    const before = await Frozen.collection.findOne({ _id: snapshotId });
    const corrected_result = { daily_results: snapshot.daily_results.map((row, i) => i
        ? { ...row, kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_pragmatikhs_ergasias_apologistika: 8 }
        : { ...row, ores_pragmatikhs_ergasias_apologistika: 10 }) };
    await Corrective.collection.insertOne({ ...sourceScope, status: 'CLOSED', closed_at: committed,
        baseline_snapshot_reference: snapshotId, baseline_fingerprint: frozen_snapshot_fingerprint,
        corrected_result_fingerprint: hashCanonical(corrected_result), corrected_result });
    assert.equal((await service.publish(source, selection)).changed, 2);
    const corrected = await service.preview(target, selection);
    assert.equal(corrected.rows[0].mode, 'CORRECTED');
    assert.equal((await service.receive(target, { ...selection, confirmation: corrected.confirmation })).changed, 2);
    await Period.collection.updateOne(targetScope, { $set: { status: 'FINALIZED' } });
    await assert.rejects(service.receive(target, { ...selection, confirmation: corrected.confirmation }), { code: 'LOAN_TARGET_CLOSED' });
    assert.deepEqual(await Frozen.collection.findOne({ _id: snapshotId }), before);
    assert.equal(await ProdhlomenaOrariaModel.countDocuments({ company_kod: target.company }), 4);
    await service.revoke(source, { agreement });
    await assert.rejects(service.preview(target, selection), { code: 'LOAN_ACCESS' });
});
