'use strict';

const crypto = require('crypto');
const { canonicalize, hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { startOfWeekMondayUtc, addDaysUtc, dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { deriveDeferredWeekScope, isDeferredWeekPending } = require('./apasxoliseisEmploymentPeriodScopeService');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');

function fail(code, message) { const error = new Error(message); error.code = code; error.statusCode = 409; throw error; }
function patchHistoricalCardFacts(row, command) {
    if (command.type === 'RECALCULATE_DERIVED_RESULTS') return { ...row };
    const patched = { ...row };
    for (let index = 0; index < 3; index += 1) { const suffix = String(index + 1).padStart(2, '0');
        const interval = command.intervals[index];
        patched[`cards_apo_ora_${suffix}`] = interval?.start || '';
        patched[`cards_eos_ora_${suffix}`] = interval?.end || '';
    }
    return patched;
}
function deviationWeekKey(row = {}) { return `${String(row.kodikos || '')}|${dateKeyUtc(row.week_apo || row.weekStart)}`; }

function recalculateFrozenCorrectiveWeeks({ baselineSnapshot, commands, runAuthoritativeWeek, runAuthoritativeDailySlice }) {
    if (!['employment-period-frozen:v2', 'employment-period-frozen:v3'].includes(
        baselineSnapshot?.snapshot_schema_version) ||
        !Array.isArray(baselineSnapshot?.weekly_calculation_context?.rows)) fail(
        'CORRECTIVE_FROZEN_WEEKLY_CONTEXT_UNSUPPORTED',
        'Το παγωμένο αποτέλεσμα δεν διαθέτει τα απαιτούμενα ιστορικά στοιχεία για ασφαλή εβδομαδιαίο επανυπολογισμό.');
    if (typeof runAuthoritativeWeek !== 'function') throw new TypeError('Authoritative weekly calculation adapter is required.');
    const contextRows = baselineSnapshot.weekly_calculation_context.rows.map((row) => canonicalize(row));
    const outputByKey = new Map((baselineSnapshot.daily_results || []).map((row) =>
        [`${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`, canonicalize(row)]));
    const affected = new Map();
    for (const command of commands) { const weekStart = dateKeyUtc(startOfWeekMondayUtc(command.date));
        const key = `${command.employee_kodikos}|${weekStart}`;
        if (!affected.has(key)) affected.set(key, []); affected.get(key).push(command); }
    // Selecting only earlier dates must not present an unsettled period as complete.
    if (commands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS')) {
        const trailingStart = dateKeyUtc(startOfWeekMondayUtc(baselineSnapshot.scope?.period_end));
        for (const employee of new Set(commands.map(command => command.employee_kodikos))) {
            const key = `${employee}|${trailingStart}`;
            const hasPeriodRows = (baselineSnapshot.daily_results || []).some(row =>
                !isReceivedLoan(row) && String(row.kodikos) === employee && dateKeyUtc(row.hmeromhnia) >= trailingStart);
            const dates = contextRows.filter(row => String(row.kodikos) === employee &&
                dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia)) === trailingStart).map(row => dateKeyUtc(row.hmeromhnia));
            if (hasPeriodRows && !affected.has(key) && (typeof runAuthoritativeDailySlice === 'function' ||
                dates.length !== 7 || new Set(dates).size !== 7)) affected.set(key, []);
        }
    }
    const affectedDeviationKeys = new Set(); const correctedDeviations = []; const contexts = [];
    const pendingWeeks = []; const weeklySettlements = [];
    for (const [key, weekCommands] of affected) { const separator = key.lastIndexOf('|');
        const employee = key.slice(0, separator); const weekStart = key.slice(separator + 1);
        const weekDates = new Set(Array.from({ length: 7 }, (_, index) => dateKeyUtc(addDaysUtc(weekStart, index))));
        const commandByDate = new Map(weekCommands.map((command) => [command.date, command]));
        const frozenWeek = contextRows.filter((row) => String(row.kodikos) === employee && weekDates.has(dateKeyUtc(row.hmeromhnia)))
            .sort((a, b) => dateKeyUtc(a.hmeromhnia).localeCompare(dateKeyUtc(b.hmeromhnia)));
        const presentDates = frozenWeek.map(row => dateKeyUtc(row.hmeromhnia));
        const missingDates = [...weekDates].filter(date => !presentDates.includes(date));
        const duplicateDates = [...new Set(presentDates.filter((date, index) => presentDates.indexOf(date) !== index))];
        const monthlyBoundary = deriveDeferredWeekScope({ scope: { ...baselineSnapshot.scope,
            week_start: weekStart, week_end: dateKeyUtc(addDaysUtc(weekStart, 6)) }, periodScope: baselineSnapshot.scope });
        if (typeof runAuthoritativeDailySlice === 'function' && !duplicateDates.length &&
            isDeferredWeekPending({ boundary: monthlyBoundary }) &&
            missingDates.every(date => date > monthlyBoundary.period_end)) {
            const slice = frozenWeek.filter(row => dateKeyUtc(row.hmeromhnia) <= monthlyBoundary.period_end);
            if (weekCommands.some(command => command.type !== 'RECALCULATE_DERIVED_RESULTS' &&
                slice.some(row => dateKeyUtc(row.hmeromhnia) === command.date && row.is_locked === true)))
                fail('CORRECTIVE_ROW_MANUALLY_LOCKED', 'Η χειροκίνητα κλειδωμένη εγγραφή δεν μπορεί να διορθωθεί.');
            const patched = slice.map(row => commandByDate.has(dateKeyUtc(row.hmeromhnia))
                ? patchHistoricalCardFacts(row, commandByDate.get(dateKeyUtc(row.hmeromhnia))) : row);
            const dailyPlan = runAuthoritativeDailySlice({ employeeKodikos: employee, weekStart,
                frozenRows: patched, baselineSnapshot,
                derivedOnly: weekCommands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS') });
            const sliceDates = new Set(slice.map(row => dateKeyUtc(row.hmeromhnia)));
            if (!Array.isArray(dailyPlan?.correctedRows) || dailyPlan.correctedRows.length !== slice.length ||
                new Set(dailyPlan.correctedRows.map(row => dateKeyUtc(row.hmeromhnia))).size !== slice.length ||
                dailyPlan.correctedRows.some(row => String(row.kodikos) !== employee || !sliceDates.has(dateKeyUtc(row.hmeromhnia))))
                fail('CORRECTIVE_AUTHORITATIVE_WEEK_INVALID', 'Ο ημερήσιος διορθωτικός υπολογισμός επέστρεψε ασύμβατες ημέρες.');
            for (const row of dailyPlan.correctedRows) {
                const rowKey = `${employee}|${dateKeyUtc(row.hmeromhnia)}`;
                if (outputByKey.has(rowKey)) outputByKey.set(rowKey, canonicalize(row));
            }
            const identity = canonicalize({ team: baselineSnapshot.scope.team, company_kod: baselineSnapshot.scope.company_kod,
                ypokatasthma: baselineSnapshot.scope.ypokatasthma, employee_kodikos: employee,
                week_start: weekStart, week_end: monthlyBoundary.week_end,
                source_period_start: dateKeyUtc(baselineSnapshot.scope.period_start),
                target_period_start: dateKeyUtc(addDaysUtc(monthlyBoundary.period_end, 1)) });
            weeklySettlements.push({ ...identity, settlement_id: crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
                status: 'PENDING', amount: null, source_dates: [...sliceDates],
                daily_result_fingerprint: crypto.createHash('sha256').update(JSON.stringify(canonicalize(dailyPlan.correctedRows))).digest('hex') });
            contexts.push({ employee_kodikos: employee, week_start: weekStart, calculation_scope: 'MONTHLY_DAILY_ONLY',
                diagnostics: dailyPlan.diagnostics || [] });
            continue;
        }
        if (missingDates.length || duplicateDates.length) {
            const boundary = deriveDeferredWeekScope({ scope: { ...baselineSnapshot.scope,
                week_start: weekStart, week_end: dateKeyUtc(addDaysUtc(weekStart, 6)) },
                periodScope: baselineSnapshot.scope });
            // Only the existing next-period handoff may remain pending. No row is
            // invented or recalculated without its complete historical week.
            if (!duplicateDates.length && isDeferredWeekPending({ boundary }) &&
                missingDates.every(date => date > boundary.period_end) &&
                commands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS')) {
                pendingWeeks.push({ employee_kodikos: employee, week_start: weekStart,
                    week_end: boundary.week_end, status: boundary.status,
                    missing_dates: missingDates, unchanged_dates: presentDates,
                    settlement_period_start: dateKeyUtc(addDaysUtc(boundary.period_end, 1)) });
                continue;
            }
            fail('CORRECTIVE_FROZEN_WEEK_INCOMPLETE',
                `Ο διορθωτικός υπολογισμός του εργαζομένου ${employee} σταμάτησε: ` +
                `η φυσική εβδομάδα ${weekStart} έως ${dateKeyUtc(addDaysUtc(weekStart, 6))} δεν έχει επτά μοναδικές ημέρες. ` +
                `Ελλείπουσες ημερομηνίες: ${missingDates.join(', ') || 'καμία'}. ` +
                `Διπλοεγγραφές: ${duplicateDates.join(', ') || 'καμία'}. ` +
                '1. Ζητήστε έλεγχο των τεκμηριωμένων ιστορικών στοιχείων για τις συγκεκριμένες ημέρες. ' +
                '2. Εκτελέστε νέα προεπισκόπηση μετά την επίλυση ή επιλέξτε μόνο πλήρεις εβδομάδες για περιορισμένο έλεγχο. ' +
                'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CORRECTIVE_FROZEN_WEEK_INCOMPLETE.');
        }
        if (weekCommands.some((command) => command.type !== 'RECALCULATE_DERIVED_RESULTS' && frozenWeek.some((row) =>
            dateKeyUtc(row.hmeromhnia) === command.date && row.is_locked === true))) fail(
            'CORRECTIVE_ROW_MANUALLY_LOCKED', 'Η χειροκίνητα κλειδωμένη εγγραφή δεν μπορεί να διορθωθεί.');
        const rawPatchedWeek = frozenWeek.map((row) => commandByDate.has(dateKeyUtc(row.hmeromhnia)) ?
            patchHistoricalCardFacts(row, commandByDate.get(dateKeyUtc(row.hmeromhnia))) : { ...row });
        const planned = runAuthoritativeWeek({ employeeKodikos: employee, weekStart,
            frozenRows: rawPatchedWeek, baselineSnapshot,
            derivedOnly: weekCommands.every(command => command.type === 'RECALCULATE_DERIVED_RESULTS') });
        if (!Array.isArray(planned?.correctedRows) || planned.correctedRows.length !== 7 ||
            new Set(planned.correctedRows.map(row => dateKeyUtc(row.hmeromhnia))).size !== 7 ||
            planned.correctedRows.some(row => String(row.kodikos) !== employee || !weekDates.has(dateKeyUtc(row.hmeromhnia)))) {
            fail('CORRECTIVE_AUTHORITATIVE_WEEK_INVALID', 'Ο authoritative εβδομαδιαίος υπολογισμός δεν επέστρεψε πλήρη εβδομάδα.');
        }
        for (const row of planned.correctedRows) { const rowKey = `${employee}|${dateKeyUtc(row.hmeromhnia)}`;
            if (outputByKey.has(rowKey)) outputByKey.set(rowKey, canonicalize(row)); }
        affectedDeviationKeys.add(`${employee}|${weekStart}`);
        correctedDeviations.push(...(planned.deviations || []).map(canonicalize));
        contexts.push(canonicalize({ employee_kodikos: employee, week_start: weekStart,
            canonical: planned.canonical || null, diagnostics: planned.diagnostics || [] }));
    }
    const deviations = [...(baselineSnapshot.deviations || []).filter((row) =>
        !affectedDeviationKeys.has(deviationWeekKey(row))), ...correctedDeviations]
        .map(canonicalize).sort((a, b) => deviationWeekKey(a).localeCompare(deviationWeekKey(b)));
    const correctedRows = [...outputByKey.values()].sort((a, b) =>
        `${a.kodikos}|${dateKeyUtc(a.hmeromhnia)}`.localeCompare(`${b.kodikos}|${dateKeyUtc(b.hmeromhnia)}`));
    const correctedContext = canonicalize({ context_schema_version: 'employment-corrective-weekly:v3',
        authoritative_source: 'SHARED_NORMAL_DAILY_ADAPTER_AND_WEEKLY_POST_CHECK_PLAN',
        calculation_version: baselineSnapshot.source_calculation_version, affected_weeks: contexts,
        ...(pendingWeeks.length ? { result_status: 'PARTIAL', pending_weeks: pendingWeeks } : {}),
        ...(weeklySettlements.length ? { result_status: pendingWeeks.length ? 'PARTIAL' : 'MONTHLY_COMPLETE',
            weekly_settlements: weeklySettlements } : {}),
        corrected_deviations: deviations });
    return Object.freeze({ correctedRows, correctedDeviations: deviations, correctedContext,
        resultFingerprint: hashCanonical({ correctedRows, deviations, correctedContext }) });
}

module.exports = { patchHistoricalCardFacts, recalculateFrozenCorrectiveWeeks };
