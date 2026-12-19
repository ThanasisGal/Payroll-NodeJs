'use strict';

const mongoose = require('mongoose');
const { isDeepStrictEqual } = require('node:util');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { createEmploymentTimeEvidenceWorkspace } = require('./employmentTimeIncrementalEvidence');
const { addDays, monday } = require('./employmentTimeIntervals');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { assertEmploymentTimeTestDatabase } = require('./employmentTimeIsolatedDatabase');
const { employmentTimeCalculationContext, frozenEmploymentTimeDayProof,
    calculateFrozenOnlyEmploymentWeek } = require('./employmentCalculationEvidenceService');

function failure(code) {
    return Object.assign(new Error(code), { code, statusCode: 409 });
}

function assertTransaction(connection, session) {
    if (!session?.inTransaction() || session.client !== connection.getClient())
        throw failure('EMPLOYMENT_TIME_WRITE_TRANSACTION_REQUIRED');
}

const businessRecord = row => Object.fromEntries(Object.entries(row)
    .filter(([field]) => !['updatedAt', '__v', 'employment_time_result'].includes(field)));

function snapshotRevision(rows) {
    return hashCanonical(rows.map(businessRecord).sort((a, b) => String(a._id).localeCompare(String(b._id))));
}

function syntheticScope(scope, employeeCodes) {
    const { team, company_kod, ypokatasthma, period_start, period_end } = scope;
    if (!team?.startsWith('SYNTHETIC_') || !company_kod || !ypokatasthma || !dateKeyUtc(period_start) ||
        !dateKeyUtc(period_end) || !Array.isArray(employeeCodes) || !employeeCodes.length)
        throw failure('EMPLOYMENT_TIME_SYNTHETIC_SCOPE_REQUIRED');
    return { team, company_kod, ypokatasthma };
}

// Only the verified private replica set can use this persistence adapter.
// Its week revisions live on the existing optional daily result.
async function prepareEmploymentTimePersistence({ database, scheduleModel, scope, employeeCodes, onCalculate, interim = false }) {
    const connection = assertEmploymentTimeTestDatabase(database, [scheduleModel]);
    const identity = syntheticScope(scope, employeeCodes);
    const filter = { ...identity, kodikos: mongoose.trusted({ $in: employeeCodes }),
        hmeromhnia: mongoose.trusted({ $gte: new Date(dateKeyUtc(scope.period_start)),
            $lt: new Date(addDays(dateKeyUtc(scope.period_end), 1)) }) };
    const rows = await scheduleModel.find(filter).lean();
    const before = new Map(rows.map(row => [String(row._id), row]));
    const currentResult = row => interim ? row.ergani_pipeline?.interim?.fields?.employment_time_result : row.employment_time_result;
    const workspace = createEmploymentTimeEvidenceWorkspace({
        persistedRows: rows.filter(row => row.is_locked !== true && !isReceivedLoan(row))
            .map(row => ({ _id: row._id, employment_time_result: currentResult(row) })), onCalculate
    });
    let checkedTransaction = null;
    return {
        workspace,
        async bulkWrite(operations, options) {
            assertEmploymentTimeTestDatabase(database, [scheduleModel]);
            const session = options?.session;
            assertTransaction(connection, session);
            if (checkedTransaction !== session.transaction) {
                const current = await scheduleModel.find(filter).session(session).lean();
                if (snapshotRevision(current) !== snapshotRevision(rows))
                    throw failure('EMPLOYMENT_TIME_INPUT_VERSION_CHANGED');
                checkedTransaction = session.transaction;
            }
            const bulk = [];
            const approvalResults = [];
            const approvals = employmentTimeCalculationContext()?.overtimeApprovals;
            for (const operation of operations) {
                const { updateOne } = operation;
                const current = before.get(String(updateOne?.filter?._id));
                if (!current || current.is_locked || isReceivedLoan(current))
                    throw failure('EMPLOYMENT_TIME_RESULT_WRITE_SCOPE_MISMATCH');
                const fields = updateOne.update?.$set;
                const projection = fields?.['ergani_pipeline.interim'];
                const result = interim ? projection?.fields?.employment_time_result : fields?.employment_time_result;
                if (interim && projection?.available === false && !result) continue;
                if (!result?.dependencies) throw failure('EMPLOYMENT_TIME_DEPENDENCIES_REQUIRED');
                if (!interim && current.employment_time_result?.timeSettlementReceipt) {
                    if (current.employment_time_result.dependencies?.checksum === result.dependencies.checksum) continue;
                    throw failure('EMPLOYMENT_TIME_ALREADY_SETTLED');
                }
                if (isDeepStrictEqual(currentResult(current), result)) continue;
                if (approvals && !interim) {
                    if (!approvals.preview) throw failure('EMPLOYMENT_TIME_APPROVAL_PREVIEW_REQUIRED');
                    approvalResults.push({ rowId: String(current._id), employeeId: String(current.kodikos),
                        establishmentId: identity.ypokatasthma, date: dateKeyUtc(current.hmeromhnia),
                        resultVersion: result.dependencies.checksum, result });
                }
                bulk.push({ updateOne: { filter: { ...identity, ...updateOne.filter,
                    is_locked: mongoose.trusted({ $ne: true }) }, update: { $set: fields }, upsert: false } });
            }
            if (!bulk.length) return { matchedCount: operations.length, modifiedCount: 0 };
            if (approvalResults.length) await approvals.store.commit({
                scope: identity, results: approvalResults, session, preview: approvals.preview, audit: approvals.audit
            });
            const stored = await scheduleModel.bulkWrite(bulk, { ordered: true, session });
            if (stored.matchedCount !== bulk.length) throw failure('EMPLOYMENT_TIME_RESULT_WRITE_SCOPE_MISMATCH');
            return { matchedCount: operations.length, modifiedCount: stored.modifiedCount };
        }
    };
}

