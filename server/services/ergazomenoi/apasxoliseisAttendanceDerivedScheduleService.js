'use strict';

const { CARD_PAIR_STATE, resolveCardPairVerification } = require('./apasxoliseisCardPairResolverService');
const { normalizeTimeValue, timeToMinutes } = require('./apasxoliseisScenarioFactsService');
const { STATUS: REST_STATUS, evaluateSplitShiftRest } =
    require('./apasxoliseisRestPeriodPolicyService');

const DECLARED_PAIRS = Object.freeze(['01', '02', '03']);

function minutesToTime(total) {
    if (!Number.isFinite(total)) return null;
    const normalized = ((Math.round(total) % 1440) + 1440) % 1440;
    return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

function intervalDurationMinutes(start, end) {
    const from = timeToMinutes(start);
    const to = timeToMinutes(end);
    if (from === null || to === null || from === to) return 0;
    return to < from ? to + 1440 - from : to - from;
}

function totalDeclaredDailyMinutes(row = {}) {
    const intervalTotal = DECLARED_PAIRS.reduce((total, pair) => total + intervalDurationMinutes(
        row[`apo_ora_${pair}`], row[`eos_ora_${pair}`]
    ), 0);
    if (intervalTotal > 0) return intervalTotal;
    const hours = Number(String(row.ores_ergasias ?? '').replace(',', '.').trim());
    return Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : 0;
}

function resolveApologistikoArrivalDecision({ declaredStart, actualArrival, flexibleArrivalMinutes = 0 } = {}) {
    const declared = timeToMinutes(declaredStart);
    const actual = timeToMinutes(actualArrival);
    const flexible = Math.max(0, Number.parseInt(flexibleArrivalMinutes, 10) || 0);
    if (declared === null || actual === null) return Object.freeze({ resolved: false, requiresBook: false });
    return Object.freeze({
        resolved: true,
        requiresBook: actual < declared || actual > declared + flexible,
        declaredStartMinutes: declared,
        actualArrivalMinutes: actual,
        inclusiveLatestArrivalMinutes: declared + flexible
    });
}

function buildDurationAnchoredInterval({ row = {}, actualArrival } = {}) {
    const start = normalizeTimeValue(actualArrival);
    const startMinutes = timeToMinutes(start);
    const durationMinutes = totalDeclaredDailyMinutes(row);
    if (!start || startMinutes === null || durationMinutes <= 0) return null;
    return Object.freeze({ start, end: minutesToTime(startMinutes + durationMinutes), durationMinutes });
}

// One shift applies to all pairs. A tail on the last pair is assessed
// separately as work beyond the comparison schedule.
function resolveSplitScheduleFlexibilityDecision(row = {}, {
    flexibleArrivalMinutes = 0, earlyDepartureToleranceMinutes = 0
} = {}) {
    const pairs = DECLARED_PAIRS.map(pair => ({ pair,
        declaredStart: timeToMinutes(row[`apo_ora_${pair}`]),
        declaredEnd: timeToMinutes(row[`eos_ora_${pair}`]),
        cardStart: timeToMinutes(row[`cards_apo_ora_${pair}`]),
        cardEnd: timeToMinutes(row[`cards_eos_ora_${pair}`])
    })).filter(item => Object.values(item).slice(1).some(value => value !== null));
    if (pairs.length < 2 || pairs.some(item => Object.values(item).slice(1).some(value => value === null)))
        return { resolved: false, requiresBook: true };
    const shift = pairs[0].cardStart - pairs[0].declaredStart;
    const limit = Math.max(0, Number.parseInt(flexibleArrivalMinutes, 10) || 0);
    const tolerance = Math.max(0, Number.parseInt(earlyDepartureToleranceMinutes, 10) || 0);
    const requiresBook = shift < 0 || shift > limit || pairs.some((item, index) => {
        if (item.cardStart !== (item.declaredStart + shift) % 1440) return true;
        const declaredDuration = (item.declaredEnd - item.declaredStart + 1440) % 1440;
        const cardDuration = (item.cardEnd - item.cardStart + 1440) % 1440;
        const shortfall = declaredDuration - cardDuration;
        return declaredDuration === 0 || cardDuration === 0 ||
            (index === pairs.length - 1 ? shortfall > tolerance : shortfall !== 0);
    });
    return { resolved: true, requiresBook, dailyShiftMinutes: shift };
}

function buildValidSplitProgramCardProjection(row = {}, { flexibleArrivalMinutes = 0, earlyDepartureToleranceMinutes = 0, splitFlexibilityDecision = null } = {}) {
    const projected = {};
    let pairCount = 0;
    const hasDeviation = (splitFlexibilityDecision || resolveSplitScheduleFlexibilityDecision(row, {
        flexibleArrivalMinutes, earlyDepartureToleranceMinutes })).requiresBook;
    for (const pair of DECLARED_PAIRS) {
        const declaredStart = normalizeTimeValue(row[`apo_ora_${pair}`]);
        const declaredEnd = normalizeTimeValue(row[`eos_ora_${pair}`]);
        const cardStart = normalizeTimeValue(row[`cards_apo_ora_${pair}`]);
        const cardEnd = normalizeTimeValue(row[`cards_eos_ora_${pair}`]);
        if (!declaredStart || !declaredEnd || !cardStart || !cardEnd) continue;
        pairCount += 1;
        const decision = resolveApologistikoArrivalDecision({ declaredStart,
            actualArrival: cardStart, flexibleArrivalMinutes });
        const declaredDuration = intervalDurationMinutes(declaredStart, declaredEnd);
        projected[`apo_ora_${pair}_apologistika`] = cardStart;
        projected[`eos_ora_${pair}_apologistika`] = decision.requiresBook
            ? minutesToTime(timeToMinutes(cardStart) + declaredDuration) : cardEnd;
    }
    if (pairCount < 2 || !hasDeviation) return null;
    for (const pair of DECLARED_PAIRS) {
        projected[`apo_ora_${pair}_apologistika`] ||= '';
        projected[`eos_ora_${pair}_apologistika`] ||= '';
    }
    const projectedAsCards = Object.fromEntries(DECLARED_PAIRS.flatMap((pair) => [
        [`cards_apo_ora_${pair}`, projected[`apo_ora_${pair}_apologistika`]],
        [`cards_eos_ora_${pair}`, projected[`eos_ora_${pair}_apologistika`]]
    ]));
    if (evaluateSplitShiftRest(projectedAsCards).status !== REST_STATUS.READY) return null;
    return Object.freeze({ apologistiko_biblio: true, ...projected });
}

function resolveSafeStartOnlyOrphan(row = {}, { flexibleArrivalMinutes = 0 } = {}) {
    const verification = resolveCardPairVerification(row);
    if (verification.completePairs.length !== 0 || verification.unresolvedPairs.length !== 1) return null;
    const orphan = verification.unresolvedPairs[0];
    if (orphan.state !== CARD_PAIR_STATE.START_ONLY) return null;
    const anchored = buildDurationAnchoredInterval({ row, actualArrival: orphan.start });
    if (!anchored) return null;
    const declaredStart = normalizeTimeValue(row[`apo_ora_${orphan.pairNumber}`]) ||
        DECLARED_PAIRS.map((pair) => normalizeTimeValue(row[`apo_ora_${pair}`])).find(Boolean);
    const decision = resolveApologistikoArrivalDecision({ declaredStart, actualArrival: orphan.start,
        flexibleArrivalMinutes });
    if (!decision.resolved) return null;
    return Object.freeze({ pairNumber: orphan.pairNumber, ...anchored,
        requiresBook: decision.requiresBook, diagnostic: 'SAFE_START_ONLY_ORPHAN_DERIVED' });
}

function buildAutoAttendanceReset() {
    return {
        apologistiko_biblio: false,
        apo_ora_01_apologistika: '', eos_ora_01_apologistika: '',
        apo_ora_02_apologistika: '', eos_ora_02_apologistika: '',
        apo_ora_03_apologistika: '', eos_ora_03_apologistika: ''
    };
}

function buildFlexibleArrivalComparison(row, { flexibleArrivalMinutes, earlyDepartureToleranceMinutes = 0 }) {
    if (!Number.isSafeInteger(flexibleArrivalMinutes) || flexibleArrivalMinutes < 0) return null;
    const declared = DECLARED_PAIRS.map(pair => ({ pair, start: row[`apo_ora_${pair}`], end: row[`eos_ora_${pair}`] }))
        .filter(({ start, end }) => start || end);
    const cards = resolveCardPairVerification(row);
    if (!declared.length || cards.hasUnresolvedCardEvidence || declared.length !== cards.completePairs.length ||
        declared.some(({ pair, start, end }, index) => !intervalDurationMinutes(start, end) ||
            cards.completePairs[index].pairNumber !== pair)) return null;

    const arrival = resolveApologistikoArrivalDecision({ declaredStart: declared[0].start,
        actualArrival: cards.completePairs[0].start, flexibleArrivalMinutes });
    if (!arrival.resolved || arrival.requiresBook) return null;
    if (declared.length > 1) {
        const split = resolveSplitScheduleFlexibilityDecision(row, { flexibleArrivalMinutes, earlyDepartureToleranceMinutes });
        if (!split.resolved || split.requiresBook) return null;
    }
    const shift = arrival.actualArrivalMinutes - arrival.declaredStartMinutes;
    const pairs = declared.map(({ pair, start, end }) => ({
        pair, start: minutesToTime(timeToMinutes(start) + shift), end: minutesToTime(timeToMinutes(end) + shift)
    }));
    return { shift, pairs };
}

module.exports = { intervalDurationMinutes, totalDeclaredDailyMinutes, minutesToTime,
    resolveApologistikoArrivalDecision, buildDurationAnchoredInterval,
    buildValidSplitProgramCardProjection, resolveSplitScheduleFlexibilityDecision, resolveSafeStartOnlyOrphan,
    buildAutoAttendanceReset, buildFlexibleArrivalComparison };
