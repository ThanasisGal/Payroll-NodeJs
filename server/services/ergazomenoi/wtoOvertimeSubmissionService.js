'use strict';

const crypto = require('crypto');
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { isErganiLoanDay } = require('./employmentReviewLoanOwnershipService');
const { dateKey } = require('./wtoLeaveEntitlementService');
const { validity, historyPending } = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');

const LEGAL_OVERTIME_FIELDS = Object.freeze([
    'ores_nominhs_yperorias_apologistika',
    'ores_nominhs_yperorias_nyxtas_apologistika',
    'ores_nominhs_yperorias_argion_apologistika',
    'ores_nominhs_yperorias_argion_nyxtas_apologistika'
]);
const LEGAL_OVERWORK_FIELDS = Object.freeze([
    'ores_yperergasias_apologistika',
    'ores_yperergasias_nyxtas_apologistika',
    'ores_yperergasias_argion_apologistika',
    'ores_yperergasias_argion_nyxtas_apologistika'
]);
const review = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { civilDate } = require('./employmentTimeIntervals');
const { OVERTIME_RULE_CHANGE_DATE } = require('./employmentTimeOvertimeEvidence');
const { exactProtocolSpan } = require('./wtoSubmissionCoverageService');
const CANONICAL_INTERVAL_MISSING_MESSAGE =
    'Απαιτείται εκδοσιοποιημένο αποτέλεσμα με πιστοποιημένο διάστημα και τεκμηριωμένο τρόπο δήλωσης.';
const localTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens', hourCycle: 'h23',
    hour: '2-digit', minute: '2-digit', second: '2-digit' });
const clock = value => localTime.format(value * 1000).replace(/:00$/, '');

function clean(value) { return String(value ?? '').trim(); }
function numericHours(value) {
    if (value === null || value === undefined || clean(value) === '') return 0;
    const number = Number(clean(value).replace(',', '.'));
    return Number.isFinite(number) && number >= 0 ? number : 0;
}
function sumHours(row, fields) {
    return fields.reduce((sum, field) => sum + numericHours(row?.[field]), 0);
}
function hoursToMinutes(hours) { return Math.round(numericHours(hours) * 60); }
function totalFieldMinutes(row, fields) { return hoursToMinutes(sumHours(row, fields)); }
function normalizeMinutes(value) { return ((value % 1440) + 1440) % 1440; }
function minutesToTime(value) {
    if (!Number.isSafeInteger(value)) return null;
    const normalized = normalizeMinutes(value);
    return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}
function timeToMinutes(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clean(value));
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function formatDate(value) {
    const [year, month, day] = dateKey(value).split('-');
    return `${day}/${month}/${year}`;
}
function payloadDateKey(value) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(clean(value));
    return match ? `${match[3]}-${match[2]}-${match[1]}` : clean(value);
}
function issue(kind, code, message, row = {}, details = {}) {
    return Object.freeze({ kind, code, message, source_record_id: clean(row._id),
        employee_code: clean(row.kodikos), date: row.hmeromhnia ? dateKey(row.hmeromhnia) : '',
        ...details });
}
function blocker(code, message, row, details) { return issue('BLOCKER', code, message, row, details); }
function warning(code, message, row, details) { return issue('WARNING', code, message, row, details); }

function validateIdentity(employee, row) {
    const afm = clean(employee?.afm);
    const eponymo = clean(employee?.eponymo);
    const onoma = clean(employee?.onoma);
    if (!/^\d{9}$/.test(afm)) return blocker('WTOOVA_INVALID_AFM',
        'Το ΑΦΜ πρέπει να έχει ακριβώς 9 ψηφία.', row);
    if (!eponymo || eponymo.length > 50) return blocker('WTOOVA_INVALID_SURNAME',
        'Το επώνυμο πρέπει να έχει 1 έως 50 χαρακτήρες.', row);
    if (!onoma || onoma.length > 30) return blocker('WTOOVA_INVALID_NAME',
        'Το όνομα πρέπει να έχει 1 έως 30 χαρακτήρες.', row);
    return null;
}

