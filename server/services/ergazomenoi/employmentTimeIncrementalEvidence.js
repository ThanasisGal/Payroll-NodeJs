'use strict';

const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { addDays, civilDate, instant, localBoundary, monday } = require('./employmentTimeIntervals');
const { RULE_VERSION, VERSION } = require('./employmentTimeCalculationService');

const revision = value => createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
const noAnnual = 'UNKNOWN';

// A workspace belongs to an explicitly authorized isolated execution, and may
// be reused for subsequent requests in that scope. Entries have a bounded lifetime.
function createEmploymentTimeEvidenceWorkspace({ limit = 10000, persistedRows, onCalculate = () => {} } = {}) {
    const entries = new Map();
    const workspace = {
        durable: Array.isArray(persistedRows),
        onCalculate,
        read(key) { return entries.get(key); },
        remember(key, result) {
            entries.delete(key);
            entries.set(key, result);
            if (entries.size > limit) entries.delete(entries.keys().next().value);
        }
    };
    if (workspace.durable) restore(workspace, persistedRows);
    return workspace;
}

const entriesInOrder = entries => [...entries].sort(([left], [right]) => left.localeCompare(right));
function restore(workspace, rows) {
    const groups = Map.groupBy(rows.filter(row => row.employment_time_result?.dependencies?.format === 'employment-time-dependencies:v1'),
        row => row.employment_time_result.dependencies.slot);
    for (const [slot, group] of groups) {
        const { format, count, checksum, ...record } = group[0].employment_time_result.dependencies;
        if (count !== group.length) continue;
        const values = new Map();
        for (const row of group) {
            const { dependencies, timeSettlementReceipt, ...result } = row.employment_time_result;
            if (dependencies.checksum !== checksum || result.version !== VERSION ||
                result.ruleVersion !== RULE_VERSION) break;
            values.set(String(row._id), result);
        }
        if (values.size !== count || revision(entriesInOrder(values)) !== checksum) continue;
        workspace.remember(slot, { ...record, result: [...values] });
    }
}

function persistableWorkspaceResult(workspace, slot, input, values) {
    const raw = entriesInOrder(values);
    workspace.remember(slot, { ...input, result: structuredClone(raw) });
    return readWorkspaceResult(workspace, slot, { ...input, result: raw }, raw[0]?.[1].asOf);
}

function readWorkspaceResult(workspace, slot, cached, asOf) {
    const { result: entries, ...input } = cached;
    const dependencies = workspace.durable ? {
        format: 'employment-time-dependencies:v1', slot, ...input, count: entries.length, checksum: revision(entries)
    } : null;
    return new Map(entries.map(([id, value]) => [id, { ...structuredClone(value),
        asOf: workspace.durable ? value.asOf : asOf, ...(dependencies ? { dependencies } : {}) }]));
}

function overlaps(interval, start, end) {
    return instant(interval.start) < end && instant(interval.end) > start;
}

function mayDependOnAnnual(result) {
    return [...result.values()].some(day => day.intervals.some(interval =>
        interval.category === 'OVERTIME' && interval.overtimeOrigin !== 'SEVENTH_DAY' &&
        !['REST_VIOLATION', 'WORKING_TIME_LIMIT_VIOLATION', 'REQUIRED_TIMELY_DECLARATION_MISSING']
            .includes(interval.statusReason)));
}

function relevantCheckpoint(evidence, start) {
    const year = start.slice(0, 4);
    return (evidence?.annual ?? []).find(item => item.year === year && item.complete === true &&
        item.reference && Number.isSafeInteger(item.usedSeconds) && item.usedSeconds >= 0 &&
        instant(item.before) === localBoundary(start, 0));
}

function clockEvaluationRevision(evidence, asOf, rangeEnd) {
    // When no exact proof exists, there can be no time-driven change to the
    // declaration deadline or to the usable set of receipts in the assessment.
    return evidence.days.some(day => day.mode === 'PREDECLARED' || day.mode === 'RETROSPECTIVE') ||
        evidence.declarations.some(item => item.active && instant(item.received) >= rangeEnd)
        ? asOf : evidence.declarations.filter(item => item.active && instant(item.received) <= asOf).length;
}

function annualKey(checkpoint) {
    return checkpoint ? revision([checkpoint.year, checkpoint.before, checkpoint.usedSeconds, checkpoint.reference])
        : noAnnual;
}

function restFacts(days, date) {
    const day = days.get(date);
    const previousDate = addDays(date, -1), followingDate = addDays(date, 1);
    const prev = days.get(previousDate), next = days.get(followingDate);
    const first = item => Math.min(...item.day.intervals.map(value => instant(value.start)));
    const last = item => Math.max(...item.day.intervals.map(value => instant(value.end)));
    const coverage = item => item?.day.coverage === 'CERTIFIED';
    const gap = (left, right) => coverage(left) && coverage(right) &&
        left.day.intervals.length && right.day.intervals.length
        ? Math.max(0, first(right) - last(left)) : null;
    const week = monday(date);
    const weekDays = Array.from({ length: 7 }, (_, index) => days.get(addDays(week, index)));
    const knownGaps = weekDays.slice(1).map((right, index) => gap(weekDays[index], right)).filter(value => value != null);
    return { previousDate, followingDate, previousGapSeconds: gap(prev, day),
        followingGapSeconds: gap(day, next), weekCoverage: weekDays.every(coverage) ? 'CERTIFIED' : 'UNKNOWN',
        adjacentWorkGapsSeconds: knownGaps,
        // Gaps alone do not attest the complete legal rest rule or exemptions.
        legalStatus: 'UNKNOWN' };
}

