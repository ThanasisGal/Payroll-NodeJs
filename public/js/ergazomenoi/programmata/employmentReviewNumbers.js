'use strict';

// Shared availability and payable projections; stored evidence is never mutated.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.EmploymentReviewNumbers = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    function numberOrNull(value) {
        if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') return null;
        const parsed = Number(String(value).trim().replace(',', '.'));
        return Number.isFinite(parsed) ? parsed : null;
    }

    function historyPending(row = {}) {
        return row.history_terms_unavailable === true ||
            row.compensation_breakdown_apologistika?.history_terms_unavailable === true;
    }

    // Captured at calculation time; never consult live company settings on reads.
    function payableResult(row = {}) {
        const captured = row.compensation_breakdown_apologistika?.payable || null;
        if (row.is_locked === true || row.apousia_apologistika !== true) return captured;
        return { ...captured, payableMinutes: 0, payableHours: 0, paidAbsenceHours: 0,
            actualHours: numberOrNull(row.ores_pragmatikhs_ergasias_apologistika),
            actualAbsenceHours: numberOrNull(row.ores_apoysias_apologistika),
            deductibleAbsenceHours: numberOrNull(row.ores_apoysias_apologistika) };

    }

    function remainingAbsenceMinutes(row = {}, actualWorkMinutes = null) {
        if (numberOrNull(actualWorkMinutes) === null || actualWorkMinutes < 0) return null;
        const absence = numberOrNull(row.ores_apoysias_apologistika);
        if (absence === null || absence < 0) return null;
        if (absence === 0) return 0;
        const clock = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '')
            ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;
        let declared = 0;
        for (const suffix of ['01', '02', '03']) {
            const from = clock(row[`apo_ora_${suffix}`]), to = clock(row[`eos_ora_${suffix}`]);
            if (from !== null && to !== null && from !== to) declared += (to - from + 1440) % 1440;
        }
        if (!declared) return null;
        const segments = [];
        let otherLeaveMinutes = 0;
        for (const [flag, field, fallback] of [
            ['egkekrimenh_oroadeia_apologistika', 'egkekrimena_diastimata_oroadeias_apologistika', 'explicit_hourly_leave_hours'],
            ['ektakth_oroadeia_apologistika', 'ektakta_diastimata_oroadeias_apologistika', 'ores_ektakths_oroadeias_apologistika']
        ]) {
            if (row[flag] !== true) continue;
            if (Array.isArray(row[field]) && row[field].length) {
                for (const segment of row[field]) {
                    if (!Number.isSafeInteger(segment.apo_lepto) || !Number.isSafeInteger(segment.eos_lepto) ||
                        segment.apo_lepto < 0 || segment.eos_lepto <= segment.apo_lepto) return null;
                    segments.push({ start: segment.apo_lepto, end: segment.eos_lepto });
                }
            } else {
                const hours = numberOrNull(row[fallback] ?? row.ores_apoysias);
                if (hours === null || hours < 0) return null;
                otherLeaveMinutes += hours * 60;
            }
        }
        if (!row.egkekrimenh_oroadeia_apologistika && !row.ektakth_oroadeia_apologistika) {
            const explicit = numberOrNull(row.explicit_hourly_leave_hours ?? row.ores_apoysias);
            if (explicit !== null && explicit > 0) otherLeaveMinutes += explicit * 60;
        }
        segments.sort((a, b) => a.start - b.start);
        let end = -1;
        for (const interval of segments) {
            otherLeaveMinutes += Math.max(0, interval.end - Math.max(end, interval.start));
            end = Math.max(end, interval.end);
        }
        const recognized = numberOrNull(row.ores_ergasias_apologistika);
        const credit = recognized === null ? 0 : Math.max(0, Math.round(recognized * 60) - actualWorkMinutes);
        const remaining = Math.max(0, declared - actualWorkMinutes - credit - otherLeaveMinutes);
        return Math.abs(remaining / 60 - absence) <= 0.0051 ? remaining : null;
    }

    function buildPayableResult(row = {}, { companySettings = {}, actualWorkMinutes = null,
        absenceMinutes = null } = {}) {
        if (row.is_locked === true) return payableResult(row);
        const work = numberOrNull(row.ores_ergasias_apologistika);
        const absence = numberOrNull(row.ores_apoysias_apologistika);
        const category = String(row.kathgoria_ergasias_apologistika || row.kathgoria_ergasias || '').trim();
        const fullDayHrAbsence = row.apousia_apologistika === true;
        const hourlyLeave = actualWorkMinutes > 0 && (row.egkekrimenh_oroadeia_apologistika === true ||
            row.ektakth_oroadeia_apologistika === true ||
            numberOrNull(row.explicit_hourly_leave_hours ?? row.ores_apoysias) > 0);
        const eligible = !fullDayHrAbsence && (category === 'ΕΡΓ' || hourlyLeave && category === 'ΑΔΕΙΑ') &&
            !row.repo && !row.repo_apologistika &&
            (hourlyLeave || !row.adeia && !row.adeia_apologistika) && !row.astheneia && !row.astheneia_apologistika &&
            work !== null && work >= 0 && absence !== null && absence >= 0 &&
            numberOrNull(actualWorkMinutes) !== null && numberOrNull(absenceMinutes) !== null;
        const paid = companySettings.apoysies_meionoyn_apodoxes === false && eligible;
        const paidAbsenceMinutes = paid ? Math.max(0, absenceMinutes) : 0;
        const exactAbsenceHours = !eligible || numberOrNull(absenceMinutes) === null ? absence : absenceMinutes / 60;
        const recognizedWorkMinutes = work === null ? null : Math.round(work * 60);
        const payableMinutes = fullDayHrAbsence ? 0 : recognizedWorkMinutes === null ? null
            : recognizedWorkMinutes + paidAbsenceMinutes;
        return Object.freeze({ policyVersion: 'payable-absence:v2',
            reducesPay: companySettings.apoysies_meionoyn_apodoxes !== false,
            actualHours: numberOrNull(actualWorkMinutes) === null ? work : actualWorkMinutes / 60,
            actualAbsenceHours: exactAbsenceHours,
            actualMinutes: numberOrNull(actualWorkMinutes), recognizedWorkMinutes,
            breakToleranceCreditMinutes: eligible ? Math.max(0, recognizedWorkMinutes - actualWorkMinutes) : 0,
            paidAbsenceHours: paidAbsenceMinutes / 60,
            payableMinutes, payableHours: payableMinutes === null ? null : payableMinutes / 60,
            deductibleAbsenceHours: paid ? 0 : exactAbsenceHours });
    }

    function dailyNumber(row = {}, field) {
        if (row.is_locked !== true) {
            if (row.compensation_breakdown_apologistika?.unavailable_fields?.includes(field)) return null;
        }
        const payable = payableResult(row);
        if (payable && field === 'ores_ergasias_apologistika') return numberOrNull(payable.payableHours);
        if (payable && field === 'ores_apoysias_apologistika') return numberOrNull(payable.deductibleAbsenceHours);
        if (payable && field === 'ores_pragmatikhs_ergasias_apologistika' &&
            numberOrNull(payable.actualMinutes) !== null) return payable.actualMinutes / 60;
        return numberOrNull(row[field]);
    }

    function sum(values) {
        const numbers = values.map(numberOrNull);
        return numbers.some(value => value === null) ? null : numbers.reduce((total, value) => total + value, 0);
    }

    function intervalLines(row = {}, apoPrefix, eosPrefix, suffix = '') {
        return ['01', '02', '03'].flatMap(pair => {
            const apo = String(row[`${apoPrefix}_${pair}${suffix}`] || '').trim();
            const eos = String(row[`${eosPrefix}_${pair}${suffix}`] || '').trim();
            const hasTime = value => !['', '-', '0', '0.0', '0.00'].includes(value);
            return hasTime(apo) || hasTime(eos) ? [`${apo} - ${eos}`] : [];
        });
    }

    function validity(row = {}, field) {
        if (dailyNumber(row, field) === null) return 'UNAVAILABLE';
        if (row.is_locked === true) return 'DOCUMENTED';
        if (row.compensation_breakdown_apologistika?.documented_fields?.includes(field)) return 'DOCUMENTED';
        return historyPending(row) ? 'PROVISIONAL' : 'DOCUMENTED';
    }

    function classificationHours(row = {}, kind) {
        const explicit = numberOrNull(row[kind + '_day_hours']);
        if (explicit !== null) return explicit;
        return numberOrNull(row.compensation_breakdown_apologistika?.hours?.[
            kind === 'sixth' ? 'sixthDayHours' : 'seventhDayHours']);
    }

    return Object.freeze({ numberOrNull, historyPending, dailyNumber, validity, classificationHours, sum, payableResult,
        buildPayableResult, remainingAbsenceMinutes, intervalLines });
});