function buildWtoOvertimeCanonicalDataset({ sourceRows = [], employees = [], loanIntervals } = {}) {
    const employeeByCode = new Map(employees.map(employee => [clean(employee.kodikos), employee]));
    const rows = [], targets = [], blockers = [];
    const scopeDates = Map.groupBy(sourceRows, source => [clean(source.kodikos), dateKey(source.hmeromhnia)].join('|'));
    const roster = Map.groupBy(employees, employee => clean(employee.afm));
    for (const [key, sources] of scopeDates) {
        const source = sources[0];
        const employee = employeeByCode.get(clean(source.kodikos));
        if (isErganiLoanDay(source, employee, loanIntervals)) continue;
        const projection = review.read(source);
        const date = dateKey(source.hmeromhnia);
        const legacyMinutes = totalFieldMinutes(source, LEGAL_OVERTIME_FIELDS);
        const overtime = projection?.intervals?.filter(interval => interval.category === 'OVERTIME');
        const legacyOvertime = review.columns.filter(column => column.kind !== 'overwork')
            .some(column => numericHours(source[column.field]) > 0);
        if (!projection && !legacyOvertime && !sources.some(row => totalFieldMinutes(row, LEGAL_OVERTIME_FIELDS))) continue;
        if (projection?.intervals && !overtime.length && projection.legality === 0 && projection.classification === 0 &&
            projection.result.overtime?.durationSeconds === 0) continue;
        const fields = LEGAL_OVERTIME_FIELDS.map(field => validity(source, field));
        const validityLabel = fields.includes('UNAVAILABLE') ? 'UNAVAILABLE' :
            source.authoritative_source !== 'FROZEN_FINALIZED' && fields.includes('PROVISIONAL') ? 'PROVISIONAL' : 'DOCUMENTED';
        const row = { key, source_record_id: clean(source._id), employee_code: clean(source.kodikos),
            afm: clean(employee?.afm), eponymo: clean(employee?.eponymo), onoma: clean(employee?.onoma),
            date, source: source.authoritative_source || 'STORED_DAILY',
            sourceFingerprint: source.corrective_source_fingerprint ?? source.frozen_source_fingerprint ?? null,
            projection, spans: [],
            legal_overwork_minutes: projection ? (projection.grouped.overwork === null ? null : projection.grouped.overwork / 60) :
                totalFieldMinutes(source, LEGAL_OVERWORK_FIELDS),
            legal_overtime_minutes: projection ? (projection.grouped.general === null ? null : projection.grouped.general / 60) : legacyMinutes,
            result_validity: validityLabel, warning: null };
        row.legacy = !projection;
        if (row.legacy) {
            row.legacyRecorded = Object.fromEntries(review.columns.filter(column => column.kind !== 'overwork' &&
                Object.hasOwn(source, column.field)).map(column => [column.field, source[column.field]]));
            row.legacyInterval = timeToMinutes(source.apo_ora_yperories) !== null && timeToMinutes(source.eos_ora_yperories) !== null
                ? { from: source.apo_ora_yperories, to: source.eos_ora_yperories } : null;
        }
        let problem;
        if (sources.length !== 1 || (employee && roster.get(clean(employee.afm))?.length !== 1))
            problem = blocker('WTOOVA_DUPLICATE_EMPLOYEE_DATE', 'Βρέθηκαν πολλαπλές ταυτότητες για τον εργαζόμενο και την ημέρα.', source);
        else if (!employee) problem = blocker('WTOOVA_CURRENT_EMPLOYEE_NOT_FOUND', 'Δεν βρέθηκε ταυτότητα εργαζομένου.', source);
        else problem = validateIdentity(employee, source);
        if (!problem && (!projection?.intervals || projection.result.date !== date))
            problem = blocker('WTOOVA_EXACT_OVERTIME_UNAVAILABLE', CANONICAL_INTERVAL_MISSING_MESSAGE, source);
        if (problem) {
            row.warning = problem.code;
            blockers.push(problem);
        }
        rows.push(row);
        if (problem && problem.code !== 'WTOOVA_EXACT_OVERTIME_UNAVAILABLE') continue;
        if (!overtime || projection.result.date !== date) continue;
        const stale = (source.authoritative_source !== 'FROZEN_FINALIZED' && historyPending(source)) ||
            source.ergani_pipeline?.cards_pending === true ||
            source.ergani_pipeline?.calculation_pending === true || source.interim_read_only === true;
        for (const span of overtime) targets.push({ ...span, rowKey: key, afm: row.afm, date,
            certifiedStart: span.start, certifiedEnd: span.end,
            deadline: span.submissionDeadline ?? null, stale, eponymo: row.eponymo, onoma: row.onoma });
    }
    return { rows, targets, blockers };
}

