'use strict';
const mongoose = require('mongoose');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const profiles = require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const { projectStoredFrozenReview } = require('./apasxoliseisStoredReviewReadService');
const { DAILY_NUMBER_FIELDS } = require('./apasxoliseisEmploymentReviewReportService');
const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const { applyCardDerivedAbsenceMetrics } = require('./apasxoliseisStage1DailyClassificationBulkService');
const { analyzeWeeklySixthSeventhDay } = require('./apasxoliseisWeeklySixthSeventhDayPolicyService');
const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc } = require('../../utils/date/mondaySundayWeek');
const copy = value => JSON.parse(JSON.stringify(value));
const key = row => `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;

async function buildCorrectedFrozenPdf({ snapshot, scope, runAuthoritativeWeek, models = {}, from, to, kodikos = '' }) {
    const baseline = copy(snapshot); const issues = []; const analyses = new Map();
    const fields = DAILY_NUMBER_FIELDS.map(([field]) => field);
    const affected = baseline.daily_results.filter(row => numbers.historyPending(row));
    const codes = [...new Set(affected.map(row => String(row.kodikos)))];
    const employeeModel = models.employeeModel || ErgazomenoiModel;
    const historyModel = models.historyModel || IstorikoProslhpseonAllagonModel;
    const rowModel = models.rowModel || ProdhlomenaOrariaModel;
    const filter = { team: scope.team, company_kod: scope.company_kod, kodikos: mongoose.trusted({ $in: codes }) };
    const [employees, history, liveRows] = codes.length ? await Promise.all([
        employeeModel.find(require('../../utils/ergazomenoi/finalizedEmployeeFilter').finalizedEmployeeFilter(filter)).lean(),
        readOperationalHistory(historyModel.find(filter).lean()),
        rowModel.find({ ...filter, ypokatasthma: scope.ypokatasthma, hmeromhnia: mongoose.trusted({
            $gte: startOfWeekMondayUtc(scope.period_start), $lte: endOfWeekSundayUtc(scope.period_end) }) }).lean()
    ]) : [[], [], []];
    const borrowed = codes.length ? await profiles.preloadBorrowedEmploymentProfileContexts({ team: scope.team, employees, models }) : new Map();
    const allRows = new Map(liveRows.map(row => [key(row), copy(row)]));
    for (const row of [...(baseline.weekly_calculation_context?.rows || []), ...baseline.daily_results]) allRows.set(key(row), copy(row));
    const corrected = new Map();
    const groups = new Set(affected.map(row => `${row.kodikos}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`));
    for (const group of groups) {
        const [code, weekStart] = group.split('|');
        const weekEnd = dateKeyUtc(endOfWeekSundayUtc(weekStart));
        const originalWeek = [...allRows.values()].filter(row => String(row.kodikos) === code && dateKeyUtc(row.hmeromhnia) >= weekStart && dateKeyUtc(row.hmeromhnia) <= weekEnd).sort((a,b) => dateKeyUtc(a.hmeromhnia).localeCompare(dateKeyUtc(b.hmeromhnia)));
        try {
            if (originalWeek.length !== 7) throw new Error(`Λείπουν αποθηκευμένα στοιχεία πλήρους εβδομάδας ${weekStart}–${weekEnd}.`);
            const employee = employees.find(item => String(item.kodikos) === code);
            if (!employee) throw new Error('Δεν βρέθηκε ο εργαζόμενος για επαλήθευση των εγκεκριμένων ιστορικών όρων.');
            const employeeHistory = history.filter(row => String(row.kodikos) === code);
            const effectiveProfiles = {};
            const weekRows = originalWeek.map(row => {
                const profile = profiles.resolveEffectiveEmploymentProfileForReviewDate({ reviewDate: row.hmeromhnia,
                    normalEmployee: employee, normalHistory: employeeHistory, borrowedContext: borrowed.get(profiles.employeeKey(employee)) });
                if (profile.history_terms_unavailable || profile.resolution_blocked) throw new Error(`Δεν επαληθεύθηκαν οι ιστορικοί όροι της ${dateKeyUtc(row.hmeromhnia)}: ${profile.history_warning?.details?.coverageGaps?.map(item => item.reason).join(', ') || profile.resolution_reason || 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'}.`);
                effectiveProfiles[dateKeyUtc(row.hmeromhnia)] = profile;
                return { ...row, is_locked: false, history_terms_unavailable: false,
                    effective_profile_resolved: profile, compensation_breakdown_apologistika: undefined };
            });
            const workingSnapshot = { ...baseline, employees: [employee], weekly_calculation_context: {
                ...baseline.weekly_calculation_context, profile_history: employeeHistory } };
            const planned = runAuthoritativeWeek({ employeeKodikos: code, weekStart, frozenRows: weekRows, baselineSnapshot: workingSnapshot });
            if (planned.correctedRows?.length !== 7) throw new Error('Ο υπάρχων υπολογισμός δεν επέστρεψε πλήρη εβδομάδα.');
            analyses.set(group, analyzeWeeklySixthSeventhDay({ weekRows: planned.correctedRows,
                effectiveProfilesByDate: effectiveProfiles, effectiveProfile: effectiveProfiles[weekEnd],
                companySettings: baseline.policy_context?.company_settings || {} }));
            for (const row of planned.correctedRows) corrected.set(key(row), row);
        } catch (error) {
            for (const row of affected.filter(item => String(item.kodikos) === code && dateKeyUtc(startOfWeekMondayUtc(item.hmeromhnia)) === weekStart))
                for (const field of fields.filter(field => numbers.dailyNumber(row, field) === null))
                    issues.push({ employee: code, date: dateKeyUtc(row.hmeromhnia), field, reason: error.message });
        }
    }
    baseline.daily_results = baseline.daily_results.map(row => {
        const calculated = corrected.get(key(row)); const output = { ...row };
        if (calculated && numbers.historyPending(row)) {
            const absence = applyCardDerivedAbsenceMetrics(row, { ores_apoysias_apologistika: calculated.ores_apoysias_apologistika });
            for (const field of fields) if (numbers.dailyNumber(row, field) === null) {
                const value = numbers.numberOrNull(absence[field] ?? calculated[field]);
                if (value !== null) output[field] = value;
                else { output[field] = null; issues.push({ employee: row.kodikos, date: dateKeyUtc(row.hmeromhnia), field, reason: 'Ο υπάρχων υπολογισμός δεν επέστρεψε τεκμηριωμένη αριθμητική τιμή.' }); }
            }
            output.history_terms_unavailable = false;
            output.compensation_breakdown_apologistika = { ...row.compensation_breakdown_apologistika, history_terms_unavailable: false,
                unavailable_fields: fields.filter(field => numbers.numberOrNull(output[field]) === null) };
            output.effective_kathestos_apasxolhshs = calculated.effective_profile_resolved.kathestos_apasxolhshs;
            output.effective_typos_apasxolhshs = calculated.effective_profile_resolved.typos_apasxolhshs;
        } else if (!numbers.historyPending(row) && row.apousia_apologistika !== true && numbers.numberOrNull(row.ores_apoysias_apologistika) !== null) {
            const absence = applyCardDerivedAbsenceMetrics(row, { ores_apoysias_apologistika: row.ores_apoysias_apologistika });
            for (const field of ['hmeres_apoysias_apologistika', 'ores_apoysias_base_apologistika'])
                if (numbers.numberOrNull(row[field]) === null) output[field] = absence[field];
        }
        return output;
    });
    const projection = projectStoredFrozenReview({ snapshot: baseline, scope, from, to, kodikos });
    for (const [group, analysis] of analyses) {
        const lifecycle = projection.rows.__lifecycleByWeek.get(group);
        if (lifecycle) lifecycle.stages.stage4.final_weekly_analysis = analysis;
    }
    projection.rows.__pdfCorrection = { corrected: corrected.size > 0, issues,
        label: 'Διορθωμένη αναγνωστική προβολή PDF από εγκεκριμένο Ιστορικό. Το αρχικό οριστικοποιημένο αποτέλεσμα παραμένει ανέπαφο.' };
    return projection;
}
module.exports = { buildCorrectedFrozenPdf };