function settlementConnection(database, scheduleModel, periodModel, scope, calculationId) {
    if (database) return assertEmploymentTimeTestDatabase(database, [scheduleModel, periodModel]);
    const context = employmentTimeCalculationContext(scheduleModel);
    const verified = context?.scope;
    if (!context?.normal || !calculationId || scheduleModel.db !== mongoose.connection ||
        periodModel.db !== scheduleModel.db || ['team', 'company_kod', 'ypokatasthma'].some(key =>
            String(scope[key]) !== verified[key]) || dateKeyUtc(scope.period_start) !== verified.period_start ||
        dateKeyUtc(scope.period_end) !== verified.period_end) {
        throw failure('EMPLOYMENT_TIME_RESULT_WRITE_SCOPE_MISMATCH');
    }
    return scheduleModel.db;
}

async function prepareEmploymentTimeBoundary({ database, scheduleModel, scope, operations, loadFrozenContext,
    calculationId, outsideDays = new Map(), session }) {
    const first = dateKeyUtc(scope.period_start);
    const week = monday(first);
    const sunday = addDays(week, 6);
    if (week === first || sunday > dateKeyUtc(scope.period_end)) return null;

    const normalPeriodModel = require('../../models/apasxoliseisPeriodControl');
    const periodModel = database ? database.connection.model(normalPeriodModel.modelName) : normalPeriodModel;
    const connection = settlementConnection(database, scheduleModel, periodModel, scope, calculationId);
    assertTransaction(connection, session);
    const boundaryUpdates = operations.filter(({ updateOne }) =>
        updateOne.update.$set.employment_time_result?.weeklySettlement?.week === week);
    if (!boundaryUpdates.length) return null;
    const byEmployee = Map.groupBy(boundaryUpdates, ({ updateOne }) => updateOne.filter.kodikos);
    const identity = database ? syntheticScope(scope, [...byEmployee.keys()]) :
        { team: scope.team, company_kod: String(scope.company_kod), ypokatasthma: scope.ypokatasthma };
    const stored = await scheduleModel.find({ ...identity,
        hmeromhnia: mongoose.trusted({ $gte: new Date(first), $lt: new Date(addDays(sunday, 1)) }),
        kodikos: mongoose.trusted({ $in: [...byEmployee.keys()] }) })
        .select('_id kodikos employment_time_result.timeSettlementReceipt').session(session).lean();
    const receipts = new Map(stored.filter(row => row.employment_time_result?.timeSettlementReceipt)
        .map(row => [String(row._id), row.employment_time_result.timeSettlementReceipt]));
    const retained = new Set();
    const candidates = [];
    for (const [employeeCode, updates] of byEmployee) {
        const outside = new Set(database ? [] : outsideDays.get(employeeCode) ?? []);
        const dates = Array.from({ length: 7 }, (_, index) => addDays(week, index)).filter(date => !outside.has(date));
        const activeDates = dates.filter(date => date >= first);
        const anchor = updates.find(({ updateOne }) =>
            updateOne.update.$set.employment_time_result.date === activeDates.at(-1));
        if (!anchor) continue;
        const { updateOne } = anchor;
        const { weeklySettlement: settlement } = updateOne.update.$set.employment_time_result;
        if (settlement.status !== 'DETERMINED' || !Number.isSafeInteger(settlement.generalSeconds)) continue;
        if (dates.some(date => date < first && !settlement.frozenDays?.[date]))
            throw failure('EMPLOYMENT_TIME_SETTLEMENT_FROZEN_EVIDENCE_CHANGED');
        retained.add(String(updateOne.filter._id));
        candidates.push({ employeeCode, outside, filter: updateOne.filter });
    }
    if ([...receipts.keys()].some(id => !retained.has(id))) throw failure('EMPLOYMENT_TIME_SETTLEMENT_CONFLICT');
    if (!candidates.length) return null;
    if (!loadFrozenContext) throw failure('EMPLOYMENT_TIME_SETTLEMENT_FROZEN_EVIDENCE_CHANGED');
    const frozen = await loadFrozenContext({ scope, rows: candidates.map(item => item.filter),
        from: new Date(week), to: new Date(first), session });
    const frozenByEmployee = Map.groupBy(frozen, row => String(row.kodikos));
    return {
        operations: receipts.size ? operations.map(operation => {
            const { updateOne } = operation;
            const fields = updateOne.update.$set;
            const receipt = receipts.get(String(updateOne.filter._id));
            return receipt ? { updateOne: { ...updateOne, update: { $set: { ...fields,
                employment_time_result: { ...fields.employment_time_result, timeSettlementReceipt: receipt } } } } } : operation;
        }) : operations,
        async settle() {
            for (const { employeeCode, outside } of candidates) {
                await settleEmploymentTimeWeek({ database, scheduleModel, periodModel, scope, employeeCode, week,
                    calculationId, session, outside, frozenRows: frozenByEmployee.get(employeeCode) ?? [] });
            }
        }
    };
}

