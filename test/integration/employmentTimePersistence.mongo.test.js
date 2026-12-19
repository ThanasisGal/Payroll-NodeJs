'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { spawn, fork } = require('node:child_process');
const net = require('node:net');
const { mkdtemp } = require('node:fs/promises');
const { performance } = require('node:perf_hooks');
const Module = require('node:module');
const mongoose = require('mongoose');

const { verifyEmploymentTimeTestDatabase, replicaSet } =
    require('../../server/services/ergazomenoi/employmentTimeIsolatedDatabase');
const { prepareEmploymentTimePersistence, settleEmploymentTimeWeek } =
    require('../../server/services/ergazomenoi/employmentTimeResultPersistence');
const { FLAG, employmentTimeCalculationContext, withIsolatedEmploymentTimeCalculation } =
    require('../../server/services/ergazomenoi/employmentCalculationEvidenceService');
const { interimCalculationRowModel } =
    require('../../server/services/ergazomenoi/employmentInterimReviewService');
const { hashCanonical, storedFrozenFingerprint, canonicalize } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { createEmploymentPeriodCalculationService } =
    require('../../server/services/ergazomenoi/employmentPeriodCalculationService');
const { buildWeeklyRepoPostCheckWritePlan } =
    require('../../server/services/ergazomenoi/apasxoliseisWeeklyPostCheckWritePlanService');
const { buildWeeklyIllegalOvertimeUpdate } =
    require('../../server/services/ergazomenoi/apasxoliseisWeeklyIllegalOvertimeCalculationService');
const { addDays, monday, localBoundary, weekday } = require('../../server/services/ergazomenoi/employmentTimeIntervals');
const { range } = require('../../server/services/ergazomenoi/fixtures/employmentTimeCalculationFixtures');
const controlService = require('../../server/services/ergazomenoi/apasxoliseisPeriodControlService');
const { dateKeyUtc: dateKey } = require('../../server/utils/date/mondaySundayWeek');
const { ErgazomenoiModel, ProdhlomenaOrariaModel, ProdhlomenaOrariaAuditModel,
    IstorikoProslhpseonAllagonModel, ErgazomenoiErganhModel } = require('../../server/models/ergazomenoi');
const { CompaniesModel } = require('../../server/models/companies');
const PeriodControl = require('../../server/models/apasxoliseisPeriodControl');
const Frozen = require('../../server/models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../server/models/apasxoliseisPeriodCorrectiveCase');
const Audit = require('../../server/models/apasxoliseisPeriodLifecycleAudit');

const from = '2026-09-01', to = '2026-09-30';
const now = new Date('2026-10-02T10:00:00Z');
const asOf = now.getTime() / 1000;
const terms = { type: 'FULL', workdays: 5, regime: 'GENERAL' };
const profile = { kathestos_apasxolhshs: '0', typos_apasxolhshs: '0', hmeres_ergasias_ebdomadas: 5,
    ores_ergasias_ebdomadas: 40, mo_oron_hmerhsias_ergasias: 8, hmeromhnia_proslhpshs: new Date('2026-01-01'),
    dialleima_se_lepta: 0, dialleima_entos_ektos_orarioy: true, pragmatikoOromisthio: 10, nomimoOromisthio: 7 };
const branch = '0001';
const readCommands = new Set(['find', 'aggregate', 'getMore', 'distinct', 'count']);
const writeCommands = new Set(['insert', 'update', 'delete', 'findAndModify', 'commitTransaction', 'abortTransaction', 'bulkWrite']);
const id = () => new mongoose.Types.ObjectId();
const round = value => Math.round(value * 100) / 100;
let controller;

function calculationController() {
    if (controller) return controller;
    const original = Module._load;
    try {
        Module._load = function (request, ...args) {
            if (request === '../../config/aws') return { s3Client: {} };
            if (request === 'libxmljs2') return {};
            if (request === 'dotenv') return { config: () => ({}) };
            return original.call(this, request, ...args);
        };
        controller = require('../../server/controllers/ergazomenoi/erganhController');
    } finally { Module._load = original; }
    return controller;
}

function mongoUri(metadata, db = metadata.name) {
    return `mongodb://127.0.0.1:${metadata.port}/${db}?directConnection=true`;
}

