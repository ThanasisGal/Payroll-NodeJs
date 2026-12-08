'use strict';

const C = require('./employmentProfileContract');
const T = require('./employmentProfileTemporal');
const Import = require('./employeeImportProvenance');
const { semanticHistoryRows } = require('./employmentHistoryCanonicalStatus');
const { effectiveEnd } = require('./employmentProfileHistory');
const DAY = 86400000;
const key = value => T.day(value)?.toISOString().slice(0, 10) || null;
const stamp = value => T.day(value)?.getTime();
const profile = row => row?.[C.SCHEMA_VERSION] === 1 || Boolean(row?.[T.START]);
const identity = row => String(row?._id || '');
// A hire anchor can also carry its explicitly recorded initial terms. The
// change-event flag alone does not erase that period; technical non-terms rows
// and inactive artifacts still cannot supply coverage.
const coverageProfile = row => profile(row) && T.start(row) &&
    (row.afora_allagh_oron_ergasias !== false ||
        row.afora_proslhpsh === true && T.day(row[T.START]));

// Required coverage is a separate concept from employment status. Contract end
// never becomes departure, and terms validity / schedule-generation end never
// proves continuation of the relationship. An as-of date is not such proof either.
const CONTRACT_END = 'hmeromhnia_lhxhs_symbashs';
const present = value => value !== undefined && value !== null && value !== '';
function recordedDay(value) {
    try { return C.calendarDate(value)?.getTime() ?? null; } catch { return null; }
}
function requiredCoverageForCycle({ hire, current = null, members = [], evidence = members, origin = current }) {
    const baseline = current && T.anchor(current);
    const imported = Import.verifiedImport(origin, hire);
    const from = imported ? stamp(imported.trackingStartDate)
        : Math.max(stamp(hire), baseline ? stamp(baseline.before) : stamp(hire));
    const rows = [...members, ...semanticHistoryRows(evidence), ...(current ? [current] : [])];
    const departure = key(current?.hmeromhnia_apoxorhshs) ||
        members.map(row => key(row.hmeromhnia_apoxorhshs)).filter(Boolean).sort()[0] || null;
    const fail = (reason, date = hire) => ({ hire, from, until: Infinity, departure,
        contractEnd: null, issue: { reason, from: date, to: date } });
    const observations = [];
    for (const row of rows) {
        const transition = row.employment_contract_end_change;
        const indefinite = row[CONTRACT_END] === null && transition?.version === 'contract-end-change:v1' &&
            transition.kind === 'FIXED_TO_INDEFINITE' && key(row[T.START]) === transition.effective_from &&
            key(row.hmeromhnia_allaghs_symbashs) === transition.effective_from &&
            rows.some(prior => recordedDay(prior[CONTRACT_END]) !== null &&
                key(prior[CONTRACT_END]) === transition.previous_end &&
                T.start(prior) && T.start(prior) < T.start(row));
        if (!present(row[CONTRACT_END]) && !indefinite) continue;
        const end = indefinite ? null : recordedDay(row[CONTRACT_END]);
        if (end === null && !indefinite) return fail('INVALID_RECORDED_CONTRACT_END');
        const event = T.day(row[T.START]) || T.day(row.hmeromhnia_allaghs_symbashs) || T.day(hire);
        if (end !== null && end < stamp(hire)) return fail('CONTRACT_END_BEFORE_HIRE', key(end));
        const recordedAt = new Date(row.updatedAt || row.createdAt || 0).getTime();
        observations.push({ end, event: event.getTime(), recordedAt: Number.isFinite(recordedAt) ? recordedAt : 0,
            sequence: Number(row.aa_eggrafhs) || 0 });
    }
    let contractEnd = null;
    if (observations.length) {
        const latestEvent = Math.max(...observations.map(item => item.event));
        const dated = observations.filter(item => item.event === latestEvent);
        const latestRecordedAt = Math.max(...dated.map(item => item.recordedAt));
        const recorded = dated.filter(item => item.recordedAt === latestRecordedAt);
        const latestSequence = Math.max(...recorded.map(item => item.sequence));
        const latest = [...new Set(recorded.filter(item => item.sequence === latestSequence).map(item => item.end))];
        if (latest.length !== 1) return fail('CONFLICTING_RECORDED_CONTRACT_END');
        contractEnd = latest[0];
        // A later recorded expiry is a documented extension. Merely extending
        // a profile's validity or reaching today's date is not an extension.
        for (const row of rows) {
            for (const field of [T.START, 'hmeromhnia_allaghs_symbashs',
                'hmeromhnia_apoxorhshs']) {
                const event = T.day(row[field]);
                if (contractEnd !== null && event && event.getTime() > contractEnd) {
                    return fail('CONTRACT_CONTINUATION_NOT_EVIDENCED', key(event));
                }
            }
        }
    }
    const legacyTermsEnd = current && effectiveEnd(current)?.getTime();
    const until = Math.min(departure ? stamp(departure) : (legacyTermsEnd || Infinity),
        contractEnd ?? Infinity);
    return { hire, from, until, departure, contractEnd, baseline, imported };
}

