'use strict';
const { normalizedAccountingRowUpdate } = require('./accountingIntervalValidationService');

const { resolvePayrollBreakIntervals } = require('../../utils/ergazomenoi/resolvePayrollBreakIntervals');
const { LEGACY_FALLBACK_ASSUMED, buildLegacyFallbackCompensation } = require('./apasxoliseisLegacyHistoryCompatibilityService');

const { FIELD: TIME_SHIFT_FIELD, approvedTimeShiftUpdate } = require('./apasxoliseisApprovedTimeShiftService');
const { FLAG, approvedHourlyLeaveUpdate } = require('./apasxoliseisApprovedHourlyLeaveService');
const { FIELD: companyToleranceField, validValue: validCompanyTolerance } = require('./correctiveHistoricalPolicyService');
const { resolveFlexibleAccounting } = require('./employmentFlexibleAccountingService');

const {
    buildAutoAttendanceReset,
    resolveSafeStartOnlyOrphan
} = require('./apasxoliseisAttendanceDerivedScheduleService');
const {
    resolveNoCardsDisplayStatus
} = require('./apasxoliseisWeeklyRepoTransferAuthoritativeContextService');

function assertOperations(operations, names) {
    for (const name of names) if (typeof operations?.[name] !== 'function') {
        throw new TypeError(`Missing authoritative daily operation: ${name}`);
    }
}

const PRELIMINARY_OPERATIONS = Object.freeze([
    'normalizeZeroLengthCardPairs', 'resolveCardPairVerification', 'buildPartialVerifiedCardUpdate',
    'checkBrokenProgramVsBrokenCards', 'checkEarlyOrLateCard', 'checkContinuousVsBrokenCards',
    'checkBrokenProgramVsContinuousCards', 'checkNoDeclaredScheduleCards'
]);
const DAILY_OPERATIONS = Object.freeze([...PRELIMINARY_OPERATIONS, 'checkNightHours',
    'checkSundayHolidayHours', 'checkRepoAdeiaAstheneiaApologistika', 'checkOresApoysias',
    'calculateAdditionalAndOverworkForDay', 'sanitizeAppliedRepoTransferUpdate']);

function withRecordedDailyType(row, employee) {
    const type = String(row.kathestos_apasxolhshs_hmeras ?? '');
    if (employee?.legacy_fallback_status !== LEGACY_FALLBACK_ASSUMED || !['0', '1', '2'].includes(type))
        return employee;
    const assumed = { ...employee.assumed_work_terms };
    delete assumed.kathestos_apasxolhshs;
    delete assumed.typos_apasxolhshs;
    return { ...employee, kathestos_apasxolhshs: type, typos_apasxolhshs: type, assumed_work_terms: assumed };
}

