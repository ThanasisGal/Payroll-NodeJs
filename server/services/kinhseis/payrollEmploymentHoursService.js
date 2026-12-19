'use strict';

const mongoose = require('mongoose');
const Period = require('../../models/apasxoliseisPeriodControl');
const Frozen = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const { dateKeyUtc, getMondaySundayWeekRange } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { hashCanonical, storedFrozenFingerprint } = require('../ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const { readFrozenPayrollEvidence } = require('../ergazomenoi/employmentFrozenSnapshotStorageService');
const { certifiedTime, projectFrozenLoanFacts } = require('../ergazomenoi/employmentLoanResultContract');
const { columns, contractExcessColumns } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');

const FIRST = '2026-11-01';
const hourFields = {
    workingHours: 'ores_ergasias_apologistika', actualWorkHours: 'ores_pragmatikhs_ergasias_apologistika',
    leaveHours: 'ores_adeias_pistomenes_apologistika', absenceHours: 'ores_apoysias_apologistika',
    nightHours: 'ores_nyxtas_apologistika', holidayHours: 'ores_argion_prosayxhsh_apologistika',
    holidayCreditedHours: 'ores_argias_pistomenes_apologistika',
    holidayWorkHours: 'ores_argion_ergasia_apologistika', sixthDayHours: 'sixth_day_hours',
    seventhDayHours: 'seventh_day_hours', prosthetiErgasiaHours: 'ores_prostheths_ergasias_apologistika'
};
const groups = {
    yperergasiaHours: 'overwork', nomimiYperoriaHours: 'general',
    specialYperoriaHours: 'special', paranomiYperoriaHours: 'illegal'
};
const numeric = value => Number.isFinite(value) && value >= 0 ? value : null;
const date = row => dateKeyUtc(row.hmeromhnia);
const overlaps = (control, row) => row.ypokatasthma === control.ypokatasthma &&
    date(row) >= dateKeyUtc(control.period_start) && date(row) <= dateKeyUtc(control.period_end);

function invalid() {
    return Object.assign(new Error('Δεν επαληθεύτηκε το πιστοποιημένο αποτέλεσμα ωρών της Μισθοδοσίας.'),
        { code: 'PAYROLL_EMPLOYMENT_EVIDENCE_INVALID', statusCode: 409 });
}

function certifiedPayrollFields(row, frozen = false) {
    if (!row || date(row) < FIRST) return null;
    if (isReceivedLoan(row)) return row;
    if (!frozen && (row.ergani_pipeline?.cards_pending !== false ||
        row.ergani_pipeline?.calculation_pending !== false)) return null;
    if (!frozen && row.employment_time_result == null) return null;
    const time = certifiedTime(row);
    if (!time) throw invalid();
    const facts = projectFrozenLoanFacts(row, null, null, frozen, time);
    if (Object.hasOwn(row, 'ores_adeias_pistomenes_apologistika')) {
        facts.ores_adeias_pistomenes_apologistika = row.ores_adeias_pistomenes_apologistika;
    }
    facts.ores_apoysias_apologistika = time.absence === null ? null : time.absence / 3600;
    return facts;
}

function dailyPayrollHours(fields) {
    const exact = Object.fromEntries(columns.map(({ field }) => [field, numeric(fields[field])]));
    const grouped = Object.fromEntries(Object.entries(groups).map(([field, kind]) => {
        const values = columns.filter(column => column.kind === kind).map(column => exact[column.field]);
        return [field, values.includes(null) ? null : values.reduce((total, hours) => total + hours, 0)];
    }));
    return { ...Object.fromEntries(Object.entries(hourFields).map(([key, field]) => [key, numeric(fields[field])])),
        ...exact, ...grouped, ...Object.fromEntries(contractExcessColumns.filter(({ field }) => Object.hasOwn(fields, field))
            .map(({ field }) => [field, numeric(fields[field])])) };
}

async function resolvePayrollEvidence({ team, company_kod, ypokatasthma, kodikos, from, through, rows = [] }) {
    const start = dateKeyUtc(from);
    const end = dateKeyUtc(through);
    if (!end || end < FIRST) return { rows, settlements: [], projected: new Map(), frozenScopes: [] };
    const controls = await Period.find({ team, company_kod, ...(ypokatasthma && { ypokatasthma }),
        period_start: mongoose.trusted({ $lte: new Date(end) }),
        period_end: mongoose.trusted({ $gte: new Date(start > FIRST ? start : FIRST) }) }).lean();
    const finalized = controls.filter(control => control.status === 'FINALIZED');
    const frozenRows = [], frozenScopes = [], settlements = [];
    const ids = new Set();
    function addSettlement(record, control, nativeRow) {
        const week = getMondaySundayWeekRange(nativeRow ? date(nativeRow) : record.sunday);
        const sunday = week?.weekEndKey;
        if (!sunday || sunday < start || sunday > end || week.weekStartKey >= dateKeyUtc(control.period_start)) return;
        const { settlementId, resultFingerprint, ...facts } = record;
        const scope = { team, company_kod, ypokatasthma: control.ypokatasthma };
        if (settlementId !== hashCanonical([scope, kodikos, week.weekStartKey]) ||
            !/^[a-f0-9]{64}$/.test(resultFingerprint || '') || record.scopeMonth !== sunday.slice(0, 7) ||
            !Object.hasOwn(record, 'amount') || record.amount !== null ||
            (!nativeRow && resultFingerprint !== hashCanonical(facts)) || ids.has(settlementId)) throw invalid();
        ids.add(settlementId);
        settlements.push({ ...record, sunday, ypokatasthma: control.ypokatasthma,
            generalSeconds: nativeRow ? nativeRow.employment_time_result.weeklySettlement?.generalSeconds ?? null : record.generalSeconds });
    }
    for (const control of finalized) {
        const query = Frozen.findOne({ _id: control.frozen_snapshot_id, team, company_kod,
            ypokatasthma: control.ypokatasthma, period_start: control.period_start, period_end: control.period_end,
            frozen_snapshot_fingerprint: control.frozen_snapshot_fingerprint });
        query.mongooseOptions({ employmentFrozenEnvelopeOnly: true });
        const envelope = await query.lean();
        if (!envelope) {
            if (control.normal_result_certification) throw invalid();
            continue;
        }
        const certified = envelope.storage_manifest?.structure?.normal_result_certification ??
            envelope.frozen_snapshot?.normal_result_certification;
        if (!certified) continue;
        if (control.normal_result_certification &&
            hashCanonical(certified) !== hashCanonical(control.normal_result_certification)) throw invalid();
        const evidence = envelope.storage_manifest
            ? await readFrozenPayrollEvidence(Frozen.db, envelope, { from: start, through: end, kodikos })
            : envelope.frozen_snapshot;
        if (!envelope.storage_manifest && storedFrozenFingerprint(evidence) !== envelope.frozen_snapshot_fingerprint) throw invalid();
        frozenScopes.push(control);
        for (const row of evidence.daily_results) {
            if (String(row.kodikos) !== String(kodikos) || date(row) < start || date(row) > end) continue;
            if (!overlaps(control, row)) throw invalid();
            frozenRows.push(row);
            const receipt = !isReceivedLoan(row) && row.employment_time_result?.timeSettlementReceipt;
            if (receipt?.status === 'TIME_SETTLED') addSettlement(receipt, control, row);
        }
        for (const record of evidence.weekly_time_settlements || []) {
            if (record.employeeCode === kodikos && record.status === 'TIME_SETTLED') addSettlement(record, control);
        }
    }
    for (const control of controls.filter(candidate => candidate.status !== 'FINALIZED')) {
        const scopeRows = rows.filter(row => overlaps(control, row));
        if (scopeRows.some(isReceivedLoan)) {
            const { period_start, period_end } = control;
            await require('../ergazomenoi/employmentLoanTransferService').loadMonthlyLoanCoverage({
                connection: Period.db, scope: { team, company_kod, ypokatasthma: control.ypokatasthma,
                    period_start, period_end }, employeeCodes: [kodikos]
            });
        }
    }
    const selected = rows.filter(row => !frozenScopes.some(control => overlaps(control, row))).concat(frozenRows);
    const projected = new Map();
    const days = new Map();
    const frozenSet = new Set(frozenRows);
    for (const row of selected) {
        const control = controls.find(candidate => overlaps(candidate, row));
        const active = control && control.status !== 'FINALIZED' && !control.historical_reconstruction_status &&
            !control.active_calculation_id && control.successful_calculation_version > 0;
        const value = frozenSet.has(row) || active || isReceivedLoan(row)
            ? certifiedPayrollFields(row, frozenSet.has(row)) : null;
        const key = [row.ypokatasthma, date(row)].join('|');
        if (days.has(key) && (value || days.get(key))) throw invalid();
        days.set(key, value);
        if (value) projected.set(row, value);
    }
    return { rows: selected, settlements, projected, frozenScopes };
}

const totalsFields = {
    total_ores_ergasias: hourFields.workingHours, total_ores_ergasias_apologistika: hourFields.workingHours,
    total_ores_ergasias_prodhlomenes: 'ores_ergasias', total_ores_pragmatikhs_ergasias: hourFields.actualWorkHours,
    total_ores_adeias_pistomenes: hourFields.leaveHours, total_ores_apoysias: hourFields.absenceHours,
    total_ores_nyxtas: hourFields.nightHours, total_ores_argion: hourFields.holidayHours,
    total_ores_argias_pistomenes: hourFields.holidayCreditedHours,
    total_ores_argion_ergasia: hourFields.holidayWorkHours, total_ores_prostheths_ergasias: hourFields.prosthetiErgasiaHours,
    total_sixth_day_hours: hourFields.sixthDayHours, total_seventh_day_hours: hourFields.seventhDayHours,
    ...Object.fromEntries(columns.map(({ field }) => ['total_' + field.replace(/_apologistika$/, '')
        .replace('nominhs', 'nomimhs'), field]))
};

function buildPayrollHourTotals({ rows, projected, settlements }) {
    const totals = Object.fromEntries(Object.entries(totalsFields).map(([total, field]) => {
        const values = rows.map(row => projected.has(row) ? numeric(projected.get(row)[field]) : numeric(row[field]) ?? 0);
        return [total, values.includes(null) ? null : values.reduce((sum, value) => sum + value, 0)];
    }));
    const applicable = rows.filter(row => date(row) >= FIRST).map(row => projected.get(row) ?? row);
    for (const { field } of contractExcessColumns) {
        if (!applicable.some(row => Object.hasOwn(row, field))) continue;
        const values = applicable.map(row => numeric(row[field]));
        totals['total_' + field.replace(/_apologistika$/, '')] = values.includes(null) ? null
            : values.reduce((sum, value) => sum + Math.round(value * 3600), 0) / 3600;
    }
    const countNotAN_ME = rows.filter(row => row.kathgoria_ergasias_apologistika != null &&
        !['ΑΝ', 'ΜΕ'].includes(row.kathgoria_ergasias_apologistika)).length;
    return { ...totals, countNotAN_ME, ...(settlements.length && { weeklyTimeSettlements: settlements }) };
}

module.exports = { FIRST, dailyPayrollHours, resolvePayrollEvidence, buildPayrollHourTotals };
