'use strict';

const { HOUR, fail, instant, localBoundary, normalizeIntervals, cut, duration } = require('./employmentTimeIntervals');

const OVERTIME_RULE_CHANGE_DATE = '2025-10-17';
const HISTORICAL_START = '2021-06-19';
const ANNUAL_LIMIT = 150 * HOUR;

function optionalInstant(value) {
    return value == null ? null : instant(value);
}

function nextMonthDeadline(date) {
    const next = new Date(Date.parse(date.slice(0, 7) + '-01T00:00:00Z'));
    next.setUTCMonth(next.getUTCMonth() + 2);
    return localBoundary(next.toISOString().slice(0, 10), 0);
}

function indexEvidence(evidence, coverageStart) {
    const asOf = optionalInstant(evidence.asOf);
    const active = (evidence.declarations ?? []).filter(row => row.active === true)
        .map(row => ({ ...row, received: instant(row.received) }))
        .filter(row => asOf !== null && row.received <= asOf);
    const declarations = normalizeIntervals(active, { requireSource: true });
    const approvals = normalizeIntervals([...(evidence.approvals ?? []).filter(row => row.verified === true),
        ...(evidence.unverifiedApprovals ?? []).map(row => ({ ...row, verified: false }))],
        { requireSource: true, allowOverlap: true });
    const byDate = new Map();
    for (const day of evidence.days ?? []) {
        if (byDate.has(day.date)) fail('DUPLICATE_OVERTIME_EVIDENCE_DAY');
        byDate.set(day.date, { ...day, completeThrough: optionalInstant(day.declarationsCompleteThrough) });
    }
    const byYear = new Map();
    for (const checkpoint of evidence.annual ?? []) {
        if (typeof checkpoint.year !== 'string' || !/^\d{4}$/.test(checkpoint.year) || byYear.has(checkpoint.year)) {
            fail('INVALID_ANNUAL_EVIDENCE');
        }
        const effectiveStart = Math.max(coverageStart, localBoundary(checkpoint.year + '-01-01', 0));
        if (checkpoint.complete === true && checkpoint.reference && instant(checkpoint.before) === effectiveStart &&
            Number.isSafeInteger(checkpoint.usedSeconds) && checkpoint.usedSeconds >= 0) {
            byYear.set(checkpoint.year, { confirmed: checkpoint.usedSeconds, possible: checkpoint.usedSeconds });
        }
    }
    return { asOf, byDate, byYear, declarations, approvals };
}

// Ranges are sorted by start. The cursor skips an expired prefix.
function covering(ranges, fromIndex, part) {
    let next = fromIndex;
    while (ranges[next] && ranges[next].end <= part.start) next++;
    const overlaps = [];
    for (let i = next; ranges[i] && ranges[i].start < part.end; i++) {
        if (ranges[i].end > part.start) overlaps.push(ranges[i]);
    }
    return { next, overlaps };
}