// Coverage is required inside a recorded employment cycle, not between hires,
// after departure or before an explicitly captured pre-V1 compatibility baseline.
function employeeHistoryCoverageGaps({ currentEmployee = null, historyRows = [],
    requiredHistoryRows = historyRows } = {}) {
    const active = semanticHistoryRows(historyRows);
    const currentHire = key(currentEmployee?.hmeromhnia_proslhpshs);
    const hires = new Set([...active,...semanticHistoryRows(requiredHistoryRows)]
        .map(row => key(row.hmeromhnia_proslhpshs)).filter(Boolean));
    if (currentHire) hires.add(currentHire);
    const gaps = [];
    for (const hire of [...hires].sort()) {
        const members = active.filter(row => key(row.hmeromhnia_proslhpshs) === hire);
        const evidence = requiredHistoryRows.filter(row => key(row.hmeromhnia_proslhpshs) === hire);
        const current = hire === currentHire ? currentEmployee : null;
        // An inactive artifact alone cannot assert that a past employment cycle
        // really existed; require surviving lifecycle evidence or the master.
        if (!current && !members.length) continue;
        const profiles = members.filter(coverageProfile)
            .sort((a,b) => T.start(a) - T.start(b));
        const requirement = requiredCoverageForCycle({ hire, current, members, evidence, origin: currentEmployee });
        if (requirement.issue) {
            gaps.push({ hire, ...requirement.issue, beforeHistoryId: null, afterHistoryId: null });
            continue;
        }
        const requiresProfiles = Boolean(requirement.imported || current && profile(current) || evidence.some(profile));
        if (!requiresProfiles) {
            if (current && !members.length) gaps.push({ hire, from: hire,
                to: key(current.hmeromhnia_apoxorhshs), beforeHistoryId: null, afterHistoryId: null });
            continue;
        }
        const { from, until } = requirement;
        if (from > until) continue;
        let cursor = from, previous = null;
        const addGap = (start, end, next) => gaps.push({ hire,
            from: new Date(start).toISOString().slice(0,10),
            to: Number.isFinite(end) ? new Date(end).toISOString().slice(0,10) : null,
            beforeHistoryId: previous ? identity(previous) : null,
            afterHistoryId: next ? identity(next) : null });
        for (const row of profiles) {
            const start = T.start(row).getTime(), end = effectiveEnd(row)?.getTime() ?? Infinity;
            if (end < start) { addGap(Math.max(cursor,from),until,null); cursor=Infinity; break; }
            if (end < cursor || start > until) continue;
            if (start > cursor) addGap(cursor,Math.min(until,start-DAY),row);
            cursor = Math.max(cursor,Number.isFinite(end) ? end+DAY : Infinity);
            previous = row;
            if (cursor > until) break;
        }
        if (cursor <= until && Number.isFinite(cursor)) addGap(cursor,until,null);
    }
    return gaps;
}

// Only structural reasons, dates and counts may leave the verifier. Never copy
// employee/profile records or history IDs into presentation diagnostics.
const COVERAGE_REASONS = new Set(['INVALID_RECORDED_CONTRACT_END', 'CONTRACT_END_BEFORE_HIRE',
    'CONFLICTING_RECORDED_CONTRACT_END', 'CONTRACT_CONTINUATION_NOT_EVIDENCED',
    'NO_VERIFIED_PROFILE_FOR_DATE', 'OVERLAPPING_WORK_TERMS',
    'INVALID_OR_MISSING_WORK_TERMS', 'INVALID_RECORDED_DEPARTURE', 'COVERAGE_NOT_VERIFIED']);