function preparedWeek(input, start, through, evidence) {
    const startSecond = localBoundary(start, 0);
    const endSecond = localBoundary(addDays(through, 1), 0);
    const map = new Map();
    for (let date = addDays(start, -1); date <= addDays(through, 1); date = addDays(date, 1))
        if (input.days.has(date)) map.set(date, input.days.get(date));
    const local = [...map].filter(([date]) => date >= start && date <= through);
    const days = new Map(local);
    const intervals = local.flatMap(([, item]) => item.day.intervals);
    const breaks = local.flatMap(([, item]) => item.breaks ?? []);
    const holidays = [...input.holidays].filter(date => date >= start && date <= through).sort();
    const legal = {
        days: (evidence.days ?? []).filter(day => day.date >= start && day.date <= through),
        declarations: (evidence.declarations ?? []).filter(item => overlaps(item, startSecond, endSecond)),
        approvals: (evidence.approvals ?? []).filter(item => overlaps(item, startSecond, endSecond)),
        unverifiedApprovals: (evidence.unverifiedApprovals ?? []).filter(item => overlaps(item, startSecond, endSecond))
    };
    const physical = local.map(([date, item]) => [date, item.day, item.breaks, item.source,
        String(item.entry.row._id), item.entry.row.is_locked === true, item.entry.origin]);
    const neighbors = [map.get(addDays(start, -1)), map.get(addDays(through, 1))]
        .map(item => item && [item.day.coverage, item.day.intervals, item.breaks]);
    const key = revision([VERSION, RULE_VERSION, start, through, physical, neighbors, holidays, legal,
        clockEvaluationRevision(legal, input.asOf, endSecond)]);
    return { key, days, intervals, breaks, holidays, legal };
}

function hasOuterWeekDependencies(input) {
    return [...input.days].some(([date, item]) => item.day.intervals.some(interval =>
        monday(civilDate(instant(interval.start))) !== monday(date) ||
        monday(civilDate(instant(interval.end) - 1)) !== monday(date)) ||
        item.day.terms?.hotelAveraging === true || item.day.terms?.regime === 'ARRANGEMENT');
}

function calculateIncrementalEmploymentTime(input, run) {
    const { workspace, scopeKey, code, supplied, from, through, asOf, days, allocateApproval } = input;
    const starts = [];
    for (let date = monday(from); date <= through; date = addDays(date, 7))
        starts.push(date < from ? from : date);
    const scopedEvidence = start => supplied?.overtimeByStart?.get(start) ?? supplied?.overtime ?? {};
    const initial = relevantCheckpoint(scopedEvidence(from), from);
    const covered = starts.length === 1 || starts.every(start => relevantCheckpoint(scopedEvidence(start), start)) ||
        !initial;

    // The core represents an exact starting balance or an unknown one. A
    // calculable but non-exact running range and a crossing shift must stay in
    // one call to preserve the established allocation semantics.
    if (!covered || hasOuterWeekDependencies(input)) {
        const scope = `${scopeKey}|${code}|range|${from}|${through}`;
        const weeks = starts.map(start => preparedWeek(input, start,
            [addDays(monday(start), 6), through].sort()[0], scopedEvidence(start)));
        const material = weeks.map(week => week.key);
        const key = revision([RULE_VERSION, material, scopedEvidence(from)?.annual ?? []]);
        const cached = workspace.read(scope);
        if (cached?.key === key && !(allocateApproval && weeks.some(week => week.legal.approvals.length)))
            return readWorkspaceResult(workspace, scope, cached, asOf);
        const before = performance.now();
        const values = run({ ...input, overtime: scopedEvidence(from), rest: date => restFacts(days, date) });
        workspace.onCalculate?.({ code, from, through, range: true, milliseconds: performance.now() - before });
        return persistableWorkspaceResult(workspace, scope, { key }, values);
    }

    const result = new Map();
    for (const start of starts) {
        const last = [addDays(monday(start), 6), through].sort()[0];
        const evidence = scopedEvidence(start);
        const checkpoint = relevantCheckpoint(evidence, start);
        const annual = annualKey(checkpoint);
        const week = preparedWeek(input, start, last, evidence);
        const slot = `${scopeKey}|${code}|week|${start}`;
        const cached = workspace.read(slot);
        if (cached?.key === week.key && (cached.annual === annual || !cached.annualSensitive) &&
            !(allocateApproval && week.legal.approvals.length)) {
            for (const [id, value] of readWorkspaceResult(workspace, slot, cached, asOf)) result.set(id, value);
            continue;
        }
        const before = performance.now();
        const calculated = run({ ...week, from: start, through: last, asOf, allocateApproval,
            overtime: { ...week.legal, annual: checkpoint ? [checkpoint] : [] },
            rest: date => restFacts(days, date) });
        workspace.onCalculate?.({ code, from: start, through: last, range: false, milliseconds: performance.now() - before });
        for (const [id, value] of persistableWorkspaceResult(workspace, slot,
            { key: week.key, annual, annualSensitive: mayDependOnAnnual(calculated) }, calculated)) result.set(id, value);
    }
    return result;
}

module.exports = { createEmploymentTimeEvidenceWorkspace, calculateIncrementalEmploymentTime, restFacts };
