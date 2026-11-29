'use strict';

const { createHash } = require('node:crypto');
const C = require('./employeeHistoryAutomaticReconstructionContract');
const { calendarDate, normalizeEmploymentProfileSubmission } = require('../../utils/ergazomenoi/employmentProfileContract');

const MAX_HISTORY_ROWS = 1000;
// History's schema deliberately has no defaults for these profile facts.
// Zero arrival tolerance is usable evidence. Zero full-time contractual hours
// is a legacy empty base (submission readers use a fallback), not a zero-hour
// full-time contract. Neither missing value may be fabricated during settlement.
const RECORDED_NUMERIC_FACTS = Object.freeze(['evelikth_proselefsh', 'symbatikes_ores_ergasias']);
const SOURCES = Object.freeze({
    EXISTING: 'EXISTING', HIRE: 'DETERMINISTIC_HIRE_BOUNDARY',
    CONTRACT_CHANGE: 'DETERMINISTIC_CONTRACT_CHANGE_BOUNDARY',
    NEXT_BOUNDARY: 'DETERMINISTIC_NEXT_PERIOD_BOUNDARY', CONTINUATION: 'DETERMINISTIC_CONTINUATION_BOUNDARY',
    PREVIOUS: 'PREVIOUS_PERIOD', NEXT: 'NEXT_PERIOD', CURRENT: 'CURRENT_EMPLOYEE',
    DEFAULT: 'DEFAULT_VALUE', ASSUMPTION: 'APPLICATION_ASSUMPTION',
    FINAL_END: 'AUTHORITATIVE_FINAL_BOUNDARY', OPEN_END: 'DETERMINISTIC_OPEN_BOUNDARY'
});

function day(value) {
    try { return calendarDate(value)?.toISOString().slice(0, 10) || null; } catch { return null; }
}
function addDays(value, count) {
    const date = calendarDate(value);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
}
function clone(value) {
    if (value instanceof Date) return new Date(value.getTime());
    // Preserve native BSON identity, including survivor references. Do not
    // spread or JSON-clone ObjectId internals (PR #302/#303 regression).
    if (value?._bsontype === 'ObjectId' && typeof value.toHexString === 'function') {
        try { return new value.constructor(value.toHexString()); }
        // A corrupt BSON identity is opaque and cannot be reconstructed. The
        // blocked path retains it untouched instead of throwing while reporting.
        catch { return value; }
    }
    if (Buffer.isBuffer(value)) return Buffer.from(value);
    if (value instanceof Uint8Array) return new Uint8Array(value);
    if (Array.isArray(value)) return value.map(clone);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, clone(nested)]));
}
function stable(value) {
    if (value === undefined) return { $missing: true };
    if (value instanceof Date) return { $date: Number.isNaN(value.getTime()) ? 'INVALID' : value.toISOString() };
    if (typeof value?.toHexString === 'function') return { $oid: value.toHexString() };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $number: String(value) };
    if (Array.isArray(value)) return value.map(stable);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}
const stringify = value => JSON.stringify(stable(value));
const equal = (left, right) => stringify(left) === stringify(right);
const id = row => typeof row?._id?.toHexString === 'function' ? row._id.toHexString() : String(row?._id ?? '');
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const nonEmpty = value => value !== null && value !== undefined && value !== '';

function usable(field, value) {
    switch (C.PROFILE_FIELD_TYPES[field]) {
    case 'Number': return typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
        (!C.CRITICAL_NUMBERS.includes(field) || value > 0);
    case 'Boolean': return typeof value === 'boolean';
    case 'String': return typeof value === 'string' && value.trim() !== '';
    case 'Array': return Array.isArray(value) && value.every(item => Number.isInteger(item) && item >= 1 && item <= 7);
    case 'Date': return day(value) !== null;
    default: return false;
    }
}
function recordedNumericFact(field, value) {
    return usable(field, value) && (field !== 'symbatikes_ores_ergasias' || value > 0);
}
// Legacy temporal resolution needs STANDARD_FIELDS, not a complete V1 facts
// snapshot. Keep that distinction: optional absence never certifies V1 or an
// ERGANI submission. Arrival tolerance does affect card-derived decisions.
// The current no-card switch has no historical effective interval in this model;
// it cannot prove non-applicability for an earlier employment period.
function numericFactRequirement({ field, historyRows }) {
    if (historyRows.some(row => row.employment_profile_schema_version != null)) {
        return { required: true, reason: 'VERSIONED_PROFILE_REQUIRES_RECORDED_FACT',
            businessRationale: 'Το προφίλ δηλώνει πιστοποιημένη έκδοση και χρειάζεται καταγεγραμμένα στοιχεία, σύμφωνα με τη σύμβασή του.' };
    }
    if (field === 'symbatikes_ores_ergasias') {
        return { required: false, reason: 'LEGACY_PERIOD_DOES_NOT_REQUIRE_FULL_TIME_BASE',
            businessRationale: 'Η παλιά ιστορική περίοδος επιλύεται από τις πραγματικές ημέρες και ώρες εργασίας. Η βάση ωρών πλήρους απασχόλησης παραμένει μη καταγεγραμμένη· δεν πιστοποιείται τιμή για υποβολή.' };
    }
    return { required: true, reason: 'CARD_ARRIVAL_TOLERANCE_OR_APPLICABILITY_UNKNOWN',
        businessRationale: 'Λείπει η πραγματική ευέλικτη προσέλευση της περιόδου. Η τρέχουσα ένδειξη κάρτας δεν αποδεικνύει ιστορική μη εφαρμογή, επειδή δεν έχει καταγεγραμμένο διάστημα ισχύος. Η τιμή επηρεάζει αποφάσεις που προκύπτουν από τις κάρτες.' };
}
function compatible(left, right) {
    return C.COMPATIBILITY_FIELDS.every(field =>
        !usable(field, left[field]) || !usable(field, right[field]) || equal(left[field], right[field]));
}

function validIdentity(value) {
    try {
        return (typeof value === 'string' && value.trim() !== '') ||
            (value?._bsontype === 'ObjectId' && typeof value.toHexString === 'function' &&
                /^[a-f0-9]{24}$/i.test(value.toHexString()));
    } catch { return false; }
}

// This is an input-state token for future stale protection, not a hash of the
// filled result: accepting a proposal should change the token. Informational
// dates, audit numbering, timestamps, Mongoose version and fences never enter it.
function semanticFingerprint({ scope, currentEmployee, completeHistoryRows }) {
    const fields = [...C.SCOPE_FIELDS, '_id', ...C.FIELD_GROUPS.TEMPORAL_SEMANTIC,
        ...C.PROFILE_FIELDS, ...C.FIELD_GROUPS.CANONICAL_METADATA];
    const project = record => Object.fromEntries(fields.filter(field => Object.hasOwn(record || {}, field))
        .map(field => [field, record[field]]));
    return createHash('sha256').update(stringify({ version: C.VERSION,
        scope: Object.fromEntries(C.SCOPE_FIELDS.map(field => [field, scope?.[field]])),
        employee: project(currentEmployee),
        history: completeHistoryRows.map(project).map(stringify).sort()
    })).digest('hex');
}