function decideStatus(part, day, asOf, declaration, approval, dailyState, annualState) {
    const submitted = declaration ? 'ALREADY_SUBMITTED' : 'NOT_ELIGIBLE';
    const outcome = (legalStatus, statusReason, submissionStatus = submitted) =>
        ({ legalStatus, statusReason, submissionStatus });
    if (part.overtimeOrigin === 'SEVENTH_DAY') {
        return outcome('BUSINESS_RULE_ILLEGAL', 'SEVENTH_DAY_LEGAL_BASIS_NOT_FULLY_CERTIFIED');
    }
    if (part.workDate < HISTORICAL_START) return outcome('INSUFFICIENT_EVIDENCE', 'HISTORICAL_OVERTIME_RULE_UNVERIFIED');

    if (day?.reference && (day.rest === 'FAIL' || day.timeLimits === 'FAIL')) {
        return outcome('CONFIRMED_ILLEGAL', day.rest === 'FAIL' ? 'REST_VIOLATION' : 'WORKING_TIME_LIMIT_VIOLATION');
    }
    if (part.overtimeOrigin === 'SIXTH_DAY_EXCESS' && !part.regime) {
        return outcome('INSUFFICIENT_EVIDENCE', 'SIXTH_DAY_LEGAL_BASIS_UNVERIFIED');
    }
    const confirmedDailyExcess = dailyState === 'EXCEEDED';
    const confirmedAnnualExcess = annualState === 'EXCEEDED';
    const authorizedDaily = approval?.allowDailyExcess === true;
    const authorizedAnnual = approval?.allowAnnualExcess === true;
    if ((confirmedDailyExcess && !authorizedDaily) || (confirmedAnnualExcess && !authorizedAnnual)) {
        const reason = confirmedDailyExcess && !authorizedDaily ? 'DAILY_OVERTIME_LIMIT_EXCEEDED' : 'ANNUAL_OVERTIME_LIMIT_EXCEEDED';
        return day?.reference && day.approvalsComplete === true ? outcome('CONFIRMED_ILLEGAL', reason)
            : outcome('INSUFFICIENT_EVIDENCE', 'SPECIAL_APPROVAL_COVERAGE_UNVERIFIED');
    }
    if (!day?.reference || !['RETROSPECTIVE', 'PREDECLARED'].includes(day.mode) || asOf === null) {
        return outcome('INSUFFICIENT_EVIDENCE', 'DECLARATION_MODE_OR_EVALUATION_UNVERIFIED');
    }
    if (asOf < part.end) return outcome('INSUFFICIENT_EVIDENCE', 'EVALUATION_PRECEDES_WORK');
    const deadline = day.mode === 'RETROSPECTIVE' ? nextMonthDeadline(part.date) : part.start;
    const matched = declaration && declaration.mode === day.mode;
    const timely = matched && (day.mode === 'RETROSPECTIVE'
        ? declaration.received >= declaration.end && declaration.received < deadline
        : declaration.received < declaration.start);
    if (!timely && asOf >= deadline && day.completeThrough !== null && Math.min(day.completeThrough, asOf) >= deadline) {
        return outcome('CONFIRMED_ILLEGAL', 'REQUIRED_TIMELY_DECLARATION_MISSING', declaration ? submitted : 'EXPIRED');
    }
    if ((dailyState === 'UNKNOWN' && !authorizedDaily) || (annualState === 'UNKNOWN' && !authorizedAnnual)) {
        return outcome('INSUFFICIENT_EVIDENCE', dailyState === 'UNKNOWN' && !authorizedDaily
            ? 'DAILY_OVERTIME_ALLOCATION_UNVERIFIED' : 'ANNUAL_OVERTIME_BALANCE_UNVERIFIED',
        asOf >= deadline && !declaration ? 'EXPIRED' : submitted);
    }
    if (day.rest !== 'PASS' || day.timeLimits !== 'PASS') {
        return outcome('INSUFFICIENT_EVIDENCE', 'REST_OR_WORKING_TIME_LIMITS_UNVERIFIED');
    }
    if (timely) return outcome(approval ? 'SPECIAL_APPROVAL' : 'CONFIRMED_LEGAL', null);
    if (asOf >= deadline) return outcome('EXPIRED_UNVERIFIED', 'DECLARATION_COVERAGE_AFTER_DEADLINE_UNVERIFIED', 'EXPIRED');
    if (day.mode === 'RETROSPECTIVE') {
        return declaration ? outcome('AWAITING_DECLARATION', 'RETROSPECTIVE_COVERAGE_REQUIRES_CORRECTION')
            : outcome('AWAITING_DECLARATION', 'RETROSPECTIVE_WINDOW_OPEN', 'SUBMITTABLE');
    }
    return outcome('INSUFFICIENT_EVIDENCE', 'DECLARATION_NOT_VERIFIED');
}

function state(afterStart, guaranteedRemaining, possibleRemaining) {
    if (afterStart < guaranteedRemaining) return 'WITHIN';
    if (afterStart >= possibleRemaining) return 'EXCEEDED';
    return 'UNKNOWN';
}

function applicableApprovals(rows, daily, annual) {
    if (daily !== 'EXCEEDED' && annual !== 'EXCEEDED') return [];
    return rows.filter(row => (daily === 'WITHIN' || row.allowDailyExcess === true) &&
        (annual === 'WITHIN' || row.allowAnnualExcess === true));
}

