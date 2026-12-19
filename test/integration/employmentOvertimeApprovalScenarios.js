'use strict';

const assert = require('node:assert/strict');
const { Types } = require('mongoose');
const { calculateEmploymentTime } = require('../../server/services/ergazomenoi/employmentTimeCalculationService');
const { projectEmploymentTimeResult } = require('../../server/services/ergazomenoi/employmentTimeResultProjection');
const { createEmploymentOvertimeApprovalStore } = require('../../server/services/ergazomenoi/employmentOvertimeApprovalStore');
const { closeCorrectiveCase } = require('../../server/services/ergazomenoi/apasxoliseisPeriodLifecycleService');
const { buildEmploymentPeriodFrozenSnapshot, projectFrozenReview } =
    require('../../server/services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { addDays, monday } = require('../../server/services/ergazomenoi/employmentTimeIntervals');
const { week, declarationEvidence } = require('../../server/services/ergazomenoi/fixtures/employmentTimeCalculationFixtures');

const hour = 3600;
const day = '2026-10-12';
const branch = '0001';
const audit = { actorId: 'SYNTHETIC_OFFICER', at: new Date('2026-09-01T10:00:00Z'), reason: 'Συνθετικό τεκμήριο' };
const writeAudit = { ...audit, at: new Date('2026-12-01T10:00:00Z'), reason: 'Συνθετική χρέωση' };
const assessment = writeAudit.at.getTime() / 1000;
const scopeFor = name => ({ team: 'SYNTHETIC_1405A1_' + name, employerId: String(new Types.ObjectId()) });
const statuses = ['CONFIRMED_LEGAL', 'SPECIAL_APPROVAL', 'CONFIRMED_ILLEGAL', 'INSUFFICIENT_EVIDENCE'];

async function grant(store, scope, limit, overrides = {}) {
    const number = new Types.ObjectId().toString();
    const row = await store.register({ ...scope, authority: 'Συνθετική αρχή', decisionNumber: number,
        protocolNumber: number, issuedAt: new Date('2026-08-31T12:00:00Z'),
        validFrom: new Date('2026-09-01T00:00:00Z'), validUntil: new Date('2026-12-01T00:00:00Z'),
        employeeIds: ['0001', '0002'], establishmentIds: [branch], proofRef: 'synthetic-evidence:' + number,
        approvedSeconds: limit, shared: true, allowAnnualExcess: true, allowDailyExcess: false, ...overrides }, audit);
    return overrides.pending ? row : store.verify(scope, row._id, audit);
}

function request({ date = day, employeeId = '0001', seconds = 3 * hour, used = 150,
    complete = true, establishmentId = branch, rowId = String(new Types.ObjectId()), resultVersion = 'local-v1' } = {}) {
    return { date, employeeId, seconds, used, complete, establishmentId, rowId, resultVersion };
}

function datesOf(date) {
    return Array.from({ length: 7 }, (_, index) => addDays(monday(date), index));
}

function calculate(plan, input) {
    const dates = datesOf(input.date);
    const entries = Array(7).fill(0);
    entries[dates.indexOf(input.date)] = 480 + input.seconds / 60;
    const fixture = week(entries, { workdays: 6, dates, offset: input.date >= '2026-10-25' ? '+02:00' : '+03:00' });
    fixture.evidence = declarationEvidence(fixture, { usedSeconds: input.used * hour,
        approvals: plan.candidates(input.employeeId, input.establishmentId) });
    fixture.evidence.unverifiedApprovals = plan.unverifiedCandidates(input.employeeId, input.establishmentId);
    if (fixture.from >= '2026-10-25') fixture.evidence.annual[0].before = fixture.from + 'T00:00:00+02:00';
    fixture.evidence.days.find(item => item.date === input.date).approvalsComplete = input.complete;
    fixture.evidence.allocateApproval = (part, candidates) => plan.allocate({
        ...input, start: part.start, end: part.end
    }, candidates.map(candidate => candidate.sourceRef));
    const result = calculateEmploymentTime(fixture);
    return { ...input, result: dailyResult(result, input.date) };
}

function dailyResult(result, date) {
    return { ...result.days.find(item => item.date === date),
        intervals: result.intervals.filter(item => item.date === date) };
}

function exact(result, values) {
    assert.deepEqual(statuses.map(status => result.result.overtime.knownByStatus[status]), values);
}

function preview(store, scope, entries) {
    const dates = entries.map(item => item.date).sort();
    return store.preview({ scope, employeeIds: [...new Set(entries.map(item => item.employeeId))],
        from: dates[0], through: dates.at(-1), asOf: assessment });
}

async function save(db, store, scope, proposed, plan, options = {}) {
    return store.transaction(async session => {
        const events = await store.commit({ scope, results: proposed, session, preview: plan,
            audit: writeAudit, correction: options.correction });
        if (options.failAfterConsumption) throw new Error('SYNTHETIC_AFTER_CONSUMPTION');
        for (const item of proposed) {
            const filter = { _id: new Types.ObjectId(item.rowId), team: scope.team, company_kod: scope.employerId };
            const write = { ...projectEmploymentTimeResult(item.result), kodikos: item.employeeId,
                ypokatasthma: item.establishmentId, hmeromhnia: new Date(item.date) };
            if (options.correction) {
                await db.models.schedule.collection.updateOne(filter, { $setOnInsert: filter,
                    $set: { local_corrective_result: write } }, { upsert: true, session });
            } else {
                await db.models.schedule.collection.updateOne(filter, { $setOnInsert: filter, $set: write },
                    { upsert: true, session });
            }
        }
        return events.map(item => ({ id: item._id, seconds: item.seconds, kind: item.kind }));
    });
}

async function worker(db, { scope, input, operation }) {
    const store = createEmploymentOvertimeApprovalStore({ database: db.database });
    if (operation === 'balance') return (await store.list(scope))[0].balance;
    if (operation !== 'apply') throw new Error('Unknown overtime test operation');
    for (let attempt = 0; attempt < 4; attempt++) {
        const plan = await preview(store, scope, [input]);
        const proposed = calculate(plan, input);
        try {
            const events = await save(db, store, scope, [proposed], plan);
            return { events, special: proposed.result.overtime.knownByStatus.SPECIAL_APPROVAL };
        } catch (error) {
            if (error.code !== 'OVERTIME_APPROVAL_EVIDENCE_CHANGED') throw error;
        }
    }
    throw new Error('Overtime approval concurrency retry exhausted');
}

async function run(t, { db, inWorker, seed, runPeriod }) {
    const store = createEmploymentOvertimeApprovalStore({ database: db.database });
    await store.initialize();

    await t.test('01–04 and 09 | October base scenarios, broad approval priority and unknown', async () => {
        const scope = scopeFor('base');
        const input = request();
        const plan = await preview(store, scope, [input]);
        exact(calculate(plan, input), [0, 0, 10800, 0]);
        exact(calculate(plan, { ...input, complete: false }), [0, 0, 0, 10800]);
        const scopeFull = scopeFor('full');
        await grant(store, scopeFull, 10800);
        exact(calculate(await preview(store, scopeFull, [input]), input), [0, 10800, 0, 0]);
        exact(calculate(await preview(store, scopeFull, [input]), { ...input, used: 149 }), [3600, 7200, 0, 0]);
        const scopePartial = scopeFor('partial');
        await grant(store, scopePartial, 7200);
        exact(calculate(await preview(store, scopePartial, [input]), input), [0, 7200, 3600, 0]);
        exact(calculate(await preview(store, scopePartial, [input]), { ...input, complete: false }), [0, 7200, 0, 3600]);
    });

    await t.test('03, 04, 05, 08 and 10 | shared limit, different months, exhausted balance and retries', async () => {
        const scope = scopeFor('cross_month');
        await grant(store, scope, 10800);
        const first = request({ seconds: 7200 });
        const second = request({ date: '2026-11-09', seconds: 7200, employeeId: '0002' });
        const plan = await preview(store, scope, [first, second]);
        const proposed = [calculate(plan, first), calculate(plan, second)];
        exact(proposed[0], [0, 7200, 0, 0]);
        exact(proposed[1], [0, 3600, 3600, 0]);
        assert.equal((await save(db, store, scope, proposed, plan)).length, 2);
        assert.equal((await store.list(scope))[0].balance.availableSeconds, 0);
        const retriedPlan = await preview(store, scope, [first, second]);
        const retried = [calculate(retriedPlan, { ...first, resultVersion: 'local-v2' }), calculate(retriedPlan, second)];
        assert.deepEqual(await save(db, store, scope, retried, retriedPlan), []);
        assert.equal((await store.history(scope)).length, 2);
        const third = request({ date: '2026-11-10' });
        exact(calculate(await preview(store, scope, [third]), third), [0, 0, 10800, 0]);
        assert.equal((await db.models.schedule.findById(second.rowId).lean()).ores_eidika_egkekrimenhs_yperorias_apologistika, 1);
    });

    await t.test('03 | two two-hour shifts for one employee use a single three-hour quota', async () => {
        const scope = scopeFor('same_employee');
        await grant(store, scope, 10800);
        const first = request({ seconds: 7200 });
        const second = request({ date: '2026-10-13', seconds: 7200 });
        const plan = await preview(store, scope, [first, second]);
        const results = [calculate(plan, first), calculate(plan, second)];
        exact(results[0], [0, 7200, 0, 0]);
        exact(results[1], [0, 3600, 3600, 0]);
        await save(db, store, scope, results, plan);
        assert.deepEqual((await store.history(scope)).map(event => event.seconds), [7200, 3600]);
    });

    await t.test('06 | per-employee limits are enforced with or without a shared limit', async () => {
        for (const shared of [false, true]) {
            const scope = scopeFor('personal_' + shared);
            await grant(store, scope, shared ? 14400 : 10800, { shared, employeeLimits: [
                { employeeId: '0001', seconds: 3600 }, { employeeId: '0002', seconds: 7200 }
            ] });
            const a = request(), b = request({ employeeId: '0002' });
            const plan = await preview(store, scope, [a, b]);
            const proposed = [calculate(plan, a), calculate(plan, b)];
            exact(proposed[0], [0, 3600, 7200, 0]);
            exact(proposed[1], [0, 7200, 3600, 0]);
            await save(db, store, scope, proposed, plan);
            const balance = (await store.list(scope))[0].balance;
            assert.equal(balance.availableSeconds, shared ? 3600 : 0);
            assert.deepEqual(balance.employeeLimits.map(limit => limit.availableSeconds), [0, 0]);
        }
    });

    await t.test('07 | known expiration, effective revocation, applicability and pending verification', async () => {
        const input = request();
        const scope = scopeFor('invalid');
        await grant(store, scope, 10800, { validUntil: new Date('2026-10-12T12:59:59+03:00') });
        const revoked = await grant(store, scope, 10800);
        await store.revoke(scope, revoked._id, new Date('2026-10-12T12:00:00+03:00'), audit);
        await grant(store, scope, 10800, { establishmentIds: ['9999'] });
        await grant(store, scope, 10800, { employeeIds: ['9999'] });
        await grant(store, scope, 10800, { allowAnnualExcess: false, allowDailyExcess: true });
        exact(calculate(await preview(store, scope, [input]), input), [0, 0, 10800, 0]);
        const historic = request({ date: '2026-10-06', seconds: hour });
        exact(calculate(await preview(store, scope, [historic]), historic), [0, 3600, 0, 0]);
        await grant(store, scope, 10800, { pending: true });
        exact(calculate(await preview(store, scope, [input]), input), [0, 0, 0, 10800]);
        exact(calculate(await preview(store, scope, [input]), { ...input, complete: false }), [0, 0, 0, 10800]);
    });

    await t.test('11 | overlapping work on another row cannot be charged against another grant', async () => {
        const scope = scopeFor('overlap');
        await grant(store, scope, 10800);
        await grant(store, scope, 10800);
        const input = request();
        const plan = await preview(store, scope, [input]);
        await save(db, store, scope, [calculate(plan, input)], plan);
        const duplicate = request();
        const secondPlan = await preview(store, scope, [duplicate]);
        assert.throws(() => calculate(secondPlan, duplicate), { code: 'OVERTIME_APPROVAL_OVERLAPPING_CHARGE' });
        assert.equal((await store.history(scope)).length, 1);
    });

    await t.test('12 and 14 | two competing processes and balance recovery in a new process', async () => {
        const scope = scopeFor('concurrent');
        await grant(store, scope, 10800);
        const packets = [request({ seconds: 7200 }), request({ seconds: 7200, employeeId: '0002' })];
        const writes = await Promise.all(packets.map(input =>
            inWorker({ kind: 'overtimeApproval', operation: 'apply', scope, input })));
        assert.deepEqual(writes.map(item => item.special).sort((a, b) => a - b), [3600, 7200]);
        const balance = await inWorker({ kind: 'overtimeApproval', operation: 'balance', scope });
        assert.equal(balance.usedSeconds, 10800);
        assert.equal(balance.availableSeconds, 0);
        console.log('OVERTIME_CONCURRENCY', JSON.stringify({ seconds: writes.map(item => item.special), balance }));
    });

    await t.test('13 and 16 | preview and rollback leave ledger, balance and result untouched', async () => {
        const scope = scopeFor('rollback');
        await grant(store, scope, 10800);
        const input = request();
        const plan = await preview(store, scope, [input]);
        const proposed = calculate(plan, input);
        exact(proposed, [0, 10800, 0, 0]);
        assert.equal((await store.history(scope)).length, 0);
        assert.equal((await store.list(scope))[0].balance.availableSeconds, 10800);
        await assert.rejects(save(db, store, scope, [proposed], plan, { failAfterConsumption: true }),
            /SYNTHETIC_AFTER_CONSUMPTION/);
        assert.equal((await store.history(scope)).length, 0);
        assert.equal((await store.list(scope))[0].balance.availableSeconds, 10800);
        assert.equal(await db.models.schedule.exists({ _id: input.rowId }), null);
        console.log('OVERTIME_ROLLBACK', JSON.stringify({ events: 0, results: 0, availableSeconds: 10800 }));
    });

    await t.test('16 | batch query count stays constant and an outdated preview cannot commit', async () => {
        const scope = scopeFor('stale_preview');
        const reads = [];
        const observe = event => {
            if (event.commandName === 'find' && /^Employment_Overtime_Approval/.test(event.command.find))
                reads.push(event.command.find);
        };
        const decision = await grant(store, scope, 10800);
        const input = request(), second = request({ employeeId: '0002', date: '2026-10-13' });
        db.connection.getClient().on('commandStarted', observe);
        let plan;
        try {
            plan = await preview(store, scope, [input]);
            assert.equal(reads.length, 2);
            await preview(store, scope, [input, second]);
            assert.equal(reads.length, 4);
        } finally { db.connection.getClient().off('commandStarted', observe); }
        const proposed = calculate(plan, input);
        await store.revoke(scope, decision._id, new Date('2026-10-12T12:00:00+03:00'), audit);
        await assert.rejects(save(db, store, scope, [proposed], plan), { code: 'OVERTIME_APPROVAL_EVIDENCE_CHANGED' });
        assert.equal((await store.history(scope)).length, 0);
    });

    await t.test('15 | append-only correction links the original charge and safeguards later allocations', async () => {
        const scope = scopeFor('correction');
        await grant(store, scope, 10800);
        const input = request({ seconds: 7200 });
        const plan = await preview(store, scope, [input]);
        const original = calculate(plan, input);
        const [charge] = await save(db, store, scope, [original], plan);
        const before = await db.models.schedule.collection.findOne({ _id: new Types.ObjectId(input.rowId) });
        const amended = calculate(await preview(store, scope, [input]), { ...input, seconds: 3600, resultVersion: 'corrected-v1' });
        const options = { correction: { id: 'SYNTHETIC_APPROVED_CORRECTION', priorChargeIds: [charge.id] } };
        await assert.rejects(save(db, store, scope, [amended]), { code: 'OVERTIME_APPROVAL_CORRECTION_REQUIRED' });
        const changed = await save(db, store, scope, [amended], undefined, options);
        assert.deepEqual(changed.map(event => [event.kind, event.seconds]), [['RELEASE', 7200], ['CHARGE', 3600]]);
        assert.deepEqual(await save(db, store, scope, [amended], undefined, options), []);
        const after = await db.models.schedule.collection.findOne({ _id: new Types.ObjectId(input.rowId) });
        assert.deepEqual(after.employment_time_result, before.employment_time_result);
        assert.ok(after.local_corrective_result);
        assert.equal((await store.list(scope))[0].balance.availableSeconds, 7200);
        const events = await store.history(scope);
        assert.equal(events.find(event => event.kind === 'RELEASE').reverses, charge.id);
        const later = request({ date: '2026-10-13', employeeId: '0002', seconds: 7200 });
        const laterPlan = await preview(store, scope, [later]);
        await save(db, store, scope, [calculate(laterPlan, later)], laterPlan);
        const replacement = events.find(event => event.kind === 'CHARGE' && event.correctionId);
        await assert.rejects(save(db, store, scope, [amended], undefined, {
            correction: { id: 'SYNTHETIC_LATER_REVIEW', priorChargeIds: [replacement._id] }
        }), { code: 'OVERTIME_APPROVAL_LATER_ALLOCATION_REVIEW_REQUIRED' });
    });

    await t.test('15 | approved lifecycle closure writes compensation and preserves the frozen baseline', async () => {
        const scope = { ...scopeFor('correction_closure'), ypokatasthma: branch,
            period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
        scope.company_kod = scope.employerId;
        await grant(store, scope, 10800);
        const input = request({ seconds: 7200 });
        const before = await preview(store, scope, [input]);
        const [original] = await save(db, store, scope, [calculate(before, input)], before);
        const plan = await store.preview({ scope, employeeIds: [input.employeeId], from: day, through: day,
            asOf: assessment, corrections: [{ employee_kodikos: input.employeeId, date: day }] });
        const after = calculate(plan, { ...input, seconds: 3600 });
        const caseId = 'SYNTHETIC_CORRECTION_CLOSURE';
        const account = new Types.ObjectId();
        const frozenId = new Types.ObjectId();
        const fingerprint = 'a'.repeat(64);
        await db.models.frozen.collection.insertOne({ _id: frozenId, frozen_snapshot_fingerprint: fingerprint,
            synthetic_original: { version: 'frozen', approvedSeconds: original.seconds } });
        await db.models.corrections.create({ ...scope, case_id: caseId, reason: 'Συνθετική διόρθωση',
            opened_at: audit.at, opened_by_user_id: account, opened_by_user_name: 'Δοκιμή', opened_by_user_role: 'HR',
            baseline_snapshot_reference: frozenId, baseline_fingerprint: fingerprint,
            corrected_result_fingerprint: 'b'.repeat(64), corrective_delta_fingerprint: 'c'.repeat(64),
            corrective_delta: { rows: [] }, corrected_result: { daily_results: [{
                _id: input.rowId, kodikos: input.employeeId, hmeromhnia: new Date(day),
                employment_time_result: after.result
            }] }, corrected_context: { special_overtime_approvals: { ...plan.correctionEvidence, rowIds: [input.rowId] } },
            result_version: 1, updated_at: audit.at, created_at: audit.at });
        const close = overtimeApprovalStore => closeCorrectiveCase({ scope, caseId, now: writeAudit.at,
            session: { userId: String(account), userName: 'Δοκιμή', userRole: 'HR' },
            reason: 'Συνθετική έγκριση', correctiveModel: db.models.corrections, auditModel: db.models.audits,
            transactionRunner: db.tx, overtimeApprovalStore });
        await assert.rejects(close(undefined), { code: 'OVERTIME_APPROVAL_CORRECTIVE_STORE_REQUIRED' });
        assert.equal((await close(store)).status, 'CLOSED');
        const preserved = await db.models.frozen.collection.findOne({ _id: frozenId });
        assert.equal(preserved.frozen_snapshot_fingerprint, fingerprint);
        assert.equal(preserved.synthetic_original.approvedSeconds, 7200);
        const ledger = await store.history(scope);
        assert.equal(ledger.length, 3);
        assert.equal(ledger.find(item => item.kind === 'RELEASE').reverses, original.id);
        assert.equal((await store.list(scope))[0].balance.availableSeconds, 7200);
    });

    await t.test('17 | exact seconds persist and the balance is exhausted without rounding', async () => {
        const scope = scopeFor('seconds');
        await grant(store, scope, 7201);
        const input = request();
        const plan = await preview(store, scope, [input]);
        const result = calculate(plan, input);
        exact(result, [0, 7201, 3599, 0]);
        const events = await save(db, store, scope, [result], plan);
        assert.equal(events[0].seconds, 7201);
        const stored = await db.models.schedule.findById(input.rowId).lean();
        assert.equal(stored.employment_time_result.overtime.knownByStatus.CONFIRMED_ILLEGAL, 3599);
        assert.equal((await store.list(scope))[0].balance.availableSeconds, 0);
    });

    await t.test('18 | four distinct 60% categories survive MongoDB storage independently of 40%', async () => {
        const scope = scopeFor('premium');
        await grant(store, scope, 480);
        const dates = datesOf('2026-10-26');
        const fixture = week([484, 0, 484], { workdays: 6, dates, offset: '+02:00', holidays: [dates[2]] });
        for (const span of fixture.intervals) { span.start += 358 * 60; span.end += 358 * 60; }
        fixture.evidence = declarationEvidence(fixture, { usedSeconds: 150 * hour, declarations: false });
        fixture.evidence.annual[0].before = dates[0] + 'T00:00:00+02:00';
        const records = [request({ date: dates[0] }), request({ date: dates[2] })];
        const plan = await preview(store, scope, records);
        fixture.evidence.approvals = plan.candidates('0001', branch);
        fixture.evidence.allocateApproval = (part, candidates) => plan.allocate({
            ...records.find(item => item.date === part.date), start: part.start, end: part.end
        }, candidates.map(candidate => candidate.sourceRef));
        fixture.evidence.declarations = fixture.intervals.map(span => ({
            ...span, active: true, received: span.start - 60, mode: 'PREDECLARED'
        }));
        const summary = calculateEmploymentTime(fixture);
        assert.deepEqual(summary.combinations.SPECIAL_APPROVAL, { DAY: 120, NIGHT: 120, HOLIDAY: 120, HOLIDAY_NIGHT: 120 });
        await save(db, store, scope, records.map(item => ({
            ...item, result: dailyResult(summary, item.date)
        })), plan);
        const stored = await Promise.all(records.map(item => db.models.schedule.findById(item.rowId).lean()));
        const { snapshot } = buildEmploymentPeriodFrozenSnapshot({ dailyResults: stored });
        const projected = projectFrozenReview(snapshot).rows;
        for (const [index, suffix] of ['', '_nyxtas', '_argion', '_argion_nyxtas'].entries()) {
            const field = 'ores_eidika_egkekrimenhs_yperorias' + suffix + '_apologistika';
            const row = index < 2 ? 0 : 1;
            assert.equal(stored[row][field], 120 / hour);
            assert.equal(projected[row][field], 120 / hour);
            assert.ok(stored.every(item => item['ores_nominhs_yperorias' + suffix + '_apologistika'] === 0));
        }
    });

    await t.test('normal isolated calculation entry writes the same ledger and daily result transactionally', async () => {
        const scenario = await seed(db, 'special_1405A1', 1, { overtime: true });
        const scope = { team: scenario.scope.team, employerId: scenario.scope.company_kod };
        await grant(store, scope, 1800);
        const response = await runPeriod(db, scenario, { annualUsed: 150 * hour,
            overtimeApprovalStore: store, overtimeApprovalAudit: writeAudit });
        assert.equal(response.outcome.statusCode, 200);
        const stored = await db.models.schedule.findOne({ team: scope.team, kodikos: '0001',
            hmeromhnia: new Date('2026-09-15') }).lean();
        assert.equal(stored.ores_nominhs_yperorias_apologistika, 0);
        assert.equal(stored.ores_eidika_egkekrimenhs_yperorias_apologistika, 0.5);
        assert.equal(stored.employment_time_result.overtime.knownByStatus.CONFIRMED_ILLEGAL, 1817);
        const events = await store.history(scope);
        assert.equal(events.length, 1);
        assert.equal(events[0].rowId, String(stored._id));
        assert.equal(events[0].resultVersion, stored.employment_time_result.dependencies.checksum);
    });
}

module.exports = { run, worker };
