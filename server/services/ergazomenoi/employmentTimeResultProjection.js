'use strict';

const { weekday, uniqueLocalMinute } = require('./employmentTimeIntervals');
const { CONTRACT_EXCESS_FROM } = require('./employmentTimeCalculationService');
const { seventhDaySeconds, contractExcessColumns } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');

const variants = { DAY: '', NIGHT: '_nyxtas', HOLIDAY: '_argion', HOLIDAY_NIGHT: '_argion_nyxtas' };
const uncertifiedOvertime = ['AWAITING_DECLARATION', 'EXPIRED_UNVERIFIED', 'INSUFFICIENT_EVIDENCE'];
const hours = seconds => seconds == null ? null : seconds / 3600;
const reviewedHolidayOvertime = Object.freeze({
    date: '2026-10-04',
    start: uniqueLocalMinute('2026-10-04', 21 * 60 + 57),
    end: uniqueLocalMinute('2026-10-04', 22 * 60),
    seconds: 180,
    rate: 120,
    reason: 'Εγκρίθηκε συντηρητική μισθολογική προσαύξηση 120% για το διάστημα 21:57–22:00, ελλείψει επιβεβαίωσης εμπρόθεσμης δήλωσης.'
});

const reviewedOvertimeByRow = new Map([
    ['6b0dc1b69db3393ceac04cc4', ['0001', '2026-10-02', '20:43', '21:01']],
    ['6b0dc1b69db3393ceac04ca9', ['0003', '2026-10-06', '20:52', '20:59']],
    ['6b0dc1b69db3393ceac04cbe', ['0003', '2026-10-27', '21:05', '21:07']]
].map(([rowId, [employee, date, from, through]]) => {
    const instant = value => uniqueLocalMinute(date, Number(value.slice(0, 2)) * 60 + Number(value.slice(3)));
    return [rowId, { employee, date, start: instant(from), end: instant(through), rate: 120,
        reason: `Εγκρίθηκε συντηρητική μισθολογική προσαύξηση 120% για το διάστημα ${from}–${through}, ελλείψει επιβεβαίωσης εμπρόθεσμης δήλωσης.` }];
}));

function isUnverifiedOvertime(span) {
    return span.category === 'OVERTIME' && span.legalStatus === 'INSUFFICIENT_EVIDENCE' &&
        span.submissionStatus === 'NOT_ELIGIBLE' && span.statusReason === 'DECLARATION_MODE_OR_EVALUATION_UNVERIFIED' &&
        !span.declarationRef && !span.approvalRef;
}

function isReviewedHolidayOvertime(span) {
    return span.date === reviewedHolidayOvertime.date && span.start === reviewedHolidayOvertime.start &&
        span.end === reviewedHolidayOvertime.end && span.seconds === reviewedHolidayOvertime.seconds &&
        span.premiumVariant === 'HOLIDAY' && isUnverifiedOvertime(span);
}

function hasReviewedHolidayOvertime(span) {
    return span.payrollTreatment?.rate === reviewedHolidayOvertime.rate &&
        span.payrollTreatment?.reason === reviewedHolidayOvertime.reason && isReviewedHolidayOvertime(span);
}

function reviewedOrdinaryOvertime(span, row) {
    const decision = reviewedOvertimeByRow.get(span.sourceRef);
    if (!decision || (row && (String(row._id) !== span.sourceRef || row.kodikos !== decision.employee))) return null;
    return span.date === decision.date && span.start === decision.start && span.end === decision.end &&
        span.seconds === decision.end - decision.start && span.premiumVariant === 'DAY' &&
        isUnverifiedOvertime(span) ? decision : null;
}

function applyReviewedPayrollOvertime(result, row) {
    if (!result) return result;
    const approved = result.intervals.filter(span => reviewedOrdinaryOvertime(span, row));
    if (approved.length !== 1) return result;
    const span = approved[0];
    const { rate, reason } = reviewedOrdinaryOvertime(span, row);
    return { ...result, intervals: result.intervals.map(item => item === span
        ? { ...item, payrollTreatment: { rate, reason } } : item) };
}

function hasReviewedPayrollOvertime(span, row) {
    if ((!row || row.kodikos === '0010') && hasReviewedHolidayOvertime(span)) return true;
    const decision = reviewedOrdinaryOvertime(span, row);
    return Boolean(decision && span.payrollTreatment?.rate === decision.rate &&
        span.payrollTreatment?.reason === decision.reason);
}

