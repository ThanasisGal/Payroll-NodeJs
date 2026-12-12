'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { completeSyntheticEmploymentTerms } = require('../fixtures/employeeCompleteProfileFixture');

const binary = process.argv[2];
assert.ok(binary && path.isAbsolute(binary));
const objectId = () => new mongoose.Types.ObjectId();
const makeDate = day => new Date(Date.UTC(2026, 11, day));
const dateKey = date => date.toISOString().slice(0, 10);
const start = makeDate(1);
const end = makeDate(31);
const weekStart = makeDate(7);
const weekEnd = makeDate(13);
const clock = { interim: '2026-12-15T10:00:00+02:00', monthly: '2027-01-01T10:00:00+02:00' };
const size = 4;
async function atTime(time, run) {
    const original = global.Date;
    global.Date = new Proxy(original, {
        construct(target, args, receiver) {
            return Reflect.construct(target, args.length ? args : [time], receiver);
        }
    });
    try { return await run(); }
    finally { global.Date = original; }
}

function call(handler, req) {
    const reply = { code: 200, headers: {}, status(code) { this.code = code; return this; },
        json(payload) { this.payload = payload; return this; },
        setHeader(key, value) { this.headers[key] = value; return this; },
        getHeader(key) { return this.headers[key]; } };
    return Promise.resolve(handler(req, reply)).then(() => reply);
}

function fixtureDay(scope, employee, date) {
    const weekday = date.getUTCDay();
    const works = weekday >= 1 && weekday <= 5 || weekday === 6 && Number(employee.kodikos) % 17 === 0;
    const evening = Number(employee.kodikos) % 11 === 0;
    const beginning = evening ? '13:00' : '08:00';
    const endOnSchedule = evening ? '21:00' : '16:00';
    const extra = Number(employee.kodikos) % 5 === 0 && weekday === 3;
    const actualEnd = extra ? (evening ? '22:30' : '17:30') : endOnSchedule;
    return { ...scope, _id: objectId(), kodikos: employee.kodikos, hmeromhnia: date, is_locked: false,
        kathgoria_ergasias: weekday >= 1 && weekday <= 5 ? 'ΕΡΓ' : 'ΑΝ', repo: weekday === 0 || weekday === 6,
        apo_ora_01: weekday >= 1 && weekday <= 5 ? beginning : '',
        eos_ora_01: weekday >= 1 && weekday <= 5 ? endOnSchedule : '',
        ores_ergasias: weekday >= 1 && weekday <= 5 ? 8 : 0,
        cards_apo_ora_01: works ? beginning : '', cards_eos_ora_01: works ? actualEnd : '',
        cards_ores_ergasias: works ? (extra ? 9.5 : 8) : 0,
        ergani_pipeline: { cards_pending: false, calculation_pending: true } };
}


