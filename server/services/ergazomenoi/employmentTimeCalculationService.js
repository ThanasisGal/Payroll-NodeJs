'use strict';

const {
    TIME_ZONE, HOUR, fail, dateSeconds, instant, civilDate, addDays, weekday, monday, localBoundary,
    normalizeIntervals, cut, duration
} = require('./employmentTimeIntervals');
const { classifyOvertimeEvidence, OVERTIME_RULE_CHANGE_DATE } = require('./employmentTimeOvertimeEvidence');

const VERSION = 'employment-time:v1';
const PREVIOUS_RULE_VERSION = 'GR-employment-time:2026-10:v5';
const RULE_VERSION = 'GR-employment-time:2026-10:v6';
const CONTRACT_EXCESS_FROM = '2026-11-01';
const SIXTH_EXCESS_RULE = 'PAYROLL_SIXTH_DAY_EXCESS_120';
const THRESHOLD = 40 * HOUR;
const LIMITS = {
    5: { contractual: 8 * HOUR, daily: 9 * HOUR, weekly: 45 * HOUR },
    6: { contractual: 400 * 60, daily: 8 * HOUR, weekly: 48 * HOUR }
};
const CATEGORIES = [
    'REGULAR', 'ADDITIONAL', 'CONTRACT_EXCESS', 'OVERWORK', 'OVERTIME',
    'SIXTH', 'SEVENTH', 'REST', 'ARRANGED', 'UNRESOLVED'
];
const VARIANTS = ['DAY', 'NIGHT', 'HOLIDAY', 'HOLIDAY_NIGHT'];
const OVERTIME_STATUSES = [
    'CONFIRMED_LEGAL', 'CONFIRMED_ILLEGAL', 'SPECIAL_APPROVAL',
    'AWAITING_DECLARATION', 'EXPIRED_UNVERIFIED', 'INSUFFICIENT_EVIDENCE',
    'BUSINESS_RULE_ILLEGAL'
];
const SIXTH_KINDS = ['VIOLATION', 'EXCEPTIONAL', 'HOTEL'];
const DAY_ROLES = ['REGULAR', 'REST', 'SIXTH', 'SEVENTH', 'UNKNOWN'];