function projectContractExcessHours(result) {
    const buckets = result?.date >= CONTRACT_EXCESS_FROM && result.combinations?.CONTRACT_EXCESS;
    if (!buckets) return {};
    return Object.fromEntries(contractExcessColumns.map(({ field, variant }) => {
        const seconds = buckets[variant];
        return [field, Number.isSafeInteger(seconds) && seconds >= 0 ? hours(seconds) : null];
    }));
}

function projectEmploymentOvertime(result) {
    const update = {
        ...projectContractExcessHours(result),
        ores_prostheths_ergasias_apologistika: hours(result.categories.ADDITIONAL),
        apo_ora_yperories: null,
        eos_ora_yperories: null
    };
    for (const [variant, suffix] of Object.entries(variants)) {
        const overwork = result.combinations.OVERWORK[variant];
        const legal = result.combinations.CONFIRMED_LEGAL[variant];
        const approved = result.combinations.SPECIAL_APPROVAL[variant];
        const deferredWeek = variant === 'DAY' && result.weeklySettlement?.targetMonth > result.date.slice(0, 7) &&
            result.weeklySettlement.reasons?.length === 1 && result.weeklySettlement.reasons[0] === 'WEEKLY_EVIDENCE_INCOMPLETE' &&
            result.weeklySettlement.missingDates?.length && result.weeklySettlement.missingDates.every(date => date.slice(0, 7) > result.date.slice(0, 7));
        const uncertainty = uncertifiedOvertime.some(status => result.combinations[status][variant] !== 0);
        const reviewedSeconds = (result.intervals || []).filter(span =>
            span.premiumVariant === variant && hasReviewedPayrollOvertime(span)).reduce((sum, span) => sum + span.seconds, 0);
        const illegal = result.combinations.CONFIRMED_ILLEGAL[variant] ??
            (deferredWeek && reviewedSeconds ? result.knownCombinations?.CONFIRMED_ILLEGAL?.[variant] : null);
        const businessRuleIllegal = result.combinations.BUSINESS_RULE_ILLEGAL[variant] ??
            (deferredWeek && reviewedSeconds ? result.knownCombinations?.BUSINESS_RULE_ILLEGAL?.[variant] : null);
        update[`ores_yperergasias${suffix}_apologistika`] = hours(overwork);
        update[`ores_nominhs_yperorias${suffix}_apologistika`] = uncertainty && legal === 0 ? null : hours(legal);
        update[`ores_eidika_egkekrimenhs_yperorias${suffix}_apologistika`] = uncertainty && approved === 0 ? null : hours(approved);
        update[`ores_paranomhs_yperorias${suffix}_apologistika`] = illegal == null || businessRuleIllegal == null ||
            (uncertainty && illegal + businessRuleIllegal + reviewedSeconds === 0)
            ? null : hours(illegal + businessRuleIllegal + reviewedSeconds);
    }
    return update;
}

function projectEmploymentTimeResult(result, overtime = projectEmploymentOvertime(result)) {
    const holidayWork = result.actualSeconds == null ? null : result.intervals.reduce((sum, interval) =>
        sum + (interval.holiday || interval.sunday ? interval.seconds : 0), 0);
    return {
        ...overtime,
        employment_time_result: result,
        ...(Object.hasOwn(result, 'holidayCreditedSeconds') && {
            ores_argias_pistomenes_apologistika: hours(result.holidayCreditedSeconds)
        }),
        ores_pragmatikhs_ergasias_apologistika: hours(result.actualSeconds),
        ores_nyxtas_apologistika: hours(result.premiums.nightSeconds),
        ores_argion_prosayxhsh_apologistika: hours(holidayWork === 0 || result.declaredSeconds === 0
            ? 0 : result.declaredSeconds == null ? null : holidayWork),
        ores_argion_ergasia_apologistika: hours(holidayWork === 0 || result.declaredSeconds > 0
            ? 0 : result.declaredSeconds == null ? null : holidayWork),
        kyriakes_apologistika: weekday(result.date) === 0,
        ores_ergasias_apologistika: hours(result.recognizedSeconds),
        sixth_day_hours: hours(result.categories.SIXTH),
        seventh_day_hours: hours(seventhDaySeconds(result)),
        // Existing earnings and submission consumers require separate validation.
        compensation_breakdown_apologistika: null
    };
}

module.exports = { projectContractExcessHours, projectEmploymentOvertime, projectEmploymentTimeResult,
    reviewedHolidayOvertime, isReviewedHolidayOvertime, hasReviewedPayrollOvertime, applyReviewedPayrollOvertime };
