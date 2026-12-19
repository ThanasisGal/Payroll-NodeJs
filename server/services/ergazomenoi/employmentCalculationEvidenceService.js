'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { calculateEmploymentTime, CONTRACT_EXCESS_FROM } = require('./employmentTimeCalculationService');
const { instant, civilDate, addDays, monday, uniqueLocalMinute } = require('./employmentTimeIntervals');
const { resolveCardPairVerification } = require('./apasxoliseisCardPairResolverService');
const { getPayrollCalculationIntervals } = require('./apasxoliseisWeeklyIllegalOvertimeCalculationService');
const { isApprovedOrphanResolution } = require('./apasxoliseisOrphanCardResolutionService');
const { isApprovedHrDailyActualWorkResolution } = require('./apasxoliseisHrDailyActualWorkResolutionService');
const { isApprovedZeroLengthResolution } = require('./apasxoliseisZeroLengthCardResolutionContract');
const { resolveEmploymentTypeSemantics } = require('../../utils/ergazomenoi/employmentTypeSemantics');
const { normalizeWeeklyWorkdaysValue } = require('../../utils/ergazomenoi/getOrarioTermsForDate');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { createEmploymentTimeEvidenceWorkspace, calculateIncrementalEmploymentTime, restFacts } =
    require('./employmentTimeIncrementalEvidence');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');

const isolatedRun = new AsyncLocalStorage();
const normalRun = new AsyncLocalStorage();
const batchMetadata = new WeakMap();
const FLAG = 'EMPLOYMENT_TIME_CALCULATION_V2';

function calculationError(code) {
    return Object.assign(new Error(code), { code });
}

function assertDisconnected() {
    if (require('mongoose').connections.some(connection => connection.readyState !== 0))
        throw calculationError('EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION');
}

function withSyntheticEmploymentTimeCalculation(options, work) {
    if (!process.env.NODE_TEST_CONTEXT) throw calculationError('EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION');
    assertDisconnected();
    return runEmploymentTimeCalculation(options, work);
}

function withIsolatedEmploymentTimeCalculation({ database, ...options }, work) {
    const { assertEmploymentTimeTestDatabase } = require('./employmentTimeIsolatedDatabase');
    assertEmploymentTimeTestDatabase(database, [options.model, ...Object.values(options.evidenceReadOptions?.models ?? {})]);
    if (options.overtimeApprovalStore && options.overtimeApprovalStore.database !== database)
        throw calculationError('EMPLOYMENT_TIME_APPROVAL_STORE_REQUIRES_ISOLATION');
    return runEmploymentTimeCalculation({ ...options, database }, work);
}

function runEmploymentTimeCalculation({ asOf, model, loadEvidenceBatch, correctiveEvidenceByEmployee,
    evidenceReadOptions, workspace, database, overtimeApprovalStore, overtimeApprovalAudit }, work) {
    const enabled = process.env[FLAG]?.toLowerCase() === 'true';
    const load = loadEvidenceBatch || (evidenceReadOptions && (input =>
        require('./employmentTimeEvidenceReadService').loadEmploymentTimeEvidence({ ...evidenceReadOptions, ...input })));
    const cache = workspace || (evidenceReadOptions && createEmploymentTimeEvidenceWorkspace());
    if (overtimeApprovalStore && !database) throw calculationError('EMPLOYMENT_TIME_APPROVAL_STORE_REQUIRES_ISOLATION');
    const approvalContext = overtimeApprovalStore && { store: overtimeApprovalStore, audit: overtimeApprovalAudit };
    const batch = (load || approvalContext) && (async input => {
        const [supplied, approvalPlan] = await Promise.all([
            load?.(input),
            approvalContext?.store.preview({ ...input, employeeIds: input.employeeCodes })
        ]);
        if (!(supplied instanceof Map) && supplied != null) return supplied;
        if (!cache && !approvalPlan) return supplied;
        // A per-invocation map keeps one caller's authorization and reuse
        // metadata separate even if its fixture map is shared.
        const evidence = new Map(supplied);
        const { team, company_kod, ypokatasthma } = input.scope;
        if (approvalContext) approvalContext.preview = approvalPlan;
        batchMetadata.set(evidence, { workspace: cache, approvalPlan, establishmentId: ypokatasthma,
            correctionDays: new Set((input.corrections ?? []).map(item => JSON.stringify([item.employee_kodikos, item.date]))),
            scopeKey: JSON.stringify([team, company_kod, ypokatasthma,
            evidenceReadOptions?.environment ?? null, evidenceReadOptions?.sourceIdentity ?? null]) });
        return evidence;
    });
    return isolatedRun.run({ enabled, asOf: instant(asOf), model, loadEvidenceBatch: batch, correctiveEvidenceByEmployee,
        database, overtimeApprovals: approvalContext }, work);
}