function historyCoverageDiagnostics(gaps = [], date = null) {
    return (Array.isArray(gaps) && gaps.length ? gaps : [{}]).map(gap => ({
        code: 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED',
        dates: [...new Set((date ? [date] : [gap?.from, gap?.to]).map(key).filter(Boolean))].sort(),
        evidence: { coverage_reason: COVERAGE_REASONS.has(gap?.reason) ? gap.reason : 'COVERAGE_NOT_VERIFIED',
            ...(Number.isSafeInteger(gap?.matchingProfileCount) && gap.matchingProfileCount >= 0
                ? { matching_profile_count: gap.matchingProfileCount } : {}) }
    }));
}

function historyCoverageError(gaps = [], date = null) {
    const first = gaps[0];
    const interval = first ? ` από ${first.from}${first.to ? ` έως ${first.to}` : ' και μετά'}` : '';
    const error = new Error('EMPLOYEE_HISTORY_COVERAGE_REQUIRED');
    error.code = 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'; error.statusCode = 409;
    error.details = { coverageGaps: gaps, calculationDate: key(date) };
    error.diagnostics = historyCoverageDiagnostics(gaps, date);
    const reason = ['INVALID_RECORDED_CONTRACT_END', 'CONTRACT_END_BEFORE_HIRE',
        'CONFLICTING_RECORDED_CONTRACT_END', 'CONTRACT_CONTINUATION_NOT_EVIDENCED'].includes(first?.reason)
        ? 'Η καταγεγραμμένη λήξη σύμβασης δεν συμφωνεί με τα διαθέσιμα στοιχεία. '
        : first?.reason === 'OVERLAPPING_WORK_TERMS' ? 'Περισσότερες από μία εγγραφές όρων καλύπτουν την ίδια ημέρα. ' : '';
    error.publicMessage = `${reason}Ο χρονικός υπολογισμός σταμάτησε επειδή δεν υπάρχουν επαληθευμένοι ιστορικοί όροι εργασίας${interval}. Δεν αποθηκεύτηκε νέο αποτέλεσμα για αυτή την ημερομηνία από αυτόν τον έλεγχο. 1. Ανοίξτε το Ιστορικό του εργαζομένου. 2. Επιβεβαιώστε τις πραγματικές ημερομηνίες και τους όρους της περιόδου. 3. Επαναλάβετε τον υπολογισμό. Κωδικός αναφοράς: ΙΣΤ-ΚΑΛΥΨΗ-01.`;
    error.message = error.publicMessage;
    return error;
}

// Read-only calculation compatibility. The complete-cycle verifier used by
// saves remains strict. A later complete profile with its own recorded expiry
// can establish today's terms independently of a closed, pre-V1 observation.
function calculationCoverageRequirement({ hire, members, current, origin, target }) {
    const full = requiredCoverageForCycle({ hire, members, current, origin });
    const unchanged = { requirement: full, ignoredHistoryIds: [] };
    if (!['INVALID_RECORDED_CONTRACT_END', 'CONTRACT_END_BEFORE_HIRE'].includes(full.issue?.reason))
        return unchanged;
    const candidates = members.filter(row => coverageProfile(row) && T.start(row) <= target &&
        (!present(row[T.END]) || recordedDay(row[T.END]) !== null && recordedDay(row[T.END]) >= target.getTime()));
    if (candidates.length !== 1) return unchanged;
    const selected = candidates[0], from = recordedDay(selected[T.START]);
    const event = present(selected.hmeromhnia_allaghs_symbashs)
        ? recordedDay(selected.hmeromhnia_allaghs_symbashs) : from;
    if (!T.complete(selected) || from === null || from < stamp(hire) ||
        event === null || event > target.getTime() ||
        [selected, ...(current ? [current] : [])].some(row =>
            present(row.hmeromhnia_apoxorhshs) && recordedDay(row.hmeromhnia_apoxorhshs) === null) ||
        recordedDay(selected[CONTRACT_END]) === null || recordedDay(selected[CONTRACT_END]) < target.getTime())
        return unchanged;
    if (['team', 'company_kod', 'kodikos'].some(field => present(origin[field]) &&
        present(selected[field]) && String(origin[field]) !== String(selected[field]))) return unchanged;
    // Do not let fallback from the employee fill missing work terms in the
    // very profile being used as proof of compatibility.
    try {
        const { registryEntry } = require('../../services/ergazomenoi/employeeHistoryCorrectionFieldRegistryService');
        for (const field of ['WORK_DAYS', 'WEEKLY_HOURS', 'DAILY_HOURS']) {
            const entry = registryEntry(field); entry.normalize(selected[entry.fields[0]]);
        }
        if (require('./employmentTypeSemantics').resolveEmploymentTypeSemantics(selected).status !== 'RESOLVED')
            return unchanged;
    } catch { return unchanged; }
    const unrelated = new Set(members.filter(row => {
        const start = recordedDay(row[T.START]), end = recordedDay(row[T.END]);
        const event = present(row.hmeromhnia_allaghs_symbashs) ? recordedDay(row.hmeromhnia_allaghs_symbashs) : start;
        return row[C.SCHEMA_VERSION] == null && start !== null && start >= stamp(hire) &&
            end !== null && end >= start && end < from && event !== null && event <= end &&
            !present(row.hmeromhnia_apoxorhshs);
    }));
    if (!unrelated.size) return unchanged;
    const requirement = requiredCoverageForCycle({ hire, current, origin,
        members: members.filter(row => !unrelated.has(row)) });
    return requirement.issue ? unchanged : { requirement, ignoredHistoryIds: [...unrelated].map(identity) };
}