// Plans are internal evidence, never commands to apply. PLANNED/NO_OP means no
// unresolved assumption, REVIEW_REQUIRED exposes assumptions/invalid evidence,
// BLOCKED returns unchanged physical rows where a temporal state cannot be
// established. No insert/delete/retirement/current-Employee patch is emitted.
function planEmployeeHistoryAutomaticReconstruction({ scope, currentEmployee = {}, completeHistoryRows = [],
    requireRecordedNumericFacts = false, preserveUnrecordedNumbers = false, preserveRecordedBoundaries = false,
    archiveAudits = [] } = {}) {
    const archiveInput = { scope, currentEmployee, completeHistoryRows, archiveAudits };
    const activeRows = archiveAudits.length && Array.isArray(completeHistoryRows)
        ? require('./employeeHistoryArchiveStateService').visibleRows(archiveInput) : completeHistoryRows;
    if (Array.isArray(activeRows) && activeRows.length !== completeHistoryRows.length) {
        const planned = planEmployeeHistoryAutomaticReconstruction({ scope, currentEmployee, completeHistoryRows: activeRows,
            requireRecordedNumericFacts, preserveUnrecordedNumbers, preserveRecordedBoundaries: true });
        const proposed = new Map(planned.proposedRows.map(row => [String(row._id), row]));
        // Full physical parity at the write boundary; retired sources are KEEP
        // evidence, never planning/source events or permission to fill a gap.
        return { ...planned, proposedRows: completeHistoryRows.map(row => proposed.get(String(row._id)) || row) };
    }
    const financialFields = preserveUnrecordedNumbers
        ? new Set(require('./employeeHistoryBusinessFactResolutionPlannerService').PAY_FIELDS) : null;
    const factUsable = (field, value) => preserveUnrecordedNumbers && /^poso_symbashs_/.test(field)
        ? typeof value === 'number' && Number.isFinite(value)
        : requireRecordedNumericFacts && RECORDED_NUMERIC_FACTS.includes(field)
            ? recordedNumericFact(field, value) : usable(field, value);
    const compatibleFacts = (left, right) => compatible(left, right) &&
        (!preserveUnrecordedNumbers || C.PROFILE_FIELDS.every(field =>
            !factUsable(field, left[field]) || !factUsable(field, right[field]) || equal(left[field], right[field]))) &&
        (!requireRecordedNumericFacts || RECORDED_NUMERIC_FACTS.every(field =>
            !factUsable(field, left[field]) || !factUsable(field, right[field]) || equal(left[field], right[field])));
    const plan = { version: C.VERSION, status: 'PLANNED', semanticFingerprint: null,
        logicalPeriods: [], proposedRows: [], rowDiffs: [], assumptions: [], warnings: [],
        diagnostics: { physicalRowCount: Array.isArray(completeHistoryRows) ? completeHistoryRows.length : 0,
            logicalPeriodCount: 0, proposedFieldChangeCount: 0, provenanceCounts: {}, redundantArtifactCount: 0 } };
    const warning = (code, field, details = {}) => {
        if (!plan.warnings.some(item => item.code === code && item.field === field)) {
            plan.warnings.push({ code, ...(field ? { field } : {}), ...details });
        }
    };
    const assumption = (code, extra = {}) => {
        plan.assumptions.push({ code, sourceType: SOURCES.ASSUMPTION, confidence: 'ASSUMED', ...extra });
    };
    const blocked = code => {
        plan.status = 'BLOCKED';
        warning(code);
        plan.warnings.at(-1).classification = C.BLOCKED_REASON_CLASSIFICATION[code];
        plan.logicalPeriods = [];
        plan.rowDiffs = [];
        plan.proposedRows = Array.isArray(completeHistoryRows) ? clone(completeHistoryRows) : [];
        return plan;
    };
    if (!Array.isArray(completeHistoryRows) || !currentEmployee || typeof currentEmployee !== 'object' ||
        completeHistoryRows.some(row => !row || typeof row !== 'object') ||
        (nonEmpty(currentEmployee._id) && !validIdentity(currentEmployee._id)) ||
        !C.SCOPE_FIELDS.every(field => typeof scope?.[field] === 'string' && scope[field].trim() &&
            currentEmployee[field] === scope[field] && completeHistoryRows.every(row => row[field] === scope[field])) ||
        completeHistoryRows.some(row => !validIdentity(row._id)) ||
        new Set(completeHistoryRows.map(id)).size !== completeHistoryRows.length) {
        return blocked('INVALID_OR_CONFLICTING_INPUT');
    }
    if (completeHistoryRows.length > MAX_HISTORY_ROWS) return blocked('HISTORY_SIZE_LIMIT_EXCEEDED');
    if (completeHistoryRows.some(row => nonEmpty(row.employment_history_canonical_survivor_id) &&
        (!validIdentity(row.employment_history_canonical_survivor_id) ||
            String(row.employment_history_canonical_survivor_id) === String(row._id)))) {
        return blocked('INVALID_CANONICAL_REFERENCE');
    }
    plan.semanticFingerprint = semanticFingerprint({ scope, currentEmployee, completeHistoryRows });
    const rows = [...completeHistoryRows].sort((a, b) => compare(id(a), id(b)));
    plan.proposedRows = clone(rows);
    if (!rows.length) { plan.status = 'NO_HISTORY'; return plan; }
    const proposedById = new Map(plan.proposedRows.map(row => [id(row), row]));
    if (rows.some(row => nonEmpty(row.employment_history_canonical_status) &&
        !['REDUNDANT_REFERENCED', 'WITHDRAWN_ERRONEOUS'].includes(row.employment_history_canonical_status))) {
        return blocked('UNKNOWN_CANONICAL_STATUS');
    }
    // Keep this pure planner independent of model/read adapters. These are the
    // same two persisted inactive statuses used by semanticHistoryRows.
    const active = rows.filter(row => !['REDUNDANT_REFERENCED', 'WITHDRAWN_ERRONEOUS']
        .includes(row.employment_history_canonical_status));
    plan.diagnostics.redundantArtifactCount = rows.length - active.length;
    // An inactive fact is not evidence for inventing replacement terms. It only
    // requires review when its former boundary is still an uncovered part of
    // a genuine cycle; fully covered active history remains usable.
    if (rows.filter(row => row.employment_history_canonical_status === 'WITHDRAWN_ERRONEOUS').some(row => {
        const hire = day(row[C.HIRE]), from = day(row[C.START]) || hire;
        const members = active.filter(item => day(item[C.HIRE]) === hire);
        if (!hire || !from || from < hire || hire !== day(currentEmployee[C.HIRE]) && !members.length) return false;
        const departure = hire === day(currentEmployee[C.HIRE]) ? day(currentEmployee[C.DEPARTURE]) :
            members.map(item => day(item[C.DEPARTURE])).filter(Boolean).sort()[0];
        if (departure && from > departure) return false;
        return !members.some(item => day(item[C.START]) && day(item[C.START]) <= from &&
            (!day(item[C.END]) || day(item[C.END]) >= from));
    })) return blocked('WITHDRAWN_HISTORY_REQUIRES_USER_CONFIRMATION');
    if (!active.length) { plan.status = 'NO_ACTIVE_HISTORY'; return plan; }
    // Redundant referenced artifacts are preserved in full, but cannot donate
    // lifecycle/profile evidence or create events, even with unusual dates.
    for (const record of [currentEmployee, ...active]) {
        for (const field of C.FIELD_GROUPS.TEMPORAL_SEMANTIC.filter(field => field !== 'afora_proslhpsh')) {
            if (nonEmpty(record[field]) && !day(record[field])) warning('INVALID_TEMPORAL_DATE', field);
        }
    }
    const currentHire = day(currentEmployee[C.HIRE]);
    const hires = [...new Set(active.map(row => day(row[C.HIRE])).filter(Boolean))].sort();
    if (!hires.length && currentHire) hires.push(currentHire);
    const inferredHire = !hires.length;
    if (inferredHire) {
        const baseline = [currentEmployee, ...active].flatMap(row => [day(row[C.START]), day(row[C.CHANGE])])
            .filter(Boolean).sort()[0];
        if (!baseline) return blocked('NO_TEMPORAL_BASELINE');
        hires.push(baseline);
        assumption('HIRE_INFERRED_FROM_EARLIEST_PROFILE_EVENT', { periodFrom: baseline });
    }
    const cycles = hires.map((hire, index) => ({ hire, nextHire: hires[index + 1] || null, rows: [], groups: [] }));
    for (const row of active) {
        const hire = day(row[C.HIRE]);
        const anchor = day(row[C.START]) || day(row[C.CHANGE]);
        const candidates = hire ? cycles.filter(cycle => cycle.hire === hire)
            : anchor ? cycles.filter(cycle => anchor >= cycle.hire && (!cycle.nextHire || anchor < cycle.nextHire))
                : cycles.length === 1 ? cycles : [];
        const chosen = candidates.length === 1 ? candidates[0]
            : [...cycles].reverse().find(cycle => anchor && anchor >= cycle.hire) || cycles[0];
        if (candidates.length !== 1) assumption('EMPLOYMENT_CYCLE_ASSUMED', {
            sourceHistoryIds: [clone(row._id)], periodFrom: chosen.hire,
            resolution: 'LATEST_HIRE_NOT_AFTER_PROFILE_ANCHOR_ELSE_EARLIEST_HIRE'
        });
        chosen.rows.push(row);
    }

    const changeField = (row, field, value, provenance) => {
        // Date-only inputs are semantically equivalent to midnight BSON dates.
        if (equal(row[field], value) || ((value instanceof Date || C.PROFILE_FIELD_TYPES[field] === 'Date') &&
            day(value) && day(row[field]) === day(value))) return;
        proposedById.get(id(row))[field] = clone(value);
        plan.rowDiffs.push({ historyId: clone(row._id), field,
            before: row[field] === undefined ? null : clone(row[field]),
            beforeMissing: row[field] === undefined, after: clone(value), ...clone(provenance) });
    };
    const evidence = (sourceType, sourceHistoryId = null, sourceField = null, confidence = 'INFERRED') =>
        ({ sourceType, sourceHistoryId: clone(sourceHistoryId), sourceField, confidence });

    for (const cycle of cycles) {
        const hireSource = cycle.rows.find(row => day(row[C.HIRE]) === cycle.hire);
        const byStart = new Map();
        const unanchored = [];
        const add = (row, from, provenance) => {
            if (!byStart.has(from)) byStart.set(from, { from, rows: [], startSources: new Map(), cycle });
            const group = byStart.get(from);
            group.rows.push(row);
            group.startSources.set(id(row), provenance);
        };
        for (const row of cycle.rows) {
            const start = day(row[C.START]);
            const change = day(row[C.CHANGE]);
            const genuineHire = row.afora_proslhpsh === true && (!change || change <= cycle.hire);
            if (genuineHire) {
                add(row, cycle.hire, evidence(SOURCES.HIRE,
                    day(row[C.HIRE]) ? row._id : hireSource?._id, C.HIRE, 'DETERMINISTIC'));
                if (start && start !== cycle.hire) assumption('EXISTING_INITIAL_START_AFTER_HIRE', {
                    field: C.START, sourceHistoryIds: [clone(row._id)], periodFrom: cycle.hire,
                    resolution: 'GENUINE_HIRE_ESTABLISHES_INITIAL_PERIOD'
                });
            } else if (start && start >= cycle.hire && (!cycle.nextHire || start < cycle.nextHire)) {
                const competingChange = change && change !== start && change >= cycle.hire &&
                    (!cycle.nextHire || change < cycle.nextHire);
                add(row, start, evidence(competingChange ? SOURCES.ASSUMPTION : SOURCES.EXISTING,
                    row._id, C.START, competingChange ? 'ASSUMED' : 'EXISTING'));
                if (competingChange) assumption('COMPETING_PROFILE_START_BOUNDARIES', {
                    sourceHistoryIds: [clone(row._id)], periodFrom: start,
                    candidatePeriodStarts: [change, start].sort(), resolution: 'EXPLICIT_WORK_TERMS_START'
                });
            } else if (change && change >= cycle.hire && (!cycle.nextHire || change < cycle.nextHire)) {
                add(row, change, evidence(change === cycle.hire ? SOURCES.HIRE : SOURCES.CONTRACT_CHANGE,
                    row._id, C.CHANGE, 'DETERMINISTIC'));
            } else if (row.afora_proslhpsh === true || (day(row[C.HIRE]) && !start && !change)) {
                add(row, cycle.hire, { ...evidence(SOURCES.HIRE,
                    day(row[C.HIRE]) ? row._id : hireSource?._id, C.HIRE, 'DETERMINISTIC'),
                originSourceType: hireSource ? SOURCES.EXISTING : SOURCES.CURRENT });
            } else unanchored.push(row);
            if (start && (start < cycle.hire || (cycle.nextHire && start >= cycle.nextHire))) {
                assumption('INCONSISTENT_EXISTING_START', { sourceHistoryIds: [clone(row._id)] });
            }
        }
        // A missing start can be proved by surrounding explicit end/start facts.
        // No row number, input position, creation time or schedule date is used.
        unanchored.sort((a, b) => compare(day(a[C.END]) || '', day(b[C.END]) || '') || compare(id(a), id(b)));
        for (const row of unanchored) {
            const end = day(row[C.END]);
            const groups = [...byStart.values()].sort((a, b) => compare(a.from, b.from));
            const boundaries = groups.flatMap((group, index) => {
                const next = groups[index + 1];
                return group.rows.filter(previous => day(previous[C.END]))
                    .map(previous => ({ from: addDays(day(previous[C.END]), 1),
                        sourceId: previous._id, nextId: next?.rows[0]._id }))
                    .filter(({ from }) => end && from > group.from && from <= end &&
                        (!next || (from < next.from && addDays(end, 1) === next.from)));
            });
            const unique = [...new Set(boundaries.map(item => item.from))];
            if (unique.length === 1 && !byStart.has(unique[0])) {
                const boundary = boundaries.find(item => item.from === unique[0]);
                add(row, unique[0], { ...evidence(SOURCES.CONTINUATION, boundary.sourceId, C.END, 'DETERMINISTIC'),
                    sourceHistoryIds: [boundary.sourceId, boundary.nextId].filter(value => value != null).map(clone) });
                continue;
            }
            const compatibleGroups = groups.filter(group => group.rows.every(other => compatibleFacts(row, other)));
            // Prefer the earliest compatible state; if none is compatible,
            // establish the hire baseline or select the earliest known state.
            // Identity only breaks ties; schedule dates and aa never participate.
            const chosen = compatibleGroups[0] || groups[0];
            const from = chosen?.from || cycle.hire;
            add(row, from, evidence(SOURCES.ASSUMPTION, chosen?.rows[0]._id, C.START, 'ASSUMED'));
            assumption(compatibleGroups.length === 1 ? 'UNDATED_ROW_ATTACHED_TO_UNIQUE_COMPATIBLE_PERIOD'
                : 'UNDATED_ROW_PLACEMENT_ASSUMED', { sourceHistoryIds: [clone(row._id)],
                periodFrom: from, candidatePeriodStarts: (compatibleGroups.length ? compatibleGroups : groups).map(item => item.from),
                resolution: 'EARLIEST_COMPATIBLE_PERIOD_ELSE_EARLIEST_STATE_ELSE_HIRE' });
        }
        cycle.groups = [...byStart.values()].sort((a, b) => compare(a.from, b.from));
        for (const group of cycle.groups) {
            group.rows.sort((a, b) => compare(id(a), id(b)));
            group.raw = {};
            group.donors = {};
            group.conflictingFields = new Set();
            const quality = row => [
                Number(day(row[C.START]) === group.from),
                Number((row.afora_proslhpsh === true && group.from === cycle.hire &&
                    (!day(row[C.CHANGE]) || day(row[C.CHANGE]) <= cycle.hire)) || day(row[C.CHANGE]) === group.from),
                C.PROFILE_FIELDS.filter(field => factUsable(field, row[field])).length
            ];
            const rank = (left, right) => {
                const a = quality(left), b = quality(right);
                for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return b[index] - a[index];
                return compare(id(left), id(right));
            };
            for (const field of C.PROFILE_FIELDS) {
                const donors = group.rows.filter(row => factUsable(field, row[field])).sort(rank);
                if (!donors.length) continue;
                group.raw[field] = donors[0][field];
                group.donors[field] = donors[0];
                if (donors.some(row => C.PROFILE_FIELD_TYPES[field] === 'Date'
                    ? day(row[field]) !== day(donors[0][field]) : !equal(row[field], donors[0][field]))) {
                    group.conflictingFields.add(field);
                    assumption('SAME_DATE_NON_EMPTY_CONFLICT', { field,
                        sourceHistoryIds: donors.map(row => clone(row._id)),
                        sourceValues: donors.map(row => ({ historyId: clone(row._id), value: clone(row[field]) })),
                        selectedSourceHistoryId: clone(donors[0]._id),
                        selectionRule: equal(quality(donors[0]), quality(donors[1]))
                            ? 'STABLE_PHYSICAL_IDENTITY_TIE_BREAK' : 'EXPLICIT_START_THEN_LIFECYCLE_THEN_PROFILE_COMPLETENESS',
                        resolution: 'COHERENT_LOGICAL_PERIOD_VALUE' });
                }
            }
        }

        // Resolve evidence to a fixed point before applying defaults. Each newly
        // inferred discriminator participates in subsequent compatibility checks.
        // This prevents mixing (for example) 35-hour and 40-hour work profiles,
        // and prevents a second invocation discovering new transitive donors.
        const currentStart = day(currentEmployee[C.START]) || day(currentEmployee[C.CHANGE]);
        for (const group of cycle.groups) {
            group.resolved = { ...group.raw };
            group.resolvedProvenance = {};
            group.unprovedEarlierFields = new Set();
            for (const field of Object.keys(group.raw)) {
                group.resolvedProvenance[field] = evidence(group.conflictingFields.has(field)
                    ? SOURCES.ASSUMPTION : SOURCES.EXISTING, group.donors[field]._id, field,
                group.conflictingFields.has(field) ? 'ASSUMED' : 'EXISTING');
            }
        }
        // Copy each compatible donor's available facts together. Selecting
        // individual fields from multiple still-sparse donors can otherwise mix
        // a 35-hour state with days/averages belonging to a 40-hour state.
        const inherit = (target, donor, direction) => {
            let filled = false;
            for (const field of C.PROFILE_FIELDS) {
                // A different, later effective period cannot prove an earlier
                // term, even if all recorded discriminators happen to agree.
                // Independently dated same-period evidence is already merged
                // into raw; compatible previous terms can still continue forward.
                if (donor.from > target.from) {
                    if (!factUsable(field, target.resolved[field]) && factUsable(field, donor.resolved[field]))
                        target.unprovedEarlierFields.add(field);
                    continue;
                }
                // Similar hours/contract codes do not establish another dated
                // period's earnings. Complementary same-date evidence and an
                // applicable current snapshot remain separate permitted sources.
                if (financialFields?.has(field) && target.from !== donor.from) continue;
                if (factUsable(field, target.resolved[field]) || !factUsable(field, donor.resolved[field])) continue;
                const source = donor.resolvedProvenance[field];
                const sourceId = donor.donors[field]?._id || donor.rows[0]._id;
                target.resolved[field] = clone(donor.resolved[field]);
                target.resolvedProvenance[field] = {
                    ...evidence(direction < 0 ? SOURCES.PREVIOUS : SOURCES.NEXT, sourceId, field,
                        source.confidence === 'ASSUMED' ? 'ASSUMED' : 'INFERRED'),
                    originSourceType: source.originSourceType || source.sourceType,
                    sourceLineage: [clone(sourceId), ...(source.sourceLineage || [])]
                };
                filled = true;
            }
            return filled;
        };
        // Exhaust historical inheritance before admitting current Employee data.
        // Otherwise an early current fallback can mask a later historical donor.
        for (const allowCurrent of [false, true]) {
            let filled;
            do {
                filled = false;
                for (let index = 0; index < cycle.groups.length; index += 1) {
                    const group = cycle.groups[index];
                    for (const direction of [-1, 1]) {
                        for (let otherIndex = index + direction; otherIndex >= 0 && otherIndex < cycle.groups.length; otherIndex += direction) {
                            const other = cycle.groups[otherIndex];
                            if (!compatibleFacts(group.resolved, other.resolved)) break;
                            filled = inherit(group, other, direction) || filled;
                        }
                    }
                    const currentApplicable = allowCurrent && currentHire === cycle.hire &&
                        (!preserveUnrecordedNumbers || Boolean(currentStart)) &&
                        (!currentStart || currentStart <= group.from) && compatibleFacts(group.resolved, currentEmployee);
                    if (!currentApplicable) continue;
                    for (const field of C.PROFILE_FIELDS) {
                        // An undated current value cannot resolve the same
                        // earlier uncertainty rejected for a future donor.
                        if (!currentStart && group.unprovedEarlierFields.has(field)) continue;
                        if (factUsable(field, group.resolved[field]) || !factUsable(field, currentEmployee[field])) continue;
                        group.resolved[field] = clone(currentEmployee[field]);
                        group.resolvedProvenance[field] = evidence(SOURCES.CURRENT, null, field, 'ASSUMED');
                        filled = true;
                    }
                }
            } while (filled);
        }
        // An applicable current/same-period source may have resolved an initially
        // missing term. Only uncertainty that actually remains requires review.
        for (const group of cycle.groups) for (const field of group.unprovedEarlierFields)
            if (!factUsable(field, group.resolved[field])) warning('HISTORICAL_PROFILE_FACT_UNRECORDED', field,
                { periodFrom: group.from, sourceType: 'UNRECORDED' });
        for (let index = 0; index < cycle.groups.length; index += 1) {
            const group = cycle.groups[index];
            const next = cycle.groups[index + 1];
            let finalEvidence = null;
            if (next) {
                group.to = addDays(next.from, -1);
                finalEvidence = evidence(SOURCES.NEXT_BOUNDARY, next.rows[0]._id, C.START, 'DETERMINISTIC');
            } else {
                // Current-cycle final facts cannot terminate a different hire.
                // Departure caps employment; otherwise the latest state carrying
                // contract-end evidence wins. Conflicting dates are explicit.
                const candidates = [];
                for (const source of cycle.rows) for (const field of [C.DEPARTURE, C.CONTRACT_END]) {
                    const value = day(source[field]);
                    if (value && value >= group.from && (!cycle.nextHire || value < cycle.nextHire)) {
                        const sourceGroup = cycle.groups.find(item => item.rows.includes(source));
                        candidates.push({ value, field, source, rank: sourceGroup.from });
                    } else if (value) warning('INCONSISTENT_TERMINATING_EVENT', field);
                }
                if (currentHire === cycle.hire) for (const field of [C.DEPARTURE, C.CONTRACT_END]) {
                    const value = day(currentEmployee[field]);
                    if (value && value >= group.from && (!cycle.nextHire || value < cycle.nextHire)) {
                        // Current is a fallback only when History lacks that fact.
                        if (!candidates.some(item => item.field === field)) {
                            candidates.push({ value, field, source: null, rank: group.from });
                        } else if (candidates.some(item => item.field === field && item.value !== value)) {
                            assumption('CURRENT_TERMINATION_DIFFERS_FROM_HISTORY', { field });
                        }
                    } else if (value) warning('INCONSISTENT_TERMINATING_EVENT', field);
                }
                const departureCandidates = candidates.filter(item => item.field === C.DEPARTURE);
                const eventAfterDeparture = cycle.rows.some(source => day(source[C.DEPARTURE]) &&
                    day(source[C.DEPARTURE]) < group.from) ||
                    (!cycle.rows.some(source => day(source[C.DEPARTURE])) &&
                        currentHire === cycle.hire && day(currentEmployee[C.DEPARTURE]) &&
                        day(currentEmployee[C.DEPARTURE]) < group.from);
                if (eventAfterDeparture) {
                    assumption('PROFILE_EVENT_AFTER_DEPARTURE', { periodFrom: group.from,
                        resolution: 'PRESERVE_LATER_PROFILE_EVENT_IGNORE_EARLIER_TERMINATION' });
                }
                const preferred = departureCandidates.length ? departureCandidates : candidates;
                preferred.sort((a, b) => compare(b.rank, a.rank) || compare(a.value, b.value) ||
                    compare(id(a.source), id(b.source)));
                const chosen = preferred[0];
                if (new Set(candidates.map(item => item.value)).size > 1) {
                    assumption('COMPETING_FINAL_BOUNDARIES', { selectedSourceHistoryId: clone(chosen?.source?._id ?? null),
                        selectedSourceField: chosen?.field, resolution: 'DEPARTURE_THEN_LATEST_HISTORICAL_STATE' });
                }
                group.to = chosen?.value || null;
                finalEvidence = chosen ? { ...evidence(SOURCES.FINAL_END, chosen.source?._id, chosen.field, 'DETERMINISTIC'),
                    originSourceType: chosen.source ? SOURCES.EXISTING : SOURCES.CURRENT }
                    : evidence(SOURCES.OPEN_END, null, null, 'DETERMINISTIC');
                if (!chosen && preserveRecordedBoundaries) {
                    const recordedEnds = [...new Set(group.rows.map(row => day(row[C.END])).filter(Boolean))];
                    if (recordedEnds.length === 1) {
                        group.to = recordedEnds[0];
                        finalEvidence = evidence(SOURCES.EXISTING,
                            group.rows.find(row => day(row[C.END]) === group.to)._id, C.END, 'EXISTING');
                    } else if (recordedEnds.length > 1) warning('CONFLICTING_RECORDED_PERIOD_ENDS', C.END);
                }
                if (eventAfterDeparture || new Set(candidates.map(item => item.value)).size > 1) {
                    finalEvidence = { ...finalEvidence, sourceType: SOURCES.ASSUMPTION, confidence: 'ASSUMED' };
                }
                if (cycle.nextHire && !chosen) {
                    group.to = addDays(cycle.nextHire, -1);
                    finalEvidence = evidence(SOURCES.ASSUMPTION, cycles.find(item => item.hire === cycle.nextHire)?.rows[0]?._id,
                        C.HIRE, 'ASSUMED');
                    assumption('CYCLE_TERMINATION_ASSUMED_BEFORE_REHIRE', { periodFrom: group.from,
                        periodTo: group.to, resolution: 'NEXT_HIRE_MINUS_ONE_DAY' });
                }
            }
            group.profile = {};
            group.fieldProvenance = {};
            for (const field of C.PROFILE_FIELDS) {
                // The settlement path cannot promote a numeric display/default
                // value into a historical fact. Preserve absent/null/empty input
                // until the existing historical/current evidence rules resolve it.
                if (requireRecordedNumericFacts && RECORDED_NUMERIC_FACTS.includes(field) &&
                    !factUsable(field, group.resolved[field])) {
                    const requirement = numericFactRequirement({ field, historyRows: group.rows,
                        currentEmployee, from: group.from, hire: cycle.hire });
                    group.fieldProvenance[field] = { sourceType: 'UNRECORDED', sourceHistoryId: null,
                        sourceField: field, confidence: 'UNRECORDED', ...requirement };
                    const invalid = group.rows.some(row => nonEmpty(row[field]) && !usable(field, row[field]));
                    if (invalid || requirement.required) warning(invalid ? 'INVALID_NUMERIC_PROFILE_FACT'
                        : 'NUMERIC_PROFILE_FACT_UNRECORDED', field, group.fieldProvenance[field]);
                    continue;
                }
                // Schema/display coverage comes from the complete contract. It
                // never requires manufacturing empty optional physical facts.
                if (!factUsable(field, group.resolved[field]) && C.PROFILE_FIELD_TYPES[field] !== 'Number') continue;
                // Preview composition cannot turn the legacy display defaults
                // into new historical amounts. Existing write contracts retain
                // their versioned behavior; the coordinator opts into absence.
                if (preserveUnrecordedNumbers && !factUsable(field, group.resolved[field])) continue;
                const selected = factUsable(field, group.resolved[field]) ? {
                    value: group.resolved[field], provenance: group.resolvedProvenance[field]
                } : { value: 0, provenance: evidence(SOURCES.DEFAULT, null, field, 'DEFAULT') };
                if (selected.provenance.sourceType === SOURCES.CURRENT) {
                    assumption('CURRENT_EMPLOYEE_PROFILE_FALLBACK', { field, periodFrom: group.from });
                }
                group.profile[field] = clone(selected.value);
                group.fieldProvenance[field] = clone(selected.provenance);
                for (const row of group.rows) {
                    if (factUsable(field, row[field]) && !group.conflictingFields.has(field)) continue;
                    if (!factUsable(field, row[field]) && nonEmpty(row[field]) && !equal(row[field], selected.value)) {
                        assumption((C.CRITICAL_NUMBERS.includes(field) ||
                            requireRecordedNumericFacts && field === 'symbatikes_ores_ergasias') && row[field] === 0
                            ? 'LEGACY_ZERO_PLACEHOLDER_REPLACED' : 'UNUSABLE_PROFILE_VALUE_REPLACED',
                        { field, sourceHistoryIds: [clone(row._id)] });
                    }
                    changeField(row, field, selected.value, selected.provenance);
                }
            }
            for (const row of group.rows) {
                changeField(row, C.START, calendarDate(group.from), group.startSources.get(id(row)));
                const oldEnd = day(row[C.END]);
                if (oldEnd && oldEnd !== group.to) assumption('EXISTING_PERIOD_END_REBUILT', {
                    field: C.END, sourceHistoryIds: [clone(row._id)] });
                // An open interval is a logical fact; an absent optional end
                // needs no physical null. Clearing an invalid/stale end does.
                if (group.to || nonEmpty(row[C.END])) {
                    changeField(row, C.END, group.to ? calendarDate(group.to) : null, finalEvidence);
                }
                if (!day(row[C.HIRE])) changeField(row, C.HIRE, calendarDate(cycle.hire),
                    evidence(inferredHire ? SOURCES.ASSUMPTION : hireSource ? SOURCES.HIRE : SOURCES.CURRENT,
                        hireSource?._id, inferredHire ? C.START : C.HIRE, inferredHire ? 'ASSUMED' : 'DETERMINISTIC'));
            }
            const [days, hours, average] = C.CRITICAL_NUMBERS.map(field => group.profile[field]);
            if ((days > 0 && (!Number.isInteger(days) || days > 7)) ||
                (days > 0 && hours > 0 && average > 0 && Math.abs(days * average - hours) > 0.01)) {
                warning('INCONSISTENT_RECONSTRUCTED_WORK_TERMS');
            }
            // Validate coupled break/arrangement facts without applying the
            // normalizer's values/version stamps or touching any schema/model.
            try { normalizeEmploymentProfileSubmission(group.profile); } catch (error) {
                warning('INCONSISTENT_RECONSTRUCTED_PROFILE',
                    Object.hasOwn(C.FIELD_CLASSIFICATION, error.field) ? error.field : undefined);
            }
            plan.logicalPeriods.push({ from: group.from, to: group.to, hireDate: cycle.hire,
                sourceHistoryIds: group.rows.map(row => clone(row._id)),
                profile: group.profile, fieldProvenance: group.fieldProvenance,
                startProvenance: group.rows.map(row => ({ historyId: clone(row._id), ...group.startSources.get(id(row)) })),
                endProvenance: finalEvidence, conflictingFields: [...group.conflictingFields].sort() });
        }
    }
    // Different non-empty historical values remain intact, including changes at
    // distinct dates. Expose them for later review rather than overwriting them.
    for (const cycle of cycles) for (let index = 1; index < cycle.groups.length; index += 1) {
        const previous = cycle.groups[index - 1];
        const group = cycle.groups[index];
        for (const field of C.PROFILE_FIELDS) if (factUsable(field, previous.raw[field]) && factUsable(field, group.raw[field]) &&
            !equal(previous.raw[field], group.raw[field])) {
            assumption('HISTORICAL_NON_EMPTY_VALUE_CHANGE', { field, periodFrom: group.from,
                resolution: 'PRESERVE_EACH_PERIOD_VALUE' });
        }
    }
    plan.rowDiffs.sort((a, b) => compare(id({ _id: a.historyId }), id({ _id: b.historyId })) || compare(a.field, b.field));
    plan.warnings.sort((a, b) => compare(stringify(a), stringify(b)));
    plan.assumptions.sort((a, b) => compare(stringify(a), stringify(b)));
    plan.diagnostics.logicalPeriodCount = plan.logicalPeriods.length;
    plan.diagnostics.proposedFieldChangeCount = plan.rowDiffs.length;
    for (const diff of plan.rowDiffs) {
        plan.diagnostics.provenanceCounts[diff.sourceType] = (plan.diagnostics.provenanceCounts[diff.sourceType] || 0) + 1;
    }
    plan.status = plan.assumptions.length || plan.warnings.length ? 'REVIEW_REQUIRED'
        : plan.rowDiffs.length ? 'PLANNED' : 'NO_OP';
    return plan;
}

