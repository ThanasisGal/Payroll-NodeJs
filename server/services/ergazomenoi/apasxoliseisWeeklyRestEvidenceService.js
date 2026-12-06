'use strict';

const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { resolveWeeklyHrWorkflow } = require('./apasxoliseisWeeklyHrWorkflowResolverService');
const { resolveNoWorkDaySemanticForDate } = require('./apasxoliseisReviewEmploymentProfileService');
const { resolveDailyActualWorkFacts } = require('./apasxoliseisDailyActualWorkFactsService');
const { isPossibleLeave } = require('./apasxoliseisLeaveProvenanceService');
const { positiveClassification } = require('./apasxoliseisStage3FingerprintService');

// The review already labels declared work without any card evidence as possible
// leave. Recognize that read-only label without persisting a provenance marker.
function isReviewPossibleLeave(row = {}) {
    if (isPossibleLeave(row)) return true;
    if (String(row.noCardsDisplayStatus || row.no_cards_display_status || '').trim() !== 'ΑΔΕΙΑ' ||
        String(row.kathgoria_ergasias || '').trim() !== 'ΕΡΓ' || !(Number(row.ores_ergasias) > 0) ||
        String(row.kathgoria_ergasias_apologistika || '').trim() !== '' ||
        String(row.kathgoria_adeias_apologistika || '').trim() !== '' || positiveClassification(row) ||
        row.repo_apologistika === true || row.adeia === true || row.hr_declared_leave === true ||
        row.leave_provenance === 'HR_DECLARED_LEAVE' || row.argia === true || row.argia_apologistika === true ||
        String(row.kathgoria_adeias || '').trim() || row.astheneia === true) return false;
    return !(Number(row.cards_ores_ergasias) > 0) && ![1, 2, 3].some(number =>
        String(row[`cards_apo_ora_0${number}`] || '').trim() || String(row[`cards_eos_ora_0${number}`] || '').trim());
}

// Shared by lifecycle, preview and transactional human-decision validation.
// Uniqueness and a numeric deficit never attest that a particular date was rest.
function assessWeeklyRestEvidence({ rows = [], effectiveProfile = {},
    effectiveProfilesByDate = {}, expectedDateKeys = null, actionableDates = null,
    companySettings = {}, workflow = null } = {}) {
    const candidateRows = rows.map(row => !isPossibleLeave(row) && isReviewPossibleLeave(row)
        ? { ...row, kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' } : row);
    const weekly = workflow || resolveWeeklyHrWorkflow({ weekRows: candidateRows,
        effectiveProfile, effectiveProfilesByDate, expected_date_keys: expectedDateKeys,
        actionable_date_keys: actionableDates, companySettings,
        leave_classification_completed: true });
    const candidates = candidateRows.filter(row => {
        const date = dateKeyUtc(row.hmeromhnia);
        const facts = resolveDailyActualWorkFacts(row, { companySettings });
        return (!actionableDates || actionableDates.includes(date)) && isPossibleLeave(row) &&
            !positiveClassification(row) && row.repo_apologistika !== true &&
            (row.is_locked !== true || row.weekly_rest_reopened_after_undo === true) && row.manual_override !== true &&
            resolveNoWorkDaySemanticForDate({ date, effectiveProfile,
                effectiveProfilesByDate }).classification === 'REST_REPO' &&
            facts.countsAsActualWorkDay !== true && Number(facts.cardHours || 0) === 0 &&
            !(facts.completeCardPairNumbers || []).length &&
            !(facts.unresolvedCardPairNumbers || []).length && !(facts.reasons || []).length;
    }).map(row => dateKeyUtc(row.hmeromhnia)).sort();
    const missing = weekly.repo_deficit_before_resolution;
    const eligible = Number.isInteger(missing) && missing > 0 &&
        !(weekly.blocking_reasons || []).length && weekly.repo_transfer_allowed === true;
    return { required_count: weekly.expected_repo_count,
        recognized_dates: [...(weekly.resting_repo_days || [])],
        recognized_count: weekly.resting_repo_count,
        missing_count: missing, decision_allowed: eligible, candidate_dates: candidates,
        confirmable_dates: eligible ? candidates : [],
        reason: missing === null ? 'WEEKLY_REST_TERMS_REVIEW_REQUIRED'
            : missing === 0 ? 'WEEKLY_REST_ALREADY_SATISFIED'
            : candidates.length > missing && eligible ? 'AMBIGUOUS_WEEKLY_REST_DATES'
                : 'UNCONFIRMED_WEEKLY_REST_DATES' };
}

module.exports = { assessWeeklyRestEvidence, isReviewPossibleLeave };