function buildEmploymentDailyPreliminaryUpdate({ row, effectiveEmployee, argiesDateSet,
    proorhProseleyshMinutes = 0, proorhApoxorhshMinutes = 0, approvedHourlyLeave = null, approvedTimeShift = null, operations, employmentTimeResult }) {
    if (employmentTimeResult) {
        const { isProtectedEmploymentTimeRow } = require('./employmentCalculationEvidenceService');
        return Object.freeze({ calculationRow: row, workingRow: row, update: {},
            unresolved: employmentTimeResult.coverage === 'UNKNOWN', employmentTimeResult,
            ...(isProtectedEmploymentTimeRow(row) ? { manualOwnership: 'LOCKED_HR_ROW' } : {}) });
    }
    effectiveEmployee = withRecordedDailyType(row, effectiveEmployee);
    if (effectiveEmployee?.history_terms_unavailable === true &&
        effectiveEmployee.legacy_fallback_status !== LEGACY_FALLBACK_ASSUMED) return {
        calculationRow: row, workingRow: row, update: {}, unresolved: true,
        history_terms_unavailable: true
    };
    assertOperations(operations, PRELIMINARY_OPERATIONS);
    if (row[FLAG] === true && row.is_locked !== true && !approvedHourlyLeave) {
        throw Object.assign(new Error('Απαιτούνται τα ιστορικά στοιχεία της εγκεκριμένης ωροάδειας για επανυπολογισμό.'), {
            code: 'APPROVED_HOURLY_LEAVE_CONTEXT_REQUIRED', statusCode: 409
        });
    }
    if (row[TIME_SHIFT_FIELD] && row.is_locked !== true && !approvedTimeShift) {
        throw Object.assign(new Error('Απαιτούνται τα ιστορικά στοιχεία της εγκεκριμένης αναπλήρωσης.'), {
            code: 'APPROVED_TIME_SHIFT_CONTEXT_REQUIRED', statusCode: 409
        });
    }
    const calculationRow = operations.normalizeZeroLengthCardPairs(row);
    const approvedOrphan = require('./apasxoliseisOrphanCardResolutionService').isApprovedOrphanResolution(calculationRow);
    const context = { rec: calculationRow, ergazomenos: effectiveEmployee, argiesDateSet,
        proorhProseleyshMinutes, proorhApoxorhshMinutes,
        evelikthProselefshMinutes: parseInt(effectiveEmployee?.evelikth_proselefsh || 0, 10) || 0 };
    if (calculationRow.is_locked === true || (approvedHourlyLeave?.arrangementEffective && approvedHourlyLeave.protected) ||
        (approvedTimeShift?.arrangementEffective && approvedTimeShift.protected)) {
        return Object.freeze({ calculationRow, update: {}, unresolved: false,
            rawCardEvidenceUnresolved: false, safeOrphan: null, manualOwnership: 'LOCKED_HR_ROW',
            context, workingRow: calculationRow });
    }
    const update = approvedOrphan ? Object.fromEntries(['apologistiko_biblio',
        ...['01','02','03'].flatMap(pair => [`apo_ora_${pair}_apologistika`,`eos_ora_${pair}_apologistika`])]
        .map(field => [field,field === 'apologistiko_biblio' ? true : calculationRow[field] || ''])) : buildAutoAttendanceReset();
    const verification = operations.resolveCardPairVerification(calculationRow);
    const safeOrphan = !approvedOrphan && verification.hasUnresolvedCardEvidence
        ? resolveSafeStartOnlyOrphan(calculationRow, {
              flexibleArrivalMinutes: context.evelikthProselefshMinutes
          })
        : null;
    const unresolved = verification.hasUnresolvedCardEvidence && !safeOrphan && !approvedOrphan;
    if (safeOrphan) {
        const [hour, minute] = safeOrphan.start.split(':').map(Number);
        const start = hour * 60 + minute;
        const minuteFacts = require('../../utils/ergazomenoi/baseWorkMinuteFacts').resolveBaseWorkMinuteFacts({
            row: calculationRow, effectiveEmployee,
            workIntervals: [{ start, end: start + safeOrphan.durationMinutes }],
            toleranceMinutes: proorhApoxorhshMinutes });
        Object.assign(update, {
            apologistiko_biblio: safeOrphan.requiresBook,
            kathgoria_ergasias_apologistika: 'ΕΡΓ',
            apo_ora_01_apologistika: safeOrphan.start,
            eos_ora_01_apologistika: safeOrphan.end,
            apo_ora_02_apologistika: '', eos_ora_02_apologistika: '',
            apo_ora_03_apologistika: '', eos_ora_03_apologistika: '',
            ores_ergasias_apologistika: minuteFacts.recognizedWorkMinutes / 60,
            ores_pragmatikhs_ergasias_apologistika: minuteFacts.actualWorkMinutes / 60,
            ores_apoysias_apologistika: minuteFacts.absenceMinutes / 60
        });
    }
    else if (unresolved) Object.assign(update, operations.buildPartialVerifiedCardUpdate(calculationRow, effectiveEmployee).update);
    else if (!approvedOrphan) {
        const splitUpdate = operations.checkBrokenProgramVsBrokenCards(context);
        Object.assign(update, splitUpdate);
        if (Object.keys(splitUpdate).length === 0) for (let pair = 1; pair <= 3; pair += 1) {
            Object.assign(update, operations.checkEarlyOrLateCard(context, pair));
        }
        Object.assign(update, operations.checkContinuousVsBrokenCards(context));
        Object.assign(update, operations.checkBrokenProgramVsContinuousCards(context));
        Object.assign(update, operations.checkNoDeclaredScheduleCards(context));
    }
    if (approvedHourlyLeave?.creditedMinutes > 0 || approvedTimeShift?.shortageMinutes > 0) {
        update.apologistiko_biblio = true;
        for (const pair of ['01', '02', '03']) {
            update[`apo_ora_${pair}_apologistika`] = calculationRow[`cards_apo_ora_${pair}`] || '';
            update[`eos_ora_${pair}_apologistika`] = calculationRow[`cards_eos_ora_${pair}`] || '';
        }
    }
    return Object.freeze({ calculationRow, update, unresolved, rawCardEvidenceUnresolved:
        verification.hasUnresolvedCardEvidence, safeOrphan, context,
        workingRow: { ...calculationRow, ...update } });
}