function submissionState(slice, asOf) {
    if (slice.coverage === 'UNKNOWN') return 'UNKNOWN_PROTOCOL';
    if (slice.coverage === 'COVERED') return slice.timely ? 'SUBMITTED_TIMELY' : 'SUBMITTED';
    if (slice.legalStatus === 'SPECIAL_APPROVAL' || slice.submissionBasis === 'SPECIAL_APPROVAL') return 'SPECIAL_SCHEMA_PENDING';
    if (['CONFIRMED_ILLEGAL', 'BUSINESS_RULE_ILLEGAL'].includes(slice.legalStatus)) return 'CONFIRMED_VIOLATION';
    if (slice.legalStatus === 'EXPIRED_UNVERIFIED' ||
        (slice.declarationMode === 'RETROSPECTIVE' && Number.isSafeInteger(slice.deadline) && asOf >= slice.deadline))
        return 'DEADLINE_EXPIRED';
    if (slice.submissionStatus === 'ALREADY_SUBMITTED') return 'HISTORICAL_RECEIPT_UNVERIFIED';
    if (slice.stale || slice.legalStatus !== 'AWAITING_DECLARATION' || slice.submissionStatus !== 'SUBMITTABLE' ||
        slice.submissionBasis !== 'GENERAL' || slice.declarationMode !== 'RETROSPECTIVE' ||
        !Number.isSafeInteger(slice.deadline) || !Number.isSafeInteger(asOf) || asOf < slice.end) return 'LEGALITY_PENDING';
    const dailyCap = (slice.workDate < OVERTIME_RULE_CHANGE_DATE ? 180 : 240) * 60;
    const { dailyRemainingSeconds, annualRemainingSeconds } = slice.submissionBounds ?? {};
    const certifiedSeconds = slice.certifiedEnd - slice.certifiedStart;
    if (slice.dailyLimitSeconds !== dailyCap || !Number.isSafeInteger(dailyRemainingSeconds) ||
        !Number.isSafeInteger(annualRemainingSeconds) || dailyRemainingSeconds > dailyCap ||
        annualRemainingSeconds > 150 * 3600 || certifiedSeconds > dailyRemainingSeconds ||
        certifiedSeconds > annualRemainingSeconds) return 'GENERAL_LIMIT_UNVERIFIED';
    if (slice.crossesMidnight === true || slice.workDate !== slice.date || civilDate(slice.end) !== slice.date)
        return 'MIDNIGHT_SCHEMA_PENDING';
    if (slice.start % 60 !== 0 || slice.end % 60 !== 0) return 'PRECISION_SCHEMA_PENDING';
    const minuteSpan = exactProtocolSpan({ date: slice.date, from: clock(slice.start), to: clock(slice.end) });
    return minuteSpan?.start === slice.start && minuteSpan?.end === slice.end ? 'SUBMITTABLE' : 'LOCAL_TIME_SCHEMA_PENDING';
}