function classifyOvertimeEvidence(pieces, evidence = {}, coverageStart, firstUncoveredByYear, frozenDays = []) {
    const { asOf, byDate, byYear, declarations, approvals } = indexEvidence(evidence, coverageStart);
    const daily = new Map();
    let declarationCursor = 0;
    let approvalCursor = 0;
    let frozenCursor = 0;
    return pieces.flatMap(piece => {
        while (frozenCursor < frozenDays.length && frozenDays[frozenCursor].date < piece.date) {
            const { date, frozenContext } = frozenDays[frozenCursor++];
            const balance = byYear.get(date.slice(0, 4));
            if (balance && frozenContext.actualSeconds !== 0) {
                balance.confirmed += frozenContext.annualConfirmed ?? 0;
                balance.possible += frozenContext.annualPossible ?? frozenContext.actualSeconds ?? Infinity;
            }
        }
        const year = piece.date.slice(0, 4);
        const annual = byYear.get(year);
        const firstUncovered = firstUncoveredByYear.get(year);
        if (annual && firstUncovered && firstUncovered <= piece.date) annual.possible = Infinity;
        const key = piece.workDate;
        const previous = daily.get(key) ?? { confirmed: 0, possible: 0 };
        if (piece.category === 'UNRESOLVED' && piece.possibleCategories.includes('OVERTIME')) {
            if (annual) annual.possible += duration(piece);
            if (key) daily.set(key, { ...previous, possible: previous.possible + duration(piece) });
        }
        if (piece.category !== 'OVERTIME') return [piece];
        if (piece.overtimeOrigin === 'SIXTH_DAY_EXCESS' && piece.legalStatus === 'BUSINESS_RULE_ILLEGAL') return [piece];

        const day = byDate.get(piece.date);
        const isSeventh = piece.overtimeOrigin === 'SEVENTH_DAY';
        const dailyLimit = (key < OVERTIME_RULE_CHANGE_DATE ? 180 : 240) * 60;
        const declarationsHere = covering(declarations, declarationCursor, piece);
        declarationCursor = declarationsHere.next;
        const approvalsHere = covering(approvals, approvalCursor, piece);
        approvalCursor = approvalsHere.next;
        const evidenceEdges = [...declarationsHere.overlaps, ...approvalsHere.overlaps]
            .flatMap(row => [row.start, row.end]);
        return cut(piece, evidenceEdges).flatMap(slice => {
            const declaration = declarationsHere.overlaps.find(row => row.start <= slice.start && row.end >= slice.end);
            const coveringApprovals = approvalsHere.overlaps.filter(row => row.start <= slice.start && row.end >= slice.end);
            const prior = daily.get(key) ?? previous;
            const dailyCertain = Math.max(0, dailyLimit - prior.possible);
            const dailyPossible = Math.max(0, dailyLimit - prior.confirmed);
            const annualCertain = annual ? Math.max(0, ANNUAL_LIMIT - annual.possible) : 0;
            const annualPossible = annual ? Math.max(0, ANNUAL_LIMIT - annual.confirmed) : Infinity;
            const edges = isSeventh ? [] : [dailyCertain, dailyPossible, annualCertain, annualPossible]
                .map(remaining => slice.start + remaining);
            const result = cut(slice, edges).flatMap(part => {
                const relative = part.start - slice.start;
                const dailyState = state(relative, dailyCertain, dailyPossible);
                const annualState = state(relative, annualCertain, annualPossible);
                const applicable = applicableApprovals(coveringApprovals, dailyState, annualState);
                const candidates = applicable.filter(row => row.verified === true);
                const currentDay = applicable.some(row => row.verified !== true) && day
                    ? { ...day, approvalsComplete: false } : day;
                const decision = approval => decideStatus(part, currentDay, asOf, declaration, approval, dailyState, annualState);
                const outcome = decision(candidates[0]);
                if (annual && !isSeventh && outcome.legalStatus !== 'CONFIRMED_ILLEGAL' &&
                    dailyState !== 'EXCEEDED' && annualState !== 'EXCEEDED') {
                    annual.possible += duration(part);
                    if (outcome.legalStatus === 'CONFIRMED_LEGAL') annual.confirmed += duration(part);
                }
                const classified = { ...part, ...outcome, dailyLimitSeconds: isSeventh || key < HISTORICAL_START ? null : dailyLimit,
                    declarationRef: declaration?.sourceRef ?? null, approvalRef: null,
                    ...(day?.reference && day.mode === 'RETROSPECTIVE' && asOf !== null && {
                        declarationMode: day.mode, submissionDeadline: nextMonthDeadline(part.date)
                    }),
                    ...(outcome.submissionStatus === 'SUBMITTABLE' && {
                        submissionBasis: candidates.length ? 'SPECIAL_APPROVAL' : 'GENERAL'
                    }),
                    ...(outcome.submissionStatus === 'SUBMITTABLE' && !candidates.length && {
                        submissionBounds: { dailyRemainingSeconds: dailyCertain - relative,
                            annualRemainingSeconds: annualCertain - relative }
                    }) };
                if (outcome.legalStatus !== 'SPECIAL_APPROVAL') return [classified];
                const allocations = evidence.allocateApproval
                    ? evidence.allocateApproval(part, candidates)
                    : [{ start: part.start, end: part.end, approvalRef: candidates[0].sourceRef }];
                const uncovered = decision(undefined);
                const portions = cut(classified, allocations.flatMap(item => [item.start, item.end]));
                return portions.map(portion => {
                    const covered = allocations.find(item => item.start <= portion.start && item.end >= portion.end);
                    return covered ? { ...portion, approvalRef: covered.approvalRef } : { ...portion, ...uncovered };
                });
            });
            if (!isSeventh) daily.set(key, {
                confirmed: prior.confirmed + duration(slice), possible: prior.possible + duration(slice)
            });
            return result;
        });
    });
}

module.exports = { classifyOvertimeEvidence, OVERTIME_RULE_CHANGE_DATE };