function employmentTimeCalculationContext(model) {
    const context = isolatedRun.getStore();
    if (!context?.enabled) {
        const normal = normalRun.getStore();
        if (normal && model && model !== normal.model) throw calculationError('EMPLOYMENT_TIME_NORMAL_SCOPE_MISMATCH');
        return normal ?? null;
    }
    if (model && model !== context.model && (!context.database ||
        require('./employmentInterimReviewService').interimCalculationSourceModel(model) !== context.model))
        throw calculationError('EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION');
    if (context.database) {
        require('./employmentTimeIsolatedDatabase').assertEmploymentTimeTestDatabase(context.database, [context.model]);
    } else {
        assertDisconnected();
        if (model?.modelName || model?.db) throw calculationError('EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION');
    }
    return context;
}

function withNormalEmploymentTimeCalculation({ scope, model, asOf, calculatePayableEvidence }, work) {
    const invalidEvidence = () => Object.assign(new Error('Δεν επαληθεύτηκαν τα τεκμήρια του Υπολογισμού Απασχολήσεων.'), {
        code: 'EMPLOYMENT_TIME_NORMAL_EVIDENCE_INVALID', statusCode: 409
    });
    if (!model?.db || model.db !== require('mongoose').connection || model.db.readyState !== 1 ||
        normalRun.getStore() || isolatedRun.getStore()) throw calculationError('EMPLOYMENT_TIME_NORMAL_SCOPE_MISMATCH');
    const first = dateKeyUtc(scope.period_start), last = dateKeyUtc(scope.period_end);
    const from = monday(first);
    const loadEvidenceBatch = async ({ scope: requested, employeeCodes, from: start, through, ...options }) => {
        if (!['team', 'company_kod', 'ypokatasthma'].every(key => String(requested[key]) === String(scope[key])) ||
            dateKeyUtc(requested.period_start) !== first || dateKeyUtc(requested.period_end) !== last ||
            start < from || through > last) throw calculationError('EMPLOYMENT_TIME_NORMAL_SCOPE_MISMATCH');
        const evidence = await require('./employmentTimeEvidenceReadService').loadEmploymentTimeEvidence({
            ...options, scope, employeeCodes, from: start, through, asOf,
            environment: process.env.ERGANI_ENV?.toLowerCase(), calculatePayableEvidence
        });
        for (const code of employeeCodes) {
            const employeeEvidence = evidence.get(code);
            const days = employeeEvidence?.contextualByDate;
            if (!days) throw invalidEvidence();
            for (const [date, fact] of days) {
                if (date < start || date > through) continue;
                const cycles = employeeEvidence.employmentCycles;
                if (fact.blocked === 'FROZEN_EVIDENCE_UNVERIFIED' && date < first && cycles?.length &&
                    !cycles.some(cycle => date >= cycle.hire_date && (!cycle.departure_date || date <= cycle.departure_date))) {
                    days.delete(date);
                    continue;
                }
                if (fact.blocked) throw invalidEvidence();
                if (date < first && fact.source?.kind !== 'VERIFIED_FROZEN') days.delete(date);
            }
        }
        return evidence;
    };
    return normalRun.run({ normal: true, model, asOf, loadEvidenceBatch,
        scope: Object.freeze({ team: scope.team, company_kod: String(scope.company_kod),
            ypokatasthma: scope.ypokatasthma, period_start: first, period_end: last }) }, work);
}

function restrictHistoricalEmploymentTimeEvidence(supplied, employeeCodes, periodStart, frozenRows) {
    const evidence = new Map(supplied);
    const metadata = batchMetadata.get(supplied);
    if (metadata) batchMetadata.set(evidence, metadata);
    const frozen = new Map(frozenRows.map(row => [`${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`, row]));
    for (const code of employeeCodes) {
        const existing = evidence.get(code);
        const days = new Map([...existing?.contextualByDate ?? []].filter(([date]) => date >= periodStart));
        for (let date = monday(periodStart); date < periodStart; date = addDays(date, 1)) {
            const row = frozen.get(`${code}|${date}`);
            days.set(date, row ? { row, profile: row.effective_profile_resolved,
                source: { kind: 'VERIFIED_FROZEN', reference: String(row._id) } }
                : { blocked: 'FROZEN_EVIDENCE_UNVERIFIED' });
        }
        evidence.set(code, { ...existing, contextualByDate: days });
    }
    return evidence;
}

function isLoanEmploymentTimeRow(row) {
    return row.employment_loan_received === true || isReceivedLoan(row);
}

function isProtectedEmploymentTimeRow(row) {
    return row.is_locked === true || isLoanEmploymentTimeRow(row);
}