// Explicit allowlist: safe to print this summary even when the input contains
// names, identifiers, salaries or arbitrary user-provided strings. Never log the
// full plan, proposedRows, rowDiffs or assumptions.
function summarizeEmployeeHistoryAutomaticReconstruction(plan) {
    return { version: C.VERSION, status: plan.status, semanticFingerprint: plan.semanticFingerprint,
        physicalRowCount: plan.diagnostics.physicalRowCount,
        logicalPeriodCount: plan.diagnostics.logicalPeriodCount,
        proposedFieldChangeCount: plan.diagnostics.proposedFieldChangeCount,
        provenanceCounts: { ...plan.diagnostics.provenanceCounts }, assumptionsCount: plan.assumptions.length,
        warnings: plan.warnings.map(({ code, field }) => ({ code, ...(field ? { field } : {}) })) };
}

// Phase 2A is an opt-in, pure composition. Its version/status deliberately do
// not satisfy the Phase 1 physical-write contract. No controller uses it yet.
const SETTLEMENT_VERSION = 'employee-history-automatic-settlement:memory:v3';
const SETTLEMENT_ASSUMPTION_REASONS = Object.freeze({
    EXISTING_INITIAL_START_AFTER_HIRE:
        'Η ρητή πρόσληψη και η μεταβολή σύμβασης κατά την πρόσληψη θεμελιώνουν την αρχική περίοδο, εφόσον δεν υπάρχουν διαφορετικοί όροι.',
    HISTORICAL_NON_EMPTY_VALUE_CHANGE:
        'Οι διαφορετικοί όροι σε διαφορετικές ημερομηνίες διατηρούνται ως χωριστές πραγματικές μεταβολές.',
    CURRENT_EMPLOYEE_PROFILE_FALLBACK:
        'Συμπληρώνονται μόνο ελλείποντα συμβατά στοιχεία από το ισχύον προφίλ όταν αυτό εφαρμόζεται χρονικά.',
    LEGACY_ZERO_PLACEHOLDER_REPLACED:
        'Η κενή μηδενική τιμή αντικαθίσταται μόνο από διαθέσιμους θετικούς συμβατούς όρους.',
    EXISTING_PERIOD_END_REBUILT:
        'Το τέλος προκύπτει από τεκμηριωμένα όρια επόμενης περιόδου, λήξης σύμβασης ή αποχώρησης.',
    UNDATED_ROW_ATTACHED_TO_UNIQUE_COMPATIBLE_PERIOD:
        'Η εγγραφή χωρίς ημερομηνία συνδέεται με τη μοναδική συμβατή περίοδο.'
});

