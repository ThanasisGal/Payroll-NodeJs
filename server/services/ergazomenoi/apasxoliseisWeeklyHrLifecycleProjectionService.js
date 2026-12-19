'use strict';

// Pure presentation projection. It coordinates existing authoritative resolvers and never writes.

const { resolveReviewRestState } = require('./apasxoliseisReviewRestStateService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { historyCoverageDiagnostics } = require('../../utils/ergazomenoi/employmentHistoryCoverage');
const { diagnostic, analysisDiagnostics } = require('./apasxoliseisReviewDiagnosticService');
const { deriveDeferredWeekScope, isDeferredWeekPending, DEFERRED_WEEK_STATUS } = require('./apasxoliseisEmploymentPeriodScopeService');
const { assessWeeklyRestEvidence, isReviewPossibleLeave } = require('./apasxoliseisWeeklyRestEvidenceService');
const { isPossibleLeave } = require('./apasxoliseisLeaveProvenanceService');
const {
    deriveStoredStage1Decisions,
    resolverRowsFromStoredDecisions
} = require('./apasxoliseisWeeklyHrWorkflowProjectionService');
const {
    buildStage1Fingerprint,
    resolveStage1Status
} = require('./apasxoliseisStage1FingerprintService');
const {
    NEXT_STAGE,
    resolveWeeklyHrWorkflow
} = require('./apasxoliseisWeeklyHrWorkflowResolverService');
const {
    analyzeWeeklyRepoTransferForEmploymentContract
} = require('./apasxoliseisWeeklyRepoTransferSinglePairService');
const {
    analyzeWeeklySixthSeventhDay
} = require('./apasxoliseisWeeklySixthSeventhDayPolicyService');
const { resolveDailyActualWorkFacts } = require('./apasxoliseisDailyActualWorkFactsService');
const { normalizeEmploymentType, resolveNoWorkDaySemanticForDate } = require(
    './apasxoliseisReviewEmploymentProfileService');
const { buildStage2ResolutionFingerprint,
    buildStage3InputFingerprint, positiveClassification } = require('./apasxoliseisStage3FingerprintService');
const { deriveStage1PeriodSlice, buildStage1PeriodSliceFingerprints,
    findStage1PeriodSlice, resolveStage1PeriodSliceStatus } = require(
    './apasxoliseisStage1PeriodSliceService'
);

const BUSINESS_STATUS = Object.freeze({
    COMPLETED: 'COMPLETED',
    OPEN: 'OPEN',
    BLOCKED: 'BLOCKED',
    STALE: 'STALE',
    DEFERRED_TO_NEXT_PERIOD: DEFERRED_WEEK_STATUS
});
const PRESENTATION_STATUS = Object.freeze({
    COMPLETED: 'COMPLETED',
    ACTIVE: 'ACTIVE',
    OPEN: 'OPEN',
    BLOCKED: 'BLOCKED',
    STALE: 'STALE',
    LOCKED: 'LOCKED'
});
const WEEKLY_ANALYSIS_PRESENTATION_STATUS = Object.freeze({
    PROVISIONAL: 'PROVISIONAL',
    ELIGIBLE_FOR_FINALIZATION: 'ELIGIBLE_FOR_FINALIZATION',
    FINAL: 'FINAL'
});

function resolveWeeklyAnalysisPresentationStatus(projection = {}) {
    if (projection.finalized_authoritative === true) {
        return WEEKLY_ANALYSIS_PRESENTATION_STATUS.FINAL;
    }
    if (projection.history_pending === true ||
        projection.stages?.stage4?.stored_v2 && projection.stages.stage4.business_status !== BUSINESS_STATUS.COMPLETED)
        return WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL;
    const stages = projection.stages || {};
    return ['stage1', 'stage2', 'stage3'].every((key) =>
        stages[key]?.business_status === BUSINESS_STATUS.COMPLETED)
        ? WEEKLY_ANALYSIS_PRESENTATION_STATUS.ELIGIBLE_FOR_FINALIZATION
        : WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL;
}

function withWeeklyAnalysisPresentationStatus(projection = {}) {
    const status = resolveWeeklyAnalysisPresentationStatus(projection);
    const stages = projection.stages || {};
    const stage4 = Object.freeze({ ...(stages.stage4 || {}),
        analysis_presentation_status: status,
        upstream_stages_completed:
            status !== WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL });
    return Object.freeze({ ...projection,
        weekly_analysis_presentation_status: status,
        stages: Object.freeze({ ...stages, stage4 }) });
}

function unique(values = []) {
    return [...new Set(values.filter(Boolean))];
}

function stage3FingerprintResolvedDates(stage3 = {}) {
    return unique(stage3.stage2_automatic_resolved_dates || []).map(dateKeyUtc)
        .filter(Boolean).sort();
}

function stage3DecisionsRequireFullWeek({ state, audits, rows, slice }) {
    if (!state) return false;
    if (!Array.isArray(audits) || !audits.length || audits.length !== Number(state.version)) return true;

    const actionableDates = new Set(slice.actionable_dates);
    const contextDates = new Set(slice.context_only_dates);
    const versions = new Set();
    const latestByDate = new Map();
    for (const audit of audits) {
        if (!audit) return true;
        const date = dateKeyUtc(audit.decision_date);
        const version = Number(audit.stage_version);
        if (!Number.isInteger(version) || version < 1 || version > audits.length || versions.has(version)) return true;
        versions.add(version);
        if (!actionableDates.has(date)) {
            if (!contextDates.has(date) || date <= slice.period_end) return true;
            continue;
        }
        if (version > (latestByDate.get(date)?.stage_version || 0)) latestByDate.set(date, audit);
    }

    // Future daily decisions belong to the next review. For this period, the
    // latest decision must still match the locked daily result.
    for (const [date, audit] of latestByDate) {
        const matches = rows.filter(row => dateKeyUtc(row.hmeromhnia) === date);
        const [row] = matches;
        if (matches.length !== 1 || !audit.prodhlomena_oraria_id ||
            String(row._id) !== String(audit.prodhlomena_oraria_id) || row.is_locked !== true) return true;
        const restState = resolveReviewRestState(row);
        if (restState.status === 'REVIEW_REQUIRED') return true;
        const classification = row.repo_apologistika === true && row.kathgoria_ergasias_apologistika === 'ΑΝ'
            ? 'REST_REPO' : positiveClassification(row);
        if (!classification || classification !== audit.final_classification || isPossibleLeave(row)) return true;
    }
    return false;
}

function stage2ProposalForScope(state = null, scope = {}) {
    const proposal = state?.current_proposal;
    const sameEmployee = String(proposal?.employee_kodikos || '') ===
        String(scope.employee_kodikos || '');
    const sameWeek = dateKeyUtc(proposal?.week_start) === dateKeyUtc(scope.week_start) &&
        dateKeyUtc(proposal?.week_end) === dateKeyUtc(scope.week_end);
    return state?.current_proposal_fingerprint && sameEmployee && sameWeek ? proposal : null;
}

function stage2DecisionForProposal(state = null, proposal = null) {
    const decision = state?.current_decision;
    if (!proposal || !decision || decision.is_current !== true ||
        decision.decision_status !== 'RECORDED') return null;
    const sameScope = String(decision.employee_kodikos || '') ===
        String(proposal.employee_kodikos || '') &&
        dateKeyUtc(decision.week_start) === dateKeyUtc(proposal.week_start) &&
        dateKeyUtc(decision.week_end) === dateKeyUtc(proposal.week_end);
    return sameScope &&
        state.current_proposal_fingerprint === state.current_decision_fingerprint
        ? decision : null;
}

function displayStage2Classification(value) {
    const classification = String(value || '').trim();
    return classification === 'ΑΝ' ? 'ΡΕΠΟ'
        : classification === 'ΕΡΓ' ? 'ΕΡΓΑΣΙΑ' : classification || 'ΑΧΑΡΑΚΤΗΡΙΣΤΟ';
}

function dailyStage2Item(row = {}, currentClassification = '', normalV2 = false) {
    const intervals = (prefix) => [1, 2, 3].map((index) => ({
        start: String(row?.[`${prefix}apo_ora_0${index}`] || ''),
        end: String(row?.[`${prefix}eos_ora_0${index}`] || '')
    })).filter((interval) => interval.start || interval.end);
    const facts = resolveDailyActualWorkFacts(row);
    const stored = normalV2 ? require('./employmentNormalReviewV2Service').storedReviewV2(row) : null;
    return Object.freeze({
        date: dateKeyUtc(row.hmeromhnia),
        declaration_classification: displayStage2Classification(
            currentClassification || row.kathgoria_ergasias
        ),
        declared_intervals: Object.freeze(intervals('')),
        card_intervals: Object.freeze(intervals('cards_')),
        card_hours: Number(facts.cardHours || 0),
        actual_classification: row.repo_apologistika === true ||
            String(row.kathgoria_ergasias_apologistika || '').trim() === 'ΑΝ' ? 'ΡΕΠΟ'
            : (stored?.actual != null ? stored.actual > 0 : facts.countsAsActualWorkDay === true) ? 'ΕΡΓΑΣΙΑ'
                : String(row.kathgoria_ergasias_apologistika || '').trim() || 'ΑΧΑΡΑΚΤΗΡΙΣΤΟ',
        actual_work_hours: stored?.actual != null ? stored.actual / 3600 : Number(facts.actualWorkHours || 0)
    });
}

function possibleLeaveDates(rows = []) {
    return unique(rows.filter(isPossibleLeave)
        .map((row) => dateKeyUtc(row?.hmeromhnia))).sort();
}

function stageResult(stage, values = {}) {
    return Object.freeze({ stage, business_status: BUSINESS_STATUS.COMPLETED,
        presentation_status: PRESENTATION_STATUS.COMPLETED, pending_count: 0,
        pending_dates: Object.freeze([]), pending_reasons: Object.freeze([]),
        blockers: Object.freeze([]), diagnostics: Object.freeze([]), ...values });
}

function resolveStage3ActionableDates({
    rawRemainingDates = [],
    stage2ResolvedDates = [],
    canonicallyResolvedDates = []
} = {}) {
    const raw = unique(rawRemainingDates).sort();
    const resolved = new Set(unique([
        ...stage2ResolvedDates,
        ...canonicallyResolvedDates
    ]));
    return Object.freeze({ raw: Object.freeze(raw),
        resolved_before_stage3: Object.freeze(raw.filter((date) => resolved.has(date))),
        actionable: Object.freeze(raw.filter((date) => !resolved.has(date))) });
}

const ACTIONABLE_REPO_TRANSFER_SELECTION_REASONS = new Set([
    'MULTIPLE_SOURCE_CANDIDATES',
    'MULTIPLE_TARGET_CANDIDATES'
]);

function resolveStage2Actionability(repoTransfer = {}) {
    const reasons = unique(repoTransfer.reasons || []);
    const hasTransferablePair = repoTransfer.eligibility_status === 'ELIGIBLE' &&
        Boolean(repoTransfer.source?.hmeromhnia) && Boolean(repoTransfer.target?.hmeromhnia) &&
        Boolean(repoTransfer.semantic_proposal);
    const hasBoundedSelection = reasons.some((reason) =>
        ACTIONABLE_REPO_TRANSFER_SELECTION_REASONS.has(reason));
    return Object.freeze({ actionable: hasTransferablePair || hasBoundedSelection,
        has_transferable_pair: hasTransferablePair,
        has_bounded_selection: hasBoundedSelection,
        reasons: Object.freeze(reasons) });
}

function resolveSafeNoWorkDatesForClassification({
    rows = [], candidateDates = [], effectiveProfile = {}, effectiveProfilesByDate = {}, classification
} = {}) {
    return unique(candidateDates).filter((date) => {
        const row = rows.find((candidate) => dateKeyUtc(candidate?.hmeromhnia) === date);
        const semantic = resolveNoWorkDaySemanticForDate({ date,
            effectiveProfilesByDate, effectiveProfile });
        const facts = resolveDailyActualWorkFacts(row || {});
        return semantic.status === 'RESOLVED' && semantic.classification === classification &&
            facts.countsAsActualWorkDay !== true && Number(facts.cardHours || 0) === 0 &&
            !(facts.completeCardPairNumbers || []).length &&
            !(facts.unresolvedCardPairNumbers || []).length &&
            !(facts.reasons || []).length;
    });
}

function resolveSafeNonFullNonWorkDates(options = {}) {
    return resolveSafeNoWorkDatesForClassification({ ...options, classification: 'NON_WORK' });
}

function resolveSafeFullTimeRestDates(options = {}) {
    // Employment terms determine the kind of rest, not whether rest happened.
    return resolveSafeNoWorkDatesForClassification({ ...options, classification: 'REST_REPO' })
        .filter(date => resolveReviewRestState((options.rows || []).find(row =>
            dateKeyUtc(row.hmeromhnia) === date)).status === 'VALID_DECLARED_REST');
}

function buildStage1NoClassificationPreviewItems({
    rows = [], possibleDates = [], effectiveProfile = {}, effectiveProfilesByDate = {},
    repoTransfer = {}, stage2Actionability = {}, stage2ResolvedDates = []
} = {}) {
    const nonFullDates = new Set(resolveSafeNonFullNonWorkDates({ rows,
        candidateDates: possibleDates, effectiveProfile, effectiveProfilesByDate }));
    const fullTimeDates = new Set(resolveSafeFullTimeRestDates({ rows,
        candidateDates: possibleDates, effectiveProfile, effectiveProfilesByDate }));
    const resolvedRepoDates = new Set(stage2ResolvedDates);
    const sourceDate = dateKeyUtc(repoTransfer.source?.hmeromhnia);
    const targetDate = dateKeyUtc(repoTransfer.target?.hmeromhnia);
    const hasSafePair = stage2Actionability.has_transferable_pair === true;
    const reasons = unique(repoTransfer.reasons || []);

    return Object.freeze(unique(possibleDates).sort().map((date) => {
        if (nonFullDates.has(date)) return Object.freeze({ date, safe: true,
            classification: 'NON_WORK', source_date: null, reasons: Object.freeze([]) });
        if (fullTimeDates.has(date) || resolvedRepoDates.has(date) ||
            (hasSafePair && targetDate === date)) {
            return Object.freeze({ date, safe: true, classification: 'REST_REPO',
                source_date: sourceDate || null, reasons: Object.freeze([]) });
        }
        return Object.freeze({ date, safe: false, classification: null, source_date: null,
            requires_further_review: reasons.length > 0 ||
                stage2Actionability.has_bounded_selection === true,
            reasons: Object.freeze(reasons) });
    }));
}

function applySequentialPresentation(stages) {
    const ordered = ['stage1', 'stage2', 'stage3', 'stage4'];
    const firstUnresolvedIndex = ordered.findIndex((key) =>
        stages[key].business_status !== BUSINESS_STATUS.COMPLETED);
    return Object.fromEntries(ordered.map((key, index) => {
        const stage = stages[key];
        let presentationStatus = PRESENTATION_STATUS.COMPLETED;
        if (firstUnresolvedIndex >= 0) {
            if (key === 'stage4' && index > firstUnresolvedIndex) presentationStatus = PRESENTATION_STATUS.LOCKED;
            else if (stage.business_status !== BUSINESS_STATUS.COMPLETED) {
                presentationStatus = stage.business_status === BUSINESS_STATUS.DEFERRED_TO_NEXT_PERIOD
                    ? BUSINESS_STATUS.DEFERRED_TO_NEXT_PERIOD
                    : stage.business_status === BUSINESS_STATUS.BLOCKED
                    ? PRESENTATION_STATUS.BLOCKED
                    : stage.business_status === BUSINESS_STATUS.STALE
                        ? PRESENTATION_STATUS.STALE
                        : PRESENTATION_STATUS.ACTIVE;
            }
        }
        return [key, Object.freeze({ ...stage, presentation_status: presentationStatus,
            enabled: presentationStatus !== PRESENTATION_STATUS.LOCKED,
            open_by_default: index === firstUnresolvedIndex })];
    }));
}

function isSingleDayEmploymentWithoutReviewableActivity(rows = [], employmentDateScope = null) {
    if (employmentDateScope?.employment_owned_dates?.length !== 1 || rows.length !== 1) return false;
    const row = rows[0];
    const facts = resolveDailyActualWorkFacts(row);
    const hasPositiveClassification = row.adeia_apologistika === true ||
        row.astheneia_apologistika === true || row.apousia_apologistika === true ||
        ['ΑΝ', 'ΜΕ'].includes(String(row.kathgoria_ergasias_apologistika || '').trim()) ||
        (String(row.kathgoria_adeias_apologistika || '').trim() &&
            String(row.kathgoria_adeias_apologistika || '').trim() !== 'POSSIBLE_LEAVE');
    return facts.countsAsActualWorkDay !== true && Number(facts.cardHours || 0) === 0 &&
        !(facts.completeCardPairNumbers || []).length &&
        !(facts.unresolvedCardPairNumbers || []).length &&
        !(facts.reasons || []).length && !hasPositiveClassification;
}

function buildWeeklyHrLifecycleProjection(input = {}) {
    const projection = buildWeeklyHrLifecycle(input);
    if (!input.normalV2 || projection.next_required_source_stage) return projection;
    const ownership = input.employmentDateScope || {};
    const periodEnd = dateKeyUtc(ownership.period_end);
    const week = dateKeyUtc(input.scope?.week_start || ownership.natural_week_start);
    const dates = ownership.authoritative_date_set || [];
    const rows = (input.weekRows || []).filter(row => dates.includes(dateKeyUtc(row.hmeromhnia)));
    const { projectVerifiedWeeklyCheck } = require('./apasxoliseisStoredReviewReadService');
    const stored = periodEnd && projectVerifiedWeeklyCheck(rows, dates, week, periodEnd, { normalV2: true });
    const upstreamComplete = ['stage1', 'stage2', 'stage3'].every(key =>
        projection.stages[key]?.business_status === BUSINESS_STATUS.COMPLETED &&
        !projection.stages[key]?.pending_count);
    const deferred = stored === BUSINESS_STATUS.DEFERRED_TO_NEXT_PERIOD &&
        !['stage1', 'stage2', 'stage3'].some(key => projection.stages[key]?.pending_count);
    const status = deferred ? stored : upstreamComplete
        ? stored || BUSINESS_STATUS.BLOCKED : BUSINESS_STATUS.OPEN;
    const blocked = status === BUSINESS_STATUS.BLOCKED ||
        (!stored && projection.deferred_week?.status === DEFERRED_WEEK_STATUS);
    const businessStatus = blocked ? BUSINESS_STATUS.BLOCKED : status;
    const locked = !upstreamComplete && !deferred && !(blocked && !projection.requires_hr_action);
    const reason = 'EMPLOYMENT_WEEKLY_V2_EVIDENCE_PENDING';
    const stage4 = stageResult('STAGE4', {
        stored_v2: true, business_status: businessStatus,
        presentation_status: locked ? PRESENTATION_STATUS.LOCKED : businessStatus,
        enabled: !locked, open_by_default: blocked && !locked,
        pending_count: blocked && !locked ? 1 : 0,
        pending_reasons: blocked ? [reason] : [], blockers: blocked ? [reason] : [],
        diagnostics: blocked ? [diagnostic(reason, dates)] : [],
        final_weekly_analysis_available: businessStatus === BUSINESS_STATUS.COMPLETED,
        final_weekly_analysis: null
    });
    const active = blocked && !locked;
    return withWeeklyAnalysisPresentationStatus({ ...projection,
        current_stage: active ? 'STAGE4' : projection.current_stage === 'STAGE4' ? null : projection.current_stage,
        requires_hr_action: active || projection.requires_hr_action && projection.current_stage !== 'STAGE4',
        total_pending_count: active ? 1 : projection.current_stage === 'STAGE4' ? 0 : projection.total_pending_count,
        stages: { ...projection.stages, stage4 } });
}

function buildWeeklyHrLifecycle(input = {}) {
    const { pendingSourceStage } = require('./erganiDataPipelineService');
    const pending = pendingSourceStage(Array.isArray(input.weekRows) ? input.weekRows : []);
    if (pending) {
        const reason = pending === 'CARDS' ? 'ERGANI_CARDS_RECEIPT_REQUIRED' : 'ERGANI_CALCULATION_REQUIRED';
        const stages = Object.fromEntries([1, 2, 3, 4].map(index => ['stage' + index, stageResult('STAGE' + index, {
            business_status: BUSINESS_STATUS.STALE, presentation_status: PRESENTATION_STATUS.STALE,
            enabled: false, open_by_default: index === 1, pending_count: 1,
            pending_reasons: [reason], blockers: [reason], diagnostics: [{ code: reason }],
            final_weekly_analysis_available: false,
            ...(index === 4 ? { analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL,
                upstream_stages_completed: false } : {})
        })]));
        return { projection_version: 'weekly-hr-derived-lifecycle:v1', read_only: true,
            current_stage: 'STAGE1', next_required_source_stage: pending, total_pending_count: 1,
            requires_hr_action: true, employment_date_scope: input.employmentDateScope || null,
            persisted_stage1_status: BUSINESS_STATUS.STALE, stages,
            stage1_no_classification_preview_items: [] };
    }
    // Candidate evidence is a full-week read projection, independent of stage and period ownership.
    const candidateEvidence = assessWeeklyRestEvidence({ rows: input.weekRows || [],
        effectiveProfile: input.effectiveProfile, effectiveProfilesByDate: input.effectiveProfilesByDate,
        expectedDateKeys: input.employmentDateScope?.employment_owned_dates,
        companySettings: input.companySettings });
    let projection = { ...buildCurrentWeeklyHrLifecycleProjection(input),
        weekly_rest_candidate_presentation: {
            recognized_count: candidateEvidence.recognized_count,
            dates: candidateEvidence.confirmable_dates,
            reason: candidateEvidence.reason
        } };

    projection.stages = { ...projection.stages, stage3: { ...projection.stages.stage3,
        pending_items: (projection.stages.stage3.pending_items || []).map(item =>
            candidateEvidence.confirmable_dates.includes(item.date)
                ? { ...item, rest_decision_action: true, rest_decision_eligible: true }
                : { ...item, rest_decision_reason: candidateEvidence.reason,
                    rest_decision_message: candidateEvidence.missing_count === 0
                        ? `Δεν επιτρέπεται επιπλέον ΡΕΠΟ: η εβδομάδα έχει ήδη ${candidateEvidence.recognized_count} τεκμηριωμένες αναπαύσεις (${candidateEvidence.recognized_dates.join(', ')}). 1. Ελέγξτε τις αναπαύσεις της εβδομάδας. 2. Επιλέξτε τον τεκμηριωμένο χαρακτηρισμό της ημέρας. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: WEEKLY_REST_ALREADY_SATISFIED.`
                        : 'Η ημέρα δεν επιβεβαιώθηκε ως επιτρεπτή ανάπαυση από τα στοιχεία της εβδομάδας. 1. Ελέγξτε τους ισχύοντες όρους και τα στοιχεία της ημέρας. 2. Επιλέξτε χαρακτηρισμό μόνο με επαρκή τεκμηρίωση. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: ' + candidateEvidence.reason }) } };
    const period = input.periodScope || input.employmentDateScope || {};
    const weekEnd = dateKeyUtc(input.scope?.week_end || input.employmentDateScope?.natural_week_end);
    const start = dateKeyUtc(period.period_start), end = dateKeyUtc(period.period_end);
    const derivedRows = (input.weekRows || []).filter(row => !isPossibleLeave(row) && isReviewPossibleLeave(row) &&
        (!start || !end || dateKeyUtc(row.hmeromhnia) >= start && dateKeyUtc(row.hmeromhnia) <= end));
    if (derivedRows.length && (!start || !end || weekEnd >= start && weekEnd <= end)) {
        const dates = unique([...(projection.stages.stage3.pending_dates || []), ...derivedRows.map(row => dateKeyUtc(row.hmeromhnia))]);
        projection = { ...projection, derived_possible_leave_pending_dates: derivedRows.map(row => dateKeyUtc(row.hmeromhnia)),
            current_stage: projection.current_stage || 'STAGE3', requires_hr_action: true,
            total_pending_count: Math.max(projection.total_pending_count || 0, dates.length),
            weekly_analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL,
            stages: { ...projection.stages, stage3: { ...projection.stages.stage3,
                business_status: BUSINESS_STATUS.OPEN, presentation_status: PRESENTATION_STATUS.ACTIVE,
                enabled: true, open_by_default: !projection.current_stage || projection.current_stage === 'STAGE3',
                pending_count: dates.length, pending_dates: dates,
                pending_reasons: unique([...(projection.stages.stage3.pending_reasons || []), 'DERIVED_POSSIBLE_LEAVE_REVIEW_REQUIRED']),
                pending_items: [...(projection.stages.stage3.pending_items || []), ...derivedRows.map(row => ({
                    row_id: String(row._id), date: dateKeyUtc(row.hmeromhnia), allowed_classifications: [],
                    rest_decision_action: true,
                    rest_decision_eligible: candidateEvidence.confirmable_dates.includes(dateKeyUtc(row.hmeromhnia)),
                    reasons: ['DERIVED_POSSIBLE_LEAVE_REVIEW_REQUIRED'] }))] },
                stage4: { ...projection.stages.stage4, upstream_stages_completed: false,
                    final_weekly_analysis_available: false, analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL } } };
    }

    if (!start || !end || !weekEnd || weekEnd < start || weekEnd > end) return projection;
    const contextRows = (input.weekRows || []).filter(row => dateKeyUtc(row.hmeromhnia) < start && isPossibleLeave(row));
    if (!contextRows.length) return projection;
    const evidence = assessWeeklyRestEvidence({ rows: input.weekRows,
        effectiveProfile: input.effectiveProfile, effectiveProfilesByDate: input.effectiveProfilesByDate,
        expectedDateKeys: input.employmentDateScope?.employment_owned_dates,
        companySettings: input.companySettings });
    const extra = contextRows.map(row => ({ row_id: String(row._id), date: dateKeyUtc(row.hmeromhnia),
        cross_period_rest: true, allowed_classifications: (() => {
            const semantic = resolveNoWorkDaySemanticForDate({date:dateKeyUtc(row.hmeromhnia),effectiveProfilesByDate:input.effectiveProfilesByDate,effectiveProfile:input.effectiveProfile});
            return semantic.classification === 'REST_REPO' ? ['LEAVE','SICKNESS','ABSENCE',...(evidence.confirmable_dates.includes(dateKeyUtc(row.hmeromhnia)) ? ['REST_REPO'] : [])]
                : semantic.classification === 'NON_WORK' ? ['LEAVE','SICKNESS','ABSENCE','NON_WORK'] : [];
        })(),
        presentation_facts: { context_only: true, final_human_decision_required: true },
        cross_period_rest_eligible: evidence.confirmable_dates.includes(dateKeyUtc(row.hmeromhnia)),
        reasons: ['CROSS_PERIOD_DAY_CLASSIFICATION_REQUIRED'] }));
    const dates = unique([...(projection.stages.stage3.pending_dates || []), ...extra.map(item => item.date)]);
    const stage3 = { ...projection.stages.stage3, business_status: BUSINESS_STATUS.BLOCKED,
        presentation_status: PRESENTATION_STATUS.ACTIVE, enabled: true,
        open_by_default: !projection.current_stage || projection.current_stage === 'STAGE3',
        pending_count: dates.length, pending_dates: dates,
        pending_items: [...(projection.stages.stage3.pending_items || []), ...extra],
        pending_reasons: unique([...(projection.stages.stage3.pending_reasons || []), 'CROSS_PERIOD_DAY_CLASSIFICATION_REQUIRED']) };
    return { ...projection, current_stage: projection.current_stage || 'STAGE3', requires_hr_action: true,
        total_pending_count: Math.max(projection.total_pending_count || 0, dates.length),
        weekly_rest_candidate_presentation: { recognized_count: evidence.recognized_count,
            dates: evidence.confirmable_dates },
        weekly_analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL,
        stages: { ...projection.stages, stage3, stage4: { ...projection.stages.stage4,
            upstream_stages_completed: false, final_weekly_analysis_available: false,
            analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL } } };

}

function buildCurrentWeeklyHrLifecycleProjection({
    weekRows = [],
    normalV2 = false,
    effectiveProfile = {},
    effectiveProfilesByDate = {},
    persistedStage1State = null,
    persistedStage2State = null,
    persistedStage2DecisionState = null,
    stage2StateDiagnostic = null,
    persistedStage3State = null,
    stage3DecisionAudits = null,
    canonicalDecisionResolution = null,
    scope = {},
    periodScope = null,
    employmentDateScope = null,
    companyPolicyRules = [],
    companySettings = {}
} = {}) {
    const rows = Array.isArray(weekRows) ? weekRows : [];
    const normalStage3Evidence = normalV2
        ? require('./employmentNormalReviewV2Service').normalStage3Evidence(rows, periodScope || employmentDateScope)
        : undefined;
    const historyUnavailable = effectiveProfile.history_terms_unavailable === true ||
        effectiveProfile.resolution_source === 'LEGACY_HISTORY_UNAVAILABLE' ||
        Object.values(effectiveProfilesByDate || {}).some(profile => profile?.history_terms_unavailable === true ||
            profile?.resolution_source === 'LEGACY_HISTORY_UNAVAILABLE');
    if (historyUnavailable) {
        // Reads retain incomplete evidence as diagnostics; only the explicit
        // completion command validates and attests the required period dates.
        const periodSlice = periodScope ? deriveStage1PeriodSlice({ weekRows: rows,
            week_start: scope.week_start, week_end: scope.week_end,
            period_start: periodScope.period_start, period_end: periodScope.period_end,
            employment_date_scope: employmentDateScope, require_complete_week: false }) : null;
        const ownedDates = periodSlice ? new Set(periodSlice.actionable_dates) : null;
        const workflow = resolveWeeklyHrWorkflow({
            weekRows: ownedDates ? rows.filter(row => ownedDates.has(dateKeyUtc(row.hmeromhnia))) : rows,
            effectiveProfile, effectiveProfilesByDate: ownedDates ? Object.fromEntries(
                Object.entries(effectiveProfilesByDate).filter(([date]) => ownedDates.has(date))) : effectiveProfilesByDate,
            companySettings, scope,
            expected_date_keys: periodSlice?.actionable_dates || employmentDateScope?.employment_owned_dates || null });
        const blockers = workflow.blocking_reasons || [];
        const historyDiagnostics = [...new Map([effectiveProfile, ...Object.values(effectiveProfilesByDate)]
            .flatMap(profile => {
                const warning = profile?.history_warning;
                return warning?.diagnostics?.length ? warning.diagnostics : warning
                    ? historyCoverageDiagnostics(warning.details?.coverageGaps,
                        warning.details?.calculationDate || profile.review_date) : [];
            })
            .map(item => [JSON.stringify(item), item])).values()];
        const stages = Object.fromEntries([1, 2, 3, 4].map(index => ['stage' + index, {
            stage: 'STAGE' + index, business_status: index === 1 && blockers.length ? 'BLOCKED' : 'OPEN',
            presentation_status: index === 1 && blockers.length ? 'BLOCKED' : 'OPEN',
            enabled: true, open_by_default: false, pending_count: 0,
            pending_dates: [], pending_items: [],
            pending_reasons: [], read_warnings: historyDiagnostics,
            blockers: index === 1 ? blockers : [],
            diagnostics: [...historyDiagnostics, ...(index === 1 ? workflow.blocking_details || [] : [])],
            history_pending: true, all_results_documented: false,
            independent_checks_executed: true, final_weekly_analysis_available: false,
            analysis_presentation_status: 'PROVISIONAL'
        }]));
        const fingerprintRows = rows.map(row => ({ ...row,
            ...Object.fromEntries(['kathgoria_ergasias', 'kathgoria_ergasias_apologistika',
                'repo_apologistika'].filter(field => Object.hasOwn(row, field + '_original'))
                .map(field => [field, row[field + '_original']])) }));
        const fingerprint = buildStage1Fingerprint(fingerprintRows, { companySettings }).fingerprint;
        const persistedSlice = periodSlice ? findStage1PeriodSlice(persistedStage1State,
            periodSlice.period_start, periodSlice.period_end) : null;
        const sliceFingerprints = periodSlice ? buildStage1PeriodSliceFingerprints({
            weekRows: fingerprintRows, slice: periodSlice, companySettings, persisted_slice: persistedSlice }) : null;
        const persistedStatus = periodSlice ? resolveStage1PeriodSliceStatus({
            current_context_fingerprint: sliceFingerprints.context_fingerprint,
            current_completion_fingerprint: sliceFingerprints.completion_fingerprint,
            persisted_slice: persistedSlice }) : resolveStage1Status({ current_fingerprint: fingerprint,
            persisted_stage1_state: persistedStage1State });
        Object.assign(stages.stage1, { current_fingerprint: fingerprint,
            current_context_fingerprint: sliceFingerprints?.context_fingerprint || fingerprint,
            current_completion_fingerprint: sliceFingerprints?.completion_fingerprint || fingerprint,
            attestation_scope: periodSlice ? 'PERIOD_SLICE' : 'WEEKLY',
            period_slice: periodSlice ? { ...periodSlice,
                persisted_status: persistedSlice?.status || 'OPEN',
                completion_fingerprint: persistedSlice?.completion_fingerprint || '',
                effective_fingerprint: persistedSlice?.effective_fingerprint || '',
                version: Number(persistedSlice?.version || 0) } : null,
            persisted_status: persistedStatus });
        if (persistedStatus === 'COMPLETED' && !blockers.length) Object.assign(stages.stage1,
            { business_status: 'COMPLETED', presentation_status: 'COMPLETED' });
        // Daily declarations and weekly attestation are separate facts. Legacy
        // coverage remains diagnostic; it cannot manufacture a classification task.
        const stage1Complete = stages.stage1.business_status === 'COMPLETED';
        const pendingDates = stage1Complete ? [] : possibleLeaveDates(rows).filter(date =>
            !employmentDateScope?.authoritative_date_set ||
            employmentDateScope.authoritative_date_set.includes(date));
        Object.assign(stages.stage1, {
            pending_dates: pendingDates,
            pending_count: stage1Complete ? 0 : Math.max(1, pendingDates.length, blockers.length),
            pending_reasons: stage1Complete ? [] : unique([...blockers,
                ...(pendingDates.length ? ['POSSIBLE_LEAVE_REQUIRES_HR_CLASSIFICATION'] : []),
                ...(!blockers.length && !pendingDates.length ? ['STAGE1_WEEKLY_CONFIRMATION_REQUIRED'] : [])]),
            weekly_confirmation_required: !stage1Complete,
            read_warnings: historyDiagnostics
        });
        const actionable = new Set(periodSlice?.actionable_dates ||
            employmentDateScope?.authoritative_date_set || rows.map(row => dateKeyUtc(row.hmeromhnia)));
        const candidates = rows.filter(row => actionable.has(dateKeyUtc(row.hmeromhnia)) && isPossibleLeave(row));
        const automaticItems = candidates.filter(row => {
            const date = dateKeyUtc(row.hmeromhnia);
            const semantic = resolveNoWorkDaySemanticForDate({ date, effectiveProfile, effectiveProfilesByDate });
            const facts = resolveDailyActualWorkFacts(row, { companySettings });
            return semantic.classification === 'NON_WORK' && !facts.countsAsActualWorkDay &&
                !(facts.reasons || []).length && !(facts.unresolvedCardPairNumbers || []).length;
        }).map(row => ({ date: dateKeyUtc(row.hmeromhnia), classification: 'NON_WORK',
            reason: 'RECORDED_DAILY_EMPLOYMENT_SNAPSHOT' }));
        const residual = candidates.filter(row => !automaticItems.some(item => item.date === dateKeyUtc(row.hmeromhnia)));
        // History uncertainty is a read warning. Tasks must have daily evidence:
        // actual conflicts, unconfirmed rest or an explicit non-work confirmation.
        const restReviews = rows.filter(row => actionable.has(dateKeyUtc(row.hmeromhnia)))
            .map(resolveReviewRestState).filter(item => item.status === 'REVIEW_REQUIRED');
        const rowDates = rows.map(row => dateKeyUtc(row.hmeromhnia));
        const onlyFutureContextMissing = periodSlice &&
            periodSlice.actionable_dates.every(date => rowDates.filter(value => value === date).length === 1) &&
            periodSlice.context_only_dates.some(date => date > periodSlice.period_end && !rowDates.includes(date)) &&
            periodSlice.context_only_dates.filter(date => date < periodSlice.period_start)
                .every(date => rowDates.includes(date));
        // Full-week transfer preparation may lack next month's rows. It cannot
        // create a task in a complete, independently attested period slice.
        const preparationDiagnostic = stage2StateDiagnostic === 'INCOMPLETE_EMPLOYEE_WEEK' && onlyFutureContextMissing
            ? null : stage2StateDiagnostic;
        const stage2Blockers = unique([...blockers,
            ...(restReviews.length ? ['REST_CLASSIFICATION_REVIEW_REQUIRED'] : []),
            ...(preparationDiagnostic && preparationDiagnostic !== 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'
                ? [preparationDiagnostic] : [])]);
        const realDiagnostics = [...(workflow.blocking_details || []),
            ...restReviews.map(item => diagnostic(item.reason_code, [item.date])),
            ...(restReviews.length ? [diagnostic('REST_CLASSIFICATION_REVIEW_REQUIRED',
                restReviews.map(item => item.date))] : []),
            ...stage2Blockers.filter(code => !(workflow.blocking_reasons || []).includes(code) &&
                code !== 'REST_CLASSIFICATION_REVIEW_REQUIRED').map(code => diagnostic(code))];
        const restEvidence = assessWeeklyRestEvidence({ rows, effectiveProfile,
            effectiveProfilesByDate, actionableDates: [...actionable], companySettings, workflow });
        const humanRestDates = residual.map(row => dateKeyUtc(row.hmeromhnia))
            .filter(date => restEvidence.candidate_dates.includes(date));
        const workedRestDates = restEvidence.missing_count > 0
            ? (workflow.worked_declared_repo_days || []).filter(date => actionable.has(date)) : [];
        const automaticPending = stage1Complete && !stage2Blockers.length ? automaticItems : [];
        const stage2Dates = unique([...realDiagnostics.flatMap(item => item.dates || []),
            ...humanRestDates, ...workedRestDates, ...automaticPending.map(item => item.date)]).sort();
        const stage2Reasons = unique([...stage2Blockers,
            ...(humanRestDates.length ? [restEvidence.reason] : []),
            ...(workedRestDates.length ? ['WORKED_DECLARED_REPO_DAYS_REQUIRE_HR_CLASSIFICATION'] : []),
            ...(automaticPending.length ? ['STAGE2_AUTOMATIC_CONFIRMATION_REQUIRED'] : [])]);
        const stage2Status = stage2Blockers.length ? 'BLOCKED'
            : stage2Reasons.length ? 'OPEN' : 'COMPLETED';
        const stage2Resolution = stage2Blockers.length ? 'BLOCKED'
            : humanRestDates.length || workedRestDates.length ? 'HUMAN_DECISION_REQUIRED'
                : automaticPending.length ? 'AUTOMATIC_CONFIRMATION_REQUIRED' : 'NOT_APPLICABLE';
        Object.assign(stages.stage2, {
            business_status: stage2Status, presentation_status: stage2Status,
            pending_count: stage2Reasons.length ? Math.max(1, stage2Dates.length) : 0,
            pending_dates: stage2Dates, pending_reasons: stage2Reasons, blockers: stage2Blockers,
            diagnostics: [...realDiagnostics, ...stage2Reasons.filter(code => !stage2Blockers.includes(code))
                .map(code => diagnostic(code, stage2Dates))],
            automatic_materialization_count: automaticPending.length,
            rest_evidence: restEvidence,
            ...(humanRestDates.length && !stage2Blockers.length ? { resolution_route: 'STAGE3_HUMAN_DECISION' } : {})
        });
        const stage2Fingerprint = buildStage2ResolutionFingerprint({ status: stage2Status,
            resolution: stage2Resolution, resolved_dates: automaticItems.map(item => item.date),
            reasons: stage2Reasons, rest_evidence: restEvidence });
        const residualDates = residual.map(row => dateKeyUtc(row.hmeromhnia));
        const stage3Status = stage2Blockers.length ? 'BLOCKED' : residual.length ? 'OPEN' : 'COMPLETED';
        Object.assign(stages.stage3, {
            business_status: stage3Status, presentation_status: stage3Status,
            pending_count: stage2Blockers.length ? Math.max(1, residual.length) : residual.length,
            pending_reasons: unique([...stage2Blockers,
                ...(residual.length ? ['REMAINING_POSSIBLE_LEAVE_REVIEW_REQUIRED'] : [])]),
            blockers: stage2Blockers, diagnostics: realDiagnostics,
            pending_dates: residualDates, remaining_possible_leave_count: residual.length,
            stage2_automatic_resolution_items: automaticItems,
            stage2_automatic_resolved_dates: automaticItems.map(item => item.date),
            stage2_resolved_dates: [], stage2_fingerprint: stage2Fingerprint,
            stage2_status: stage2Status, stage2_resolution: stage2Resolution,
            pending_items: residual.map(row => {
                const date = dateKeyUtc(row.hmeromhnia);
                const dailyProfile = effectiveProfilesByDate[date] || effectiveProfile;
                const input = { scope, row, dailyProfile, isResidual: true, normalStage3Evidence,
                    stage2: { fingerprint: stage2Fingerprint, status: stage2Status, resolution: stage2Resolution,
                        resolved_dates: automaticItems.map(item => item.date) },
                    upstream: { stage1_attestation_scope: stages.stage1.attestation_scope,
                        stage1_period_start: periodSlice?.period_start || '',
                        stage1_period_end: periodSlice?.period_end || '',
                        stage1_context_fingerprint: stages.stage1.current_context_fingerprint,
                        stage1_current_fingerprint: stages.stage1.current_completion_fingerprint,
                        stage1_completion_fingerprint: periodSlice ? persistedSlice?.completion_fingerprint || ''
                            : persistedStage1State?.completion_fingerprint || '',
                        stage1_effective_fingerprint: periodSlice
                            ? persistedSlice?.effective_fingerprint || persistedSlice?.completion_fingerprint || ''
                            : persistedStage1State?.effective_fingerprint || persistedStage1State?.completion_fingerprint || '',
                        stage1_version: Number(periodSlice ? persistedSlice?.version || 0
                            : persistedStage1State?.version || 0),
                        stage2_fingerprint: stage2Fingerprint, stage2_version: Number(persistedStage2State?.version || 0) } };
                return { row_id: String(row._id), date, allowed_classifications: ['LEAVE', 'SICKNESS', 'ABSENCE'],
                    input_fingerprint: buildStage3InputFingerprint(input).fingerprint,
                    expected_stage3_version: Number(persistedStage3State?.version || 0) };
            }) });
        const activeStage = [stages.stage1, stages.stage2, stages.stage3].find(stage => stage.pending_count > 0);
        return { read_only: true, scope, employment_date_scope: employmentDateScope,
            stages, current_stage: activeStage?.stage || null,
            requires_hr_action: Boolean(activeStage), total_pending_count: activeStage?.pending_count || 0,
            weekly_rest_candidate_presentation: { recognized_count: restEvidence.recognized_count,
                dates: restEvidence.confirmable_dates },
            weekly_analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL,
            history_pending: true, all_results_documented: false,
            stage1_no_classification_preview_items: [] };
    }
    const fingerprintRows = rows.map((row) => ({ ...row,
        ...Object.fromEntries(['kathgoria_ergasias', 'kathgoria_ergasias_apologistika',
            'repo_apologistika'].filter(field => Object.prototype.hasOwnProperty.call(
            row || {}, `${field}_original`)).map(field => [field, row[`${field}_original`]]))
    }));
    const fingerprint = buildStage1Fingerprint(fingerprintRows, { companySettings }).fingerprint;
    const boundary = deriveDeferredWeekScope({ scope, periodScope, employmentDateScope });
    if (isDeferredWeekPending({ boundary })) {
        const workflow = resolveWeeklyHrWorkflow({ weekRows: rows, effectiveProfile,
            effectiveProfilesByDate, scope, period_scope: periodScope || employmentDateScope,
            employment_date_scope: employmentDateScope,
            expected_date_keys: employmentDateScope?.employment_owned_dates || null,
            companySettings,
            actionable_date_keys: boundary.current_period_writable_dates });
        const slice = { period_start: boundary.period_start, period_end: boundary.period_end,
            actionable_dates: boundary.current_period_writable_dates,
            context_only_dates: [...boundary.previous_period_context_dates, ...boundary.next_period_context_dates] };
        const persistedSlice = findStage1PeriodSlice(persistedStage1State,
            boundary.period_start, boundary.period_end);
        const fingerprints = buildStage1PeriodSliceFingerprints({
            weekRows: fingerprintRows,
            slice,
            companySettings, persisted_slice: persistedSlice
        });
        const persistedStatus = persistedSlice ? resolveStage1PeriodSliceStatus({
            current_context_fingerprint: fingerprints.context_fingerprint,
            current_completion_fingerprint: fingerprints.completion_fingerprint,
            persisted_slice: persistedSlice }) : resolveStage1Status({
            current_fingerprint: fingerprint, persisted_stage1_state: persistedStage1State });
        // Keep known calculation-configuration failures; repo classification itself is deferred.
        const diagnostics = normalV2 ? {} : analyzeWeeklySixthSeventhDay({ weekRows: rows, effectiveProfile,
            effectiveProfilesByDate, companySettings,
            expectedDateKeys: employmentDateScope?.employment_owned_dates || null,
            actionableDateKeys: boundary.current_period_writable_dates,
            companyKod: scope.company_kod || rows[0]?.company_kod || '', companyPolicyRules });
        const configurationBlockers = (diagnostics.reasons || []).filter(reason =>
            ['MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE',
                'ZERO_SIXTH_DAY_PREMIUM_RATE_WITHOUT_EXEMPTION'].includes(reason));
        const stage3NeedsFullWeek = stage3DecisionsRequireFullWeek({
            state: persistedStage3State, audits: stage3DecisionAudits, rows: fingerprintRows, slice
        });
        const blockers = unique([...(workflow.blocking_reasons || []), ...configurationBlockers,
            ...(persistedStage2DecisionState || stage3NeedsFullWeek
                ? ['EXISTING_WEEKLY_DECISION_REQUIRES_FULL_WEEK_VALIDATION'] : [])]);
        // A new read evaluates today's evidence. An obsolete attestation remains
        // metadata, not a concurrent-write conflict or a new business blocker.
        const hasBlocker = blockers.length > 0;
        const stages = Object.fromEntries(['stage1', 'stage2', 'stage3', 'stage4'].map((key, index) => {
            const activeBlocker = (index === 0 || index === 3) && hasBlocker;
            const stage2Diagnostics = index === 1 && stage2StateDiagnostic
                ? [stage2StateDiagnostic] : [];
            return [key, stageResult(`STAGE${index + 1}`, {
                business_status: index === 0 && !activeBlocker && persistedStatus === 'COMPLETED'
                    ? BUSINESS_STATUS.COMPLETED : activeBlocker ? BUSINESS_STATUS.BLOCKED
                    : DEFERRED_WEEK_STATUS,
                presentation_status: index === 0 && !activeBlocker && persistedStatus === 'COMPLETED'
                    ? 'COMPLETED' : activeBlocker ? 'BLOCKED' : DEFERRED_WEEK_STATUS,
                enabled: activeBlocker && index === 0, open_by_default: activeBlocker && index === 0,
                pending_count: activeBlocker ? Math.max(1, blockers.length) : 0,
                pending_reasons: activeBlocker ? blockers : stage2Diagnostics,
                blockers: activeBlocker ? blockers : stage2Diagnostics,
                diagnostics: Object.freeze(activeBlocker ? [
                    ...(workflow.blocking_details || []),
                    ...blockers.filter(code => !(workflow.blocking_reasons || []).includes(code))
                        .map(code => diagnostic(code))
                ] : stage2Diagnostics.map(code => diagnostic(code))),
                persisted_status: index === 0 ? persistedStatus : 'OPEN',
                ...(index === 0 ? { attestation_scope: 'PERIOD_SLICE', period_slice: slice,
                    current_fingerprint: fingerprint,
                    current_context_fingerprint: fingerprints.context_fingerprint,
                    current_completion_fingerprint: fingerprints.completion_fingerprint } : {}),
                deferred_action_required: true, final_weekly_analysis_available: false
            })];
        }));
        return Object.freeze({ projection_version: 'weekly-hr-derived-lifecycle:v1', read_only: true,
            persisted_stage1_status: persistedStatus,
            stage1_persistence_state: persistedStage1State ? 'PRESENT' : 'NO_STATE',
            current_stage: hasBlocker ? 'STAGE1' : null,
            total_pending_count: hasBlocker ? Math.max(1, blockers.length) : 0,
            requires_hr_action: hasBlocker,
            deferred_week: boundary, deferred_action_required: true,
            deferred_possible_leave_dates: workflow.deferred_possible_leave_dates || [],
            employment_date_scope: employmentDateScope,
            stage1_no_classification_preview_items: Object.freeze([]), stages: Object.freeze(stages) });
    }
    const periodSlice = periodScope ? deriveStage1PeriodSlice({ weekRows: rows,
        week_start: scope.week_start, week_end: scope.week_end,
        period_start: periodScope.period_start, period_end: periodScope.period_end,
        employment_date_scope: employmentDateScope }) : null;
    const persistedSlice = periodSlice ? findStage1PeriodSlice(persistedStage1State,
        periodSlice.period_start, periodSlice.period_end) : null;
    const sliceFingerprints = periodSlice
        ? buildStage1PeriodSliceFingerprints({
            weekRows: fingerprintRows,
            slice: periodSlice,
            companySettings, persisted_slice: persistedSlice
        }) : null;
    const persistedStatus = periodSlice ? resolveStage1PeriodSliceStatus({
        current_context_fingerprint: sliceFingerprints.context_fingerprint,
        current_completion_fingerprint: sliceFingerprints.completion_fingerprint,
        persisted_slice: persistedSlice
    }) : resolveStage1Status({ current_fingerprint: fingerprint,
        persisted_stage1_state: persistedStage1State });
    const persistenceState = persistedStage1State ? 'PRESENT' : 'NO_STATE';
    if (isSingleDayEmploymentWithoutReviewableActivity(rows, employmentDateScope)) {
        const stages = Object.freeze(Object.fromEntries(['stage1', 'stage2', 'stage3', 'stage4']
            .map((key, index) => [key, stageResult(`STAGE${index + 1}`)])));
        return Object.freeze({ projection_version: 'weekly-hr-derived-lifecycle:v1',
            read_only: true, persisted_stage1_status: BUSINESS_STATUS.COMPLETED,
            stage1_persistence_state: persistenceState, current_stage: null,
            total_pending_count: 0, requires_hr_action: false,
            employment_date_scope: employmentDateScope,
            stage1_no_classification_preview_items: Object.freeze([]), stages });
    }
    const decisions = deriveStoredStage1Decisions(rows);
    const actionableDateSet = periodSlice ? new Set(periodSlice.actionable_dates)
        : Array.isArray(employmentDateScope?.authoritative_date_set)
            ? new Set(employmentDateScope.authoritative_date_set) : null;
    const expectedDateKeys = employmentDateScope?.employment_owned_dates || null;
    const fullNaturalWeek = employmentDateScope?.is_full_natural_week !== false;
    const stage1Workflow = resolveWeeklyHrWorkflow({
        weekRows: rows,
        effectiveProfile,
        effectiveProfilesByDate,
        leave_classification_completed: false,
        expected_date_keys: expectedDateKeys,
        actionable_date_keys: actionableDateSet ? [...actionableDateSet] : null,
        companySettings
    });
    const stage1PendingDates = possibleLeaveDates(rows)
        .filter((date) => !actionableDateSet || actionableDateSet.has(date));
    const stage1Blockers = unique(stage1Workflow.blocking_reasons || []);
    // Preserve the stored attestation and its fingerprint for write fences,
    // while deriving actionable status from freshly loaded daily evidence.
    const stage1BusinessStatus = persistedStatus === BUSINESS_STATUS.COMPLETED
        ? BUSINESS_STATUS.COMPLETED
        : stage1Blockers.length
            ? BUSINESS_STATUS.BLOCKED
            : stage1PendingDates.length
                ? BUSINESS_STATUS.OPEN
                : BUSINESS_STATUS.COMPLETED;
    const activeStage1PendingDates = [BUSINESS_STATUS.OPEN, BUSINESS_STATUS.BLOCKED]
        .includes(stage1BusinessStatus)
        ? stage1PendingDates : [];
    const stage1 = stageResult('STAGE1', {
        business_status: stage1BusinessStatus,
        persisted_status: persistedStatus,
        persistence_state: persistenceState,
        current_fingerprint: fingerprint,
        current_context_fingerprint: periodSlice ? sliceFingerprints.context_fingerprint : fingerprint,
        current_completion_fingerprint: periodSlice
            ? sliceFingerprints.completion_fingerprint : fingerprint,
        attestation_scope: periodSlice ? 'PERIOD_SLICE' : 'WEEKLY',
        period_slice: periodSlice ? Object.freeze({ ...periodSlice,
            persisted_status: persistedSlice?.status || 'OPEN',
            completion_fingerprint: persistedSlice?.completion_fingerprint || '',
            effective_fingerprint: persistedSlice?.effective_fingerprint || '',
            version: Number(persistedSlice?.version || 0) }) : null,
        pending_count: activeStage1PendingDates.length,
        pending_dates: Object.freeze(activeStage1PendingDates),
        reviewed_possible_leave_dates: persistedStatus === BUSINESS_STATUS.COMPLETED
            ? Object.freeze(stage1PendingDates) : Object.freeze([]),
        pending_reasons: Object.freeze(unique([
            ...(activeStage1PendingDates.length
                ? ['POSSIBLE_LEAVE_REQUIRES_HR_CLASSIFICATION'] : []),
            ...stage1Blockers
        ])),
        blockers: Object.freeze(stage1Blockers),
        diagnostics: Object.freeze(stage1Workflow.blocking_details || [])
    });

    const stage1ResolvedRows = resolverRowsFromStoredDecisions(rows, decisions);
    const afterStage1 = resolveWeeklyHrWorkflow({
        weekRows: stage1ResolvedRows,
        effectiveProfile,
        effectiveProfilesByDate,
        leave_classification_completed: true,
        expected_date_keys: expectedDateKeys,
        actionable_date_keys: actionableDateSet ? [...actionableDateSet] : null,
        companySettings,
        ...decisions
    });
    const repoTransfer = fullNaturalWeek ? analyzeWeeklyRepoTransferForEmploymentContract({
        weekRows: rows,
        employmentProfile: effectiveProfile
    }) : Object.freeze({ eligibility_status: 'NOT_APPLICABLE',
        reasons: Object.freeze(['PARTIAL_EMPLOYMENT_SLICE_WEEKLY_REPO_TRANSFER_NOT_APPLICABLE']),
        source: null, target: null, semantic_proposal: null });
    const workflowRequestedStage2 =
        afterStage1.next_required_hr_stage === NEXT_STAGE.REPO_RESOLUTION;
    const stage2Actionability = resolveStage2Actionability(repoTransfer);
    const rawStage2CandidateDates = stage2Actionability.actionable ? unique([
        repoTransfer.source?.hmeromhnia,
        repoTransfer.target?.hmeromhnia
    ]).sort() : [];
    const stage2CandidateDates = rawStage2CandidateDates.filter((date) =>
        !actionableDateSet || actionableDateSet.has(date));
    const stage2ActionableForScope = stage2Actionability.actionable &&
        (!actionableDateSet || stage2CandidateDates.length > 0);
    const currentStage2Proposal = stage2ProposalForScope(
        persistedStage2DecisionState, scope);
    const currentStage2Decision = stage2DecisionForProposal(
        persistedStage2DecisionState, currentStage2Proposal);
    const appliedStage2Decision = currentStage2Decision &&
        persistedStage2DecisionState?.current_decision_execution?.execution_status === 'APPLIED';
    const rejectedStage2Decision = currentStage2Decision?.decision_code ===
        'REJECT_PROPOSAL';
    const approvedPendingApply = currentStage2Decision?.decision_code ===
        'APPROVE_PROPOSAL' && !appliedStage2Decision;
    const stage2ResolvedByDecision = Boolean(appliedStage2Decision || rejectedStage2Decision);
    const repoReasons = unique(repoTransfer.reasons || []);
    const stage2Diagnostics = stage2StateDiagnostic ? [stage2StateDiagnostic] : [];
    // Candidate exclusions and repo deficits block only an otherwise actionable
    // transfer. A preparation diagnostic independently keeps Stage 2 fail-closed.
    const stage2Blockers = unique([
        ...(stage2ActionableForScope && repoTransfer.eligibility_status === 'INVALID_INPUT'
            ? repoReasons : []),
        ...stage2Diagnostics
    ]);
    const stage2PendingCount = stage2Diagnostics.length ||
        (stage2ActionableForScope && !stage2ResolvedByDecision) ? 1 : 0;
    const sourceRow = rows.find((row) => dateKeyUtc(row.hmeromhnia) ===
        dateKeyUtc(repoTransfer.source?.hmeromhnia));
    const targetRow = rows.find((row) => dateKeyUtc(row.hmeromhnia) ===
        dateKeyUtc(repoTransfer.target?.hmeromhnia));
    const stage2DecisionState = appliedStage2Decision ? 'APPLIED'
        : rejectedStage2Decision ? 'REJECTED'
            : approvedPendingApply ? 'APPROVED_PENDING_APPLY' : 'NONE';
    const stage2PendingItems = stage2PendingCount && sourceRow && targetRow
        ? [Object.freeze({
            employee_kodikos: String(scope.employee_kodikos || rows[0]?.kodikos || ''),
            week_start: dateKeyUtc(scope.week_start || repoTransfer.week?.start_date),
            week_end: dateKeyUtc(scope.week_end || repoTransfer.week?.end_date),
            reason_code: 'REPO_TRANSFER_DECISION_REQUIRED',
            reasons: Object.freeze(['REPO_TRANSFER_DECISION_REQUIRED', ...repoReasons,
                ...stage2Diagnostics]),
            source: dailyStage2Item(sourceRow, repoTransfer.source?.current_category, normalV2),
            target: dailyStage2Item(targetRow, repoTransfer.target?.current_category, normalV2),
            proposal: Object.freeze({
                source_new_classification: String(currentStage2Proposal?.source
                    ?.proposed_classification || repoTransfer.source?.semantic_target_category || ''),
                target_new_classification: String(currentStage2Proposal?.target
                    ?.proposed_classification || repoTransfer.target?.semantic_target_category || '')
            }),
            decision_state: stage2DecisionState,
            can_apply: persistedStage2DecisionState?.can_apply === true,
            apply_state: String(persistedStage2DecisionState?.apply_state || 'NOT_APPROVED'),
            decision_id: String(currentStage2Decision?.id || ''),
            proposal_id: String(currentStage2Proposal?.command?.proposal_id || ''),
            decision_command: currentStage2Proposal?.command
                ? Object.freeze({ ...currentStage2Proposal.command }) : null,
            canonical_source: currentStage2Proposal?.source
                ? Object.freeze({ ...currentStage2Proposal.source,
                    proposed_values: Object.freeze({
                        ...(currentStage2Proposal.source.proposed_values || {})
                    }) }) : null,
            canonical_target: currentStage2Proposal?.target
                ? Object.freeze({ ...currentStage2Proposal.target,
                    proposed_values: Object.freeze({
                        ...(currentStage2Proposal.target.proposed_values || {})
                    }) }) : null
        })] : [];
    const stage2 = stageResult('STAGE2', {
        business_status: stage2Blockers.length
            ? BUSINESS_STATUS.BLOCKED
            : stage2ActionableForScope && !stage2ResolvedByDecision
                ? BUSINESS_STATUS.OPEN : BUSINESS_STATUS.COMPLETED,
        pending_count: stage2PendingCount,
        pending_dates: Object.freeze(stage2PendingCount ? stage2CandidateDates : []),
        pending_items: Object.freeze(stage2PendingItems),
        pending_reasons: Object.freeze(stage2PendingCount ? unique([
            ...(stage2ActionableForScope ? ['REPO_TRANSFER_DECISION_REQUIRED',
                ...repoReasons] : []),
            ...stage2Diagnostics
        ]) : []),
        blockers: Object.freeze(stage2Blockers),
        diagnostics: Object.freeze(unique([...stage2Blockers,
            ...(stage2PendingCount ? repoReasons : [])]).map(code => diagnostic(code,
            code.startsWith('SOURCE_') ? [repoTransfer.source?.hmeromhnia]
                : code.startsWith('TARGET_') ? [repoTransfer.target?.hmeromhnia]
                    : stage2CandidateDates))),
        stage2_applicability: stage2ActionableForScope
            ? 'ACTIONABLE' : 'NOT_APPLICABLE',
        workflow_requested_stage2: workflowRequestedStage2,
        has_transferable_pair: stage2Actionability.has_transferable_pair,
        has_bounded_selection: stage2Actionability.has_bounded_selection,
        repo_transfer_status: repoTransfer.eligibility_status,
        repo_transfer_reasons: Object.freeze([...(repoTransfer.reasons || [])]),
        unresolved_repo_count: afterStage1.unresolved_repo_count,
        decision_state: stage2DecisionState,
        can_apply: persistedStage2DecisionState?.can_apply === true,
        apply_state: String(persistedStage2DecisionState?.apply_state || 'NOT_APPROVED')
    });

    const stage2ResolvedDates = unique((afterStage1.possible_leave_days || []).filter((date) =>
        !(afterStage1.remaining_possible_leave_days || []).includes(date) &&
        !(afterStage1.confirmed_leave_days || []).includes(date) &&
        !(afterStage1.confirmed_sickness_days || []).includes(date) &&
        !(afterStage1.confirmed_absence_days || []).includes(date)));
    const reviewedWithoutPositiveClassification = persistedStatus === BUSINESS_STATUS.COMPLETED;
    const fullTimeResolvedDates = reviewedWithoutPositiveClassification
        ? resolveSafeFullTimeRestDates({ rows,
            candidateDates: afterStage1.remaining_possible_leave_days || [],
            effectiveProfile, effectiveProfilesByDate }) : [];
    const nonFullResolvedDates = reviewedWithoutPositiveClassification
        ? resolveSafeNonFullNonWorkDates({ rows,
            candidateDates: afterStage1.remaining_possible_leave_days || [],
            effectiveProfile, effectiveProfilesByDate }) : [];
    const rejectedTargetDate = rejectedStage2Decision
        ? dateKeyUtc(repoTransfer.target?.hmeromhnia) : null;
    const stage2AutomaticResolvedDates = unique([
        ...stage2ResolvedDates,
        ...fullTimeResolvedDates,
        ...nonFullResolvedDates
    ]).filter((date) => date !== rejectedTargetDate &&
        (!actionableDateSet || actionableDateSet.has(date))).sort();
    const stage2AutomaticResolutionItems = stage2AutomaticResolvedDates.map((date) =>
        Object.freeze({ date,
            classification: nonFullResolvedDates.includes(date) ? 'NON_WORK' : 'REST_REPO',
            reason: nonFullResolvedDates.includes(date)
                ? 'STAGE1_REVIEWED_NON_FULL_WITHOUT_ACTUAL_WORK'
                : 'DETERMINISTIC_STAGE2_REPO_RESOLUTION' }));
    const restEvidence = assessWeeklyRestEvidence({ rows,
        effectiveProfile, effectiveProfilesByDate, expectedDateKeys,
        actionableDates: actionableDateSet ? [...actionableDateSet] : null,
        companySettings, workflow: afterStage1 });
    const fullWeekRestEvidence = assessWeeklyRestEvidence({ rows,
        effectiveProfile, effectiveProfilesByDate, expectedDateKeys,
        companySettings, workflow: afterStage1 });
    const humanRestDecisionPending = restEvidence.candidate_dates.length > 0 &&
        !stage2ResolvedByDecision && stage2.business_status === BUSINESS_STATUS.COMPLETED;
    const stage2DecisionStatus = humanRestDecisionPending
        ? BUSINESS_STATUS.OPEN : stage2.business_status;
    const authoritativeWeeklyRestDates = unique(restEvidence.recognized_dates).sort();
    const unresolvedRepoCount = afterStage1.unresolved_repo_count;
    const weeklyRestAlreadySatisfied = Number.isInteger(unresolvedRepoCount) &&
        unresolvedRepoCount === 0 && authoritativeWeeklyRestDates.length > 0;
    const stage3Dates = resolveStage3ActionableDates({
        rawRemainingDates: unique([
            ...(afterStage1.remaining_possible_leave_days || []),
            rejectedTargetDate
        ]),
        stage2ResolvedDates: stage2AutomaticResolvedDates
    });
    const rawRemainingDates = stage3Dates.raw;
    const resolvedBeforeStage3Dates = stage3Dates.resolved_before_stage3;
    const remainingDates = stage3Dates.actionable
        .filter((date) => !actionableDateSet || actionableDateSet.has(date));
    const stage2Fingerprint = buildStage2ResolutionFingerprint({
        status: stage2DecisionStatus,
        resolution: stage2.stage2_applicability,
        resolved_dates: stage2AutomaticResolvedDates,
        reasons: stage2.repo_transfer_reasons, rest_evidence: restEvidence
    });
    const stage3Scope = { team: scope.team || rows[0]?.team,
        company_kod: scope.company_kod || rows[0]?.company_kod,
        ypokatasthma: scope.ypokatasthma || rows[0]?.ypokatasthma,
        employee_id: scope.employee_id || rows[0]?.employee_id,
        employee_kodikos: scope.employee_kodikos || rows[0]?.kodikos,
        week_start: scope.week_start || afterStage1.week_start,
        week_end: scope.week_end || afterStage1.week_end };
    const authoritativeDates = new Set(employmentDateScope?.authoritative_date_set || []);
    const contextOnlyDates = new Set(employmentDateScope?.context_only_dates || []);
    const stage3PendingItems = remainingDates.map((date) => {
        const row = rows.find((candidate) => dateKeyUtc(candidate?.hmeromhnia) === date) || {};
        const semantic = resolveNoWorkDaySemanticForDate({ date,
            effectiveProfilesByDate, effectiveProfile });
        const dailyProfile = semantic.workTerms;
        const actualFacts = resolveDailyActualWorkFacts(row);
        const employmentType = normalizeEmploymentType(
            dailyProfile?.kathestos_apasxolhshs ?? dailyProfile?.typos_apasxolhshs
        );
        const context = { scope: stage3Scope, row, dailyProfile, actualFacts, normalStage3Evidence,
            isResidual: true, remaining_dates: remainingDates,
            stage2: { fingerprint: stage2Fingerprint, status: stage2DecisionStatus,
                resolution: stage2.stage2_applicability,
                resolved_dates: stage3FingerprintResolvedDates({
                    stage2_automatic_resolved_dates: stage2AutomaticResolvedDates }) },
            upstream: { stage1_attestation_scope: periodSlice ? 'PERIOD_SLICE' : 'WEEKLY',
                stage1_period_start: periodSlice?.period_start || '',
                stage1_period_end: periodSlice?.period_end || '',
                stage1_current_fingerprint: periodSlice
                    ? sliceFingerprints.completion_fingerprint : fingerprint,
                stage1_context_fingerprint: periodSlice
                    ? sliceFingerprints.context_fingerprint : fingerprint,
                stage1_completion_fingerprint: String(periodSlice
                    ? persistedSlice?.completion_fingerprint || ''
                    : persistedStage1State?.completion_fingerprint || ''),
                stage1_effective_fingerprint: String(periodSlice
                    ? persistedSlice?.effective_fingerprint || persistedSlice?.completion_fingerprint || ''
                    : persistedStage1State?.effective_fingerprint ||
                        persistedStage1State?.completion_fingerprint || ''),
                stage1_version: Number(periodSlice
                    ? persistedSlice?.version || 0 : persistedStage1State?.version || 0),
                stage2_fingerprint: stage2Fingerprint,
                stage2_version: Number(persistedStage2State?.version || 0) } };
        return Object.freeze({ row_id: String(row?._id || ''), date,
            employment_type: employmentType,
            employment_label: employmentType === '0' ? 'Πλήρης' : employmentType === '1'
                ? 'Μερική' : employmentType === '2' ? 'Εκ περιτροπής / Μερική' : 'Άγνωστο',
            declared_hours: Number(actualFacts.declaredWorkHours || 0),
            declared_intervals: Object.freeze([1, 2, 3].map((index) => ({
                start: String(row?.[`apo_ora_0${index}`] || ''),
                end: String(row?.[`eos_ora_0${index}`] || '')
            })).filter((interval) => interval.start || interval.end)),
            actual_work_hours: Number(actualFacts.actualWorkHours || 0),
            actual_work_status: actualFacts.cardVerificationStatus,
            presentation_facts: Object.freeze({
                declared_work_present: Number(actualFacts.declaredWorkHours || 0) > 0,
                declared_hours: Number(actualFacts.declaredWorkHours || 0),
                actual_work_hours: Number(actualFacts.actualWorkHours || 0),
                actual_work_missing: Number(actualFacts.actualWorkHours || 0) === 0,
                weekly_rest_already_satisfied: weeklyRestAlreadySatisfied,
                weekly_rest_satisfied_by_dates: Object.freeze(
                    weeklyRestAlreadySatisfied ? authoritativeWeeklyRestDates : []),
                current_period_writable: authoritativeDates.has(date),
                context_only: contextOnlyDates.has(date),
                weekly_rest_required_count: restEvidence.required_count,
                weekly_rest_recognized_count: restEvidence.recognized_count,
                weekly_rest_missing_count: restEvidence.missing_count,
                weekly_rest_candidate_dates: Object.freeze(restEvidence.candidate_dates),
                weekly_rest_decision_reason: restEvidence.reason,
                final_human_decision_required: true
            }),
            allowed_classifications: Object.freeze(
                semantic.classification === 'REST_REPO'
                ? ['LEAVE', 'SICKNESS', 'ABSENCE',
                    ...(restEvidence.confirmable_dates.includes(date) && date !== rejectedTargetDate ? ['REST_REPO'] : [])]
                : semantic.classification === 'NON_WORK'
                    ? ['LEAVE', 'SICKNESS', 'ABSENCE', 'NON_WORK'] : []),
            input_fingerprint: buildStage3InputFingerprint(context).fingerprint,
            expected_stage3_version: Number(persistedStage3State?.version || 0),
            stage2_fingerprint: stage2Fingerprint
        });
    });
    const unknownRegimeDates = stage3PendingItems.filter((item) =>
        !item.allowed_classifications.length).map((item) => item.date);
    const stage3 = stageResult('STAGE3', {
        business_status: unknownRegimeDates.length ? BUSINESS_STATUS.BLOCKED
            : remainingDates.length ? BUSINESS_STATUS.OPEN : BUSINESS_STATUS.COMPLETED,
        pending_count: remainingDates.length,
        remaining_possible_leave_count: remainingDates.length,
        raw_remaining_possible_leave_count: rawRemainingDates.length,
        raw_remaining_possible_leave_dates: Object.freeze(rawRemainingDates),
        resolved_before_stage3_dates: Object.freeze(resolvedBeforeStage3Dates),
        pending_dates: Object.freeze(remainingDates),
        pending_items: Object.freeze(stage3PendingItems),
        stage2_fingerprint: stage2Fingerprint,
        stage2_resolved_dates: Object.freeze(stage2AutomaticResolvedDates),
        stage2_repo_resolved_dates: Object.freeze(stage2ResolvedDates),
        stage2_automatic_resolved_dates: Object.freeze(stage2AutomaticResolvedDates),
        stage2_automatic_resolution_items: Object.freeze(stage2AutomaticResolutionItems),
        stage2_non_full_non_work_dates: Object.freeze(nonFullResolvedDates),
        stage2_status: stage2DecisionStatus,
        stage2_resolution: stage2.stage2_applicability,
        pending_reasons: Object.freeze(unknownRegimeDates.length
            ? ['DAILY_EMPLOYMENT_REGIME_UNKNOWN']
            : remainingDates.length ? ['REMAINING_POSSIBLE_LEAVE_REVIEW_REQUIRED'] : []),
        blockers: Object.freeze(unknownRegimeDates.length
            ? ['DAILY_EMPLOYMENT_REGIME_UNKNOWN'] : []),
        diagnostics: Object.freeze(unknownRegimeDates.map(date =>
            diagnostic('DAILY_EMPLOYMENT_REGIME_UNKNOWN', [date])))
    });

    // Only an applicable recorded decision can replace the automatic result
    // with READY. Stale/conflicting resolutions can still add their blockers.
    const canonicalAnalysis = canonicalDecisionResolution?.applicability === 'APPLICABLE' ||
        canonicalDecisionResolution?.analysis?.status === 'NEEDS_HR_DECISION'
        ? canonicalDecisionResolution.analysis : null;
    const finalAnalysis = normalV2 ? {} : canonicalAnalysis || analyzeWeeklySixthSeventhDay({
        weekRows: rows,
        effectiveProfile,
        effectiveProfilesByDate,
        expectedDateKeys,
        actionableDateKeys: actionableDateSet ? [...actionableDateSet] : null,
        companyKod: scope.company_kod || rows[0]?.company_kod || '',
        companyPolicyRules,
        companySettings
    });
    const restReviewItems = rows.filter(row => !actionableDateSet ||
        actionableDateSet.has(dateKeyUtc(row.hmeromhnia))).map(resolveReviewRestState);
    const restPendingDates = restReviewItems.filter(item => item.status === 'REVIEW_REQUIRED')
        .map(item => item.date);
    const automaticPending = stage2AutomaticResolutionItems.length > 0 &&
        stage1.business_status === BUSINESS_STATUS.COMPLETED &&
        stage2.business_status === BUSINESS_STATUS.COMPLETED && !stage2.blockers.length;
    const reviewedStage2 = restPendingDates.length ? stageResult('STAGE2', { ...stage2,
        business_status: BUSINESS_STATUS.BLOCKED,
        pending_count: stage2.pending_count + restPendingDates.length,
        pending_dates: Object.freeze(unique([...stage2.pending_dates, ...restPendingDates])),
        blockers: Object.freeze(unique([...stage2.blockers, 'REST_CLASSIFICATION_REVIEW_REQUIRED'])),
        pending_reasons: Object.freeze(unique([...stage2.pending_reasons, 'REST_CLASSIFICATION_REVIEW_REQUIRED'])),
        diagnostics: Object.freeze([...stage2.diagnostics,
            diagnostic('REST_CLASSIFICATION_REVIEW_REQUIRED', restPendingDates),
            ...restReviewItems.filter(item => item.status === 'REVIEW_REQUIRED')
                .map(item => diagnostic(item.reason_code, [item.date]))])
    }) : automaticPending ? stageResult('STAGE2', { ...stage2,
        business_status: stage2.business_status === BUSINESS_STATUS.COMPLETED
            ? BUSINESS_STATUS.OPEN : stage2.business_status,
        automatic_materialization_count: stage2AutomaticResolutionItems.length,
        pending_count: stage2AutomaticResolutionItems.length,
        pending_dates: Object.freeze(stage2AutomaticResolutionItems.map(item => item.date)),
        pending_reasons: Object.freeze(unique([...stage2.pending_reasons,
            'STAGE2_AUTOMATIC_CONFIRMATION_REQUIRED']))
    }) : humanRestDecisionPending
        ? stageResult('STAGE2', { ...stage2, business_status: BUSINESS_STATUS.OPEN,
            resolution_route: 'STAGE3_HUMAN_DECISION', rest_evidence: Object.freeze(restEvidence),
            pending_count: restEvidence.candidate_dates.length,
            pending_dates: Object.freeze(restEvidence.candidate_dates),
            pending_reasons: Object.freeze([restEvidence.reason]),
            diagnostics: Object.freeze([diagnostic(restEvidence.reason,
                restEvidence.candidate_dates)]) }) : stage2;
    const finalBlockers = unique([
        ...(finalAnalysis.status === 'NEEDS_HR_DECISION' ? finalAnalysis.reasons || [] : []),
        ...(restPendingDates.length ? ['REST_CLASSIFICATION_REVIEW_REQUIRED'] : []),
        ...(automaticPending ? ['STAGE2_AUTOMATIC_CONFIRMATION_REQUIRED'] : [])
    ]);
    const stage4 = stageResult('STAGE4', {
        business_status: finalBlockers.length
            ? BUSINESS_STATUS.BLOCKED : BUSINESS_STATUS.COMPLETED,
        pending_count: finalBlockers.length,
        pending_reasons: Object.freeze(finalBlockers),
        blockers: Object.freeze(finalBlockers),
        diagnostics: Object.freeze(analysisDiagnostics(finalBlockers, finalAnalysis)),
        final_weekly_analysis_available: finalBlockers.length === 0,
        final_weekly_analysis: finalAnalysis
    });

    const stages = applySequentialPresentation({ stage1, stage2: reviewedStage2, stage3, stage4 });
    if (stages.stage1.business_status === BUSINESS_STATUS.COMPLETED &&
        reviewedStage2.resolution_route === 'STAGE3_HUMAN_DECISION') {
        stages.stage3 = Object.freeze({ ...stages.stage3, enabled: true,
            presentation_status: PRESENTATION_STATUS.ACTIVE });
    }
    const upstreamStagesCompleted = [stages.stage1, stages.stage2, stages.stage3]
        .every((stage) => stage.business_status === BUSINESS_STATUS.COMPLETED);
    stages.stage4 = Object.freeze({ ...stages.stage4,
        analysis_presentation_status: upstreamStagesCompleted
            ? WEEKLY_ANALYSIS_PRESENTATION_STATUS.ELIGIBLE_FOR_FINALIZATION
            : WEEKLY_ANALYSIS_PRESENTATION_STATUS.PROVISIONAL,
        upstream_stages_completed: upstreamStagesCompleted,
        diagnostic_pending_count: finalBlockers.length,
        pending_count: stages.stage4.presentation_status === PRESENTATION_STATUS.LOCKED
            ? 0 : stages.stage4.pending_count,
        final_weekly_analysis_available:
            stages.stage4.presentation_status !== PRESENTATION_STATUS.LOCKED &&
            finalBlockers.length === 0 });
    const activeStage = Object.values(stages).find((stage) => stage.open_by_default) || null;
    const totalPending = Number(activeStage?.pending_count || 0);
    const stage1NoClassificationPreviewItems = buildStage1NoClassificationPreviewItems({
        rows, possibleDates: stage1PendingDates, effectiveProfile, effectiveProfilesByDate,
        repoTransfer,
        stage2Actionability: rejectedStage2Decision
            ? { ...stage2Actionability, has_transferable_pair: false }
            : stage2Actionability,
        stage2ResolvedDates: rejectedStage2Decision
            ? stage2ResolvedDates.filter((date) => date !== rejectedTargetDate)
            : stage2ResolvedDates
    });
    return withWeeklyAnalysisPresentationStatus({
        projection_version: 'weekly-hr-derived-lifecycle:v1',
        read_only: true,
        persisted_stage1_status: persistedStatus,
        stage1_persistence_state: persistenceState,
        current_stage: activeStage?.stage || null,
        total_pending_count: totalPending,
        requires_hr_action: Boolean(activeStage),
        ...(boundary?.handoff_from_previous_period ? { deferred_week: boundary, deferred_action_required: true } : {}),
        employment_date_scope: employmentDateScope,
        rest_review_items: Object.freeze(restReviewItems),
        weekly_rest_candidate_presentation: Object.freeze({
            recognized_count: fullWeekRestEvidence.recognized_count,
            dates: Object.freeze(fullWeekRestEvidence.confirmable_dates)
        }),
        stage1_no_classification_preview_items: stage1NoClassificationPreviewItems,
        stages: Object.freeze(stages)
    });
}

function buildFinalizedWeeklyHrLifecyclePresentation(projection = {}) {
    if (projection.deferred_week?.status === DEFERRED_WEEK_STATUS) {
        // Frozen, reduced evidence cannot revalidate an old attestation. Keep
        // the existing fail-closed presentation for finalized deferred slices.
        if (projection.persisted_stage1_status !== BUSINESS_STATUS.STALE) return projection;
        const stages = { ...projection.stages };
        for (const key of ['stage1', 'stage4']) stages[key] = Object.freeze({ ...stages[key],
            business_status: BUSINESS_STATUS.STALE, presentation_status: PRESENTATION_STATUS.STALE,
            pending_count: Math.max(1, stages[key].pending_count || 0),
            enabled: key === 'stage1', open_by_default: key === 'stage1' });
        return Object.freeze({ ...projection, current_stage: 'STAGE1', requires_hr_action: true,
            total_pending_count: Math.max(1, projection.total_pending_count || 0), stages: Object.freeze(stages) });
    }
    const completedStages = Object.fromEntries(
        ['stage1', 'stage2', 'stage3', 'stage4'].map((key, index) => {
            const stage = projection?.stages?.[key] || {};
            return [key, Object.freeze({ ...stage, stage: `STAGE${index + 1}`,
                business_status: BUSINESS_STATUS.COMPLETED,
                presentation_status: PRESENTATION_STATUS.COMPLETED,
                persisted_status: BUSINESS_STATUS.COMPLETED,
                enabled: true, open_by_default: false,
                pending_count: 0, pending_dates: Object.freeze([]),
                pending_items: Object.freeze([]), pending_reasons: Object.freeze([]),
                blockers: Object.freeze([]), diagnostics: Object.freeze([]) })];
        })
    );
    completedStages.stage4 = Object.freeze({ ...completedStages.stage4,
        analysis_presentation_status: WEEKLY_ANALYSIS_PRESENTATION_STATUS.FINAL,
        upstream_stages_completed: true });
    return withWeeklyAnalysisPresentationStatus({ ...projection, finalized_authoritative: true,
        persisted_stage1_status: BUSINESS_STATUS.COMPLETED,
        current_stage: null, total_pending_count: 0, requires_hr_action: false,
        stage1_no_classification_preview_items: Object.freeze([]),
        stages: Object.freeze(completedStages) });
}

module.exports = {
    BUSINESS_STATUS,
    PRESENTATION_STATUS,
    WEEKLY_ANALYSIS_PRESENTATION_STATUS,
    resolveWeeklyAnalysisPresentationStatus,
    withWeeklyAnalysisPresentationStatus,
    applySequentialPresentation,
    stage3FingerprintResolvedDates,
    resolveStage3ActionableDates,
    resolveSafeNonFullNonWorkDates,
    buildStage1NoClassificationPreviewItems,
    isSingleDayEmploymentWithoutReviewableActivity,
    buildWeeklyHrLifecycleProjection,
    buildFinalizedWeeklyHrLifecyclePresentation
};