function completeWtoOvertimeDataset(canonical, coverage, asOf) {
    const rows = new Map(canonical.rows.map(row => [row.key, row]));
    const eligible = [];
    const dailyTotals = new Map();
    for (const slice of coverage.flat()) {
        let state = submissionState(slice, asOf);
        const length = slice.end - slice.start;
        if (state === 'SUBMITTABLE') {
            const key = slice.afm + '|' + slice.workDate;
            const next = (dailyTotals.get(key) ?? 0) + length;
            if (next > slice.dailyLimitSeconds) state = 'GENERAL_LIMIT_UNVERIFIED';
            else dailyTotals.set(key, next);
        }
        const { rowKey, start, end, premiumVariant, legalStatus, statusReason, protocols, deadline } = slice;
        const from = clock(start), to = clock(end);
        const row = rows.get(rowKey);
        row.spans.push({ start, end, from, to, endDate: civilDate(end), seconds: length, premiumVariant, legalStatus,
            statusReason, state, coverage: slice.coverage, protocols, deadline });
        if (state === 'SUBMITTABLE') eligible.push({ date: row.date, afm: row.afm, eponymo: row.eponymo, onoma: row.onoma,
            f_type: 'ΥΠ', f_from: from, f_to: to, seconds: length });
    }
    return { rows: [...rows.values()], eligible };
}

function buildWtoOvertimePayload({ canonicalRows, branch }) {
    if (!Array.isArray(canonicalRows) || canonicalRows.length === 0) return null;
    const normalizedBranch = clean(branch);
    if (!/^\d{1,5}$/.test(normalizedBranch)) throw new Error('WTOOVA_INVALID_BRANCH');
    const sorted = [...canonicalRows].sort((left, right) =>
        `${left.date}|${left.afm}|${left.f_from}`.localeCompare(`${right.date}|${right.afm}|${right.f_from}`));
    const grouped = Map.groupBy(sorted, row => row.date + '|' + row.afm);
    return { WTOS: { WTO: [{
        f_aa_pararthmatos: normalizedBranch,
        f_rel_protocol: '', f_rel_date: '', f_comments: '',
        f_from_date: formatDate(sorted[0].date),
        f_to_date: formatDate(sorted[sorted.length - 1].date),
        Ergazomenoi: { ErgazomenoiWTO: [...grouped.values()].map(([row, ...more]) => ({
            f_afm: row.afm, f_eponymo: row.eponymo, f_onoma: row.onoma,
            f_date: formatDate(row.date), ErgazomenosAnalytics: {
                ErgazomenosWTOAnalytics: [row, ...more].map(item => ({ f_type: item.f_type, f_from: item.f_from, f_to: item.f_to }))
            }
        })) }
    }] } };
}