function assertFrozenWeekDays(rows, dates, settlement) {
    const byDate = new Map(rows.map(row => [dateKeyUtc(row.hmeromhnia), row]));
    if (byDate.size !== rows.length) throw failure('EMPLOYMENT_TIME_SETTLEMENT_DUPLICATE_DAY');
    if (rows.length !== dates.length || dates.some(date => !byDate.has(date) || isReceivedLoan(byDate.get(date)) ||
        settlement?.frozenDays?.[date] !== frozenEmploymentTimeDayProof(byDate.get(date))))
        throw failure('EMPLOYMENT_TIME_SETTLEMENT_FROZEN_EVIDENCE_CHANGED');
}

async function settleEmploymentTimeWithoutDailyRows({ scheduleModel, scope, calculationId, detachedWeeks = [],
    loadFrozenContext, asOf, session }) {
    const first = dateKeyUtc(scope.period_start);
    const week = monday(first);
    if (week === first) return;
    const sunday = addDays(week, 6);
    const periodModel = require('../../models/apasxoliseisPeriodControl');
    const connection = settlementConnection(null, scheduleModel, periodModel, scope, calculationId);
    assertTransaction(connection, session);
    const identity = { team: scope.team, company_kod: String(scope.company_kod), ypokatasthma: scope.ypokatasthma };
    const filter = { ...identity, period_start: new Date(first), period_end: scope.period_end,
        status: 'OPEN', active_calculation_id: calculationId };
    const period = await periodModel.findOne(filter).select('weekly_time_settlements').session(session).lean();
    if (!period) throw failure('EMPLOYMENT_TIME_SETTLEMENT_REQUIRES_OPEN_PERIOD');
    const previous = period.weekly_time_settlements ?? [];
    if (!detachedWeeks.length && !previous.length) return;
    const frozen = detachedWeeks.length ? await loadFrozenContext({ scope, rows: detachedWeeks,
        from: new Date(week), to: new Date(first), strictBoundary: true, includeProvenance: true, session }) : null;
    const byEmployee = Map.groupBy(frozen?.rows ?? [], row => String(row.kodikos));
    const records = detachedWeeks.map(({ kodikos, employeeId, outside, priorDays, cycles }) => {
        const rows = [...byEmployee.get(kodikos) ?? []].sort((a, b) => dateKeyUtc(a.hmeromhnia).localeCompare(dateKeyUtc(b.hmeromhnia)));
        if (rows.some(row => !priorDays.includes(dateKeyUtc(row.hmeromhnia)) ||
            row.employee_id != null && String(row.employee_id) !== employeeId)) {
            throw failure('EMPLOYMENT_TIME_SETTLEMENT_FROZEN_EVIDENCE_CHANGED');
        }
        const result = calculateFrozenOnlyEmploymentWeek({ week, frozenRows: rows, outside, asOf });
        const reasons = [...result.reasons];
        if (result.actualSeconds === null && !result.missingDates.length) reasons.push('FROZEN_WORK_DURATION_UNVERIFIED');
        const settled = result.status === 'DETERMINED' && Number.isSafeInteger(result.generalSeconds) &&
            Number.isSafeInteger(result.actualSeconds);
        const facts = { employeeCode: kodikos, employeeId, week, sunday, scopeMonth: sunday.slice(0, 7),
            outside, amount: null, unit: 'seconds', status: settled ? 'TIME_SETTLED' : 'PENDING',
            actualSeconds: result.actualSeconds, generalSeconds: result.actualSeconds === null ? null : result.generalSeconds,
            missingDates: result.missingDates, reasons,
            provenance: { ...frozen?.provenance, cycles, frozenDays: Object.fromEntries(rows.map(row =>
                [dateKeyUtc(row.hmeromhnia), frozenEmploymentTimeDayProof(row)])) } };
        return { ...facts, settlementId: hashCanonical([identity, kodikos, week]), resultFingerprint: hashCanonical(facts) };
    }).sort((a, b) => a.settlementId.localeCompare(b.settlementId));
    const nextById = new Map(records.map(record => [record.settlementId, record]));
    if (previous.some(record => record.status === 'TIME_SETTLED' &&
        nextById.get(record.settlementId)?.resultFingerprint !== record.resultFingerprint)) {
        throw failure('EMPLOYMENT_TIME_SETTLEMENT_CONFLICT');
    }
    if (records.length && await scheduleModel.exists({ ...identity,
        hmeromhnia: mongoose.trusted({ $gte: new Date(first), $lt: new Date(addDays(sunday, 1)) }),
        'employment_time_result.timeSettlementReceipt.settlementId': mongoose.trusted({ $in: [...nextById.keys()] })
    }).session(session)) throw failure('EMPLOYMENT_TIME_SETTLEMENT_CONFLICT');
    if (hashCanonical(previous) === hashCanonical(records)) return;
    const written = await periodModel.updateOne(filter, { $set: { weekly_time_settlements: records } }, { session });
    if (written.matchedCount !== 1) throw failure('EMPLOYMENT_TIME_SETTLEMENT_CONFLICT');
}