function buildEmploymentDailyCalculationUpdate({ row, effectiveEmployee, argiesDateSet, weeklyState,
    appliedProtectionContext, proorhProseleyshMinutes = 0, proorhApoxorhshMinutes, approvedHourlyLeave = null, approvedTimeShift = null, operations, employmentTimeResult,
    companySettings, integrateVersionedWorkflow = false, preserveVersionedPayableEvidence = false }) {
    if (employmentTimeResult) {
        const preliminary = buildEmploymentDailyPreliminaryUpdate({ row, employmentTimeResult });
        if (preliminary.manualOwnership || approvedHourlyLeave?.protected || approvedTimeShift?.protected)
            return Object.freeze({ ...preliminary, update: {}, sanitizedUpdate: {}, protectionDiagnostics: [] });
        const workflow = integrateVersionedWorkflow && effectiveEmployee
            ? buildVersionedWorkflowUpdate({ row, effectiveEmployee, argiesDateSet, approvedHourlyLeave,
                approvedTimeShift, operations, companySettings, proorhProseleyshMinutes,
                proorhApoxorhshMinutes, employmentTimeResult, preserveVersionedPayableEvidence })
            : null;
        let result = workflow?.result ?? employmentTimeResult;
        if (preserveVersionedPayableEvidence && result.date >= '2026-11-01') {
            const { resolveCertifiedHolidayCreditedSeconds } = require('./apasxoliseisDailyActualWorkFactsService');
            result = { ...result, holidayCreditedSeconds: workflow
                ? resolveCertifiedHolidayCreditedSeconds({ ...row, ...workflow.update }, result) : null };
        }
        const overtime = operations.calculateAdditionalAndOverworkForDay({ employmentTimeResult: result });
        const update = { ...workflow?.update,
            ...require('./employmentTimeResultProjection').projectEmploymentTimeResult(result, overtime) };
        if (workflow && !approvedHourlyLeave?.arrangementEffective && !approvedTimeShift?.arrangementEffective) {
            const comparison = resolveFlexibleAccounting(row, effectiveEmployee, proorhApoxorhshMinutes, false, operations);
            if (comparison?.update) Object.assign(update, comparison.update);
        }
        if (workflow?.update.compensation_breakdown_apologistika?.history_terms_unavailable)
            update.compensation_breakdown_apologistika = workflow.update.compensation_breakdown_apologistika;
        const protectedUpdate = operations.sanitizeAppliedRepoTransferUpdate({ rowId: row._id,
            currentRow: row, update, protectionContext: appliedProtectionContext });
        return Object.freeze({ ...preliminary, employmentTimeResult: result, update,
            ...(workflow ? { workingRow: { ...row, ...protectedUpdate.sanitizedUpdate } } : {}),
            sanitizedUpdate: protectedUpdate.sanitizedUpdate,
            protectionDiagnostics: [...(protectedUpdate.diagnostics || []),
                ...(integrateVersionedWorkflow && approvedHourlyLeave?.requiresHrReview ? [approvedHourlyLeave.reason] : []),
                ...(integrateVersionedWorkflow && approvedTimeShift?.requiresHrReview ? [approvedTimeShift.reason] : [])] });
    }
    effectiveEmployee = withRecordedDailyType(row, effectiveEmployee);
    if (effectiveEmployee?.history_terms_unavailable === true &&
        effectiveEmployee.legacy_fallback_status !== LEGACY_FALLBACK_ASSUMED)
        return require('./apasxoliseisLegacyHistoryCompatibilityService')
            .buildHistoryUnavailableDailyPlan({ row, effectiveEmployee, operations, appliedProtectionContext });
    assertOperations(operations, DAILY_OPERATIONS);
    const preliminary = buildEmploymentDailyPreliminaryUpdate({ row, effectiveEmployee, argiesDateSet,
        proorhProseleyshMinutes, proorhApoxorhshMinutes, approvedHourlyLeave, approvedTimeShift, operations });
    if (preliminary.manualOwnership) {
        return Object.freeze({ ...preliminary, update: {}, sanitizedUpdate: {},
            protectionDiagnostics: [] });
    }
    const update = { ...preliminary.update };
    const leaveUpdate = approvedHourlyLeave && !approvedHourlyLeave.protected &&
        (approvedHourlyLeave.arrangementEffective || row[FLAG] === true)
        ? approvedHourlyLeaveUpdate(approvedHourlyLeave) : {};
    const timeShiftUpdate = approvedTimeShift && !approvedTimeShift.protected &&
        (approvedTimeShift.arrangementEffective || row[TIME_SHIFT_FIELD])
        ? approvedTimeShiftUpdate(approvedTimeShift) : {};
    const workingContext = { ...preliminary.context, approvedHourlyLeave, approvedTimeShift,
        rec: { ...preliminary.workingRow, ...leaveUpdate, ...timeShiftUpdate } };
    Object.assign(update, operations.checkNightHours(workingContext));
    Object.assign(update, operations.checkSundayHolidayHours(workingContext));
    if (!preliminary.unresolved) {
        Object.assign(update, operations.checkRepoAdeiaAstheneiaApologistika(workingContext));
        Object.assign(update, operations.checkOresApoysias(workingContext));
    }
    if (weeklyState) Object.assign(update,
        operations.calculateAdditionalAndOverworkForDay(workingContext, weeklyState));
    // Οι επόμενοι έλεγχοι δεν πρέπει να αντικαταστήσουν τα ήδη επιλυμένα καθαρά λεπτά.
    if (preliminary.safeOrphan) Object.assign(update, {
        ores_ergasias_apologistika: preliminary.update.ores_ergasias_apologistika,
        ores_pragmatikhs_ergasias_apologistika: preliminary.update.ores_pragmatikhs_ergasias_apologistika,
        ores_apoysias_apologistika: preliminary.update.ores_apoysias_apologistika
    });
    Object.assign(update, leaveUpdate, timeShiftUpdate);
    if (effectiveEmployee.legacy_fallback_status === LEGACY_FALLBACK_ASSUMED) {
        const verification = operations.resolveCardPairVerification(workingContext.rec);
        const workIntervals = verification.completePairs.map(pair => ({ start: pair.startMinutes,
            end: pair.startMinutes + pair.durationMinutes }));
        const approvedOrphan = require('./apasxoliseisOrphanCardResolutionService').isApprovedOrphanResolution(workingContext.rec);
        const hours = approvedOrphan ? require('./apasxoliseisWeeklyIllegalOvertimeCalculationService')
            .getPayrollCalculationIntervals(workingContext.rec,effectiveEmployee).reduce((sum,x)=>sum+x.end-x.start,0)/60
            : verification.hasUnresolvedCardEvidence ? null :
                resolvePayrollBreakIntervals({ row: workingContext.rec, effectiveEmployee, workIntervals }).netMinutes / 60;
        if (!preliminary.safeOrphan && !approvedHourlyLeave?.creditedMinutes && !approvedTimeShift?.shortageMinutes) {
            update.ores_pragmatikhs_ergasias_apologistika = hours;
            if (!(row.adeia_apologistika || row.astheneia_apologistika || row.apousia_apologistika))
                update.ores_ergasias_apologistika = update.ores_ergasias_apologistika ?? hours;
        }
    }
    if (effectiveEmployee.legacy_fallback_status === LEGACY_FALLBACK_ASSUMED ||
        effectiveEmployee.weekly_history_terms_unavailable === true) {
        update.compensation_breakdown_apologistika = buildLegacyFallbackCompensation({
            profile: effectiveEmployee, row: { ...row, ...update } });
    }
    Object.assign(update, normalizedAccountingRowUpdate({ ...row, ...update }));
    const protectedUpdate = operations.sanitizeAppliedRepoTransferUpdate({ rowId: row._id,
        currentRow: row, update, protectionContext: appliedProtectionContext });
    return Object.freeze({ ...preliminary, update,
        sanitizedUpdate: protectedUpdate.sanitizedUpdate,
        protectionDiagnostics: [...(protectedUpdate.diagnostics || []),
            ...(approvedHourlyLeave?.requiresHrReview ? [approvedHourlyLeave.reason] : []),
            ...(approvedTimeShift?.requiresHrReview ? [approvedTimeShift.reason] : [])] });
}