// The same strict row checks serve both full-history verification and a
// targeted proposal. This function never canonicalizes, repairs or fills facts.
function inspectEmployeeHistoryProposedRow(row) {
    const issues = [], unrecordedFacts = [];
    const context = { historyId: id(row), sequence: row.aa_eggrafhs, from: row[C.START], until: row[C.END] };
    const issue = (reason, fields, check, extra = {}) => issues.push({ ...context, reason, fields,
        ...(fields.length === 1 ? { field: fields[0] } : {}), check, ...extra });
    for (const [field, type] of Object.entries(C.PROFILE_FIELD_TYPES)) if (type === 'Number' &&
        nonEmpty(row[field]) && (typeof row[field] !== 'number' || !Number.isFinite(row[field]) ||
            row[field] < 0 && !/^poso_symbashs_/.test(field)))
        issue('INVALID_NUMERIC_PROFILE_FACT', [field], 'NUMBER_TYPE_OR_RANGE');
    for (const field of RECORDED_NUMERIC_FACTS) if (!recordedNumericFact(field, row[field])) {
        const requirement = numericFactRequirement({ field, historyRows: [row] });
        unrecordedFacts.push({ historyId: id(row), field, sourceType: 'UNRECORDED', ...requirement });
        if (nonEmpty(row[field]) && !usable(field, row[field]))
            issue('INVALID_NUMERIC_PROFILE_FACT', [field], 'RECORDED_NUMBER_INVALID');
        else if (requirement.required) issue('NUMERIC_PROFILE_FACT_UNRECORDED', [field], requirement.reason);
    }
    for (const field of C.FIELD_GROUPS.TEMPORAL_SEMANTIC.filter(field => field !== 'afora_proslhpsh'))
        if (nonEmpty(row[field]) && !day(row[field])) issue('INVALID_TEMPORAL_DATE', [field], 'INVALID_CALENDAR_DATE');
    for (const field of C.CRITICAL_NUMBERS) if (!usable(field, row[field]))
        issue('INVALID_PROPOSED_WORK_TERMS', [field], 'POSITIVE_WORK_TIME_REQUIRED');
    const [days, hours, average] = C.CRITICAL_NUMBERS.map(field => row[field]);
    if (usable(C.CRITICAL_NUMBERS[0], days) && (!Number.isInteger(days) || days > 7))
        issue('INVALID_PROPOSED_WORK_TERMS', [C.CRITICAL_NUMBERS[0]], 'INTEGER_WORK_DAYS_1_TO_7');
    // The form records the daily mean to two decimals. Match the existing
    // approved-change contract's accumulated rounding allowance per workday.
    if (C.CRITICAL_NUMBERS.every(field => usable(field, row[field])) && Math.abs(days * average - hours) > days * 0.005 + 1e-8)
        issue('INVALID_PROPOSED_WORK_TERMS', [...C.CRITICAL_NUMBERS], 'WEEKLY_HOURS_PRODUCT_MISMATCH',
            { values: { days, weeklyHours: hours, dailyHours: average } });
    for (const field of [C.HIRE, C.START]) if (!day(row[field]))
        issue('INVALID_PROPOSED_WORK_TERMS', [field], nonEmpty(row[field]) ? 'INVALID_CALENDAR_DATE' : 'REQUIRED_DATE');
    if (day(row[C.HIRE]) && day(row[C.START]) && day(row[C.START]) < day(row[C.HIRE]))
        issue('INVALID_PROPOSED_WORK_TERMS', [C.HIRE, C.START], 'PERIOD_START_BEFORE_HIRE');
    if (nonEmpty(row[C.END]) && (!day(row[C.END]) || day(row[C.END]) < day(row[C.START])))
        issue('INVALID_PROPOSED_WORK_TERMS', day(row[C.END]) ? [C.START, C.END] : [C.END],
            day(row[C.END]) ? 'PERIOD_END_BEFORE_START' : 'INVALID_CALENDAR_DATE');
    let profileError = null;
    try { normalizeEmploymentProfileSubmission(row); }
    catch (error) {
        profileError = error;
        // The normalizer supplies the actual field; its raw message never leaves
        // the service. Pair/interval failures keep their real multi-field scope.
        const Profile = require('../../utils/ergazomenoi/employmentProfileContract');
        const pair = [...Profile.BREAK_PAIRS, [Profile.START, Profile.END]].find(fields => fields[0] === error.field);
        const detail = String(error.message).slice(String(error.field).length + 2);
        const durationRange = detail.match(/^expected 0 or (\d+)\.\.(\d+) minutes$/);
        const check = durationRange ? 'BREAK_DURATION_OUT_OF_RANGE' : ({ 'both ends of the pair are required': 'INTERVAL_PAIR_REQUIRED',
            'expected HH:mm': 'INVALID_TIME', 'duration must be positive': 'INTERVAL_DURATION_REQUIRED',
            'overlapping intervals': 'BREAK_INTERVALS_OVERLAP',
            'interval sum must equal configured duration': 'BREAK_INTERVAL_SUM_MISMATCH',
            'required when enabled': 'PROFILE_REQUIRED_WHEN_ENABLED', 'end precedes start': 'PROFILE_END_BEFORE_START',
            'unknown arrangement type': 'UNKNOWN_ARRANGEMENT_TYPE', 'expected integers 1..7': 'PROFILE_DAYS_INVALID',
            'expected calendar date YYYY-MM-DD': 'INVALID_CALENDAR_DATE', 'invalid date': 'INVALID_CALENDAR_DATE' })[detail] || 'PROFILE_VALUE_INVALID';
        const usedBreakFields = Profile.BREAK_PAIRS.filter(fields => fields.some(field => nonEmpty(row[field]))).flat();
        const fields = check === 'BREAK_INTERVALS_OVERLAP' ? [] :
            check === 'BREAK_INTERVAL_SUM_MISMATCH' ? ['dialleima_se_lepta', ...usedBreakFields] : pair || (error.field ? [error.field] : []);
        issue(error.code || 'INVALID_EMPLOYMENT_PROFILE', fields, check, durationRange ? { values: { min:Number(durationRange[1]), max:Number(durationRange[2]) } } : {});
    }
    // Keep the established string reason array/order for existing consumers and
    // protected proposal fingerprints; details are an explicit opt-in below.
    const reasons = [];
    if (issues.some(issue => issue.check === 'NUMBER_TYPE_OR_RANGE')) reasons.push('INVALID_NUMERIC_PROFILE_FACT');
    for (const issue of issues.filter(issue => ['RECORDED_NUMBER_INVALID',
        'VERSIONED_PROFILE_REQUIRES_RECORDED_FACT', 'CARD_ARRIVAL_TOLERANCE_OR_APPLICABILITY_UNKNOWN'].includes(issue.check)))
        reasons.push(issue.reason);
    if (issues.some(issue => issue.reason === 'INVALID_TEMPORAL_DATE')) reasons.push('INVALID_TEMPORAL_DATE');
    if (issues.some(issue => issue.reason === 'INVALID_PROPOSED_WORK_TERMS')) reasons.push('INVALID_PROPOSED_WORK_TERMS');
    return { issues, reasons, unrecordedFacts, profileError };
}

