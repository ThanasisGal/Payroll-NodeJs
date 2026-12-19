'use strict';

const { buildPayableResult, remainingAbsenceMinutes } =
    require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const { approvedHourlyLeaveUpdate } = require('./apasxoliseisApprovedHourlyLeaveService');
const { approvedTimeShiftUpdate } = require('./apasxoliseisApprovedTimeShiftService');

function diagnoseEmploymentTimePayableEvidence({ row, profile, companySettings, arrangement, leaveCategories,
    historical = false, historicalTolerance = null, historicalPayable, historicalNonReductionTolerance = null,
    includeDeductibleAbsence = false }, dependencies) {
    if (row.is_locked === true || row.ergani_pipeline?.cards_pending !== false) return { reason: 'PAYABLE_SOURCE_BLOCKED' };
    if (!profile || profile.resolution_blocked || profile.history_terms_unavailable ||
        profile.legacy_fallback_status === 'LEGACY_FALLBACK_ASSUMED') return { reason: 'HISTORICAL_WORK_TERMS_UNVERIFIED' };
    const tolerance = historical ? historicalTolerance : companySettings?.xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta;
    if (tolerance !== null && (!Number.isSafeInteger(tolerance) || tolerance < 0)) return { reason: 'PAYABLE_TOLERANCE_UNVERIFIED' };
    const captured = historicalPayable ?? (row.ergani_pipeline.calculation_pending === false &&
        row.compensation_breakdown_apologistika?.payable);
    let reducesPay = companySettings?.apoysies_meionoyn_apodoxes;
    if (historical) reducesPay = captured?.policyVersion === 'payable-absence:v2' ? captured.reducesPay : null;
    if (!historical && typeof reducesPay !== 'boolean') return { reason: 'PAYABLE_ABSENCE_POLICY_UNVERIFIED' };
    const calculationRow = dependencies.normalizeZeroLengthCardPairs(row);
    const options = { row: calculationRow, effectiveEmployee: profile, resolvedArrangement: arrangement, leaveCategories };
    const approvedHourlyLeave = dependencies.deriveApprovedHourlyLeave(options);
    const approvedTimeShift = dependencies.deriveApprovedTimeShift(options);
    if (approvedHourlyLeave.requiresHrReview || approvedTimeShift.requiresHrReview ||
        approvedHourlyLeave.protected || approvedTimeShift.protected) return { reason: 'PAYABLE_ARRANGEMENT_REVIEW_REQUIRED' };
    const approvedFields = {
        ...(approvedHourlyLeave.arrangementEffective ? approvedHourlyLeaveUpdate(approvedHourlyLeave) : {}),
        ...(approvedTimeShift.arrangementEffective ? approvedTimeShiftUpdate(approvedTimeShift) : {})
    };
    const rec = { ...dependencies.approvedLeaveCalculationRow(calculationRow, approvedHourlyLeave, approvedTimeShift),
        ...approvedFields };
    const calculateDailyMinutes = value => dependencies.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS.checkOresApoysias({
        rec, ergazomenos: profile, proorhApoxorhshMinutes: value, approvedHourlyLeave, approvedTimeShift
    });
    const daily = calculateDailyMinutes(tolerance ?? 0);
    if (tolerance === null) {
        const withTolerance = calculateDailyMinutes(Number.MAX_SAFE_INTEGER);
        if (Object.keys(daily).some(field => daily[field] !== withTolerance[field])) return { reason: 'PAYABLE_TOLERANCE_UNVERIFIED' };
    }
    const actualHours = daily.ores_pragmatikhs_ergasias_apologistika;
    if (!Number.isFinite(actualHours) || actualHours < 0) return { reason: 'PAYABLE_ACTUAL_TIME_UNVERIFIED' };
    if (actualHours === 0 && Number(row.ores_ergasias) > 0 && row.apousia_apologistika !== true &&
        row.repo !== true && row.repo_apologistika !== true && row.argia !== true && row.argia_apologistika !== true)
        return { reason: 'PAYABLE_NO_WORK_REVIEW_REQUIRED' };
    const actualWorkMinutes = Math.round(actualHours * 60);
    const payableRow = { ...calculationRow, ...approvedFields, ...daily };
    const absenceMinutes = remainingAbsenceMinutes(payableRow, actualWorkMinutes);
    if (historical && reducesPay === null && Number.isSafeInteger(historicalNonReductionTolerance) &&
        Number.isSafeInteger(absenceMinutes) && absenceMinutes <= historicalNonReductionTolerance) reducesPay = false;
    if (absenceMinutes === null && reducesPay !== true) return { reason: 'PAYABLE_ABSENCE_MINUTES_UNVERIFIED' };
    const calculatePayable = value => buildPayableResult(payableRow, {
        companySettings: { apoysies_meionoyn_apodoxes: value }, actualWorkMinutes, absenceMinutes
    });
    const knownPolicy = typeof reducesPay === 'boolean';
    const payable = calculatePayable(knownPolicy ? reducesPay : true);
    if (!knownPolicy && payable.payableMinutes !== calculatePayable(false).payableMinutes)
        return { reason: 'PAYABLE_ABSENCE_POLICY_UNVERIFIED' };
    if (!Number.isSafeInteger(payable.recognizedWorkMinutes) || !Number.isSafeInteger(payable.payableMinutes))
        return { reason: 'PAYABLE_MINUTES_UNVERIFIED' };
    const deductibleAbsenceMinutes = payable.deductibleAbsenceHours === 0 ? 0
        : absenceMinutes !== null && knownPolicy ? absenceMinutes : null;
    return { evidence: { policyVersion: payable.policyVersion, reducesPay: knownPolicy ? reducesPay : null,
        actualSeconds: actualWorkMinutes * 60, recognizedSeconds: payable.recognizedWorkMinutes * 60,
        payableSeconds: payable.payableMinutes * 60,
        ...(includeDeductibleAbsence && Number.isSafeInteger(absenceMinutes) ? { absenceSeconds: absenceMinutes * 60 } : {}),
        ...((!historical || includeDeductibleAbsence) && Number.isSafeInteger(deductibleAbsenceMinutes)
            ? { deductibleAbsenceSeconds: deductibleAbsenceMinutes * 60 } : {}) } };
}

function buildEmploymentTimePayableEvidence(input, dependencies) {
    return diagnoseEmploymentTimePayableEvidence(input, dependencies).evidence ?? null;
}

module.exports = { buildEmploymentTimePayableEvidence, diagnoseEmploymentTimePayableEvidence };