async function main() {
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    mongoose.set('sanitizeFilter', true);
    const isolated = await startApprovedProposalMongo(binary);
    try {
        const client = isolated.connection.getClient();
        assert.equal(isolated.connection.host, '127.0.0.1');
        mongoose.connection.setClient(client);
        assert.equal(mongoose.connection.db.databaseName, 'payroll_approved_proposal_test');
        const controller = require('../../server/controllers/ergazomenoi/erganhController');
        const { PeriodsModel } = require('../../server/models/stathera_arxeia');
        const { CompaniesModel, YpokatasthmataModel } = require('../../server/models/companies');
        const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
        const PeriodModel = require('../../server/models/apasxoliseisPeriodControl');
        const company = objectId();
        const scope = { team: 'SYNTHETIC_INTERIM_REVIEW', company_kod: String(company), ypokatasthma: '0000' };
        const activePeriod = { ...scope, period_start: start, period_end: end };
        const session = { userId: String(objectId()), userRole: 'HR', userStatus: 'A', userName: 'Synthetic HR',
            userTeam: scope.team, companyInUse: scope.company_kod, companyKodikos: '9000',
            yearInUse: dateKey(start).slice(0, 4), periodInUse: dateKey(start).slice(5, 7), appDate: clock.interim.slice(0, 10) };

        await Promise.all([
            PeriodsModel.collection.insertOne({ xrhsh: session.yearInUse, kodikos: session.periodInUse, apo: start, eos: end }),
            CompaniesModel.collection.insertOne({ _id: company, team: scope.team, kod: '9000',
                apoysies_meionoyn_apodoxes: true, xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta: 0 }),
            YpokatasthmataModel.collection.insertOne({ team: scope.team, companykod_object: scope.company_kod, kodikos: '0000' }),
            ProdhlomenaOrariaModel.collection.createIndex({ team: 1, company_kod: 1, ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 },
                { unique: true, name: 'synthetic_daily_scope' }),
            ProdhlomenaOrariaModel.collection.createIndex({ team: 1, company_kod: 1, ypokatasthma: 1, hmeromhnia: 1 }, { name: 'synthetic_review_range' })
        ]);
        // Install the real declared guards inside the temporary database only.
        const { ApasxolhseisModel } = require('../../server/models/kinhseis');
        for (const model of [PeriodModel, require('../../server/models/apasxoliseisPeriodControlAudit'),
            require('../../server/models/apasxoliseisPeriodFrozenSnapshot'), require('../../server/models/apasxoliseisPeriodCorrectiveCase'),
            require('../../server/models/apasxoliseisCorrectivePayrollPosting'), require('../../server/models/apasxoliseisCorrectivePayrollBalance'),
            require('../../server/models/apasxoliseisWeeklyRepoTransferDecision'),
            require('../../server/models/apasxoliseisWeeklyRepoTransferExecution'),
            require('../../server/models/apasxoliseisWeeklyCanonicalDecision'), ApasxolhseisModel]) await model.createIndexes();
        const joined = new Date('2025-02-01');
        const employees = Array.from({ length: size }, (_, i) => ({ ...completeSyntheticEmploymentTerms(),
            ...scope, _id: objectId(), kodikos: String(i + 1).padStart(4, '0'), afm: String(100000000 + i),
            eponymo: 'ΣΥΝΘΕΤΙΚΟΣ', onoma: String(i + 1), hmeromhnia_proslhpshs: joined,
            oristikh_enhmerosh: true, energos: true, dialleima_entos_ektos_orarioy: true,
            dialleima_se_lepta: i % 3 === 0 ? 30 : 0 }));
        await ErgazomenoiModel.collection.insertMany(employees);
        await IstorikoProslhpseonAllagonModel.collection.insertMany(employees.map(employee => ({ ...employee,
            _id: objectId(), afora_allagh_oron_ergasias: true, afora_proslhpsh: true,
            hmeromhnia_isxyos_oron_ergasias_apo: joined, hmeromhnia_isxyos_oron_ergasias_eos: null })));
        for (let day = 1; day <= 31; day++) {
            await ProdhlomenaOrariaModel.collection.insertMany(employees.map(employee => fixtureDay(scope, employee, makeDate(day))));
        }
        const previous = { ...scope, period_start: new Date('2026-11-01'), period_end: makeDate(0) };
        await PeriodsModel.collection.insertOne({ xrhsh: session.yearInUse, kodikos: '11',
            apo: previous.period_start, eos: previous.period_end });
        const previousDay = { ...fixtureDay(scope, employees[0], previous.period_end), is_locked: true,
            kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_ergasias_apologistika: 8,
            ores_pragmatikhs_ergasias_apologistika: 8, ergani_pipeline: { cards_pending: false, calculation_pending: false } };
        await ProdhlomenaOrariaModel.collection.insertOne(previousDay);
        const snapshotModel = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
        const { buildEmploymentPeriodFrozenSnapshot, canonicalize } = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
        const priorResult = buildEmploymentPeriodFrozenSnapshot({ scope: previous, dailyResults: [previousDay], employees });
        const snapshotId = objectId();
        await snapshotModel.collection.insertOne({ ...previous, _id: snapshotId,
            historical_reconstruction_version: 0, snapshot_schema_version: priorResult.snapshot_schema_version,
            frozen_snapshot: priorResult.snapshot, frozen_snapshot_fingerprint: priorResult.frozen_snapshot_fingerprint,
            request_id: 'synthetic-prior-finalization' });
        await PeriodModel.collection.insertOne({ ...previous, status: 'FINALIZED', version: 1,
            frozen_snapshot_id: snapshotId, frozen_snapshot_fingerprint: priorResult.frozen_snapshot_fingerprint });
        const corrective = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
        const correctedId = objectId();
        const corrected = { daily_results: priorResult.snapshot.daily_results.map(row => ({ ...row,
            ores_pragmatikhs_ergasias_apologistika: 7.5 })) };
        await corrective.collection.insertOne({ ...previous, _id: correctedId, status: 'CLOSED',
            baseline_snapshot_reference: snapshotId, baseline_fingerprint: priorResult.frozen_snapshot_fingerprint,
            corrected_result: corrected, closed_at: makeDate(5),
            corrected_result_fingerprint: require('node:crypto').createHash('sha256')
                .update(JSON.stringify(canonicalize(corrected))).digest('hex') });
        const prior = async () => [await PeriodModel.collection.findOne(previous),
            await snapshotModel.collection.findOne({ _id: snapshotId }),
            await corrective.collection.findOne({ _id: correctedId }),
            await ProdhlomenaOrariaModel.collection.findOne({ _id: previousDay._id })
        ].map(value => mongoose.mongo.BSON.serialize(value));
        const originalPrior = await prior();

        const { ProdhlomenaOrariaAuditModel } = require('../../server/models/ergazomenoi');
        await ProdhlomenaOrariaAuditModel.createCollection();
        const { KathgoriesAdeiasModel } = require('../../server/models/stathera_arxeia');
        await KathgoriesAdeiasModel.collection.insertOne({ kodikos: '01', perigrafh: 'ΚΑΝΟΝΙΚΗ ΑΔΕΙΑ' });
        process.env.ALLOW_REPO_TRANSFER_APPLY = 'true';
        const dayFilter = (person, day) => ({ ...scope, kodikos: employees[person].kodikos, hmeromhnia: makeDate(day) });
        const row = (person, day) => ProdhlomenaOrariaModel.findOne(dayFilter(person, day)).lean();
        const set = (person, day, values) => ProdhlomenaOrariaModel.updateOne(dayFilter(person, day), { $set: values });
        await set(1, 8, { cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0 });
        await set(2, 8, { cards_eos_ora_01: '', cards_ores_ergasias: 0 });
        await set(3, 10, { cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0 });
        await set(3, 12, { cards_apo_ora_01: '08:00', cards_eos_ora_01: '16:00', cards_ores_ergasias: 8 });

        const calculate = (through = weekEnd, mode = 'INTERIM', from = weekStart) =>
            call(controller.calcApasxolhseisPeriodoy, { session, method: 'POST',
                body: { apo_hmeromhnia: dateKey(from), eos_hmeromhnia: dateKey(through), calculation_mode: mode },
                programmataAccessScope: { effectiveTeam: scope.team, companyId: scope.company_kod,
                    ypokatasthma: '0000', dateRange: { startDate: from, endDate: through } } });
        const review = (through = weekEnd) => call(controller.getProdhlomenaOrariaForReview, { session,
            method: 'GET', path: '/api/prodhlomena-oraria/review',
            query: { apo_hmeromhnia: dateKey(weekStart), eos_hmeromhnia: dateKey(through), ypokatasthma: '0000',
                page: '1', limit: '100', calculation_mode: 'INTERIM' } });
        const projected = async (person, day, through) => {
            const response = await review(through);
            assert.equal(response.payload?.success, true, JSON.stringify(response.payload));
            const result = response.payload.rows.find(item => item.kodikos === employees[person].kodikos &&
                dateKey(new Date(item.hmeromhnia)) === dateKey(makeDate(day)));
            assert.ok(result?.interim_evidence, JSON.stringify({ result, total: response.payload.total, sample: response.payload.rows.slice(0, 3).map(item => [item.kodikos, item.hmeromhnia]), stored: (await row(person, day)).ergani_pipeline }));
            return result;
        };
        const save = (item, updates, extra = {}) => call(controller.updateProdhlomenaOrariaReviewRecord, {
            method: 'PATCH', params: { id: String(item._id) }, session,
            body: { updates, reason: 'Συνθετική απόφαση', interim_evidence: item.interim_evidence,
                interim_request_id: randomUUID(), ...extra }
        });
        function success(reply) {
            assert.equal(reply.payload?.success, true, JSON.stringify(reply.payload));
            return reply.payload;
        }
        const Decision = require('../../server/models/apasxoliseisWeeklyRepoTransferDecision');
        const Execution = require('../../server/models/apasxoliseisWeeklyRepoTransferExecution');
        const CanonicalDecision = require('../../server/models/apasxoliseisWeeklyCanonicalDecision');
        const reviewApproval = async () => {
            const rows = await Promise.all([row(0, 8), row(1, 8), row(2, 8)]);
            const audits = await ProdhlomenaOrariaAuditModel.find({
                prodhlomena_oraria_id: mongoose.trusted({ $in: rows.map(day => day._id) })
            }).sort({ _id: 1 }).lean();
            return { rows: rows.map(day => ({
                _id: day._id, is_locked: day.is_locked, locked_by: day.locked_by, locked_at: day.locked_at,
                orphan_card_resolution: day.orphan_card_resolution, apologistiko_biblio: day.apologistiko_biblio,
                approval: day.ergani_pipeline.interim_review,
                calculations: Object.fromEntries(Object.entries(day).filter(([field]) => field.endsWith('_apologistika')))
            })), audits };
        };
        let approved;
        await atTime(clock.interim, async () => {
            success(await calculate(makeDate(6), 'INTERIM', start));
            assert.deepEqual(await prior(), originalPrior);
            success(await calculate());
            const item = await projected(0, 8);
            success(await save(item, { apo_ora_01_apologistika: '08:00', eos_ora_01_apologistika: '15:30' }));
            const leave = await projected(1, 8);
            success(await save(leave, { adeia_apologistika: true, kathgoria_adeias_apologistika: '01' }));
            assert.equal((await row(1, 8)).kathgoria_adeias_apologistika, '01');
            assert.equal((await row(1, 8)).adeia_apologistika, true);
            console.log('PASS leave persisted');


            const weeklyInput = item => ({ ypokatasthma: '0000', employee_kodikos: item.kodikos,
                week_start: dateKey(weekStart), interim_row_id: String(item._id),
                interim_day: item.interim_evidence.day, interim_week: item.interim_evidence.week });
            let orphan = await projected(2, 8);
            const canonical = success(await call(controller.getWeeklyCanonicalDecisionCurrent, {
                session, query: weeklyInput(orphan)
            }));
            assert.equal(canonical.supported_actions.card_documentary, true);
            {
                const recorded = success(await call(controller.createWeeklyCanonicalDecision, {
                    session, body: { ...weeklyInput(orphan), interim_snapshot: canonical.snapshot_fingerprint,
                        request_id: randomUUID(), decision_type: 'CARD_VERIFICATION_PENDING',
                        decision_payload: { verified: true, evidence_reference: 'Συνθετικό τεκμήριο', corrected_row_ids: [] },
                        notes: 'Συνθετική διαχειριστική απόφαση', reuse_scope: 'ONE_TIME' }
                }));
                assert.ok(recorded.decision);
                const storedDecision = await CanonicalDecision.findOne({ team: scope.team, employee_kodikos: orphan.kodikos }).lean();
                assert.equal(storedDecision.decision_type, 'CARD_VERIFICATION_PENDING');
                const stale = await call(controller.getWeeklyCanonicalDecisionCurrent, { session, query: weeklyInput(orphan) });
                assert.equal(stale.payload.code, 'EMPLOYMENT_INTERIM_DECISION_STALE');
                success(await calculate());
                orphan = await projected(2, 8);
                const reviewed = success(await call(controller.getWeeklyCanonicalDecisionCurrent, {
                    session, query: weeklyInput(orphan)
                }));
                assert.equal(reviewed.applicability, 'APPLICABLE');
                console.log('PASS weekly management decision persisted');
            }

            const work_intervals = [{ pairNumber: 1, start: '08:00', end: '16:00' }];
            const preview = success(await call(controller.previewProdhlomenaOrariaOrphanResolution, { session,
                params: { id: String(orphan._id) }, body: { work_intervals, interim_evidence: orphan.interim_evidence } }));
            success(await save(orphan, {}, { orphan_resolution: { work_intervals, approve: true,
                preview_fingerprint: preview.preview_fingerprint } }));
            assert.equal((await row(2, 8)).orphan_card_resolution.status, 'HR_APPROVED');
            assert.equal((await row(2, 8)).cards_eos_ora_01, '');
            console.log('PASS orphan approved with original card intact');

            approved = await reviewApproval();

            success(await calculate(makeDate(14)));
            assert.equal((await projected(0, 8, makeDate(14))).eos_ora_01_apologistika, '15:30');
            assert.equal((await projected(1, 8, makeDate(14))).adeia_apologistika, true);
            assert.equal((await projected(2, 8, makeDate(14))).orphan_card_resolution.status, 'HR_APPROVED');

            const companySettings = await CompaniesModel.collection.findOne({ _id: company });
            await CompaniesModel.collection.updateOne({ _id: company }, { $set: { apoysies_meionoyn_apodoxes: false } });
            success(await calculate(makeDate(14)));
            assert.equal((await projected(0, 8, makeDate(14))).interim_decision_needs_review, true);
            assert.deepEqual(await reviewApproval(), approved);
            await CompaniesModel.collection.updateOne({ _id: company }, {
                $set: { apoysies_meionoyn_apodoxes: companySettings.apoysies_meionoyn_apodoxes }
            });
            success(await calculate(makeDate(14)));
            assert.equal((await projected(0, 8, makeDate(14))).interim_decision_needs_review, false);
            let transferCandidate = await projected(3, 10, makeDate(14));
            const transfer = (body, input = weeklyInput(transferCandidate)) =>
                call(controller.interimWeeklyRepoTransfer, { session, body: { ...input, ...body } });
            const transferScope = { ...scope, employee_kodikos: employees[3].kodikos };
            const unchangedPair = () => Promise.all([row(3, 10), row(3, 12)]);
            let transferPreview = success(await transfer({}));
            assert.deepEqual([transferPreview.source, transferPreview.target], ['2026-12-12', '2026-12-10']);

            const originalPair = await unchangedPair();
            const future = await row(3, 20);
            const futureAttempt = await transfer({}, { ...weeklyInput(transferCandidate),
                interim_row_id: String(future._id), week_start: '2026-12-14' });
            assert.equal(futureAttempt.payload.code, 'EMPLOYMENT_INTERIM_DECISION_STALE');
            const command = { approve: true, fingerprint: transferPreview.fingerprint,
                reason: 'Συνθετική εγκεκριμένη μεταφορά', request_id: randomUUID() };
            // Reject only the final execution insert, after both day updates,
            // both audits and the approval have been attempted in the transaction.
            const database = isolated.connection.db;
            const collectionName = Execution.collection.name;
            await database.command({ collMod: collectionName,
                validator: { request_id: { $ne: command.request_id } } });
            try {
                assert.equal((await transfer(command)).payload.success, false);
            } finally { await database.command({ collMod: collectionName, validator: {} }); }
            assert.deepEqual(await unchangedPair(), originalPair);
            assert.equal(await Execution.countDocuments(transferScope), 0);
            assert.equal(await Decision.countDocuments(transferScope), 0);
            const pairIds = originalPair.map(day => day._id);
            const transferAudits = { prodhlomena_oraria_id: mongoose.trusted({ $in: pairIds }) };
            assert.equal(await ProdhlomenaOrariaAuditModel.countDocuments(transferAudits), 0);

            const inWeekChange = { cards_eos_ora_01: '16:15', cards_ores_ergasias: 8.25 };
            await set(3, 9, inWeekChange);
            assert.equal((await transfer(command)).payload.code, 'EMPLOYMENT_INTERIM_DECISION_STALE');
            assert.deepEqual(await unchangedPair(), originalPair);
            await set(3, 9, { cards_eos_ora_01: '16:00', cards_ores_ergasias: 8 });
            success(await calculate(makeDate(14)));
            transferCandidate = await projected(3, 10, makeDate(14));
            transferPreview = success(await transfer({}));
            const verified = { ...command, fingerprint: transferPreview.fingerprint };
            const concurrent = await Promise.all([transfer(verified), transfer(verified)]);
            assert.equal(concurrent.filter(reply => reply.payload?.success && !reply.payload?.idempotent).length, 1);
            assert.equal(success(await transfer(verified)).idempotent, true);
            assert.equal((await transfer({ ...verified, request_id: randomUUID() })).payload.success, false);
            assert.equal(await Execution.countDocuments(transferScope), 1);
            assert.equal(await Decision.countDocuments(transferScope), 1);
            assert.equal(await ProdhlomenaOrariaAuditModel.countDocuments(transferAudits), 2);
            const execution = await Execution.findOne(transferScope).lean();
            assert.equal(execution.execution_status, 'APPLIED');
            assert.equal(String(execution.source_prodhlomena_oraria_id), String(originalPair[1]._id));
            assert.equal(String(execution.target_prodhlomena_oraria_id), String(originalPair[0]._id));
            assert.deepEqual((await unchangedPair()).map(day => day.repo_apologistika), [true, false]);
            console.log('PASS repo transfer, rollback, stale and future guards, idempotency and single application');

            const stale = await projected(0, 9, makeDate(14));

            const { scheduleSheet } = require('../fixtures/erganiImportTransactionFixture');
            const receipt = { rowNumber: 1, ypokatasthma: '0000', afm: employees[0].afm,
                hmeromhnia_raw: '09/12/2026', apo_ora: '08:00', eos_ora: '16:30', h_check: 'Ok' };
            const importRange = { startDate: makeDate(8), endDate: makeDate(9) };
            const deps = { authorizedScope: scope, importRange };
            const schedule = await controller.__scheduleDownloadTestHooks.saveTelikoToProdhlomena(
                scheduleSheet([{ ...receipt, eos_ora: '16:00' }, { ...receipt, hmeromhnia_raw: '08/12/2026', eos_ora: '16:00' }]),
                '2026', scope, deps);
            assert.equal(schedule.diagnostics.length, 0);
            assert.ok(schedule.matchedCount >= 2);
            assert.deepEqual((await reviewApproval()).rows.map(day => day.approval), approved.rows.map(day => day.approval));
            assert.deepEqual((await reviewApproval()).audits, approved.audits);
            const cards = await controller.__cardsDownloadTestHooks.saveKartesPayloadToMongo([receipt], deps);
            assert.equal(cards.diagnostics.length, 0);
            assert.ok(cards.matchedCount >= 2);
            assert.deepEqual((await reviewApproval()).rows.map(day => day.approval), approved.rows.map(day => day.approval));
            assert.deepEqual((await reviewApproval()).audits, approved.audits);
            assert.equal((await row(0, 9)).cards_eos_ora_01, '16:30');
            assert.equal((await save(stale, { apologistiko_biblio: true })).payload.code, 'EMPLOYMENT_INTERIM_DECISION_STALE');
            success(await calculate(makeDate(14)));
            assert.equal((await row(0, 8)).eos_ora_01_apologistika, '15:30');
            assert.equal((await row(1, 8)).adeia_apologistika, true);
            assert.deepEqual((await unchangedPair()).map(day => day.repo_apologistika), [true, false]);
            transferCandidate = await projected(3, 10, makeDate(14));
            assert.equal((await transfer({})).payload.code, 'EMPLOYMENT_INTERIM_TRANSFER_ALREADY_APPLIED');
            const changeAppliedPair = await save(transferCandidate, { repo_apologistika: false });
            assert.equal(changeAppliedPair.payload.success, false);
            assert.deepEqual((await unchangedPair()).map(day => day.repo_apologistika), [true, false]);
            assert.deepEqual(await reviewApproval(), approved);
            console.log('PASS unaffected decisions survive actual declared and card reimports and interim recalculation');

            const finalized = await call(controller.finalizeEmploymentReviewPeriod, { session, method: 'POST',
                body: { ypokatasthma: '0000', reason: 'Συνθετική δοκιμή', request_id: 'interim-synthetic-finalize' } });
            assert.equal(finalized.payload.success, false);
            assert.equal((await PeriodModel.findOne(activePeriod).lean()).status, 'OPEN');
            assert.equal((await PeriodModel.findOne(activePeriod).lean()).successful_calculation_version, 0);
            console.log('PASS interim results cannot finalize the month');
        });
        const managementBeforeMonth = await CanonicalDecision.findOne({ ...scope, employee_kodikos: employees[2].kodikos }).lean();
        await atTime(clock.monthly, async () => {
            const originalCardsEnd = (await row(0, 8)).cards_eos_ora_01;
            await set(0, 8, { cards_eos_ora_01: '16:15' });
            const staleMonth = await calculate(end, 'MONTHLY', start);
            assert.equal(staleMonth.payload.code, 'EMPLOYMENT_INTERIM_APPROVAL_REVIEW_REQUIRED');
            assert.equal((await PeriodModel.findOne(activePeriod).lean()).successful_calculation_version, 0);
            assert.deepEqual(await reviewApproval(), approved);
            await set(0, 8, { cards_eos_ora_01: originalCardsEnd });
            success(await calculate(end, 'MONTHLY', start));
            const month = await PeriodModel.findOne(activePeriod).lean();
            assert.equal(month.status, 'OPEN');
            assert.equal(month.successful_calculation_version, 1);
            assert.deepEqual(await reviewApproval(), approved);
            assert.equal((await row(0, 8)).ergani_pipeline.calculation_pending, false);
            assert.equal((await row(3, 10)).repo_apologistika, true);
            assert.equal((await row(3, 12)).repo_apologistika, false);
            assert.deepEqual(await CanonicalDecision.findById(managementBeforeMonth._id).lean(), managementBeforeMonth);
            const previousSession = { ...session, periodInUse: '11' };
            const previousWrite = await call(controller.updateProdhlomenaOrariaReviewRecord, {
                session: previousSession, params: { id: String(previousDay._id) },
                body: { reason: 'Συνθετική απαγορευμένη μεταβολή', updates: {},
                    orphan_resolution: { approve: true }, interim_evidence: { day: 'prior', week: 'prior' },
                    interim_request_id: randomUUID() }
            });
            assert.equal(previousWrite.payload.success, false);
            const previousRead = await call(controller.getProdhlomenaOrariaForReview, { session: previousSession, method: 'GET',
                path: '/api/prodhlomena-oraria/review', query: { calculation_mode: 'INTERIM', ypokatasthma: '0000',
                    apo_hmeromhnia: '2026-11-23', eos_hmeromhnia: '2026-11-29' } });
            assert.equal(previousRead.payload.code, 'EMPLOYMENT_INTERIM_PERIOD_NOT_OPEN');
            assert.deepEqual(await prior(), originalPrior);
            console.log('PASS final monthly calculation preserves approvals and earlier finalized period byte for byte');
        });
    } finally { await isolated.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