async function startMongo(binary) {
    assert.match(binary, /^\//);
    const folder = await mkdtemp('/tmp/payroll-employment-time-');
    const socket = net.createServer();
    socket.listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const { port } = socket.address();
    await new Promise(resolve => socket.close(resolve));
    const child = spawn(binary, ['--dbpath', folder, '--port', String(port), '--bind_ip', '127.0.0.1',
        '--replSet', replicaSet, '--logpath', folder + '/mongod.log'], { stdio: 'ignore' });
    child.on('error', () => {});
    const metadata = { folder, port, pid: child.pid, name: 'payroll_employment_time_test_' + randomBytes(8).toString('hex') };
    const close = async () => {
        if (child.pid && child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit');
            child.kill('SIGTERM');
            await exited;
        }
    };
    const client = new mongoose.mongo.MongoClient(mongoUri(metadata, ''), { serverSelectionTimeoutMS: 10000 });
    try {
        await client.connect();
        const admin = client.db('admin');
        const status = await admin.command({ serverStatus: 1 });
        const options = (await admin.command({ getCmdLineOpts: 1 })).parsed;
        assert.equal(status.pid, child.pid);
        assert.equal(options.storage.dbPath, folder);
        assert.equal(options.net.bindIp, '127.0.0.1');
        assert.equal(options.net.port, port);
        assert.equal(options.replication.replSet, replicaSet);
        // Replica configuration only, on the just-started verified process.
        await admin.command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
        return { metadata, close };
    } catch (error) {
        await close();
        throw error;
    } finally { await client.close(); }
}

async function open(metadata, { application = false } = {}) {
    const uri = `${mongoUri(metadata)}&replicaSet=${replicaSet}`;
    const options = {
        autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000, monitorCommands: true, ignoreUndefined: true
    };
    const connection = application ? (await mongoose.connect(uri, options)).connection : mongoose.createConnection(uri, options);
    try {
        await connection.asPromise();
        const database = await verifyEmploymentTimeTestDatabase({ connection, ...metadata });
        const models = {};
        for (const [key, source] of Object.entries({ schedule: ProdhlomenaOrariaModel,
            rowAudits: ProdhlomenaOrariaAuditModel, employees: ErgazomenoiModel,
            history: IstorikoProslhpseonAllagonModel, companies: CompaniesModel, periods: PeriodControl,
            frozen: Frozen, corrections: Corrective, audits: Audit, protocols: ErgazomenoiErganhModel })) {
            models[key] = application ? source : connection.model(source.modelName, source.schema.clone(), source.collection.name);
        }
        async function tx(work) {
            const session = await connection.startSession();
            try {
                return await session.withTransaction(() => work(session),
                    { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
            } finally { await session.endSession(); }
        }
        return { connection, database, models, tx };
    } catch (error) { await connection.close(); throw error; }
}

function monthScope(tag) {
    return { team: 'SYNTHETIC_1404B_' + tag, company_kod: String(id()), ypokatasthma: branch,
        period_start: new Date(from), period_end: new Date(to) };
}

async function testNormalApplicationRoutes(t, db, metadata) {
    const pending = process.env.PAYROLL_V2_PENDING_ROUTES_ONLY;
    const periodFrom = pending ? '2026-06-01' : from;
    const periodThrough = pending ? '2026-06-30' : to;
    const clock = pending ? new Date('2026-07-02T10:00:00Z') : now;
    const periodCode = periodFrom.slice(5, 7);
    t.mock.timers.enable({ apis: ['Date'], now: clock.getTime() });
    process.env.MONGODB_URL = `${mongoUri(metadata)}&replicaSet=${replicaSet}`;
    process.env[FLAG] = 'true';
    process.env.PAYROLL_V2_ISOLATED_REPLICA = JSON.stringify(metadata);
    if (pending === 'transfer') process.env.ALLOW_REPO_TRANSFER_APPLY = 'true';
    const { PeriodsModel } = require('../../server/models/stathera_arxeia');
    const { YpokatasthmataModel } = require('../../server/models/companies');
    const User = require('../../server/models/userModel');
    const { UserPrivilegesModel } = require('../../server/models/privileges');
    const { ProdhlomenaOrariaAuditModel } = require('../../server/models/ergazomenoi');
    const { ApasxolhseisModel } = require('../../server/models/kinhseis');
    for (const model of [...Object.values(db.models), ApasxolhseisModel, ProdhlomenaOrariaAuditModel,
        ...['apasxoliseisPeriodControlAudit', 'apasxoliseisWeeklyHrWorkflowState', 'apasxoliseisWeeklyHrWorkflowAudit',
            'apasxoliseisWeeklyCanonicalDecision', 'apasxoliseisWeeklyRepoTransferDecision',
            'apasxoliseisWeeklyRepoTransferExecution', 'apasxoliseisCorrectivePayrollPosting',
            'apasxoliseisCorrectivePayrollBalance'].map(name => require('../../server/models/' + name))]) {
        await model.createIndexes();
    }
    const scenario = await seed(db, 'ROUTE', 1, { periodFrom, periodThrough });
    const scope = identity(scenario.scope), userId = id();
    await User.collection.insertOne({ _id: userId, team: scope.team, situation: 'A' });
    await UserPrivilegesModel.collection.insertOne({ userId: String(userId), form: 'ElegxosApasxolhseonPeriodoy',
        privileges: { admin: true, read: true, update: true } });
    await YpokatasthmataModel.collection.insertOne({ team: scope.team, companykod_object: scope.company_kod, kodikos: branch });
    await PeriodsModel.collection.insertOne({ xrhsh: '2026', kodikos: periodCode,
        apo: scenario.scope.period_start, eos: scenario.scope.period_end });
    const absentFilter = { ...scope, hmeromhnia: new Date('2026-09-10') };
    if (!pending) await db.models.schedule.updateOne(absentFilter, { $set: { cards_apo_ora_01: '',
        cards_eos_ora_01: '', cards_ores_ergasias: 0 } });
    calculationController();
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.session = { userId: String(userId), userRole: 'HR', userStatus: 'A', userName: 'Synthetic HR',
            userTeam: scope.team, companyInUse: scope.company_kod, companyKodikos: 'ROUTE',
            yearInUse: '2026', periodInUse: periodCode, appDate: periodThrough };
        next();
    });
    const load = Module._load;
    try {
        Module._load = function (request, ...args) {
            if (request === 'nodemailer') return { createTransport: () => ({
                verify(callback) { callback?.(); return Promise.resolve(true); },
                sendMail() { throw new Error('The isolated route test cannot send mail'); }
            }) };
            return load.call(this, request, ...args);
        };
        app.use(require('../../server/routes/usersRoute'));
    } finally { Module._load = load; }
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (path, body, method = 'POST') => {
        const response = await fetch(origin + path, { method, headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), redirect: 'manual' });
        const text = await response.text();
        let payload;
        try { payload = JSON.parse(text); } catch { payload = { message: text.slice(0, 300) }; }
        return { status: response.status, payload };
    };
    if (pending) {
        await testPendingApplicationRoute({ pending, db, scenario, send, periodFrom, periodThrough });
        return;
    }
    const calculation = await send('/ergazomenoi/programmata/calcApasxolhseisPeriodoy',
        { apo_hmeromhnia: from, eos_hmeromhnia: to, ypokatasthmata_stathera: branch });
    assert.equal(calculation.status, 200, JSON.stringify(calculation));
    assert.equal(calculation.payload.certification, 'ISOLATED_APPLICATION');
    const absence = await db.models.schedule.findOne(absentFilter).lean();
    assert.equal(absence.kathgoria_adeias_apologistika, 'POSSIBLE_LEAVE');
    assert.equal(absence.employment_time_result.actualSeconds, 0);
    assert.equal(absence.ergani_pipeline.calculation_pending, false);
    const prefix = '/api/prodhlomena-oraria/review';
    const classification = await send(prefix + '/weekly-hr-workflow/stage1/bulk-classify-days', {
        ypokatasthma: branch, period_start: from, period_end: to, reason: 'Synthetic classification',
        changes: [{ row_id: String(absence._id), classification: 'ABSENCE' }]
    });
    assert.equal(classification.status, 200, JSON.stringify(classification));
    assert.equal((await db.models.schedule.findOne(absentFilter).lean()).apousia_apologistika, true,
        JSON.stringify(classification));
    const audit = await ProdhlomenaOrariaAuditModel.findOne({ team: scope.team, company_kod: scope.company_kod,
        prodhlomena_oraria_id: absence._id }).lean();
    assert.ok(audit);
    const restore = await send(prefix + '/' + absence._id + '/restore/' + audit._id,
        { reason: 'Synthetic undo' });
    assert.equal(restore.status, 200, JSON.stringify(restore));
    const restored = await db.models.schedule.findOne(absentFilter).lean();
    assert.equal(restored.kathgoria_adeias_apologistika, 'POSSIBLE_LEAVE');
    assert.notEqual(restored.apousia_apologistika, true);
    const premature = await send(prefix + '/period-control/finalize',
        { ypokatasthma: branch, request_id: 'synthetic-v2-finalize', reason: 'Synthetic finalization gate' });
    assert.equal(premature.status, 409, JSON.stringify(premature));
    assert.equal(await db.models.frozen.countDocuments(scope), 0);
}