function legacyCardEvidence(row, profile, date, sourceRef) {
    const verified = resolveCardPairVerification(row);
    const zeroLengthApproved = isApprovedZeroLengthResolution(row);
    const corrected = isApprovedOrphanResolution(row) || isApprovedHrDailyActualWorkResolution(row) || zeroLengthApproved;
    const hasConfirmedZero = row.ergani_pipeline?.cards_pending === false;
    const hasUsableCards = verified.hasCompleteCardEvidence || corrected;
    const coverage = (corrected && hasUsableCards) ||
        (!verified.hasUnresolvedCardEvidence && (hasUsableCards || hasConfirmedZero));
    if (!hasUsableCards) return { intervals: [], coverage: coverage ? 'CERTIFIED' : 'UNKNOWN' };
    // A row without usable raw pairs must carry a verified correction before
    // accounting intervals can be used as evidence of actual attendance.
    const input = !zeroLengthApproved && row.zero_length_card_resolution
        ? { ...row, zero_length_card_resolution: null } : row;
    const work = getPayrollCalculationIntervals(input, profile);
    const intervals = work.flatMap(({ start, end }) => {
        const first = uniqueLocalMinute(date, start);
        const last = uniqueLocalMinute(date, end);
        return first === null || last === null ? [] : [{
            start: first, end: last, workDate: date, sourceRef, precision: 'EXACT_MINUTES'
        }];
    });
    const complete = coverage && intervals.length === work.length;
    return { intervals, coverage: complete ? 'CERTIFIED' : 'UNKNOWN',
        reason: !complete ? 'CARD_INTERVAL_EVIDENCE_INCOMPLETE' : null };
}

const HISTORICAL_GENERAL_COMPATIBILITY = 'RECORDED_WORK_TERMS_GENERAL_COMPATIBILITY';

function historicalTerms(profile, { frozen = false } = {}) {
    if (!profile || profile.resolution_blocked || profile.history_terms_unavailable ||
        profile.legacy_fallback_status === 'LEGACY_FALLBACK_ASSUMED')
        return null;
    const semantic = resolveEmploymentTypeSemantics(profile);
    if (semantic.status !== 'RESOLVED') return null;
    const type = { 0: 'FULL', 1: 'PARTIAL', 2: 'ROTATIONAL' }[semantic.effectiveValue];
    const workdays = Number(profile.hmeres_ergasias_ebdomadas);
    if (![5, 6].includes(workdays)) return null;
    const recorded = frozen ? null : profile.recordedWorkTerms;
    // Keep the existing documented employee category when the historical row
    // leaves that field empty. This does not certify any special approval.
    const hotelCategory = recorded?.eidikh_kathgoria_ergazomenoy || profile.eidikh_kathgoria_ergazomenoy;
    if (type === 'FULL' && workdays === 5 && hotelCategory === '0009') return { type, workdays, regime: 'HOTEL' };
    // Only the active historical contract may establish the general regime.
    const weeklyRaw = recorded?.ores_ergasias_ebdomadas;
    const weeklyHours = ['number', 'string'].includes(typeof weeklyRaw)
        ? Number(String(weeklyRaw).replace(',', '.')) : NaN;
    const recordedType = recorded && resolveEmploymentTypeSemantics(recorded);
    if (profile.istorikoId && recordedType?.status === 'RESOLVED' &&
        recordedType.effectiveValue === semantic.effectiveValue &&
        normalizeWeeklyWorkdaysValue(recorded.hmeres_ergasias_ebdomadas) === workdays &&
        Number.isFinite(weeklyHours) && weeklyHours > 0 && (type !== 'FULL' || weeklyHours === 40)) {
        return { type, workdays, regime: 'GENERAL', regimeSource: HISTORICAL_GENERAL_COMPATIBILITY };
    }
    return { type, workdays, regime: null };
}

const frozenWorkRoles = new Set(['REGULAR', 'REST', 'SIXTH', 'SEVENTH']);
const frozenLegacyRoles = Object.freeze({ SIXTH: 'SIXTH', SIXTH_DAY: 'SIXTH', SIXTH_DAY_WITH_ILLEGAL_OVERTIME: 'SIXTH',
    SEVENTH: 'SEVENTH', SEVENTH_DAY: 'SEVENTH', SEVENTH_DAY_ILLEGAL_OVERTIME: 'SEVENTH' });
const frozenVariants = ['', '_nyxtas', '_argion', '_argion_nyxtas'];
const storedSeconds = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const storedHours = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? storedSeconds(Math.round(value * 3600)) : null;
const hasAnnualLeave = row => row.adeia_apologistika === true && row.kathgoria_adeias_apologistika === 'ΑΔΚΑΝ';

function legacyBucket(row, category) {
    const values = frozenVariants.map(variant => storedHours(row[`ores_${category}${variant}_apologistika`]));
    return values.includes(null) ? null : values.reduce((total, seconds) => total + seconds, 0);
}