// The receiving month's Sunday carries the time-only settlement receipt.
// The domain id is stable across retries and does not encode the caller.
async function settleEmploymentTimeWeek({ database, scheduleModel, periodModel, scope, employeeCode, week,
    calculationId, session, frozenRows, outside = new Set() }) {
    const connection = settlementConnection(database, scheduleModel, periodModel, scope, calculationId);
    assertTransaction(connection, session);
    const identity = database ? syntheticScope(scope, [employeeCode]) :
        { team: scope.team, company_kod: String(scope.company_kod), ypokatasthma: scope.ypokatasthma };
    const sunday = addDays(week, 6);
    const first = dateKeyUtc(scope.period_start);
    if (monday(week) !== week || sunday < first || sunday > dateKeyUtc(scope.period_end))
        throw failure('EMPLOYMENT_TIME_SETTLEMENT_PERIOD_MISMATCH');
    const crossing = week < first;
    if (!database && !crossing) throw failure('EMPLOYMENT_TIME_SETTLEMENT_PERIOD_MISMATCH');
    if (crossing && !Array.isArray(frozenRows)) throw failure('EMPLOYMENT_TIME_SETTLEMENT_MISSING_DAY');
    if (!await periodModel.exists({ ...identity, period_start: new Date(first),
        period_end: new Date(dateKeyUtc(scope.period_end)), status: 'OPEN',
        ...(!database && { active_calculation_id: calculationId }) }).session(session))
        throw failure('EMPLOYMENT_TIME_SETTLEMENT_REQUIRES_OPEN_PERIOD');
    const received = await scheduleModel.find({ ...identity, kodikos: employeeCode,
        hmeromhnia: mongoose.trusted({ $gte: new Date(crossing ? first : week), $lt: new Date(addDays(sunday, 1)) }) })
        .sort({ hmeromhnia: 1 }).session(session).lean();
    const days = Array.from({ length: 7 }, (_, index) => addDays(week, index));
    const frozenDates = days.filter(date => date < first && !outside.has(date));
    const liveDates = days.filter(date => date >= first && !outside.has(date));
    const rows = received.filter(row => !outside.has(dateKeyUtc(row.hmeromhnia)));
    const dates = new Set(rows.map(row => dateKeyUtc(row.hmeromhnia)));
    if (dates.size !== rows.length) throw failure('EMPLOYMENT_TIME_SETTLEMENT_DUPLICATE_DAY');
    if (!liveDates.length || rows.length !== liveDates.length || liveDates.some(date => !dates.has(date)))
        throw failure('EMPLOYMENT_TIME_SETTLEMENT_MISSING_DAY');
    const target = rows.find(row => dateKeyUtc(row.hmeromhnia) === liveDates.at(-1));
    if (target.is_locked || rows.some(isReceivedLoan)) throw failure('EMPLOYMENT_TIME_RESULT_WRITE_SCOPE_MISMATCH');
    const result = target.employment_time_result;
    const settlement = result?.weeklySettlement;
    if (settlement?.status !== 'DETERMINED' || settlement.targetMonth !== sunday.slice(0, 7) ||
        !Number.isSafeInteger(settlement.generalSeconds) || rows.some(row => {
            const day = row.employment_time_result;
            return day?.coverage !== 'CERTIFIED' || day.date !== dateKeyUtc(row.hmeromhnia) || day.weeklySettlement?.week !== week ||
                (!crossing && day.dependencies?.checksum !== result.dependencies?.checksum);
        }) || (!crossing && !result.dependencies?.checksum)) throw failure('EMPLOYMENT_TIME_SETTLEMENT_PENDING');
    if (crossing) assertFrozenWeekDays(frozenRows, frozenDates, settlement);
    const settlementId = hashCanonical([identity, employeeCode, week]);
    const proof = !database ? hashCanonical([settlement, [...outside].sort(), rows.map(({ employment_time_result: day }) => ({
        date: day.date, coverage: day.coverage, actualSeconds: day.actualSeconds,
        dayRole: day.dayRole, intervals: day.intervals
    }))]) : crossing ? hashCanonical(rows.map(({ employment_time_result }) => {
        const { asOf, dependencies, timeSettlementReceipt, ...day } = employment_time_result;
        return day;
    }).concat(outside.size ? [{ outside: [...outside].sort() }] : [])) : result.dependencies.checksum;
    const existing = result.timeSettlementReceipt;
    if (existing) {
        if (existing.settlementId !== settlementId || existing.resultFingerprint !== proof)
            throw failure('EMPLOYMENT_TIME_SETTLEMENT_CONFLICT');
        return { receipt: existing, idempotent: true };
    }
    const receipt = { settlementId, resultFingerprint: proof, status: 'TIME_SETTLED',
        scopeMonth: settlement.targetMonth, amount: null };
    const written = await scheduleModel.updateOne({ ...identity, _id: target._id, is_locked: mongoose.trusted({ $ne: true }),
        ...(crossing ? {} : { 'employment_time_result.dependencies.checksum': proof }),
        'employment_time_result.timeSettlementReceipt': mongoose.trusted({ $exists: false }) },
    { $set: { 'employment_time_result.timeSettlementReceipt': receipt } }, { session });
    if (written.matchedCount !== 1) throw failure('EMPLOYMENT_TIME_SETTLEMENT_CONFLICT');
    return { receipt, idempotent: false };
}


