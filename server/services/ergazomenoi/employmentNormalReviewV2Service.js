'use strict';

const mongoose = require('mongoose');
const { ProdhlomenaOrariaModel, CompaniesModel } = {
    ...require('../../models/ergazomenoi'), ...require('../../models/companies')
};
const { withoutReceivedLoans, isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { addDays, monday } = require('./employmentTimeIntervals');
const { loadEmploymentTimeEvidence } = require('./employmentTimeEvidenceReadService');
const { buildEmploymentTimeResults } = require('./employmentCalculationEvidenceService');
const { projectEmploymentTimeResult } = require('./employmentTimeResultProjection');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { buildPayableResult, remainingAbsenceMinutes } =
    require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const { read } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { loadManualAccountingRowIds } = require('./employmentFlexibleAccountingService');
const { ProdhlomenaOrariaAuditModel } = require('../../models/ergazomenoi');

function normalReviewV2(scope, state) {
    return process.env.PAYROLL_NORMAL_EMPLOYMENT_V2_ENABLED === 'true' && state?.effective_mode === 'NORMAL' &&
        dateKeyUtc(scope?.period_start) >= '2026-11-01';
}

function storedReviewV2(row) {
    const evidence = read(row);
    return evidence?.intervals && evidence.result.date === dateKeyUtc(row.hmeromhnia) &&
        row.ergani_pipeline?.cards_pending === false && row.ergani_pipeline?.calculation_pending === false &&
        !isReceivedLoan(row) ? evidence : null;
}

function requireEvidence(condition) {
    if (!condition) throw Object.assign(new Error('Δεν επαληθεύτηκαν τα στοιχεία V2 της εβδομάδας. Η αλλαγή δεν αποθηκεύτηκε.'), {
        code: 'EMPLOYMENT_REVIEW_V2_REASSESSMENT_REQUIRED', statusCode: 409
    });
}

function normalStage3Evidence(rows, scope) {
    const first = dateKeyUtc(scope?.period_start);
    const last = dateKeyUtc(scope?.period_end);
    return hashCanonical(rows.filter(row => {
        const date = dateKeyUtc(row.hmeromhnia);
        return date >= first && date <= last;
    }).map(row => [dateKeyUtc(row.hmeromhnia), String(row._id), row.employment_time_result ?? null,
        row.ergani_pipeline?.cards_pending ?? null, row.ergani_pipeline?.calculation_pending ?? null,
        [1, 2, 3].map(slot => [row[`cards_apo_ora_0${slot}`] ?? '', row[`cards_eos_ora_0${slot}`] ?? ''])
    ]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])));
}

function hasCertifiedAttendance(row) {
    const stored = storedReviewV2(row);
    const date = dateKeyUtc(row.hmeromhnia);
    return stored?.result.coverage === 'CERTIFIED' && stored.actual !== null &&
        stored.intervals.every(span => span.workDate === date) &&
        stored.intervals.reduce((sum, span) => sum + span.seconds, 0) === stored.actual;
}

function prepareNormalStage3Reassessment({ scope, session, row, weekRows, loadFrozenContext }) {
    requireEvidence(session?.inTransaction() && !isReceivedLoan(row) &&
        storedReviewV2(row)?.actual === 0);
    const asOf = row.employment_time_result.asOf;
    requireEvidence(Number.isSafeInteger(asOf));
    const day = dateKeyUtc(row.hmeromhnia);
    const first = dateKeyUtc(scope.period_start);
    const last = dateKeyUtc(scope.period_end);
    requireEvidence(weekRows.every(item => {
        const date = dateKeyUtc(item.hmeromhnia);
        return date < first || date > last ||
            (hasCertifiedAttendance(item) && item.employment_time_result.asOf === asOf);
    }));
    return () => reassessNormalReviewWeek({ scope, session, employeeCode: row.kodikos,
        date: day, changedIds: [String(row._id)], loadFrozenContext });
}