function readFrozenEntry(entry, date) {
    const { row, holidays = [] } = entry;
    const saved = row.employment_time_result?.date === date ? row.employment_time_result : null;
    const input = row.employment_time_result?.provenance?.input;
    const verifiedInput = input?.verified === true && input.reference && input.coverage === 'CERTIFIED' ? input : null;
    const usable = intervals => Array.isArray(intervals) && intervals.every(interval => {
        const { start, end, sourceRef } = interval;
        return Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start && sourceRef;
    });
    const exact = usable(saved?.intervals) && saved.intervals.reduce((sum, span) => sum + span.end - span.start, 0) === saved.actualSeconds
        ? saved.intervals : null;
    const inputIntervals = usable(verifiedInput?.intervals) ? verifiedInput.intervals : null;
    const actualSeconds = storedSeconds(saved?.actualSeconds) ?? storedHours(row.ores_pragmatikhs_ergasias_apologistika) ??
        (inputIntervals && !verifiedInput.breaks?.length ? inputIntervals.reduce((sum, span) => sum + span.end - span.start, 0) : null);
    const savedRole = frozenWorkRoles.has(saved?.dayRole) ? saved.dayRole : null;
    const finalCategory = row.kathgoria_ergasias_apologistika;
    const classification = finalCategory === 'ΕΡΓ' ? 'WORK' : row.adeia_apologistika === true ? 'LEAVE'
        : row.astheneia_apologistika === true ? 'SICKNESS' : row.apousia_apologistika === true ? 'ABSENCE'
            : finalCategory === 'ΜΕ' ? 'NON_WORK' : row.repo_apologistika === true || finalCategory === 'ΑΝ' ? 'REST' : null;
    const exceptionalRole = frozenLegacyRoles[row.sixth_seventh_classification] ||
        (['SIXTH', 'SEVENTH'].includes(savedRole) ? savedRole : null);
    const role = classification === 'WORK' ? exceptionalRole || 'REGULAR'
        : classification ? 'REST' : exceptionalRole || savedRole || verifiedInput?.role || 'UNKNOWN';
    const legal = legacyBucket(row, 'nominhs_yperorias');
    const illegal = legacyBucket(row, 'paranomhs_yperorias');
    const special = legacyBucket(row, 'eidika_egkekrimenhs_yperorias');
    const overtime = exact?.filter(span => span.category === 'OVERTIME');
    const exactDuration = spans => spans.reduce((sum, span) => sum + span.end - span.start, 0);
    const hasUnallocatedOvertime = exact?.some(span => span.category === 'UNRESOLVED' && span.possibleCategories?.includes('OVERTIME'));
    const recordedOvertime = storedSeconds(saved?.categories?.OVERTIME) ??
        (legal !== null && illegal !== null && special !== null ? legal + illegal + special : null);
    const dailyOvertime = overtime && !hasUnallocatedOvertime && overtime.every(span => typeof span.dailyOvertime === 'boolean')
        ? exactDuration(overtime.filter(span => span.dailyOvertime)) : recordedOvertime === 0 ? 0 : null;
    const annualConfirmed = overtime ? exactDuration(overtime.filter(span => span.legalStatus === 'CONFIRMED_LEGAL' &&
        span.overtimeOrigin !== 'SEVENTH_DAY')) : legal;
    const annualPossible = overtime && !hasUnallocatedOvertime ? exactDuration(overtime.filter(span =>
        !['CONFIRMED_ILLEGAL', 'BUSINESS_RULE_ILLEGAL'].includes(span.legalStatus) && span.overtimeOrigin !== 'SEVENTH_DAY'))
        : recordedOvertime;
    const frozenContext = { classification, actualSeconds, dailyOvertime, recordedOvertime, annualConfirmed, annualPossible,
        overworkSeconds: storedSeconds(saved?.categories?.OVERWORK) ?? legacyBucket(row, 'yperergasias') };
    return { day: { date, role, terms: verifiedInput?.terms || historicalTerms(entry.profile, { frozen: true }), coverage: 'CERTIFIED',
        annualLeave: classification === 'LEAVE' && hasAnnualLeave(row),
        intervals: exact ?? (inputIntervals && !verifiedInput.breaks?.length ? inputIntervals : []), frozenContext,
        declaredSeconds: saved?.declaredSeconds ?? declaredScheduleSeconds(row, date),
        recognizedSeconds: saved?.recognizedSeconds ?? verifiedInput?.recognizedSeconds ?? null,
        payableSeconds: saved?.payableSeconds ?? verifiedInput?.payableSeconds ?? storedHours(row.ores_ergasias_apologistika) },
    entry, holidays, breaks: [], source: { origin: entry.origin, reference: String(row._id || ''),
        ...(entry.source ? { authority: entry.source } : {}) } };
}