async function testPendingApplicationRoute({ pending, db, scenario, send, periodFrom, periodThrough }) {
    const scope = identity(scenario.scope);
    const prefix = '/api/prodhlomena-oraria/review';
    const periodBody = { ypokatasthma: branch, period_start: periodFrom, period_end: periodThrough };
    if (pending === 'finalize') {
        const calculation = await send('/ergazomenoi/programmata/calcApasxolhseisPeriodoy',
            { apo_hmeromhnia: periodFrom, eos_hmeromhnia: periodThrough, ypokatasthmata_stathera: branch });
        assert.ok(calculation.payload.success, JSON.stringify(calculation));
        const control = await db.models.periods.findOne(scenario.scope).lean();
        const locked = await send(prefix + '/period-control/lock', { ...periodBody,
            request_id: 'synthetic-v2-lock', reason: 'Synthetic period completed', expected_version: control.version });
        assert.equal(locked.status, 201, JSON.stringify(locked));
        const result = await send(prefix + '/period-control/finalize', { ...periodBody,
            request_id: 'synthetic-v2-finalize', reason: 'Synthetic approved period' });
        assert.equal(result.status, 201, JSON.stringify(result));
        const final = await db.models.periods.findOne(scenario.scope).lean();
        assert.equal(final.status, 'FINALIZED');
        const document = await db.models.frozen.findById(final.frozen_snapshot_id).lean();
        assert.equal(document.frozen_snapshot_fingerprint, result.payload.frozen_snapshot_fingerprint);
        const { readFrozenReviewGroup } = require('../../server/services/ergazomenoi/employmentFrozenSnapshotStorageService');
        const read = await readFrozenReviewGroup(db.connection, document, {
            selectGroup: people => ({ codes: people.map(([code]) => code) }),
            from: periodFrom, through: periodThrough
        });
        const live = await db.models.schedule.find(scope).sort({ hmeromhnia: 1 }).lean();
        assert.equal(read.snapshot.daily_results.length, 30);
        assert.deepEqual(read.snapshot.daily_results.map(row => row.employment_time_result),
            live.map(row => row.employment_time_result));
        return;
    }
    const sourceDate = '2026-06-09', targetDate = '2026-06-12';
    const source = await db.models.schedule.findOneAndUpdate({ ...scope, hmeromhnia: new Date(sourceDate) },
        { $set: { kathgoria_ergasias: 'ΑΝ', repo: true, is_locked: false } }, { returnDocument: 'after' }).lean();
    const target = await db.models.schedule.findOneAndUpdate({ ...scope, hmeromhnia: new Date(targetDate) },
        { $set: { cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0, is_locked: false } },
        { returnDocument: 'after' }).lean();
    await db.models.schedule.updateOne({ ...scope, hmeromhnia: new Date('2026-06-13') },
        { $set: { kathgoria_ergasias: 'ΕΡΓ', repo: false, ores_ergasias: 8, apo_ora_01: '08:00', eos_ora_01: '16:00',
            cards_apo_ora_01: '08:00', cards_eos_ora_01: '16:00', cards_ores_ergasias: 8, is_locked: false } });
    const calculation = await send('/ergazomenoi/programmata/calcApasxolhseisPeriodoy',
        { apo_hmeromhnia: periodFrom, eos_hmeromhnia: periodThrough, ypokatasthmata_stathera: branch });
    assert.ok(calculation.payload.success, JSON.stringify(calculation));
    const query = new URLSearchParams({ ypokatasthma: branch, kodikos: source.kodikos,
        apo_hmeromhnia: periodFrom, eos_hmeromhnia: periodThrough });
    const preview = await send(prefix + '/policies/preview?' + query, undefined, 'GET');
    assert.equal(preview.status, 200, JSON.stringify(preview));
    const projection = preview.payload.atomic_group_projection;
    const group = projection?.groups?.find(item => (item.items || []).some(row =>
        String(row.prodhlomena_oraria_id) === String(source._id)) && (item.items || []).some(row =>
        String(row.prodhlomena_oraria_id) === String(target._id)) && item.pair_contract);
    assert.ok(group, JSON.stringify({ count: projection?.groups?.length, reasons: projection?.reasons,
        summary: projection?.groups?.map(item => [item.kind, item.reason_codes]) }));
    const approval = await send(prefix + '/repo-transfer-decisions', {
        proposal_id: group.group_id, expected_source_id: String(source._id), expected_target_id: String(target._id),
        expected_proposal_version: group.pair_contract.proposal_version, expected_choice_code: group.pair_contract.choice_code,
        decision_code: 'APPROVE_PROPOSAL', notes: 'Synthetic approved pair', request_id: 'synthetic-v2-transfer-approval'
    });
    assert.equal(approval.status, 201, JSON.stringify(approval));
    const applied = await send(prefix + '/repo-transfer-decisions/' + approval.payload.decision.id + '/apply',
        { request_id: 'synthetic-v2-transfer' });
    assert.equal(applied.status, 201, JSON.stringify(applied));
    const pair = { _id: mongoose.trusted({ $in: [source._id, target._id] }) };
    const after = await db.models.schedule.find(pair).sort({ hmeromhnia: 1 }).lean();
    assert.deepEqual(after.map(row => row.repo_apologistika), [false, true]);
    console.log('TRANSFER_PERSISTED', applied.status);
    const { ProdhlomenaOrariaAuditModel } = require('../../server/models/ergazomenoi');
    const audit = await ProdhlomenaOrariaAuditModel.findOne({ ...scope, prodhlomena_oraria_id: target._id }).lean();
    assert.ok(audit);
    const undo = await send(prefix + '/' + target._id + '/restore/' + audit._id, { reason: 'Synthetic pair undo' });
    if (undo.status !== 200) assert.deepEqual(await db.models.schedule.find(pair).sort({ hmeromhnia: 1 }).lean(), after);
    assert.equal(undo.status, 200, JSON.stringify(undo));
    assert.deepEqual((await db.models.schedule.find(pair).sort({ hmeromhnia: 1 }).lean())
        .map(row => row.repo_apologistika), [true, false]);
}

function identity(scope) {
    return { team: scope.team, company_kod: scope.company_kod, ypokatasthma: branch };
}

function cardRow(scope, kodikos, date, work) {
    return { ...identity(scope), _id: id(), kodikos, hmeromhnia: new Date(date),
        repo: !work, kathgoria_ergasias: work ? 'ΕΡΓ' : 'ΑΝ', ores_ergasias: work ? 8 : 0,
        apo_ora_01: work ? '08:00' : '', eos_ora_01: work ? '16:00' : '',
        cards_apo_ora_01: work ? '08:00' : '', cards_eos_ora_01: work ? '16:00' : '',
        cards_ores_ergasias: work ? 8 : 0, ergani_pipeline: { cards_pending: false } };
}

async function seed(db, tag, count, { loan = false, overtime = false, periodFrom = from, periodThrough = to } = {}) {
    const scope = { ...monthScope(tag), period_start: new Date(periodFrom), period_end: new Date(periodThrough) };
    const codes = Array.from({ length: count }, (_, i) => String(i + 1).padStart(4, '0'));
    const rows = [];
    for (const code of codes) {
        for (let date = periodFrom; date <= periodThrough; date = addDays(date, 1)) {
            const row = cardRow(scope, code, date, weekday(date) >= 1 && weekday(date) <= 5);
            if (overtime && code === codes[0] && date === '2026-09-15') row.cards_eos_ora_01 = '18:00';
            rows.push(row);
        }
    }
    const borrowed = loan && rows.find(row => row.kodikos === codes.at(-1) && dateKey(row.hmeromhnia) === '2026-09-02');
    if (borrowed) {
        borrowed.is_locked = true;
        borrowed.ergani_pipeline.employment_loan = { receipt: { reference: 'Συνθετική παραλαβή' } };
        borrowed.employment_time_result = { receiptOriginal: true };
    }
    await db.models.companies.collection.insertOne({ _id: new mongoose.Types.ObjectId(scope.company_kod), team: scope.team, kod: tag });
    await db.models.employees.collection.insertMany(codes.map(kodikos =>
        ({ ...identity(scope), _id: id(), ...profile, kodikos, oristikh_enhmerosh: true })));
    await db.models.history.collection.insertMany(codes.map(kodikos =>
        ({ ...identity(scope), _id: id(), ...profile, kodikos, afora_allagh_oron_ergasias: true,
            hmeromhnia_isxyos_oron_ergasias_apo: new Date('2026-01-01') })));
    await db.models.schedule.collection.insertMany(rows);
    return { scope, codes, loanId: borrowed ? String(borrowed._id) : undefined };
}

function evidenceFor(rows, annualUsed) {
    const evidence = new Map();
    const starts = ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28'];
    for (const [code, group] of Map.groupBy(rows, row => row.kodikos)) {
        const attendanceByDate = new Map();
        const overtime = { days: [], declarations: [], approvals: [], annual: [] };
        for (const row of group) {
            const date = dateKey(row.hmeromhnia);
            const intervals = [];
            if (row.cards_apo_ora_01 && row.cards_eos_ora_01) {
                const end = row.cards_eos_ora_01.split(':').map(Number);
                const minutes = end[0] * 60 + end[1] - 8 * 60;
                intervals.push(range(date, '08:00', minutes + (date === '2026-09-15' ? 17 / 60 : 0), '+03:00',
                    { workDate: date, sourceRef: String(row._id) }));
                if (minutes > 540) {
                    const segment = range(date, '17:00', minutes - 540 + 17 / 60, '+03:00');
                    overtime.days.push({ date, mode: 'PREDECLARED', rest: 'PASS', timeLimits: 'PASS',
                        reference: 'synthetic-mode', approvalsComplete: true });
                    overtime.declarations.push({ ...segment, mode: 'PREDECLARED', active: true,
                        received: segment.start - 60, sourceRef: 'synthetic-protocol' });
                }
            }
            attendanceByDate.set(date, { verified: true, reference: String(row._id), coverage: 'CERTIFIED',
                role: row.repo ? 'REST' : 'REGULAR', terms, intervals,
                declaredSeconds: row.repo ? 0 : 28800, recognizedSeconds: row.repo ? 0 : 28800 });
        }
        evidence.set(code, { attendanceByDate, overtime,
            ...(annualUsed != null && code === '0001' ? { overtimeByStart: new Map(starts.map(start => [
                start, { ...overtime, annual: [{ year: '2026', before: localBoundary(start, 0), complete: true,
                    usedSeconds: start >= '2026-09-14' ? annualUsed : 0, reference: 'synthetic-annual-register' }] }
            ])) } : {}) });
    }
    return evidence;
}

