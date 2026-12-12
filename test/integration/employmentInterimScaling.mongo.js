'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { startApprovedProposalMongo } = require('../fixtures/employeeHistoryApprovedProposalMongo');
const { completeSyntheticEmploymentTerms } = require('../fixtures/employeeCompleteProfileFixture');

const sizes = [11, 100, 1000, 2000];
const size = Number(process.argv[3]);
const binary = process.argv[2];
const output = process.argv[4];
const cardOnly = process.argv.includes('--card-only');
const phaseTwo = cardOnly || process.argv.includes('--phase-two');
const phaseTwoMatrix = process.argv.includes('--phase-two-matrix');
const phaseTwoAllWeeks = process.argv.includes('--phase-two-all-weeks');
const phaseThreeMatrix = process.argv.includes('--phase-three-matrix');
const phaseThree = phaseThreeMatrix || process.argv.includes('--phase-three');
const certifyOnly = phaseThree || process.argv.includes('--certify-only');
const compareAndCertify = process.argv.includes('--compare-and-certify');
const withoutLeadingWeek = process.argv.includes('--no-leading-boundary');
assert.ok(sizes.includes(size), 'Pass a supported employee count.');
assert.ok(binary && path.isAbsolute(binary), 'Pass a local mongod executable.');
assert.ok(output && output.startsWith('/tmp/'), 'Write measurements to an isolated temporary directory.');

const objectId = () => new mongoose.Types.ObjectId();
const makeDate = day => new Date(withoutLeadingWeek ? Date.UTC(2027, 2, day) : Date.UTC(2026, 11, day));
const dateKey = date => date.toISOString().slice(0, 10);
const start = makeDate(1);
const end = makeDate(31);
const weekStart = makeDate(withoutLeadingWeek ? 8 : 7);
const weekEnd = makeDate(withoutLeadingWeek ? 14 : 13);
const clock = withoutLeadingWeek ? {
    interim: '2027-03-16T10:00:00+02:00',
    monthly: '2027-04-01T10:00:00+03:00'
} : {
    interim: '2026-12-15T10:00:00+02:00',
    monthly: '2027-01-01T10:00:00+02:00'
};
const round = value => Math.round(value * 100) / 100;
const snapshots = require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { cardsPipelineState } = require('../../server/services/ergazomenoi/erganiDataPipelineService');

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

