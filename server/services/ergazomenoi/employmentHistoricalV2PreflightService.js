'use strict';

const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const PeriodControl = require('../../models/apasxoliseisPeriodControl');
const LifecycleAudit = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { addDays } = require('./employmentTimeIntervals');
const { isProtectedEmploymentTimeRow } = require('./employmentCalculationEvidenceService');
const { assertEmploymentTimeTestDatabase } = require('./employmentTimeIsolatedDatabase');
const { calculateHistoricalFingerprints, isHistoricalDependencyCurrent, isPastDeadline } =
    require('./apasxoliseisHistoricalPeriodReconstructionService');

const scopeAlias = 'c032cf9dd49d';
const periodStart = '2026-10-01';
const periodEnd = '2026-10-31';
const employeeCodes = Object.freeze(['0001', '0002', '0004', '0005', '0006', '0010', '0012', '0023', '0030', '0042']);
const auditFields = ['source_fingerprint', 'dependency_fingerprint', 'holiday_dependency_fingerprint', 'result_fingerprint'];
const authorizationTypes = ['HISTORICAL_RECONSTRUCTION_OPEN', 'HISTORICAL_RECONSTRUCTION_REASSESS'];
const calculationType = 'HISTORICAL_RECONSTRUCTION_CALCULATION';
const completionType = 'HISTORICAL_RECONSTRUCTION_COMPLETE';

function preflightError(code) {
    return Object.assign(new Error(code), { code, statusCode: 409 });
}

function approvedScope(input, database, models) {
    const { team, company_kod, ypokatasthma } = input;
    const alias = createHash('sha256').update(JSON.stringify([team, String(company_kod), ypokatasthma]))
        .digest('hex').slice(0, 12);
    if (database) assertEmploymentTimeTestDatabase(database, models);
    const authorized = database ? team?.startsWith('SYNTHETIC_') : alias === scopeAlias;
    if (!authorized || !mongoose.isValidObjectId(company_kod) || ypokatasthma !== '0000' ||
        dateKeyUtc(input.period_start) !== periodStart || dateKeyUtc(input.period_end) !== periodEnd) {
        throw preflightError('HISTORICAL_V2_SCOPE_NOT_APPROVED');
    }
    return { team, company_kod: String(company_kod), ypokatasthma,
        period_start: new Date(periodStart), period_end: new Date(periodEnd) };
}

function checkAuditChain(record, audit) {
    const [authorization] = audit.filter(event => authorizationTypes.includes(event.event_type));
    const [calculation] = audit.filter(event => event.event_type === calculationType);
    const [completion] = audit.filter(event => event.event_type === completionType);
    const occurred = event => new Date(event.occurred_at).getTime();
    const actor = event => String(event.actor_user_id || '');
    return audit.length === 3 && authorization && calculation && completion &&
        actor(authorization) && audit.every(event => actor(event) === actor(authorization) &&
            ['A', 'S', 'HR'].includes(event.actor_user_role)) &&
        occurred(authorization) <= occurred(calculation) && occurred(calculation) <= occurred(completion) &&
        occurred(completion) === new Date(record.historical_reconstruction_completed_at).getTime() &&
        Boolean(calculation.details?.calculation_id) &&
        authorization.details?.command_identity === record.last_historical_reconstruction_command_identity &&
        Boolean(authorization.details?.command_identity) &&
        auditFields.every(field => (completion.details?.[field] || '') === (record[`historical_${field}`] || '')) &&
        ['start', 'end'].every(edge => dateKeyUtc(completion.details?.[`dependency_window_${edge}`]) ===
            dateKeyUtc(record[`historical_dependency_window_${edge}`]));
}

// Read the audited baseline and current dependencies in the same snapshot.
// A successful preflight is evidence for an approval, never a write authorization.
async function readEmploymentHistoricalV2Preflight({ scope, session, database, now = new Date(),
    periodModel = PeriodControl, auditModel = LifecycleAudit, scheduleModel = ProdhlomenaOrariaModel,
    dependencyModels = {} }) {
    const connection = scheduleModel.db;
    const models = [periodModel, auditModel, scheduleModel, ...Object.values(dependencyModels)];
    const identity = approvedScope(scope, database, models);
    if (!session?.inTransaction() || session.client !== connection.getClient() || models.some(model => model.db !== connection))
        throw preflightError('HISTORICAL_V2_SNAPSHOT_REQUIRED');
    if (!isPastDeadline(identity.period_end, now)) throw preflightError('HISTORICAL_V2_PERIOD_NOT_OVERDUE');

    const control = await periodModel.findOne(identity).session(session).lean();
    if (control?.status !== 'OPEN' || control.frozen_snapshot_id || control.active_calculation_id ||
        control.historical_reconstruction_status !== 'COMPLETED' ||
        !control.last_historical_reconstruction_request_id || !control.historical_reconstruction_version) {
        throw preflightError('HISTORICAL_V2_COMPLETED_BASELINE_REQUIRED');
    }
    const version = control.historical_reconstruction_version;
    const audit = await auditModel.find({ ...identity, reference_id: control.last_historical_reconstruction_request_id,
        event_type: mongoose.trusted({ $in: [...authorizationTypes, calculationType, completionType] }),
        'details.reconstruction_version': version }).session(session).lean();

    let rows = [];
    const fingerprints = await calculateHistoricalFingerprints({ scope: identity, session, models: dependencyModels,
        prodhlomenaModel: { find(filter) {
            return scheduleModel.find(filter).select('ergani_pipeline.cards_pending ergani_pipeline.employment_loan employment_loan_received');
        } },
        async measureRead(name, work) {
            const result = await work();
            if (name === 'fp_daily_reads') rows = result.flat();
            return result;
        } });
    const monthRows = rows.filter(row => dateKeyUtc(row.hmeromhnia) >= periodStart);
    const rowKeys = new Set(monthRows.map(row => `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`));
    const exactRoster = monthRows.length === 310 && rowKeys.size === 310 && employeeCodes.every(code => {
        for (let date = periodStart; date <= periodEnd; date = addDays(date, 1))
            if (!rowKeys.has(`${code}|${date}`)) return false;
        return true;
    });
    return {
        historicalVersion: version,
        periodVersion: control.version,
        successfulCalculationVersion: control.successful_calculation_version,
        completedAt: control.historical_reconstruction_completed_at,
        auditVerified: Boolean(checkAuditChain(control, audit)),
        sourceCurrent: Boolean(control.historical_source_fingerprint && control.historical_source_fingerprint === fingerprints.source_fingerprint),
        resultCurrent: Boolean(control.historical_result_fingerprint && control.historical_result_fingerprint === fingerprints.result_fingerprint),
        dependencyCurrent: isHistoricalDependencyCurrent(control, fingerprints),
        holidayCurrent: control.historical_holiday_dependency_fingerprint
            ? control.historical_holiday_dependency_fingerprint === fingerprints.holiday_dependency_fingerprint
            : null,
        roster: { exact: exactRoster, rows: monthRows.length, contextRows: rows.length - monthRows.length,
            receivedCardsRows: monthRows.filter(row => row.ergani_pipeline?.cards_pending === false).length,
            protectedRows: monthRows.filter(isProtectedEmploymentTimeRow).length }
    };
}

module.exports = { readEmploymentHistoricalV2Preflight, approvedScope, employeeCodes };