function factKey(fact) {
    return [fact.afm, fact.eponymo, fact.onoma, fact.date, fact.type, fact.from, fact.to].join('|');
}
function sortedFacts(facts) {
    return facts.map((fact) => ({ ...fact })).sort((a, b) => factKey(a).localeCompare(factKey(b), 'el'));
}
function flattenCanonicalFacts(rows = []) {
    return sortedFacts(rows.map((row) => ({ afm: row.afm, eponymo: row.eponymo,
        onoma: row.onoma, date: row.date, type: row.f_type, from: row.f_from, to: row.f_to })));
}
function flattenPayloadFacts(payload) {
    const employees = payload?.WTOS?.WTO?.[0]?.Ergazomenoi?.ErgazomenoiWTO;
    if (!Array.isArray(employees)) return [];
    return sortedFacts(employees.flatMap((employee) =>
        (employee?.ErgazomenosAnalytics?.ErgazomenosWTOAnalytics || []).map((analytics) => ({
            afm: clean(employee.f_afm), eponymo: clean(employee.f_eponymo), onoma: clean(employee.f_onoma),
            date: payloadDateKey(employee.f_date), type: clean(analytics.f_type),
            from: clean(analytics.f_from), to: clean(analytics.f_to)
        }))));
}
function validatePayloadSchema(payload) {
    const errors = [];
    const wto = payload?.WTOS?.WTO;
    if (!Array.isArray(wto) || wto.length !== 1) return ['INVALID_WTO_ROOT'];
    const outer = wto[0];
    if (!/^\d{1,5}$/.test(clean(outer.f_aa_pararthmatos))) errors.push('INVALID_BRANCH');
    if (outer.f_rel_protocol !== '' || outer.f_rel_date !== '' || outer.f_comments !== '') {
        errors.push('INVALID_RELATION_FIELDS');
    }
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(clean(outer.f_from_date)) ||
        !/^\d{2}\/\d{2}\/\d{4}$/.test(clean(outer.f_to_date))) errors.push('INVALID_OUTER_DATES');
    const employees = outer?.Ergazomenoi?.ErgazomenoiWTO;
    if (!Array.isArray(employees) || employees.length === 0) return [...errors, 'INVALID_EMPLOYEES'];
    for (const employee of employees) {
        if (!/^\d{9}$/.test(clean(employee.f_afm))) errors.push('INVALID_AFM');
        if (!clean(employee.f_eponymo) || clean(employee.f_eponymo).length > 50) errors.push('INVALID_SURNAME');
        if (!clean(employee.f_onoma) || clean(employee.f_onoma).length > 30) errors.push('INVALID_NAME');
        if (!/^\d{2}\/\d{2}\/\d{4}$/.test(clean(employee.f_date))) errors.push('INVALID_DATE');
        const analytics = employee?.ErgazomenosAnalytics?.ErgazomenosWTOAnalytics;
        if (!Array.isArray(analytics) || !analytics.length) {
            errors.push('INVALID_ANALYTICS_COUNT'); continue;
        }
        let last = -1;
        for (const item of analytics) {
            if (item.f_type !== 'ΥΠ') errors.push('INVALID_TYPE');
            const from = timeToMinutes(item.f_from), to = timeToMinutes(item.f_to);
            if (from === null || to === null || to <= from || from < last) errors.push('INVALID_INTERVAL');
            last = to;
        }
    }
    return [...new Set(errors)];
}
function validateWtoOvertimeParity(canonicalRows, payload) {
    const canonicalFacts = flattenCanonicalFacts(canonicalRows);
    const payloadFacts = flattenPayloadFacts(payload);
    const outer = payload?.WTOS?.WTO?.[0];
    const dates = (canonicalRows || []).map((row) => row.date).sort();
    const expectedFrom = dates.length ? formatDate(dates[0]) : '';
    const expectedTo = dates.length ? formatDate(dates[dates.length - 1]) : '';
    const schemaErrors = validatePayloadSchema(payload);
    const exact = canonicalFacts.length > 0 && schemaErrors.length === 0 &&
        clean(outer?.f_from_date) === expectedFrom && clean(outer?.f_to_date) === expectedTo &&
        JSON.stringify(canonicalFacts) === JSON.stringify(payloadFacts);
    return Object.freeze({ exact, valid: exact, canonical_facts: canonicalFacts,
        payload_facts: payloadFacts, schema_errors: schemaErrors,
        expected_from_date: expectedFrom, expected_to_date: expectedTo });
}
function buildWtoOvertimePayloadFingerprint({ team, company, branch, payload }) {
    return crypto.createHash('sha256').update(JSON.stringify(canonicalize({
        team, company, branch, submission_code: 'WTOOvA', payload
    }))).digest('hex');
}

module.exports = {
    LEGAL_OVERTIME_FIELDS, LEGAL_OVERWORK_FIELDS, CANONICAL_INTERVAL_MISSING_MESSAGE, hoursToMinutes, totalFieldMinutes,
    minutesToTime, timeToMinutes, buildWtoOvertimeCanonicalDataset, buildWtoOvertimePayload,
    flattenCanonicalFacts, flattenPayloadFacts, validatePayloadSchema, completeWtoOvertimeDataset,
    validateWtoOvertimeParity, buildWtoOvertimePayloadFingerprint, formatDate
};