function readEntry(entry, evidence) {
    const { row, profile, origin, holidays = [] } = entry;
    const date = dateKeyUtc(row.hmeromhnia);
    if (origin === 'VERIFIED_FROZEN') return readFrozenEntry(entry, date);
    const sourceRef = String(row._id || '');
    const recorded = evidence;
    const certified = recorded?.verified === true && recorded.reference;
    const hasHistoricalBreak = profile && !profile.history_terms_unavailable && !profile.resolution_blocked &&
        profile.legacy_fallback_status !== 'LEGACY_FALLBACK_ASSUMED' &&
        (profile.dialleima_se_lepta === 0 || (profile.dialleima_se_lepta != null &&
            typeof profile.dialleima_entos_ektos_orarioy === 'boolean'));
    const minuteEvidence = () => legacyCardEvidence(row, profile, date, sourceRef);
    const cards = resolveCardPairVerification(row);
    let intervalEvidence;
    if (certified && !entry.cardIntervalsChanged && Array.isArray(recorded.intervals)) {
        intervalEvidence = { intervals: recorded.intervals, coverage: recorded.coverage ?? 'UNKNOWN' };
    } else if (entry.source?.kind === 'OPEN' && !hasHistoricalBreak) {
        if (cards.hasCompleteCardEvidence && !isApprovedOrphanResolution(row) && !isApprovedHrDailyActualWorkResolution(row) &&
            !isApprovedZeroLengthResolution(row)) {
            const presence = cards.completePairs.flatMap(pair => {
                const start = uniqueLocalMinute(date, pair.startMinutes);
                const end = uniqueLocalMinute(date, pair.startMinutes + pair.durationMinutes);
                return start != null && end != null ? [{ start, end, sourceRef, precision: 'EXACT_MINUTES' }] : [];
            });
            intervalEvidence = { intervals: [], coverage: 'UNKNOWN', reason: 'HISTORICAL_BREAK_UNVERIFIED', presence };
        } else intervalEvidence = minuteEvidence();
    } else intervalEvidence = minuteEvidence();
    let terms = certified && recorded.terms ? recorded.terms : historicalTerms(profile);
    if (certified && recorded.terms && recorded.terms.regime == null) {
        const historical = historicalTerms(profile);
        if (historical?.regime && terms.type === historical.type && terms.workdays === historical.workdays) {
            terms = { ...historical, ...recorded.terms, regime: historical.regime };
        }
    }
    const hasWork = intervalEvidence.intervals.length > 0;
    const declaredRest = row.repo === true || row.repo_apologistika === true || row.kathgoria_ergasias === 'ΑΝ';
    const hasSchedule = (certified && recorded.declaredSeconds > 0) || Number(row.ores_ergasias) > 0 || ['01', '02', '03'].some(slot =>
        [row[`apo_ora_${slot}`], row[`eos_ora_${slot}`]].some(value => String(value ?? '').trim()));
    // A non-work marker on an empty declaration cannot override certified
    // attendance. Keep explicit rest and confirmed exceptional day roles.
    const undeclaredWork = !declaredRest && !hasSchedule && hasWork && intervalEvidence.coverage === 'CERTIFIED';
    const rest = !undeclaredWork && (declaredRest || row.kathgoria_ergasias === 'ΜΕ');
    const certifiedHotelRestWork = terms?.regime === 'HOTEL' && intervalEvidence.coverage === 'CERTIFIED' &&
        hasWork && row.repo_apologistika === false;
    const recordedRole = certified && !entry.cardIntervalsChanged ? recorded.role : null;
    const role = (undeclaredWork && recordedRole === 'UNKNOWN' ? null : recordedRole) ||
        (rest ? (hasWork ? 'UNKNOWN' : 'REST') : 'REGULAR');
    const payable = origin === 'OPEN' && !entry.cardIntervalsChanged && intervalEvidence.coverage === 'CERTIFIED' &&
        entry.payable?.actualSeconds === intervalEvidence.intervals.reduce((seconds, item) =>
            seconds + instant(item.end) - instant(item.start), 0) ? entry.payable : null;
    const recordedPay = certified && !entry.cardIntervalsChanged ? recorded : null;
    const declaredSeconds = undeclaredWork ? null : certified ? recorded.declaredSeconds : declaredScheduleSeconds(row, date);
    if (date >= CONTRACT_EXCESS_FROM && terms?.regime === 'GENERAL' && terms.type === 'FULL' && terms.agreedSeconds == null) {
        const dailyHours = profile?.recordedWorkTerms?.mo_oron_hmerhsias_ergasias;
        const documentedDaySeconds = dailyHours == null ? null : Math.round(Number(String(dailyHours).replace(',', '.')) * 3600);
        // An average in historical terms is not a daily distribution on its own.
        if (documentedDaySeconds > 0 && documentedDaySeconds === declaredSeconds) terms = { ...terms, documentedDaySeconds };
    }
    const day = { ...intervalEvidence, date, terms, role,
        annualLeave: hasAnnualLeave(row) && row.repo_apologistika !== true,
        hotelWorkedDeclaredRest: rest && certifiedHotelRestWork,
        declaredSeconds,
        recognizedSeconds: recordedPay?.recognizedSeconds ?? payable?.recognizedSeconds ?? null,
        payableSeconds: recordedPay?.payableSeconds ?? payable?.payableSeconds ?? null,
        ...(certified ? { sixthKind: recorded.sixthKind, sixthEvidence: recorded.sixthEvidence,
            hotelEvidence: recorded.hotelEvidence, arrangement: recorded.arrangement } : {}) };
    return { day, entry, holidays,
        breaks: certified && !entry.cardIntervalsChanged ? recorded.breaks ?? [] : [],
        source: { origin, reference: certified ? recorded.reference : sourceRef,
            profileReference: profile?.istorikoId ? String(profile.istorikoId) : null,
            ...(terms?.regimeSource === HISTORICAL_GENERAL_COMPATIBILITY ? { regimeSource: terms.regimeSource } : {}),
            reason: intervalEvidence.reason ?? null,
            ...(entry.source ? { authority: entry.source } : {}),
            ...(intervalEvidence.presence ? { verifiedPresence: intervalEvidence.presence } : {}),
            ...(payable && recordedPay?.payableSeconds == null ? { payable } : {}),
            ...(certified && !entry.cardIntervalsChanged ? { input: recorded } : {}) } };
}