function watchMongo(client, dailyCollection) {
    let current;
    const commands = new Map();
    client.on('commandStarted', ({ commandName, command, requestId }) => {
        if (!current) return;
        current.commands[commandName] = (current.commands[commandName] || 0) + 1;
        if (commandName !== 'update' || command.update !== dailyCollection) return;
        commands.set(requestId, current);
        for (const update of command.updates) if (update.q?._id) current.ids.add(String(update.q._id));
    });
    client.on('commandSucceeded', ({ requestId, reply }) => {
        const sample = commands.get(requestId);
        if (!sample) return;
        sample.dailyRewrites += Number(reply.nModified) || 0;
        commands.delete(requestId);
    });
    client.on('commandFailed', ({ requestId }) => commands.delete(requestId));
    return async function measure(name, execute) {
        const sample = current = { commands: {}, ids: new Set(), dailyRewrites: 0 };
        const before = performance.now();
        const response = await execute();
        current = null;
        return { name, elapsedMs: round(performance.now() - before),
            mongoCommands: Object.values(sample.commands).reduce((total, count) => total + count, 0),
            commandBreakdown: sample.commands, dailyWriteTargets: sample.ids.size, dailyRewrites: sample.dailyRewrites,
            processPeakRssMiB: round(process.resourceUsage().maxRSS / 1024),
            ...(response ? { httpStatus: response.code, code: response.payload?.code,
                returnedRows: response.payload?.rows?.length, totalRows: response.payload?.total,
                snapshotBytes: response.payload?.snapshot_bytes,
                snapshotBytesIsMinimum: response.payload?.snapshot_bytes_is_minimum,
                reusedEmploymentRows: response.payload?.reused_employment_rows,
                availability: response.payload?.success } : {}) };
    };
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
        // The helper verifies the child process, loopback and temporary dbpath before yielding.
        const client = isolated.connection.getClient();
        const { maxBsonObjectSize } = await isolated.connection.db.admin().command({ hello: 1 });
        assert.equal(isolated.connection.host, '127.0.0.1');
        mongoose.connection.setClient(client);
        assert.equal(mongoose.connection.db.databaseName, 'payroll_approved_proposal_test');
        const controller = require('../../server/controllers/ergazomenoi/erganhController');
        const { PeriodsModel } = require('../../server/models/stathera_arxeia');
        const { CompaniesModel, YpokatasthmataModel } = require('../../server/models/companies');
        const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../server/models/ergazomenoi');
        const PeriodModel = require('../../server/models/apasxoliseisPeriodControl');
        const company = objectId();
        const scope = { team: 'SYNTHETIC_INTERIM_LOAD', company_kod: String(company), ypokatasthma: '0000' };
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
            ApasxolhseisModel]) await model.createIndexes();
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
        assert.equal(await ProdhlomenaOrariaModel.countDocuments({ ...scope,
            hmeromhnia: mongoose.trusted({ $gte: start, $lte: end }) }), size * 31);
        let archivedCorrective;
        if (!withoutLeadingWeek) {
            const previous = { ...scope, period_start: new Date('2026-11-01'), period_end: makeDate(0) };
            const previousBoundary = employees.map(employee => {
                const row = fixtureDay(scope, employee, previous.period_end);
                return { ...row, is_locked: true, ergani_pipeline: { cards_pending: false, calculation_pending: false },
                    ores_ergasias_apologistika: row.ores_ergasias,
                    ores_pragmatikhs_ergasias_apologistika: row.cards_ores_ergasias,
                    kathgoria_ergasias_apologistika: 'ΕΡΓ',
                    apo_ora_01_apologistika: row.cards_apo_ora_01, eos_ora_01_apologistika: row.cards_eos_ora_01,
                    effective_profile_resolved: { profile_employee_id: employee._id, typos_ebdomadas: '5HMERH',
                        typos_apasxolhshs: '0', hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40,
                        mo_oron_hmerhsias_ergasias: 8, dialleima_entos_ektos_orarioy: true,
                        dialleima_se_lepta: employee.dialleima_se_lepta } };
            });
            const frozen = snapshots.buildEmploymentPeriodFrozenSnapshot({ scope: previous,
                dailyResults: previousBoundary, employees });
            const previousId = objectId();
            await require('../../server/models/apasxoliseisPeriodFrozenSnapshot').collection.insertOne({
                ...previous, _id: previousId, historical_reconstruction_version: 0,
                snapshot_schema_version: frozen.snapshot_schema_version, frozen_snapshot: frozen.snapshot,
                frozen_snapshot_fingerprint: frozen.frozen_snapshot_fingerprint, request_id: 'scale-synthetic-previous'
            });
            await PeriodModel.collection.insertOne({ ...previous, status: 'FINALIZED', version: 1,
                frozen_snapshot_id: previousId, frozen_snapshot_fingerprint: frozen.frozen_snapshot_fingerprint });
            await ProdhlomenaOrariaModel.collection.insertMany(previousBoundary);
            if (phaseThreeMatrix) {
                const Corrective = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
                const id = objectId();
                const result = { daily_results: frozen.snapshot.daily_results.map(row => ({ ...row })), deviations: [] };
                await Corrective.collection.insertOne({ ...previous, _id: id, case_id: 'scale-legacy-corrective',
                    status: 'CLOSED', baseline_snapshot_reference: previousId,
                    baseline_fingerprint: frozen.frozen_snapshot_fingerprint, corrected_result: result,
                    corrected_result_fingerprint: snapshots.hashCanonical(result) });
                archivedCorrective = { model: Corrective, id,
                    raw: await Corrective.collection.findOne({ _id: id }, { raw: true }) };
            }
        }
        const measure = watchMongo(client, ProdhlomenaOrariaModel.collection.name);
        const results = [];
        const comparison = { rows: 0, differences: 0, byField: {} };
        const record = async (label, work) => {
            console.log('BEGIN_MEASUREMENT', JSON.stringify({ employees: size, label }));
            const metric = await measure(label, work);
            results.push(metric);
            console.log('MEASUREMENT', JSON.stringify({ employees: size, ...metric }));
            await fs.writeFile(output, JSON.stringify({ employees: size, rows: size * 31,
                results, fullVs7Day: certifyOnly ? null : comparison }, null, 2) + '\n');
            return metric;
        };
        function calculate(from, through, mode) {
            return call(controller.calcApasxolhseisPeriodoy, { session, method: 'POST',
                path: '/ergazomenoi/programmata/calcApasxolhseisPeriodoy',
                body: { apo_hmeromhnia: dateKey(from), eos_hmeromhnia: dateKey(through), calculation_mode: mode },
                programmataAccessScope: { effectiveTeam: scope.team, companyId: scope.company_kod,
                    ypokatasthma: '0000', dateRange: { startDate: from, endDate: through } } });
        }
        const interim = () => calculate(weekStart, weekEnd, 'INTERIM');
        const review = (from, through, mode) => call(controller.getProdhlomenaOrariaForReview, { session,
            method: 'GET', path: '/api/prodhlomena-oraria/review',
            query: { apo_hmeromhnia: dateKey(from), eos_hmeromhnia: dateKey(through), ypokatasthma: '0000',
                page: '1', limit: '5000', ...(mode ? { calculation_mode: mode } : { include_period_control: 'true' }) } });
        const lock = () => call(controller.transitionEmploymentReviewPeriodControl, { session, method: 'POST',
            params: { action: 'lock' }, body: { ypokatasthma: '0000', reason: 'Συνθετική δοκιμή',
                request_id: 'scale-synthetic-lock' } });
        if (phaseTwoMatrix) {
            assert.equal(size, 11);
            const collection = ProdhlomenaOrariaModel.collection;
            const criteria = (person, day) => ({ ...scope, kodikos: employees[person].kodikos, hmeromhnia: makeDate(day) });
            const find = (person, day) => collection.findOne(criteria(person, day));
            const projections = (from, through) => collection.find({ ...scope, hmeromhnia: { $gte: makeDate(from), $lte: makeDate(through) } },
                { projection: { 'ergani_pipeline.interim': 1 } }).sort({ _id: 1 }).toArray();
            async function run(from, through, writes) {
                const result = await measure('matrix', () => calculate(makeDate(from), makeDate(through), 'INTERIM'));
                assert.equal(result.availability, true, result.code);
                assert.equal(result.dailyRewrites, writes);
                return result;
            }
            const changeCards = async (person, day, value) => {
                const old = await find(person, day);
                const [hours, minutes] = value.split(':').map(Number);
                const updated = { ...old, cards_eos_ora_01: value, cards_ores_ergasias: hours - 8 + minutes / 60 };
                await collection.updateOne(criteria(person, day), { $set: { cards_eos_ora_01: updated.cards_eos_ora_01,
                    cards_ores_ergasias: updated.cards_ores_ergasias, ergani_pipeline: cardsPipelineState(old, updated) } });
            };
            const monthState = () => PeriodModel.findOne(activePeriod).lean();
            await atTime('2026-12-29T10:00:00+02:00', async () => {
                await run(7, 13, size * 7);
                await run(7, 13, 0);
                const before = await projections(7, 13);
                await changeCards(0, 9, '17:00');
                await run(7, 13, 7);
                assert.equal((await find(0, 9)).ergani_pipeline.interim.fields.ores_pragmatikhs_ergasias_apologistika, 9);
                const after = await projections(7, 13);
                assert.equal(after.filter((row, i) => row.ergani_pipeline.interim.calculationId !==
                    before[i].ergani_pipeline.interim.calculationId).length, 7);
                await changeCards(1, 10, '17:00');
                await changeCards(2, 11, '17:00');
                await run(7, 13, 14);
                const unchangedWeek = await projections(7, 13);
                await run(21, 27, size * 7);
                assert.deepEqual(await projections(7, 13), unchangedWeek);
                assert.ok((await projections(14, 20)).every(row => !row.ergani_pipeline?.interim));
                await run(7, 14, size);
                assert.deepEqual(await projections(7, 13), unchangedWeek);
                assert.equal((await find(0, 14)).ergani_pipeline.interim.week_status, 'OPEN_WEEK_PENDING_COMPLETION');
                await run(7, 21, size * 8);
                assert.equal((await find(0, 14)).ergani_pipeline.interim.week_status, 'COMPLETE');
                await run(14, 20, 0);
                assert.equal((await monthState()).successful_calculation_version, 0);

                const initial = await find(0, 9);
                const declared = { ...initial, apo_ora_01: '09:00' };
                const { declaredPipelineState } = require('../../server/services/ergazomenoi/erganiDataPipelineService');
                await collection.updateOne(criteria(0, 9), { $set: { apo_ora_01: declared.apo_ora_01,
                    ergani_pipeline: declaredPipelineState(initial, declared) } });
                assert.equal((await calculate(makeDate(7), makeDate(13), 'INTERIM')).payload.code,
                    'ERGANI_CARDS_REQUIRED_BEFORE_CALCULATION');
                await changeCards(0, 9, '17:00');
                await run(7, 13, 7);
                assert.equal((await find(0, 9)).apo_ora_01, '09:00');
                await IstorikoProslhpseonAllagonModel.collection.updateOne({ ...scope, kodikos: employees[0].kodikos },
                    { $set: { dialleima_se_lepta: 45, dialleima_entos_ektos_orarioy: false } });
                await run(7, 13, 7);
                const work = (await find(0, 9)).ergani_pipeline.interim.fields.ores_pragmatikhs_ergasias_apologistika;
                assert.equal(work, 8.25);
                await CompaniesModel.collection.updateOne({ _id: company, team: scope.team },
                    { $set: { apoysies_meionoyn_apodoxes: false } });
                await run(7, 13, size * 7);
                assert.equal((await find(0, 9)).ergani_pipeline.interim.fields.compensation_breakdown_apologistika.payable.reducesPay, false);
                await changeCards(0, 9, '17:30');
                const concurrent = await Promise.all([1, 2].map(() => calculate(makeDate(7), makeDate(13), 'INTERIM')));
                assert.equal(concurrent.reduce((sum, item) => sum + (item.payload.recordsUpdated || 0), 0), 7);
                await run(7, 13, 0);

                await changeCards(0, 9, '18:00');
                const rollback = await projections(7, 13);
                const prohibited = await find(0, 10);
                await isolated.connection.db.command({ collMod: collection.name, validator: { $or: [
                    { _id: { $ne: prohibited._id } },
                    { 'ergani_pipeline.interim.calculationId': prohibited.ergani_pipeline.interim.calculationId }
                ] } });
                try { assert.equal((await interim()).payload.success, false); }
                finally { await isolated.connection.db.command({ collMod: collection.name, validator: {} }); }
                assert.deepEqual(await projections(7, 13), rollback);
                assert.equal((await monthState()).active_calculation_id, '');
                await run(7, 13, 7);
                assert.equal((await find(0, 9)).ergani_pipeline.interim.fields.ores_pragmatikhs_ergasias_apologistika, 9.25);

                await changeCards(0, 9, '18:30');
                const beforeSourceRace = await projections(7, 13);
                const dependencies = controller.employmentPeriodCalculationDependencies;
                controller.employmentPeriodCalculationDependencies = options => {
                    const real = dependencies(options);
                    return { ...real, preloadEffectiveHolidayContextProvider: async args => {
                        const provider = await real.preloadEffectiveHolidayContextProvider(args);
                        await CompaniesModel.collection.updateOne({ _id: company, team: scope.team },
                            { $set: { apoysies_meionoyn_apodoxes: true } });
                        return provider;
                    } };
                };
                try {
                    assert.equal((await interim()).payload.code, 'EMPLOYMENT_CALCULATION_INPUTS_CHANGED');
                } finally { controller.employmentPeriodCalculationDependencies = dependencies; }
                assert.deepEqual(await projections(7, 13), beforeSourceRace);
                await run(7, 13, size * 7);
            });
            await atTime(clock.monthly, async () => {
                const missing = await collection.findOneAndDelete(criteria(0, 6));
                assert.ok(missing);
                assert.equal((await calculate(start, end, 'MONTHLY')).payload.code, 'EMPLOYMENT_MONTH_COVERAGE_INCOMPLETE');
                assert.equal((await monthState()).successful_calculation_version, 0);
                assert.equal((await lock()).payload.code, 'EMPLOYMENT_MONTH_CALCULATION_REQUIRED');
                await collection.insertOne(missing);
            });
            console.log('PASS incremental ledger, multiple employees, extension, overlaps, gaps, new inputs, concurrency and rollback');
            return;
        }
        if (!certifyOnly) await atTime(clock.interim, async () => {
            if (phaseTwo) {
                assert.equal((await interim()).payload.success, true);
                if (!cardOnly) {
                    const replay = await record('recalculate_without_change', interim);
                    assert.equal(replay.dailyRewrites, 0);
                }
            } else if (!compareAndCertify) {
                assert.equal((await record('interim_1_day', () => calculate(weekStart, weekStart, 'INTERIM'))).availability, true);
                assert.equal((await record('interim_7_days', interim)).availability, true);
                const openLock = await lock();
                assert.equal(openLock.payload.code, 'EMPLOYMENT_MONTH_CALCULATION_REQUIRED');
                assert.equal((await PeriodModel.findOne(activePeriod).lean()).status, 'OPEN');
            }
            const changeKey = { ...scope, kodikos: employees[0].kodikos, hmeromhnia: makeDate(9) };
            const old = await ProdhlomenaOrariaModel.findOne(changeKey).lean();
            const updated = { ...old, cards_eos_ora_01: '16:30', cards_ores_ergasias: 8.5 };
            const changed = await ProdhlomenaOrariaModel.updateOne(changeKey, { $set: { cards_eos_ora_01: updated.cards_eos_ora_01,
                cards_ores_ergasias: updated.cards_ores_ergasias, ergani_pipeline: cardsPipelineState(old, updated) } });
            assert.equal(changed.modifiedCount, 1);
            if (compareAndCertify) assert.equal((await interim()).payload.success, true);
            else {
                const change = await record('recalculate_1_changed_day', interim);
                assert.equal(change.availability, true);
                if (phaseTwo) {
                    assert.equal(change.dailyRewrites, 7);
                    assert.equal(change.dailyWriteTargets, 7);
                } else assert.equal((await record('interim_review_7_days', () => review(weekStart, weekEnd, 'INTERIM'))).availability, true);
            }
        });
        if (cardOnly) return;
        const inWeek = { ...scope, hmeromhnia: mongoose.trusted({ $gte: weekStart, $lte: weekEnd }) };
        const interimRows = certifyOnly ? null : new Map((await ProdhlomenaOrariaModel.find(inWeek)
            .select('_id ergani_pipeline').lean()).map(row => [String(row._id), row.ergani_pipeline.interim.fields]));

        const fullVsIncremental = phaseTwo ? { rows: size * 31, match: false } : null;
        const frozenVerification = {};
        async function storedDigest() {
            const digest = createHash('sha256');
            const update = value => digest.update(JSON.stringify(snapshots.canonicalize(value)) + '\n');
            const filter = { ...scope, hmeromhnia: mongoose.trusted({ $gte: start, $lte: end }) };
            for await (const row of ProdhlomenaOrariaModel.find(filter).sort({ kodikos: 1, hmeromhnia: 1 }).lean().cursor()) {
                const { updatedAt, __v, ...fields } = row;
                update(fields);
            }
            const { ProdhlomenaOrariaDeviationsModel } = require('../../server/models/ergazomenoi');
            for (const model of [ProdhlomenaOrariaDeviationsModel,
                require('../../server/models/apasxoliseisWeeklyCanonicalDecision'),
                require('../../server/models/apasxoliseisWeeklyRepoTransferExecution')]) {
                for await (const row of model.find(scope).sort({ kodikos: 1, week_apo: 1, deviation_type: 1 }).lean().cursor()) {
                    const { _id, createdAt, updatedAt, __v, ...fields } = row;
                    update(fields);
                }
            }
            return digest.digest('hex');
        }

        if (phaseThreeMatrix) {
            assert.equal(size, 11);
            await atTime(clock.interim, async () => {
                assert.equal((await interim()).payload.success, true);
                assert.equal((await lock()).payload.code, 'EMPLOYMENT_MONTH_CALCULATION_REQUIRED');
            });
        }
        await atTime(clock.monthly, async () => {
            const full = () => calculate(start, end, 'MONTHLY');
            if (phaseTwo) {
                if (phaseTwoAllWeeks) {
                    assert.ok(withoutLeadingWeek);
                    for (const [first, last] of [[start, makeDate(14)], [makeDate(15), end]]) {
                        const interimSlice = await calculate(first, last, 'INTERIM');
                        assert.equal(interimSlice.payload.success, true);
                    }
                }
                const dayCollection = ProdhlomenaOrariaModel.collection;
                const selector = { ...scope, hmeromhnia: { $gte: start, $lte: end } };
                const originals = mongoose.connection.db.collection('synthetic_phase_two_originals');
                await dayCollection.aggregate([{ $match: selector }, { $out: originals.collectionName }]).toArray();
                await dayCollection.updateMany(selector, { $unset: { 'ergani_pipeline.interim': '' } });
                const baseline = await record('full_month_without_interim', full);
                assert.equal(baseline.availability, true);
                const expected = await storedDigest();
                const replacements = [];
                for await (const row of originals.find()) {
                    replacements.push({ replaceOne: { filter: { _id: row._id }, replacement: row } });
                    if (replacements.length !== 1000) continue;
                    await dayCollection.bulkWrite(replacements);
                    replacements.length = 0;
                }
                if (replacements.length) await dayCollection.bulkWrite(replacements);
                const reused = await record('monthly_coverage_calculation', full);
                assert.equal(reused.availability, true);
                assert.ok(reused.reusedEmploymentRows > 0);
                assert.equal(await storedDigest(), expected, 'Every stored monthly result and weekly decision/deviation must match.');
                fullVsIncremental.match = true;
            } else if (certifyOnly || compareAndCertify) {
                if (phaseThreeMatrix) {
                    const collection = ProdhlomenaOrariaModel.collection;
                    const missing = await collection.findOneAndDelete({ ...scope, kodikos: employees[0].kodikos, hmeromhnia: makeDate(15) });
                    assert.equal((await full()).payload.code, 'EMPLOYMENT_MONTH_COVERAGE_INCOMPLETE');
                    assert.equal((await lock()).payload.code, 'EMPLOYMENT_MONTH_CALCULATION_REQUIRED');
                    await collection.insertOne(missing);
                }
                assert.equal((await full()).payload.success, true);
            }
            else assert.equal((await record('full_month_calculation', full)).availability, true);
            if (interimRows) {
                for await (const row of ProdhlomenaOrariaModel.find(inWeek).lean().cursor()) {
                    const fields = interimRows.get(String(row._id));
                    assert.ok(fields);
                    comparison.rows++;
                    for (const [field, value] of Object.entries(fields)) {
                        if (field === 'ergani_pipeline') continue;
                        if (JSON.stringify(snapshots.canonicalize(value)) !== JSON.stringify(snapshots.canonicalize(row[field]))) {
                            comparison.differences++;
                            comparison.byField[field] = (comparison.byField[field] || 0) + 1;
                        }
                    }
                }
            }
            if (!phaseTwo && !certifyOnly && !compareAndCertify) await record('regular_review_month', () => review(start, end));
            const locked = await lock();
            assert.equal(locked.payload.success, true, JSON.stringify(locked.payload));
            const finalize = () => call(controller.finalizeEmploymentReviewPeriod, { session,
                method: 'POST', body: { ypokatasthma: '0000', reason: 'Συνθετική πιστοποίηση',
                    request_id: 'scale-synthetic-finalization' } });
            if (!phaseThree) { await record('final_month_certification', finalize); return; }
            const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
            const rawPrior = !withoutLeadingWeek && await Frozen.collection.findOne({ ...scope, period_end: makeDate(0) }, { raw: true });
            const store = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
            const partsCollection = mongoose.connection.db.collection(store.COLLECTION);
            let expectedContent;
            if (phaseThreeMatrix) {
                const input = await controller.__periodFinalizationTestHooks.loadEmploymentPeriodFrozenSnapshotInput(
                    { session }, activePeriod, null, { segmented: true });
                expectedContent = snapshots.buildEmploymentPeriodFrozenSnapshot({ ...input, scope: activePeriod });
                const assertUnpublished = async () => {
                    const control = await PeriodModel.findOne(activePeriod).lean();
                    assert.equal(control.status, 'LOCKED');
                    assert.equal(control.frozen_snapshot_id, null);
                    assert.equal(await Frozen.collection.countDocuments(activePeriod), 0);
                };
                await mongoose.connection.db.createCollection(store.COLLECTION, {
                    validator: { _id: { $not: /:00000002$/ } }
                });
                assert.equal((await finalize()).payload.success, false);
                assert.equal(await partsCollection.countDocuments(), 2);
                await assertUnpublished();
                await mongoose.connection.db.command({ collMod: store.COLLECTION, validator: {} });
                const row = await ProdhlomenaOrariaModel.collection.findOne({ ...scope, kodikos: employees[0].kodikos,
                    hmeromhnia: makeDate(9) });
                const originalStage = store.stageEmploymentFrozenSnapshot;
                store.stageEmploymentFrozenSnapshot = options => originalStage({ ...options, async onPart(part, count) {
                    if (count === 2) await ProdhlomenaOrariaModel.collection.updateOne({ _id: row._id },
                        { $set: { cards_eos_ora_01: '16:42' } });
                } });
                try {
                    const stale = await finalize();
                    assert.ok(['PERIOD_FINALIZE_SNAPSHOT_STALE', 'EMPLOYMENT_CALCULATION_INPUTS_CHANGED'].includes(stale.payload.code),
                        JSON.stringify(stale.payload));
                } finally {
                    store.stageEmploymentFrozenSnapshot = originalStage;
                    await ProdhlomenaOrariaModel.collection.updateOne({ _id: row._id },
                        { $set: { cards_eos_ora_01: row.cards_eos_ora_01 } });
                }
                await assertUnpublished();
            }
            const finalization = await record('final_month_certification', async () => {
                const candidates = phaseThreeMatrix ? await Promise.all([finalize(), finalize()]) : [await finalize()];
                const published = candidates.filter(reply => reply.code === 201);
                assert.equal(published.length, 1, JSON.stringify(candidates.map(reply => reply.payload)));
                if (phaseThreeMatrix) assert.equal(candidates.filter(reply => reply.code === 200 && reply.payload.idempotent).length, 1);
                return published[0];
            });
            const state = await PeriodModel.findOne(activePeriod).lean();
            assert.equal(state.status, 'FINALIZED');
            const raw = await Frozen.collection.findOne({ _id: state.frozen_snapshot_id });
            assert.equal(raw.frozen_snapshot, undefined);
            assert.equal(raw.frozen_snapshot_fingerprint, state.frozen_snapshot_fingerprint);
            const manifest = raw.storage_manifest;
            const sizeOfManifest = mongoose.mongo.BSON.calculateObjectSize(raw);
            const { employees: pendingEmployees, ...handoff } = manifest.weeklyHandoff;
            assert.deepEqual(handoff, { week_start: dateKey(makeDate(28)), week_end: '2027-01-03',
                target_month: '2027-01', status: 'PENDING', amount: null });
            assert.equal(new Set(pendingEmployees.map(employee => employee.kodikos)).size, size);
            assert.equal(await ProdhlomenaOrariaModel.collection.countDocuments({ ...scope, hmeromhnia: { $gt: end } }), 0);
            let document;
            const readMetric = await record('read_final_snapshot', async () => {
                document = await Frozen.findById(state.frozen_snapshot_id).lean();
                assert.equal(document.frozen_snapshot.daily_results.length, size * 31);
                assert.equal(document.frozen_snapshot.weekly_calculation_context.rows.length, size * 32);
                assert.equal(snapshots.storedFrozenFingerprint(document.frozen_snapshot), manifest && state.frozen_snapshot_fingerprint);
            });
            const trailingDays = document.frozen_snapshot.daily_results.filter(row => row.hmeromhnia >= dateKey(makeDate(28)));
            assert.equal(trailingDays.length, size * 4);
            for (const row of trailingDays) {
                const pending = row.compensation_breakdown_apologistika?.weekly_settlement;
                if (pending) assert.deepEqual(pending, { status: 'PENDING', target_month: '2027-01', amount: null });
            }
            if (rawPrior) {
                const stored = await Frozen.findOne({ ...scope, period_end: makeDate(0) }).select('frozen_snapshot').lean();
                assert.equal(stored.frozen_snapshot.daily_results.length, size);
                assert.deepEqual(await Frozen.collection.findOne({ ...scope, period_end: makeDate(0) }, { raw: true }), rawPrior);
            }
            if (phaseThreeMatrix) {
                assert.deepEqual(document.frozen_snapshot, expectedContent.snapshot);
                assert.equal(expectedContent.frozen_snapshot_fingerprint, raw.frozen_snapshot_fingerprint);
                const reportService = require('../../server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
                const report = reportService.buildEmploymentReviewReportProjection({ rows: document.frozen_snapshot.daily_results });
                const expectedReport = reportService.buildEmploymentReviewReportProjection({ rows: expectedContent.snapshot.daily_results });
                assert.deepEqual(report.summary, expectedReport.summary);
                const spreadsheet = Buffer.from(await reportService.buildEmploymentReviewWorkbook(report).xlsx.writeBuffer());
                assert.equal(spreadsheet.subarray(0, 2).toString(), 'PK');
                const pdf = reportService.buildEmploymentReviewPdf(report);
                const pdfParts = [];
                pdf.on('data', chunk => pdfParts.push(chunk));
                const rendered = new Promise((resolve, reject) => {
                    pdf.on('end', resolve);
                    pdf.on('error', reject);
                });
                pdf.end();
                await rendered;
                assert.equal(Buffer.concat(pdfParts).subarray(0, 4).toString(), '%PDF');
                assert.equal(await Frozen.collection.countDocuments(activePeriod), 1);
                assert.equal(await partsCollection.countDocuments(), manifest.parts.length);
                const damaged = manifest.parts.find(part => part.section === 'daily_results');
                const removed = await partsCollection.findOneAndDelete({ _id: damaged.id });
                const read = () => Frozen.findById(state.frozen_snapshot_id).lean();
                await assert.rejects(read(), { code: 'FINALIZED_SNAPSHOT_PART_INTEGRITY' });
                await partsCollection.insertOne(removed);
                await partsCollection.updateOne({ _id: damaged.id }, { $set: { 'rows.0.kodikos': 'MODIFIED' } });
                await assert.rejects(read(), { code: 'FINALIZED_SNAPSHOT_PART_INTEGRITY' });
                await partsCollection.replaceOne({ _id: damaged.id }, removed);
                assert.equal((await read()).storage_manifest.sha256, manifest.sha256);
                const slice = await store.readFrozenDailySlice(Frozen.db, raw, { from: dateKey(makeDate(8)),
                    through: dateKey(makeDate(9)), employeeCodes: new Set([employees[0].kodikos]) });
                assert.deepEqual(slice, expectedContent.snapshot.daily_results.filter(row => row.kodikos === employees[0].kodikos &&
                    row.hmeromhnia.slice(0, 10) >= dateKey(makeDate(8)) && row.hmeromhnia.slice(0, 10) <= dateKey(makeDate(9))));
                const narrow = await Frozen.findById(state.frozen_snapshot_id)
                    .select('frozen_snapshot.policy_context.suspicious_short_card_policy').lean();
                assert.deepEqual(narrow.frozen_snapshot.policy_context.suspicious_short_card_policy,
                    expectedContent.snapshot.policy_context.suspicious_short_card_policy);
                const reason = 'Συνθετική δοκιμή διορθωτικών';
                const command = (handler, body) => call(handler, { session, method: 'POST', body: { ypokatasthma: '0000', reason, ...body } });
                const opened = await command(controller.openEmploymentReviewCorrectiveCase, { case_id: 'scale-corrective-segmented' });
                assert.equal(opened.code, 201, JSON.stringify(opened.payload));
                const case_id = opened.payload.case_id;
                const correction = { case_id, request_id: 'scale-corrective-calculation', corrections: [
                    { type: 'REPLACE_HISTORICAL_CARD_INTERVALS', employee_kodikos: employees[0].kodikos,
                        date: dateKey(makeDate(9)), intervals: [{ start: '08:00', end: '17:00' }] }
                ] };
                const preview = await command(controller.calculateEmploymentReviewCorrectiveCase, { ...correction, preview_only: true });
                assert.equal(preview.payload.success, true, JSON.stringify(preview.payload));
                assert.ok(preview.payload.preview_fingerprint);
                const saved = await command(controller.calculateEmploymentReviewCorrectiveCase, { ...correction,
                    confirmed: true, preview_fingerprint: preview.payload.preview_fingerprint });
                assert.equal(saved.payload.success, true, JSON.stringify(saved.payload));
                const closed = await command(controller.closeEmploymentReviewCorrectiveCase, { case_id });
                assert.equal(closed.payload.status, 'CLOSED', JSON.stringify(closed.payload));
                const Case = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
                const rawCase = await Case.collection.findOne({ ...activePeriod, case_id });
                assert.ok(rawCase.corrected_storage.changed_rows > 0);
                assert.ok(rawCase.corrected_storage.changed_rows < size * 31);
                const corrected = await Case.findOne({ ...activePeriod, case_id }).select('corrected_result').lean();
                assert.deepEqual(corrected.corrected_result.daily_results, preview.payload.after);
                assert.deepEqual((await read()).frozen_snapshot, expectedContent.snapshot);
                assert.deepEqual(await archivedCorrective.model.collection.findOne({ _id: archivedCorrective.id }, { raw: true }),
                    archivedCorrective.raw);
                console.log('PASS unpublished parts, failed insert, source race, retry, concurrency, integrity, payload parity and corrective save');
            }
            Object.assign(frozenVerification, { storedStatus: state.status, rows: manifest.dailyRows,
                totalBytes: manifest.partBytes + sizeOfManifest, manifestBytes: sizeOfManifest, parts: manifest.parts.length,
                maxPartBytes: Math.max(...manifest.parts.map(part => part.bytes)), fingerprint: state.frozen_snapshot_fingerprint,
                sha256: 'MATCH', finalizationMs: finalization.elapsedMs, readMs: readMetric.elapsedMs });

        });
        const peakRssMiB = round(process.resourceUsage().maxRSS / 1024);
        const report = { employees: size, rows: size * 31, period: dateKey(start).slice(0, 7),
            fixture: '31 days; workdays, protected rest calendar, varied shifts, breaks and overtime',
            measurements: 'Application controllers and real MongoDB commands. No browser, HTTP transport or external services.',
            maxBsonObjectSize, sourceRowsChangedBeforeRecalculation: certifyOnly ? null : 1,
            results, fullVs7Day: certifyOnly ? null : comparison, fullVsIncremental, ...(phaseThree ? { frozenVerification } : {}), peakRssMiB,
            digest: createHash('sha256').update(JSON.stringify(comparison)).digest('hex') };
        await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
        console.log('SCALE_RESULT', JSON.stringify(report));
    } finally { await isolated.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