// Independently assess the entire candidate, never the reconstruction's status
// or the persisted input alone. Existing validators remain authoritative.
function verifyEmployeeHistoryAutomaticSettlement({ scope, currentEmployee, proposedRows,
    requiredHistoryRows = proposedRows, strictProfileEvidence = false, includeIssueDetails = false,
    approvedHistoryRows = new Set() } = {}) {
    const result = { status: 'UNVERIFIED', canonicalStatus: null, canonicalIdempotent: false,
        coverageGaps: [], cycles: [], issues: [], unrecordedFacts: [], ...(includeIssueDetails ? { issueDetails: [] } : {}) };
    let rowChecks = null;
    try {
        const { canonicalizeEmployeeHistory } = require('./employeeHistoryCanonicalizationService');
        const { employeeHistoryCoverageGaps } = require('../../utils/ergazomenoi/employmentHistoryCoverage');
        const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');
        const { isInactiveHistoryRow, REDUNDANT_SURVIVOR_FIELD } =
            require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus');
        if (!Array.isArray(proposedRows) || !currentEmployee || !scope ||
            proposedRows.some(row => !row || !validIdentity(row._id)) ||
            new Set(proposedRows.map(id)).size !== proposedRows.length) {
            result.issues.push('INVALID_PROPOSED_STATE');
            return result;
        }
        const active = proposedRows.filter(row => !isInactiveHistoryRow(row));
        const activeIds = new Set(active.map(id));
        if (includeIssueDetails) rowChecks = new Map(active.filter(row => !approvedHistoryRows.has(row))
            .map(row => [id(row), { row, checked: inspectEmployeeHistoryProposedRow(row) }]));
        if (!active.length) result.issues.push('NO_ACTIVE_HISTORY');
        if (!active.some(row => day(row[C.START]) &&
            (row.afora_allagh_oron_ergasias !== false || row.afora_proslhpsh === true))) result.issues.push('NO_ACTIVE_PROFILE');
        const canonical = canonicalizeEmployeeHistory({ scope, currentEmployee, historyRows: proposedRows,
            strictProfileEvidence });
        const nonProfileIds = new Set((canonical.classifications || []).filter(item =>
            item.eventTypes?.length && item.eventTypes.every(type => ['HIRE', 'LEGACY_TECHNICAL', 'DEPARTURE'].includes(type)))
            .map(item => item.historyId));
        if (active.some(row => nonEmpty(row.employment_history_canonical_status))) {
            result.issues.push('UNKNOWN_CANONICAL_STATUS');
        }
        for (const row of proposedRows.filter(isInactiveHistoryRow)) {
            if (row.employment_history_canonical_status === 'WITHDRAWN_ERRONEOUS') {
                const original = requiredHistoryRows.find(item => id(item) === id(row));
                if (!original || !equal(original, row)) result.issues.push('WITHDRAWN_PAYLOAD_CHANGED');
                continue;
            }
            if (row.employment_history_canonical_status !== 'REDUNDANT_REFERENCED' ||
                !activeIds.has(String(row[REDUNDANT_SURVIVOR_FIELD]))) {
                result.issues.push('INVALID_CANONICAL_REFERENCE');
            }
        }
        for (const row of active) {
            if (approvedHistoryRows.has(row)) continue;
            if (nonProfileIds.has(id(row)) && !day(row[C.START])) continue;
            const checkedRow = rowChecks?.get(id(row)).checked || inspectEmployeeHistoryProposedRow(row);
            result.issueDetails?.push(...checkedRow.issues);
            result.unrecordedFacts.push(...checkedRow.unrecordedFacts);
            result.issues.push(...checkedRow.reasons);
            if (checkedRow.profileError) throw checkedRow.profileError;
        }
        result.canonicalStatus = canonical.status;
        result.canonicalIdempotent = canonical.idempotent && !canonical.cleanupRequired;
        if (canonical.status !== 'CLEAN' || !result.canonicalIdempotent) {
            result.issues.push(canonical.diagnostics?.reason || 'CANONICAL_STATE_NOT_CLEAN');
        }
        result.coverageGaps = employeeHistoryCoverageGaps({ currentEmployee,
            historyRows: proposedRows, requiredHistoryRows });
        if (result.coverageGaps.length) result.issues.push('HISTORY_COVERAGE_MISSING');
        result.cycles = clone(buildEmploymentCycles({ currentEmployee, history: proposedRows }));
        result.status = result.issues.length ? 'REVIEW_REQUIRED' : 'CLEAN';
    } catch (error) {
        if (rowChecks) for (const { row, checked } of rowChecks.values())
            if (nonEmpty(row[C.START]) || row.afora_allagh_oron_ergasias === true)
                for (const issue of checked.issues) if (!result.issueDetails.some(previous => equal(previous, issue))) result.issueDetails.push(issue);
        const reason = error?.code || 'FINAL_STATE_VERIFICATION_FAILED';
        result.issues.push(reason);
        if (result.issueDetails && !result.issueDetails.some(issue => issue.reason === reason))
            result.issueDetails.push({ reason, check: 'HISTORY_CONTEXT', ...((C.PROFILE_FIELDS.includes(error.field) || C.FIELD_GROUPS.TEMPORAL_SEMANTIC.includes(error.field)) ? { field: error.field } : {}) });
    }
    return result;
}

