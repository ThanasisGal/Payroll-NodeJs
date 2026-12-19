'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { CompaniesModel, YpokatasthmataModel } = require('../../server/models/companies');
const { PeriodsModel } = require('../../server/models/stathera_arxeia');
const { ErgazomenoiModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
const { ApasxolhseisModel } = require('../../server/models/kinhseis');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
const Audit = require('../../server/models/apasxoliseisPeriodLifecycleAudit');
const Controller = require('../../server/controllers/ergazomenoi/erganhController');
const { REQUIRED_INDEXES } = require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleIndexGuardService');
const { buildEmploymentPeriodFrozenSnapshot, hashCanonical } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { stageEmploymentFrozenSnapshot } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
const { buildEmploymentReviewReportProjection } = require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const { collections } = require('../../server/services/ergazomenoi/employmentLoanTransferService');
const { VERSION: contract } = require('../../server/services/ergazomenoi/employmentLoanResultContract');
const { loadWtoOvertimeDataset } = require('../../server/services/ergazomenoi/wtoOvertimeDatasetService');
const { loadWtoLeaveDataset } = require('../../server/services/ergazomenoi/wtoLeaveDatasetService');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const id = () => new mongoose.Types.ObjectId();
const date = day => new Date(Date.UTC(2026, 8, day));
const iso = value => value.toISOString().slice(0, 10);

test('September supplement, approved leave preview and recovered overtime intervals', { skip: !binary }, async t => {
    const db = await startApprovedProposalMongo(binary);
    t.after(async () => { await mongoose.disconnect(); await db.close(); });
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    mongoose.connection.setClient(db.connection.getClient());
    const models = { frozen: Frozen, corrective: Corrective, payroll: ApasxolhseisModel,
        posting: require('../../server/models/apasxoliseisCorrectivePayrollPosting'),
        balance: require('../../server/models/apasxoliseisCorrectivePayrollBalance') };
    for (const { model, name } of REQUIRED_INDEXES) {
        const [keys, options] = models[model].schema.indexes().find(([, index]) => index.name === name);
        await models[model].collection.createIndex(keys, options);
    }
    const identity = { team: 'SYNTHETIC_136_4', company_kod: String(id()), ypokatasthma: '0000' };
    const scope = { ...identity, period_start: date(1), period_end: date(30) };
    const user = String(id());
    const actor = { userTeam: scope.team, companyInUse: scope.company_kod, userId: user, userRole: 'A', userStatus: 'A',
        userName: 'Συνθετικός χρήστης', yearInUse: '2026', periodInUse: '09', companyKodikos: '0004' };
    const finalizedAt = new Date('2026-12-14T08:00:00Z');
    await CompaniesModel.collection.insertOne({ _id: new mongoose.Types.ObjectId(scope.company_kod), team: scope.team, kod: '0004' });
    await YpokatasthmataModel.collection.insertOne({ team: scope.team, companykod_object: scope.company_kod, kodikos: '0000' });
    await PeriodsModel.collection.insertOne({ xrhsh: '2026', kodikos: '09', apo: date(1), eos: date(30) });
    const makeEmployee = kodikos => ({ ...identity, _id: id(), kodikos, oristikh_enhmerosh: true,
        afm: String(100000000 + Number(kodikos)), eponymo: 'Συνθετικός', onoma: 'Εργαζόμενος',
        hmeromhnia_proslhpshs: new Date('2020-01-01'), afora_daneismo_ergazomenoy: kodikos === '0031',
        typos_ergodoth_daneismoy: false, ...(kodikos === '0032' && { hmeromhnia_apoxorhshs: date(28) }) });
    const employees = [...Array.from({ length: 19 }, (_, i) => makeEmployee(String(i + 1).padStart(4, '0'))), makeEmployee('0032')];
    const recipient = makeEmployee('0031');
    await ErgazomenoiModel.collection.insertMany([...employees, recipient]);
    const baselineRows = employees.map(({ kodikos }, i) => ({ ...identity, _id: id(), kodikos,
        hmeromhnia: date(i === 19 ? 29 : 6), ores_ergasias_apologistika: 8,
        ...(i < 3 && { ores_nominhs_yperorias_apologistika: 1 }),
        ...(i === 10 && { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' }),
        ...(i === 18 && { adeia_apologistika: true }),
        ...(i === 19 && { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΑΣΘ' }) }));
    const built = buildEmploymentPeriodFrozenSnapshot({ scope, employees, dailyResults: baselineRows });
    const reason = 'Συνθετική οριστικοποίηση', request_id = 'synthetic-1364-baseline';
    const staged = await stageEmploymentFrozenSnapshot({ connection: mongoose.connection, scope,
        requestId: request_id, reason, snapshot: built.snapshot });
    await Frozen.collection.insertOne({ ...scope, ...staged, request_id, finalize_reason: reason,
        snapshot_schema_version: built.snapshot_schema_version, source_calculation_version: built.source_calculation_version,
        finalized_at: finalizedAt, frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint });
    await Period.create({ ...scope, status: 'FINALIZED', version: 15, deadline: finalizedAt, finalized_at: finalizedAt,
        historical_reconstruction_version: 15, frozen_snapshot_id: staged._id,
        frozen_snapshot_fingerprint: built.frozen_snapshot_fingerprint });
    const daily = ProdhlomenaOrariaModel.collection;
    await daily.insertMany(baselineRows.map((row, i) => ({ ...row,
        ...(i < 2 && { apo_ora_yperories: '17:00', eos_ora_yperories: '18:00' }),
        ...(i === 1 && { ores_nominhs_yperorias_apologistika: 2 }) })));
    const receipts = mongoose.connection.collection(collections.receipts);
    const loanRows = [], approved = [];
    for (let day = 1; day <= 30; day++) {
        const hmeromhnia = date(day), dayKey = iso(hmeromhnia);
        const facts = { ores_ergasias_apologistika: 7.5, adeia_apologistika: true,
            kathgoria_adeias_apologistika: 'ΑΔΑΣΘ', seventh_day_hours: null, apo_ora_yperories: '23:30',
            eos_ora_yperories: '00:30', ores_nominhs_yperorias_apologistika: 1 };
        const mode = 'FINALIZED', context = { boundary: null }, sourceVersion = [String(id()), 'source'];
        const receipt = hashCanonical([scope.company_kod, recipient.kodikos, dayKey]);
        const revision = hashCanonical([contract, mode, dayKey, facts, context, sourceVersion]);
        const agreement = String(id()), publication = String(id());
        const row = { ...facts, ...identity, _id: id(), kodikos: '0031', hmeromhnia, is_locked: true,
            ergani_pipeline: { employment_loan: { receipt, agreement, revision, mode, publication, edition: 1 } } };
        loanRows.push(row);
        approved.push({ _id: receipt, team: scope.team, company: scope.company_kod, branch: scope.ypokatasthma,
            employee: String(recipient._id), code: '0031', agreement, day: dayKey, facts, context, mode, sourceVersion,
            contract, revision, publication, publicationEdition: 1, destination: { id: String(row._id), fingerprint: hashCanonical(row) } });
    }
    await daily.insertMany(loanRows);
    await receipts.insertMany(approved);
    const call = async (handler, body, query = {}) => {
        const res = { statusCode: 200, status(value) { this.statusCode = value; return this; },
            json(value) { this.body = value; return this; } };
        await handler({ session: actor, body, query }, res);
        return res;
    };
    const baseRequest = { ypokatasthma: '0000', employee_kodikos: '0031', reason: 'Αποκατάσταση πληρότητας' };
    const supplement = Controller.supplementEmploymentReviewCorrectiveCase;
    const preview = await call(supplement, baseRequest);
    assert.equal(preview.statusCode, 200, JSON.stringify(preview.body));
    assert.deepEqual([preview.body.employees_before, preview.body.employees_after, preview.body.approved_days], [20, 21, 30]);
    assert.equal(await Corrective.countDocuments(scope), 0);
    const approval = { ...baseRequest, approved: true, preview_fingerprint: preview.body.preview_fingerprint };
    assert.equal((await call(supplement, { ...approval, preview_fingerprint: 'stale' })).statusCode, 409);
    const saved = await call(supplement, approval);
    assert.equal(saved.body.success, true, JSON.stringify(saved.body));
    assert.equal((await call(supplement, approval)).body.idempotent, true);
    assert.equal(await Audit.countDocuments(scope), 1);
    const document = await Frozen.findById(staged._id).lean();
    assert.deepEqual(document.frozen_snapshot, built.snapshot);
    const corrected = await Corrective.findOne(scope).lean();
    assert.equal(corrected.status, 'CLOSED');
    assert.deepEqual(corrected.corrected_result.daily_results.slice(0, 20), built.snapshot.daily_results);
    assert.equal(corrected.corrected_result.daily_results.filter(row => row.kodikos === '0031' && row.is_locked).length, 30);
    assert.deepEqual(await daily.find({ ...identity, kodikos: '0031' }).sort({ hmeromhnia: 1 }).toArray(), loanRows);

    const input = { ypokatasthma: '0000', from_date: iso(date(1)), to_date: iso(date(30)) };
    const review = await call(Controller.getProdhlomenaOrariaForReview, {}, { ypokatasthma: '0000',
        apo_hmeromhnia: input.from_date, eos_hmeromhnia: input.to_date, employee_limit: 'all' });
    assert.equal(review.body.success, true, JSON.stringify(review.body));
    const report = buildEmploymentReviewReportProjection({ rows: review.body.rows });
    assert.equal(report.summary.employeeCount, 21);
    assert.equal(report.summary.totals.ores_ergasias_apologistika, 385);

    const leaves = await loadWtoLeaveDataset({ scope, input, now: new Date('2026-10-01') });
    assert.deepEqual(leaves.response.rows.map(row => row.employee_code), ['0011', '0032']);
    assert.equal(leaves.response.blockers.length, 1);
    assert.ok(leaves.response.warnings.some(row => row.code === 'WTOLEAVE_LEAVE_AFTER_DEPARTURE'));
    assert.equal(leaves.parity.exact, true);

    const overtime = await loadWtoOvertimeDataset({ scope, input, requireCurrentResults: false });
    assert.deepEqual(overtime.response.rows.map(row => [row.employee_code, row.legacyInterval, row.legal_overtime_minutes]),
        [['0001', null, 60], ['0002', null, 60], ['0003', null, 60]]);
    assert.deepEqual(overtime.response.blockers.map(row => row.code), Array(3).fill('WTOOVA_EXACT_OVERTIME_UNAVAILABLE'));
    assert.equal(overtime.payload, null);
});