function declaredScheduleSeconds(row, date) {
    const intervals = [];
    for (const slot of ['01', '02', '03']) {
        const from = row[`apo_ora_${slot}`], to = row[`eos_ora_${slot}`];
        if (!from && !to) continue;
        const minute = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '')
            ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;
        const first = minute(from), last = minute(to);
        if (first === null || last === null || first === last) return null;
        const start = uniqueLocalMinute(date, first), end = uniqueLocalMinute(date, last + (last < first ? 1440 : 0));
        if (start == null || end == null) return null;
        intervals.push({ start, end });
    }
    if (!intervals.length) return row.repo === true || ['ΑΝ', 'ΜΕ'].includes(row.kathgoria_ergasias) ? 0 : null;
    intervals.sort((a, b) => a.start - b.start);
    if (intervals.some((item, index) => index > 0 && item.start < intervals[index - 1].end)) return null;
    return intervals.reduce((sum, item) => sum + item.end - item.start, 0);
}

function applyContractCalendar(days, cycles, from, through) {
    if (!cycles?.length || through < CONTRACT_EXCESS_FROM) return;
    for (let week = monday(from); week <= through; week = addDays(week, 7)) {
        const sunday = addDays(week, 6);
        if (sunday < CONTRACT_EXCESS_FROM) continue;
        const covering = cycles.filter(cycle => cycle.hire_date <= sunday &&
            (!cycle.departure_date || cycle.departure_date >= week));
        if (covering.length !== 1) continue;
        const { hire_date: hire, departure_date: departure } = covering[0];
        const shortened = hire > week || Boolean(departure && departure < sunday);
        for (let date = week; date <= sunday; date = addDays(date, 1)) {
            const item = days.get(date);
            if (date < hire || departure && date > departure) {
                if (!item || item.day.coverage === 'OUTSIDE') days.set(date, { day: {
                    date, coverage: 'OUTSIDE', role: 'UNKNOWN', intervals: [], verifiedContractOutside: true
                } });
            } else if (item && ['OPEN', 'OPEN_CONTEXT'].includes(item.entry?.origin)) {
                item.day.contractExcessWeek = shortened;
            }
        }
    }
}