function buildVersionedWorkflowUpdate({ employmentTimeResult: result, companySettings, preserveVersionedPayableEvidence, ...options }) {
    const { row, effectiveEmployee, approvedHourlyLeave, approvedTimeShift, proorhApoxorhshMinutes } = options;
    if (row.ergani_pipeline?.cards_pending !== false || approvedHourlyLeave?.requiresHrReview ||
        approvedTimeShift?.requiresHrReview) return null;

    // Keep the existing daily classifications and accounting intervals. V2
    // owns the exact attendance, premiums and overtime projected afterwards.
    const plan = buildEmploymentDailyCalculationUpdate(options);
    const update = { ...plan.update };
    const hoursAsSeconds = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.round(value * 3600) : null;
    const matchingAttendance = result.coverage === 'CERTIFIED' && result.actualSeconds !== null &&
        result.actualSeconds === hoursAsSeconds(update.ores_pragmatikhs_ergasias_apologistika);
    const unclassified = update.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE' &&
        !row.adeia_apologistika && !row.astheneia_apologistika && !row.apousia_apologistika && !row.repo_apologistika;
    // The audited change must restore the typed state of an unclassified day.
    if (unclassified) update.apousia_apologistika = false;
    if (!matchingAttendance || unclassified) delete update.ores_apoysias_apologistika;
    const canBridgePayable = matchingAttendance && !unclassified && !plan.unresolved &&
        !effectiveEmployee.history_terms_unavailable && effectiveEmployee.legacy_fallback_status !== LEGACY_FALLBACK_ASSUMED &&
        validCompanyTolerance(proorhApoxorhshMinutes) &&
        typeof companySettings?.apoysies_meionoyn_apodoxes === 'boolean' &&
        hoursAsSeconds(update.ores_ergasias_apologistika) !== null &&
        (result.recognizedSeconds == null || result.recognizedSeconds === hoursAsSeconds(update.ores_ergasias_apologistika));
    if (!canBridgePayable || preserveVersionedPayableEvidence) return { update, result };
    const { buildPayableResult, remainingAbsenceMinutes } =
        require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
    const payableRow = { ...row, ...update };
    const actualWorkMinutes = result.actualSeconds / 60;
    const absenceMinutes = remainingAbsenceMinutes(payableRow, actualWorkMinutes);
    const payable = buildPayableResult(payableRow, {
        companySettings: { ...companySettings, [companyToleranceField]: proorhApoxorhshMinutes },
        actualWorkMinutes, absenceMinutes
    });
    const recognizedSeconds = payable.recognizedWorkMinutes * 60;
    const payableSeconds = payable.payableMinutes * 60;
    if (!Number.isSafeInteger(payable.payableMinutes) || (absenceMinutes === null && !payable.reducesPay) ||
        (result.payableSeconds != null && result.payableSeconds !== payableSeconds)) return { update, result };
    const deductibleAbsenceSeconds = hoursAsSeconds(payable.deductibleAbsenceHours);
    return { update, result: { ...result, recognizedSeconds, payableSeconds,
        pending: result.pending.filter(reason => reason !== 'PAYABLE_TIME_UNVERIFIED'),
        provenance: { ...result.provenance, payable: { ...result.provenance?.payable,
            policyVersion: payable.policyVersion, reducesPay: payable.reducesPay, actualSeconds: result.actualSeconds,
            earlyDepartureToleranceMinutes: proorhApoxorhshMinutes, recognizedSeconds, payableSeconds,
            deductibleAbsenceSeconds } } } };
}