// Opt-in guard for calculations that need verified historical terms. Ordinary
// temporal compatibility/fallback callers are deliberately unchanged.
function assertVerifiedHistoryCoverageForDate(date, historyRows = [], employee = {}) {
    const active = semanticHistoryRows(historyRows);
    const imported = Import.verifiedImport(employee);
    const requiresProfiles = Boolean(imported || profile(employee) || historyRows.some(profile));
    if (!requiresProfiles) return;
    const target = T.day(date);
    if (!target) throw historyCoverageError();
    const baseline = T.anchor(employee);
    const currentHire = key(employee.hmeromhnia_proslhpshs);
    if (!imported && !currentHire && baseline && target < T.day(baseline.before)) return;
    const hires = [...new Set([currentHire, ...active.map(row => key(row.hmeromhnia_proslhpshs))]
        .filter(hire => hire && stamp(hire) <= target.getTime()))].sort();
    const hire = hires.at(-1);
    if (!hire && currentHire) return;
    let ignoredHistoryIds = [];
    if (hire) {
        const members = active.filter(row => key(row.hmeromhnia_proslhpshs) === hire);
        const context = calculationCoverageRequirement({ hire, members, target,
            current: hire === currentHire ? employee : null, origin: employee });
        const { requirement } = context;
        ignoredHistoryIds = context.ignoredHistoryIds;
        if (requirement.issue) throw historyCoverageError([requirement.issue], target);
        if ((requirement.departure && target > T.day(requirement.departure)) ||
            !requirement.imported && target.getTime() < requirement.from) return;
        // A calculation beyond expiry needs evidence even if open validity
        // would otherwise match. Do not borrow stale terms to hide real work.
        if (requirement.contractEnd !== null && target.getTime() > requirement.contractEnd) {
            throw historyCoverageError([{ from: key(target), to: key(target),
                reason: 'CONTRACT_CONTINUATION_NOT_EVIDENCED' }], target);
        }
    }
    const matches = active.filter(row => (!hire || key(row.hmeromhnia_proslhpshs) === hire) && coverageProfile(row) &&
        T.start(row) <= target && (!effectiveEnd(row) || target <= effectiveEnd(row)));
    if (matches.length !== 1) throw historyCoverageError([{ from: key(target), to: key(target),
        reason: matches.length ? 'OVERLAPPING_WORK_TERMS' : 'NO_VERIFIED_PROFILE_FOR_DATE',
        matchingProfileCount: matches.length }], target);
    return { status: ignoredHistoryIds.length ? 'LEGACY_COMPATIBLE' : 'VERIFIED_DATE',
        historyId: identity(matches[0]), ignoredHistoryIds };
}

module.exports = { requiredCoverageForCycle, employeeHistoryCoverageGaps, assertVerifiedHistoryCoverageForDate,
    historyCoverageError, historyCoverageDiagnostics };