function buildIsolatedEmploymentTimeCorrectiveRecord({ baselineSnapshot, reconstructed }) {
    const original = new Map(baselineSnapshot.daily_results.map(row => [
        `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`, row.employment_time_result
    ]));
    const deltaRows = [];
    for (const row of reconstructed.correctedRows) {
        const key = `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;
        const before = original.get(key), after = row.employment_time_result;
        if (!after || hashCanonical(before ?? null) === hashCanonical(after)) continue;
        const seconds = value => Number.isSafeInteger(value?.actualSeconds) ? value.actualSeconds : null;
        const previous = seconds(before), current = seconds(after);
        deltaRows.push({ key, beforeSeconds: previous, afterSeconds: current,
            actualDeltaSeconds: previous === null || current === null ? null : current - previous });
    }
    const corrected_result = { daily_results: reconstructed.correctedRows, deviations: reconstructed.correctedDeviations,
        ...(reconstructed.correctedContext.weekly_settlements ?
            { weekly_settlements: reconstructed.correctedContext.weekly_settlements } : {}) };
    const corrective_delta = { schema_version: 'employment-time-corrective-delta:v1',
        rows: deltaRows, monetary_by_employee_and_type: [] };
    return {
        corrected_result,
        corrected_result_fingerprint: hashCanonical(corrected_result),
        corrected_context: { ...reconstructed.correctedContext, certification: 'SYNTHETIC_ONLY' },
        corrective_delta, corrective_delta_fingerprint: hashCanonical(corrective_delta),
        requires_new_submission: false, can_submit_correction: false
    };
}

module.exports = { prepareEmploymentTimePersistence, prepareEmploymentTimeBoundary, settleEmploymentTimeWeek,
    settleEmploymentTimeWithoutDailyRows, buildIsolatedEmploymentTimeCorrectiveRecord };