function buildStage1EffectiveHolidayDailyCalculationUpdate({ row, holidayContext, ...options }) {
    const companySettings = holidayContext?.companySettings;
    const tolerance = companySettings?.[companyToleranceField];
    if (!validCompanyTolerance(options.proorhApoxorhshMinutes) && validCompanyTolerance(tolerance)) {
        options.proorhApoxorhshMinutes = tolerance;
    }
    if (options.employmentTimeResult) {
        const { employmentTimeCalculationContext } = require('./employmentCalculationEvidenceService');
        // Approved historical plans are reconciled byte for byte. Their
        // evidence already carries the independently certified period policy.
        options.integrateVersionedWorkflow = Boolean(employmentTimeCalculationContext());
        if (!options.integrateVersionedWorkflow) return buildEmploymentDailyCalculationUpdate({ row, ...options });
    }
    const noCardsDisplayStatus = resolveNoCardsDisplayStatus(row, holidayContext);
    const effectiveHoliday = noCardsDisplayStatus === 'ΑΡΓΙΑ';
    const rowDate = new Date(row?.hmeromhnia);
    const rowDateKey = Number.isNaN(rowDate.getTime())
        ? null
        : rowDate.toISOString().slice(0, 10);
    const hasHolidayRecord = Boolean(rowDateKey &&
        holidayContext?.argiesByDateKey?.has?.(rowDateKey));
    const calculationRow = hasHolidayRecord
        ? { ...row, argia_apologistika: effectiveHoliday }
        : row;
    const plan = buildEmploymentDailyCalculationUpdate({
        ...options,
        row: calculationRow,
        companySettings,
        argiesDateSet: new Set(holidayContext?.argiesByDateKey?.keys?.() || [])
    });
    return Object.freeze({
        ...plan,
        noCardsDisplayStatus,
        sanitizedUpdate: hasHolidayRecord
            ? { ...plan.sanitizedUpdate, argia_apologistika: effectiveHoliday }
            : plan.sanitizedUpdate
    });
}

module.exports = { PRELIMINARY_OPERATIONS, DAILY_OPERATIONS,
    buildEmploymentDailyPreliminaryUpdate, buildEmploymentDailyCalculationUpdate,
    buildStage1EffectiveHolidayDailyCalculationUpdate };
