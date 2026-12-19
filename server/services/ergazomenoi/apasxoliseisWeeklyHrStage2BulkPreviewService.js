'use strict';

const crypto = require('crypto');
const { resolveReviewRestState } = require('./apasxoliseisReviewRestStateService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { stableStringify } = require('./apasxoliseisStage3FingerprintService');
const { AUTOMATIC_INSPECTION, inspectAutomaticMaterialization, stage1AttestationForStage2,
    fingerprint: scopeFingerprint } = require(
    './apasxoliseisWeeklyHrWorkflowStage2CompletionService'
);

const EXCEPTION_PAGE_SIZE = 50;

function text(value) { return String(value ?? '').trim(); }
function scopeIdentity(context = {}) {
    const scope = context.scope || {};
    return {
        employee_id: text(scope.employee_id),
        employee_kodikos: text(scope.employee_kodikos),
        week_start: dateKeyUtc(scope.week_start),
        week_end: dateKeyUtc(scope.week_end)
    };
}
function identityKey(identity = {}) {
    return `${identity.employee_id}|${identity.week_start}|${identity.week_end}`;
}
function exceptionSummary(context, code, message) {
    const stage = context.lifecycle?.stages?.stage2 || {};
    return { ...scopeIdentity(context), code: text(code) || 'STAGE2_MANUAL_REVIEW_REQUIRED',
        reasons: [...new Set([text(code), ...(stage.blockers || []),
            ...(stage.pending_reasons || [])].filter(Boolean))],
        diagnostics: stage.diagnostics || [],
        dates: [...new Set((stage.diagnostics || []).flatMap(item => item.dates || []))].sort(),
        message: text(message) || 'Η περίπτωση απαιτεί έλεγχο HR.' };
}
function preparedSafePair(context = {}) {
    const stage2 = context.lifecycle?.stages?.stage2 || {};
    const record = context.preparedStage2Record;
    const proposal = record?.current_proposal || {};
    const command = proposal.command || {};
    const fingerprint = text(record?.current_proposal_fingerprint);
    const exactPair = stage2.has_transferable_pair === true &&
        stage2.has_bounded_selection === true && Number(stage2.pending_count || 0) === 1 &&
        (stage2.pending_items || []).length === 1;
    const commandComplete = command.proposal_id && command.expected_source_id &&
        command.expected_target_id && command.expected_source_id !== command.expected_target_id &&
        command.expected_proposal_version && command.expected_choice_code;
    const guardsReady = record?.runtime_enabled === true && record?.index_ready === true &&
        context.period_writable === true;
    const unresolved = !record?.current_execution &&
        !['APPLIED', 'ALREADY_APPLIED'].includes(record?.apply_state);
    if (!exactPair || !commandComplete || !/^[a-f0-9]{64}$/.test(fingerprint) ||
        !guardsReady || !unresolved || (stage2.blockers || []).length) return null;
    return { command: { ...command }, proposal_fingerprint: fingerprint,
        decision_id: record?.current_decision?.decision_code === 'APPROVE_PROPOSAL'
            ? text(record.current_decision.id) : '',
        decision_required: record?.current_decision?.decision_code !== 'APPROVE_PROPOSAL' };
}

function canonicalPreviewScope(scope = {}) {
    return { team: text(scope.team), company_kod: text(scope.company_kod),
        ypokatasthma: text(scope.ypokatasthma),
        period_start: dateKeyUtc(scope.period_start), period_end: dateKeyUtc(scope.period_end) };
}

function reviewAction(context) {
    const { stage1, stage2, stage3 } = context.lifecycle.stages;
    if (stage1?.business_status !== 'COMPLETED' || stage2?.business_status !== 'OPEN') return {};
    const record = context.preparedStage2Record;
    const proposal = record?.current_proposal;
    const command = proposal?.command;
    const item = (stage2.pending_items || [])[0];
    if (context.period_writable && item?.source && item?.target && command?.proposal_id &&
        command.expected_source_id && command.expected_target_id &&
        command.expected_source_id !== command.expected_target_id &&
        command.expected_proposal_version && command.expected_choice_code &&
        dateKeyUtc(item.source.date) === dateKeyUtc(context.rows.find(row =>
            String(row._id) === String(command.expected_source_id))?.hmeromhnia) &&
        dateKeyUtc(item.target.date) === dateKeyUtc(context.rows.find(row =>
            String(row._id) === String(command.expected_target_id))?.hmeromhnia) &&
        !record.current_execution && record.current_decision?.decision_code !== 'REJECT_PROPOSAL') {
        return { transfer: { source: item.source, target: item.target, command,
            canonical_source: proposal.source, canonical_target: proposal.target,
            decision_id: record.current_decision?.id || '',
            approved: record.current_decision?.decision_code === 'APPROVE_PROPOSAL',
            approval_unverified: record.apply_state === 'STALE_DECISION',
            can_apply: record.can_apply === true, apply_state: record.apply_state,
            apply_context: record.apply_context } };
    }
    const dates = stage3?.pending_dates || [];
    if (stage2.resolution_route === 'STAGE3_HUMAN_DECISION' ||
        (!record && item?.target?.date && dates.includes(item.target.date))) {
        return { resolution_route: 'STAGE3_HUMAN_DECISION',
            dates: stage2.resolution_route ? stage2.pending_dates || dates : [item.target.date] };
    }
    return {};
}

function buildWeeklyHrStage2BulkPreview({ contexts = [], preview_scope = {}, exception_page = 1,
    exception_page_size = EXCEPTION_PAGE_SIZE } = {}) {
    if (!Array.isArray(contexts)) throw new TypeError('contexts must be an array.');
    const safe = []; const resolved = []; const exceptions = [];
    const transferCases = []; const stage3Referrals = [];
    const alreadyMaterialized = []; const noLongerApplicable = []; const technicalConflicts = [];
    let safePairCount = 0; let safeAutomaticCount = 0; let safeDayChangeCount = 0;
    let validDeclaredRestCount = 0;
    for (const context of contexts) {
        const identity = scopeIdentity(context);
        if (!identity.employee_id || !identity.week_start || !identity.week_end ||
            !context?.lifecycle || !Array.isArray(context?.rows)) {
            technicalConflicts.push(exceptionSummary(context,
                'STAGE2_AUTHORITATIVE_CONTEXT_MISSING'));
            continue;
        }
        validDeclaredRestCount += context.rows.filter(row =>
            resolveReviewRestState(row).status === 'VALID_DECLARED_REST').length;
        const diagnostic = context.stage2StateDiagnostic || context.lifecycle?.stages?.stage2
            ?.diagnostic || context.lifecycle?.stages?.stage2?.blockers?.[0];
        if (diagnostic) {
            const restReview = diagnostic === 'REST_CLASSIFICATION_REVIEW_REQUIRED' &&
                (context.lifecycle.stages.stage2.blockers || []).every(code =>
                    code === 'REST_CLASSIFICATION_REVIEW_REQUIRED');
            (restReview ? exceptions : technicalConflicts).push(exceptionSummary(context, diagnostic));
            continue;
        }
        const lifecycleStage2 = context.lifecycle?.stages?.stage2 || {};
        const action = reviewAction(context);
        if (action.transfer) transferCases.push({ ...identity, ypokatasthma: context.scope?.ypokatasthma, ...action });
        if (action.resolution_route) stage3Referrals.push({ ...identity, ...action });
        if (lifecycleStage2.resolution_route === 'STAGE3_HUMAN_DECISION') {
            exceptions.push({ ...exceptionSummary(context, lifecycleStage2.pending_reasons?.[0]),
                resolution_route: lifecycleStage2.resolution_route,
                rest_evidence: lifecycleStage2.rest_evidence });
            continue;
        }
        if (Number(lifecycleStage2.pending_count || 0) >
            Number(lifecycleStage2.automatic_materialization_count || 0) ||
            (lifecycleStage2.pending_items || []).length > 0) {
            const pair = preparedSafePair(context);
            if (pair) {
                safePairCount++;
                safeDayChangeCount += 2;
                safe.push({ ...identity, bulk_kind: 'SAFE_PAIR_TRANSFER',
                    scope_fingerprint: crypto.createHash('sha256').update(stableStringify({
                        contract: 'weekly-hr-stage2-safe-pair:v1', identity,
                        proposal_fingerprint: pair.proposal_fingerprint,
                        stage1_fingerprint: text(context.upstream?.stage1_current_fingerprint),
                        stage1_version: Number(context.workflowState?.stage1?.version || 0)
                    })).digest('hex'), pair });
            } else exceptions.push(exceptionSummary(context,
                lifecycleStage2.pending_reasons?.[0] || 'REPO_TRANSFER_DECISION_REQUIRED'));
            continue;
        }
        if (!(context.lifecycle?.stages?.stage3?.stage2_automatic_resolution_items || []).length) {
            noLongerApplicable.push(identity); resolved.push(identity); continue;
        }
        const inspection = inspectAutomaticMaterialization(context);
        if (inspection.status === AUTOMATIC_INSPECTION.NO_LONGER_APPLICABLE) {
            noLongerApplicable.push(identity); resolved.push(identity); continue;
        }
        if (inspection.status === AUTOMATIC_INSPECTION.ALREADY_MATERIALIZED) {
            alreadyMaterialized.push(identity); resolved.push(identity); continue;
        }
        if (inspection.status === AUTOMATIC_INSPECTION.TECHNICAL_CONFLICT) {
            technicalConflicts.push(exceptionSummary(context, inspection.code)); continue;
        }
        if (inspection.status === AUTOMATIC_INSPECTION.READY_TO_MATERIALIZE) {
            const sliced = context.lifecycle?.stages?.stage1?.attestation_scope === 'PERIOD_SLICE';
            const stage1Ready = sliced
                ? Boolean(stage1AttestationForStage2(context, context.workflowState?.stage1))
                : context.workflowState?.stage1?.status === 'COMPLETED';
            if (!stage1Ready ||
                !text(context.upstream?.stage1_current_fingerprint)) {
                technicalConflicts.push(exceptionSummary(context, 'STAGE2_UPSTREAM_STAGE1_STALE'));
                continue;
            }
            safeAutomaticCount++;
            safeDayChangeCount += inspection.items.length;
            safe.push({ ...identity, bulk_kind: 'SAFE_AUTOMATIC_MATERIALIZATION',
                scope_fingerprint: scopeFingerprint(context, inspection.items) });
            continue;
        }
        technicalConflicts.push(exceptionSummary(context, 'STAGE2_AUTOMATIC_INSPECTION_FAILED'));
    }
    safe.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
    resolved.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
    noLongerApplicable.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
    technicalConflicts.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
    exceptions.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
    const previewFingerprint = crypto.createHash('sha256').update(stableStringify({
        contract: 'weekly-hr-stage2-bulk-preview:v3',
        scope: canonicalPreviewScope(preview_scope),
        safe: safe.map(({ employee_id, week_start, week_end, scope_fingerprint }) =>
            ({ employee_id, week_start, week_end, scope_fingerprint })),
        resolved: resolved.map(({ employee_id, week_start, week_end }) =>
            ({ employee_id, week_start, week_end })),
        exceptions: exceptions.map(({ employee_id, week_start, week_end, code }) =>
            ({ employee_id, week_start, week_end, code })),
        no_longer_applicable: noLongerApplicable,
        technical_conflicts: technicalConflicts.map(
            ({ employee_id, week_start, week_end, code }) =>
                ({ employee_id, week_start, week_end, code }))
    })).digest('hex');
    const pageSize = Math.max(1, Math.min(EXCEPTION_PAGE_SIZE,
        Number(exception_page_size) || EXCEPTION_PAGE_SIZE));
    const page = Math.max(1, Number(exception_page) || 1);
    const offset = (page - 1) * pageSize;
    return { total_scopes: contexts.length,
        pending_scope_count: safe.length + exceptions.length + technicalConflicts.length,
        pending_day_count: contexts.reduce((sum, context) => sum + new Set(
            context.lifecycle?.stages?.stage2?.pending_dates || []).size, 0),
        deferred_scope_count: contexts.filter(context => context.lifecycle?.stages?.stage2
            ?.business_status === 'DEFERRED_TO_NEXT_PERIOD').length,
        safe_bulk_count: safe.length,
        transfer_cases: transferCases,
        stage3_referrals: stage3Referrals,
        valid_declared_rest_count: validDeclaredRestCount,
        safe_pair_count: safePairCount, safe_automatic_count: safeAutomaticCount,
        safe_employee_count: new Set(safe.map((item) => item.employee_id)).size,
        safe_week_count: safe.length, safe_day_change_count: safeDayChangeCount,
        already_resolved_count: resolved.length, manual_exception_count: exceptions.length,
        no_longer_applicable_count: noLongerApplicable.length,
        technical_conflict_count: technicalConflicts.length,
        automatic_reconciliation: {
            ready_to_materialize: safeAutomaticCount,
            already_materialized: alreadyMaterialized.length,
            no_longer_applicable: noLongerApplicable.length,
            real_user_action_required: exceptions.length,
            technical_conflict: technicalConflicts.length
        },
        safe_scope_ids: safe, preview_fingerprint: previewFingerprint,
        exceptions: exceptions.slice(offset, offset + pageSize),
        technical_conflicts: technicalConflicts.slice(offset, offset + pageSize),
        technical_conflict_page_count: Math.max(1, Math.ceil(technicalConflicts.length / pageSize)),
        exception_page: page, exception_page_size: pageSize,
        exception_page_count: Math.max(1, Math.ceil(Math.max(exceptions.length,
            technicalConflicts.length) / pageSize)),
        _all_exceptions: exceptions, _technical_conflicts: technicalConflicts };
}

function publicWeeklyHrStage2BulkPreview(preview = {}) {
    const { safe_scope_ids: _privateSafeScopeIds,
        _all_exceptions: _privateAllExceptions,
        _technical_conflicts: _privateTechnicalConflicts, ...publicPreview } = preview;
    return publicPreview;
}

module.exports = { EXCEPTION_PAGE_SIZE, scopeIdentity, identityKey, preparedSafePair,
    canonicalPreviewScope,
    buildWeeklyHrStage2BulkPreview, publicWeeklyHrStage2BulkPreview };
