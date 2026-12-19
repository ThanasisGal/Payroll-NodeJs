'use strict';

const mongoose = require('mongoose');
const { modelName } = require('../../models/apasxoliseisPeriodControl');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isProtectedEmploymentTimeRow, restrictHistoricalEmploymentTimeEvidence } = require('./employmentCalculationEvidenceService');
const { addDays, monday } = require('./employmentTimeIntervals');
const { isPastDeadline } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { approvedScope, employeeCodes } = require('./employmentHistoricalV2PreflightService');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');

const lockedKeys = new Set(['0005|2026-10-01', '0012|2026-10-01', '0012|2026-10-02',
    '0030|2026-10-02', '0012|2026-10-03', '0012|2026-10-04']);
const rowKey = row => `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;

function reject(code) {
    throw Object.assign(new Error(code), { code, statusCode: 409 });
}

async function prepareIsolatedEmploymentHistoricalV2({ employmentTime, accessScope, input, now, loadFrozenContext }) {
    const { database, model } = employmentTime;
    if (!database || typeof loadFrozenContext !== 'function' || input.calculation_mode === 'INTERIM')
        reject('HISTORICAL_V2_ISOLATED_MONTH_REQUIRED');
    const requestId = String(input.historical_reconstruction_request_id || '').trim();
    if (!requestId) reject('HISTORICAL_V2_AUTHORIZATION_REQUIRED');
    const connection = database.connection;
    const periodModel = connection.model(modelName);
    const scope = approvedScope({ team: accessScope.effectiveTeam, company_kod: accessScope.companyId,
        ypokatasthma: accessScope.ypokatasthma, period_start: accessScope.dateRange.startDate,
        period_end: accessScope.dateRange.endDate }, database, [model, periodModel]);
    if (!isPastDeadline(scope.period_end, now)) reject('HISTORICAL_V2_PERIOD_NOT_OVERDUE');
    const first = dateKeyUtc(scope.period_start);
    const last = dateKeyUtc(scope.period_end);
    const weekStart = monday(first);
    const { team, company_kod, ypokatasthma } = scope;
    const rowScope = { team, company_kod, ypokatasthma };

    async function readInputs(session, ownerId = '') {
        const owner = await periodModel.findOne(scope).session(session).lean();
        if (owner?.status !== 'OPEN' || owner.frozen_snapshot_id || (owner.active_calculation_id || '') !== ownerId ||
            owner.historical_reconstruction_status !== 'AUTHORIZED' ||
            owner.last_historical_reconstruction_request_id !== requestId ||
            owner.historical_reconstruction_pending_version !== Number(owner.historical_reconstruction_version || 0) + 1)
            reject('HISTORICAL_V2_AUTHORIZATION_REQUIRED');

        const rows = await model.find({ ...rowScope, hmeromhnia: mongoose.trusted({
            $gte: scope.period_start, $lt: new Date(addDays(last, 1)) }) })
            .sort({ kodikos: 1, hmeromhnia: 1, _id: 1 }).session(session).lean();
        const byDay = new Map(rows.map(row => [rowKey(row), row]));
        if (rows.length !== 310 || byDay.size !== 310) reject('HISTORICAL_V2_ROSTER_CHANGED');
        for (const code of employeeCodes) for (let date = first; date <= last; date = addDays(date, 1)) {
            const key = `${code}|${date}`;
            const row = byDay.get(key);
            if (!row || isProtectedEmploymentTimeRow(row) !== lockedKeys.has(key) ||
                (lockedKeys.has(key) && row.is_locked !== true)) reject('HISTORICAL_V2_ROSTER_CHANGED');
            if (row.ergani_pipeline?.cards_pending !== false) reject('HISTORICAL_V2_CARDS_NOT_CONFIRMED');
        }
        const frozen = await loadFrozenContext({ scope, rows, from: new Date(weekStart), to: scope.period_start, session });
        const keys = new Set();
        for (const row of frozen) {
            const date = dateKeyUtc(row.hmeromhnia);
            const key = rowKey(row);
            if (!employeeCodes.includes(String(row.kodikos)) || row.ypokatasthma !== ypokatasthma ||
                (row.team != null && row.team !== team) || (row.company_kod != null && String(row.company_kod) !== company_kod) ||
                !date || date < weekStart || date >= first || keys.has(key)) reject('HISTORICAL_V2_FROZEN_SCOPE_CHANGED');
            keys.add(key);
        }
        frozen.sort((a, b) => rowKey(a).localeCompare(rowKey(b)));
        const employees = await connection.collection('Ergazomenoi').find(rowScope, { session }).sort({ _id: 1 }).toArray();
        const history = await connection.collection('Istoriko_Proslhpseon_Allagon').find({ team, company_kod,
            kodikos: { $in: employeeCodes } }, { session }).sort({ _id: 1 }).toArray();
        const company = await connection.collection('Companies').findOne({ team, _id: new mongoose.Types.ObjectId(company_kod) }, { session });
        if (!company) reject('HISTORICAL_V2_SCOPE_NOT_APPROVED');
        const holidays = await connection.collection('Argies').find({ team, company_kod: company.kod,
            hmeromhnia: { $gte: new Date(weekStart), $lt: new Date(addDays(last, 1)) } }, { session }).sort({ _id: 1 }).toArray();
        const { employee_history_period_mutation_sequence, ...companyFacts } = company;
        return { rows, frozen, revision: hashCanonical([owner.version, owner.historical_reconstruction_pending_version,
            rows, frozen, employees, history, companyFacts, holidays]) };
    }

    const session = await connection.startSession();
    let before;
    try { before = await session.withTransaction(() => readInputs(session), { readConcern: { level: 'snapshot' } }); }
    finally { await session.endSession(); }

    return {
        assertScope(resolved) {
            if (resolved.team !== team || String(resolved.company_kod) !== company_kod || resolved.ypokatasthma !== ypokatasthma ||
                dateKeyUtc(resolved.period_start) !== first || dateKeyUtc(resolved.period_end) !== last)
                reject('HISTORICAL_V2_SCOPE_NOT_APPROVED');
            return resolved;
        },
        loadFrozenContext: () => before.frozen,
        async loadEvidenceBatch(args) {
            const supplied = await employmentTime.loadEvidenceBatch?.(args);
            return restrictHistoricalEmploymentTimeEvidence(supplied, employeeCodes, first, before.frozen);
        },
        async verifyWritePlan(ownership, operations, session) {
            if (!ownership.historical || ownership.historicalRequestId !== requestId)
                reject('HISTORICAL_V2_AUTHORIZATION_REQUIRED');
            await claimCompanyPeriodSerialization({ connection, scope, session });
            const current = await readInputs(session, ownership.calculationId);
            if (current.revision !== before.revision) reject('HISTORICAL_V2_INPUTS_CHANGED');
            const writable = new Map(current.rows.filter(row => !isProtectedEmploymentTimeRow(row))
                .map(row => [String(row._id), row]));
            if (operations.length !== writable.size) reject('HISTORICAL_V2_WRITE_PLAN_CHANGED');
            return operations.map(({ updateOne }) => {
                const { filter, update, upsert } = updateOne;
                const id = String(filter._id);
                const row = writable.get(id);
                if (!row || upsert !== false || filter.team !== team || String(filter.company_kod) !== company_kod ||
                    rowKey(filter) !== rowKey(row) || update.$set.employment_time_result?.date !== dateKeyUtc(row.hmeromhnia))
                    reject('HISTORICAL_V2_WRITE_PLAN_CHANGED');
                writable.delete(id);
                return { updateOne: { ...updateOne, filter: { ...filter, ...rowScope,
                    is_locked: mongoose.trusted({ $ne: true }) } } };
            });
        }
    };
}

module.exports = { prepareIsolatedEmploymentHistoricalV2 };