async function runPeriod(db, scenario, { v2 = true, annualUsed, fault, interim, transformEvidence,
    overtimeApprovalStore, overtimeApprovalAudit, workflowProfile } = {}) {
    const { scope, codes } = scenario;
    scope.period_start = new Date(scope.period_start);
    scope.period_end = new Date(scope.period_end);
    const { connection, models, database, tx } = db;
    const commands = { read: 0, write: 0, dailyWrites: 0, controlWrites: 0, commits: 0, rollbacks: 0 };
    const days = [], started = performance.now();
    let readMs = 0, calculateMs = 0, writeMs = 0, modified = 0;
    const count = event => {
        if (readCommands.has(event.commandName)) commands.read++;
        if (writeCommands.has(event.commandName)) commands.write++;
        if (event.commandName === 'commitTransaction') commands.commits++;
        if (event.commandName === 'abortTransaction') commands.rollbacks++;
        if (event.commandName === 'update' && event.command.update === models.schedule.collection.name) commands.dailyWrites++;
        if (event.commandName === 'findAndModify' && event.command.findAndModify === models.periods.collection.name) commands.controlWrites++;
    };
    const timed = async (closure, add) => {
        const before = performance.now();
        try { return await closure(); } finally { add(performance.now() - before); }
    };
    const client = connection.getClient();
    client.on('commandStarted', count);
    try {
        const store = v2 && await timed(() => prepareEmploymentTimePersistence({ database, scheduleModel: models.schedule,
            scope, employeeCodes: codes, interim, onCalculate: ({ milliseconds, ...event }) => {
                days.push(event);
                calculateMs += milliseconds;
            } }), value => { readMs += value; });
        const backend = {
            db: connection, find: filter => models.schedule.find(filter),
            async bulkWrite(operations, options) {
                return timed(async () => {
                    if (fault === 'before') throw new Error('SYNTHETIC_BEFORE_WRITE');
                    if (fault === 'middle') {
                        await store.bulkWrite(operations.slice(0, 3), options);
                        throw new Error('SYNTHETIC_MID_TRANSACTION');
                    }
                    const result = await (v2 ? store : models.schedule).bulkWrite(operations, options);
                    modified += result.modifiedCount;
                    return result;
                }, value => { writeMs += value; });
            }
        };
        if (fault === 'stale') await models.schedule.updateOne({ ...identity(scope), kodikos: codes[0],
            hmeromhnia: new Date('2026-09-10') }, { $set: { cards_eos_ora_01: '16:09' } });
        const hooks = calculationController().__orphanDailyCalculationTestHooks;
        const holidayContext = { argiesByDateKey: new Map(),
            ...(workflowProfile ? { companySettings: await models.companies.findById(scope.company_kod)
                .select('xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta apoysies_meionoyn_apodoxes').lean() } : {}) };
        const deps = { ...calculationController().employmentPeriodCalculationDependencies(),
            ErgazomenoiModel: models.employees, IstorikoProslhpseonAllagonModel: models.history,
            ProdhlomenaOrariaModel: backend,
            Models_A: { KathgoriesAdeiasModel: { find: () => ({ select: () => ({ lean: async () => [] }) }) } },
            acquirePeriodCalculationOwnership: opts => controlService.acquirePeriodCalculationOwnership({
                ...opts, now, periodControlModel: models.periods, transactionRunner: tx, indexGuard: null }),
            releasePeriodCalculationOwnership: opts => {
                const runner = opts.transactionRunner ?? tx;
                return controlService.releasePeriodCalculationOwnership({
                    ...opts, periodControlModel: models.periods, transactionRunner: runner, indexGuard: null });
            },
            runWithPeriodCalculationWriteFence: opts => controlService.runWithPeriodCalculationWriteFence({
                ...opts, periodControlModel: models.periods, transactionRunner: tx, indexGuard: null }),
            loadAppliedRepoTransferProtectionContext: async () => ({ entriesByRowId: {} }),
            preloadBorrowedEmploymentProfileContexts: async () => new Map(),
            preloadEffectiveHolidayContextProvider: async () => ({
                resolveForEmployeeDate: () => ({ effectiveProfile: workflowProfile ?? profile, holidayContext }),
                resolveArrangementForEmployeeDate: () => null
            }),
            buildNoCardsDisplayContext: async () => ({ argiesByDateKey: new Map() }),
            loadInterimFrozenContext: async () => [],
            getWeeklyRepoTransferApplyRuntimeState: () => ({ enabled: false }),
            async runWeeklyRepoPostCheck(args) {
                assert.equal(v2, false);
                const rows = await timed(() => models.schedule.find(identity(scope)).lean(), value => { readMs += value; });
                const employees = await timed(() => models.employees.find(identity(scope)).lean(), value => { readMs += value; });
                const begin = performance.now();
                const plan = buildWeeklyRepoPostCheckWritePlan({ ...args, employees, rows,
                    resolveWorkMinutes: hooks.getPayrollDailyWorkMinutes, buildWeeklyIllegalOvertimeUpdate });
                calculateMs += performance.now() - begin;
                if (plan.bulkOps.length) await deps.runWithPeriodCalculationWriteFence({ ...args,
                    scope, work: ({ session }) => backend.bulkWrite(plan.bulkOps, { session }) });
                return { recordsUpdated: plan.bulkOps.length, recordsChecked: rows.length, deviations: plan.deviations };
            }
        };
        for (const field of ['buildEmploymentDailyPreliminaryUpdate', 'buildStage1EffectiveHolidayDailyCalculationUpdate']) {
            const operation = deps[field];
            deps[field] = options => {
                const start = performance.now();
                try { return operation(options); } finally { calculateMs += performance.now() - start; }
            };
        }
        const read = async () => {
            const rows = await timed(() => models.schedule.find(identity(scope)).lean(), value => { readMs += value; });
            const evidence = evidenceFor(rows, annualUsed);
            if (transformEvidence) await transformEvidence(evidence);
            return evidence;
        };
        const invoke = () => createEmploymentPeriodCalculationService(deps)({
            input: { apo_hmeromhnia: from, eos_hmeromhnia: interim ? '2026-09-10' : to,
                ...(interim ? { calculation_mode: 'INTERIM' } : {}) },
            accessScope: { effectiveTeam: scope.team, companyId: scope.company_kod, ypokatasthma: branch,
                dateRange: { startDate: new Date(from), endDate: new Date(interim ? '2026-09-10' : to) } },
            resolvePeriodScope: async () => scope, actorSession: { yearInUse: '2026', companyKodikos: 'SYNTHETIC' }, now
        });
        const original = process.env[FLAG];
        process.env[FLAG] = v2 ? 'TRUE' : 'FALSE';
        let outcome;
        try {
            outcome = v2 ? await withIsolatedEmploymentTimeCalculation({ database, asOf, model: backend,
                loadEvidenceBatch: read, workspace: store.workspace, overtimeApprovalStore, overtimeApprovalAudit }, invoke) : await invoke();
        } finally { if (original === undefined) delete process.env[FLAG]; else process.env[FLAG] = original; }
        return { outcome, commands, modified, workers: codes.length, recalculated: v2 ?
            [...new Set(days.map(day => day.code))].length : codes.length, weeks: days,
            readMs: round(readMs), calculateMs: round(calculateMs), writeMs: round(writeMs), totalMs: round(performance.now() - started) };
    } finally { client.off('commandStarted', count); }
}