function planEmployeeHistoryAutomaticSettlement({ scope, currentEmployee,
    completeHistoryRows = [], protectedReferenceSummary = {}, businessDecision } = {}) {
    if (businessDecision !== undefined) {
        const input = { scope, currentEmployee, completeHistoryRows, protectedReferenceSummary };
        const { resolveSettlementDecision } = require('./employeeHistorySettlementDecisionService');
        const { execution, optionSetFingerprint } = resolveSettlementDecision(input, businessDecision);
        const proposal = planEmployeeHistoryAutomaticSettlement({ ...input, completeHistoryRows: execution.desiredHistoryRows });
        if (proposal.status !== 'CLEAN') return proposal;
        const { calculateCanonicalDiff } = require('./employeeHistoryCanonicalizationService');
        const { isInactiveHistoryRow } = require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus');
        const before = new Map(completeHistoryRows.map(row => [id(row), row]));
        const diff = calculateCanonicalDiff(completeHistoryRows, proposal.proposedRows);
        // No second mutation engine and no relaxation of protected payloads.
        if (diff.rowsToInsert.length || diff.rowsToDelete.length || diff.rowsToUpdate.some(change =>
            !Array.isArray(protectedReferenceSummary[change.historyId]) ||
            protectedReferenceSummary[change.historyId].length && Object.keys(change.patch).some(field =>
                !['employment_history_canonical_status', 'employment_history_canonical_survivor_id'].includes(field)))) {
            return { ...proposal, status: 'REVIEW_REQUIRED', reason: 'DECISION_REQUIRES_PROTECTED_PAYLOAD_CHANGE',
                proposedRows: [], proposedActiveRows: [], fieldChanges: [], redundantRows: [], noOp: false };
        }
        const verification = verifyEmployeeHistoryAutomaticSettlement({ ...input,
            proposedRows: proposal.proposedRows, requiredHistoryRows: completeHistoryRows, strictProfileEvidence: true });
        if (verification.status !== 'CLEAN') return { ...proposal, status: 'REVIEW_REQUIRED',
            reason: 'DECISION_FINAL_STATE_NOT_CLEAN', verification, proposedRows: [], fieldChanges: [] };
        const redundantRows = proposal.proposedRows.filter(row => isInactiveHistoryRow(row) && !isInactiveHistoryRow(before.get(id(row))))
            .map(row => ({ historyId: id(row), survivingHistoryId: String(row.employment_history_canonical_survivor_id),
                disposition: 'PRESERVE_REFERENCED', originalRow: clone(before.get(id(row))),
                referenceCount: protectedReferenceSummary[id(row)].length }));
        return { ...proposal, businessDecision: clone(businessDecision), decisionOptionSetFingerprint: optionSetFingerprint,
            fieldChanges: diff.rowsToUpdate, redundantRows, verification,
            noOp: !diff.rowsToUpdate.length, reason: 'BUSINESS_DECISION_FINAL_STATE_VERIFIED' };
    }
    const result = { version: SETTLEMENT_VERSION, mode: 'IN_MEMORY_ONLY', status: 'REVIEW_REQUIRED',
        reason: null, noOp: false, proposedRows: [], proposedActiveRows: [], redundantRows: [],
        fieldChanges: [], assumptions: [], warnings: [], verification: null, unrecordedFacts: [],
        diagnostics: { initialActiveCount: 0, proposedActiveCount: 0, retainedProtectedCount: 0 } };
    // Fail closed: partial candidates must not escape as actionable proposals.
    const pending = reason => { result.reason = reason; return result; };
    const reconstruction = planEmployeeHistoryAutomaticReconstruction({ scope, currentEmployee,
        completeHistoryRows, requireRecordedNumericFacts: true });
    result.assumptions = clone(reconstruction.assumptions).map(item => ({ ...item,
        businessRationale: SETTLEMENT_ASSUMPTION_REASONS[item.code] ||
            'Η διαθέσιμη τεκμηρίωση δεν αρκεί για ασφαλή αυτόματη επιλογή· απαιτείται επιβεβαίωση.' }));
    result.warnings = clone(reconstruction.warnings);
    result.unrecordedFacts = reconstruction.logicalPeriods.flatMap(period => RECORDED_NUMERIC_FACTS
        .filter(field => period.fieldProvenance[field]?.sourceType === 'UNRECORDED')
        .map(field => ({ field, from: period.from, to: period.to, hireDate: period.hireDate,
            ...clone(period.fieldProvenance[field]) })));
    if (reconstruction.warnings.some(item => item.code === 'NUMERIC_PROFILE_FACT_UNRECORDED')) {
        // No partial candidate or approval can escape while numeric evidence is
        // unresolved. The Phase 1 preview vocabulary remains backward compatible.
        return pending('NUMERIC_PROFILE_FACT_UNRECORDED');
    }
    if (['BLOCKED', 'NO_HISTORY', 'NO_ACTIVE_HISTORY'].includes(reconstruction.status)) {
        return pending(reconstruction.warnings[0]?.code || reconstruction.status);
    }
    if (reconstruction.warnings.length || reconstruction.logicalPeriods.some(period => period.conflictingFields.length) ||
        reconstruction.assumptions.some(item => !Object.hasOwn(SETTLEMENT_ASSUMPTION_REASONS, item.code))) {
        return pending('RECONSTRUCTION_REQUIRES_BUSINESS_CONFIRMATION');
    }
    const { canonicalizeEmployeeHistory, calculateCanonicalDiff, REDUNDANT_STATUS_FIELD,
        REDUNDANT_SURVIVOR_FIELD, REDUNDANT_REFERENCED, isInactiveHistoryRow } =
        require('./employeeHistoryCanonicalizationService');
    const { partitionHistoryUpdateReferences } = require('./employeeHistoryReferenceSemanticsService');
    const beforeById = new Map(completeHistoryRows.map(row => [id(row), row]));
    result.diagnostics.initialActiveCount = completeHistoryRows.filter(row => !isInactiveHistoryRow(row)).length;
    const referenceCounts = new Map();
    for (const row of completeHistoryRows) {
        const references = protectedReferenceSummary?.[id(row)];
        if (!Object.hasOwn(protectedReferenceSummary || {}, id(row)) || !Array.isArray(references)) {
            return pending('REFERENCE_STATE_NOT_LOADED');
        }
        try {
            if (references.some(reference => !reference ||
                (reference.historyId != null && String(reference.historyId) !== id(row)))) {
                return pending('INVALID_REFERENCE_EVIDENCE');
            }
            const partitioned = partitionHistoryUpdateReferences(references);
            if (partitioned.liveDereference.length) return pending('LIVE_REFERENCE_BLOCKS_REPAIR');
            referenceCounts.set(id(row), references.length);
        } catch { return pending('REFERENCE_SEMANTICS_UNKNOWN'); }
    }
    let canonical;
    try {
        canonical = canonicalizeEmployeeHistory({ scope, currentEmployee,
            historyRows: reconstruction.proposedRows });
    } catch { return pending('CANONICALIZATION_FAILED'); }
    if (!['CLEAN', 'AUTO_REPAIRABLE'].includes(canonical.status)) {
        return pending(canonical.diagnostics?.reason || 'CANONICALIZATION_REQUIRES_REVIEW');
    }
    // A physical identity may break a tie only AFTER all business values and
    // temporal boundaries agree. Canonical current-sync cannot overwrite the
    // reconstructed period, nor can a preferred foundation hide a conflict.
    for (const row of canonical.canonicalRows) {
        const period = reconstruction.logicalPeriods.find(item => item.hireDate === day(row[C.HIRE]) &&
            item.from === day(row[C.START]) && item.to === day(row[C.END]));
        if (!period || Object.entries(period.profile).some(([field, value]) =>
            C.PROFILE_FIELD_TYPES[field] === 'Date' ? day(value) !== day(row[field]) : !equal(value, row[field]))) {
            return pending('CANONICALIZATION_WOULD_REPLACE_RECONSTRUCTED_TERMS');
        }
        const source = reconstruction.proposedRows.find(item => id(item) === id(row));
        if (RECORDED_NUMERIC_FACTS.some(field => period.fieldProvenance[field]?.sourceType === 'UNRECORDED' &&
            (!source || Object.hasOwn(source, field) !== Object.hasOwn(row, field) || !equal(source[field], row[field])))) {
            return pending('CANONICALIZATION_WOULD_FILL_UNRECORDED_FACT');
        }
    }
    const active = clone(canonical.canonicalRows);
    const activeIds = new Set(active.map(id));
    const retained = clone(completeHistoryRows.filter(isInactiveHistoryRow));
    const redundant = [];
    for (const deletion of canonical.rowsToDelete) {
        const original = beforeById.get(deletion.historyId);
        if (!original || !activeIds.has(deletion.survivingHistoryId)) {
            return pending('REDUNDANT_SURVIVOR_NOT_ESTABLISHED');
        }
        const protectedRow = referenceCounts.get(deletion.historyId) > 0;
        redundant.push({ historyId: deletion.historyId, survivingHistoryId: deletion.survivingHistoryId,
            disposition: protectedRow ? 'PRESERVE_REFERENCED' : 'EXCLUDE_FROM_ACTIVE_HISTORY',
            originalRow: clone(original), referenceCount: referenceCounts.get(deletion.historyId) });
        if (protectedRow) {
            // Use the ORIGINAL payload, not its reconstructed copy: retirement
            // changes only the two already-established canonical metadata fields.
            retained.push({ ...clone(original), [REDUNDANT_STATUS_FIELD]: REDUNDANT_REFERENCED,
                [REDUNDANT_SURVIVOR_FIELD]: deletion.survivingHistoryId });
        }
    }
    const settled = require('./employeeHistoryCanonicalizationService').settleProvenHistoryDuplicates({
        scope, currentEmployee, historyRows: [...active, ...retained], requiredHistoryRows: completeHistoryRows });
    if (settled.reason) return pending(settled.reason);
    const proposedRows = settled.rows;
    for (const retirement of settled.retirements) redundant.push({ ...retirement,
        disposition: 'PRESERVE_REFERENCED', originalRow: clone(beforeById.get(retirement.historyId)),
        referenceCount: referenceCounts.get(retirement.historyId) });
    const verification = verifyEmployeeHistoryAutomaticSettlement({ scope, currentEmployee,
        proposedRows, requiredHistoryRows: reconstruction.proposedRows, strictProfileEvidence: true });
    result.verification = verification;
    if (verification.status !== 'CLEAN') return pending('FINAL_STATE_NOT_CLEAN');
    const diff = calculateCanonicalDiff(completeHistoryRows, proposedRows);
    result.proposedRows = proposedRows;
    result.proposedActiveRows = proposedRows.filter(row => !isInactiveHistoryRow(row));
    result.duplicateRetirements = settled.retirements;
    result.redundantRows = redundant;
    result.fieldChanges = diff.rowsToUpdate;
    result.noOp = !diff.rowsToUpdate.length && !diff.rowsToDelete.length && !diff.rowsToInsert.length;
    result.status = 'CLEAN';
    result.reason = result.noOp ? 'ALREADY_CLEAN' : 'PROPOSED_FINAL_STATE_VERIFIED';
    result.diagnostics.proposedActiveCount = result.proposedActiveRows.length;
    result.diagnostics.retainedProtectedCount = proposedRows.filter(isInactiveHistoryRow).length;
    return result;
}

module.exports = { MAX_HISTORY_ROWS, SOURCES, planEmployeeHistoryAutomaticReconstruction,
    summarizeEmployeeHistoryAutomaticReconstruction, SETTLEMENT_VERSION,
    planEmployeeHistoryAutomaticSettlement, verifyEmployeeHistoryAutomaticSettlement, inspectEmployeeHistoryProposedRow };
