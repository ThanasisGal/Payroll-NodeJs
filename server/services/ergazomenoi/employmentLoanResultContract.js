'use strict';

const { dateKeyUtc, getMondaySundayWeekRange } = require('../../utils/date/mondaySundayWeek');
const { DAILY_FIELDS, hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { DAILY_NUMBER_FIELDS } = require('./apasxoliseisEmploymentReviewReportService');
const { ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const { DECLARED_SCHEDULE_SOURCE_FIELDS } = require('./prodhlomenaOrariaSchedulePolicy');
const { DIGITAL_CARD_FIELDS } = require('./prodhlomenaOrariaCardsPolicy');
const storedTime = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { hasReviewedPayrollOvertime, projectContractExcessHours } = require('./employmentTimeResultProjection');

const VERSION = 'employment-loan-results:v3';
const PREVIOUS_VERSION = 'employment-loan-results:v2';
const supplementaryHours = [
    ['ores_ergasias', 'Προδηλωμένες ώρες'],
    ['cards_ores_ergasias', 'Ώρες καρτών'],
    ['explicit_hourly_leave_hours', 'Ώρες εγκεκριμένης ωροάδειας'],
    ['sixth_day_hours', 'Ώρες 6ης ημέρας'],
    ['seventh_day_hours', 'Ώρες 7ης ημέρας']
];
const classifications = [
    ['kathgoria_ergasias', 'Προδηλωμένη κατηγορία εργασίας'],
    ['kathgoria_ergasias_apologistika', 'Κατηγορία εργασίας'],
    ['kathgoria_adeias', 'Προδηλωμένη κατηγορία άδειας'],
    ['kathgoria_adeias_apologistika', 'Κατηγορία άδειας'],
    ['adeia', 'Προδηλωμένη άδεια'], ['adeia_apologistika', 'Άδεια'],
    ['astheneia', 'Προδηλωμένη ασθένεια'], ['astheneia_apologistika', 'Ασθένεια'],
    ['apousia_apologistika', 'Απουσία'],
    ['repo', 'Προδηλωμένο ΡΕΠΟ'], ['repo_apologistika', 'ΡΕΠΟ'],
    ['repo_original_identity', 'Αρχικό ΡΕΠΟ'], ['repo_effective_identity', 'Ισχύον ΡΕΠΟ'],
    ['argia', 'Προδηλωμένη αργία'], ['argia_apologistika', 'Αργία'], ['kyriakes_apologistika', 'Κυριακή'],
    ['sixth_seventh_classification', 'Χαρακτηρισμός 6ης / 7ης ημέρας'],
    ['egkekrimenh_oroadeia_apologistika', 'Εγκεκριμένη ωροάδεια'],
    ['ektakth_oroadeia_apologistika', 'Έκτακτη ωροάδεια']
];
const specialOvertimeColumns = storedTime.columns.filter(({ kind }) => kind === 'special')
    .map(({ field, label }) => [field, label]);
const requiredHours = ['ores_ergasias', 'sixth_day_hours',
    ...DAILY_NUMBER_FIELDS.map(([key]) => key).filter(key => ![
        'hmeres_apoysias_apologistika', 'ores_apoysias_base_apologistika', 'ores_ektakths_oroadeias_apologistika'
    ].includes(key))];
const requiredFlags = ['repo_apologistika', 'repo_effective_identity', 'argia_apologistika', 'kyriakes_apologistika',
    'adeia_apologistika', 'astheneia_apologistika'];
const requiredFields = new Set([...requiredHours, ...requiredFlags, 'compensation_breakdown_apologistika']);
const overtimeLabels = new Map([
    ['yperergasias', 'Υπερεργασία'], ['nominhs_yperorias', 'Νόμιμη Υπερωρία'],
    ['paranomhs_yperorias', 'Παράνομη Υπερωρία']
].flatMap(([key, label]) => [
    ['', ''], ['_nyxtas', ' Νύχτας'], ['_argion', ' Αργιών'], ['_argion_nyxtas', ' Νύχτας Αργιών']
].map(([suffix, title]) => [`ores_${key}${suffix}_apologistika`, label + title])));
const columns = [
    ...supplementaryHours, ...DAILY_NUMBER_FIELDS, ...specialOvertimeColumns, ...classifications,
    ...storedTime.contractExcessColumns.map(({ field, label }) => [field, label, 'decimalHours']),
    ['effective_sixth_day_rate', 'Ποσοστό 6ης ημέρας', 'percent']
].map(([key, label, type]) => ({
    key, label: overtimeLabels.get(key) || label, type: type || (key === 'ores_ergasias_apologistika' ? 'decimalHours' :
        key === 'hmeres_apoysias_apologistika' ? 'number' :
        classifications.some(([field]) => field === key) ? 'text' : 'hours')
}));
const premiumLabels = new Map([
    ['NIGHT_PREMIUM', 'Προσαύξηση νύχτας'], ['SUNDAY_HOLIDAY_PREMIUM', 'Προσαύξηση Κυριακής / αργίας'],
    ['SIXTH_DAY_PREMIUM', 'Προσαύξηση 6ης ημέρας'], ['ILLEGAL_OVERTIME_PREMIUM', 'Προσαύξηση παράνομης υπερωρίας'],
    ['LEGAL_OVERTIME_PREMIUM', 'Προσαύξηση νόμιμης υπερωρίας'], ['OVERWORK_PREMIUM', 'Προσαύξηση υπερεργασίας'],
    ['ADDITIONAL_WORK_PREMIUM', 'Προσαύξηση πρόσθετης εργασίας']
]);
const premiumRequirements = [
    ['NIGHT_PREMIUM', ['ores_nyxtas_apologistika']],
    ['SUNDAY_HOLIDAY_PREMIUM', ['ores_argion_ergasia_apologistika']],
    ['SIXTH_DAY_PREMIUM', ['sixth_day_hours']],
    ['ILLEGAL_OVERTIME_PREMIUM', requiredHours.filter(key => key.includes('paranomhs_yperorias'))],
    ['ADDITIONAL_WORK_PREMIUM', ['ores_prostheths_ergasias_apologistika']]
];
const metadata = new Set(['_id', '__v', 'team', 'company_kod', 'kodikos', 'ypokatasthma', 'hmeromhnia',
    'ergani_pipeline', 'is_locked', 'locked_by', 'locked_at', 'unlocked_by', 'unlocked_at']);
const operationalFields = ['hr_declared_leave', 'ores_apoysias'];
const fields = [...new Set([...DAILY_FIELDS, ...columns.map(({ key }) => key), ...operationalFields,
    ...Object.keys(ProdhlomenaOrariaModel.schema.paths).filter(key => !key.includes('.'))])]
    .filter(key => !metadata.has(key));
const interimInputs = [...new Set([...DECLARED_SCHEDULE_SOURCE_FIELDS, ...DIGITAL_CARD_FIELDS, ...operationalFields,
    'kathestos_apasxolhshs_hmeras', 'adeia', 'astheneia', 'kathgoria_adeias',
    'orphan_card_resolution', 'zero_length_card_resolution', 'hr_daily_actual_work_resolution', 'apologistiko_biblio',
    ...['01', '02', '03'].flatMap(n => [`dialleima_apo_ora_${n}`, `dialleima_eos_ora_${n}`])])];
const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const pick = (row, keys) => Object.fromEntries(keys.filter(key => row[key] !== undefined).map(key => [key, row[key]]));

function loanLeaveKind(row) {
    if (row.ektakth_oroadeia_apologistika === true) return 'emergency';
    if (row.egkekrimenh_oroadeia_apologistika === true) return 'hourly';
    if (row.adeia_apologistika === true || row.astheneia_apologistika === true) return 'daily';
    return null;
}

function creditedLoanLeaveHours(facts) {
    const intervalHours = segments => segments?.length ? segments.reduce((minutes, segment) =>
        minutes + (segment.eos_lepto - segment.apo_lepto), 0) / 60 : null;
    switch (loanLeaveKind(facts)) {
        case 'emergency':
            return facts.ores_ektakths_oroadeias_apologistika ?? intervalHours(facts.ektakta_diastimata_oroadeias_apologistika);
        case 'hourly':
            return facts.explicit_hourly_leave_hours ?? intervalHours(facts.egkekrimena_diastimata_oroadeias_apologistika) ??
                facts.ores_apoysias ?? null;
        case 'daily':
            return facts.ores_ergasias ?? null;
        default:
            return 0;
    }
}

const toHours = seconds => Number.isSafeInteger(seconds) && seconds >= 0 ? seconds / 3600 : null;
const timeProjection = 'certified-employment-time';

function certifiedTime(row) {
    const projection = storedTime.read(row);
    return projection?.intervals && require('./employmentHistoricalResultCertification').verifiedDailyResult(row)
        ? projection : null;
}

function deferredWeeklyFields(time, interim = false) {
    const { result, intervals } = time;
    const settlement = result.weeklySettlement;
    const month = result.date.slice(0, 7);
    const { weekEndKey } = getMondaySundayWeekRange(result.date);
    if (settlement?.status !== 'PENDING' || settlement.targetMonth !== weekEndKey.slice(0, 7) ||
        (!interim && settlement.targetMonth <= month) || settlement.reasons?.length !== 1 ||
        settlement.reasons[0] !== 'WEEKLY_EVIDENCE_INCOMPLETE' || !settlement.missingDates?.length ||
        !settlement.missingDates.every(day => (interim ? day > result.date : day.slice(0, 7) > month) && day <= weekEndKey)) return [];
    const unresolved = intervals.filter(interval => interval.category === 'UNRESOLVED');
    if (!unresolved.length || unresolved.some(interval => interval.reason !== 'WEEKLY_EVIDENCE_INCOMPLETE')) return [];
    return storedTime.columns.filter(({ field, variant }) => time.byField[field] === null &&
        time.knownByField[field] !== null && unresolved.some(interval => interval.premiumVariant === variant))
        .map(({ field }) => field);
}

function projectCertifiedLoanHours(row, facts, time, interim) {
    const { result, intervals, actual, payable, additional, sixth, seventh, night, holiday, byField } = time;
    const deferred = deferredWeeklyFields(time, interim);
    const reviewed = intervals.filter(interval => hasReviewedPayrollOvertime(interval, row));
    const overtime = Object.fromEntries(storedTime.columns.map(({ field, kind, variant }) => {
        const approved = kind === 'illegal' ? reviewed.filter(span => span.premiumVariant === variant)
            .reduce((seconds, span) => seconds + span.seconds, 0) : 0;
        const exact = byField[field];
        const known = deferred.includes(field) ? time.knownByField[field] : null;
        const knownTotal = known === null ? null : known + approved;
        const seconds = exact === null ? (knownTotal > 0 ? knownTotal : null) : exact + approved;
        return [field, toHours(seconds)];
    }));
    const hours = {
        ...overtime,
        ores_ergasias: toHours(result.declaredSeconds),
        ores_pragmatikhs_ergasias_apologistika: toHours(actual),
        ores_ergasias_apologistika: toHours(payable),
        ores_nyxtas_apologistika: toHours(night),
        ores_argion_prosayxhsh_apologistika: toHours(holiday === 0 || result.declaredSeconds === 0 ? 0 :
            toHours(result.declaredSeconds) === null ? null : holiday),
        ores_argion_ergasia_apologistika: toHours(holiday === 0 || result.declaredSeconds > 0 ? 0 :
            toHours(result.declaredSeconds) === null ? null : holiday),
        ores_prostheths_ergasias_apologistika: toHours(additional),
        sixth_day_hours: toHours(sixth), seventh_day_hours: toHours(seventh)
    };
    if (Object.hasOwn(result, 'holidayCreditedSeconds')) {
        hours.ores_argias_pistomenes_apologistika = toHours(result.holidayCreditedSeconds);
    }
    if (Object.hasOwn(result.provenance?.payable || {}, 'deductibleAbsenceSeconds')) {
        hours.ores_apoysias_apologistika = toHours(time.absence);
    }
    const previous = facts.compensation_breakdown_apologistika;
    const classification = result.dayRole === 'SIXTH' || result.dayRole === 'SEVENTH' ? result.dayRole :
        ['REGULAR', 'REST'].includes(result.dayRole) ? '' : null;
    const sameHours = Object.entries(hours).every(([key, value]) => facts[key] === value ||
        (facts[key] === undefined && value === 0));
    const components = (previous?.components || []).filter(part => {
        const requirement = premiumRequirements.find(([code]) => code === part.code);
        const keys = requirement?.[1] || storedTime.columns.filter(({ kind }) =>
            kind === (part.code === 'LEGAL_OVERTIME_PREMIUM' ? 'general' :
                part.code === 'OVERWORK_PREMIUM' ? 'overwork' : '')).map(({ field }) => field);
        const applicable = part.code === 'SUNDAY_HOLIDAY_PREMIUM' ? toHours(holiday) :
            keys.length && keys.every(key => numeric(hours[key])) ? keys.reduce((total, key) => total + hours[key], 0) : null;
        return applicable > 0 && numeric(part.hours) && Math.abs(part.hours - applicable) < 1 / 3600 &&
            !(part.code === 'ILLEGAL_OVERTIME_PREMIUM' && reviewed.length);
    });
    if (reviewed.length) {
        components.push({ code: 'ILLEGAL_OVERTIME_PREMIUM', ratePercent: reviewed[0].payrollTreatment.rate,
            hours: toHours(reviewed.reduce((sum, span) => sum + span.seconds, 0)),
            intervals: reviewed, policySource: 'CERTIFIED_PAYROLL_TREATMENT', rateBasis: null });
    }
    Object.assign(facts, hours, { sixth_seventh_classification: classification });
    if (sixth === 0 && result.dayRole !== 'SIXTH' && Object.hasOwn(facts, 'effective_sixth_day_rate')) {
        facts.effective_sixth_day_rate = null;
    }
    const capturedPayable = previous?.payable;
    facts.compensation_breakdown_apologistika = {
        ...previous, projection: timeProjection, components,
        ...(sameHours ? {} : { amounts: null, total_amount: null }),
        hours: { ...previous?.hours, actualWorkHours: toHours(actual), declaredWorkHours: hours.ores_ergasias,
            nightHours: toHours(night), sundayHolidayWorkHours: toHours(holiday), sixthDayHours: toHours(sixth),
            illegalOvertimeHours: storedTime.columns.filter(({ kind }) => kind === 'illegal')
                .reduce((total, { field }) => total === null || overtime[field] === null ? null : total + overtime[field], 0) },
        payable: capturedPayable?.payableHours === toHours(payable) &&
            capturedPayable?.actualMinutes === actual / 60 &&
            capturedPayable?.deductibleAbsenceHours === facts.ores_apoysias_apologistika ? capturedPayable : null
    };
}

function projectFrozenLoanFacts(row, weeklyRow, isHoliday, finalized = false, normalTime = null, interim = false) {
    const facts = pick(row, fields);
    const breakdown = facts.compensation_breakdown_apologistika;
    // Explicit null in the daily row takes precedence over alternate evidence.
    for (const [key, value] of [
        ['argia_apologistika', isHoliday],
        ['sixth_day_hours', breakdown?.hours?.sixthDayHours],
        ['hmeres_apoysias_apologistika', weeklyRow?.hmeres_apoysias_apologistika],
        ['ores_apoysias_base_apologistika', weeklyRow?.ores_apoysias_base_apologistika]
    ]) {
        if (facts[key] === undefined && value != null) facts[key] = value;
    }
    for (const key of requiredFields) {
        if (facts[key] === undefined) facts[key] = weeklyRow?.[key] ?? null;
    }
    const time = normalTime || (finalized ? certifiedTime(row) : null);
    if (time) {
        projectCertifiedLoanHours(row, facts, time, interim);
        Object.assign(facts, projectContractExcessHours(time.result));
    }
    facts.ores_adeias_pistomenes_apologistika = creditedLoanLeaveHours(facts);
    return facts;
}

function projectInterimLoanDay(row) {
    if (row.is_locked === true) return row;
    return { ...pick(row, interimInputs), _id: row._id, hmeromhnia: row.hmeromhnia,
        ergani_pipeline: row.ergani_pipeline, ...pick(row.ergani_pipeline.interim.fields || {}, fields) };
}

function crossMonthObligation(scope, side, from, through, differences) {
    if (from >= dateKeyUtc(scope.period_start) && through <= dateKeyUtc(scope.period_end)) return null;
    return {
        obligation: hashCanonical([scope.team, scope.company_kod, scope.ypokatasthma, side.employee, side.hire, from, through]),
        settlementMonth: through.slice(0, 7), status: differences?.length ? 'DOCUMENTED' : 'PENDING',
        differences: differences?.length ? differences : null
    };
}

function currentLoanWeek(scope, side, row, interim) {
    const { weekStartKey: from, weekEndKey: through } = getMondaySundayWeekRange(row.hmeromhnia);
    const weekStatus = interim ? row.ergani_pipeline.interim.week_status ?? null : null;
    return { from, through, weekStatus, boundary: crossMonthObligation(scope, side, from, through) };
}

function employmentGaps(facts, finalized = false, interim = false) {
    if (!facts) return [];
    const breakdown = facts.compensation_breakdown_apologistika;
    const time = breakdown?.projection === timeProjection ? certifiedTime({ ...facts, hmeromhnia: facts.employment_time_result?.date }) : null;
    const deferred = time ? deferredWeeklyFields(time, interim) : [];
    const special = time ? specialOvertimeColumns.map(([field]) => field) : [];
    const contract = time ? projectContractExcessHours(time.result) : {};
    for (const [field, value] of Object.entries(contract)) {
        if (value === null && deferred.length) deferred.push(field);
    }
    const missing = [...requiredHours, ...special, ...Object.keys(contract)]
        .filter(key => !numeric(facts[key]) && !deferred.includes(key));
    missing.push(...requiredFlags.filter(key => typeof facts[key] !== 'boolean'));
    if (finalized && facts.employment_time_result != null && !time) missing.push('employment_time_result');
    if (time?.intervals?.some(interval =>
        interval.category === 'OVERTIME' && storedTime.pendingStatuses.includes(interval.legalStatus) &&
            !hasReviewedPayrollOvertime(interval) || interval.category === 'UNRESOLVED' && deferred.length === 0)) {
        missing.push('employment_time_result');
    }
    const completeBreakdown = Boolean(breakdown?.accumulationRule && breakdown.policyVersion && Array.isArray(breakdown.components));
    const legacyLeave = finalized && facts.employment_time_result == null && loanLeaveKind(facts) === 'daily' &&
        facts.ores_pragmatikhs_ergasias_apologistika === 0 && breakdown?.status === 'LEGACY_FALLBACK_ASSUMED';
    if (!completeBreakdown && !time && !legacyLeave) missing.push('compensation_breakdown_apologistika');
    for (const [code, keys] of premiumRequirements) {
        const applicable = keys.some(key => facts[key] > 0) || code === 'SUNDAY_HOLIDAY_PREMIUM' && time?.holiday > 0;
        if (applicable && !breakdown?.components?.some(part => part.code === code &&
            numeric(part.ratePercent) && part.policySource && (time || part.rateBasis)) &&
            !(time && time.result.date >= '2026-11-01')) missing.push(code);
    }
    return missing;
}

function scopedFrozenWeeks(snapshot, scope, side, range, certificate) {
    const employee = side.code;
    const { weekly_calculation_context: context = {}, payroll_phase_facts: phases = [], canonical_decisions: decisions = [],
        policy_context: policy = {}, weekly_settlements: settlements = [] } = snapshot;
    const weeks = new Map();
    const scoped = row => String(row.kodikos) === employee && row.ypokatasthma === scope.ypokatasthma &&
        (!row.team || row.team === scope.team) && (!row.company_kod || row.company_kod === scope.company_kod);
    for (let day = range.from; day <= range.through;) {
        const { weekStartKey: from, weekEndKey: through } = getMondaySundayWeekRange(day);
        const inside = value => value && value >= from && value <= through;
        const daily = (context.rows || []).filter(row => scoped(row) && inside(dateKeyUtc(row.hmeromhnia)));
        const calendar = (context.calendar_facts || []).filter(row =>
            row.ypokatasthma === scope.ypokatasthma && inside(dateKeyUtc(row.hmeromhnia)));
        const rowIds = new Set(daily.map(row => String(row._id)).filter(value => value !== 'undefined'));
        const protections = context.applied_transfer_protection?.executions?.filter(row =>
            rowIds.has(String(row.source_prodhlomena_oraria_id)) || rowIds.has(String(row.target_prodhlomena_oraria_id)));
        const weeklyDecisions = decisions.filter(row => row.employee_kodikos === employee &&
            row.ypokatasthma === scope.ypokatasthma && dateKeyUtc(row.week_start) === from);
        const phaseEvidence = phases.filter(row => String(row.kodikos) === employee &&
            (!row.scope?.ypokatasthma || row.scope.ypokatasthma === scope.ypokatasthma) &&
            dateKeyUtc(row.apo) && dateKeyUtc(row.eos) && dateKeyUtc(row.apo) <= through && dateKeyUtc(row.eos) >= from);
        const differences = phaseEvidence.flatMap(row => (row.weeklyCarryOverDifferences || []).filter(
            item => item.sourceWeekStart === from && item.sourceWeekEnd === through));
        const corrections = settlements.filter(row => row.employee_kodikos === employee &&
            dateKeyUtc(row.week_start) === from && dateKeyUtc(row.week_end) === through);
        weeks.set(from, { certificate, from, through, daily, calendar, protections: protections ?? null,
            decisions: weeklyDecisions, policy, corrections, boundary: crossMonthObligation(scope, side, from, through, differences) });
        const next = new Date(`${through}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        day = dateKeyUtc(next);
    }
    return weeks;
}

function describeLoanResults(rows) {
    const facts = rows.map(row => row.facts);
    const components = facts.map(fact => new Map((fact?.compensation_breakdown_apologistika?.components || [])
        .map(part => [part.code, part.ratePercent])));
    const known = new Set(columns.map(({ key }) => key));
    const available = new Set(facts.flatMap(fact => Object.keys(fact || {})));
    const dataColumns = columns.filter(({ key }) => requiredFields.has(key) || available.has(key));
    for (const key of fields.filter(key => !known.has(key) && available.has(key))) {
        if (key === 'employment_time_result') continue;
        const label = extraLabels.get(key) || key;
        const type = key.startsWith('ores_') ? 'hours' : 'text';
        dataColumns.push({ key, label, type });
    }
    const premiumColumns = [...premiumLabels].filter(([key]) => components.some(parts => parts.has(key)))
        .map(([key, label]) => ({ key, label, type: 'percent', component: true }));
    if (facts.some(fact => typeof fact?.repo_effective_identity === 'boolean')) {
        dataColumns.push({ key: 'restWorkHours', label: 'Εργασία σε ημέρα ανάπαυσης', type: 'hours', restWork: true });
    }
    const totals = {};
    for (const { key, type, restWork } of dataColumns) {
        if (!['number', 'hours', 'decimalHours'].includes(type)) continue;
        const values = facts.map(fact => restWork ? restWorkHours(fact) : fact?.[key]);
        totals[key] = values.every(numeric) ? values.reduce((total, value) =>
            total + (type === 'hours' ? Math.round(value * 60) : value), 0) : null;
    }
    return { columns: [...dataColumns, ...premiumColumns], totals, labels: Object.fromEntries([
        ...columns.map(({ key, label }) => [key, label]), ...premiumLabels,
        ['compensation_breakdown_apologistika', 'Ανάλυση προσαυξήσεων']
    ]) };
}

const extraLabels = new Map([
    ['compensation_breakdown_apologistika', 'Πιστοποιημένη ανάλυση προσαυξήσεων'],
    ['kathestos_apasxolhshs_hmeras', 'Καθεστώς απασχόλησης ημέρας'], ['perigrafh_argias', 'Περιγραφή αργίας'],
    ['egkekrimenh_anaplhrosh_apologistika', 'Εγκεκριμένη αναπλήρωση'],
    ['egkekrimena_diastimata_oroadeias_apologistika', 'Διαστήματα εγκεκριμένης ωροάδειας'],
    ['ektakta_diastimata_oroadeias_apologistika', 'Διαστήματα έκτακτης ωροάδειας'],
    ['apologistiko_biblio', 'Απολογιστικό βιβλίο'],
    ...['01', '02', '03'].flatMap((n, index) => [
        [`apo_ora_${n}`, `Προδηλωμένη έναρξη ${index + 1}`], [`eos_ora_${n}`, `Προδηλωμένη λήξη ${index + 1}`],
        [`apo_ora_${n}_apologistika`, `Απολογιστική έναρξη ${index + 1}`],
        [`eos_ora_${n}_apologistika`, `Απολογιστική λήξη ${index + 1}`],
        [`cards_apo_ora_${n}`, `Έναρξη κάρτας ${index + 1}`], [`cards_eos_ora_${n}`, `Λήξη κάρτας ${index + 1}`],
        [`dialleima_apo_ora_${n}`, `Έναρξη διαλείμματος ${index + 1}`],
        [`dialleima_eos_ora_${n}`, `Λήξη διαλείμματος ${index + 1}`]
    ])
]);

function restWorkHours(facts) {
    if (facts?.repo_effective_identity === true) return facts.ores_pragmatikhs_ergasias_apologistika ?? null;
    return facts?.repo_effective_identity === false ? 0 : null;
}

module.exports = { VERSION, PREVIOUS_VERSION, LOAN_RESULT_FIELDS: Object.freeze(fields),
    certifiedTime, loanLeaveKind, projectFrozenLoanFacts, projectInterimLoanDay, currentLoanWeek, employmentGaps,
    scopedFrozenWeeks, describeLoanResults, restWorkHours };