function secondsOrNull(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readDays(input) {
    const days = new Map();
    for (const day of input) {
        dateSeconds(day.date);
        if (days.has(day.date)) fail('DUPLICATE_DAY');
        if (!['CERTIFIED', 'OUTSIDE', 'UNKNOWN'].includes(day.coverage)) fail('INVALID_DAY_COVERAGE');
        if (day.role != null && !DAY_ROLES.includes(day.role)) fail('INVALID_DAY_ROLE');
        days.set(day.date, day);
    }
    return days;
}

function subtractBreaks(intervals, breaks) {
    let i = 0;
    const work = [];
    for (const interval of intervals) {
        let start = interval.start;
        while (breaks[i] && breaks[i].start < interval.end) {
            const pause = breaks[i++];
            if (pause.start < start || pause.end > interval.end) fail('BREAK_OUTSIDE_PRESENCE');
            if (start < pause.start) work.push({ ...interval, start, end: pause.start });
            start = pause.end;
        }
        if (start < interval.end) work.push({ ...interval, start });
    }
    if (i !== breaks.length) fail('BREAK_OUTSIDE_PRESENCE');
    return work;
}

function selectRegime(day) {
    const terms = day?.terms;
    const limits = LIMITS[terms?.workdays];
    if (!terms || !limits || !['GENERAL', 'HOTEL', 'ARRANGEMENT'].includes(terms.regime) ||
        !['FULL', 'PARTIAL', 'ROTATIONAL', 'INTERMITTENT'].includes(terms.type)) return null;
    return { terms, limits };
}

function hotelDayEvidence(date, evidence) {
    const monthDay = date.slice(5);
    const inSummer = monthDay >= '05-15' && monthDay <= '10-15';
    const inWinter = monthDay >= '12-15' || monthDay <= '02-15';
    if (!inSummer && !inWinter) return 'OUTSIDE_SEASON';
    if (!evidence || evidence.applies == null || !evidence.reference) return 'INSUFFICIENT_HOTEL_EVIDENCE';
    if (evidence.applies === false) return 'HOTEL_AGREEMENT_NOT_APPLICABLE';
    if (!Number.isFinite(evidence.occupancyPercent) || evidence.occupancyPercent < 0 ||
        evidence.occupancyPercent > 100 || typeof evidence.consent !== 'boolean') return 'INSUFFICIENT_HOTEL_EVIDENCE';
    if (evidence.occupancyPercent <= 70) return 'OCCUPANCY_NOT_ABOVE_70';
    if (!evidence.consent) return 'CONSENT_NOT_DOCUMENTED';
    if (inSummer && monthDay < '06-01') {
        if (evidence.operation === 'SEASONAL' && evidence.rehiredByMay15 === false) return 'OUTSIDE_SEASON';
        if (evidence.operation !== 'CONTINUOUS' &&
            !(evidence.operation === 'SEASONAL' && evidence.rehiredByMay15 === true)) {
            return 'INSUFFICIENT_HOTEL_EVIDENCE';
        }
    }
    return 'HOTEL_REST_WORK_CONDITIONS_MET';
}

function selectHotelWeekRoles(days, pieces) {
    const workedWeeks = new Map();
    for (const piece of pieces) {
        if (!piece.workDate) continue;
        const week = monday(piece.workDate);
        if (!workedWeeks.has(week)) workedWeeks.set(week, new Set());
        workedWeeks.get(week).add(piece.workDate);
    }
    for (const [date, day] of days) {
        if (!(day.frozenContext?.actualSeconds > 0)) continue;
        const week = monday(date);
        if (!workedWeeks.has(week)) workedWeeks.set(week, new Set());
        workedWeeks.get(week).add(date);
    }
    const roles = new Map();
    for (const [week, worked] of workedWeeks) {
        const dates = Array.from({ length: 7 }, (_, index) => addDays(week, index));
        const leaveDays = dates.filter(date => {
            const day = days.get(date);
            return !worked.has(date) && day?.annualLeave === true &&
                (!day.frozenContext || day.frozenContext.actualSeconds === 0);
        });
        if (worked.size + leaveDays.length !== 6) continue;
        if (!dates.every(date => days.get(date)?.coverage === 'CERTIFIED' &&
            days.get(date)?.terms?.regime === 'HOTEL' && days.get(date)?.terms?.workdays === 5 &&
            days.get(date)?.terms?.type === 'FULL')) continue;
        const sunday = dates[6];
        const saturday = dates[5];
        const recordedSixth = [...worked].find(date => days.get(date)?.frozenContext && days.get(date).role === 'SIXTH');
        const candidate = recordedSixth || (worked.has(sunday) ? sunday : saturday);
        const rest = dates.find(date => !worked.has(date) && !leaveDays.includes(date));
        const restDay = days.get(rest);
        const canonicalHotelWeek = restDay?.role === 'REST' &&
            (!restDay.frozenContext?.classification || restDay.frozenContext.classification === 'REST') &&
            [...worked].every(date => {
                const day = days.get(date);
                if (day.frozenContext) return ['REGULAR', 'SIXTH', 'REST'].includes(day.role);
                return ['REGULAR', 'REST'].includes(day.role) ||
                    leaveDays.length > 0 && date === candidate && day.role === 'SIXTH' ||
                    day.role === 'UNKNOWN' && day.hotelWorkedDeclaredRest === true;
            });
        if (!canonicalHotelWeek) {
            const knownNonWork = !restDay.frozenContext || restDay.frozenContext.actualSeconds === 0;
            if (!leaveDays.length && worked.has(sunday) && knownNonWork && !days.get(sunday).frozenContext && !recordedSixth) {
                roles.set(sunday, 'SIXTH');
            }
            continue;
        }
        if (!worked.has(candidate) || !recordedSixth && days.get(candidate)?.frozenContext) continue;
        for (const date of worked) if (!days.get(date)?.frozenContext) roles.set(date, date === candidate ? 'SIXTH' : 'REGULAR');
    }
    return roles;
}

function calendarSlices(intervals, workDayBasis, sundayRule) {
    const cache = new Map();
    function bounds(date) {
        if (!cache.has(date)) {
            cache.set(date, {
                dawn: localBoundary(date, 6), night: localBoundary(date, 22),
                end: localBoundary(addDays(date, 1), 0),
                sundayEdge: sundayRule && [0, 1].includes(weekday(date))
                    ? localBoundary(date, sundayRule.startHour) : null,
                weekday: weekday(date), week: monday(date)
            });
        }
        return cache.get(date);
    }
    const pieces = [];
    for (const interval of intervals) {
        const assigned = interval.workDate;
        for (let cursor = interval.start, date = civilDate(cursor); cursor < interval.end; date = addDays(date, 1)) {
            const day = bounds(date);
            const end = Math.min(interval.end, day.end);
            const workDate = assigned ?? (workDayBasis === 'CALENDAR' || !interval.crossesMidnight ? date : null);
            pieces.push({ ...interval, start: cursor, end, date, workDate, week: day.week });
            cursor = end;
        }
    }
    return { pieces, bounds };
}

function unresolved(piece, reason, possibleCategories) {
    return { ...piece, category: 'UNRESOLVED', reason, possibleCategories };
}

function assignDaily(pieces, days, hotelWeekRoles, coverageStart) {
    const used = new Map();
    const result = [];
    for (const piece of pieces) {
        const day = days.get(piece.workDate);
        const regime = selectRegime(day);
        const before = used.get(piece.workDate) ?? 0;
        used.set(piece.workDate, before + duration(piece));
        if (day?.coverage === 'OUTSIDE' || days.get(piece.date)?.coverage === 'OUTSIDE') {
            fail('WORK_OUTSIDE_EMPLOYMENT');
        }
        const hotelRole = hotelWeekRoles.get(piece.workDate);
        const role = hotelRole || day?.role;
        const contractExcessEligibility = contractExcessEligibilityForDay(day, piece.workDate ?? piece.date, role);
        if (!piece.workDate || !role || role === 'UNKNOWN' || day.coverage !== 'CERTIFIED') {
            result.push(unresolved({ ...piece, contractExcessEligibility }, 'WORK_DAY_IDENTITY_UNVERIFIED', CATEGORIES.slice(0, -1)));
            continue;
        }
        const hotelSelected = hotelRole === 'SIXTH';
        const actual = { ...piece, dayRole: role, regime: regime?.terms.regime ?? null, contractExcessEligibility };
        if (role === 'SEVENTH') {
            if (isFullSeventhDay(day.terms) && !day.legacySeventhDay) result.push(...splitSeventhDay(actual, before, day.terms));
            else result.push({ ...actual, category: 'OVERTIME', dailyOvertime: false,
                overtimeOrigin: 'SEVENTH_DAY', reason: 'PAYROLL_SEVENTH_DAY_BUSINESS_RULE' });
        } else if (role === 'SIXTH') {
            assignSixth(result, actual, day, regime, hotelSelected, before);
        } else if (role === 'REST') {
            const rest = { ...actual,
                hotelStatus: regime?.terms.regime === 'HOTEL' ? hotelDayEvidence(piece.workDate, day.hotelEvidence) : null };
            for (const part of cut(rest, [piece.start + 8 * HOUR - before])) {
                result.push(before + part.start - piece.start < 8 * HOUR ? { ...part, category: 'REST' }
                    : unresolved(part, 'REST_WORK_EXCESS_REGIME_UNVERIFIED', ['REST', 'OVERTIME']));
            }
        } else if (!regime || piece.workDate < coverageStart) {
            result.push(unresolved(actual, 'HISTORICAL_WORK_TERMS_UNVERIFIED', ['REGULAR', 'ADDITIONAL', 'OVERWORK', 'OVERTIME']));
        } else {
            assignRegular(result, actual, regime, before);
        }
    }
    return result;
}

function isFullSeventhDay(terms) {
    return terms?.type === 'FULL' && [5, 6].includes(terms.workdays);
}

function splitSeventhDay(piece, before, terms) {
    const dayRule = terms.workdays === 6 ? 'PAYROLL_SEVENTH_DAY_SIX_DAY_PROVISIONAL' : 'PAYROLL_SEVENTH_DAY_FIVE_DAY';
    return cut(piece, [piece.start + 8 * HOUR - before]).map(part =>
        before + part.start - piece.start < 8 * HOUR ? { ...part, category: 'SEVENTH', dayRule }
            : { ...part, category: 'OVERTIME', dailyOvertime: true, overtimeOrigin: 'SEVENTH_DAY_EXCESS', dayRule });
}

function assignSixth(result, piece, day, regime, hotelSelected, before) {
    const fullFiveDay = day.terms?.type === 'FULL' && day.terms.workdays === 5;
    if (!fullFiveDay && regime?.terms.workdays !== 5) {
        result.push(unresolved(piece, 'SIXTH_DAY_REGIME_UNVERIFIED', ['SIXTH', 'REGULAR', 'OVERWORK', 'OVERTIME']));
        return;
    }
    const kind = hotelSelected ? 'HOTEL' : day.sixthKind;
    const sixth = {
        ...piece,
        sixthKind: SIXTH_KINDS.includes(kind) ? kind : null,
        hotelStatus: kind === 'HOTEL' ? hotelDayEvidence(piece.workDate, day.hotelEvidence) : null,
        dayRule: hotelSelected ? 'PAYROLL_HOTEL_REST_DAY_SELECTION' : null,
        exceptionalStatus: kind === 'EXCEPTIONAL' ? exceptionalSixthStatus(day.sixthEvidence) : null
    };
    for (const part of cut(sixth, [piece.start + 8 * HOUR - before])) {
        if (before + part.start - piece.start < 8 * HOUR) {
            result.push({ ...part, category: 'SIXTH' });
        } else if (fullFiveDay || kind === 'VIOLATION' && regime?.terms.regime === 'GENERAL') {
            result.push(sixthDayOvertime(part, fullFiveDay));
        } else {
            result.push(unresolved(part, 'SIXTH_DAY_EXCESS_REGIME_UNVERIFIED',
                kind === 'HOTEL' ? ['OVERTIME'] : ['OVERTIME', 'SIXTH']));
        }
    }
}

function sixthDayOvertime({ reason, possibleCategories, statusReason, legalStatus, submissionStatus,
    submissionBounds, submissionBasis, submissionDeadline, declarationMode, ...part }, fullFiveDay) {
    return { ...part, category: 'OVERTIME', dailyOvertime: true, overtimeOrigin: 'SIXTH_DAY_EXCESS',
        ...(fullFiveDay ? { legalStatus: 'BUSINESS_RULE_ILLEGAL', statusReason: SIXTH_EXCESS_RULE,
            submissionStatus: 'NOT_ELIGIBLE', approvalRef: null, dailyLimitSeconds: null } : {}) };
}

function exceptionalSixthStatus(evidence) {
    if (!evidence?.reference || !['CONTINUOUS', 'NON_CONTINUOUS_SHIFT'].includes(evidence.operation) ||
        typeof evidence.declaredBeforeWork !== 'boolean' || typeof evidence.restCompliant !== 'boolean' ||
        (evidence.operation === 'NON_CONTINUOUS_SHIFT' && typeof evidence.unexpectedWorkload !== 'boolean')) {
        return 'INSUFFICIENT_EXCEPTIONAL_SIXTH_EVIDENCE';
    }
    return evidence.declaredBeforeWork && evidence.restCompliant &&
        (evidence.operation === 'CONTINUOUS' || evidence.unexpectedWorkload)
        ? 'EXCEPTIONAL_SIXTH_CONDITIONS_MET' : 'EXCEPTIONAL_SIXTH_CONDITIONS_NOT_MET';
}

function appliesContractExcessRule(terms, date) {
    return date >= CONTRACT_EXCESS_FROM && terms.type === 'FULL' && terms.regime === 'GENERAL';
}

function contractExcessEligibilityForDay(day, date, role = day?.role) {
    if (date < CONTRACT_EXCESS_FROM || day?.coverage === 'OUTSIDE' || day?.contractExcessWeek === false ||
        ['REST', 'SIXTH', 'SEVENTH'].includes(role) ||
        day?.terms?.type && day.terms.type !== 'FULL' ||
        day?.terms?.regime && day.terms.regime !== 'GENERAL') return false;
    return day?.contractExcessWeek ?? null;
}

function assignRegular(result, piece, regime, before) {
    const { terms, limits } = regime;
    const contractExcessWeek = appliesContractExcessRule(terms, piece.workDate) && piece.contractExcessEligibility === true;
    const comparable = secondsOrNull(terms.comparableSeconds);
    const agreed = contractExcessWeek ? secondsOrNull(terms.agreedSeconds ?? terms.documentedDaySeconds)
        : terms.type === 'FULL' ? secondsOrNull(terms.agreedSeconds ?? limits.contractual) : secondsOrNull(terms.agreedSeconds);
    if (contractExcessWeek && (!agreed || agreed > limits.daily)) {
        const dailyCut = piece.start + limits.daily - before;
        for (const part of cut(piece, [dailyCut])) {
            result.push(part.start >= dailyCut
                ? { ...part, category: 'OVERTIME', dailyOvertime: true, overtimeOrigin: 'DAILY' }
                : unresolved(part, 'CONTRACTUAL_DAY_EVIDENCE_UNVERIFIED', ['REGULAR', 'CONTRACT_EXCESS', 'OVERWORK']));
        }
        return;
    }
    const isPartial = terms.type === 'PARTIAL';
    const isRotational = terms.type === 'ROTATIONAL';
    if (terms.type === 'INTERMITTENT' || agreed === null ||
        (isPartial && (comparable === null || comparable < agreed || comparable > limits.daily)) ||
        (isRotational && (comparable === null || comparable !== agreed))) {
        result.push(unresolved(piece, 'EMPLOYMENT_TERMS_UNVERIFIED', ['REGULAR', 'ADDITIONAL', 'OVERWORK', 'OVERTIME']));
        return;
    }

    if (terms.regime === 'ARRANGEMENT' || terms.hotelAveraging === true) {
        const arrangement = terms.arrangement;
        const approvedEnd = secondsOrNull(arrangement?.authorizedWorkSeconds);
        const hotelAveraging = terms.regime === 'HOTEL';
        const maximum = hotelAveraging ? limits.daily + HOUR : 10 * HOUR;
        const average = secondsOrNull(arrangement?.averageWeeklySeconds);
        const validHotelReference = !hotelAveraging || (Number.isInteger(arrangement?.referenceWeeks) &&
            arrangement.referenceWeeks >= 1 && arrangement.referenceWeeks <= 8 && average !== null && average <= THRESHOLD);
        if (!arrangement?.reference || arrangement.verified !== true || approvedEnd === null ||
            approvedEnd < agreed || approvedEnd > maximum || !validHotelReference) {
            result.push(unresolved(piece, 'ARRANGEMENT_EVIDENCE_UNVERIFIED', ['REGULAR', 'ARRANGED', 'OVERWORK', 'OVERTIME']));
            return;
        }
        for (const part of cut(piece, [piece.start + agreed - before, piece.start + approvedEnd - before])) {
            const position = before + part.start - piece.start;
            result.push(position >= approvedEnd
                ? unresolved(part, 'OUTSIDE_APPROVED_ARRANGEMENT', ['REGULAR', 'OVERWORK', 'OVERTIME'])
                : { ...part, category: position < agreed ? 'REGULAR' : 'ARRANGED' });
        }
        return;
    }

    if (isRotational && piece.workDate < OVERTIME_RULE_CHANGE_DATE) {
        result.push(unresolved(piece, 'ROTATIONAL_HISTORICAL_RULE_UNVERIFIED', ['REGULAR', 'OVERTIME']));
        return;
    }
    if (terms.type === 'FULL' && agreed > limits.daily) {
        result.push(unresolved(piece, 'NONSTANDARD_CONTRACTUAL_DISTRIBUTION', ['REGULAR', 'OVERWORK', 'OVERTIME']));
        return;
    }
    const daily = isRotational ? comparable : limits.daily;
    const additionalEnd = isPartial ? comparable : agreed;
    const signature = isRotational ? null : weeklySignature(terms, agreed, additionalEnd, contractExcessWeek);
    const documentedDay = secondsOrNull(terms.agreedSeconds ?? terms.documentedDaySeconds);
    const edges = [agreed, additionalEnd, daily].map(value => piece.start + value - before);
    for (const part of cut(piece, edges)) {
        const position = before + part.start - piece.start;
        const category = position >= daily ? 'OVERTIME'
            : position < agreed ? 'REGULAR' : position < additionalEnd ? 'ADDITIONAL' : 'BAND';
        const possibleContractExcess = piece.contractExcessEligibility == null &&
            before + part.end - piece.start > (documentedDay ?? 0);
        result.push({ ...part, category, signature, contractExcessWeek, possibleContractExcess, weeklyLimit: limits.weekly,
            contractType: terms.type, dailyOvertime: category === 'OVERTIME',
            overtimeOrigin: category === 'OVERTIME' ? isRotational ? 'ROTATIONAL_ARTICLE_113' : 'DAILY' : null,
            interpretation: isRotational && category === 'OVERTIME' ? 'LITERAL_INTERPRETATION_UNCERTIFIED' : null });
    }
}

function weeklySignature(terms, agreed, additionalEnd, contractExcessWeek) {
    return (contractExcessWeek ? [terms.type, terms.workdays, terms.regime]
        : [terms.type, terms.workdays, terms.regime, agreed, additionalEnd]).join('|');
}

function amount(items) {
    return items.reduce((sum, item) => sum + duration(item), 0);
}

function classifyWeek(pieces, week, days, from, through) {
    const dates = Array.from({ length: 7 }, (_, index) => addDays(week, index));
    const missing = dates.filter(date => !days.get(date)?.verifiedContractOutside && (date < from || date > through ||
        !['CERTIFIED', 'OUTSIDE'].includes(days.get(date)?.coverage)));
    const regular = pieces.filter(piece => piece.signature);
    const uncertain = pieces.filter(piece => piece.category === 'UNRESOLVED' && piece.possibleCategories.includes('REGULAR'));
    const signatures = new Set(regular.map(piece => piece.signature));
    const frozenRegular = dates.filter(date => date >= from && date <= through && days.get(date)?.frozenContext &&
        days.get(date).role === 'REGULAR');
    const frozenUnknown = dates.filter(date => date >= from && date <= through && days.get(date)?.frozenContext &&
        (days.get(date).role === 'REGULAR' && days.get(date).frozenContext.actualSeconds === null ||
            days.get(date).role === 'UNKNOWN' && days.get(date).frozenContext.actualSeconds !== 0));
    let frozenGross = 0, frozenNet = 0, frozenOverwork = 0;
    for (const date of frozenRegular) {
        const fact = days.get(date).frozenContext;
        if (fact.actualSeconds === null) continue;
        frozenGross += fact.actualSeconds;
        const knownDaily = fact.dailyOvertime;
        frozenNet += Math.max(0, fact.actualSeconds - (knownDaily ?? fact.recordedOvertime ?? fact.actualSeconds));
        frozenOverwork += fact.overworkSeconds ?? 0;
    }
    for (const date of dates) {
        const day = days.get(date);
        const regime = selectRegime(day);
        if (date < from || date > through || day?.frozenContext || day?.coverage !== 'CERTIFIED' || day.role !== 'REGULAR' || !regime ||
            !['FULL', 'PARTIAL'].includes(regime.terms.type) || regime.terms.regime === 'ARRANGEMENT') continue;
        const { terms, limits } = regime;
        const shortenedWeek = appliesContractExcessRule(terms, date) && day.contractExcessWeek === true;
        const agreed = terms.agreedSeconds ?? (shortenedWeek ? terms.documentedDaySeconds ?? null
            : terms.type === 'FULL' ? limits.contractual : null);
        const additionalEnd = terms.type === 'PARTIAL' ? terms.comparableSeconds : agreed;
        if (agreed !== null && additionalEnd != null) {
            signatures.add(weeklySignature(terms, agreed, additionalEnd, shortenedWeek));
        }
    }
    const mixed = signatures.size > 1 || (regular.length > 0 && pieces.some(piece =>
        piece.category === 'ARRANGED' || piece.contractType === 'ROTATIONAL'));
    const regularWorkDates = new Set(regular.filter(piece => monday(piece.workDate) === week)
        .map(piece => piece.workDate));
    const workdays = regular.length ? days.get(regular[0].workDate).terms.workdays : null;
    const frozenWorkDates = frozenRegular.filter(date => days.get(date).frozenContext.actualSeconds > 0);
    const conflictingDays = !mixed && workdays !== null && regularWorkDates.size > 0 &&
        regularWorkDates.size + frozenWorkDates.length > workdays;
    const total = frozenGross + amount(regular);
    const dailyOvertime = amount(regular.filter(piece => piece.dailyOvertime));
    const candidateOverwork = amount(regular.filter(piece => piece.category === 'BAND'));
    const contractExcessWeek = regular.some(piece => piece.contractExcessWeek);
    const firstUncertain = [...missing, ...uncertain.map(piece => piece.date),
        ...(contractExcessWeek ? frozenUnknown : [])].sort()[0];
    const canExceedInMixed = total + amount(uncertain) > Math.min(...regular.map(piece => piece.weeklyLimit));
    const classified = [];
    let raw = frozenGross;
    let net = frozenNet;
    for (const piece of pieces) {
        if (!piece.signature) {
            classified.push(piece);
            continue;
        }
        const rawStart = raw;
        const netStart = net;
        raw += duration(piece);
        if (!piece.dailyOvertime) net += duration(piece);
        if (piece.dailyOvertime) {
            const rawCut = piece.start + piece.weeklyLimit - rawStart;
            const uncertainWeek = mixed || conflictingDays || (firstUncertain && firstUncertain <= piece.date);
            for (const part of cut(piece, [rawCut])) {
                const grossWeeklyExcess = part.start >= rawCut;
                classified.push({ ...part, grossWeeklyExcess, weeklyOvertime: uncertainWeek ? null
                    : netStart >= piece.weeklyLimit ? true : grossWeeklyExcess ? null : false });
            }
            continue;
        }
        if (mixed || conflictingDays || firstUncertain) {
            const affects = piece.category === 'BAND' || (firstUncertain && firstUncertain <= piece.date) ||
                raw > piece.weeklyLimit || (mixed && canExceedInMixed);
            classified.push(affects
                ? unresolved(piece, mixed ? 'MIXED_WEEKLY_TERMS' : conflictingDays ? 'REGULAR_DAYS_EXCEED_CONTRACT' : 'WEEKLY_EVIDENCE_INCOMPLETE',
                    [piece.category === 'BAND' ? 'CONTRACT_EXCESS' : piece.category, 'OVERWORK', 'OVERTIME'])
                : piece);
            continue;
        }
        const rawCut = piece.start + piece.weeklyLimit - rawStart;
        const netCut = piece.start + piece.weeklyLimit - netStart;
        for (const part of cut(piece, [rawCut, netCut])) {
            if (part.start >= netCut && piece.contractType !== 'PARTIAL') {
                classified.push({ ...part, category: 'OVERTIME', weeklyOvertime: true, overtimeOrigin: 'WEEKLY' });
            } else if (part.start >= rawCut) {
                classified.push(unresolved({ ...part, weeklyBand: piece.category === 'BAND' },
                    piece.contractType === 'PARTIAL' ? 'PARTIAL_WEEKLY_EXCESS_UNVERIFIED'
                    : 'WEEKLY_OVERTIME_ALLOCATION_WITH_DAILY_OVERTIME',
                [piece.category === 'BAND' ? 'CONTRACT_EXCESS' : piece.category, 'OVERWORK', 'OVERTIME']));
            } else {
                classified.push(part);
            }
        }
    }

    const remainingBand = amount(classified.filter(piece => piece.category === 'BAND'));
    const ambiguousBand = amount(classified.filter(piece => piece.category === 'UNRESOLVED' &&
        piece.reason === 'WEEKLY_OVERTIME_ALLOCATION_WITH_DAILY_OVERTIME' &&
        piece.weeklyBand));
    const weeklyLimit = regular[0]?.weeklyLimit ?? THRESHOLD;
    const minimumOverwork = Math.max(0, Math.min(weeklyLimit, total - frozenGross + frozenNet - dailyOvertime) - THRESHOLD - frozenOverwork);
    const maximumOverwork = Math.max(0, Math.min(weeklyLimit, total) - THRESHOLD - frozenOverwork);
    let bandBefore = 0;
    const intervals = classified.flatMap(piece => {
        if (piece.category !== 'BAND') return [piece];
        if (maximumOverwork === 0) return [{ ...piece, category: 'CONTRACT_EXCESS' }];
        if (minimumOverwork >= remainingBand + ambiguousBand) return [{ ...piece, category: 'OVERWORK' }];
        if (contractExcessWeek && !ambiguousBand && minimumOverwork === maximumOverwork) {
            const boundary = piece.start + remainingBand - minimumOverwork - bandBefore;
            bandBefore += duration(piece);
            return cut(piece, [boundary]).map(part => ({ ...part, category: part.start >= boundary ? 'OVERWORK' : 'CONTRACT_EXCESS' }));
        }
        return [unresolved(piece, 'WEEKLY_OVERWORK_ALLOCATION_UNVERIFIED', ['CONTRACT_EXCESS', 'OVERWORK'])];
    });
    const reasons = [...new Set(intervals.filter(piece => piece.category === 'UNRESOLVED').map(piece => piece.reason))];
    if (missing.length && !reasons.includes('WEEKLY_EVIDENCE_INCOMPLETE')) reasons.push('WEEKLY_EVIDENCE_INCOMPLETE');
    if (mixed && !reasons.includes('MIXED_WEEKLY_TERMS')) reasons.push('MIXED_WEEKLY_TERMS');
    if (conflictingDays && !reasons.includes('REGULAR_DAYS_EXCEED_CONTRACT')) reasons.push('REGULAR_DAYS_EXCEED_CONTRACT');
    return { intervals, week, missingDates: missing, reasons,
        generalSeconds: missing.length || uncertain.length || frozenUnknown.length ? null : total,
        ...(frozenUnknown.length && { frozenUnknownDates: frozenUnknown }),
        knownGeneralSeconds: total, candidateOverworkSeconds: candidateOverwork,
        status: reasons.length ? 'PENDING' : 'DETERMINED' };
}

function addPremiums(pieces, bounds, holidays) {
    return pieces.flatMap(piece => {
        const day = bounds(piece.date);
        const holiday = holidays.has(piece.date);
        return cut(piece, [day.dawn, day.night, day.sundayEdge]).map(part => {
            const night = part.start < day.dawn || part.start >= day.night;
            const sunday = day.sundayEdge === null ? day.weekday === 0
                : (day.weekday === 0 && part.start >= day.sundayEdge) ||
                  (day.weekday === 1 && part.start < day.sundayEdge);
            const premiumVariant = sunday || holiday ? night ? 'HOLIDAY_NIGHT' : 'HOLIDAY' : night ? 'NIGHT' : 'DAY';
            const { signature, weeklyLimit, contractType, contractExcessEligibility,
                contractExcessWeek, possibleContractExcess, weeklyBand, crossesMidnight, ...publicInterval } = part;
            const couldBeContractExcess = part.category === 'CONTRACT_EXCESS' ||
                part.category === 'REGULAR' && possibleContractExcess || part.category === 'UNRESOLVED' &&
                (part.possibleCategories.includes('CONTRACT_EXCESS') || part.reason === 'HISTORICAL_WORK_TERMS_UNVERIFIED');
            // Legacy CONTRACT_EXCESS still belongs to the internal classification.
            // Only a supported application contributes to the new storage buckets.
            const contractExcessRule = !couldBeContractExcess || contractExcessEligibility === false ? null
                : contractExcessEligibility == null ? 'ELIGIBILITY_UNVERIFIED'
                    : part.category === 'CONTRACT_EXCESS' ? 'APPLIED' : 'DURATION_UNVERIFIED';
            return { ...publicInterval, seconds: duration(part), night, sunday, holiday, premiumVariant,
                ...(contractExcessRule && { contractExcessRule }),
                ...(part.category === 'OVERTIME' && crossesMidnight === true ? { crossesMidnight: true } : {}) };
        });
    });
}

function summarize(intervals, incomplete = false, contractVariants = false, contractIncomplete = incomplete) {
    const knownCategorySeconds = Object.fromEntries(CATEGORIES.map(category => [category, 0]));
    const combinations = Object.fromEntries([...(contractVariants ? ['CONTRACT_EXCESS'] : []), 'OVERWORK', ...OVERTIME_STATUSES].map(category =>
        [category, Object.fromEntries(VARIANTS.map(variant => [variant, 0]))]));
    const affected = new Set();
    const overtime = {
        durationSeconds: 0, dailySeconds: 0, knownDailySeconds: 0, submittableSeconds: 0, submittedSeconds: 0,
        byStatus: Object.fromEntries(OVERTIME_STATUSES.map(status => [status, 0]))
    };
    let nightSeconds = 0;
    let sundaySeconds = 0;
    let holidaySeconds = 0;
    let sixthRuleIllegalSeconds = 0;
    for (const interval of intervals) {
        const seconds = interval.seconds;
        knownCategorySeconds[interval.category] += seconds;
        if (interval.night) nightSeconds += seconds;
        if (interval.sunday) sundaySeconds += seconds;
        if (interval.holiday) holidaySeconds += seconds;
        if (interval.category === 'UNRESOLVED') {
            for (const category of interval.possibleCategories) affected.add(category);
        } else if (interval.category === 'OVERTIME') {
            overtime.byStatus[interval.legalStatus] += seconds;
            if (interval.overtimeOrigin === 'SIXTH_DAY_EXCESS' && interval.legalStatus === 'BUSINESS_RULE_ILLEGAL')
                sixthRuleIllegalSeconds += seconds;
            combinations[interval.legalStatus][interval.premiumVariant] += seconds;
            if (interval.dailyOvertime) overtime.knownDailySeconds += seconds;
            if (interval.submissionStatus === 'SUBMITTABLE') overtime.submittableSeconds += seconds;
            if (interval.submissionStatus === 'ALREADY_SUBMITTED') overtime.submittedSeconds += seconds;
        } else if (interval.category === 'OVERWORK' || contractVariants && interval.contractExcessRule === 'APPLIED') {
            combinations[interval.category][interval.premiumVariant] += seconds;
        }
    }
    const knownCombinations = Object.fromEntries(Object.entries(combinations).map(([key, value]) => [key, { ...value }]));
    if (contractVariants) for (const variant of VARIANTS) {
        if (contractIncomplete || intervals.some(interval => interval.premiumVariant === variant &&
            ['ELIGIBILITY_UNVERIFIED', 'DURATION_UNVERIFIED'].includes(interval.contractExcessRule))) {
            combinations.CONTRACT_EXCESS[variant] = null;
        }
    }
    for (const interval of intervals.filter(part => part.category === 'UNRESOLVED')) {
        if (interval.possibleCategories.includes('OVERWORK')) combinations.OVERWORK[interval.premiumVariant] = null;
        if (interval.possibleCategories.includes('OVERTIME')) {
            for (const status of OVERTIME_STATUSES) combinations[status][interval.premiumVariant] = null;
        }
    }
    const categories = Object.fromEntries(Object.entries(knownCategorySeconds).map(([category, seconds]) =>
        [category, affected.has(category) || incomplete ? null : seconds]));
    overtime.durationSeconds = categories.OVERTIME;
    overtime.dailySeconds = incomplete || intervals.some(piece => piece.category === 'UNRESOLVED' &&
        piece.possibleCategories.includes('OVERTIME') && ![
            'WEEKLY_EVIDENCE_INCOMPLETE', 'WEEKLY_OVERTIME_ALLOCATION_WITH_DAILY_OVERTIME',
            'PARTIAL_WEEKLY_EXCESS_UNVERIFIED', 'MIXED_WEEKLY_TERMS'
        ].includes(piece.reason)) ? null : overtime.knownDailySeconds;
    overtime.knownByStatus = { ...overtime.byStatus };
    overtime.knownSubmittableSeconds = overtime.submittableSeconds;
    overtime.knownSubmittedSeconds = overtime.submittedSeconds;
    const legalPending = ['AWAITING_DECLARATION', 'EXPIRED_UNVERIFIED', 'INSUFFICIENT_EVIDENCE']
        .some(status => overtime.knownByStatus[status] > 0);
    const finalLegalityUnknown = incomplete || affected.has('OVERTIME') || legalPending;
    overtime.finalLegalSeconds = finalLegalityUnknown ? null : overtime.knownByStatus.CONFIRMED_LEGAL;
    overtime.finalIllegalSeconds = finalLegalityUnknown ? null :
        overtime.knownByStatus.CONFIRMED_ILLEGAL + sixthRuleIllegalSeconds;
    if (affected.has('OVERTIME') || incomplete) {
        for (const status of OVERTIME_STATUSES) overtime.byStatus[status] = null;
        overtime.submittableSeconds = null;
        overtime.submittedSeconds = null;
    }
    if (incomplete) for (const [category, variants] of Object.entries(combinations)) {
        if (category !== 'CONTRACT_EXCESS') for (const variant of VARIANTS) variants[variant] = null;
    }
    const knownActualSeconds = amount(intervals);
    return { actualSeconds: incomplete ? null : knownActualSeconds, knownActualSeconds,
        categories, knownCategorySeconds, overtime, combinations, knownCombinations,
        premiums: { nightSeconds: incomplete ? null : nightSeconds, sundaySeconds: incomplete ? null : sundaySeconds,
            holidaySeconds: incomplete ? null : holidaySeconds } };
}

function groupIntervals(intervals, key) {
    const groups = new Map();
    for (const element of intervals) {
        const id = key(element);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(element);
    }
    return groups;
}

function isUnresolvedSixthDayExcess(interval) {
    return interval.dayRole === 'SIXTH' && (interval.category === 'UNRESOLVED' &&
        interval.reason === 'SIXTH_DAY_EXCESS_REGIME_UNVERIFIED' ||
        interval.category === 'OVERTIME' && interval.overtimeOrigin === 'SIXTH_DAY_EXCESS' &&
        interval.submissionStatus !== 'ALREADY_SUBMITTED' &&
        ['AWAITING_DECLARATION', 'EXPIRED_UNVERIFIED', 'INSUFFICIENT_EVIDENCE'].includes(interval.legalStatus));
}

// Reassess the category of the stored overtime tail for presentation only.
// The signed attendance, other classifications and weekly settlement stay on their original basis.
function projectSixthDayOvertime(result, termsByDate) {
    if (result?.coverage !== 'CERTIFIED' || !Array.isArray(result.intervals) ||
        result.intervals.some(part => part.seconds !== duration(part)) || amount(result.intervals) !== result.actualSeconds) return null;
    const superseded = new Set();
    const intervals = result.intervals.map(part => {
        const terms = termsByDate.get(part.workDate);
        if (!isUnresolvedSixthDayExcess(part) || terms?.type !== 'FULL' || terms.workdays !== 5) return part;
        if (part.reason) superseded.add(part.reason);
        if (part.statusReason) superseded.add(part.statusReason);
        return sixthDayOvertime(part, true);
    });
    if (intervals.every((part, index) => part === result.intervals[index])) return null;
    const stillRequired = new Set(intervals.flatMap(part => [part.reason, part.statusReason]));
    const pending = (result.pending || []).filter(reason => !superseded.has(reason) || stillRequired.has(reason));
    return { ...result, ...summarize(intervals), ruleVersion: RULE_VERSION, intervals, pending };
}

function isLegacySeventhDayOvertime(part) {
    return part.dayRole === 'SEVENTH' && part.category === 'OVERTIME' && part.overtimeOrigin === 'SEVENTH_DAY';
}

function projectSeventhDayWork(result, termsByDate, elapsedByWorkDate, evidence) {
    if (result?.coverage !== 'CERTIFIED' || !Array.isArray(result.intervals) ||
        result.intervals.some(part => part.seconds !== duration(part)) || amount(result.intervals) !== result.actualSeconds) return null;
    const changed = Symbol('seventhDayWork');
    const elapsed = new Map(elapsedByWorkDate);
    const pieces = result.intervals.flatMap(part => {
        if (part.dayRole !== 'SEVENTH') return [part];
        const terms = termsByDate.get(part.workDate);
        const before = elapsed.get(part.workDate) ?? (part.workDate === result.date ? 0 : null);
        if (before === null) return [part];
        elapsed.set(part.workDate, before + part.seconds);
        if (!isLegacySeventhDayOvertime(part) || !isFullSeventhDay(terms)) return [part];
        // The stored decision covered the entire day. Reassess the excess from the
        // original intervals without carrying that decision into the new portions.
        const { category, reason, statusReason, legalStatus, submissionStatus, dailyOvertime,
            overtimeOrigin, dailyLimitSeconds, declarationRef, approvalRef, declarationMode,
            submissionDeadline, submissionBounds, submissionBasis, ...attendance } = part;
        return splitSeventhDay(attendance, before, terms).map(slice => ({ ...slice, [changed]: true }));
    });
    if (!pieces.some(part => part[changed])) return null;
    const revised = classifyOvertimeEvidence(pieces, evidence, localBoundary(result.date, 0), new Map())
        .filter(part => part[changed]).map(({ [changed]: _, ...part }) => ({ ...part, seconds: duration(part) }));
    const intervals = [...pieces.filter(part => !part[changed]), ...revised].sort((a, b) => a.start - b.start);
    const pending = new Set(result.pending || []);
    if (!intervals.some(isLegacySeventhDayOvertime)) {
        pending.delete('PAYROLL_SEVENTH_DAY_BUSINESS_RULE');
        pending.delete('SEVENTH_DAY_LEGAL_BASIS_NOT_FULLY_CERTIFIED');
    }
    for (const part of revised) if (part.statusReason) pending.add(part.statusReason);
    return { ...result, ...summarize(intervals), ruleVersion: RULE_VERSION, intervals, pending: [...pending] };
}

function calculateEmploymentTime(input) {
    const from = input.from;
    const through = input.through;
    if (dateSeconds(from) > dateSeconds(through)) fail('INVALID_SCOPE');
    const days = readDays(input.days ?? []);
    const source = normalizeIntervals(input.intervals ?? [], { requireSource: true }).map(interval => {
        const { start, end, sourceRef, workDate, precision } = interval;
        const firstDate = civilDate(start);
        if (workDate != null && workDate !== firstDate && workDate !== addDays(firstDate, -1)) {
            fail('INVALID_WORK_DATE');
        }
        return { start, end, sourceRef, workDate, precision: precision ?? 'EXACT_SECONDS',
            crossesMidnight: firstDate !== civilDate(end - 1) };
    });
    const breaks = normalizeIntervals(input.breaks ?? [], { requireSource: true });
    const start = localBoundary(from, 0);
    const end = localBoundary(addDays(through, 1), 0);
    if (source.some(part => part.start < start || part.end > end)) fail('WORK_OUTSIDE_CALCULATION_SCOPE');
    if (input.workDayBasis != null && input.workDayBasis !== 'CALENDAR') fail('INVALID_WORK_DAY_BASIS');
    const sundayRule = input.sundayRule;
    if (sundayRule && (sundayRule.verified !== true || !sundayRule.reference ||
        sundayRule.continuousShiftTeams !== true || ![6, 7].includes(sundayRule.startHour))) {
        fail('UNVERIFIED_SPECIAL_SUNDAY_RULE');
    }
    const holidays = new Set(input.holidays ?? []);
    for (const date of holidays) dateSeconds(date);
    const { pieces, bounds } = calendarSlices(subtractBreaks(source, breaks), input.workDayBasis, sundayRule);
    const selected = selectHotelWeekRoles(days, pieces);
    const byWeek = groupIntervals(assignDaily(pieces, days, selected, from), piece => piece.week);
    const weeks = [];
    for (let week = monday(from); week <= through; week = addDays(week, 7)) {
        weeks.push(classifyWeek(byWeek.get(week) ?? [], week, days, from, through));
    }
    const classified = weeks.flatMap(week => week.intervals);
    const firstUncoveredByYear = new Map();
    for (let date = from; date <= through; date = addDays(date, 1)) {
        const year = date.slice(0, 4);
        if (!firstUncoveredByYear.has(year) && !['CERTIFIED', 'OUTSIDE'].includes(days.get(date)?.coverage)) {
            firstUncoveredByYear.set(year, date);
        }
    }
    const frozenAttendance = [...days.values()].filter(day => day.frozenContext && day.date >= from && day.date <= through)
        .sort((left, right) => left.date.localeCompare(right.date));
    const intervals = addPremiums(classifyOvertimeEvidence(classified, input.evidence, start, firstUncoveredByYear,
        frozenAttendance), bounds, holidays);
    const byDate = groupIntervals(intervals, piece => piece.date);
    const contractCoverageUnknown = date => {
        const day = days.get(date);
        return contractExcessEligibilityForDay(day, date) !== false &&
            (day?.coverage !== 'CERTIFIED' || Boolean(day.frozenContext));
    };
    const dated = [];
    for (let date = from; date <= through; date = addDays(date, 1)) {
        const day = days.get(date);
        const incomplete = !['CERTIFIED', 'OUTSIDE'].includes(day?.coverage);
        dated.push({ date, coverage: day?.coverage ?? 'UNKNOWN',
            declaredSeconds: secondsOrNull(day?.declaredSeconds), contractualSeconds: secondsOrNull(day?.terms?.agreedSeconds ?? (day?.contractExcessWeek &&
                day.terms?.type === 'FULL' && day.terms?.regime === 'GENERAL' && date >= CONTRACT_EXCESS_FROM
                ? day.terms.documentedDaySeconds : (day?.role === 'REGULAR' && day?.terms?.type === 'FULL' ? LIMITS[day.terms.workdays]?.contractual : null))),
            recognizedSeconds: secondsOrNull(day?.recognizedSeconds), payableSeconds: secondsOrNull(day?.payableSeconds),
            ...summarize(byDate.get(date) ?? [], incomplete || Boolean(day?.frozenContext),
                date >= CONTRACT_EXCESS_FROM, contractCoverageUnknown(date)),
            ...(day?.frozenContext && { actualSeconds: day.frozenContext.actualSeconds,
                knownActualSeconds: day.frozenContext.actualSeconds ?? 0 }) });
    }
    const finalizedByWeek = groupIntervals(intervals, piece => piece.week);
    const monthDates = groupIntervals(dated, day => day.date.slice(0, 7));
    const monthIntervals = groupIntervals(intervals, piece => piece.date.slice(0, 7));
    const months = [...monthDates].map(([month, dates]) => ({
        month, coverageFrom: dates[0].date, coverageThrough: dates.at(-1).date,
        ...summarize(monthIntervals.get(month) ?? [], dates.some(day => day.actualSeconds === null),
            dates.at(-1).date >= CONTRACT_EXCESS_FROM, dates.some(day => contractCoverageUnknown(day.date)))
    }));
    const includeFrozenActual = (summary, first, last) => {
        const facts = frozenAttendance.filter(day => day.date >= first && day.date <= last);
        if (!facts.length) return summary;
        const knownActualSeconds = summary.knownActualSeconds + facts.reduce((sum, day) => sum + (day.frozenContext.actualSeconds ?? 0), 0);
        return { ...summary, knownActualSeconds, actualSeconds: summary.actualSeconds === null ||
            facts.some(day => day.frozenContext.actualSeconds === null) ? null : knownActualSeconds };
    };
    for (const month of months) Object.assign(month, includeFrozenActual(month, month.coverageFrom, month.coverageThrough));
    return { version: VERSION, ruleVersion: RULE_VERSION, timeZone: TIME_ZONE, unit: 'seconds',
        breakEvidence: breaks.map(({ start, end, sourceRef }) => ({ start, end, sourceRef })),
        ...includeFrozenActual(summarize(intervals, dated.some(day => day.actualSeconds === null),
            through >= CONTRACT_EXCESS_FROM, dated.some(day => contractCoverageUnknown(day.date))), from, through), intervals, days: dated, months,
        weeks: weeks.map(({ intervals: _, ...week }) => ({
            ...week, ...includeFrozenActual(summarize(finalizedByWeek.get(week.week) ?? [], week.missingDates.length > 0,
                addDays(week.week, 6) >= CONTRACT_EXCESS_FROM, week.missingDates.some(contractCoverageUnknown) ||
                dated.some(day => monday(day.date) === week.week && contractCoverageUnknown(day.date))),
                week.week, addDays(week.week, 6))
        })) };
}

module.exports = { calculateEmploymentTime, VERSION, RULE_VERSION, PREVIOUS_RULE_VERSION, CONTRACT_EXCESS_FROM,
    isUnresolvedSixthDayExcess, projectSixthDayOvertime, isLegacySeventhDayOvertime, projectSeventhDayWork };