async function digestStored(db, scenario) {
    const rows = await db.models.schedule.find({ ...identity(scenario.scope), employment_time_result: { $exists: true } }).sort({ _id: 1 }).lean();
    return hashCanonical(rows.map(row => [String(row._id), row.employment_time_result]));
}

async function worker(metadata, action) {
    const db = await open(metadata);
    try {
        if (action.kind === 'overtimeApproval') return await require('./employmentOvertimeApprovalScenarios').worker(db, action);
        if (action.kind === 'period') return { metric: await runPeriod(db, action.scenario, action.options),
            digest: await digestStored(db, action.scenario) };
        if (action.kind === 'settlement') return await db.tx(session => settleEmploymentTimeWeek({
            database: db.database, scheduleModel: db.models.schedule, periodModel: db.models.periods,
            scope: action.scope, employeeCode: action.employeeCode, week: action.week, session
        }));
        throw new Error('Unknown local test action');
    } finally { await db.connection.close(); }
}

function inNewProcess(metadata, action) {
    const processHandle = fork(__filename, ['--worker'], { execArgv: [], env: {
        PATH: process.env.PATH, NODE_TEST_CONTEXT: 'synthetic', TZ: 'Europe/Athens'
    }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    return new Promise((resolve, reject) => {
        let reply;
        processHandle.on('message', value => { reply = value; });
        processHandle.once('error', reject);
        processHandle.once('exit', code => {
            if (code !== 0 || reply?.error) reject(new Error(reply?.error || 'Isolated worker exited ' + code));
            else resolve(reply.result);
        });
        processHandle.send({ metadata, action });
    });
}

if (process.argv.includes('--worker')) {
    process.once('message', async ({ metadata, action }) => {
        try { process.send({ result: await worker(metadata, action) }); }
        catch (error) { process.send({ error: error.stack }); }
        finally { process.disconnect(); }
    });
} else {
    test('isolated employment-time persistence and calculation', { timeout: 180000 }, async t => {
        const binary = process.env.PAYROLL_1404B_MONGOD;
        assert.ok(binary, 'Set PAYROLL_1404B_MONGOD to the local executable');
        const server = await startMongo(binary);
        t.after(server.close);
        const flexibleAccounting = process.env.PAYROLL_V2_FLEXIBLE_ACCOUNTING_ONLY === '1';
        const application = flexibleAccounting || process.env.PAYROLL_V2_APPLICATION_ROUTES_ONLY === '1' ||
            Boolean(process.env.PAYROLL_V2_PENDING_ROUTES_ONLY);
        const db = await open(server.metadata, { application });
        t.after(() => db.connection.close());
        console.log('ISOLATION', JSON.stringify(server.metadata));
        if (flexibleAccounting) {
            await require('./employmentFlexibleAccountingScenarios').run(db);
            return;
        }
        if (application) {
            await testNormalApplicationRoutes(t, db, server.metadata);
            return;
        }
        await t.test('verifies the interim adapter against its isolated source model', () => {
            const previousFlag = process.env[FLAG];
            process.env[FLAG] = 'true';
            const model = db.models.schedule;
            const execute = () => {
                const adapter = interimCalculationRowModel(model);
                assert.equal(employmentTimeCalculationContext(adapter).model, model);
                assert.throws(() => employmentTimeCalculationContext({ ...adapter, db: model.db }), {
                    code: 'EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION'
                });
                assert.throws(() => employmentTimeCalculationContext(interimCalculationRowModel(db.models.employees)), {
                    code: 'EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION'
                });
            };
            try {
                withIsolatedEmploymentTimeCalculation({ database: db.database, asOf, model }, execute);
                assert.throws(() => withIsolatedEmploymentTimeCalculation({
                    database: { connection: { readyState: 1, host: 'synthetic-not-isolated.invalid' } },
                    asOf, model
                }, () => assert.fail('Unexpected calculation outside the private database')), {
                    code: 'EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION'
                });
            } finally {
                if (previousFlag === undefined) delete process.env[FLAG];
                else process.env[FLAG] = previousFlag;
            }
        });
        if (process.env.PAYROLL_1406A_ISOLATION_ONLY === '1') return;
        for (const model of Object.values(db.models)) await model.createCollection();
        if (process.env.PAYROLL_V2_DAILY_WORKFLOW_ONLY === '1') {
            await db.models.periods.createIndexes();
            await t.test('ordinary monthly persistence keeps HR classifications and applies scoped company tolerance', async () => {
                const scenario = await seed(db, 'workflow', 1, { loan: true, overtime: true });
                const scope = identity(scenario.scope);
                const byDate = date => ({ ...scope, hmeromhnia: new Date(date) });
                const absenceDate = '2026-09-04';
                const toleranceDate = '2026-09-03';
                const recordedRestDate = '2026-09-08';
                const recordedLeaveDate = '2026-09-09';
                const field = 'xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta';
                await db.models.companies.updateOne({ _id: scenario.scope.company_kod, team: scenario.scope.team },
                    { $set: { [field]: 7, apoysies_meionoyn_apodoxes: true } });
                await db.models.schedule.updateOne(byDate(absenceDate), { $set: {
                    cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0
                } });
                await db.models.schedule.updateOne(byDate(recordedRestDate), { $set: {
                    cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0,
                    kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true, apologistiko_biblio: true
                } });
                await db.models.schedule.updateOne(byDate(recordedLeaveDate), { $set: {
                    cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0,
                    adeia_apologistika: true, kathgoria_adeias_apologistika: '01'
                } });
                const loan = await db.models.schedule.findById(scenario.loanId).lean();
                const options = { workflowProfile: { ...profile, dialleima_se_lepta: 6,
                    dialleima_entos_ektos_orarioy: false }, transformEvidence(evidence) {
                    const facts = evidence.get('0001').attendanceByDate.get(toleranceDate);
                    delete facts.recognizedSeconds;
                    facts.intervals[0].end -= 360;
                } };
                const execution = await runPeriod(db, scenario, options);
                assert.equal(execution.outcome.statusCode, 200);
                assert.ok(execution.commands.dailyWrites > 0);
                const absence = await db.models.schedule.findOne(byDate(absenceDate)).lean();
                assert.equal(absence.kathgoria_adeias_apologistika, 'POSSIBLE_LEAVE');
                assert.equal(absence.employment_time_result.payableSeconds, null);
                const exact = await db.models.schedule.findOne(byDate('2026-09-15')).lean();
                assert.equal(exact.employment_time_result.actualSeconds, 36017);
                assert.equal(exact.employment_time_result.intervals.at(-1).seconds, 3617);
                const tolerated = await db.models.schedule.findOne(byDate(toleranceDate)).lean();
                assert.equal(tolerated.employment_time_result.actualSeconds, 28440);
                assert.equal(tolerated.employment_time_result.payableSeconds, 28800);
                assert.equal(tolerated.employment_time_result.provenance.payable.earlyDepartureToleranceMinutes, 7);
                assert.equal(tolerated.ores_apoysias_apologistika, 0);
                const recordedRest = await db.models.schedule.findOne(byDate(recordedRestDate)).lean();
                assert.equal(recordedRest.repo_apologistika, true);
                assert.equal(recordedRest.kathgoria_ergasias_apologistika, 'ΑΝ');
                const recordedLeave = await db.models.schedule.findOne(byDate(recordedLeaveDate)).lean();
                assert.equal(recordedLeave.adeia_apologistika, true);
                assert.equal(recordedLeave.kathgoria_adeias_apologistika, '01');
                assert.deepEqual(await db.models.schedule.findById(scenario.loanId).lean(), loan);
            });
            await t.test('preserves audited accounting or stops without a readable audit model', async () => {
                const audit = db.models.rowAudits;
                const { schedule, periods, frozen } = db.models;
                const date = '2026-09-07';
                const manual = { apologistiko_biblio: true, apo_ora_01_apologistika: '08:30', eos_ora_01_apologistika: '16:30' };
                const approved = { actualSeconds: 28800, payableSeconds: 28650 };
                for (const mode of ['available', 'missing', 'read-error', 'finalized']) {
                    const scenario = await seed(db, `manual-${mode}`, 1);
                    const scope = identity(scenario.scope);
                    const { _id } = await schedule.findOne({ ...scope, hmeromhnia: new Date(date) }).lean();
                    await schedule.collection.updateOne({ _id }, { $set: { ...manual,
                        cards_apo_ora_01: '08:30', cards_eos_ora_01: '16:30', employment_time_result: approved } });
                    await audit.collection.insertOne({ ...scope, prodhlomena_oraria_id: _id, newValues: manual });
                    const baseline = await schedule.findById(_id).lean();
                    let frozenId;
                    if (mode === 'finalized') {
                        ({ insertedId: frozenId } = await frozen.collection.insertOne({ ...scenario.scope,
                            frozen_snapshot: { daily_results: [baseline] } }));
                        await periods.collection.insertOne({ ...scenario.scope, status: 'FINALIZED', frozen_snapshot_id: frozenId });
                    }
                    const originalFind = audit.find;
                    if (mode === 'missing') delete db.connection.models[audit.modelName];
                    if (mode === 'read-error') audit.find = () => ({ select: () => ({ lean: async () => {
                        throw new Error('injected audit-read error');
                    } }) });
                    let execution;
                    try {
                        execution = await runPeriod(db, scenario, { workflowProfile: { ...profile,
                            evelikth_proselefsh: 120, flexible_arrival_recorded_independently: true },
                        transformEvidence(evidence) {
                            const day = evidence.get('0001').attendanceByDate.get(date);
                            day.intervals = [range(date, '08:30', 480, '+03:00', { workDate: date, sourceRef: String(_id) })];
                            day.payableSeconds = approved.payableSeconds;
                        } });
                    } finally {
                        audit.find = originalFind;
                        db.connection.models[audit.modelName] = audit;
                    }
                    assert.equal(execution.outcome.statusCode, mode === 'available' ? 200 : 409);
                    if (mode === 'missing' || mode === 'read-error') {
                        assert.equal(execution.outcome.result.code, 'EMPLOYMENT_MANUAL_ACCOUNTING_AUDIT_UNAVAILABLE');
                    }
                    if (mode !== 'available') assert.equal(execution.commands.dailyWrites, 0);
                    assert.deepEqual(await schedule.findById(_id).lean(), baseline);
                    if (frozenId) assert.deepEqual((await frozen.findById(frozenId).lean()).frozen_snapshot.daily_results, [baseline]);
                }
            });
            await t.test('uses an explicit tolerance including zero before the company default', () => {
                const adapter = require('../../server/services/ergazomenoi/apasxoliseisEmploymentDailyCalculationAdapterService');
                const { FIELD } = require('../../server/services/ergazomenoi/correctiveHistoricalPolicyService');
                const operations = Object.fromEntries(adapter.DAILY_OPERATIONS.map(name => [name, value => value]));
                for (const [specified, expected] of [[undefined, 7], [30, 30], [0, 0]]) {
                    const plan = adapter.buildStage1EffectiveHolidayDailyCalculationUpdate({
                        row: { hmeromhnia: new Date('2026-09-10'), is_locked: true },
                        effectiveEmployee: {}, operations, proorhApoxorhshMinutes: specified,
                        holidayContext: { companySettings: { [FIELD]: 7 }, argiesByDateKey: new Map() }
                    });
                    assert.equal(plan.context.proorhApoxorhshMinutes, expected);
                    assert.deepEqual(plan.sanitizedUpdate, {});
                }
            });
            return;
        }
        if (process.env.PAYROLL_1405B_ONLY === '1') {
            const info = await db.connection.db.admin().command({ buildInfo: 1 });
            assert.equal(info.version, '8.0.34');
            await require('./employmentOvertimeStage4Scenarios').run(t, db);
            return;
        }
        if (process.env.PAYROLL_1405A1_ONLY === '1' || process.env.PAYROLL_1405A2_ONLY === '1') {
            const info = await db.connection.db.admin().command({ buildInfo: 1 });
            assert.equal(info.version, '8.0.34');
            if (process.env.PAYROLL_1405A2_FORM_ONLY !== '1') {
                await require('./employmentOvertimeApprovalScenarios').run(t, {
                    db, inWorker: action => inNewProcess(server.metadata, action), seed, runPeriod
                });
            }
            if (process.env.PAYROLL_1405A2_ONLY === '1')
                await require('./employmentOvertimeApprovalManagementScenarios').run(t, db);
            return;
        }
        await db.models.periods.createIndexes();
        await db.models.corrections.createIndexes();
        if (process.env.PAYROLL_1404B_LEGALITY_ONLY === '1') {
            await runOvertimeEvidenceScenario(db);
            return;
        }
        await t.test('overtime evidence and active protocol coverage', () => runOvertimeEvidenceScenario(db));

        await t.test('monthly calculation, process restart, and targeted reuse', async () => {
            const scenario = await seed(db, 'main', 11, { loan: true, overtime: true });
            const initial = await runPeriod(db, scenario, { annualUsed: 0 });
            assert.equal(initial.outcome.statusCode, 200);
            assert.equal(initial.recalculated, 11);
            const before = await digestStored(db, scenario);
            const reused = await inNewProcess(server.metadata, { kind: 'period', scenario, options: { annualUsed: 0 } });
            assert.equal(reused.metric.outcome.statusCode, 200);
            assert.equal(reused.metric.recalculated, 0);
            assert.equal(reused.metric.commands.dailyWrites, 0);
            assert.equal(reused.digest, before);
            const exact = await db.models.schedule.findOne({ ...identity(scenario.scope), kodikos: '0001',
                hmeromhnia: new Date('2026-09-15') }).lean();
            assert.equal(exact.employment_time_result.actualSeconds, 36017);
            assert.equal(exact.employment_time_result.payableSeconds, null);
            assert.equal(exact.employment_time_result.intervals.at(-1).seconds, 3617);
            assert.equal(exact.employment_time_result.submissionGate, 'BLOCKED_LOCAL_VALIDATION');

            const measures = { initial, restart: reused.metric };
            const update = (date, fields) => db.models.schedule.updateOne({ ...identity(scenario.scope), kodikos: '0001',
                hmeromhnia: new Date(date) }, { $set: fields });
            await update('2026-09-09', { cards_eos_ora_01: '16:07' });
            measures.daily = await runPeriod(db, scenario, { annualUsed: 0 });
            assert.equal(measures.daily.recalculated, 1);
            assert.deepEqual(measures.daily.weeks.map(week => week.from), ['2026-09-07']);
            await update('2026-09-13', { cards_apo_ora_01: '08:00', cards_eos_ora_01: '08:01' });
            measures.boundary = await runPeriod(db, scenario, { annualUsed: 0 });
            assert.deepEqual(measures.boundary.weeks.map(week => week.from), ['2026-09-07', '2026-09-14']);
            measures.annual = await runPeriod(db, scenario, { annualUsed: 150 * 3600 });
            assert.deepEqual(measures.annual.weeks.map(week => week.from), ['2026-09-14']);
            const exhausted = await db.models.schedule.findById(exact._id).lean();
            assert.ok(exhausted.employment_time_result.intervals.some(interval => interval.statusReason === 'ANNUAL_OVERTIME_LIMIT_EXCEEDED'));
            await update('2026-09-15', { updatedAt: new Date(now.getTime() + 11) });
            measures.irrelevant = await runPeriod(db, scenario, { annualUsed: 150 * 3600 });
            assert.equal(measures.irrelevant.recalculated, 0);
            assert.equal(measures.irrelevant.commands.dailyWrites, 0);
            const borrowed = await db.models.schedule.findById(scenario.loanId).lean();
            assert.deepEqual(borrowed.employment_time_result, { receiptOriginal: true });
            for (const [label, metrics] of Object.entries(measures))
                console.log('MONTHLY', JSON.stringify({ label, ...metrics, outcome: metrics.outcome.statusCode }));
        });

        await t.test('no write before failure and rollback after the first real write', async () => {
            const scenario = await seed(db, 'rollback', 2);
            const empty = await digestStored(db, scenario);
            for (const fault of ['before', 'middle', 'stale']) {
                const metric = await runPeriod(db, scenario, { fault });
                assert.equal(metric.outcome.statusCode, fault === 'stale' ? 409 : 500);
                assert.equal(metric.commands.dailyWrites, fault === 'before' ? 0 : 1);
                assert.ok(metric.commands.rollbacks > 0);
                assert.equal(await digestStored(db, scenario), empty);
                console.log('ROLLBACK', JSON.stringify({ fault, ...metric, outcome: metric.outcome.statusCode }));
            }
        });

        await t.test('week settlement rejects an incomplete week and permits one receipt between two processes', async () => {
            const scenario = await seed(db, 'settlement', 1);
            const computation = await runPeriod(db, scenario);
            assert.equal(computation.outcome.statusCode, 200);
            const settle = week => db.tx(session => settleEmploymentTimeWeek({ database: db.database,
                scheduleModel: db.models.schedule, periodModel: db.models.periods, scope: scenario.scope,
                employeeCode: scenario.codes[0], week, session }));
            const trailing = await db.models.schedule.findOne({ ...identity(scenario.scope), hmeromhnia: new Date(to) }).lean();
            assert.equal(trailing.employment_time_result.actualSeconds, 28800);
            assert.equal(trailing.employment_time_result.weeklySettlement.generalSeconds, null);
            await assert.rejects(() => settle('2026-09-28'), { code: 'EMPLOYMENT_TIME_SETTLEMENT_PERIOD_MISMATCH' });
            const action = { kind: 'settlement', scope: scenario.scope, employeeCode: scenario.codes[0], week: '2026-09-07' };
            const both = await Promise.all([inNewProcess(server.metadata, action), inNewProcess(server.metadata, action)]);
            assert.equal(both.filter(value => !value.idempotent).length, 1);
            assert.deepEqual(both[0].receipt, both[1].receipt);
            assert.equal((await settle(action.week)).idempotent, true);
            const target = await db.models.schedule.findOne({ ...identity(scenario.scope), hmeromhnia: new Date('2026-09-13') }).lean();
            assert.equal(target.employment_time_result.timeSettlementReceipt.settlementId, both[0].receipt.settlementId);
            const day = await db.models.schedule.findOne({ ...identity(scenario.scope), hmeromhnia: new Date('2026-09-22') }).lean();
            await db.models.schedule.collection.insertOne({ ...day, _id: id() });
            await assert.rejects(() => settle('2026-09-21'), { code: 'EMPLOYMENT_TIME_SETTLEMENT_DUPLICATE_DAY' });
            await db.models.schedule.collection.deleteMany({ ...identity(scenario.scope), hmeromhnia: day.hmeromhnia });
            await assert.rejects(() => settle('2026-09-21'), { code: 'EMPLOYMENT_TIME_SETTLEMENT_MISSING_DAY' });
        });

        await t.test('explicit corrective approval, version drift, transactional audit and frozen reconciliation', async () => {
            await runCorrectiveScenario(db);
        });

        await t.test('interim results are persisted separately with no monthly certification', async () => {
            const scenario = await seed(db, 'interim', 1);
            const first = await runPeriod(db, scenario, { interim: true });
            assert.equal(first.outcome.statusCode, 200);
            const period = await db.models.periods.findOne(identity(scenario.scope)).lean();
            assert.equal(period.successful_calculation_version, 0);
            const daily = await db.models.schedule.findOne({ ...identity(scenario.scope), hmeromhnia: new Date('2026-09-10') }).lean();
            assert.equal(daily.employment_time_result, undefined);
            assert.equal(daily.ergani_pipeline.interim.fields.employment_time_result.weeklySettlement.generalSeconds, null);
            const replay = await inNewProcess(server.metadata, { kind: 'period', scenario, options: { interim: true } });
            assert.equal(replay.metric.outcome.statusCode, 200);
            assert.equal(replay.metric.recalculated, 0);
            assert.equal(replay.metric.commands.dailyWrites, 0);
            console.log('INTERIM', JSON.stringify({ initial: first.commands, replay: replay.metric.commands }));
        });

        await t.test('single local MongoDB comparison for 11 and 80 workers', async () => {
            for (const count of [11, 80]) {
                for (const v2 of [false, true]) {
                    const scenario = await seed(db, `perf_${count}_${v2}`, count);
                    for (const revision of ['first', 'repeat', 'edit']) {
                        if (revision === 'edit') await db.models.schedule.updateOne({ ...identity(scenario.scope), kodikos: scenario.codes[0],
                            hmeromhnia: new Date('2026-09-09') }, { $set: { cards_eos_ora_01: '16:07' } });
                        const metric = await runPeriod(db, scenario, { v2 });
                        assert.equal(metric.outcome.statusCode, 200);
                        if (v2 && revision === 'repeat') assert.equal(metric.commands.dailyWrites, 0);
                        console.log('BENCH', JSON.stringify({ count, v2, revision, ...metric,
                            weeks: metric.weeks.length, outcome: metric.outcome.statusCode }));
                    }
                }
            }
        });
    });
}

async function runCorrectiveScenario(db) {
    const { models, database, tx } = db;
    const weekStart = '2026-09-07', weekEnd = '2026-09-13';
    const scope = { ...monthScope('corrective'), period_start: new Date(weekStart), period_end: new Date(weekEnd) };
    const employeeKodikos = '0001', caseId = 'synthetic-corrective';
    const rows = Array.from({ length: 7 }, (_, index) => {
        const date = addDays(weekStart, index);
        return { ...cardRow(scope, employeeKodikos, date, index < 5), is_locked: true, effective_profile_resolved: profile };
    });
    const baseline = canonicalize({ snapshot_schema_version: 'employment-period-frozen:v3', scope, daily_results: rows,
        weekly_calculation_context: { rows, calendar_facts: [] }, employees: [{ ...profile, kodikos: employeeKodikos }],
        policy_context: { suspicious_short_card_policy: {
            apoysies_meionoyn_apodoxes: false, xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta: 0
        } }, deviations: [], applied_repo_transfers: [] });
    const baselineId = id(), baselineFingerprint = storedFrozenFingerprint(baseline);
    await models.frozen.collection.insertOne({ ...scope, _id: baselineId, snapshot_schema_version: baseline.snapshot_schema_version,
        frozen_snapshot: baseline, frozen_snapshot_fingerprint: baselineFingerprint });
    const caseRecord = { ...scope, _id: id(), case_id: caseId, status: 'ACTIVE', result_version: 0,
        baseline_snapshot_reference: baselineId, baseline_fingerprint: baselineFingerprint };
    await models.corrections.collection.insertOne(caseRecord);
    const { saveCorrectiveResult } = require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleService');
    const author = { userId: String(id()), userRole: 'HR', userStatus: 'A', userName: 'Synthetic HR' };
    const operation = { employee_kodikos: employeeKodikos, date: weekStart, type: 'RECALCULATE_DERIVED_RESULTS' };
    const opts = { session: author, scope, caseId, reason: 'Ρητή συνθετική επιβεβαίωση',
        corrections: [operation], requestId: 'synthetic-1404b-corrective', now,
        runAuthoritativeWeek: calculationController().__orphanDailyCalculationTestHooks.runFrozenAuthoritativeEmploymentWeek,
        correctiveModel: models.corrections, frozenModel: models.frozen, auditModel: models.audits, transactionRunner: tx };
    const before = hashCanonical(await models.frozen.findById(baselineId).lean());
    const previousFlag = process.env[FLAG];
    process.env[FLAG] = 'TRUE';
    try {
        await withIsolatedEmploymentTimeCalculation({ database, asOf, model: models.corrections,
            loadEvidenceBatch: async () => evidenceFor(rows, null) }, async () => {
            const preview = await saveCorrectiveResult({ ...opts, previewOnly: true });
            assert.equal(preview.can_submit_correction, false);
            assert.equal(preview.after[0].employment_time_result.actualSeconds, 28800);
            assert.match(preview.preview_fingerprint, /^[\da-f]{64}$/);
            assert.equal(await models.audits.countDocuments({ reference_id: caseId }), 0);
            await assert.rejects(() => saveCorrectiveResult({ ...opts }), { code: 'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED' });
            await models.corrections.updateOne({ _id: caseRecord._id }, { $inc: { result_version: 1 } });
            await assert.rejects(() => saveCorrectiveResult({ ...opts, confirmed: true, previewFingerprint: preview.preview_fingerprint }),
                { code: 'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED' });
            const newest = await saveCorrectiveResult({ ...opts, previewOnly: true });
            const deliberatelyBrokenAudit = { db: db.connection, create: async () => { throw new Error('SYNTHETIC_AUDIT_FAILURE'); } };
            await assert.rejects(() => saveCorrectiveResult({ ...opts, confirmed: true,
                previewFingerprint: newest.preview_fingerprint, auditModel: deliberatelyBrokenAudit }), /SYNTHETIC_AUDIT_FAILURE/);
            const still = await models.corrections.findOne({ case_id: caseId }).lean();
            assert.equal(still.result_version, 1);
            assert.equal(still.corrected_result_fingerprint, undefined);
            const committed = await saveCorrectiveResult({ ...opts, confirmed: true, previewFingerprint: newest.preview_fingerprint });
            assert.equal(committed.idempotent, false);
            assert.equal(committed.record.result_version, 2);
            const replay = await saveCorrectiveResult({ ...opts, confirmed: true, previewFingerprint: newest.preview_fingerprint });
            assert.equal(replay.idempotent, true);
            const reconciled = await models.corrections.findOne({ case_id: caseId }).lean();
            assert.equal(hashCanonical(reconciled.corrected_result), reconciled.corrected_result_fingerprint);
            assert.equal(String(reconciled.baseline_snapshot_reference), String(baselineId));
            assert.equal(reconciled.baseline_fingerprint, baselineFingerprint);
            assert.equal(reconciled.corrected_result.daily_results[0].employment_time_result.actualSeconds, 28800);
            assert.equal(reconciled.corrective_delta.rows[0].actualDeltaSeconds, null);
            assert.equal(await models.audits.countDocuments({ reference_id: caseId }), 2);
            assert.equal(hashCanonical(await models.frozen.findById(baselineId).lean()), before);
        });
    } finally { if (previousFlag === undefined) delete process.env[FLAG]; else process.env[FLAG] = previousFlag; }
}

async function runOvertimeEvidenceScenario(db) {
    const { loadEmploymentTimeEvidence } = require('../../server/services/ergazomenoi/employmentTimeEvidenceReadService');
    const { buildWtoOvertimePayload } = require('../../server/services/ergazomenoi/wtoOvertimeSubmissionService');
    const scenario = await seed(db, 'legal_evidence', 1, { overtime: true });
    const date = '2026-09-15', afm = '123456789';
    const target = { ...identity(scenario.scope), kodikos: '0001', hmeromhnia: new Date(date) };
    const source = await db.models.schedule.findOne(target).lean();
    await db.models.employees.updateOne(identity(scenario.scope), { $set: { afm } });
    await db.models.companies.updateOne({ _id: new mongoose.Types.ObjectId(scenario.scope.company_kod) },
        { $set: { afm: '987654321' } });
    const protocol = (reference, end, active) => ({
        _id: id(), team: scenario.scope.team, companykod_object: new mongoose.Types.ObjectId(scenario.scope.company_kod),
        ypokatasthma_kodikos: branch, submission_code: 'WTOOvA', environment: 'trial',
        protocol: reference, is_final: true, submission_status: 'SUCCESS',
        document_status: active ? 'ACTIVE' : 'CANCELLED', is_cancelled: !active,
        submit_date: new Date('2026-09-16T08:00:00Z'), employment_period_start: new Date(date), employment_period_end: new Date(date),
        request_payload: buildWtoOvertimePayload({ branch, canonicalRows: [{ date, afm, eponymo: 'ΔΟΚΙΜΗ',
            onoma: 'Α', f_type: 'ΥΠ', f_from: '17:00', f_to: end }] })
    });
    await db.models.protocols.collection.insertMany([protocol('cancelled-original', '18:00', false),
        protocol('active-replacement', '17:30', true), protocol('duplicate-replacement', '17:30', true)]);
    const read = await loadEmploymentTimeEvidence({ scope: scenario.scope, employeeCodes: scenario.codes,
        from, through: to, asOf, environment: 'trial', models: db.models });
    const legal = read.get('0001');
    assert.equal(legal.annualCoverageByYear.get('2026').status, 'UNKNOWN');
    assert.equal(legal.sources.declarationMode, 'UNKNOWN');
    assert.equal(legal.sources.specialApprovals, 'UNKNOWN');
    assert.equal(legal.overtime.declarations.length, 1);
    const [active] = legal.overtime.declarations;
    assert.equal(active.end - active.start, 1800);
    assert.notEqual(active.protocol, 'cancelled-original');
    const unknown = await runPeriod(db, scenario);
    assert.equal(unknown.outcome.statusCode, 200);
    const preliminary = await db.models.schedule.findById(source._id).lean();
    assert.equal(preliminary.employment_time_result.overtime.knownByStatus.INSUFFICIENT_EVIDENCE, 3617);
    const approved = await runPeriod(db, scenario, { annualUsed: 150 * 3600, transformEvidence: evidence => {
        const fixture = evidence.get('0001').overtimeByStart.get('2026-09-14');
        const day = fixture.days.find(day => day.date === date);
        day.mode = 'RETROSPECTIVE';
        fixture.declarations = [active];
        fixture.approvals = [{ start: active.start, end: active.end, sourceRef: 'synthetic-special-approval',
            verified: true, allowAnnualExcess: true }];
    } });
    assert.equal(approved.outcome.statusCode, 200);
    const stored = await db.models.schedule.findById(source._id).lean();
    assert.equal(stored.employment_time_result.overtime.knownByStatus.SPECIAL_APPROVAL, 1800);
    assert.equal(stored.employment_time_result.overtime.knownByStatus.CONFIRMED_ILLEGAL, 1817);
    assert.equal(stored.employment_time_result.overtime.knownSubmittedSeconds, 1800);
    console.log('LEGALITY', JSON.stringify({ durationSeconds: 3617, approvedSeconds: 1800,
        illegalSeconds: 1817, matchedProtocols: 1, monthlyReads: [unknown.commands.read, approved.commands.read] }));
}