// One batch input per authorized group. Every call composes the current evidence
// afresh, so an unavailable checkpoint never becomes a cached zero balance.
function buildEmploymentTimeResults({ entries, frozenRows = [], evidenceByEmployee = new Map(),
    outsideDays = new Map(), from, through, asOf }) {
    const groups = new Map();
    const results = new Map();
    for (const entry of entries) {
        const code = String(entry.row.kodikos);
        if (!groups.has(code)) groups.set(code, new Map());
    }
    const add = entry => {
        const { row, origin } = entry;
        const byDate = groups.get(String(row.kodikos));
        if (!byDate || isLoanEmploymentTimeRow(row)) return;
        const date = dateKeyUtc(row.hmeromhnia);
        if (!date) throw calculationError('EMPLOYMENT_TIME_INVALID_SOURCE_DATE');
        if (date < from || date > through) return;
        const previous = byDate.get(date);
        if (previous?.origin === 'VERIFIED_FROZEN' && origin !== 'VERIFIED_FROZEN') return;
        if (previous) throw calculationError('EMPLOYMENT_TIME_DUPLICATE_SOURCE_DAY');
        byDate.set(date, entry);
    };
    for (const row of frozenRows) add({ row, profile: row.effective_profile_resolved,
        origin: 'VERIFIED_FROZEN', holidays: row.argia_apologistika === true || row.argia === true
            ? [dateKeyUtc(row.hmeromhnia)] : [] });
    for (const entry of entries) add(entry);

    const metadata = batchMetadata.get(evidenceByEmployee);
    for (const code of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
        const byDate = groups.get(code);
        const supplied = evidenceByEmployee.get(code);
        const evidenceDays = supplied?.attendanceByDate ?? new Map();
        const days = new Map();
        const holidaySet = new Set();
        for (const [date, source] of supplied?.contextualByDate ?? []) {
            if (source.blocked) {
                if (source.blocked === 'DUPLICATE_ACTIVE_DAY') throw calculationError('EMPLOYMENT_TIME_DUPLICATE_SOURCE_DAY');
                byDate.delete(date);
                continue;
            }
            const existing = byDate.get(date);
            if (existing?.origin === 'CORRECTIVE_FROZEN' && date >= from) continue;
            if (source.source.kind === 'VERIFIED_FROZEN') {
                byDate.set(date, { ...source, origin: 'VERIFIED_FROZEN',
                    holidays: source.row.argia_apologistika === true || source.row.argia === true ? [date] : [] });
            } else if (!existing) {
                byDate.set(date, { ...source, origin: 'OPEN_CONTEXT',
                    holidays: source.row.argia === true ? [date] : [] });
            } else {
                if (String(existing.row._id) !== String(source.row._id))
                    throw calculationError('EMPLOYMENT_TIME_EVIDENCE_IDENTITY_CHANGED');
                byDate.set(date, { ...existing, source: source.source, profile: source.profile, payable: source.payable });
            }
        }
        for (const [date, entry] of byDate) {
            const item = readEntry(entry, evidenceDays.get(date));
            days.set(date, item);
            for (const holiday of item.holidays) holidaySet.add(holiday);
        }
        for (const [date, item] of days) {
            if (item.entry.origin === 'VERIFIED_FROZEN') {
                holidaySet.delete(date);
                if (item.holidays.includes(date)) holidaySet.add(date);
            }
        }
        for (const date of outsideDays.get(code) ?? []) {
            if (!days.has(date)) days.set(date, { day: { date, coverage: 'OUTSIDE', role: 'UNKNOWN', intervals: [] } });
        }
        applyContractCalendar(days, supplied?.employmentCycles, from, through);
        const overtime = supplied?.overtimeByStart?.get(from) ?? supplied?.overtime;
        const approvalPlan = metadata?.approvalPlan;
        const estimationInput = { days, holidays: holidaySet, overtime, from, through, asOf,
            rest: supplied?.contextualByDate ? date => restFacts(days, date) : null,
            ...metadata, code, supplied };
        if (approvalPlan) {
            const establishmentId = String(metadata.establishmentId);
            const approvals = approvalPlan.candidates(code, establishmentId);
            const unverifiedApprovals = approvalPlan.unverifiedCandidates(code, establishmentId);
            const { applyAbsenceCoverage } = require('./employmentOvertimeAbsenceEvidence');
            const withApprovals = evidence => ({
                ...applyAbsenceCoverage(evidence, approvalPlan.absenceCoverage.get(code)), approvals, unverifiedApprovals
            });
            estimationInput.overtime = withApprovals(overtime);
            estimationInput.supplied = { ...supplied, overtime: withApprovals(supplied?.overtime),
                overtimeByStart: supplied?.overtimeByStart && new Map([...supplied.overtimeByStart].map(
                    ([date, evidence]) => [date, withApprovals(evidence)])) };
            estimationInput.allocateApproval = (part, candidates) => {
                const item = days.get(part.date);
                if (!item || ['VERIFIED_FROZEN', 'OPEN_CONTEXT'].includes(item.entry.origin)) return [];
                if (item.entry.origin === 'CORRECTIVE_FROZEN') {
                    if (!metadata.correctionDays.has(JSON.stringify([code, part.date]))) return [];
                } else if (isProtectedEmploymentTimeRow(item.entry.row)) return [];
                return approvalPlan.allocate({ employeeId: code, establishmentId, rowId: String(item.entry.row._id),
                    start: part.start, end: part.end }, candidates.map(candidate => candidate.sourceRef));
            };
        }
        const estimate = calculateEmployeeTime(estimationInput);
        for (const [id, result] of estimate) results.set(id, result);
    }
    return results;
}

function calculateEmployeeTime(input) {
    if (input.workspace) return calculateIncrementalEmploymentTime(input, calculateEmployeeRange);
    return calculateEmployeeRange(input);
}

function frozenEmploymentTimeDayProof(row) {
    // The branch-scoped reader may supply the company identity from the envelope.
    const { company_kod, ...record } = row;
    return hashCanonical(record);
}

function calculateFrozenOnlyEmploymentWeek({ week, frozenRows, outside, asOf }) {
    const sunday = addDays(week, 6);
    const frozen = frozenRows.map(row => readFrozenEntry({ row, profile: row.effective_profile_resolved,
        origin: 'VERIFIED_FROZEN' }, dateKeyUtc(row.hmeromhnia)).day);
    const days = [...frozen, ...outside.map(date => ({ date, coverage: 'OUTSIDE', role: 'UNKNOWN' }))];
    const [settlement] = calculateEmploymentTime({ from: week, through: sunday, days, intervals: [],
        evidence: { asOf } }).weeks;
    return settlement;
}