// The approved writer calls this in its existing transaction. Reuse the
// certified attendance intervals and preserve locked and manual accounting.
async function reassessNormalReviewWeek({ scope, employeeCode, date, changedIds, session, loadFrozenContext,
    independentDaily = false }) {
    const model = ProdhlomenaOrariaModel;
    requireEvidence(session?.inTransaction() && session.client === model.db.getClient());
    const from = monday(dateKeyUtc(date));
    const sunday = addDays(from, 6);
    const first = dateKeyUtc(scope.period_start);
    const end = dateKeyUtc(scope.period_end);
    const deferred = sunday > end;
    requireEvidence(!deferred || independentDaily && from >= first);
    const through = deferred ? end : sunday;
    const start = from < first ? first : from;
    const identity = { team: scope.team, company_kod: String(scope.company_kod), ypokatasthma: scope.ypokatasthma,
        kodikos: employeeCode };
    const rows = await model.find({ ...identity, hmeromhnia: mongoose.trusted({
        $gte: new Date(start), $lt: new Date(addDays(through, 1))
    }) }).sort({ hmeromhnia: 1 }).session(session).lean();
    const frozenRows = from < first && loadFrozenContext ? (await loadFrozenContext({
        scope, rows, from: new Date(from), to: new Date(first), session, strictBoundary: true
    }))?.rows ?? [] : [];
    const dates = new Set([...frozenRows, ...rows].map(row => dateKeyUtc(row.hmeromhnia)));
    const expected = [];
    for (let day = from; day <= through; day = addDays(day, 1)) expected.push(day);
    requireEvidence(dates.size === expected.length && rows.length + frozenRows.length === expected.length &&
        expected.every(day => dates.has(day)));
    const changed = new Set(changedIds.map(String));
    requireEvidence(changed.size && [...changed].every(id => rows.some(row => String(row._id) === id)));
    const asOf = rows[0]?.employment_time_result?.asOf;
    requireEvidence(Number.isSafeInteger(asOf));
    const evidence = await loadEmploymentTimeEvidence({ scope, employeeCodes: [employeeCode], from, through, asOf,
        session, environment: process.env.ERGANI_ENV?.toLowerCase() });
    const batch = evidence.get(employeeCode);
    requireEvidence(batch && ![...batch.contextualByDate.values()].some(item => item.blocked));
    const companySettings = await CompaniesModel.findOne({ _id: scope.company_kod, team: scope.team })
        .select('apoysies_meionoyn_apodoxes').session(session).lean();
    const attendanceByDate = new Map();
    const entries = rows.map(row => {
        const id = String(row._id);
        const day = dateKeyUtc(row.hmeromhnia);
        const stored = storedReviewV2(row);
        requireEvidence(hasCertifiedAttendance(row));
        const target = changed.has(id);
        const source = batch.contextualByDate.get(day);
        requireEvidence(source?.source?.kind === 'OPEN' && String(source.row._id) === id);
        let role = stored.result.provenance?.input?.role || stored.result.dayRole;
        let recognizedSeconds = stored.result.recognizedSeconds, payableSeconds = stored.result.payableSeconds;
        if (target) {
            if (deferred) requireEvidence(stored.actual === 0 && !row.repo_apologistika &&
                (row.adeia_apologistika || row.astheneia_apologistika || row.apousia_apologistika || row.argia));
            if (row.repo_apologistika || row.adeia_apologistika || row.astheneia_apologistika ||
                row.apousia_apologistika || row.argia_apologistika || row.kathgoria_ergasias_apologistika === 'ΜΕ') {
                requireEvidence(stored.actual === 0);
                role = 'REST';
            } else if (stored.actual > 0) role = 'REGULAR';
            const payableRow = { ...row, is_locked: false };
            const minutes = stored.actual / 60;
            const payable = buildPayableResult(payableRow, { companySettings: companySettings || {},
                actualWorkMinutes: minutes, absenceMinutes: remainingAbsenceMinutes(payableRow, minutes) });
            if (Number.isSafeInteger(payable.recognizedWorkMinutes)) recognizedSeconds = payable.recognizedWorkMinutes * 60;
            if (Number.isSafeInteger(payable.payableMinutes)) payableSeconds = payable.payableMinutes * 60;
        }
        attendanceByDate.set(day, { ...stored.result.provenance?.input, reference: id, verified: true,
            coverage: 'CERTIFIED', intervals: stored.intervals, breaks: [], role,
            declaredSeconds: stored.result.declaredSeconds, recognizedSeconds, payableSeconds });
        return { row: { ...row, is_locked: false }, origin: 'OPEN', profile: source.profile,
            holidays: row.argia || row.argia_apologistika ? [day] : [] };
    });
    const results = buildEmploymentTimeResults({ entries, frozenRows, from, through, asOf,
        evidenceByEmployee: new Map([[employeeCode, { ...batch, attendanceByDate }]]) });
    const manual = await loadManualAccountingRowIds({ rows, scope, model: ProdhlomenaOrariaAuditModel, session });
    const projectionFields = /^(sixth_day_hours|seventh_day_hours|ores_(prostheths|yperergasias|nominhs|eidika_egkekrimenhs|paranomhs))/;
    for (const row of rows) {
        const id = String(row._id), old = row.employment_time_result, next = results.get(id);
        requireEvidence(next?.coverage === 'CERTIFIED' && next.actualSeconds === old.actualSeconds);
        if (deferred) requireEvidence(next.weeklySettlement?.status === 'PENDING' &&
            next.weeklySettlement.generalSeconds === null && next.weeklySettlement.targetMonth === sunday.slice(0, 7) &&
            next.weeklySettlement.missingDates.length > 0 && next.weeklySettlement.missingDates.every(day => day > end) &&
            hashCanonical(next.intervals) === hashCanonical(old.intervals));
        const changedTime = hashCanonical([old.weeklySettlement, old.intervals]) !==
            hashCanonical([next.weeklySettlement, next.intervals]);
        const target = changed.has(id);
        if (!changedTime && !target) continue;
        requireEvidence(!old.timeSettlementReceipt && (target || row.is_locked !== true && !manual.has(id)));
        requireEvidence(old.intervals.filter(span => span.submissionStatus === 'ALREADY_SUBMITTED' ||
            ['CONFIRMED_LEGAL', 'SPECIAL_APPROVAL', 'CONFIRMED_ILLEGAL'].includes(span.legalStatus)).every(span =>
            next.intervals.some(candidate => hashCanonical(candidate) === hashCanonical(span))));
        const result = { ...next, provenance: { ...old.provenance,
            ...(target && { reviewReassessed: true }) } };
        const beforeFields = projectEmploymentTimeResult(old), afterFields = projectEmploymentTimeResult(result);
        const update = Object.fromEntries(Object.keys(afterFields).filter(field => projectionFields.test(field) &&
            beforeFields[field] !== afterFields[field]).map(field => [field, afterFields[field]]));
        const written = await model.updateOne(withoutReceivedLoans({ ...identity, _id: row._id,
            is_locked: row.is_locked === true ? true : mongoose.trusted({ $ne: true }) }),
        { $set: { ...update, employment_time_result: result } }, { session });
        requireEvidence(written.matchedCount === 1);
    }
}

module.exports = { normalReviewV2, storedReviewV2, reassessNormalReviewWeek, normalStage3Evidence,
    prepareNormalStage3Reassessment };
