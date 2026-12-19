'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { CompaniesModel, YpokatasthmataModel } = require('../../server/models/companies');
const { ErgazomenoiModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
const { ApasxolhseisModel } = require('../../server/models/kinhseis');
const Period = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const LifecycleAudit = require('../../server/models/apasxoliseisPeriodLifecycleAudit');
const Controller = require('../../server/controllers/ergazomenoi/erganhController');
const { REQUIRED_INDEXES } = require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleIndexGuardService');
const { hashCanonical } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { readFrozenReviewGroup } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
const { projectStoredFrozenReview } = require('../../server/services/ergazomenoi/apasxoliseisStoredReviewReadService');
const { buildEmploymentReviewReportProjection, DAILY_NUMBER_FIELDS } =
    require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const { collections } = require('../../server/services/ergazomenoi/employmentLoanTransferService');
const { VERSION: contract } = require('../../server/services/ergazomenoi/employmentLoanResultContract');
const { reconstructCorrectedHistoricalResult } = require('../../server/services/ergazomenoi/apasxoliseisPeriodCorrectiveService');
const { loadWtoOvertimeDataset } = require('../../server/services/ergazomenoi/wtoOvertimeDatasetService');

const binary = process.env.PAYROLL_LOAN_TEST_MONGOD;
const oid = () => new mongoose.Types.ObjectId();
const date = day => new Date(Date.UTC(2026, 8, day));
const iso = value => value.toISOString().slice(0, 10);
const zeroHours = Object.fromEntries(DAILY_NUMBER_FIELDS.map(([key]) => [key, 0]));

test('finalization saves 21 employees and preserves all 30 approved borrowed days exactly once', { skip: !binary }, async t => {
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
        payroll: ApasxolhseisModel
    };
    for (const { model, name } of REQUIRED_INDEXES) {
        const [keys, options] = models[model].schema.indexes().find(([, index]) => index.name === name);
        await models[model].collection.createIndex(keys, options);
    }

    const company = oid();
    const scope = { team: 'SYNTHETIC_136_3', company_kod: String(company), ypokatasthma: '0004',
        period_start: date(1), period_end: date(30) };
    const identity = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma };
    const user = String(oid()), companyCode = 'SYN1363', periodCode = '09';
    await CompaniesModel.collection.insertOne({ _id: company, team: scope.team, kod: companyCode, eponymia: 'Συνθετική' });
    await YpokatasthmataModel.collection.insertOne({ team: scope.team, companykod_object: scope.company_kod,
        kodikos: scope.ypokatasthma });
    await require('../../server/models/stathera_arxeia').PeriodsModel.collection.insertOne({
        xrhsh: '2026', kodikos: periodCode, apo: date(1), eos: date(30)
    });
    const checkedAt = new Date('2026-10-01T10:00:00Z');
    await Period.create({ ...scope, status: 'LOCKED', version: 14, deadline: new Date('2026-12-31'),
        successful_calculation_version: 1, last_successful_calculation_at: checkedAt });
    const makeEmployee = kodikos => ({ ...identity, _id: oid(), kodikos, oristikh_enhmerosh: true,
        afm: String(100000000 + Number(kodikos)), eponymo: 'Συνθετικός', onoma: 'Εργαζόμενος',
        hmeromhnia_proslhpshs: new Date('2020-01-01'), afora_daneismo_ergazomenoy: kodikos === '0031',
        typos_ergodoth_daneismoy: false, hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40 });
    const local = Array.from({ length: 20 }, (_, index) => makeEmployee(String(index + 1).padStart(4, '0')));
    const recipient = makeEmployee('0031');
    await ErgazomenoiModel.collection.insertMany([...local, recipient]);
    const daily = ProdhlomenaOrariaModel.collection;
    await daily.insertMany(local.map(({ kodikos }, index) => ({ ...identity, kodikos, hmeromhnia: date(8),
        ...zeroHours, ores_ergasias: 8, ores_ergasias_apologistika: 8, ores_pragmatikhs_ergasias_apologistika: 8,
        kathgoria_ergasias: 'ΕΡΓ', kathgoria_ergasias_apologistika: 'ΕΡΓ',
        ...(index === 0 && { apo_ora_yperories: '17:00', eos_ora_yperories: '18:00',
            ores_nominhs_yperorias_apologistika: 1 }),
        ...(index === 1 && { apo_ora_yperories: null }) })));
    const from = new Date('2020-01-01').toISOString().slice(0, 10);
    const agreement = String(oid()), source = String(oid());
    const receipts = mongoose.connection.collection(collections.receipts);
    const approved = [], received = [];
    for (let day = 1; day <= 30; day++) {
        const facts = { ...zeroHours, ores_ergasias: 7.5, ores_ergasias_apologistika: 7.5,
            ores_pragmatikhs_ergasias_apologistika: 7.5, kathgoria_ergasias_apologistika: 'ΕΡΓ',
            hmeres_apoysias_apologistika: 0, ores_apoysias_base_apologistika: 0, apousia_apologistika: false,
            sixth_day_hours: 0, seventh_day_hours: day === 2 ? null : 0,
            ...(day === 1 && { apo_ora_yperories: '23:30', eos_ora_yperories: '00:30',
                ores_nominhs_yperorias_nyxtas_apologistika: 1, hr_declared_leave: null }),
            compensation_breakdown_apologistika: { hours: { sixthDayHours: 0 }, components: [] } };
        const hmeromhnia = date(day), dayKey = iso(hmeromhnia);
        const context = { boundary: day > 27 ? { status: 'PENDING', differences: null } : null };
        const mode = day <= 10 ? 'INTERIM' : 'FINALIZED';
        const sourceVersion = [String(oid()), 'source'];
        const receipt = hashCanonical([scope.team, scope.company_kod, String(recipient._id), from, dayKey]);
        const revision = hashCanonical([contract, mode, dayKey, facts, context, sourceVersion]);
        const publication = hashCanonical([agreement, dayKey, 1]);
        const row = { ...facts, ...identity, _id: oid(), kodikos: recipient.kodikos, hmeromhnia, is_locked: true,
            locked_by: user, locked_at: checkedAt,
            ergani_pipeline: { employment_loan: { receipt, agreement, revision, mode, publication, edition: 1 } } };
        received.push(row);
        approved.push({ _id: receipt, team: scope.team, company: scope.company_kod, branch: scope.ypokatasthma,
            source, employee: String(recipient._id), code: recipient.kodikos, employment: from, agreement,
            day: dayKey, facts, context, mode, sourceVersion, contract, revision, publication, publicationEdition: 1,
            receivedAt: checkedAt, receivedBy: user, destination: { id: String(row._id), fingerprint: hashCanonical(row) } });
    }
    await daily.insertMany(received);
    await receipts.insertMany(approved);
    const before = await daily.distinct('kodikos', identity);
    assert.equal(before.length, 21);

    const invoke = async () => {
        const req = { session: { userTeam: scope.team, companyInUse: scope.company_kod, userId: user, userRole: 'A',
            userStatus: 'A', userName: 'Συνθετικός χρήστης', yearInUse: '2026',
            periodInUse: periodCode, companyKodikos: companyCode },
        body: { ypokatasthma: scope.ypokatasthma, reason: 'Βήμα 136.3', request_id: 'synthetic-136-3-finalize' } };
        const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
        await Controller.finalizeEmploymentReviewPeriod(req, res);
        return res;
    };

    await receipts.deleteOne({ _id: approved[0]._id });
    const incomplete = await invoke();
    assert.equal(incomplete.body.code, 'PERIOD_FINALIZE_LOAN_RECEIPT_MISMATCH', JSON.stringify(incomplete.body));
    assert.equal(await Frozen.countDocuments(scope), 0);
    await receipts.insertOne(approved[0]);

    const result = await invoke();
    assert.equal(result.statusCode, 201, JSON.stringify(result.body));
    const control = await Period.findOne(scope).lean();
    assert.equal(control.status, 'FINALIZED');
    assert.equal(control.version, 15);
    const document = await Frozen.findById(control.frozen_snapshot_id).lean();
    const snapshot = document.frozen_snapshot;
    assert.deepEqual(snapshot.employees.map(row => row.kodikos).sort(), before.sort());
    assert.equal(snapshot.employees.find(row => row.kodikos === '0031')._id, String(recipient._id));
    const borrowed = snapshot.daily_results.filter(row => row.kodikos === '0031');
    assert.equal(borrowed.length, 30);
    assert.equal(new Set(borrowed.map(row => row.hmeromhnia)).size, 30);
    assert.equal(snapshot.weekly_calculation_context.rows.length, 20);
    assert.ok(snapshot.weekly_calculation_context.rows.every(row => row.kodikos !== '0031'));
    for (const [index, row] of borrowed.entries()) {
        const receipt = approved[index];
        assert.equal(hashCanonical(Object.fromEntries(Object.keys(receipt.facts).map(key => [key, row[key]]))),
            hashCanonical(receipt.facts));
        assert.equal(row.ergani_pipeline.employment_loan.receipt, receipt._id);
        assert.deepEqual(row.ergani_pipeline.employment_loan.context, receipt.context);
    }
    assert.deepEqual(await daily.find({ ...identity, kodikos: '0031' }).sort({ hmeromhnia: 1 }).toArray(), received);
    assert.deepEqual(await receipts.find({ company: scope.company_kod }).sort({ day: 1 }).toArray(), approved);

    const grouped = await readFrozenReviewGroup(mongoose.connection, document, {
        from: iso(date(1)), through: iso(date(30)), selectGroup: people => ({ codes: people.map(([code]) => code) })
    });
    const review = projectStoredFrozenReview({ snapshot: grouped.snapshot, scope });
    assert.equal(review.rows.filter(row => row.employment_loan_received && row.is_locked).length, 30);
    assert.equal(grouped.snapshot.weekly_calculation_context.rows.length, 20);
    const report = buildEmploymentReviewReportProjection({ rows: review.rows });
    assert.equal(report.summary.employeeCount, 21);
    assert.equal(report.summary.totals.ores_ergasias_apologistika, 385);
    assert.equal(report.summary.totals.ores_nominhs_yperorias_nyxtas_apologistika, 1);
    assert.equal(report.summary.totals.ores_nominhs_yperorias_apologistika, 1);

    const localNull = snapshot.daily_results.find(row => row.kodikos === '0002');
    assert.equal(localNull.apo_ora_yperories, null);
    assert.equal(Object.hasOwn(localNull, 'eos_ora_yperories'), false);
    const overtime = await loadWtoOvertimeDataset({ scope, requireCurrentResults: false,
        input: { ypokatasthma: scope.ypokatasthma, from_date: iso(date(1)), to_date: iso(date(30)) } });
    assert.deepEqual(overtime.response.rows.map(row => [row.employee_code, row.legacyInterval, row.legal_overtime_minutes]),
        [['0001', { from: '17:00', to: '18:00' }, 60]]);
    assert.deepEqual(overtime.response.blockers.map(row => row.code), ['WTOOVA_EXACT_OVERTIME_UNAVAILABLE']);
    assert.equal(overtime.payload, null);
    assert.throws(() => reconstructCorrectedHistoricalResult({ baselineSnapshot: snapshot,
        commands: [{ type: 'RECALCULATE_DERIVED_RESULTS', employee_kodikos: '0031', date: iso(date(1)) }] }),
    { code: 'LOAN_RECEIVED_RECORD_LOCKED' });
    assert.equal((await invoke()).body.idempotent, true);
    assert.equal(await LifecycleAudit.countDocuments({ ...scope, event_type: 'FINALIZE' }), 1);
});