function calculateEmployeeRange({ days, holidays, overtime, from, through, asOf, rest, allocateApproval }) {
    const results = new Map();
    const inScope = [...days].filter(([date]) => date >= from && date <= through).map(([, item]) => item);
    const intervals = inScope.flatMap(item => item.day.frozenContext ? [] : item.day.intervals);
    const breaks = inScope.flatMap(item => item.breaks ?? []);
    const followingDay = addDays(through, 1);
    let lastDate = through;
    for (const interval of intervals) {
        const date = civilDate(instant(interval.end) - 1);
        if (date > followingDay) throw calculationError('EMPLOYMENT_TIME_INTERVAL_OUTSIDE_SCOPE');
        if (date > lastDate) lastDate = date;
    }
    const calculated = calculateEmploymentTime({ from, through: lastDate, intervals, breaks,
        days: [...inScope.map(item => item.day), ...[...days.values()].map(item => item.day).filter(day =>
            day.verifiedContractOutside && (day.date < from || day.date > through))],
        holidays: [...holidays], evidence: { ...overtime, asOf, allocateApproval } });
    const weeks = new Map(calculated.weeks.map(week => [week.week, week]));
    const frozenDaysByWeek = new Map();
    for (const [date, item] of days) {
        const week = monday(date);
        if (item.entry?.origin !== 'VERIFIED_FROZEN' || item.day.coverage !== 'CERTIFIED' ||
            week.slice(0, 7) === addDays(week, 6).slice(0, 7)) continue;
        if (!frozenDaysByWeek.has(week)) frozenDaysByWeek.set(week, {});
        frozenDaysByWeek.get(week)[date] = frozenEmploymentTimeDayProof(item.entry.row);
    }
    const intervalsByDate = Map.groupBy(calculated.intervals, interval => interval.date);
    for (const day of calculated.days) {
        const item = days.get(day.date);
        if (!item?.entry || ['VERIFIED_FROZEN', 'OPEN_CONTEXT'].includes(item.entry.origin) ||
            isProtectedEmploymentTimeRow(item.entry.row)) continue;
        const week = weeks.get(monday(day.date));
        const dayIntervals = intervalsByDate.get(day.date) ?? [];
        const roles = [...new Set(dayIntervals.map(interval => interval.dayRole ?? 'UNKNOWN'))];
        const pending = new Set(dayIntervals.flatMap(interval => [
            interval.reason, interval.legalStatus === 'BUSINESS_RULE_ILLEGAL' &&
                interval.overtimeOrigin === 'SIXTH_DAY_EXCESS' ? null : interval.statusReason, interval.interpretation,
            interval.dayRole === 'SIXTH' && !interval.sixthKind ? 'SIXTH_DAY_LEGAL_BASIS_UNVERIFIED' : null,
            interval.exceptionalStatus === 'INSUFFICIENT_EXCEPTIONAL_SIXTH_EVIDENCE' ? interval.exceptionalStatus : null
        ]).filter(Boolean));
        if (dayIntervals.some(interval => interval.contractExcessRule === 'ELIGIBILITY_UNVERIFIED'))
            pending.add('CONTRACT_EXCESS_ELIGIBILITY_UNVERIFIED');
        if (item.source.reason) pending.add(item.source.reason);
        if (day.coverage === 'UNKNOWN') pending.add('ACTUAL_WORK_EVIDENCE_UNVERIFIED');
        if (item.day.payableSeconds == null) pending.add('PAYABLE_TIME_UNVERIFIED');
        results.set(String(item.entry.row._id), {
            version: calculated.version, ruleVersion: calculated.ruleVersion, unit: calculated.unit,
            timeZone: calculated.timeZone, asOf,
            ...day, dayRole: roles.length === 1 ? roles[0] : roles.length ? 'UNKNOWN' : item.day.role,
            intervals: dayIntervals, provenance: item.source,
            ...(rest ? { restEvidence: rest(day.date) } : {}),
            submissionGate: 'BLOCKED_LOCAL_VALIDATION', pending: [...pending],
            weeklySettlement: { week: week.week, status: week.status, missingDates: week.missingDates,
                reasons: week.reasons, generalSeconds: week.generalSeconds,
                knownGeneralSeconds: week.knownGeneralSeconds,
                candidateOverworkSeconds: week.candidateOverworkSeconds,
                ...(week.frozenUnknownDates?.length && { frozenUnknownDates: week.frozenUnknownDates }),
                ...(frozenDaysByWeek.has(week.week) ? { frozenDays: frozenDaysByWeek.get(week.week) } : {}),
                targetMonth: addDays(week.week, 6).slice(0, 7) }
        });
    }
    return results;
}

module.exports = { FLAG, withSyntheticEmploymentTimeCalculation, withIsolatedEmploymentTimeCalculation, withNormalEmploymentTimeCalculation, employmentTimeCalculationContext, historicalTerms,
    isLoanEmploymentTimeRow, isProtectedEmploymentTimeRow, buildEmploymentTimeResults, frozenEmploymentTimeDayProof,
    createEmploymentTimeEvidenceWorkspace, restrictHistoricalEmploymentTimeEvidence, calculateFrozenOnlyEmploymentWeek };
