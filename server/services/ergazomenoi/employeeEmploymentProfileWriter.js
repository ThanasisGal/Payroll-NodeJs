'use strict';
const { normalizeEmployeeNormalSaveRequest } = require('../../utils/ergazomenoi/employeeNormalSaveNormalization');

const mongoose = require('mongoose');
const ProposalTelemetry = require('./employeeHistoryApprovedProposalTelemetry');
const SaveTiming = require('../../utils/ergazomenoi/employeeSaveTiming');
const AutomaticReconstruction = require('./employeeHistoryAutomaticReconstructionApplyContract');
const { planEmployeeHistoryAutomaticReconstruction } = require('./employeeHistoryAutomaticReconstructionPlannerService');
const { ACCESS_MODES, getEmployeeHistoryAccess, assertEmployeeHistoryOperationsAuthorized } =
    require('./employeeHistoryAuthorizationService');
const { assertEmployeeHistoryEditorState } = require('./employeeHistoryEditorStateService');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel } = require('../../models/ergazomenoi');
const EmployeeHistoryRepairAuditModel = require('../../models/employeeHistoryRepairAudit');
const C = require('../../utils/ergazomenoi/employmentProfileContract');
const T = require('../../utils/ergazomenoi/employmentProfileTemporal');
const Import = require('../../utils/ergazomenoi/employeeImportProvenance');
const { departureMaintenanceValuesEqual, departureMaintenanceFormEchoMatchesCurrent,
    BASE_ZERO_NORMALIZABLE_FIELDS, AUTO_DERIVED_READONLY_FIELDS, normalizeBaseExperienceValue } =
    require('../../utils/ergazomenoi/employmentProfileMaintenance');
const { IDENTITY_FIELDS, NEW_CURRENT_FIELDS, semanticEmploymentProfileChanged,
    semanticEmploymentProfilePatch } = require('../../utils/ergazomenoi/employmentProfileTransition');
const { BASE_HISTORY_FIELDS, buildCompleteProfileSnapshot, effectiveStart, effectiveEnd } = require('../../utils/ergazomenoi/employmentProfileHistory');
const { buildEmployeeRehireTransition } = require('./employeeRehireLifecycleTransitionService');
const { buildEmployeeDepartureTransition } = require('./employeeDepartureLifecycleTransitionService');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');

// A departure wins; otherwise the user's persisted/submitted Boolean wins.
function employeeActiveValueForSave(employee = {}) {
    if (employee.hmeromhnia_apoxorhshs) return false;
    if (employee.energos !== undefined && typeof employee.energos !== 'boolean') {
        C.invalid('energos', 'Boolean required');
    }
    return employee.energos === true;
}
const { CURRENT_SYNC_FIELDS, REBUILD_STATUSES, calculateCanonicalDiff,
    rebuildEmployeeHistory } = require('./employeeHistoryRebuilderService');
const { CANONICAL_STATUSES, REDUNDANT_STATUS_FIELD, REDUNDANT_SURVIVOR_FIELD,
    REDUNDANT_REFERENCED, isInactiveHistoryRow, canonicalizeEmployeeHistory } =
    require('./employeeHistoryCanonicalizationService');
const { findHistoryIdReferences } = require('./employeeHistoryReferenceAuditService');
const { partitionHistoryUpdateReferences } =
    require('./employeeHistoryReferenceSemanticsService');
const { HISTORY_REFERENCE_FENCE_FIELD } =
    require('./employeeHistoryReferenceWriteFenceService');
const {
    employeeHistoryRepairAuditCollectionExists
} = require('./employeeHistoryRepairAuditSetupService');
const { STATES: MUTATION_STATES, INTENTS: MUTATION_INTENTS,
    resolveDeterministicPollutedTarget,
    resolveEmployeeHistoryMutation } = require('./employeeEmploymentProfileMutationResolverService');
const { planEmployeeMaintenanceHistory } =
    require('./employeeMaintenanceHistoryPlannerService');
const { assertOpenCycleHireGuard } = require('./employeeOpenCycleHireGuardService');
const { PLAN_STATUSES: LEGACY_CLEANUP_PLAN_STATUSES, FOUNDATION_SOURCE, stableStringify,
    planEmployeeLegacyOpenCycleCleanup } =
    require('./employeeLegacyOpenCycleCleanupService');
const { OPERATION: LIFECYCLE_RECLASSIFICATION_OPERATION,
    AMBIGUITY_REASON: LIFECYCLE_RECLASSIFICATION_AMBIGUITY_REASON,
    PLAN_STATUSES: LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES,
    planEmployeeHistoryLifecycleReclassification } =
    require('./employeeHistoryLifecycleReclassificationPlannerService');
const { OPERATION: CONTRACT_END_SEGMENT_SYNC_OPERATION,
    CONTRACT_END_FIELD,
    PLAN_STATUSES: CONTRACT_END_CORRECTION_PLAN_STATUSES,
    planEmployeeContractEndCorrection } =
    require('./employeeContractEndCorrectionPlannerService');
const { OPERATION: INVALID_DEPARTURE_CORRECTION_OPERATION,
    BLOCKER_REASON: INVALID_DEPARTURE_BLOCKER_REASON,
    DEPARTURE_FIELD: INVALID_DEPARTURE_FIELD,
    PLAN_STATUSES: INVALID_DEPARTURE_PLAN_STATUSES,
    planEmployeeHistoryInvalidDepartureCorrection } =
    require('./employeeHistoryInvalidDepartureCorrectionPlannerService');
const { OPERATION: DEPARTURE_DATE_CORRECTION_OPERATION,
    PLAN_STATUSES: DEPARTURE_DATE_CORRECTION_PLAN_STATUSES,
    planEmployeeDepartureDateCorrection } =
    require('./employeeDepartureDateCorrectionPlannerService');
const { OPERATION: DEFERRED_AMBIGUITY_DEPARTURE_OPERATION,
    PLAN_STATUSES: DEFERRED_AMBIGUITY_DEPARTURE_PLAN_STATUSES,
    planEmployeeDepartureWithDeferredHistoryAmbiguity,
    verifyDepartureWithDeferredHistoryAmbiguity } =
    require('./employeeDepartureDeferredAmbiguityPlannerService');
const { OPERATION: UNIQUE_SAFE_REPAIR_OPERATION,
    PLAN_STATUSES: UNIQUE_SAFE_REPAIR_PLAN_STATUSES,
    planEmployeeHistoryUniqueSafeRepair } =
    require('./employeeHistoryUniqueSafeRepairPlannerService');
const { OPERATION: MULTIPLE_SAFE_RESOLUTION_OPERATION,
    PLAN_STATUSES: MULTIPLE_SAFE_RESOLUTION_PLAN_STATUSES,
    planEmployeeHistoryMultipleSafeResolution,
    resolveEmployeeHistoryMultipleSafeChoice } =
    require('./employeeHistoryMultipleSafeResolutionPlannerService');
const { OPERATION: BUSINESS_FACT_RESOLUTION_OPERATION,
    PLAN_STATUSES: BUSINESS_FACT_RESOLUTION_PLAN_STATUSES,
    planEmployeeHistoryBusinessFactResolution,
    resolveEmployeeHistoryBusinessFacts } =
    require('./employeeHistoryBusinessFactResolutionPlannerService');
const { OPERATION: USER_CONFIRMED_CORRECTION_OPERATION,
    PLAN_STATUSES: USER_CONFIRMED_CORRECTION_PLAN_STATUSES,
    planEmployeeHistoryUserConfirmedCorrection,
    resolveEmployeeHistoryUserConfirmedCorrection } =
    require('./employeeHistoryUserConfirmedCorrectionPlannerService');
const { loadEmployeeHistoryCorrectionCatalogs } =
    require('./employeeHistoryCorrectionCatalogService');
const { buildUniqueSafeRepairStateFingerprint,
    buildUniqueSafeRepairResolutionAnalysis,
    buildUniqueSafeRepairPublicResolution,
    buildMultipleSafeResolutionStateFingerprint,
    buildMultipleSafeResolutionAnalysis,
    buildMultipleSafePublicResolution,
    buildBusinessFactResolutionStateFingerprint,
    buildUserConfirmedCorrectionStateFingerprint,
    buildBusinessFactResolutionAnalysis,
    buildUserConfirmedCorrectionAnalysis,
    buildBusinessFactPublicResolution,
    buildUserConfirmedCorrectionPublicResolution,
    normalizeUniqueSafeRepairConfirmation,
    normalizeEmployeeHistoryResolutionConfirmation,
    normalizeMultipleSafeResolutionConfirmation,
    normalizeBusinessFactResolutionConfirmation,
    normalizeUserConfirmedCorrectionConfirmation,
    RESOLUTION_CLASSES } =
    require('./employeeHistoryResolutionAnalysisService');
const { identifyEmployeeHistoryProblemScope } =
    require('./employeeHistoryProblemScopeService');
const { loadMaintenanceApprovalInput, maintenanceHistoryState, canonicalMaintenanceEmployee, physicalMaintenanceRows } =
    require('./employeeHistoryMaintenanceApprovalService');

const { normalizeCorrectionRequest, assertOrdinaryHistoryPolicy, assertCorrectionRolePolicy, planHistoryCorrection,
    correctionError } = require('./employeeHistoryCorrectionPolicyService');

const SaveState = require('../../utils/ergazomenoi/employeeSaveState');
const DRAFT_FINALIZATION = Symbol('employeeDraftFinalization');
const MAINTENANCE_INSPECTION = Symbol('readOnlyMaintenanceInspection');
const MAINTENANCE_APPROVAL = Symbol('serverMaintenanceApproval');
const MODE_NEW_VERSION = 'MODE_NEW_VERSION';
const MODE_CORRECT_EXISTING = 'MODE_CORRECT_EXISTING';
// Selected internally from fresh transactional reads; callers cannot force it.
const MODE_LEGACY_MAINTENANCE = 'MODE_LEGACY_MAINTENANCE';
const LARGE_EMPLOYEE_FIELDS_EXCLUSION = [
    'bibliario_anhlikoy_base64',
    'arxeio_nomimopoihtikon_eggrafon_base64',
    'arxeio_apodoxhs_oysiodon_oron_base64',
    'arxeio_apodoxhs_oron_atomikhs_symbashs_base64',
    'arxeio_symbashs_daneismoy_base64'
].map(field => `-${field}`).join(' ');
const EMPLOYEE_SCOPE_FIELDS = Object.freeze(['team', 'company_kod', 'kodikos']);

function currentProfileProjection(snapshot) {
    return Object.fromEntries(T.STANDARD_FIELDS.filter(field =>
        Object.hasOwn(snapshot, field) && snapshot[field] !== undefined)
        .map(field => [field, snapshot[field]]));
}

async function transactionCapability(connection) {
    const hello = await connection.db.admin().command({ hello: 1 });
    return Boolean((hello.setName || hello.msg === 'isdbgrid') && hello.logicalSessionTimeoutMinutes > 0);
}
function failure(code) { const error = new Error(code); error.code = code; error.statusCode = 409; return error; }

function requestScopedLean(query, session, projection = '') {
    let selected = query;
    if (projection && typeof selected.select === 'function') selected = selected.select(projection);
    return selected.session(session).lean();
}

function completeHistoryLean(historyModel, filter, session, projection = '', sortById = false) {
    const query = historyModel.find(filter);
    if (sortById) query.sort({ _id: 1 });
    if (typeof query.mongooseOptions === 'function') {
        query.mongooseOptions({ includeRedundantHistoryArtifacts: true });
    }
    return requestScopedLean(query, session, projection);
}

const AUDIT_FIELDS = [...new Set(['_id', 'team', 'company_kod', 'kodikos', 'aa_eggrafhs',
    'createdAt', 'updatedAt', Import.FIELD, ...CURRENT_SYNC_FIELDS])];
function auditProjection(record = {}) {
    return Object.fromEntries(AUDIT_FIELDS.filter(field => Object.hasOwn(record, field) &&
        record[field] !== undefined).map(field => [field, record[field]]));
}
function cleanupPatchFor(plan, historyId) {
    return plan.rowsToUpdate.find(row => row.historyId === String(historyId))?.patch || {};
}
function storedComparable(value) {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        const timestamp = new Date(value);
        if (!Number.isNaN(timestamp.getTime())) return timestamp.toISOString();
    }
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const date = C.calendarDate(value.slice(0, 10));
        if (date) return date.toISOString();
    }
    if (value && typeof value === 'object' && typeof value.toHexString === 'function') {
        return value.toHexString();
    }
    if (value?.buffer instanceof Uint8Array && value.buffer.length === 12) {
        return Buffer.from(value.buffer).toString('hex');
    }
    return value;
}
function normalizedHistoryId(value) {
    const normalized = storedComparable(value);
    return typeof normalized === 'string' ? normalized : String(normalized ?? '');
}
function minimalSetPatch(stored, proposed) {
    return Object.fromEntries(Object.entries(proposed).filter(([field, value]) => value !== undefined &&
        JSON.stringify(storedComparable(stored?.[field])) !== JSON.stringify(storedComparable(value))));
}
function revisionKey(value) {
    if (value == null || value === '') return '';
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}
function assertExpectedHistoryRevision({ rows, targetHistoryId, expectedRevision }) {
    // Legacy internal callers that predate the Maintenance concurrency contract
    // omit the option entirely. The production controller always supplies it;
    // an explicit null/empty value therefore still fails closed.
    if (expectedRevision === undefined) return;
    const target = rows.find(row => normalizedHistoryId(row._id) ===
        normalizedHistoryId(targetHistoryId));
    if (!target || !expectedRevision || revisionKey(target.updatedAt) !== revisionKey(expectedRevision)) {
        throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_STALE');
    }
}
function assertExpectedDeparture(current, expectedDepartureDate) {
    if (expectedDepartureDate === undefined) return;
    const stored = C.calendarDate(current?.hmeromhnia_apoxorhshs)?.getTime() ?? null;
    const expected = C.calendarDate(expectedDepartureDate)?.getTime() ?? null;
    if (stored !== expected) throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_STALE');
}
async function checkedHistoryReferences({ referenceChecker, connection, historyIds, session }) {
    // Unit-level in-memory stores intentionally have no Mongo collection API.
    // Production always uses a real connection; an explicitly injected checker
    // is still called even with an in-memory connection.
    if (referenceChecker === findHistoryIdReferences &&
        typeof connection?.collection !== 'function') return [];
    return referenceChecker({ connection, historyIds, session });
}
async function prepareCanonicalHistoryForMutation({ scope, currentEmployee,
    completeHistoryRows, referenceChecker, connection, session }) {
    const canonical = canonicalizeEmployeeHistory({ scope, currentEmployee,
        historyRows: completeHistoryRows });
    if (canonical.status !== CANONICAL_STATUSES.TRUE_AMBIGUITY ||
        canonical.diagnostics?.reason !== LIFECYCLE_RECLASSIFICATION_AMBIGUITY_REASON) {
        return { canonical, historyRows: canonical.canonicalRows || completeHistoryRows,
            reclassificationPlan: null };
    }
    const protectedReferenceSummary = {};
    for (const row of completeHistoryRows) {
        const id = String(row._id);
        try {
            protectedReferenceSummary[id] = await checkedHistoryReferences({
                referenceChecker, connection, historyIds: [id], session
            });
        } catch {
            throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
        }
    }
    const reclassificationPlan = planEmployeeHistoryLifecycleReclassification({
        scope, currentEmployee, completeHistoryRows, protectedReferenceSummary
    });
    if (reclassificationPlan.status !== LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE &&
        reclassificationPlan.status !== LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.NO_OP) {
        const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
        error.canonicalReason = canonical.diagnostics?.reason;
        error.reclassificationStatus = reclassificationPlan.status;
        error.reclassificationReason = reclassificationPlan.reason;
        throw error;
    }
    return { canonical: reclassificationPlan.canonicalResult,
        historyRows: reclassificationPlan.desiredHistoryRows,
        reclassificationPlan };
}

function lifecycleReclassificationAuditDiagnostics(plan, originalRows, diagnostics = {}) {
    if (!plan || plan.status !== LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE) {
        return diagnostics;
    }
    const originalById = new Map(originalRows.map(row => [String(row._id), row]));
    return {
        ...diagnostics,
        requestedMutationOperation: diagnostics.operation || 'EMPLOYEE_MAINTENANCE_SAVE',
        operation: LIFECYCLE_RECLASSIFICATION_OPERATION,
        planFingerprint: plan.planFingerprint,
        employeeId: plan.currentEmployeeId,
        changedHistoryIds: [...plan.changedHistoryIds],
        aforaProslhpshChanges: Object.fromEntries(plan.changedHistoryIds.map(id => [id, {
            old: originalById.get(id)?.afora_proslhpsh,
            new: plan.historyPatches[id]?.afora_proslhpsh
        }])),
        finalLifecycleEvents: { ...plan.diagnostics.finalLifecycleEvents },
        cycleSummaries: [...plan.diagnostics.cycleSummariesAfter],
        protectedReferenceSummary: { ...plan.diagnostics.protectedReferenceSummary }
    };
}
function normalizeHistoryObjectIds(historyIds = []) {
    if (!Array.isArray(historyIds)) throw new TypeError('historyIds must be an array');
    const normalized = historyIds.map(value => {
        const hex = value instanceof mongoose.Types.ObjectId
            ? value.toHexString()
            : String(value ?? '').trim();
        if (!/^[0-9a-fA-F]{24}$/.test(hex)) {
            throw new TypeError('Invalid employee history ObjectId');
        }
        return new mongoose.Types.ObjectId(hex);
    });
    if (new Set(normalized.map(value => value.toHexString())).size !== normalized.length) {
        throw new TypeError('Duplicate employee history ObjectId');
    }
    return normalized;
}
function buildScopedHistoryDeleteFilter(scope, historyIds = []) {
    const normalizedIds = normalizeHistoryObjectIds(historyIds);
    if (!normalizedIds.length) return null;
    const employeeScope = Object.fromEntries(['team', 'company_kod', 'kodikos'].map(field => {
        const value = String(scope?.[field] ?? '').trim();
        if (!value) throw new TypeError(`Missing employee history scope: ${field}`);
        return [field, value];
    }));
    return {
        ...employeeScope,
        _id: mongoose.trusted({ $in: normalizedIds })
    };
}

function nextHistoryRevision(previous, now = new Date()) {
    const previousTime = previous ? new Date(previous).getTime() : 0;
    const nowTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
    const safeNow = Number.isFinite(nowTime) ? nowTime : Date.now();
    return new Date(Math.max(safeNow, Number.isFinite(previousTime) ? previousTime + 1 : safeNow));
}

// Shared identity/number allocation. Callers that write hold the Employee fence;
// detached preparation allocates only reviewable, unreserved candidates.
function nextHistoryInsertIdentity(rows, historyModel) {
    const sequence = Math.max(0, ...rows.map(row => Number(row.aa_eggrafhs) || 0)) + 1;
    if (!Number.isSafeInteger(sequence)) throw failure('EMPLOYEE_PROFILE_HISTORY_SEQUENCE_INVALID');
    return { _id: typeof historyModel === 'function' ? new mongoose.Types.ObjectId() : `history-${rows.length}`,
        aa_eggrafhs: String(sequence).padStart(4, '0') };
}

function castPlannedHistoryRow(row, historyModel) {
    if (!historyModel?.schema?.path) return { ...row };
    return Object.fromEntries(Object.entries(row).map(([field, value]) => {
        // Existing test doubles and imported stores may expose non-ObjectId
        // identities. An UPDATE/KEEP plan never changes an existing _id.
        if (field === '_id') return [field, value];
        if (value === undefined) return [field, value];
        const schemaPath = historyModel.schema.path(field);
        return [field, schemaPath ? schemaPath.cast(value) : value];
    }));
}

function materializePlannedHistoryInsert(row, historyModel, now, historyDocumentFactory = null) {
    const createdAt = row.createdAt || now;
    const source = { ...row, createdAt, updatedAt: row.updatedAt || createdAt };
    const document = historyDocumentFactory
        ? historyDocumentFactory(source)
        : typeof historyModel === 'function' ? new historyModel(source) : null;
    return document?.toObject
        ? document.toObject({ depopulate: true, minimize: false, versionKey: false })
        : castPlannedHistoryRow(document || source, historyModel);
}

function buildFinalHistoryMutationPlan({ beforeRows = [], desiredRows = [], now = new Date(),
    historyModel = null, historyDocumentFactory = null, replacementByDeletedId = {} }) {
    const beforeById = new Map(beforeRows.map(row => [String(row._id), row]));
    const beforeIds = new Set(beforeById.keys());
    const desiredIds = new Set(desiredRows.filter(row => row._id != null).map(row => String(row._id)));
    const retainedReferenced = beforeRows.filter(row => isInactiveHistoryRow(row) &&
        !desiredIds.has(String(row._id)));
    const finalRows = [...desiredRows, ...retainedReferenced]
        .map(row => row._id == null || !beforeIds.has(String(row._id))
        ? materializePlannedHistoryInsert(row, historyModel, now, historyDocumentFactory)
        : castPlannedHistoryRow({ ...beforeById.get(String(row._id)),
            ...Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) },
        historyModel));
    const diff = calculateCanonicalDiff(beforeRows, finalRows);
    const finalById = new Map(finalRows.map(row => [String(row._id), row]));
    const rowsToUpdate = diff.rowsToUpdate.map(item => {
        const revision = nextHistoryRevision(beforeById.get(item.historyId)?.updatedAt, now);
        finalById.get(item.historyId).updatedAt = revision;
        return { ...item, patch: { ...item.patch, updatedAt: revision } };
    });
    const rowsToInsert = finalRows.filter(row => !beforeById.has(String(row._id)));
    return { beforeRows, finalRows, rowsToUpdate,
        rowsToDelete: diff.rowsToDelete.map(item => ({ ...item,
            survivingHistoryId: replacementByDeletedId[item.historyId] || null })), rowsToInsert };
}

function normalizedAuditRows(rows = []) {
    return rows.map(auditProjection).map(row => Object.fromEntries(Object.entries(row)
        .map(([field, value]) => [field, field === '_id'
            ? normalizedHistoryId(value) : storedComparable(value)])))
        .sort((left, right) => left._id.localeCompare(right._id)).map(row =>
            JSON.parse(JSON.stringify(row)));
}

async function verifyFinalMutationState({ filter, employeeId, session, employeeModel,
    historyModel, expectedCurrent, expectedHistory, targetedHistoryId = null,
    targetedPatch = {}, allowHistoricalAmbiguity = false, settlementSplitVerification = false,
    strictSettlementVerification = false, approvedHistoryInput = null }) {
    const persistedCurrent = await requestScopedLean(
        employeeModel.findOne({ ...filter, _id: employeeId }), session,
        LARGE_EMPLOYEE_FIELDS_EXCLUSION);
    const persistedHistory = await completeHistoryLean(historyModel, filter, session);
    const failVerification = reason => {
        const error = failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
        error.verificationReason = reason;
        throw error;
    };
    if (!persistedCurrent || !['team', 'company_kod', 'kodikos'].every(field =>
        String(persistedCurrent[field] ?? '') === String(filter[field] ?? ''))) {
        failVerification('CURRENT_SCOPE');
    }
    if (persistedHistory.some(row => !['team', 'company_kod', 'kodikos'].every(field =>
        String(row[field] ?? '') === String(filter[field] ?? '')))) {
        failVerification('HISTORY_SCOPE');
    }
    const expectedIds = expectedHistory.map(row => normalizedHistoryId(row._id)).sort();
    const persistedIds = persistedHistory.map(row => normalizedHistoryId(row._id)).sort();
    if (JSON.stringify(persistedIds) !== JSON.stringify(expectedIds)) {
        failVerification('HISTORY_IDENTITIES');
    }
    if (JSON.stringify(normalizedAuditRows(persistedHistory)) !==
        JSON.stringify(normalizedAuditRows(expectedHistory))) {
        failVerification('HISTORY_PROJECTED_STATE');
    }
    if (targetedHistoryId) {
        const target = persistedHistory.find(row => normalizedHistoryId(row._id) ===
            normalizedHistoryId(targetedHistoryId));
        if (!target || Object.entries(targetedPatch).some(([field, value]) =>
            JSON.stringify(storedComparable(target[field])) !==
                JSON.stringify(storedComparable(value)))) {
            failVerification('TARGETED_UPDATE');
        }
    }
    const rebuilt = rebuildEmployeeHistory({ scope: filter, currentEmployee: persistedCurrent,
        authoritativeCurrent: persistedCurrent,
        historyRows: maintenanceHistoryState(approvedHistoryInput, persistedHistory, persistedCurrent).historyRows });
    if (settlementSplitVerification) {
        const checked = require('./employeeHistoryAutomaticReconstructionPlannerService').verifyEmployeeHistoryAutomaticSettlement({
            scope: filter, currentEmployee: persistedCurrent, proposedRows: persistedHistory, requiredHistoryRows: expectedHistory,
            strictProfileEvidence: strictSettlementVerification });
        if (checked.status !== 'CLEAN') failVerification('SETTLEMENT_SPLIT_NOT_CLEAN');
    } else if (!allowHistoricalAmbiguity &&
        (rebuilt.status === REBUILD_STATUSES.MANUAL_REVIEW_REQUIRED || rebuilt.cleanupRequired)) {
        failVerification(rebuilt.diagnostics?.reason || 'NOT_IDEMPOTENT');
    }
    const currentFields = [...new Set(['team', 'company_kod', 'kodikos', ...CURRENT_SYNC_FIELDS])];
    const currentProjection = record => Object.fromEntries(currentFields.filter(field =>
        Object.hasOwn(record, field) && record[field] !== undefined)
        .map(field => [field, storedComparable(record[field])]));
    if (JSON.stringify(currentProjection(persistedCurrent)) !==
        JSON.stringify(currentProjection(expectedCurrent))) {
        failVerification('CURRENT_PROJECTED_STATE');
    }
    return { current: persistedCurrent, history: persistedHistory, rebuilt };
}

async function executeFinalMutationPlan({ physicalPlan, currentBefore, currentPatch, filter,
    employeeId, session, employeeModel, historyModel, auditModel,
    auditCollectionChecker, referenceChecker, connection, diagnostics,
    targetedHistoryId = null, targetedPatch = {}, historyDocumentFactory = null,
    canonicalRepairRequired = false, deleteCurrent = false,
    controlledLegacyOpenCycleCleanup = false,
    controlledInvalidDepartureCorrection = false,
    invalidDepartureCorrectionPlan = null,
    controlledContractEndSegmentSync = false,
    contractEndSegmentSyncPlan = null,
    contractEndSegmentSyncCurrentPatch = null,
    controlledDeferredAmbiguityDeparture = false,
    deferredAmbiguityDeparturePlan = null,
    controlledUniqueSafeRepair = false,
    uniqueSafeRepairPlan = null,
    controlledMultipleSafeResolution = false,
    multipleSafeResolutionPlan = null,
    controlledBusinessFactResolution = false,
    businessFactResolutionPlan = null,
    controlledUserConfirmedCorrection = false,
    userConfirmedCorrectionPlan = null,
    auditAfterMutation = false,
    controlledAutomaticReconstruction = false, automaticReconstructionPlan = null,
    automaticHistoryBefore = null, automaticAuditRecord = null,
    controlledReconstructedDeparture = false, controlledMaintenancePreservesHistory = false,
    controlledUnifiedHireCorrection = null, controlledSettlementSplit = null,
    settlementSnapshotClaim = null, controlledApprovedProposal = null,
    [MAINTENANCE_APPROVAL]: approvedHistoryInput = null,
    [MAINTENANCE_INSPECTION]: readOnlyMaintenanceInspection = false }) {
    if (auditModel?.db?.readyState === 1) {
        const Archive = require('./employeeHistoryArchiveStateService');
        const archiveInput = { scope: filter, currentEmployee: currentBefore,
            completeHistoryRows: physicalPlan?.beforeRows || automaticHistoryBefore || controlledApprovedProposal?.before || [] };
        archiveInput.archiveAudits = await Archive.loadArchives(archiveInput, auditModel, session);
        if (controlledApprovedProposal && Archive.archivedIds(archiveInput).has(controlledApprovedProposal.targetHistoryId))
            throw require('./employeeHistoryApprovedProposalContract').failure('STALE');
        if (physicalPlan) Archive.assertArchivesPreserved(archiveInput, physicalPlan.finalRows || physicalPlan.expectedRows);
    }
    // Every entry point shares this boundary, including rehire, removal and
    // direct History editing. None may consume or supersede an unresolved event.
    if (currentBefore?.employee_pending_history && !(currentPatch?.employee_pending_history === null &&
        (readOnlyMaintenanceInspection || diagnostics?.pendingResolution?.id === currentBefore.employee_pending_history.id))) {
        throw require('./employeeHistoryDeferralService').failure('SECOND_CHANGE',
            'Υπάρχει ήδη εκκρεμής μεταβολή. Η νέα ιστορική ενέργεια σταμάτησε για να διατηρηθεί η πρώτη.');
    }
    if (controlledApprovedProposal) {
        const P = require('./employeeHistoryApprovedProposalContract'), A = AutomaticReconstruction;
        const proof = controlledApprovedProposal;
        P.assertExecution(proof, { currentBefore, filter, employeeId, session, currentPatch, deleteCurrent });
        if (!employeeMutationFences.get(session)?.has(JSON.stringify([
            ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)]))) throw P.failure('BOUNDARY');
        const original = proof.before.find(row => String(row._id) === proof.targetHistoryId);
        const mutationTime = new Date(), now = nextHistoryRevision(original?.updatedAt, mutationTime);
        let target, coordinated;
        if (proof.operation === 'UPDATE') {
            if (!original) throw P.failure('BOUNDARY');
            const updates = proof.rowApproval.mode === 'PHYSICAL_UPDATE' ? [{ historyId: proof.targetHistoryId, patch: proof.patch }] : [];
            coordinated = new Map();
            for (const update of updates) {
                const before = proof.before.find(row => String(row._id) === update.historyId);
                if (!before) throw P.failure('BOUNDARY');
                const updatedAt = nextHistoryRevision(before.updatedAt, mutationTime);
                const result = await historyModel.updateOne({ ...filter, _id: before._id },
                    { $set: { ...update.patch, updatedAt } }, { session, runValidators: true, timestamps: false, upsert: false });
                if (result.matchedCount !== 1) throw P.failure('STALE');
                coordinated.set(update.historyId, { ...before, ...update.patch, updatedAt });
            }
            target = coordinated.get(proof.targetHistoryId) || original;
        } else if (proof.operation === 'INSERT') {
            // The existing identity allocator runs only after the Employee fence.
            // Validate a document, then store exactly the reviewed keys: create()
            // would silently add schema defaults for unrecorded economic facts.
            const source = { ...proof.candidate, ...nextHistoryInsertIdentity(proof.before, historyModel), createdAt: now, updatedAt: now };
            const document = new historyModel(source); await document.validate();
            target = Object.fromEntries(Object.keys(source).map(field => [field, document.get(field)]));
            if (Object.values(target).some(value => value === undefined) ||
                Object.keys(source).some(field => !A.equal(source[field], target[field]))) throw P.failure('BOUNDARY');
            if (!(await historyModel.collection.insertOne(target, { session })).acknowledged) throw P.failure('INSERT_FAILED');
        } else throw P.failure('BOUNDARY');
        let currentAfter = currentBefore;
        if (Object.keys(proof.departureCorrection?.currentPatch || {}).length) {
            const patch = proof.departureCorrection.currentPatch;
            const result = await employeeModel.updateOne({ ...filter, _id: employeeId },
                { $set: { ...patch, updatedAt: mutationTime } }, { session, runValidators: true, timestamps: false, upsert: false });
            if (result.matchedCount !== 1) throw P.failure('STALE');
            currentAfter = { ...currentBefore, ...patch, updatedAt: mutationTime };
        }
        const expected = proof.operation === 'UPDATE' ? proof.before.map(row => coordinated.get(String(row._id)) || row) : [...proof.before, target];
        const audit = { _id: proof.payload.approvalId.slice(0, 24), employeeScope: { ...filter, employee_id: currentBefore._id },
            repairedAt: mutationTime, currentBefore: proof.originalCurrent, historyBefore: proof.before, historyAfter: expected,
            survivingHistoryIds: expected.map(row => String(row._id)), deletedLegacyHistoryIds: [], mutationSource: P.OPERATION,
            diagnostics: { version: P.VERSION, actorUserId: proof.actorUserId, approvalId: proof.payload.approvalId,
                binding: proof.payload.binding, fingerprint: proof.payload.fingerprint, requestHash: proof.payload.requestHash,
                operation: proof.operation, caseId: proof.caseId, targetHistoryId: String(target._id),
                approvedFields: Object.keys(proof.patch),
                ...(proof.departureCorrection ? { departureCorrection: proof.departureCorrection } : {}),
                explicitChanges: proof.explicit || proof.patch, reviewedOriginal: proof.reviewedOriginal || original || null,
                rowApproval: proof.rowApproval ? { ...proof.rowApproval, status: 'COMMITTED_AWAITING_VERIFICATION', persistedRowHash: A.hash(target),
                    approvedContent: proof.candidate, approvedContentHash: A.hash(proof.candidate),
                    acceptedFindings: require('./employeeHistoryRowApprovalService').acceptedFindings({ scope: filter,
                        currentEmployee: currentAfter, completeHistoryRows: expected }, String(target._id)) } : null, evidence: proof.evidence, declaration: proof.declaration,
                profileCertification: null, legacyCertification: null,
                companySerialization: proof.companySerialization || null,
                beforePeriodEvidence: proof.affected.beforeEvidence || null,
                referenceEvidence: proof.referenceEvidence,
                periodProtection: proof.protection, affectedPeriod: proof.affected, branch: proof.branch,
                referenceHistoryIds: Object.entries(proof.referenceEvidence).filter(([, value]) => Array.isArray(value)).map(([key]) => key),
                certificationApproval: proof.certificationApproval || null,
                actualBefore: original || null, actualAfter: target, currentAfter, outcome: 'COMMITTED' } };
        const recorded = await ProposalTelemetry.operation('audit.insert', 'insert', 'Employee_History_Repair_Audit',
            () => auditModel.create([audit], { session }), { insert: 'Employee_History_Repair_Audit', documents: [audit], ordered: true });
        if (recorded?.length !== 1 || String(recorded[0]._id) !== String(audit._id)) throw P.failure('AUDIT_FAILED');
        const persistedCurrent = await employeeModel.findOne({ ...filter, _id: employeeId })
            .select('+employee_profile_mutation_sequence').session(session).lean();
        const query = historyModel.find(filter); query.mongooseOptions({ includeRedundantHistoryArtifacts: true });
        const persistedHistory = await query.select('+history_reference_fence').session(session).lean();
        const persistedAudit = await auditModel.findById(audit._id).session(session).lean();
        if (!A.equal(currentAfter, persistedCurrent) || !A.equal(A.ordered(expected), A.ordered(persistedHistory)) ||
            !A.equal(persistedAudit, { ...audit, _id: new mongoose.Types.ObjectId(audit._id) })) throw P.failure('VERIFICATION');
        return { success: true, saved: true, applied: true, alreadyApplied: false, outcome: 'COMMITTED',
            historyStatus: 'UNVERIFIED', operation: proof.operation, approvalId: proof.payload.approvalId,
            targetHistoryId: String(target._id), auditId: String(audit._id) };
    }
    if (settlementSnapshotClaim) {
        const S = require('./employeeHistoryAutomaticSettlementPreparationContract');
        const isolated = require('./employeeHistorySettlementDevActivation').settlementContext(settlementSnapshotClaim);
        if (isolated.deps.connection !== connection || isolated.deps.employeeModel !== employeeModel ||
            isolated.deps.historyModel !== historyModel || !session ||
            !employeeMutationFences.get(session)?.has(JSON.stringify([
                ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)])) ||
            Object.keys(currentPatch).length || deleteCurrent) S.fail('SYNTHETIC_STORE_REQUIRED');
        // Technical reference claims use the same canonical physical-write boundary.
        // Restoring each value preserves the approved snapshot and retains write intent.
        await require('./employeeHistoryReferenceWriteFenceService').claimUnchangedHistoryReferences({
            historyRows: physicalPlan.beforeRows, scope: filter, historyModel, session });
        return;
    }
    if (controlledSettlementSplit) {
        const S = require('./employeeHistoryAutomaticSettlementPreparationContract');
        const proof = controlledSettlementSplit;
        const isolated = require('./employeeHistorySettlementDevActivation').settlementContext(proof.syntheticStore);
        if (isolated.deps.connection !== connection || isolated.deps.employeeModel !== employeeModel ||
            isolated.deps.historyModel !== historyModel) S.fail('SYNTHETIC_STORE_REQUIRED');
        if (!session || !employeeMutationFences.get(session)?.has(JSON.stringify([
            ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)])) ||
            !AutomaticReconstruction.equal(currentBefore, proof.current) ||
            !AutomaticReconstruction.equal(currentPatch, proof.currentPatch || {}) || deleteCurrent ||
            controlledAutomaticReconstruction || controlledUserConfirmedCorrection || controlledMultipleSafeResolution ||
            controlledBusinessFactResolution || controlledUniqueSafeRepair || controlledLegacyOpenCycleCleanup ||
            controlledInvalidDepartureCorrection || controlledContractEndSegmentSync || controlledDeferredAmbiguityDeparture ||
            controlledUnifiedHireCorrection || targetedHistoryId ||
            controlledReconstructedDeparture || controlledMaintenancePreservesHistory ||
            diagnostics?.operation !== (['CONTROLLED_DEV', 'NORMAL'].includes(isolated.mode) ? 'EMPLOYEE_HISTORY_SETTLEMENT' : 'EMPLOYEE_HISTORY_SETTLEMENT_SYNTHETIC_ONLY') ||
            diagnostics.approvalFingerprint !== S.assertApprovedSettlement(proof.fresh) ||
            diagnostics.physicalPlanFingerprint !== AutomaticReconstruction.hash(physicalPlan)) S.fail('UNEXPECTED_MUTATION');
        if (proof.fresh.proposal.version === require('./employeeHistoryCoordinatedSettlementContract').VERSION) {
            const expectedPatch = { ...proof.fresh.proposal.currentPatch };
            if (Object.keys(expectedPatch).length) expectedPatch.updatedAt = nextHistoryRevision(currentBefore.updatedAt, proof.now);
            if (!AutomaticReconstruction.equal(currentPatch, expectedPatch)) S.fail('UNEXPECTED_MUTATION');
        } else if (Object.keys(currentPatch).length) S.fail('UNEXPECTED_MUTATION');
        S.assertSettlementPhysicalPlan({ proposal: proof.fresh.proposal, completeHistoryRows: proof.fresh.completeHistoryRows,
            protectedReferenceSummary: proof.fresh.protectedReferenceSummary, physicalPlan, expectedRows: physicalPlan.finalRows,
            now: proof.now, splitOptions: proof.fresh });
    }
    if (controlledMaintenancePreservesHistory) {
        const A = AutomaticReconstruction;
        if (!session || !employeeMutationFences.get(session)?.has(JSON.stringify([
            ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)])) ||
            deleteCurrent || controlledAutomaticReconstruction || physicalPlan.rowsToInsert.length ||
            physicalPlan.rowsToDelete.length || physicalPlan.rowsToUpdate.some(row => Object.hasOwn(row.patch, 'aa_eggrafhs')) ||
            !A.isNoOp(planEmployeeHistoryAutomaticReconstruction({ scope: filter,
                currentEmployee: { ...currentBefore, ...currentPatch }, completeHistoryRows: physicalPlan.finalRows }))) {
            throw A.failure('BOUNDARY_FAILED');
        }
    }
    if (controlledReconstructedDeparture) {
        const A = AutomaticReconstruction;
        const fail = () => { throw A.failure('BOUNDARY_FAILED'); };
        if (!session || !employeeMutationFences.get(session)?.has(JSON.stringify([
            ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)])) ||
            !currentBefore || String(currentBefore._id) !== String(employeeId) ||
            !EMPLOYEE_SCOPE_FIELDS.every(field => currentBefore[field] === filter[field]) ||
            C.calendarDate(currentBefore.hmeromhnia_apoxorhshs) || deleteCurrent ||
            controlledAutomaticReconstruction || controlledLegacyOpenCycleCleanup || controlledInvalidDepartureCorrection ||
            controlledContractEndSegmentSync || controlledDeferredAmbiguityDeparture || controlledUniqueSafeRepair ||
            controlledMultipleSafeResolution || controlledBusinessFactResolution || controlledUserConfirmedCorrection ||
            physicalPlan.rowsToInsert.length || physicalPlan.rowsToDelete.length) fail();
        const beforePlan = planEmployeeHistoryAutomaticReconstruction({ scope: filter,
            currentEmployee: currentBefore, completeHistoryRows: physicalPlan.beforeRows });
        const afterPlan = planEmployeeHistoryAutomaticReconstruction({ scope: filter,
            currentEmployee: { ...currentBefore, ...currentPatch }, completeHistoryRows: physicalPlan.finalRows });
        if (!A.isNoOp(beforePlan) || beforePlan.rowDiffs.length || !A.isNoOp(afterPlan) || afterPlan.rowDiffs.length) fail();
        const canonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: currentBefore, historyRows: physicalPlan.beforeRows });
        if (canonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const departure = C.calendarDate(currentPatch.hmeromhnia_apoxorhshs);
            const gaps = canonical.diagnostics?.coverageGaps || [];
            // This transaction ends employment. Only gaps wholly AFTER that
            // confirmed departure can be irrelevant in its intermediate state.
            // Never defer missing terms inside this or an earlier hire cycle.
            if (canonical.diagnostics?.reason !== 'HISTORY_COVERAGE_MISSING' ||
                !departure || !gaps.length || gaps.some(gap =>
                    gap.hire !== C.calendarDate(currentBefore.hmeromhnia_proslhpshs)?.toISOString().slice(0, 10) ||
                    !C.calendarDate(gap.from) || C.calendarDate(gap.from) <= departure)) fail();
            const finalCanonical = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: { ...currentBefore, ...currentPatch }, historyRows: physicalPlan.finalRows });
            if (finalCanonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) fail();
        }
        const transition = buildEmployeeDepartureTransition({ currentEmployee: currentBefore,
            history: canonical.canonicalRows, departureDate: currentPatch.hmeromhnia_apoxorhshs });
        const departure = C.calendarDate(transition.departure);
        const withoutRevision = ({ updatedAt, ...row }) => row;
        const expectedRows = physicalPlan.beforeRows.map(row => ({ ...row,
            ...(String(row._id) === String(transition.terminalHistoryRow._id) ? { hmeromhnia_apoxorhshs: departure } : {}),
            ...(transition.clampProfileEnd && String(row._id) === String(transition.latestProfileRow._id)
                ? { hmeromhnia_isxyos_oron_ergasias_eos: departure } : {}) }));
        if (!A.equal(A.ordered(expectedRows).map(withoutRevision), A.ordered(physicalPlan.finalRows).map(withoutRevision))) fail();
        const allowedCurrent = new Set(['hmeromhnia_apoxorhshs', 'energos', 'employment_departure_restore',
            'hmeromhnia_isxyos_oron_ergasias_eos', ...BASE_ZERO_NORMALIZABLE_FIELDS]);
        if (Object.keys(currentPatch).some(field => !allowedCurrent.has(field) ||
            (BASE_ZERO_NORMALIZABLE_FIELDS.includes(field) && (currentPatch[field] !== 0 ||
                !departureMaintenanceValuesEqual(field, currentBefore[field], 0))))) fail();
        const expectedCurrentPatch = minimalSetPatch(currentBefore, {
            ...Object.fromEntries(BASE_ZERO_NORMALIZABLE_FIELDS.filter(field => Object.hasOwn(currentPatch, field))
                .map(field => [field, 0])), hmeromhnia_apoxorhshs: departure, energos: false,
            employment_departure_restore: { departure: transition.departure,
                terminal_id: String(transition.terminalHistoryRow._id), profile_id: String(transition.latestProfileRow._id),
                employee_end_clamped: Boolean(transition.clampEmployeeEnd), profile_end_clamped: Boolean(transition.clampProfileEnd),
                employee_end_before: currentBefore.hmeromhnia_isxyos_oron_ergasias_eos ?? null,
                profile_end_before: transition.latestProfileRow.hmeromhnia_isxyos_oron_ergasias_eos ?? null },
            ...(transition.clampEmployeeEnd ? { hmeromhnia_isxyos_oron_ergasias_eos: departure } : {})
        });
        if (!A.equal(currentPatch, expectedCurrentPatch)) fail();
    }
    if (controlledAutomaticReconstruction) {
        const A = AutomaticReconstruction;
        if (!session || !employeeMutationFences.get(session)?.has(JSON.stringify([
            ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)])) || !currentBefore ||
            String(currentBefore._id) !== String(employeeId) ||
            !EMPLOYEE_SCOPE_FIELDS.every(field => currentBefore[field] === filter[field]) ||
            Object.keys(currentPatch || {}).length || deleteCurrent || controlledLegacyOpenCycleCleanup ||
            controlledInvalidDepartureCorrection || controlledContractEndSegmentSync ||
            controlledDeferredAmbiguityDeparture || controlledUniqueSafeRepair ||
            controlledMultipleSafeResolution || controlledBusinessFactResolution || controlledUserConfirmedCorrection) {
            throw A.failure('BOUNDARY_FAILED');
        }
        A.assertAutomaticReconstructionBoundary({ plan: automaticReconstructionPlan,
            completeHistoryRows: automaticHistoryBefore, physicalPlan });
        if (!automaticAuditRecord || automaticAuditRecord.mutationSource !== A.OPERATION ||
            !A.equal(automaticAuditRecord.currentBefore, currentBefore) ||
            !A.equal(automaticAuditRecord.historyBefore, automaticHistoryBefore) ||
            !A.equal(automaticAuditRecord.historyAfter, physicalPlan.expectedRows) ||
            !A.equal(automaticAuditRecord.employeeScope, { ...filter, employee_id: currentBefore._id }) ||
            automaticAuditRecord.deletedLegacyHistoryIds.length ||
            !A.equal([...automaticAuditRecord.survivingHistoryIds].sort(), automaticHistoryBefore.map(row => String(row._id)).sort())) {
            throw A.failure('BOUNDARY_FAILED');
        }
        require('./employeeHistorySaveValidationService').assertEmployeeHistorySaveClean({
            scope: filter, currentEmployee: currentBefore,
            historyRows: maintenanceHistoryState(approvedHistoryInput, physicalPlan.expectedRows, currentBefore).historyRows,
            approvedHistoryInput });
        if (!await auditCollectionChecker({ connection })) throw A.failure('AUDIT_UNAVAILABLE', 503);
        for (const update of physicalPlan.rowsToUpdate) {
            let partition;
            try {
                partition = partitionHistoryUpdateReferences(await checkedHistoryReferences({
                    referenceChecker, connection, historyIds: [update.historyId], session }));
            } catch { throw A.failure('REFERENCE_CHECK_FAILED'); }
            if (partition.liveDereference.length) throw A.failure('REFERENCE_CHECK_FAILED');
        }
        for (const update of physicalPlan.rowsToUpdate) {
            const row = automaticHistoryBefore.find(item => String(item._id) === update.historyId);
            const result = await historyModel.updateOne({ ...filter, _id: row._id }, { $set: update.patch },
                { session, timestamps: false, upsert: false, runValidators: true });
            if (result.matchedCount !== 1) throw A.failure('FINAL_VERIFICATION_FAILED');
        }
        const createdAudit = await auditModel.create([automaticAuditRecord], { session });
        if (createdAudit?.length !== 1 || !createdAudit[0]) throw A.failure('AUDIT_FAILED');
        const persistedCurrent = await employeeModel.findOne({ ...filter, _id: employeeId })
            .select('+employee_profile_mutation_sequence').session(session).lean();
        const historyQuery = historyModel.find(filter);
        historyQuery.mongooseOptions({ includeRedundantHistoryArtifacts: true });
        const persistedHistory = await historyQuery.select('+history_reference_fence').session(session).lean();
        if (!A.equal(currentBefore, persistedCurrent) ||
            !A.equal(A.ordered(physicalPlan.expectedRows), A.ordered(persistedHistory))) throw A.failure('FINAL_VERIFICATION_FAILED');
        const finalPlan = planEmployeeHistoryAutomaticReconstruction({ scope: filter,
            currentEmployee: persistedCurrent, completeHistoryRows: persistedHistory,
            archiveAudits: approvedHistoryInput?.archiveAudits || [] });
        if (!A.isNoOp(finalPlan) || finalPlan.rowDiffs.length) throw A.failure('FINAL_VERIFICATION_FAILED');
        const historyStatus = A.historyCompletionStatus({ scope: filter, currentEmployee: persistedCurrent,
            completeHistoryRows: persistedHistory, plan: finalPlan, archiveAudits: approvedHistoryInput?.archiveAudits || [] });
        return { success: true, applied: true, changedRows: physicalPlan.rowsToUpdate.length,
            changedFields: automaticReconstructionPlan.rowDiffs.length,
            historyStatus, message: A.historyCompletionMessage(historyStatus, true) };
    }
    const saveValidation = require('./employeeHistorySaveValidationService');
    const historyWriteRequested = !deleteCurrent && (physicalPlan.rowsToInsert.length > 0 ||
        physicalPlan.rowsToDelete.length > 0 || physicalPlan.rowsToUpdate.length > 0);
    // The sealed settlement contract separately proves every original payload,
    // reference, active period and approval. Retiring only duplicate metadata
    // does not create a new set of payroll terms from legacy omissions.
    const metadataOnlySettlement = controlledSettlementSplit && !physicalPlan.rowsToInsert.length &&
        !physicalPlan.rowsToDelete.length && physicalPlan.rowsToUpdate.every(({ patch }) =>
            Object.keys(patch).every(field => ['employment_history_canonical_status',
                'employment_history_canonical_survivor_id', 'updatedAt'].includes(field)));
    // Existing lifecycle commands have their own typed transition, whole-cycle
    // coverage and immutable-reference postconditions. Closing/restoring only
    // recorded boundaries does not introduce salary or insurance terms.
    const lifecycleOnlyMutation = !physicalPlan.rowsToInsert.length && !physicalPlan.rowsToDelete.length &&
        [MUTATION_INTENTS.DEPARTURE, MUTATION_INTENTS.CANCEL_DEPARTURE,
            DEPARTURE_DATE_CORRECTION_OPERATION, INVALID_DEPARTURE_CORRECTION_OPERATION,
            DEFERRED_AMBIGUITY_DEPARTURE_OPERATION].includes(diagnostics?.operation) &&
        physicalPlan.rowsToUpdate.every(({ patch }) => Object.keys(patch).every(field =>
            ['hmeromhnia_apoxorhshs', 'hmeromhnia_isxyos_oron_ergasias_eos', 'updatedAt'].includes(field)));
    const strictHistorySave = historyWriteRequested && !metadataOnlySettlement && !lifecycleOnlyMutation;
    const insertingCurrent = !currentBefore;
    const expectedCurrentBeforeWrite = insertingCurrent
        ? { ...currentPatch } : { ...currentBefore, ...currentPatch };
    const controlledBoundaries = [controlledLegacyOpenCycleCleanup,
        controlledInvalidDepartureCorrection, controlledContractEndSegmentSync,
        controlledDeferredAmbiguityDeparture, controlledUniqueSafeRepair,
        controlledMultipleSafeResolution, controlledBusinessFactResolution,
        controlledUserConfirmedCorrection].filter(Boolean).length;
    if (controlledBoundaries > 1) {
        throw failure(controlledInvalidDepartureCorrection
            ? 'EMPLOYEE_HISTORY_INVALID_DEPARTURE_CORRECTION_INVALID_BOUNDARY'
            : 'EMPLOYEE_DEPARTURE_DATE_CORRECTION_INVALID_BOUNDARY');
    }
    if (controlledUserConfirmedCorrection) {
        const expectedUpdateIds = [...(userConfirmedCorrectionPlan?.changedHistoryIds || [])]
            .map(String).sort();
        const plannedUpdateIds = physicalPlan.rowsToUpdate.map(item => String(item.historyId)).sort();
        const exactPatches = physicalPlan.rowsToUpdate.every(item => {
            const expected = userConfirmedCorrectionPlan?.historyPatches?.[String(item.historyId)];
            const actual = Object.fromEntries(Object.entries(item.patch || {})
                .filter(([field]) => field !== 'updatedAt'));
            return expected && stableStringify(actual) === stableStringify(expected);
        });
        if (deleteCurrent || diagnostics?.operation !== USER_CONFIRMED_CORRECTION_OPERATION ||
            userConfirmedCorrectionPlan?.status !== USER_CONFIRMED_CORRECTION_PLAN_STATUSES.APPLICABLE ||
            diagnostics?.planFingerprint !== userConfirmedCorrectionPlan.planFingerprint ||
            stableStringify(currentPatch || {}) !==
                stableStringify(userConfirmedCorrectionPlan.currentPatch || {}) ||
            physicalPlan.rowsToDelete.length || !exactPatches ||
            physicalPlan.rowsToInsert.length !==
                (userConfirmedCorrectionPlan.insertedRows || []).length ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds)) {
            throw failure('EMPLOYEE_HISTORY_USER_CORRECTION_INVALID_BOUNDARY');
        }
    } else if (controlledBusinessFactResolution) {
        const expectedUpdateIds = [...(businessFactResolutionPlan?.changedHistoryIds || [])]
            .map(String).sort();
        const plannedUpdateIds = physicalPlan.rowsToUpdate.map(item => String(item.historyId)).sort();
        const expectedDeleteIds = [...(businessFactResolutionPlan?.physicalDeleteIds || [])]
            .map(String).sort();
        const plannedDeleteIds = physicalPlan.rowsToDelete.map(item => String(item.historyId)).sort();
        const exactPatches = physicalPlan.rowsToUpdate.every(item => {
            const expected = businessFactResolutionPlan?.historyPatches?.[String(item.historyId)];
            const actual = Object.fromEntries(Object.entries(item.patch || {})
                .filter(([field]) => field !== 'updatedAt'));
            return expected && stableStringify(actual) === stableStringify(expected);
        });
        if (deleteCurrent || diagnostics?.operation !== BUSINESS_FACT_RESOLUTION_OPERATION ||
            businessFactResolutionPlan?.status !== BUSINESS_FACT_RESOLUTION_PLAN_STATUSES.APPLICABLE ||
            diagnostics?.planFingerprint !== businessFactResolutionPlan.planFingerprint ||
            stableStringify(currentPatch || {}) !==
                stableStringify(businessFactResolutionPlan.currentPatch || {}) ||
            physicalPlan.rowsToInsert.length || !exactPatches ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds) ||
            stableStringify(plannedDeleteIds) !== stableStringify(expectedDeleteIds)) {
            throw failure('EMPLOYEE_HISTORY_BUSINESS_FACT_INVALID_BOUNDARY');
        }
    } else if (controlledMultipleSafeResolution) {
        const expectedUpdateIds = [...(multipleSafeResolutionPlan?.changedHistoryIds || [])]
            .map(String).sort();
        const plannedUpdateIds = physicalPlan.rowsToUpdate.map(item => String(item.historyId)).sort();
        const expectedDeleteIds = [...(multipleSafeResolutionPlan?.physicalDeleteIds || [])]
            .map(String).sort();
        const plannedDeleteIds = physicalPlan.rowsToDelete.map(item => String(item.historyId)).sort();
        const exactPatches = physicalPlan.rowsToUpdate.every(item => {
            const expected = multipleSafeResolutionPlan?.historyPatches?.[String(item.historyId)];
            const actual = Object.fromEntries(Object.entries(item.patch || {})
                .filter(([field]) => field !== 'updatedAt'));
            return expected && stableStringify(actual) === stableStringify(expected);
        });
        if (deleteCurrent || diagnostics?.operation !== MULTIPLE_SAFE_RESOLUTION_OPERATION ||
            multipleSafeResolutionPlan?.status !== MULTIPLE_SAFE_RESOLUTION_PLAN_STATUSES.APPLICABLE ||
            diagnostics?.planFingerprint !== multipleSafeResolutionPlan.planFingerprint ||
            stableStringify(currentPatch || {}) !==
                stableStringify(multipleSafeResolutionPlan.currentPatch || {}) ||
            physicalPlan.rowsToInsert.length || !exactPatches ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds) ||
            stableStringify(plannedDeleteIds) !== stableStringify(expectedDeleteIds)) {
            throw failure('EMPLOYEE_HISTORY_MULTIPLE_SAFE_INVALID_BOUNDARY');
        }
    } else if (controlledUniqueSafeRepair) {
        const expectedUpdateIds = [...(uniqueSafeRepairPlan?.changedHistoryIds || [])]
            .map(String).sort();
        const plannedUpdateIds = physicalPlan.rowsToUpdate.map(item => String(item.historyId)).sort();
        const exactPatches = physicalPlan.rowsToUpdate.every(item => {
            const expected = uniqueSafeRepairPlan?.historyPatches?.[String(item.historyId)];
            const actual = Object.fromEntries(Object.entries(item.patch || {})
                .filter(([field]) => field !== 'updatedAt'));
            return expected && stableStringify(actual) === stableStringify(expected);
        });
        const beforeIds = physicalPlan.beforeRows.map(row => String(row._id)).sort();
        const finalIds = physicalPlan.finalRows.map(row => String(row._id)).sort();
        if (deleteCurrent || diagnostics?.operation !== UNIQUE_SAFE_REPAIR_OPERATION ||
            uniqueSafeRepairPlan?.status !== UNIQUE_SAFE_REPAIR_PLAN_STATUSES.APPLICABLE ||
            diagnostics?.planFingerprint !== uniqueSafeRepairPlan.planFingerprint ||
            stableStringify(currentPatch || {}) !==
                stableStringify(uniqueSafeRepairPlan.currentPatch || {}) ||
            physicalPlan.rowsToDelete.length || physicalPlan.rowsToInsert.length || !exactPatches ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds) ||
            stableStringify(beforeIds) !== stableStringify(finalIds)) {
            throw failure('EMPLOYEE_HISTORY_UNIQUE_SAFE_REPAIR_INVALID_BOUNDARY');
        }
    } else if (controlledDeferredAmbiguityDeparture) {
        const expectedUpdateIds = [...(deferredAmbiguityDeparturePlan?.changedHistoryIds || [])]
            .map(String).sort();
        const plannedUpdateIds = physicalPlan.rowsToUpdate.map(item => String(item.historyId)).sort();
        const exactPatches = physicalPlan.rowsToUpdate.every(item => {
            const expected = deferredAmbiguityDeparturePlan?.historyPatches?.[String(item.historyId)];
            const actual = Object.fromEntries(Object.entries(item.patch || {})
                .filter(([field]) => field !== 'updatedAt'));
            return expected && stableStringify(actual) === stableStringify(expected);
        });
        const beforeIds = physicalPlan.beforeRows.map(row => String(row._id)).sort();
        const finalIds = physicalPlan.finalRows.map(row => String(row._id)).sort();
        if (deleteCurrent || diagnostics?.operation !== DEFERRED_AMBIGUITY_DEPARTURE_OPERATION ||
            deferredAmbiguityDeparturePlan?.status !==
                DEFERRED_AMBIGUITY_DEPARTURE_PLAN_STATUSES.APPLYABLE ||
            diagnostics?.planFingerprint !== deferredAmbiguityDeparturePlan.planFingerprint ||
            stableStringify(currentPatch || {}) !==
                stableStringify(deferredAmbiguityDeparturePlan.currentPatch) ||
            physicalPlan.rowsToDelete.length || physicalPlan.rowsToInsert.length || !exactPatches ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds) ||
            stableStringify(beforeIds) !== stableStringify(finalIds)) {
            throw failure('EMPLOYEE_DEPARTURE_DEFERRED_AMBIGUITY_INVALID_BOUNDARY');
        }
    } else if (controlledInvalidDepartureCorrection) {
        const targetId = String(invalidDepartureCorrectionPlan?.targetHistoryId || '');
        const targetBefore = physicalPlan.beforeRows.find(row => String(row._id) === targetId);
        const targetAfter = physicalPlan.finalRows.find(row => String(row._id) === targetId);
        const plannedUpdateIds = [...new Set(physicalPlan.rowsToUpdate
            .map(row => String(row.historyId)))].sort();
        const expectedUpdateIds = [...(invalidDepartureCorrectionPlan?.updateIds || [])]
            .map(String).sort();
        const targetUpdate = physicalPlan.rowsToUpdate.find(item =>
            String(item.historyId) === targetId);
        const targetPatch = Object.fromEntries(Object.entries(targetUpdate?.patch || {})
            .filter(([field]) => field !== 'updatedAt'));
        if (deleteCurrent || diagnostics?.operation !== INVALID_DEPARTURE_CORRECTION_OPERATION ||
            invalidDepartureCorrectionPlan?.status !== INVALID_DEPARTURE_PLAN_STATUSES.APPLYABLE ||
            diagnostics?.planFingerprint !== invalidDepartureCorrectionPlan.planFingerprint ||
            stableStringify(currentPatch) !==
                stableStringify(invalidDepartureCorrectionPlan.currentPatch) ||
            Object.keys(currentPatch || {}).length !== 1 ||
            currentPatch[INVALID_DEPARTURE_FIELD] !== null || !targetBefore || !targetAfter ||
            targetAfter[INVALID_DEPARTURE_FIELD] !== null ||
            physicalPlan.rowsToDelete.length || physicalPlan.rowsToInsert.length ||
            physicalPlan.rowsToUpdate.length !== 1 ||
            stableStringify(targetPatch) !==
                stableStringify({ [INVALID_DEPARTURE_FIELD]: null }) ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds)) {
            throw failure('EMPLOYEE_HISTORY_INVALID_DEPARTURE_CORRECTION_INVALID_BOUNDARY');
        }
    } else if (controlledContractEndSegmentSync) {
        const plannedUpdateIds = [...new Set(physicalPlan.rowsToUpdate
            .map(row => String(row.historyId)))].sort();
        const expectedUpdateIds = [...(contractEndSegmentSyncPlan?.changedHistoryIds || [])]
            .map(String).sort();
        const exactHistoryPatches = physicalPlan.rowsToUpdate.every(item => {
            const keys = Object.keys(item.patch || {}).filter(field => field !== 'updatedAt');
            return keys.length === 1 && keys[0] === CONTRACT_END_FIELD &&
                C.calendarDate(item.patch[CONTRACT_END_FIELD])?.getTime() ===
                    C.calendarDate(contractEndSegmentSyncPlan?.diagnostics?.newContractEnd)?.getTime();
        });
        const currentPatchValid = contractEndSegmentSyncCurrentPatch &&
            stableStringify(currentPatch || {}) ===
                stableStringify(contractEndSegmentSyncCurrentPatch);
        const beforeIds = physicalPlan.beforeRows.map(row => String(row._id)).sort();
        const finalIds = physicalPlan.finalRows.map(row => String(row._id)).sort();
        if (deleteCurrent || diagnostics?.operation !== CONTRACT_END_SEGMENT_SYNC_OPERATION ||
            ![CONTRACT_END_CORRECTION_PLAN_STATUSES.APPLYABLE,
                CONTRACT_END_CORRECTION_PLAN_STATUSES.APPLYABLE_PARTIAL_SEGMENT_SYNC]
                .includes(contractEndSegmentSyncPlan?.status) ||
            diagnostics?.planFingerprint !== contractEndSegmentSyncPlan?.planFingerprint ||
            !currentPatchValid || physicalPlan.rowsToDelete.length ||
            physicalPlan.rowsToInsert.length || !exactHistoryPatches ||
            stableStringify(plannedUpdateIds) !== stableStringify(expectedUpdateIds) ||
            stableStringify(beforeIds) !== stableStringify(finalIds)) {
            throw failure('EMPLOYEE_CONTRACT_END_SEGMENT_SYNC_INVALID_BOUNDARY');
        }
    } else if (controlledLegacyOpenCycleCleanup) {
        if (deleteCurrent || diagnostics?.operation !== 'LEGACY_OPEN_CYCLE_CLEANUP' ||
            Object.keys(currentPatch || {}).length) {
            throw failure('EMPLOYEE_LEGACY_OPEN_CYCLE_CLEANUP_INVALID_BOUNDARY');
        }
    } else if (controlledUnifiedHireCorrection) {
        if(deleteCurrent || diagnostics?.operation!=='EMPLOYEE_HISTORY_SAFE_CORRECTION' || diagnostics?.intent!=='RECONCILE_HISTORY')throw failure('EMPLOYEE_HISTORY_HIRE_CORRECTION_UNSAFE');
        require('./employeeHistoryUnifiedCorrectionService').assertUnifiedHireCorrection({currentBefore,historyBefore:physicalPlan.beforeRows,
            currentAfter:expectedCurrentBeforeWrite,historyAfter:physicalPlan.finalRows,proof:controlledUnifiedHireCorrection});
    } else if (!deleteCurrent) {
        assertOpenCycleHireGuard({
            currentBefore,
            historyBefore: physicalPlan.beforeRows,
            currentAfter: expectedCurrentBeforeWrite,
            historyAfter: physicalPlan.finalRows
        });
    }
    // Validate the proposed final state after the existing authorization/proof
    // boundaries. A repair must not require its *input* history to be CLEAN.
    const proposedSaveInspection = strictHistorySave ? saveValidation.inspectEmployeeHistorySave({ scope: filter,
        currentEmployee: expectedCurrentBeforeWrite,
        historyRows: maintenanceHistoryState(approvedHistoryInput, physicalPlan.finalRows, expectedCurrentBeforeWrite).historyRows,
        approvedHistoryInput }) : null;
    // The trusted coordinated proof above already binds the complete physical
    // plan. Reuse its strict historical semantics; legacy current-sync can
    // otherwise rebuild that plan and drop its retained referenced originals.
    const strictSettlementVerification = controlledSettlementSplit?.fresh?.proposal?.version ===
        require('./employeeHistoryCoordinatedSettlementContract').VERSION;
    const postMutationCanonical = canonicalizeEmployeeHistory({ scope: filter,
        currentEmployee: expectedCurrentBeforeWrite,
        historyRows: maintenanceHistoryState(approvedHistoryInput, physicalPlan.finalRows, expectedCurrentBeforeWrite).historyRows,
        strictProfileEvidence: strictSettlementVerification });
    if (strictSettlementVerification && (postMutationCanonical.status !== CANONICAL_STATUSES.CLEAN ||
        postMutationCanonical.cleanupRequired || !postMutationCanonical.idempotent)) {
        throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
    }
    if (controlledUserConfirmedCorrection &&
        (postMutationCanonical.status !== CANONICAL_STATUSES.CLEAN ||
        postMutationCanonical.cleanupRequired || !postMutationCanonical.idempotent)) {
        throw failure('EMPLOYEE_HISTORY_USER_CORRECTION_SIMULATION_FAILED');
    }
    if (!controlledDeferredAmbiguityDeparture &&
        postMutationCanonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
        const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
        error.canonicalReason = postMutationCanonical.diagnostics?.reason;
        throw error;
    }
    if (!controlledDeferredAmbiguityDeparture && !controlledUserConfirmedCorrection && !controlledReconstructedDeparture && !controlledMaintenancePreservesHistory &&
        postMutationCanonical.cleanupRequired) {
        physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: physicalPlan.beforeRows,
            desiredRows: postMutationCanonical.canonicalRows, historyModel,
            historyDocumentFactory,
            replacementByDeletedId: postMutationCanonical.replacementByDeletedId });
    }
    if (targetedHistoryId) {
        const expectedTarget = physicalPlan.finalRows.find(row =>
            normalizedHistoryId(row._id) === normalizedHistoryId(targetedHistoryId));
        if (expectedTarget) targetedPatch = Object.fromEntries(Object.keys(targetedPatch)
            .map(field => [field, expectedTarget[field]]));
    }
    const proposedDeletedIds = physicalPlan.rowsToDelete.map(row => row.historyId);
    // Preview never fences or mutates History. Cleanup/deletion requires its
    // separately authorized path and cannot offer an employee-only confirmation.
    if (readOnlyMaintenanceInspection && proposedDeletedIds.length) throw failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
    let deletedIds = [...proposedDeletedIds];
    let deleteFilter = buildScopedHistoryDeleteFilter(filter, deletedIds);
    const referencedRedundant = [];
    if (controlledReconstructedDeparture && (physicalPlan.rowsToDelete.length ||
        physicalPlan.rowsToInsert.length || diagnostics?.operation !== MUTATION_INTENTS.DEPARTURE ||
        physicalPlan.rowsToUpdate.some(({ patch }) => Object.keys(patch).some(field =>
            !['hmeromhnia_apoxorhshs', 'hmeromhnia_isxyos_oron_ergasias_eos', 'updatedAt'].includes(field))))) {
        throw AutomaticReconstruction.failure('BOUNDARY_FAILED');
    }
    const auditRequired = historyWriteRequested || controlledReconstructedDeparture || canonicalRepairRequired || proposedDeletedIds.length > 0 ||
        controlledDeferredAmbiguityDeparture || controlledInvalidDepartureCorrection ||
        controlledUniqueSafeRepair || controlledMultipleSafeResolution ||
        controlledBusinessFactResolution || controlledUserConfirmedCorrection;
    let pendingAuditRecord = null;
    if (auditRequired) {
        let auditCollectionExists;
        try {
            auditCollectionExists = await auditCollectionChecker({ connection });
        } catch {
            throw failure('EMPLOYEE_HISTORY_AUDIT_COLLECTION_CHECK_FAILED');
        }
        if (!auditCollectionExists) throw failure('EMPLOYEE_HISTORY_AUDIT_COLLECTION_MISSING');
    }
    if (proposedDeletedIds.length) {
        const fenced = await historyModel.updateMany(deleteFilter, {
            $inc: { [HISTORY_REFERENCE_FENCE_FIELD]: 1 }
        }, { session });
        if (fenced.matchedCount !== deletedIds.length) {
            throw failure('EMPLOYEE_PROFILE_HISTORY_STALE');
        }
        for (const historyId of proposedDeletedIds) {
            let references;
            try {
                references = await checkedHistoryReferences({ referenceChecker, connection,
                    historyIds: [historyId], session });
            } catch {
                throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
            }
            if (!references.length) continue;
            if (controlledMultipleSafeResolution || controlledBusinessFactResolution ||
                controlledUserConfirmedCorrection) {
                if (controlledUserConfirmedCorrection) {
                    throw failure('EMPLOYEE_HISTORY_USER_CORRECTION_STALE');
                }
                throw failure(controlledBusinessFactResolution
                    ? 'EMPLOYEE_HISTORY_BUSINESS_FACT_STALE'
                    : 'EMPLOYEE_HISTORY_MULTIPLE_SAFE_STALE');
            }
            const deletion = physicalPlan.rowsToDelete.find(item => item.historyId === historyId);
            if (!deletion?.survivingHistoryId) {
                const error = failure('EMPLOYEE_HISTORY_REFERENCED_DELETE_FORBIDDEN');
                error.references = references;
                throw error;
            }
            const stored = physicalPlan.beforeRows.find(row => String(row._id) === historyId);
            if (!stored) throw failure('EMPLOYEE_PROFILE_HISTORY_STALE');
            const patch = {
                [REDUNDANT_STATUS_FIELD]: REDUNDANT_REFERENCED,
                [REDUNDANT_SURVIVOR_FIELD]: deletion.survivingHistoryId,
                updatedAt: nextHistoryRevision(stored.updatedAt)
            };
            physicalPlan.rowsToUpdate.push({ historyId, patch });
            physicalPlan.finalRows.push({ ...stored, ...patch });
            referencedRedundant.push({ historyId,
                survivingHistoryId: deletion.survivingHistoryId, references });
        }
        const retained = new Set(referencedRedundant.map(item => item.historyId));
        physicalPlan.rowsToDelete = physicalPlan.rowsToDelete.filter(item => !retained.has(item.historyId));
        deletedIds = physicalPlan.rowsToDelete.map(item => item.historyId);
        deleteFilter = buildScopedHistoryDeleteFilter(filter, deletedIds);
    }
    const updateIds = physicalPlan.rowsToUpdate.map(row => row.historyId);
    const referencedUpdates = [];
    if (updateIds.length) {
        for (const historyId of updateIds) {
            let references;
            try {
                references = await checkedHistoryReferences({ referenceChecker, connection,
                    historyIds: [historyId], session });
            } catch {
                throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
            }
            let partitioned;
            try {
                partitioned = partitionHistoryUpdateReferences(references);
            } catch {
                throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
            }
            if (controlledBusinessFactResolution || controlledUserConfirmedCorrection) {
                const expected = (controlledUserConfirmedCorrection
                    ? userConfirmedCorrectionPlan : businessFactResolutionPlan)
                    ?.referenceClassifications?.[String(historyId)];
                const actual = { count: partitioned.frozenProvenance.length,
                    collections: [...new Set(partitioned.frozenProvenance
                        .map(reference => String(reference.collection)))].sort() };
                if (!expected || partitioned.liveDereference.length ||
                    stableStringify(expected) !== stableStringify(actual)) {
                    throw failure(controlledUserConfirmedCorrection
                        ? 'EMPLOYEE_HISTORY_USER_CORRECTION_STALE'
                        : 'EMPLOYEE_HISTORY_BUSINESS_FACT_STALE');
                }
            }
            if (!references.length) continue;
            if (partitioned.liveDereference.length) {
                const error = failure('EMPLOYEE_HISTORY_REFERENCED_UPDATE_REQUIRES_REPLACEMENT');
                error.references = partitioned.liveDereference;
                throw error;
            }
            referencedUpdates.push({ historyId, references: partitioned.frozenProvenance });
        }
    }
    // Preserve reference/audit safety errors before reporting incomplete terms.
    // The original proposal was inspected before any canonical normalization;
    // it cannot become acceptable through a silent cleanup below.
    if (readOnlyMaintenanceInspection) return { inspection: proposedSaveInspection ||
        saveValidation.inspectEmployeeHistorySave({ scope: filter, currentEmployee: expectedCurrentBeforeWrite,
            historyRows: maintenanceHistoryState(approvedHistoryInput, physicalPlan.finalRows, expectedCurrentBeforeWrite).historyRows,
            approvedHistoryInput, includeIssueDetails: true }) };
    if (strictHistorySave && !require('./employeeHistoryArchiveStateService').managementReady(proposedSaveInspection))
        throw saveValidation.historySaveFailure(proposedSaveInspection);
    if (auditRequired) {
        const auditDiagnostics = controlledInvalidDepartureCorrection ? {
            ...diagnostics,
            targetHistoryId: invalidDepartureCorrectionPlan.targetHistoryId,
            previousDeparture: invalidDepartureCorrectionPlan.previousDeparture,
            newDeparture: null,
            currentEmployeeDepartureCleared: true,
            canonicalUpdateIds: [...new Set(physicalPlan.rowsToUpdate
                .map(row => String(row.historyId)))].sort(),
            survivingHistoryIds: physicalPlan.finalRows.map(row => String(row._id)).sort(),
            referencedRedundant,
            referencedUpdates
        } : { ...diagnostics, referencedRedundant, referencedUpdates };
        pendingAuditRecord = {
            employeeScope: { ...filter, employee_id: currentBefore?._id || employeeId },
            repairedAt: new Date(),
            currentBefore: auditProjection(currentBefore || {}),
            historyBefore: physicalPlan.beforeRows.map(auditProjection),
            historyAfter: physicalPlan.finalRows.map(auditProjection),
            survivingHistoryIds: physicalPlan.finalRows.map(row => String(row._id)),
            deletedLegacyHistoryIds: deletedIds,
            mutationSource: diagnostics?.operation || 'EMPLOYEE_MAINTENANCE_SAVE',
            diagnostics: auditDiagnostics
        };
        if (!auditAfterMutation) {
            const created = await auditModel.create([pendingAuditRecord], { session });
            if (controlledReconstructedDeparture && (created?.length !== 1 || !created[0])) {
                throw AutomaticReconstruction.failure('AUDIT_FAILED');
            }
            pendingAuditRecord = null;
        }
    }
    let createdCurrent = null;
    if (deleteCurrent) {
        const deleted = await employeeModel.deleteOne({ ...filter, _id: employeeId }, { session });
        if (deleted.deletedCount !== 1) throw failure('EMPLOYEE_PROFILE_STALE');
    } else if (insertingCurrent) {
        const created = await employeeModel.create([expectedCurrentBeforeWrite], { session });
        if (!created?.[0]) throw failure('EMPLOYEE_PROFILE_STALE');
        createdCurrent = typeof created[0].toObject === 'function'
            ? created[0].toObject() : { ...created[0] };
    } else if (Object.keys(currentPatch).length) {
        const result = await employeeModel.updateOne({ ...filter, _id: employeeId },
            { $set: currentPatch }, controlledSettlementSplit ? { session, timestamps: false } : { session });
        if (result.matchedCount !== 1) throw failure('EMPLOYEE_PROFILE_STALE');
    }
    for (const item of physicalPlan.rowsToUpdate) {
        const result = await historyModel.updateOne({ ...filter, _id: item.historyId },
            { $set: item.patch }, { session });
        if (result.matchedCount !== 1) throw failure('EMPLOYEE_PROFILE_HISTORY_STALE');
    }
    if (deleteFilter) {
        const result = await historyModel.deleteMany(deleteFilter, { session });
        if (result.deletedCount !== deletedIds.length) throw failure('EMPLOYEE_PROFILE_HISTORY_STALE');
    }
    const inserted = [];
    for (const record of physicalPlan.rowsToInsert) {
        const historyDocument = historyDocumentFactory
            ? historyDocumentFactory(record)
            : typeof historyModel === 'function' ? new historyModel(record) : record;
        const created = await historyModel.create([historyDocument], { session });
        if (controlledSettlementSplit && (created?.length !== 1 || !created[0])) {
            require('./employeeHistoryAutomaticSettlementPreparationContract').fail('INSERT_FAILED');
        }
        inserted.push(created[0]);
    }
    if (pendingAuditRecord) await auditModel.create([pendingAuditRecord], { session });
    const expectedCurrent = createdCurrent || { ...currentBefore, ...currentPatch };
    let verified;
    if (deleteCurrent) {
        const [persistedCurrent, persistedHistory] = await Promise.all([
            employeeModel.findOne({ ...filter, _id: employeeId }).session(session).lean(),
            completeHistoryLean(historyModel, filter, session)
        ]);
        const rebuilt = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: persistedCurrent, historyRows: persistedHistory });
        if (persistedCurrent || persistedHistory.length ||
            rebuilt.status !== CANONICAL_STATUSES.CLEAN || rebuilt.cleanupRequired) {
            throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
        }
        verified = { current: null, history: [], rebuilt };
    } else {
        verified = await verifyFinalMutationState({ filter, employeeId, session, employeeModel,
            historyModel, expectedCurrent, expectedHistory: physicalPlan.finalRows,
            targetedHistoryId, targetedPatch,
            allowHistoricalAmbiguity: controlledDeferredAmbiguityDeparture || controlledReconstructedDeparture || controlledMaintenancePreservesHistory,
            settlementSplitVerification: Boolean(controlledSettlementSplit), strictSettlementVerification, approvedHistoryInput });
        if (strictHistorySave) saveValidation.assertEmployeeHistorySaveClean({ scope: filter,
            currentEmployee: verified.current,
            historyRows: maintenanceHistoryState(approvedHistoryInput, verified.history, verified.current).historyRows,
            approvedHistoryInput });
        if (controlledDeferredAmbiguityDeparture) {
            const postcondition = verifyDepartureWithDeferredHistoryAmbiguity({
                plan: deferredAmbiguityDeparturePlan,
                currentBefore,
                historyBefore: physicalPlan.beforeRows,
                currentAfter: verified.current,
                historyAfter: verified.history
            });
            if (!postcondition.ok) {
                const error = failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
                error.verificationReason = postcondition.reason;
                throw error;
            }
            verified.deferredAmbiguityDeparturePostcondition = postcondition;
        } else if (controlledUserConfirmedCorrection) {
            const canonical = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: verified.history });
            const second = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: canonical.canonicalRows });
            if (canonical.status !== CANONICAL_STATUSES.CLEAN || canonical.cleanupRequired ||
                !canonical.idempotent || canonical.rowsToDelete.length ||
                canonical.rowsToInsert.length || canonical.rowsToUpdate.length ||
                Object.keys(canonical.employeePatch || {}).length ||
                second.status !== CANONICAL_STATUSES.CLEAN || second.cleanupRequired ||
                !second.idempotent || stableStringify(second.canonicalRows) !==
                    stableStringify(canonical.canonicalRows)) {
                throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
            }
        } else if (controlledBusinessFactResolution) {
            const canonical = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: verified.history });
            const second = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: canonical.canonicalRows });
            const expectedDeparture = C.calendarDate(
                businessFactResolutionPlan.currentPatch.hmeromhnia_apoxorhshs)?.getTime() ?? null;
            const actualDeparture = C.calendarDate(
                verified.current?.hmeromhnia_apoxorhshs)?.getTime() ?? null;
            if (actualDeparture !== expectedDeparture ||
                verified.current?.energos !== businessFactResolutionPlan.currentPatch.energos ||
                canonical.status !== CANONICAL_STATUSES.CLEAN || canonical.cleanupRequired ||
                !canonical.idempotent || canonical.rowsToDelete.length ||
                canonical.rowsToInsert.length || canonical.rowsToUpdate.length ||
                Object.keys(canonical.employeePatch || {}).length ||
                second.status !== CANONICAL_STATUSES.CLEAN || second.cleanupRequired ||
                !second.idempotent || stableStringify(second.canonicalRows) !==
                    stableStringify(canonical.canonicalRows)) {
                throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
            }
        } else if (controlledUniqueSafeRepair) {
            const canonical = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: verified.history });
            const second = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: canonical.canonicalRows });
            const persistedIds = verified.history.map(row => String(row._id)).sort();
            const plannedIds = uniqueSafeRepairPlan.desiredHistoryRows
                .map(row => String(row._id)).sort();
            if (canonical.status !== CANONICAL_STATUSES.CLEAN || canonical.cleanupRequired ||
                !canonical.idempotent || canonical.rowsToDelete.length ||
                canonical.rowsToInsert.length || canonical.rowsToUpdate.length ||
                Object.keys(canonical.employeePatch || {}).length ||
                second.status !== CANONICAL_STATUSES.CLEAN || second.cleanupRequired ||
                !second.idempotent || stableStringify(second.canonicalRows) !==
                    stableStringify(canonical.canonicalRows) ||
                stableStringify(persistedIds) !== stableStringify(plannedIds)) {
                throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
            }
        } else if (controlledInvalidDepartureCorrection) {
            const persistedTarget = verified.history.find(row => String(row._id) ===
                String(invalidDepartureCorrectionPlan.targetHistoryId));
            const canonical = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: verified.history });
            const second = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: canonical.canonicalRows });
            if (!persistedTarget || persistedTarget[INVALID_DEPARTURE_FIELD] !== null ||
                verified.current?.[INVALID_DEPARTURE_FIELD] !== null ||
                canonical.status !== CANONICAL_STATUSES.CLEAN || canonical.cleanupRequired ||
                !canonical.idempotent || second.status !== CANONICAL_STATUSES.CLEAN ||
                second.cleanupRequired || !second.idempotent ||
                stableStringify(second.canonicalRows) !== stableStringify(canonical.canonicalRows)) {
                throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
            }
        } else if (controlledContractEndSegmentSync) {
            const canonical = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: verified.history });
            const second = canonicalizeEmployeeHistory({ scope: filter,
                currentEmployee: verified.current, historyRows: canonical.canonicalRows });
            const segmentIds = new Set(contractEndSegmentSyncPlan.targetSegmentHistoryIds);
            const requestedTime = C.calendarDate(
                contractEndSegmentSyncPlan.diagnostics.newContractEnd)?.getTime() ?? null;
            const segmentConsistent = verified.history.filter(row => segmentIds.has(String(row._id)))
                .every(row => (C.calendarDate(row[CONTRACT_END_FIELD])?.getTime() ?? null) ===
                    requestedTime);
            if (!segmentConsistent || canonical.status !== CANONICAL_STATUSES.CLEAN ||
                canonical.cleanupRequired || !canonical.idempotent ||
                second.status !== CANONICAL_STATUSES.CLEAN || second.cleanupRequired ||
                !second.idempotent || stableStringify(second.canonicalRows) !==
                    stableStringify(canonical.canonicalRows)) {
                throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
            }
        }
    }
    return { inserted, verified, auditWritten: auditRequired,
        updated: physicalPlan.rowsToUpdate.length, deleted: deletedIds.length,
        referencedRedundant, referencedUpdates };
}
// Private session sharing keeps all accepted history operations in one transaction.
const ACTIVE_SESSION = Symbol('employeeProfileTransaction');
const EDITOR_OPERATION = Symbol('historyEditorOperation');
const REHIRE_OPERATION = Symbol('employeeRehireOperation');
const PREMUTATION_HISTORY_PATCHES = Symbol('preMutationHistoryPatches');
const PLANNING_STATE = Symbol('employeeProfilePlanningState');

function withoutHireEventFlag(patch) {
    if (!patch) return patch;
    return Object.fromEntries(Object.entries(patch).filter(([field]) =>
        field !== 'afora_proslhpsh'));
}

function assertGenericHireFlagPatch(target, maintenance = {}) {
    if (!target) return;
    for (const patch of [maintenance.historyChanges, maintenance.submittedHistoryChanges,
        maintenance.employeeChanges]) {
        if (patch?.afora_proslhpsh !== undefined &&
            patch.afora_proslhpsh !== (target.afora_proslhpsh === true)) {
            throw failure('EMPLOYEE_HISTORY_HIRE_FLAG_SERVER_OWNED');
        }
    }
}

function assertGenericHireFlagsUnchanged(beforeRows, afterRows) {
    const beforeById = new Map(beforeRows.map(row => [String(row._id), row]));
    for (const row of afterRows) {
        const before = beforeById.get(String(row._id));
        if (before && (row.afora_proslhpsh === true) !== (before.afora_proslhpsh === true)) {
            throw failure('EMPLOYEE_HISTORY_HIRE_FLAG_SERVER_OWNED');
        }
    }
}

function applyFinalPlanInMemory({ physicalPlan, currentBefore, currentPatch, filter,
    targetedHistoryId = null, targetedPatch = {}, historyModel,
    historyDocumentFactory = null, planningState }) {
    const plannedPatch = planningState.normalizeCurrentPatch
        ? planningState.normalizeCurrentPatch(currentPatch) : currentPatch;
    const expectedCurrent = currentBefore
        ? { ...currentBefore, ...plannedPatch } : { ...plannedPatch };
    // An editor batch is one logical mutation. Intermediate states can be
    // intentionally incomplete (for example delete-current followed by its
    // replacement), so canonicalize only the complete final batch below.
    const planned = physicalPlan;
    if (targetedHistoryId) {
        const target = planned.finalRows.find(row => normalizedHistoryId(row._id) ===
            normalizedHistoryId(targetedHistoryId));
        if (!target || Object.entries(targetedPatch).some(([field, value]) =>
            JSON.stringify(storedComparable(target[field])) !==
                JSON.stringify(storedComparable(value)))) {
            throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
        }
    }
    planningState.executionSteps?.push({ ...arguments[0], planningState: undefined });
    planningState.current = expectedCurrent;
    planningState.history = planned.finalRows;
    const beforeIds = new Set(planned.beforeRows.map(row => normalizedHistoryId(row._id)));
    return { inserted: planned.finalRows.filter(row => !beforeIds.has(normalizedHistoryId(row._id))),
        verified: { current: expectedCurrent, history: planned.finalRows, rebuilt: null },
        auditWritten: false, updated: planned.rowsToUpdate.length,
        deleted: planned.rowsToDelete.length, referencedRedundant: [], referencedUpdates: [],
        physicalPlan: planned };
}

function applyOrExecuteFinalMutationPlan(options, planningState) {
    return planningState
        ? applyFinalPlanInMemory({ ...options, planningState })
        : executeFinalMutationPlan(options);
}

// Only the private composite planner can queue this step, after Maintenance
// has resolved NO_HISTORY_CHANGE. Automatic reconstruction owns the complete
// History batch; an Employee-only Save must not add implicit legacy cleanup.
async function executeReconstructionCurrentOnlySave(step) {
    const { physicalPlan, currentPatch, filter, employeeId, session,
        employeeModel, historyModel } = step;
    const A = AutomaticReconstruction;
    // Reconstruction's planned rows include this select:false metadata. Read
    // the same complete documents; keep full typed parity, including the fence.
    if (!session || !employeeMutationFences.get(session)?.has(JSON.stringify([
        ...EMPLOYEE_SCOPE_FIELDS.map(field => String(filter[field])), String(employeeId)])) ||
        physicalPlan.rowsToUpdate.length || physicalPlan.rowsToInsert.length ||
        physicalPlan.rowsToDelete.length || step.canonicalRepairRequired ||
        !A.equal(A.ordered(physicalPlan.beforeRows), A.ordered(physicalPlan.finalRows)) ||
        !A.equal(A.ordered(physicalPlan.beforeRows),
            A.ordered(await completeHistoryLean(historyModel, filter, session, '+history_reference_fence')))) {
        throw A.failure('BOUNDARY_FAILED');
    }
    if (Object.keys(currentPatch).length) {
        const result = await employeeModel.updateOne({ ...filter, _id: employeeId },
            { $set: currentPatch }, { session });
        if (result.matchedCount !== 1) throw failure('EMPLOYEE_PROFILE_STALE');
    }
    // The composite caller rereads both collections and verifies their exact
    // planned state and the automatic planner's NO_OP before committing.
}
// Transaction-attempt metadata only: the persisted Employee write is the fence.
// Reset on every driver callback retry; never reuse an earlier attempt's marker.
const employeeMutationFences = new WeakMap();
const EMPLOYEE_MUTATION_SEQUENCE = 'employee_profile_mutation_sequence';

async function acquireEmployeeMutationFence({ filter, employeeId, employeeModel,
    session, notFoundCode = 'EMPLOYEE_PROFILE_NOT_FOUND' }) {
    const acquired = employeeMutationFences.get(session);
    if (!acquired) throw failure('EMPLOYEE_PROFILE_TRANSACTIONS_UNAVAILABLE');
    // Legacy internal callers can identify by scope. Read identity only, never
    // the business state used for planning, before the exact scoped write.
    const id = employeeId || (await requestScopedLean(
        employeeModel.findOne(filter), session, '_id'))?._id;
    if (!id) throw failure(notFoundCode);
    const identity = JSON.stringify([...EMPLOYEE_SCOPE_FIELDS.map(field =>
        String(filter[field])), String(id)]);
    if (!acquired.has(identity)) {
        const fenced = await employeeModel.updateOne({ ...filter, _id: id }, {
            $inc: { [EMPLOYEE_MUTATION_SEQUENCE]: 1 }
        }, { session, timestamps: false });
        if (fenced.matchedCount !== 1) throw failure(notFoundCode);
        acquired.add(identity);
    }
    return id;
}

async function inProfileTransaction(connection, capabilityProbe, work, activeSession = null, transactionOptions = undefined) {
    if (activeSession) return work(activeSession);
    let capable = false;
    try { capable = await SaveTiming.measure('transaction.capability', () => capabilityProbe(connection)); } catch { capable = false; }
    if (!capable) throw failure('EMPLOYEE_PROFILE_TRANSACTIONS_UNAVAILABLE');
    const session = await SaveTiming.measure('transaction.session_start', () => connection.startSession());
    const stopTransaction = SaveTiming.start('transaction.total');
    let stopCompletion, attempts = 0;
    try {
        let result;
        await session.withTransaction(async () => {
            stopCompletion?.();
            attempts++;
            const stopBody = SaveTiming.start('transaction.body');
            employeeMutationFences.set(session, new Set());
            try { result = await work(session); }
            finally {
                employeeMutationFences.delete(session);
                stopBody();
                stopCompletion = SaveTiming.start('transaction.completion');
            }
        }, transactionOptions);
        return result;
    } finally {
        stopCompletion?.();
        stopTransaction(attempts);
        await SaveTiming.measure('transaction.session_end', () => session.endSession());
    }
}
// Detached preparation; only the existing writer can decide whether to execute.
// Split plans execute only inside the guarded synthetic transaction below.
// Reuse the same physical planner as writeEmployeeEmploymentHistoryOperations,
// without opening a session, checking capabilities or executing any mutation.
function prepareEmployeeEmploymentHistorySettlement(options = {}) {
    const S = require('./employeeHistoryAutomaticSettlementPreparationContract');
    const fingerprint = S.assertApprovedSettlement(options);
    const { proposal, completeHistoryRows, protectedReferenceSummary,
        scope, employeeId, actorUserId } = S.clone(options);
    const now = options.now === undefined ? new Date() : new Date(options.now);
    if (!Number.isFinite(now.getTime())) S.fail('INVALID_REQUEST');
    const coordinated = proposal.version === require('./employeeHistoryCoordinatedSettlementContract').VERSION;
    if (coordinated || proposal.version === require('./employeeHistoryPeriodSplitPreviewService').PERIOD_SPLIT_VERSION) {
        const beforeIds = new Set(completeHistoryRows.map(row => String(row._id)));
        const newRows = proposal.proposedRows.filter(row => !beforeIds.has(String(row._id))).sort((left, right) =>
            new Date(left.hmeromhnia_isxyos_oron_ergasias_apo) - new Date(right.hmeromhnia_isxyos_oron_ergasias_apo) ||
            String(left._id).localeCompare(String(right._id)));
        const allocationRows = [...completeHistoryRows], assignments = new Map();
        for (const row of newRows) {
            const identity = nextHistoryInsertIdentity(allocationRows, IstorikoProslhpseonAllagonModel);
            assignments.set(String(row._id), identity);
            allocationRows.push(identity);
        }
        const desiredRows = proposal.proposedRows.map(row => {
            const identity = assignments.get(String(row._id));
            if (identity) return { ...row, ...identity, createdAt: now, updatedAt: now };
            const replacement = assignments.get(String(row[REDUNDANT_SURVIVOR_FIELD]));
            return replacement ? { ...row, [REDUNDANT_SURVIVOR_FIELD]: replacement._id } : row;
        });
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: completeHistoryRows,
            desiredRows, historyModel: IstorikoProslhpseonAllagonModel, now,
            ...(coordinated ? { historyDocumentFactory: require('./employeeHistoryCoordinatedSettlementContract').coordinatedHistoryDocument } : {}) });
        // Mongoose initializes this technical field when it inserts a document.
        // Include it in the exact approved physical state, only for new split rows.
        const versionKey = IstorikoProslhpseonAllagonModel.schema.options.versionKey;
        if (versionKey) for (const row of physicalPlan.rowsToInsert) row[versionKey] = 0;
        S.assertSettlementPhysicalPlan({ proposal, completeHistoryRows, protectedReferenceSummary,
            physicalPlan, expectedRows: physicalPlan.finalRows, now, splitOptions: options });
        return { version: S.PREPARATION_VERSION, mode: 'PREPARATION_ONLY', kind: coordinated ? 'COORDINATED' : 'PERIOD_SPLIT', executionEnabled: false,
            authorizationVerified: false, requiresTransactionalRevalidation: true, requiresWriterContractExtension: false, syntheticExecutionOnly: true,
            scope, employeeId, actorUserId, approvalFingerprint: fingerprint, preparedAt: now,
            physicalPlanFingerprint: AutomaticReconstruction.hash(physicalPlan), currentPatch: S.clone(proposal.currentPatch || {}), physicalPlan };
    }
    const replacementByDeletedId = Object.fromEntries(proposal.redundantRows.map(item =>
        [item.historyId, item.survivingHistoryId]));
    const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: completeHistoryRows,
        desiredRows: proposal.proposedRows, historyModel: IstorikoProslhpseonAllagonModel,
        replacementByDeletedId, now });
    const expectedRows = proposal.proposedRows.map(row =>
        castPlannedHistoryRow(row, IstorikoProslhpseonAllagonModel));
    S.assertSettlementPhysicalPlan({ proposal, completeHistoryRows, protectedReferenceSummary,
        physicalPlan, expectedRows, now });
    return { version: S.PREPARATION_VERSION, mode: 'PREPARATION_ONLY', executionEnabled: false,
        authorizationVerified: false, requiresTransactionalRevalidation: true,
        scope, employeeId, actorUserId, approvalFingerprint: fingerprint,
        physicalPlanFingerprint: AutomaticReconstruction.hash(physicalPlan),
        currentPatch: {}, physicalPlan };
}

// One transaction engine for startup-issued normal/DEV and isolated-test capabilities.
// Callers cannot inject connections or models.
async function applyEmployeeEmploymentHistorySettlementInSyntheticStore(options = {}) {
    const S = require('./employeeHistoryAutomaticSettlementPreparationContract');
    const A = AutomaticReconstruction;
    const allowed = ['syntheticStore', 'scope', 'employeeId', 'actorUserId', 'approval', 'now', 'businessDecision', 'coordinated', 'executionBinding'];
    if (!options || Object.keys(options).some(key => !allowed.includes(key))) S.fail('INVALID_REQUEST');
    const context = require('./employeeHistorySettlementDevActivation').settlementContext(options.syntheticStore);
    if(context.executionEnabled===false)throw Object.assign(Error('EMPLOYEE_HISTORY_SETTLEMENT_EXECUTION_DISABLED'),
        {code:'EMPLOYEE_HISTORY_SETTLEMENT_EXECUTION_DISABLED',statusCode:423});
    // The registry admits only startup-issued runtime handles and guarded fixtures.
    const { connection, capabilityProbe, employeeModel, historyModel, auditModel,
        userModel, privilegeModel, referenceChecker, auditCollectionChecker } = context.deps;
    const { scope, employeeId, actorUserId, approval, now, businessDecision } = S.clone(Object.fromEntries(
        Object.entries(options).filter(([key]) => key !== 'syntheticStore')));
    if (typeof actorUserId !== 'string' || !/^[a-f0-9]{24}$/i.test(actorUserId) ||
        typeof employeeId !== 'string' || !/^[a-f0-9]{24}$/i.test(employeeId) ||
        !scope || !EMPLOYEE_SCOPE_FIELDS.every(field => typeof scope[field] === 'string' && scope[field].trim()) ||
        !approval || approval.confirmed !== true || !/^[A-Za-z0-9_-]{43}$/.test(approval.fingerprint || '') ||
        !A.equal(Object.keys(approval).sort(), ['confirmed', 'fingerprint'])) S.fail('APPROVAL_REQUIRED');
    const U = require('./employeeHistoryCoordinatedSettlementContract');
    const coordinated = options.coordinated === true;
    const planCoordinated = input => U.buildCoordinatedSettlementProposal(input);
    const P = require('./employeeHistoryAutomaticReconstructionPlannerService');
    const Split = require('./employeeHistoryPeriodSplitPreviewService');
    const { authorizeEmployeeMaintenance } = require('./employeeMaintenanceAuthorizationService');
    const claimId = require('node:crypto').randomUUID();
    const protocolService = require('./employeeHistorySettlementProtocol');
    let executionBinding;
    if (options.executionBinding !== undefined) {
        if (context.mode !== 'NORMAL' || !A.equal(Object.keys(options.executionBinding || {}).sort(), ['browserApprovalContext', 'requestId']))
            throw protocolService.blocked('EXECUTION_BINDING_REQUIRED');
        executionBinding = protocolService.executionBinding(options.executionBinding.requestId, options.executionBinding.browserApprovalContext);
    }
    const operation = ['CONTROLLED_DEV', 'NORMAL'].includes(context.mode) ? 'EMPLOYEE_HISTORY_SETTLEMENT' : 'EMPLOYEE_HISTORY_SETTLEMENT_SYNTHETIC_ONLY';
    const noOp = Symbol('syntheticSettlementNoOp');
    const stateHash = (current, history, references) => A.hash({ scope, employeeId, actorUserId,
        current, history: A.ordered(history), references });
    const readCurrent = session => employeeModel.findOne({ ...scope, _id: employeeId })
        .select('+employee_profile_mutation_sequence').session(session).lean();
    const assertSplitAccess = access => {
        if (access.mode !== ACCESS_MODES.ADMIN_FULL) throw Object.assign(Error('EMPLOYEE_HISTORY_MANAGEMENT_FORBIDDEN'),
            { code: 'EMPLOYEE_HISTORY_MANAGEMENT_FORBIDDEN', statusCode: 403 });
    };
    try {
        return await inProfileTransaction(connection, capabilityProbe, async session => {
            if (context.assertPilotTransaction) context.assertPilotTransaction(session);
            const beforeFence = await readCurrent(session);
            if (context.deps.companyModel && !await context.deps.companyModel.findOne({ _id: scope.company_kod, team: scope.team }).session(session).lean()) {
                throw Object.assign(Error('EMPLOYEE_HISTORY_COMPANY_FORBIDDEN'), { code: 'EMPLOYEE_HISTORY_COMPANY_FORBIDDEN', statusCode: 403 });
            }
            await authorizeEmployeeMaintenance({ actorUserId, scope, employeeId, current: beforeFence,
                session, userModel, privilegeModel });
            const access = await getEmployeeHistoryAccess(actorUserId, { userModel, session, scope });
            let current = beforeFence;
            const baselineCurrent = S.clone(beforeFence);
            const rows = await completeHistoryLean(historyModel, scope, session, '+history_reference_fence', context.mode === 'NORMAL');
            const protectSplitSnapshot = Split.hasEmployeeHistoryPeriodSplitChoices({ scope, currentEmployee: baselineCurrent,
                completeHistoryRows: rows, protectedReferenceSummary: await context.referenceSummary(rows, session) });
            const references = await context.referenceSummary(rows, session);
            const input = { scope, employeeId, actorUserId, currentEmployee: baselineCurrent,
                completeHistoryRows: rows, protectedReferenceSummary: references };
            const completedSplit = (await context.readAudits(session, { scope, employeeId })).find(record => record.mutationSource === operation &&
                record.diagnostics?.settlementKind === (coordinated ? 'COORDINATED' : 'PERIOD_SPLIT') &&
                A.equal(record.employeeScope, { ...scope, employee_id: baselineCurrent._id }) &&
                record.diagnostics.actorUserId === actorUserId && record.diagnostics.approvalFingerprint === approval.fingerprint);
            if (completedSplit) {
                assertSplitAccess(access);
                if (executionBinding) await protocolService.assertExecution({ auditModel, audit: completedSplit, binding: executionBinding, session });
                await require('./employeeHistorySettlementProtocol').assertCommitted({ auditModel, audit: completedSplit, session });
                const recorded = completedSplit.diagnostics;
                if (!A.equal(recorded.businessDecision, businessDecision) ||
                    recorded.stateAfterHash !== stateHash(baselineCurrent, rows, references) ||
                    !A.equal(A.ordered(recorded.historyAfter), A.ordered(rows)) ||
                    !A.equal(recorded.protectedReferences, references)) S.fail('STALE');
                const originalInput = { scope, employeeId, actorUserId, currentEmployee: recorded.approvalCurrent,
                    completeHistoryRows: recorded.historyBefore, protectedReferenceSummary: recorded.protectedReferencesBefore };
                const originalProposal = coordinated ? planCoordinated({ ...originalInput, businessDecision }) : Split.buildEmployeeHistoryPeriodSplitProposal(originalInput, businessDecision);
                const originalFresh = { ...originalInput, proposal: originalProposal, approval,
                    ...(businessDecision === undefined ? {} : { businessDecision }) };
                if (S.assertApprovedSettlement(originalFresh) !== approval.fingerprint ||
                    A.hash(recorded.physicalPlan) !== recorded.physicalPlanFingerprint) S.fail('STALE');
                S.assertSettlementPhysicalPlan({ proposal: originalProposal, completeHistoryRows: recorded.historyBefore,
                    protectedReferenceSummary: recorded.protectedReferencesBefore, physicalPlan: recorded.physicalPlan,
                    expectedRows: rows, now: recorded.preparedAt, splitOptions: originalFresh });
                if (P.verifyEmployeeHistoryAutomaticSettlement({ scope, currentEmployee: baselineCurrent, proposedRows: rows,
                    requiredHistoryRows: recorded.historyBefore, strictProfileEvidence: true }).status !== 'CLEAN' ||
                    (coordinated ? !planCoordinated(input).noOp : Split.buildEmployeeHistoryPeriodSplitProposal(input, businessDecision))) S.fail('FINAL_VERIFICATION_FAILED');
                throw { [noOp]: true, result: { applied: false, alreadyApplied: true, historyStatus: 'CLEAN' } };
            }
            const split = coordinated ? planCoordinated({ ...input, businessDecision }) : Split.buildEmployeeHistoryPeriodSplitProposal(input, businessDecision);
            let proposal = P.planEmployeeHistoryAutomaticSettlement({ scope, currentEmployee: baselineCurrent,
                completeHistoryRows: rows, protectedReferenceSummary: references });
            if (split) { assertSplitAccess(access); proposal = split; }
            else if (businessDecision !== undefined && !proposal.noOp) proposal = P.planEmployeeHistoryAutomaticSettlement({
                scope, currentEmployee: baselineCurrent, completeHistoryRows: rows,
                protectedReferenceSummary: references, businessDecision });
            if (proposal.status !== 'CLEAN') S.fail('REVIEW_REQUIRED');
            const fresh = { scope, employeeId, actorUserId, currentEmployee: baselineCurrent,
                completeHistoryRows: rows, protectedReferenceSummary: references, proposal, approval,
                ...(businessDecision !== undefined && (split || proposal.businessDecision) ? { businessDecision } : {}),
                ...(now === undefined ? {} : { now }) };
            const fingerprint = S.buildEmployeeHistorySettlementApprovalFingerprint(fresh);
            const authorizeChanges = (before, after, operations) => {
                const problemScope = access.mode === ACCESS_MODES.SUPERVISOR_PROBLEM_SCOPE
                    ? identifyEmployeeHistoryProblemScope({ scope, currentEmployee: baselineCurrent,
                        completeHistoryRows: before }) : null;
                assertEmployeeHistoryOperationsAuthorized({ accessMode: access.mode, operations,
                    originalHistoryRows: before, problemScope });
                assertCorrectionRolePolicy({ scope, currentEmployee: baselineCurrent, historyBefore: before,
                    historyAfter: after, accessMode: access.mode });
            };
            if (!A.tokenMatches(approval.fingerprint, fingerprint)) {
                const completed = (await context.readAudits(session, { scope, employeeId })).find(record => record.mutationSource === operation &&
                    A.equal(record.employeeScope, { ...scope, employee_id: baselineCurrent._id }) &&
                    record.diagnostics?.actorUserId === actorUserId && record.diagnostics.approvalFingerprint === approval.fingerprint &&
                    A.equal(record.diagnostics.businessDecision, businessDecision) &&
                    record.diagnostics.stateAfterHash === stateHash(baselineCurrent, rows, references));
                if (!proposal.noOp || !completed) S.fail('STALE');
                if (executionBinding) await protocolService.assertExecution({ auditModel, audit: completed, binding: executionBinding, session });
                await require('./employeeHistorySettlementProtocol').assertCommitted({ auditModel, audit: completed, session });
                const recorded = completed.diagnostics;
                if (!Array.isArray(recorded.historyBefore) || !Array.isArray(recorded.historyAfter) ||
                    !A.equal(A.ordered(recorded.historyAfter), A.ordered(rows)) ||
                    !A.equal(recorded.protectedReferences, references)) S.fail('STALE');
                const originalDiff = calculateCanonicalDiff(recorded.historyBefore, recorded.historyAfter);
                if (originalDiff.rowsToInsert.length || originalDiff.rowsToDelete.length) S.fail('STALE');
                // Recheck the original mutation under today's permissions. The settlement
                // never changes Employee business fields (currentPatch is always empty).
                // A prior administrator approval cannot bypass today's Supervisor limits.
                authorizeChanges(recorded.historyBefore, recorded.historyAfter,
                    originalDiff.rowsToUpdate.map(item => ({ state: 'modified', historyId: item.historyId })));
                throw { [noOp]: true, result: { applied: false, alreadyApplied: true, historyStatus: 'CLEAN' } };
            }
            authorizeChanges(rows, proposal.proposedRows,
                (split ? calculateCanonicalDiff(rows, proposal.proposedRows).rowsToUpdate : proposal.fieldChanges)
                    .map(item => ({ state: 'modified', historyId: item.historyId })));
            if (proposal.noOp) throw { [noOp]: true, result: { applied: false, alreadyApplied: false, historyStatus: 'CLEAN' } };
            // Reject stale approvals and CLEAN/noOp before the first write.
            // The subsequent Employee/reference write intents make concurrent
            // changes conflict; the driver must rerun all fresh checks on retry.
            const protocol = context.claimExecution ? await context.claimExecution({scope,actorUserId,employeeId,fingerprint,approvedFingerprint:approval.fingerprint,session,claimId,currentEmployee:baselineCurrent,completeHistoryRows:rows}) : null;
            await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session });
            current = await readCurrent(session);
            const claimedCurrent = S.clone(current);
            if (Object.hasOwn(beforeFence, EMPLOYEE_MUTATION_SEQUENCE)) {
                claimedCurrent[EMPLOYEE_MUTATION_SEQUENCE] = current[EMPLOYEE_MUTATION_SEQUENCE] - 1;
            } else delete claimedCurrent[EMPLOYEE_MUTATION_SEQUENCE];
            if (!A.equal(claimedCurrent, beforeFence)) S.fail('STALE');
            if (context.claimReferenceEvidence || coordinated || businessDecision !== undefined || protectSplitSnapshot) {
                // The approved settlement covers the ENTIRE snapshot, including
                // unchanged rows. Claim each existing reference fence and restore
                // its exact value in the same transaction. The write intent keeps
                // the snapshot protected without altering persisted metadata.
                await executeFinalMutationPlan({ physicalPlan: { beforeRows: rows }, currentBefore: current,
                    currentPatch: {}, filter: scope, employeeId, session, employeeModel, historyModel, connection,
                    settlementSnapshotClaim: options.syntheticStore });
            }
            if (context.claimReferenceEvidence) await context.claimReferenceEvidence(references, session, claimId);
            const prepared = prepareEmployeeEmploymentHistorySettlement(fresh);
            const physicalPlan = prepared.physicalPlan;
            if ((!split && physicalPlan.rowsToInsert.length) || physicalPlan.rowsToDelete.length ||
                physicalPlan.rowsToUpdate.some(item => Object.hasOwn(item.patch, 'aa_eggrafhs'))) S.fail('UNEXPECTED_MUTATION');
            const currentPatch = S.clone(prepared.currentPatch);
            if (Object.keys(currentPatch).length) currentPatch.updatedAt = nextHistoryRevision(current.updatedAt, prepared.preparedAt);
            const expectedCurrent = { ...current, ...currentPatch };
            const finalReferences = split ? { ...(references.referenceEvidenceContract ?
                { referenceEvidenceContract: references.referenceEvidenceContract } : {}),
                ...Object.fromEntries(physicalPlan.finalRows.map(row =>
                    [String(row._id), references[String(row._id)] || []])) } : references;
            const expectedHash = stateHash(expectedCurrent, physicalPlan.finalRows, finalReferences);
            const diagnostics = { operation, actorUserId, approvalFingerprint: fingerprint,
                proposalVersion: proposal.version, physicalPlanFingerprint: prepared.physicalPlanFingerprint,
                stateAfterHash: expectedHash, historyBefore: S.clone(rows), historyAfter: S.clone(physicalPlan.finalRows),
                protectedReferences: S.clone(finalReferences), assumptions: S.clone(proposal.assumptions || []),
                unrecordedFacts: S.clone(proposal.unrecordedFacts || []),
                duplicateRetirements: S.clone(proposal.duplicateRetirements || []) };
            if (context.pilotAuditEvidence) diagnostics.pilot = context.pilotAuditEvidence({ currentBefore: baselineCurrent, currentAfter: expectedCurrent });
            if (split) Object.assign(diagnostics, { settlementKind: coordinated ? 'COORDINATED' : 'PERIOD_SPLIT', approvalCurrent: S.clone(baselineCurrent),
                protectedReferencesBefore: S.clone(references), physicalPlan: S.clone(physicalPlan), preparedAt: prepared.preparedAt,
                resolutionKind: split.resolutionKind || 'PERIOD_SPLIT' });
            if (coordinated && Object.keys(proposal.currentPatch).length) diagnostics.approvedCurrentPatch = S.clone(proposal.currentPatch);
            if (businessDecision !== undefined) diagnostics.businessDecision = S.clone(businessDecision);
            if (protocol) diagnostics.protocol = protocol;
            if (executionBinding) diagnostics.normalExecution = { version: 1, ...executionBinding, claimId };
            const auditCount = (await context.readAudits(session, { scope, employeeId })).length;
            const checkedAudit = { async create(...args) {
                if (protocol) args[0][0]._id = protocol.finalAuditId;
                let created;
                try { created = await auditModel.create(...args); }
                catch (error) { if (protocol && !error.hasErrorLabel?.('TransientTransactionError')) throw require('./employeeHistorySettlementProtocol').blocked('FINAL_AUDIT_FAILED'); throw error; }
                if (created?.length !== 1 || !created[0]) {
                    if (protocol) throw require('./employeeHistorySettlementProtocol').blocked('FINAL_AUDIT_FAILED');
                    S.fail('AUDIT_FAILED');
                }
                return created;
            } };
            await executeFinalMutationPlan({ physicalPlan, currentBefore: current, currentPatch, filter: scope,
                employeeId, session, employeeModel, historyModel, auditModel: checkedAudit,
                auditCollectionChecker, referenceChecker, connection, diagnostics,
                ...(coordinated ? { historyDocumentFactory: record => {
                    const document = U.coordinatedHistoryDocument(record);
                    return typeof historyModel === 'function' ? document : document.toObject({ minimize: false });
                } } : {}),
                canonicalRepairRequired: true, auditAfterMutation: true,
                controlledSettlementSplit: split ? { syntheticStore: options.syntheticStore, current, currentPatch, fresh, now: prepared.preparedAt } : null });
            const persistedCurrent = await readCurrent(session);
            const persistedRows = await completeHistoryLean(historyModel, scope, session, '+history_reference_fence', context.mode === 'NORMAL');
            const persistedReferences = await context.referenceSummary(persistedRows, session);
            if (!A.equal(expectedCurrent, persistedCurrent) || !A.equal(A.ordered(physicalPlan.finalRows), A.ordered(persistedRows)) ||
                !A.equal(finalReferences, persistedReferences)) S.fail('FINAL_VERIFICATION_FAILED');
            const final = (coordinated ? planCoordinated : P.planEmployeeHistoryAutomaticSettlement)({ scope, currentEmployee: persistedCurrent,
                completeHistoryRows: persistedRows, protectedReferenceSummary: persistedReferences });
            const verification = P.verifyEmployeeHistoryAutomaticSettlement({ scope, currentEmployee: persistedCurrent,
                proposedRows: persistedRows, requiredHistoryRows: split ? physicalPlan.finalRows : proposal.proposedRows,
                strictProfileEvidence: true });
            const audits = await context.readAudits(session, { scope, employeeId });
            const expectedDiagnostics = { ...diagnostics, referencedRedundant: [],
                referencedUpdates: physicalPlan.rowsToUpdate.filter(item => references[item.historyId].length)
                    .map(item => ({ historyId: item.historyId, references: references[item.historyId] })) };
            const recordedAudit = protocol ? audits.find(row => String(row._id) === protocol.finalAuditId) : audits.at(-1);
            if ((!split && (final.status !== 'CLEAN' || !final.noOp)) || verification.status !== 'CLEAN' ||
                (coordinated && (final.status !== 'CLEAN' || !final.noOp)) ||
                (split && !coordinated && Split.buildEmployeeHistoryPeriodSplitProposal({ scope, currentEmployee: persistedCurrent,
                    completeHistoryRows: persistedRows, protectedReferenceSummary: persistedReferences }, businessDecision)) ||
                audits.length !== auditCount + 1 || !A.equal(recordedAudit.diagnostics, expectedDiagnostics) ||
                recordedAudit.mutationSource !== operation ||
                !A.equal(recordedAudit.employeeScope, { ...scope, employee_id: current._id }) ||
                !A.equal(recordedAudit.deletedLegacyHistoryIds, []) ||
                !A.equal(recordedAudit.survivingHistoryIds, physicalPlan.finalRows.map(row => String(row._id)))) {
                if (protocol) throw require('./employeeHistorySettlementProtocol').blocked('FINAL_VERIFICATION_FAILED');
                S.fail('FINAL_VERIFICATION_FAILED');
            }
            if (protocol) await require('./employeeHistorySettlementProtocol').assertCommitted({ auditModel, audit: recordedAudit, session });
            return { applied: true, historyStatus: 'CLEAN', changedRows: physicalPlan.rowsToUpdate.length,
                physicalRows: persistedRows.length, activeRows: split ? persistedRows.filter(row => !isInactiveHistoryRow(row)).length : final.proposedActiveRows.length,
                verification, approvalFingerprint: fingerprint };
        }, null, (context.pilot || context.mode === 'NORMAL') ? { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' } : undefined);
    } catch (error) {
        if (error?.[noOp]) return error.result;
        if (error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
            error?.errorLabels?.includes('UnknownTransactionCommitResult')) {
            if (context.mode === 'NORMAL') throw require('./employeeHistorySettlementProtocol').blocked('COMMIT_RESULT_UNCERTAIN');
            const uncertain = A.failure('COMMIT_UNCERTAIN', 503);
            uncertain.message = 'Δεν επιβεβαιώθηκε αν καταχωρίστηκε η τακτοποίηση του Ιστορικού. ' +
                'Παραμένει άγνωστο αν αποθηκεύτηκαν αλλαγές. ' +
                '1. Επαναλάβετε την ενέργεια με την ίδια έγκριση. ' +
                '2. Αν το αποτέλεσμα παραμένει άγνωστο, ζητήστε έλεγχο από τον διαχειριστή. ' +
                `Κωδικός αναφοράς: ${uncertain.code}.`;
            uncertain.commitStatus = 'UNKNOWN';
            uncertain.retryWithSameApproval = true;
            throw uncertain;
        }
        throw error;
    }
}

// The existing editor batches modifications, append insertions and exact deletions.
// Deletions never reopen/extend neighbors or restore current from another period:
// neither action exists in the baseline editor.
async function writeEmployeeEmploymentHistoryOperations(options) {
    for (const operation of options.operations || []) Import.assertNoImportSubmission(
        operation.input, operation.maintenance?.historyChanges, operation.maintenance?.employeeChanges);
    const hasExpectedStateToken = Object.hasOwn(options, 'expectedStateToken');
    const correctionRequest = options.correction == null ? null : normalizeCorrectionRequest(options.correction);
    if (correctionRequest && (!hasExpectedStateToken || options.operations?.length)) {
        throw correctionError('EMPLOYEE_HISTORY_CORRECTION_INVALID_REQUEST',
            'Η διόρθωση του Ιστορικού πρέπει να γίνει χωριστά από άλλες αλλαγές.');
    }
    const { scope, employeeId, operations, expectedStateToken, actorUserId, userModel,
        connection = mongoose.connection, employeeModel = ErgazomenoiModel,
        historyModel = IstorikoProslhpseonAllagonModel,
        auditModel = EmployeeHistoryRepairAuditModel,
        auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
        referenceChecker = findHistoryIdReferences,
        capabilityProbe = transactionCapability } = options;
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key => typeof scope[key] === 'string' && scope[key].trim())) C.invalid('scope', 'complete scope required');
    if (typeof employeeId !== 'string' || !employeeId || !Array.isArray(operations) ||
        operations.some(op => !['modified', 'inserted', 'deleted'].includes(op.state) ||
            (op.state !== 'inserted' && (typeof op.historyId !== 'string' || !op.historyId)))) C.invalid('historyId', 'exact history operation required');
    const identities = operations.filter(op => op.state !== 'inserted').map(op => op.historyId);
    if (new Set(identities).size !== identities.length) C.invalid('historyId', 'duplicate operations on the same row');
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos'].map(key => [key, scope[key]]));
    const readOnlyCorrection = correctionRequest !== null && correctionRequest.confirmation === null;
    return inProfileTransaction(connection, capabilityProbe, async session => {
        // Choice, refusal and before/after preview only read a consistent snapshot.
        // A confirmed correction still fences, rereads and validates before writing.
        if (!readOnlyCorrection) {
            await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session });
        }
        const current = await employeeModel.findOne({ ...filter, _id: employeeId }).session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');
        const originalRows = await completeHistoryLean(historyModel, filter, session);
        // The browser expectation is checked on fresh fenced reads, including retries.
        // Trusted non-editor callers can omit the option; the HTTP boundary requires it.
        if (hasExpectedStateToken) {
            assertEmployeeHistoryEditorState({ expectedStateToken,
                currentEmployee: current, historyRows: originalRows });
        }
        // The HTTP controller always supplies the authenticated session user ID.
        // Omission is reserved for existing trusted internal writer callers.
        let access = { mode: ACCESS_MODES.ADMIN_FULL };
        let problemScope = null;
        if (Object.hasOwn(options, 'actorUserId')) {
            access = await getEmployeeHistoryAccess(actorUserId, { userModel, session,
                allowWithdrawal: Boolean(correctionRequest &&
                    ['REVIEW', 'REMOVE_ROW'].includes(correctionRequest.intent)), scope: filter });
            problemScope = access.mode === ACCESS_MODES.SUPERVISOR_PROBLEM_SCOPE
                ? identifyEmployeeHistoryProblemScope({ scope: filter,
                    currentEmployee: current, completeHistoryRows: originalRows }) : null;
            assertEmployeeHistoryOperationsAuthorized({ accessMode: access.mode,
                operations: correctionRequest ? [{ state: 'modified', historyId: correctionRequest.targetHistoryId }] : operations,
                originalHistoryRows: originalRows, problemScope });
        }
        if (readOnlyCorrection && correctionRequest.intent === 'REVIEW' && auditModel.db === connection) {
            const RowApproval = require('./employeeHistoryRowApprovalService');
            const reviewedRows = await completeHistoryLean(historyModel, filter, session, '+history_reference_fence');
            const approvalInput = { scope: filter, currentEmployee: current, completeHistoryRows: reviewedRows,
                approvedHistoryDecisions: await RowApproval.loadDecisions({ scope: filter, currentEmployee: current }, auditModel, session) };
            const target = reviewedRows.find(row => String(row._id) === correctionRequest.targetHistoryId);
            const decision = target && RowApproval.activeDecision(approvalInput, target);
            const accepted = decision && RowApproval.acceptedFindings(approvalInput, String(target._id))
                .every(finding => decision.diagnostics.rowApproval.acceptedFindings.includes(finding));
            if (accepted) return { success: true, saved: false, alreadyApplied: true, selectedCaseStatus: RowApproval.STATUS,
                auditId: String(decision._id), message: 'Εγκεκριμένη — Ολοκληρωμένη. Η συγκεκριμένη απόφαση έχει ήδη αποθηκευτεί και επαληθευτεί για αυτή την έκδοση της εγγραφής. Δεν αποθηκεύτηκε νέα αλλαγή. Οι άλλες ιστορικές εγγραφές παραμένουν ανεξάρτητες.' };
        }
        if (correctionRequest) {
            if (correctionRequest.intent === 'VERIFY_IMPORT' && (!actorUserId || access.mode !== ACCESS_MODES.ADMIN_FULL)) {
                throw require('./employeeImportProvenanceService').importError('Η μεταφορά χρειάζεται ταυτοποιημένο διαχειριστή.');
            }
            const correctionReferences = async historyId => {
                try {
                    const references = await checkedHistoryReferences({ referenceChecker, connection,
                        historyIds: [historyId], session });
                    partitionHistoryUpdateReferences(references);
                    return references;
                } catch {
                    throw correctionError('EMPLOYEE_HISTORY_CORRECTION_REFERENCE_CHECK_FAILED',
                        'Η εφαρμογή δεν μπορεί να ελέγξει αν η εγγραφή χρησιμοποιείται από άλλα στοιχεία.');
                }
            };
            const targetReferences = ['REMOVE_ROW', 'CONFIRM_PERIODS'].includes(correctionRequest.intent)
                ? await correctionReferences(correctionRequest.targetHistoryId) : [];
            const referencesById={};
            if(correctionRequest.intent === 'RECONCILE_HISTORY') for(const row of originalRows)
                referencesById[String(row._id)]=await correctionReferences(String(row._id));
            let hireDependencies=null;
            if(correctionRequest.intent==='RECONCILE_HISTORY' && correctionRequest.facts.periods?.some(answer=>Object.hasOwn(answer.values,'HIRE_DATE'))) {
                try {hireDependencies=await (options.hireDependencyChecker || require('./employeeHistoryUnifiedCorrectionService').checkUnifiedHireDependencies)({connection,scope:filter,session});}
                catch {hireDependencies={checked:false,blockers:[]};}
            }
            const catalogs = ['INSERT_EVENT','REVIEW','REPLACE_START','FILL_MISSING_PERIODS','RECONCILE_HISTORY'].includes(correctionRequest.intent)
                ? await (options.correctionCatalogLoader || loadEmployeeHistoryCorrectionCatalogs)({ session }) : {};
            const proposal = planHistoryCorrection({ scope: filter, currentEmployee: current,
                historyRows: originalRows, request: correctionRequest, accessMode: access.mode,
                catalogs, targetReferences, referencesById, hireDependencies, insertId: new mongoose.Types.ObjectId().toHexString() });
            if (proposal.importDeclaration && correctionRequest.confirmation) {
                return require('./employeeImportProvenanceService').applyEmployeeImport({ proposal,
                    request: correctionRequest, actorUserId, accessMode: access.mode, current, originalRows,
                    scope: filter, employeeId, employeeModel, historyModel, auditModel, auditCollectionChecker, connection, session });
            }
            if (proposal.desiredRows) {
                assertEmployeeHistoryOperationsAuthorized({ accessMode: access.mode,
                    operations: proposal.affectedIds.map(historyId => ({ state: 'modified', historyId })),
                    originalHistoryRows: originalRows, problemScope });
                if(proposal.controlledHireCorrection) require('./employeeHistoryUnifiedCorrectionService').assertUnifiedHireCorrection({currentBefore:current,historyBefore:originalRows,
                    currentAfter:{...current,...proposal.currentPatch},historyAfter:proposal.desiredRows,proof:proposal.controlledHireCorrection});
                else assertOpenCycleHireGuard({ currentBefore: current, historyBefore: originalRows,
                    currentAfter: { ...current, ...proposal.currentPatch }, historyAfter: proposal.desiredRows });
                const correctionDocumentFactory = source => typeof historyModel === 'function'
                    ? new historyModel(source, null, source.employment_profile_source === FOUNDATION_SOURCE
                        ? { defaults: false } : undefined) : source;
                const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: originalRows,
                    desiredRows: proposal.desiredRows, historyModel,
                    historyDocumentFactory: correctionDocumentFactory });
                for (const deletion of physicalPlan.rowsToDelete) {
                    const references = await correctionReferences(deletion.historyId);
                    if (references.length) {
                        proposal.blocked = true;
                        proposal.public.phase = 'BLOCKED'; proposal.public.recommendation = null;
                        proposal.public.explanation = 'Η εγγραφή χρησιμοποιείται από άλλα αποθηκευμένα στοιχεία και δεν μπορεί να αφαιρεθεί. Δεν έχει γίνει καμία αλλαγή. 1. Ακυρώστε τη διόρθωση. 2. Ζητήστε έλεγχο από διαχειριστή.';
                    }
                }
                for (const update of physicalPlan.rowsToUpdate) {
                    const references = await correctionReferences(update.historyId);
                    let partitioned;
                    try { partitioned = partitionHistoryUpdateReferences(references); } catch {
                        throw correctionError('EMPLOYEE_HISTORY_CORRECTION_REFERENCE_CHECK_FAILED',
                            'Η εφαρμογή δεν μπορεί να ελέγξει αν η εγγραφή χρησιμοποιείται από άλλα στοιχεία.');
                    }
                    if (partitioned.liveDereference.length) {
                        proposal.blocked = true; proposal.public.phase = 'BLOCKED';
                        proposal.public.recommendation = null;
                        proposal.public.explanation = 'Η εγγραφή χρησιμοποιείται από άλλα στοιχεία που χρειάζονται τους υπάρχοντες όρους. Δεν έχει γίνει καμία αλλαγή. 1. Ακυρώστε τη διόρθωση. 2. Ζητήστε έλεγχο από διαχειριστή.';
                    }
                }
                if (correctionRequest.confirmation && !proposal.blocked) {
                    if (correctionRequest.confirmation.fingerprint !== proposal.public.fingerprint) {
                        throw correctionError('EMPLOYEE_HISTORY_CORRECTION_CHANGED',
                            'Τα στοιχεία της διόρθωσης άλλαξαν. Ανοίξτε ξανά το Ιστορικό.');
                    }
                    await executeFinalMutationPlan({ physicalPlan, currentBefore: current,
                        currentPatch: proposal.currentPatch, filter, employeeId, session,
                        employeeModel, historyModel, auditModel, auditCollectionChecker,
                        referenceChecker, connection, canonicalRepairRequired: true,
                        historyDocumentFactory: correctionDocumentFactory,
                        controlledUnifiedHireCorrection:proposal.controlledHireCorrection || null,
                        diagnostics: { operation: 'EMPLOYEE_HISTORY_SAFE_CORRECTION',
                            intent: correctionRequest.intent, actorUserId: actorUserId || null,
                            planFingerprint: proposal.public.fingerprint } });
                    return { success: true };
                }
            }
            // Unconfirmed requests have performed no writes, including fences.
            // A refused confirmation also rolls its D0a fence back.
            const error = correctionError('EMPLOYEE_HISTORY_SAFE_CORRECTION_REQUIRED',
                'Ελέγξτε τη διόρθωση στο παράθυρο πριν την αποθήκευση.');
            error.resolutionRequired = true; error.resolution = proposal.public;
            throw error;
        }
        assertOrdinaryHistoryPolicy({ scope: filter, currentEmployee: current,
            historyRows: originalRows, operations });
        assertOpenCycleHireGuard({ currentEmployee: current,
            historyRows: originalRows, operations });
        for (const op of operations.filter(op => op.state === 'modified')) {
            assertGenericHireFlagPatch(originalRows.find(row =>
                String(row._id) === op.historyId), op.maintenance);
        }
        const canonicalBefore = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: originalRows });
        if (canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const involved = new Set(canonicalBefore.diagnostics?.historyIds || []);
            const explicitlyTargeted = new Set(operations.filter(op => op.state !== 'inserted')
                .map(op => String(op.historyId)));
            if (!involved.size || [...involved].some(id => !explicitlyTargeted.has(String(id)))) {
                const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
                error.canonicalReason = canonicalBefore.diagnostics?.reason;
                throw error;
            }
        }
        if (operations.some(op => op.state === 'deleted') && canonicalBefore.rowsToUpdate?.some(item => {
            if (operations.some(op => op.state === 'deleted' && op.historyId === item.historyId)) return false;
            const explicit = operations.find(op => op.state === 'modified' && op.historyId === item.historyId);
            return ['hmeromhnia_isxyos_oron_ergasias_apo', 'hmeromhnia_isxyos_oron_ergasias_eos']
                .some(field => Object.hasOwn(item.patch, field) &&
                    !Object.hasOwn(explicit?.maintenance?.historyChanges || {}, field));
        })) {
            throw correctionError('EMPLOYEE_HISTORY_CORRECTION_REQUIRED',
                'Η διαγραφή θα άλλαζε και τα όρια άλλης περιόδου. Επιλέξτε «Έλεγχος / Διόρθωση» για να ελέγξετε όλες τις αλλαγές.');
        }
        const originalLatest = Math.max(0, ...originalRows.map(row => effectiveStart(row)?.getTime() || 0));
        const appendFloor = Math.max(originalLatest, effectiveStart(current)?.getTime() || 0);
        const planningState = { current, history: canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY
            ? originalRows : canonicalBefore.canonicalRows };
        const deleted = [];
        for (let op of operations) {
            if (op.state === 'deleted') {
                const target = planningState.history.find(row => String(row._id) === op.historyId);
                if (!target && canonicalBefore.replacementByDeletedId?.[op.historyId] &&
                    originalRows.some(row => String(row._id) === op.historyId)) {
                    deleted.push(originalRows.find(row => String(row._id) === op.historyId));
                    continue;
                }
                if (!target) throw failure('EMPLOYEE_PROFILE_DELETE_IDENTITY_MISMATCH');
                deleted.push(target);
                planningState.history = planningState.history.filter(row =>
                    String(row._id) !== String(target._id));
            } else {
                if (op.state === 'modified') {
                    const target = planningState.history.find(row => String(row._id) === op.historyId);
                    if (!target) throw failure('EMPLOYEE_PROFILE_CORRECTION_IDENTITY_MISMATCH');
                    const submitted = op.maintenance.submittedFields || Object.keys(op.maintenance.historyChanges);
                    const patch = { ...op.maintenance.historyChanges };
                    const sameDate = (a, b) => (C.calendarDate(a)?.getTime() ?? null) === (C.calendarDate(b)?.getTime() ?? null);
                    if (!submitted.includes('hmeromhnia_isxyos_oron_ergasias_apo')) {
                        const changedScheduleStart = submitted.includes('hmeromhnia_allaghs_orarioy_apo') &&
                            !sameDate(patch.hmeromhnia_allaghs_orarioy_apo, target.hmeromhnia_allaghs_orarioy_apo);
                        patch.hmeromhnia_isxyos_oron_ergasias_apo = changedScheduleStart
                            ? patch.hmeromhnia_allaghs_orarioy_apo : effectiveStart(target);
                    }
                    if (!submitted.includes('hmeromhnia_isxyos_oron_ergasias_eos')) {
                        patch.hmeromhnia_isxyos_oron_ergasias_eos = effectiveEnd(target);
                    }
                    op = { ...op, effectiveFrom: patch.hmeromhnia_isxyos_oron_ergasias_apo,
                        maintenance: { ...op.maintenance, historyChanges: patch, employeeChanges: patch } };
                }
                if (op.state === 'inserted' && C.calendarDate(op.effectiveFrom)?.getTime() <= appendFloor) throw failure('EMPLOYEE_PROFILE_NON_APPEND_CHANGE');
                const result = await writeEmployeeEmploymentProfile({ ...op, scope, employeeId,
                    historyId: op.state === 'inserted' ? null : op.historyId,
                    mode: op.state === 'inserted' ? MODE_NEW_VERSION : MODE_CORRECT_EXISTING,
                    connection, employeeModel, historyModel, auditModel, auditCollectionChecker,
                    referenceChecker, capabilityProbe, [ACTIVE_SESSION]: session,
                    [EDITOR_OPERATION]: true, [PLANNING_STATE]: planningState });
                if (op.state === 'inserted') {
                    // Baseline editor inserts at 0000 before sorting and renumbering.
                    planningState.history = planningState.history.map(row =>
                        String(row._id) === String(result.history._id)
                            ? { ...row, aa_eggrafhs: '0000' } : row);
                }
            }
        }
        if (deleted.length) {
            const finalCurrent = planningState.current;
            const remaining = planningState.history;
            const from = effectiveStart(finalCurrent)?.getTime();
            const needsSupport = deleted.some(row =>
                (C.readEmploymentProfile(row).recorded || C.readEmploymentProfile(finalCurrent).recorded) &&
                (effectiveStart(row)?.getTime() === from || effectiveStart(row)?.getTime() === originalLatest));
            const supporting = remaining.some(row => effectiveStart(row)?.getTime() === from &&
                C.readEmploymentProfile(row).recorded && C.FACT_FIELDS.every(field => {
                    const value = source => [C.FROM, C.UNTIL].includes(field)
                        ? C.calendarDate(source[field])?.getTime() ?? null : source[field];
                    return JSON.stringify(value(row)) === JSON.stringify(value(finalCurrent));
                }));
            if (needsSupport && !supporting) throw failure('EMPLOYEE_PROFILE_DELETE_CURRENT_VERSION_UNSUPPORTED');
        }
        // Exact baseline ordering, including inserted 0000 rows. Only aa changes.
        const rows = [...planningState.history].sort((left, right) =>
            String(left.aa_eggrafhs || '').localeCompare(String(right.aa_eggrafhs || '')) ||
            (new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime()) ||
            String(left._id).localeCompare(String(right._id)));
        for (let index = 0; index < rows.length; index++) {
            const aa = String(index + 1).padStart(4, '0');
            if (rows[index].aa_eggrafhs === aa) continue;
            rows[index] = { ...rows[index], aa_eggrafhs: aa };
        }
        const finalCurrent = planningState.current;
        const finalRows = rows;
        assertCorrectionRolePolicy({ scope: filter, currentEmployee: current,
            historyBefore: originalRows, historyAfter: finalRows,
            currentAfter: finalCurrent, accessMode: access.mode });
        assertOpenCycleHireGuard({
            currentBefore: current,
            historyBefore: originalRows,
            currentAfter: finalCurrent,
            historyAfter: finalRows
        });
        const canonicalAfter = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: finalCurrent, historyRows: finalRows });
        if (canonicalAfter.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            error.canonicalReason = canonicalAfter.diagnostics?.reason;
            throw error;
        }
        if (deleted.length && canonicalAfter.rowsToUpdate.some(item => {
            const planned = finalRows.find(row => String(row._id) === item.historyId);
            return ['hmeromhnia_isxyos_oron_ergasias_apo', 'hmeromhnia_isxyos_oron_ergasias_eos']
                .some(field => Object.hasOwn(item.patch, field) &&
                    (C.calendarDate(item.patch[field])?.getTime() ?? null) !==
                    (C.calendarDate(planned?.[field])?.getTime() ?? null));
        })) {
            throw correctionError('EMPLOYEE_HISTORY_CORRECTION_REQUIRED',
                'Η διαγραφή θα άλλαζε και τα όρια άλλης περιόδου. Επιλέξτε «Έλεγχος / Διόρθωση» για να ελέγξετε όλες τις αλλαγές.');
        }
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: originalRows,
            desiredRows: canonicalAfter.canonicalRows, historyModel,
            replacementByDeletedId: { ...canonicalBefore.replacementByDeletedId,
                ...canonicalAfter.replacementByDeletedId } });
        // A generic batch (including delete/canonicalization) cannot reclassify
        // surviving rows. Controlled lifecycle plans use their own writer path.
        assertGenericHireFlagsUnchanged(originalRows, physicalPlan.finalRows);
        await executeFinalMutationPlan({ physicalPlan,
            currentBefore: current, currentPatch: minimalSetPatch(current, finalCurrent),
            filter, employeeId,
            session, employeeModel, historyModel, auditModel,
            auditCollectionChecker, referenceChecker, connection,
            diagnostics: { ...canonicalAfter.diagnostics,
                operation: MUTATION_INTENTS.HISTORY_CORRECTION },
            canonicalRepairRequired: canonicalBefore.cleanupRequired === true });
        return { success: true };
    }, null, readOnlyCorrection ? { readConcern: { level: 'snapshot' } } : undefined);
}


const HISTORY_CURRENT_FIELDS = new Set([...BASE_HISTORY_FIELDS, ...IDENTITY_FIELDS, ...C.FACT_FIELDS,
    'eidikh_kathgoria_ergazomenoy', 'afora_allagh_oron_ergasias', 'afora_proslhpsh', 'afora_allagh_dialleimatos', 'hmeromhnia_isxyos_dialleimatos_apo',
    'kathestos_apasxolhshs', 'typos_apasxolhshs', 'typos_ebdomadas', 'apasxolhsh_basei_symbashs',
    'pososto_prosayxhshs_6hs_hmeras', 'hmeres_ergasias_ebdomadas', 'ores_ergasias_ebdomadas', 'mo_oron_hmerhsias_ergasias']);
function cleanMaintenancePatch(patch = {}) {
    Import.assertNoImportSubmission(patch);
    return Object.fromEntries(Object.entries(patch).filter(([field, value]) => value !== undefined &&
        !C.FACT_FIELDS.includes(field) && !['_id', 'team', 'company_kod', 'kodikos', 'aa_eggrafhs',
            'createdAt', 'updatedAt', '__v', EMPLOYEE_MUTATION_SEQUENCE, T.ANCHOR, 'employment_profile_source', 'afora_proslhpsh',
            'employment_departure_restore', 'oristikh_enhmerosh', 'employee_draft_schedule',
            'employee_pending_history', 'employee_history_external_actions'].includes(field)));
}
function legacyMaintenancePatch(patch = {}, stored, history = false) {
    const changes = cleanMaintenancePatch(patch);
    // Baseline current mapping included scalar profile facts; history did not.
    // Never fill a missing legacy fact merely because the form supplied a default.
    if (!history) for (const field of C.FACT_FIELDS) {
        if (!NEW_CURRENT_FIELDS.includes(field) && Object.hasOwn(stored, field) && patch[field] !== undefined) changes[field] = patch[field];
    }
    for (const field of [...NEW_CURRENT_FIELDS, ...T.STANDARD_FIELDS]) {
        if (NEW_CURRENT_FIELDS.includes(field) || (stored && !Object.hasOwn(stored, field))) delete changes[field];
    }
    if (history && patch.employment_profile_source !== undefined) changes.employment_profile_source = patch.employment_profile_source;
    return changes;
}
function selectMaintenanceMode(rows, identity, currentEmployee = null) {
    if (!identity || !IDENTITY_FIELDS.every(field => Object.hasOwn(identity, field))) C.invalid('historyIdentity', 'complete identity required');
    if (currentEmployee) {
        const stableIdentityFields = IDENTITY_FIELDS.filter(field =>
            field !== 'hmeromhnia_lhxhs_symbashs');
        const identityValue = (row, field) => field === 'hmeromhnia_isxyos_oron_ergasias_apo'
            ? effectiveStart(row)?.getTime() ?? null
            : field === 'hmeromhnia_isxyos_oron_ergasias_eos'
                ? effectiveEnd(row)?.getTime() ?? null
                : C.calendarDate(row[field], field)?.getTime() ?? null;
        const stableIdentityMatch = row => stableIdentityFields.every(field =>
            identityValue(row, field) === identityValue(identity, field));
        const starts = new Map();
        for (const row of rows) {
            const key = `${C.calendarDate(row.hmeromhnia_proslhpshs)?.getTime() ?? ''}:` +
                `${effectiveStart(row)?.getTime() ?? ''}`;
            if (!starts.has(key)) starts.set(key, []);
            starts.get(key).push(row);
        }
        for (const group of starts.values()) {
            if (!group.some(stableIdentityMatch)) continue;
            const resolved = resolveDeterministicPollutedTarget(group, currentEmployee);
            if (resolved.target) return { mode: MODE_CORRECT_EXISTING,
                historyId: String(resolved.target._id) };
        }
    }
    const date = (row, field) => field === 'hmeromhnia_isxyos_oron_ergasias_apo' ? effectiveStart(row) :
        field === 'hmeromhnia_isxyos_oron_ergasias_eos' ? effectiveEnd(row) :
            C.calendarDate(row[field], field);
    const matches = rows.filter(row => IDENTITY_FIELDS.every(field =>
        (date(row, field)?.getTime() ?? null) === (date(identity, field)?.getTime() ?? null)));
    if (matches.length > 1) throw failure('EMPLOYEE_PROFILE_AMBIGUOUS_IDENTITY');
    return matches.length ? { mode: MODE_CORRECT_EXISTING, historyId: String(matches[0]._id) } :
        { mode: MODE_NEW_VERSION, historyId: null };
}

function appendPredecessors({ openRows, datedRows, rows, current, from, rehireOperation }) {
    if (openRows.length <= 1) return openRows;
    const overlap = () => { throw failure('EMPLOYEE_PROFILE_HISTORY_OVERLAP'); };
    if (rehireOperation) overlap();
    const day = value => C.calendarDate(value)?.getTime() ?? null;
    const hire = day(current?.hmeromhnia_proslhpshs);
    const start = effectiveStart(openRows[0])?.getTime() ?? null;
    const end = effectiveEnd(openRows[0])?.getTime() ?? null;
    const complete = openRows.filter(row => C.readEmploymentProfile(row).recorded);
    // Creation order and sequence must identify the complete snapshot as the
    // latest predecessor, independently of Mongo's result order.
    const sequence = row => Number(row.aa_eggrafhs);
    const created = row => row.createdAt ? new Date(row.createdAt).getTime() : null;
    const authoritative = complete[0];
    if (!hire || !start || from.getTime() <= start || !authoritative || complete.length !== 1 ||
        current.archived === true || current.energos === false || day(current.hmeromhnia_apoxorhshs) ||
        !C.readEmploymentProfile(current).recorded || effectiveStart(current)?.getTime() !== start ||
        (effectiveEnd(current)?.getTime() ?? null) !== end ||
        !Number.isSafeInteger(sequence(authoritative)) || !Number.isFinite(created(authoritative)) ||
        datedRows.some(row => effectiveStart(row)?.getTime() >= from.getTime()) ||
        rows.some(row => day(row.hmeromhnia_proslhpshs) > hire ||
            (day(row.hmeromhnia_proslhpshs) === hire && day(row.hmeromhnia_apoxorhshs))) ||
        openRows.some(row => day(row.hmeromhnia_proslhpshs) !== hire ||
            effectiveStart(row)?.getTime() !== start || (effectiveEnd(row)?.getTime() ?? null) !== end ||
            day(row.hmeromhnia_apoxorhshs) || !Number.isSafeInteger(sequence(row)) ||
            !Number.isFinite(created(row)) ||
            (row !== authoritative && (created(row) > created(authoritative) ||
                (created(row) === created(authoritative) && sequence(row) >= sequence(authoritative)))))) overlap();
    // A newer recorded profile outside the overlapping group would make the
    // supposedly authoritative predecessor stale.
    if (datedRows.some(row => row !== authoritative && C.readEmploymentProfile(row).recorded &&
        (effectiveStart(row)?.getTime() ?? 0) > start)) overlap();
    return openRows;
}

// Shared Add/Edit/profile writer. Never falls
// back to two independent writes on standalone MongoDB. Same transaction pattern
// as the existing weekly repo-transfer writer, without coupling its payroll code.
// New versions append chronologically. Corrections target an exact existing row
// without moving its boundaries. Retrospective INSERTION remains unsupported.
// The existing business-code allocator still owns uniqueness for NEW employees:
// the repository has no unique employee business-key index. This writer guarantees
// current/history atomicity, not cross-route concurrent code allocation.
async function writeEmployeeEmploymentProfile({ scope, input = {}, effectiveFrom, newEmployee = null, employeeId = null,
    mode = MODE_NEW_VERSION, historyId = null, maintenance = null, initialSchedules,
    scheduleModel = require('../../models/ergazomenoi').ProdhlomenaOrariaModel, [ACTIVE_SESSION]: activeSession = null,
    [EDITOR_OPERATION]: editorOperation = false, [REHIRE_OPERATION]: rehireOperation = false,
    [PREMUTATION_HISTORY_PATCHES]: preMutationHistoryPatches = null,
    [PLANNING_STATE]: planningState = null,
    [DRAFT_FINALIZATION]: draftFinalization = false,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability }) {
    Import.assertNoImportSubmission(newEmployee, input, maintenance?.employeeChanges, maintenance?.historyChanges);
    if (!scope || !['team', 'company_kod', 'kodikos'].every((key) => typeof scope[key] === 'string' && scope[key].trim())) {
        C.invalid('scope', 'team, company_kod and kodikos required');
    }
    if (![MODE_NEW_VERSION, MODE_CORRECT_EXISTING].includes(mode)) C.invalid('mode', 'unsupported mode');
    if (mode === MODE_CORRECT_EXISTING && (newEmployee || typeof historyId !== 'string' || !historyId.trim())) {
        C.invalid('historyId', 'correction requires an exact historical ID and an existing employee');
    }
    if (mode === MODE_NEW_VERSION && historyId !== null) C.invalid('historyId', 'not allowed for new version');
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos'].map((key) => [key, scope[key]]));
    for (const field of Object.keys(input)) if (!C.FACT_FIELDS.includes(field)) C.invalid(field, 'not an employment profile fact');
    const submittedFrom = effectiveFrom ? C.calendarDate(effectiveFrom, 'effectiveFrom') : null;
    const submittedNewEmployee = newEmployee;
    return inProfileTransaction(connection, capabilityProbe, async session => {
        let newEmployee = submittedNewEmployee;
        const fencedEmployeeId = planningState ? planningState.current._id : newEmployee ? null : await acquireEmployeeMutationFence({
            filter, employeeId, employeeModel, session,
            notFoundCode: employeeId ? 'EMPLOYEE_PROFILE_STALE' : 'EMPLOYEE_PROFILE_NOT_FOUND'
        });
        let from = submittedFrom;
        let result;
        const submittedInput = input, submittedMaintenance = maintenance;
        const write = async () => {
            let input = submittedInput, maintenance = submittedMaintenance;
            if (newEmployee) {
                newEmployee = { ...newEmployee, energos: employeeActiveValueForSave(newEmployee) };
            }
            const current = planningState ? planningState.current : await requestScopedLean(
                employeeModel.findOne(fencedEmployeeId ? { ...filter, _id: fencedEmployeeId } : filter),
                session, LARGE_EMPLOYEE_FIELDS_EXCLUSION);
            if (employeeId && String(current?._id) !== String(employeeId)) throw failure('EMPLOYEE_PROFILE_STALE');
            if (newEmployee && current) throw failure('EMPLOYEE_PROFILE_ALREADY_EXISTS');
            if (!newEmployee && !current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');
            if (SaveState.isTemporaryEmployee(current) && !draftFinalization) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
            if (!editorOperation && !rehireOperation && current) {
                ({ input, maintenance } = normalizeEmployeeNormalSaveRequest({ input, maintenance }, current));
            }
            let rows = planningState ? planningState.history
                : await completeHistoryLean(historyModel, filter, session);
            const persistedRows = rows;
            if (!rehireOperation && mode === MODE_CORRECT_EXISTING) {
                assertGenericHireFlagPatch(rows.find(row => String(row._id) === historyId),
                    maintenance || {});
            }
            if (maintenance && !rehireOperation) maintenance = { ...maintenance,
                employeeChanges: withoutHireEventFlag(maintenance.employeeChanges),
                historyChanges: withoutHireEventFlag(maintenance.historyChanges),
                submittedHistoryChanges: withoutHireEventFlag(maintenance.submittedHistoryChanges) };
            let canonicalBefore = null;
            let lifecycleReclassificationPlan = null;
            if (current && rows.length) {
                if (planningState && !planningState.canonicalize) {
                    canonicalBefore = { status: CANONICAL_STATUSES.CLEAN,
                        canonicalRows: rows, rowsToUpdate: [], rowsToDelete: [],
                        replacementByDeletedId: {}, cleanupRequired: false, diagnostics: {} };
                } else {
                    const prepared = await prepareCanonicalHistoryForMutation({ scope: filter,
                        currentEmployee: current, completeHistoryRows: rows,
                        referenceChecker, connection, session });
                    canonicalBefore = prepared.canonical;
                    lifecycleReclassificationPlan = prepared.reclassificationPlan;
                    if (canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
                        const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
                        error.canonicalReason = canonicalBefore.diagnostics?.reason;
                        throw error;
                    }
                    rows = prepared.historyRows;
                }
            }
            if (preMutationHistoryPatches) {
                rows = rows.map(row => ({ ...row,
                    ...(preMutationHistoryPatches.get(String(row._id)) || {}) }));
            }
            if (!from && maintenance && current && rows.length === 0) {
                const proposed = { ...current, ...Object.fromEntries(Object.entries(
                    maintenance.employeeChanges || {}).filter(([, value]) => value !== undefined)) };
                for (const field of ['hmeromhnia_isxyos_oron_ergasias_apo',
                    'hmeromhnia_allaghs_orarioy_apo', 'hmeromhnia_proslhpshs']) {
                    from = C.calendarDate(proposed[field], field);
                    if (from) break;
                }
            }
            if (!from) C.invalid('effectiveFrom', 'required safe baseline date');
            // Enforce the form policy before even the legacy Maintenance shortcut.
            // Use mapped employee category (Add and Edit have different form names).
            if (!editorOperation && (newEmployee || maintenance)) {
                const context = { ...(current || newEmployee), ...Object.fromEntries(
                    Object.entries(maintenance?.employeeChanges || {}).filter(([, value]) => value !== undefined)) };
                const breaks = C.normalizeEmploymentBreakSubmission(input, context, { allowLegacyDuration: false });
                input = { ...input, ...breaks };
                // The legacy path writes the mapped patch rather than snapshot facts.
                if (maintenance) maintenance = { ...maintenance,
                    employeeChanges: { ...maintenance.employeeChanges, ...breaks } };
                if (context.eidikh_kathgoria_ergazomenoy !== undefined) maintenance = { ...maintenance,
                    historyChanges: { ...maintenance?.historyChanges, eidikh_kathgoria_ergazomenoy: context.eidikh_kathgoria_ergazomenoy } };
            }
            let datedRows = rows.filter((row) => effectiveStart(row));
            // Maintenance supplies existing server-mapped fields, never raw request data.
            // Resolve the exact identity inside the transaction, including on retries.
            const legacyMaintenance = !draftFinalization && !editorOperation && maintenance && !newEmployee && !T.versioned(current, rows) &&
                !semanticEmploymentProfileChanged(current, maintenance, input);
            let patch = legacyMaintenance ? legacyMaintenancePatch(maintenance.employeeChanges, current) : cleanMaintenancePatch(maintenance?.employeeChanges);
            let historyPatch = cleanMaintenancePatch(maintenance?.historyChanges);
            if (!rehireOperation && C.calendarDate(current?.hmeromhnia_apoxorhshs) &&
                Object.hasOwn(patch, 'hmeromhnia_apoxorhshs') &&
                !C.calendarDate(patch.hmeromhnia_apoxorhshs)) {
                throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_REQUIRES_CONTROLLED_FLOW');
            }

            const correctableIdentityFields = new Set(maintenance?.correctableIdentityFields || []);
            if ([...correctableIdentityFields].some(field => field !== 'hmeromhnia_apoxorhshs')) {
                C.invalid('correctableIdentityFields', 'unsupported maintenance identity correction');
            }

            // Hire date is employment-cycle identity. Normal Maintenance may send
            // the unchanged hire date back from the form, but it may not create a
            // different hire identity. Only the dedicated rehire command may do so.
            if (!editorOperation && !rehireOperation && !draftFinalization && current && !newEmployee) {
                const requestedHires = [
                    patch.hmeromhnia_proslhpshs,
                    historyPatch.hmeromhnia_proslhpshs
                ]
                    .filter(value => value !== undefined && value !== null && value !== '')
                    .map(value => C.calendarDate(value));
                if (requestedHires.length) {
                    const currentHire = C.calendarDate(current.hmeromhnia_proslhpshs);
                    if (!currentHire || requestedHires.some(value =>
                        !value || value.getTime() !== currentHire.getTime())) {
                        throw failure('EMPLOYEE_PROFILE_HIRE_DATE_CHANGE_REQUIRES_REHIRE');
                    }
                }
            }

            let mutationPlan = {
                status: canonicalBefore?.status || CANONICAL_STATUSES.CLEAN,
                canonicalRows: rows,
                rowsToUpdate: canonicalBefore?.rowsToUpdate || [],
                rowsToDelete: canonicalBefore?.rowsToDelete || [],
                replacementByDeletedId: canonicalBefore?.replacementByDeletedId || {},
                cleanupRequired: canonicalBefore?.cleanupRequired === true,
                diagnostics: canonicalBefore?.diagnostics || {}
            };
            let selection = { mode, historyId };
            if (!draftFinalization && !editorOperation && !rehireOperation && maintenance && !newEmployee && mode === MODE_NEW_VERSION) {
                const ownedInput = Object.fromEntries((maintenance.submittedProfileFields || [])
                    .filter(field => input[field] !== undefined).map(field => [field, input[field]]));
                const semanticProfilePatch = semanticEmploymentProfilePatch(current, {
                    employeeChanges: Object.fromEntries(Object.entries(patch)
                        .filter(([field]) => HISTORY_CURRENT_FIELDS.has(field))),
                    historyChanges: maintenance.submittedHistoryChanges || historyPatch,
                    identity: maintenance.identity
                }, ownedInput);
                const submittedHistory = {
                    ...(maintenance.submittedHistoryChanges || historyPatch),
                    ...(!legacyMaintenance ? semanticProfilePatch : {})
                };
                const ownedEmployeeFields = maintenance.submittedEmployeeFields || Object.keys(patch);
                const submittedEmployeePatch = {
                    ...Object.fromEntries(Object.entries(patch).filter(([field]) =>
                        ownedEmployeeFields.includes(field) && !HISTORY_CURRENT_FIELDS.has(field))),
                    ...semanticProfilePatch
                };
                const appendSnapshot = maintenance.intentHint === MUTATION_INTENTS.APPEND_NEW_VERSION
                    ? buildCompleteProfileSnapshot({ input,
                        current: { ...current, ...patch, ...historyPatch }, effectiveFrom: from })
                    : null;
                const mutationRequest = {
                    scope: filter,
                    currentEmployee: current,
                    historyRows: lifecycleReclassificationPlan ? rows : persistedRows,
                    submittedState: {
                        effectiveFrom: from,
                        identity: maintenance.identity,
                        employeePatch: submittedEmployeePatch,
                        historyPatch: submittedHistory,
                        appendSnapshot
                    },
                    historyId: maintenance.originalHistoryId || null,
                    expectedRevision: maintenance.expectedRevision ?? null
                };
                mutationPlan = maintenance.intentHint === MUTATION_INTENTS.APPEND_NEW_VERSION
                    ? resolveEmployeeHistoryMutation({ ...mutationRequest,
                        intentHint: MUTATION_INTENTS.APPEND_NEW_VERSION })
                    : planEmployeeMaintenanceHistory(mutationRequest);
                if (mutationPlan.state === MUTATION_STATES.CONFLICT) {
                    const error = failure(mutationPlan.responseCode);
                    error.field = mutationPlan.conflicts[0]?.field || undefined;
                    error.overlapPeriods = mutationPlan.overlapPeriods;
                    error.operation = MUTATION_INTENTS.MAINTENANCE;
                    throw error;
                }
                const deferredHistoryId = [MUTATION_STATES.CORRECT_EXISTING,
                    MUTATION_STATES.MOVE_EXISTING_BOUNDARY].includes(mutationPlan.state)
                    ? mutationPlan.targetHistoryId : null;
                if (deferredHistoryId) {
                    mutationPlan.historyPatch = {
                        ...cleanupPatchFor(mutationPlan, deferredHistoryId),
                        ...mutationPlan.historyPatch
                    };
                }
                rows = mutationPlan.canonicalRows;
                datedRows = rows.filter(row => effectiveStart(row));
                const contractEndExplicitlySubmitted =
                    Object.hasOwn(submittedEmployeePatch, CONTRACT_END_FIELD) ||
                    Object.hasOwn(submittedHistory, CONTRACT_END_FIELD);
                const contractEndHistoryMutationFields = Object.keys(mutationPlan.historyPatch || {});
                const currentProfileMutationFields = Object.keys(mutationPlan.employeePatch || {})
                    .filter(field => HISTORY_CURRENT_FIELDS.has(field));
                const submittedContractEnds = [
                    submittedEmployeePatch[CONTRACT_END_FIELD],
                    submittedHistory[CONTRACT_END_FIELD]
                ].filter(value => value !== undefined);
                const requestedContractEndTimes = [...new Set(submittedContractEnds.map(value =>
                    C.calendarDate(value)?.getTime() ?? null))];
                const contractEndOnlyMutation = contractEndExplicitlySubmitted &&
                    [MUTATION_STATES.NO_HISTORY_CHANGE, MUTATION_STATES.CORRECT_EXISTING]
                        .includes(mutationPlan.state) &&
                    mutationPlan.cleanupRequired !== true && !lifecycleReclassificationPlan &&
                    requestedContractEndTimes.length === 1 &&
                    requestedContractEndTimes[0] !== null &&
                    contractEndHistoryMutationFields.every(field => field === CONTRACT_END_FIELD) &&
                    currentProfileMutationFields.every(field => field === CONTRACT_END_FIELD);
                if (contractEndOnlyMutation) {
                    const protectedReferences = {};
                    for (const row of persistedRows) {
                        const historyIdValue = String(row._id);
                        try {
                            protectedReferences[historyIdValue] = await checkedHistoryReferences({
                                referenceChecker, connection,
                                historyIds: [historyIdValue], session
                            });
                        } catch {
                            throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
                        }
                    }
                    const contractEndPlan = planEmployeeContractEndCorrection({
                        scope: filter,
                        currentEmployee: current,
                        completeHistoryRows: persistedRows,
                        requestedContractEnd: submittedContractEnds[0],
                        protectedReferences
                    });
                    if (![CONTRACT_END_CORRECTION_PLAN_STATUSES.APPLYABLE,
                        CONTRACT_END_CORRECTION_PLAN_STATUSES.APPLYABLE_PARTIAL_SEGMENT_SYNC,
                        CONTRACT_END_CORRECTION_PLAN_STATUSES.NO_OP]
                        .includes(contractEndPlan.status)) {
                        const error = failure('EMPLOYEE_CONTRACT_END_SEGMENT_SYNC_BLOCKED');
                        error.contractEndSegmentStatus = contractEndPlan.status;
                        error.contractEndSegmentReason = contractEndPlan.reason;
                        throw error;
                    }
                    if (contractEndPlan.status !== CONTRACT_END_CORRECTION_PLAN_STATUSES.NO_OP) {
                        const combinedCurrentPatch = {
                            ...mutationPlan.employeePatch,
                            ...contractEndPlan.currentPatch
                        };
                        const physicalPlan = buildFinalHistoryMutationPlan({
                            beforeRows: persistedRows,
                            desiredRows: contractEndPlan.desiredHistoryRows,
                            historyModel
                        });
                        const cleanup = await applyOrExecuteFinalMutationPlan({ physicalPlan,
                            currentBefore: current, currentPatch: combinedCurrentPatch,
                            filter, employeeId: current._id, session, employeeModel, historyModel,
                            auditModel, auditCollectionChecker, referenceChecker, connection,
                            diagnostics: {
                                ...contractEndPlan.diagnostics,
                                operation: CONTRACT_END_SEGMENT_SYNC_OPERATION,
                                planFingerprint: contractEndPlan.planFingerprint,
                                currentPatch: { ...contractEndPlan.currentPatch },
                                maintenanceCurrentPatchFields:
                                    Object.keys(mutationPlan.employeePatch || {}).sort()
                            },
                            canonicalRepairRequired: true,
                            controlledContractEndSegmentSync: true,
                            contractEndSegmentSyncPlan: contractEndPlan,
                            contractEndSegmentSyncCurrentPatch: combinedCurrentPatch
                        }, planningState);
                        result = {
                            facts: {}, history: cleanup.verified.history.find(row =>
                                String(row._id) === contractEndPlan.diagnostics
                                    .latestCanonicalProfileId) || null,
                            currentUpdated: Object.keys(combinedCurrentPatch).length > 0,
                            employee: cleanup.verified.current,
                            mode: CONTRACT_END_SEGMENT_SYNC_OPERATION,
                            status: contractEndPlan.status,
                            cleanupRequired: false,
                            cleanup,
                            diagnostics: contractEndPlan.diagnostics,
                            idempotent: true,
                            contractEndSegmentPlan: contractEndPlan,
                            maintenanceMutationPlan: {
                                state: mutationPlan.state,
                                employeePatchFields:
                                    Object.keys(mutationPlan.employeePatch || {}).sort(),
                                historyPatchFields:
                                    Object.keys(mutationPlan.historyPatch || {}).sort()
                            }
                        };
                        return;
                    }
                }
                if (mutationPlan.state === MUTATION_STATES.NO_HISTORY_CHANGE) {
                    const reconstructionCurrentOnly = planningState?.reconstructionPreservesHistory === true;
                    const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: persistedRows,
                        desiredRows: reconstructionCurrentOnly ? persistedRows : rows, historyModel,
                        replacementByDeletedId: mutationPlan.replacementByDeletedId });
                    const cleanup = await applyOrExecuteFinalMutationPlan({ physicalPlan,
                        reconstructionCurrentOnly,
                        currentBefore: current, currentPatch: mutationPlan.employeePatch,
                        filter, employeeId: current._id, session, employeeModel, historyModel,
                        auditModel, auditCollectionChecker, referenceChecker, connection,
                        diagnostics: lifecycleReclassificationAuditDiagnostics(
                            lifecycleReclassificationPlan, persistedRows,
                            mutationPlan.diagnostics),
                        canonicalRepairRequired: !reconstructionCurrentOnly && (mutationPlan.cleanupRequired === true ||
                            lifecycleReclassificationPlan?.status ===
                                LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE) }, planningState);
                    const target = cleanup.verified.history.find(row =>
                        String(row._id) === (reconstructionCurrentOnly && maintenance.originalHistoryId
                            ? maintenance.originalHistoryId : mutationPlan.targetHistoryId)) || null;
                    result = { facts: {}, history: target,
                        currentUpdated: Object.keys(mutationPlan.employeePatch).length > 0,
                        employee: cleanup.verified.current,
                        mode: MUTATION_STATES.NO_HISTORY_CHANGE, status: mutationPlan.status,
                        cleanupRequired: mutationPlan.cleanupRequired,
                        cleanup, diagnostics: mutationPlan.diagnostics,
                        idempotent: mutationPlan.idempotent };
                    return;
                }
                selection = mutationPlan.state === MUTATION_STATES.APPEND_NEW_VERSION
                    ? { mode: MODE_NEW_VERSION, historyId: null }
                    : { mode: MODE_CORRECT_EXISTING, historyId: mutationPlan.targetHistoryId };
                if (selection.mode === MODE_CORRECT_EXISTING) {
                    patch = { ...mutationPlan.employeePatch, ...mutationPlan.historyPatch };
                    historyPatch = mutationPlan.historyPatch;
                }
            }
            const selectedHistoryId = selection.historyId;
            if (selection.mode === MODE_CORRECT_EXISTING) {
                const target = rows.find((row) => String(row._id) === selectedHistoryId);
                const boundaryMove = mutationPlan?.state === MUTATION_STATES.MOVE_EXISTING_BOUNDARY;
                const contractEndSynchronization = mutationPlan?.state ===
                    MUTATION_STATES.CORRECT_EXISTING &&
                    mutationPlan.cleanupRequired !== true &&
                    Object.keys(mutationPlan.historyPatch || {}).length === 1 &&
                    Object.hasOwn(mutationPlan.historyPatch, CONTRACT_END_FIELD);
                if (!target || !effectiveStart(target) || (!editorOperation && !boundaryMove &&
                    !contractEndSynchronization &&
                    effectiveStart(target).getTime() !== from.getTime())) {
                    throw failure('EMPLOYEE_PROFILE_CORRECTION_IDENTITY_MISMATCH');
                }
                if (!mutationPlan && !editorOperation && maintenance?.identity && selectMaintenanceMode([target], maintenance.identity).historyId !== selectedHistoryId) {
                    throw failure('EMPLOYEE_PROFILE_CORRECTION_IDENTITY_MISMATCH');
                }
                if (editorOperation && Object.hasOwn(historyPatch, 'hmeromhnia_proslhpshs')) {
                    const requestedHire = C.calendarDate(historyPatch.hmeromhnia_proslhpshs);
                    const storedHire = C.calendarDate(target.hmeromhnia_proslhpshs);
                    if ((requestedHire?.getTime() ?? null) !== (storedHire?.getTime() ?? null)) {
                        throw failure('EMPLOYEE_PROFILE_HIRE_DATE_CHANGE_REQUIRES_LIFECYCLE_REPAIR');
                    }
                }
                const originalFrom = effectiveStart(target);
                const latest = !datedRows.some(row => effectiveStart(row) > originalFrom);
                const end = (editorOperation || boundaryMove) &&
                    Object.hasOwn(historyPatch, 'hmeromhnia_isxyos_oron_ergasias_eos')
                    ? C.calendarDate(historyPatch.hmeromhnia_isxyos_oron_ergasias_eos) : effectiveEnd(target);
                const baseline = T.anchor(current);
                if (editorOperation && baseline && originalFrom.getTime() === T.day(baseline.before).getTime() && from.getTime() !== originalFrom.getTime()) {
                    throw failure('EMPLOYEE_PROFILE_RETROSPECTIVE_BOUNDARY_UNSUPPORTED');
                }
                const boundaryChanged = !contractEndSynchronization &&
                    (from.getTime() !== originalFrom.getTime() ||
                    (end?.getTime() ?? null) !== (effectiveEnd(target)?.getTime() ?? null));
                if (editorOperation && boundaryChanged && (!latest || from < originalFrom ||
                    (end && end < from) || !C.readEmploymentProfile(target).recorded)) {
                    throw failure('EMPLOYEE_PROFILE_RETROSPECTIVE_BOUNDARY_UNSUPPORTED');
                }
                if (boundaryChanged && datedRows.some((row) => String(row._id) !== selectedHistoryId &&
                    (!end || effectiveStart(row) <= end) && (!effectiveEnd(row) || effectiveEnd(row) >= from))) {
                    throw failure('EMPLOYEE_PROFILE_HISTORY_OVERLAP');
                }
                const currentFrom = effectiveStart(current);
                // A latest-row correction can update current only when its identity
                // agrees. Missing current dates are allowed for legacy Maintenance.
                if (latest && currentFrom && currentFrom.getTime() !== originalFrom.getTime() &&
                    !contractEndSynchronization) {
                    throw failure('EMPLOYEE_PROFILE_CURRENT_IDENTITY_MISMATCH');
                }
                if (!latest || editorOperation) {
                    // Never fill an old historical gap from today's employee facts.
                    // Missing facts need an explicit correction, not inferred false/0.
                    const missing = C.readEmploymentProfile(target).unrecordedFields.filter((field) =>
                        ![C.SCHEMA_VERSION, C.TYPE_VERSION].includes(field) &&
                        (!Object.prototype.hasOwnProperty.call(input, field) || input[field] === undefined));
                    if (missing.length) throw failure('EMPLOYEE_PROFILE_LEGACY_CORRECTION_REQUIRES_FACTS');
                }
                if (legacyMaintenance) historyPatch = legacyMaintenancePatch(maintenance.historyChanges, target, true);
                const source = { ...(latest && !editorOperation ? { ...current, ...target } : target), ...historyPatch };
                const snapshot = legacyMaintenance || contractEndSynchronization ? {} :
                    buildCompleteProfileSnapshot({ input, current: source, effectiveFrom: from });
                const capturedBaseline = latest && !legacyMaintenance &&
                    !contractEndSynchronization ? T.capture(current, rows, from) : null;
                const facts = legacyMaintenance || contractEndSynchronization ? {} :
                    Object.fromEntries(C.FACT_FIELDS.map((field) => [field, snapshot[field]]));
                const proposedCurrentChanges = latest ? { ...patch, ...facts,
                    ...(!legacyMaintenance && !contractEndSynchronization
                        ? currentProfileProjection(snapshot) : {}),
                    ...(capturedBaseline ? { [T.ANCHOR]: capturedBaseline } : {}) } :
                    Object.fromEntries(Object.entries(patch).filter(([field]) => !HISTORY_CURRENT_FIELDS.has(field)));
                const currentChanges = minimalSetPatch(current, proposedCurrentChanges);
                if (latest && !rehireOperation) {
                    const active = employeeActiveValueForSave({ ...current, ...currentChanges });
                    if (active !== current.energos) currentChanges.energos = active;
                }
                // Include the existing Maintenance contract mapping; preserve all
                // identity dates, sequence, creation time and surrounding rows.
                const correction = legacyMaintenance || contractEndSynchronization
                    ? { ...historyPatch }
                    : { ...historyPatch, ...snapshot,
                        afora_allagh_dialleimatos: true,
                        hmeromhnia_isxyos_dialleimatos_apo: from };
                // This Employee-only input is represented by typos_ebdomadas
                // in History. Mongoose strips it from an actual History update;
                // never include it in the expected persisted correction either.
                delete correction.apasxolhsh_basei_symbashs;
                // Corrections cannot move any identity date or overwrite the sequence.
                const mutationCorrectableFields = new Set(correctableIdentityFields);
                if (mutationPlan) {
                    mutationCorrectableFields.add('hmeromhnia_lhxhs_symbashs');
                    if (boundaryMove) for (const field of [
                        'hmeromhnia_allaghs_symbashs',
                        'hmeromhnia_allaghs_orarioy_apo',
                        'hmeromhnia_allaghs_orarioy_eos',
                        'hmeromhnia_isxyos_oron_ergasias_apo',
                        'hmeromhnia_isxyos_oron_ergasias_eos'
                    ]) mutationCorrectableFields.add(field);
                }
                for (const field of IDENTITY_FIELDS) {
                    if (!mutationCorrectableFields.has(field)) delete correction[field];
                }
                if (editorOperation || boundaryMove) {
                    for (const field of IDENTITY_FIELDS) {
                        const value = historyPatch[field];
                        if ((editorOperation || mutationCorrectableFields.has(field)) &&
                            (C.calendarDate(value)?.getTime() ?? null) !== (C.calendarDate(target[field])?.getTime() ?? null)) {
                            correction[field] = value;
                        }
                    }
                    if (boundaryChanged) {
                        correction.hmeromhnia_isxyos_oron_ergasias_apo = from;
                        correction.hmeromhnia_isxyos_oron_ergasias_eos = end;
                    }
                }
                let storedHistory = { ...target, ...correction };
                let storedEmployee = { ...current, ...currentChanges };
                let cleanup = { auditWritten: false, updated: 0, deleted: 0 };
                const desiredRows = rows.map(row => String(row._id) === String(target._id)
                    ? storedHistory : row);
                const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: persistedRows,
                    desiredRows, historyModel,
                    replacementByDeletedId: mutationPlan.replacementByDeletedId });
                cleanup = await applyOrExecuteFinalMutationPlan({ physicalPlan,
                    currentBefore: current, currentPatch: currentChanges,
                    filter, employeeId: current._id, session, employeeModel, historyModel,
                    auditModel, auditCollectionChecker, referenceChecker, connection,
                    diagnostics: lifecycleReclassificationAuditDiagnostics(
                        lifecycleReclassificationPlan, persistedRows, mutationPlan.diagnostics),
                    canonicalRepairRequired: mutationPlan.cleanupRequired === true ||
                        lifecycleReclassificationPlan?.status ===
                            LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE,
                    targetedHistoryId: target._id,
                    targetedPatch: minimalSetPatch(target, correction) }, planningState);
                storedHistory = cleanup.verified.history.find(row =>
                    normalizedHistoryId(row._id) === normalizedHistoryId(target._id));
                storedEmployee = cleanup.verified.current;
                result = { facts, history: storedHistory, currentUpdated: latest,
                    employee: storedEmployee,
                    status: mutationPlan?.status || 'CLEAN',
                    cleanupRequired: mutationPlan?.cleanupRequired === true,
                    cleanup,
                    diagnostics: mutationPlan?.diagnostics || {},
                    mode: legacyMaintenance ? MODE_LEGACY_MAINTENANCE : selection.mode };
                return;
            }
            if (datedRows.some((row) => effectiveStart(row) >= from)) throw failure('EMPLOYEE_PROFILE_NON_APPEND_CHANGE');
            const openRows = datedRows.filter((row) => !effectiveEnd(row) || effectiveEnd(row) >= from);
            const currentHireKey = C.calendarDate(current?.hmeromhnia_proslhpshs)?.getTime() ?? null;
            const rowsToClose = rehireOperation
                ? openRows.filter(row =>
                    (C.calendarDate(row.hmeromhnia_proslhpshs)?.getTime() ?? null) === currentHireKey)
                : openRows;
            appendPredecessors({ openRows: rowsToClose, datedRows, rows, current, from, rehireOperation });
            if (legacyMaintenance) historyPatch = legacyMaintenancePatch(maintenance.historyChanges, null, true);
            if (maintenance && rows.length === 0 &&
                !C.calendarDate(historyPatch.hmeromhnia_isxyos_oron_ergasias_apo)) {
                historyPatch.hmeromhnia_isxyos_oron_ergasias_apo = from;
            }
            if (current && !newEmployee && !rehireOperation && rows.length > 0) {
                const currentHire = C.calendarDate(current.hmeromhnia_proslhpshs);
                if (currentHire) {
                    patch.hmeromhnia_proslhpshs = current.hmeromhnia_proslhpshs;
                    historyPatch.hmeromhnia_proslhpshs = current.hmeromhnia_proslhpshs;
                    patch.hmeromhnia_apoxorhshs = current.hmeromhnia_apoxorhshs ?? null;
                    historyPatch.hmeromhnia_apoxorhshs =
                        current.hmeromhnia_apoxorhshs ?? null;
                    historyPatch.afora_proslhpsh = false;
                }
            }
            const snapshot = legacyMaintenance ? {} : buildCompleteProfileSnapshot({ input,
                current: { ...(current || newEmployee), ...patch, ...historyPatch }, effectiveFrom: from });
            const facts = legacyMaintenance ? {} : Object.fromEntries(C.FACT_FIELDS.map((field) => [field, snapshot[field]]));
            let until = C.calendarDate(Object.hasOwn(historyPatch, 'hmeromhnia_isxyos_oron_ergasias_eos')
                ? historyPatch.hmeromhnia_isxyos_oron_ergasias_eos
                : newEmployee?.hmeromhnia_isxyos_oron_ergasias_eos);
            const initialDeparture = newEmployee && C.calendarDate(newEmployee.hmeromhnia_apoxorhshs);
            if (initialDeparture && (!until || until > initialDeparture)) until = initialDeparture;
            if (until && until < from) C.invalid('hmeromhnia_isxyos_oron_ergasias_eos', 'end precedes start');
            if (!legacyMaintenance) snapshot.hmeromhnia_isxyos_oron_ergasias_eos = until;
            const baseline = legacyMaintenance ? null : T.capture(current, rows, from);
            const currentUpdate = legacyMaintenance ? patch : { ...patch, ...facts,
                ...currentProfileProjection(snapshot), ...(baseline ? { [T.ANCHOR]: baseline } : {}),
                hmeromhnia_isxyos_oron_ergasias_apo: snapshot.hmeromhnia_isxyos_oron_ergasias_apo,
                hmeromhnia_isxyos_oron_ergasias_eos: until };
            if (draftFinalization) {
                currentUpdate.oristikh_enhmerosh = true;
                currentUpdate.employee_draft_schedule = [];
            }
            if (rehireOperation) currentUpdate.employment_departure_restore = null;
            if (current && !rehireOperation) {
                currentUpdate.energos = employeeActiveValueForSave({ ...current, ...currentUpdate });
            }
            let employee;
            if (current) {
                employee = { ...current, ...currentUpdate };
                // The outer transaction already acquired the Employee fence before
                // planning, including corrections that ultimately write History only.
                // The complete desired employee state is applied by the shared
                // physical plan after all history changes have been derived.
            } else {
                employee = { ...newEmployee, ...filter, ...currentUpdate };
            }
            const record = { ...historyPatch, ...filter, ...snapshot,
                ...nextHistoryInsertIdentity(planningState?.retainedHistoryRows
                    ? [...rows, ...planningState.retainedHistoryRows] : rows, historyModel),
                afora_proslhpsh: !current || rehireOperation || draftFinalization };
            if (mutationPlan && rows.length === 0 && current) {
                for (const field of T.STANDARD_FIELDS) {
                    if ((!Object.hasOwn(record, field) || record[field] === undefined) &&
                        Object.hasOwn(current, field) && current[field] !== undefined) {
                        record[field] = current[field];
                    }
                }
            }
            if (mutationPlan && rows.length === 0 && current?.hmeromhnia_proslhpshs &&
                !record.hmeromhnia_proslhpshs) {
                record.hmeromhnia_proslhpshs = current.hmeromhnia_proslhpshs;
            }
            // Carry original omission context into schema validation for inherited legacy breaks.
            const prepareHistoryDocument = planned => {
                const historyDocument = typeof historyModel === 'function'
                    ? new historyModel(planned) : planned;
                if (legacyMaintenance && historyDocument.set) {
                    for (const field of C.FACT_FIELDS) historyDocument.set(field, undefined);
                }
                if (!legacyMaintenance && historyDocument.$locals) {
                    historyDocument.$locals.employmentProfileValidation = { input,
                        current: { ...(current || newEmployee), ...patch, ...historyPatch } };
                }
                return historyDocument;
            };
            const historyDocument = prepareHistoryDocument(record);
            // Mongoose defaults are not legacy facts. A baseline-compatible history
            // insertion must also remain physically unversioned after construction.
            let history;
            let cleanup = { auditWritten: false, updated: 0, deleted: 0 };
            const predecessorUntil = new Date(from);
            predecessorUntil.setUTCDate(predecessorUntil.getUTCDate() - 1);
            const closingIds = new Set(rowsToClose.map(row => String(row._id)));
            const desiredRows = rows.map(row => closingIds.has(String(row._id))
                ? { ...row, hmeromhnia_isxyos_oron_ergasias_eos: predecessorUntil } : row);
            desiredRows.push(record);
            const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: persistedRows,
                desiredRows, historyModel, historyDocumentFactory: prepareHistoryDocument,
                replacementByDeletedId: mutationPlan.replacementByDeletedId });
            const plannedCurrentPatch = current
                ? minimalSetPatch(current, currentUpdate)
                : { ...employee };
            if (current && persistedRows.length === 0 &&
                (current.hmeromhnia_isxyos_oron_ergasias_apo == null ||
                    current.hmeromhnia_isxyos_oron_ergasias_apo === '') &&
                record.hmeromhnia_isxyos_oron_ergasias_apo != null) {
                plannedCurrentPatch.hmeromhnia_isxyos_oron_ergasias_apo =
                    record.hmeromhnia_isxyos_oron_ergasias_apo;
            }
            cleanup = await applyOrExecuteFinalMutationPlan({ physicalPlan,
                currentBefore: current, currentPatch: plannedCurrentPatch,
                filter, employeeId: current?._id || employee._id, session, employeeModel, historyModel,
                auditModel, auditCollectionChecker, referenceChecker, connection,
                diagnostics: lifecycleReclassificationAuditDiagnostics(
                    lifecycleReclassificationPlan, persistedRows, mutationPlan.diagnostics),
                canonicalRepairRequired: mutationPlan.cleanupRequired === true ||
                    lifecycleReclassificationPlan?.status ===
                        LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE,
                targetedHistoryId: record._id,
                targetedPatch: auditProjection(physicalPlan.finalRows.find(row =>
                    normalizedHistoryId(row._id) === normalizedHistoryId(record._id)) || {}),
                historyDocumentFactory: prepareHistoryDocument }, planningState);
            history = cleanup.inserted[0];
            employee = cleanup.verified.current;
            result = { facts, history, employee,
                status: mutationPlan?.status || 'CLEAN',
                cleanupRequired: mutationPlan?.cleanupRequired === true,
                cleanup,
                diagnostics: mutationPlan?.diagnostics || {},
                mode: legacyMaintenance ? MODE_LEGACY_MAINTENANCE : selection.mode };
        };
        await write();
        if (planningState) return result;
        if (submittedNewEmployee && initialSchedules !== undefined) {
            await persistInitialEmployeeSchedules({ scope: filter, schedules: initialSchedules, session, scheduleModel });
            result.initialSchedulesWritten = true;
        }
        // Created documents are used by the existing post-commit PDF workflow.
        result.employee?.$session?.(null);
        return result;
    }, activeSession);
}

function withoutVolatileRequestFields(value) {
    if (Array.isArray(value)) return value.map(withoutVolatileRequestFields);
    if (!value || typeof value !== 'object' || value instanceof Date ||
        typeof value.toHexString === 'function') return value;
    return Object.fromEntries(Object.entries(value)
        .filter(([field, nested]) => field !== 'updatedAt' && nested !== undefined)
        .map(([field, nested]) => [field, withoutVolatileRequestFields(nested)]));
}

function normalizedUniqueSafeRepairSaveRequest({ input = {}, effectiveFrom, mode,
    historyId, maintenance = null } = {}) {
    const maintenanceState = maintenance ? {
        expectedRevision: maintenance.expectedRevision ?? null,
        employeeChanges: maintenance.employeeChanges || {},
        submittedEmployeeFields: maintenance.submittedEmployeeFields || [],
        historyChanges: maintenance.historyChanges || {},
        submittedHistoryChanges: maintenance.submittedHistoryChanges || {},
        submittedProfileFields: maintenance.submittedProfileFields || [],
        identity: maintenance.identity || null,
        originalHistoryId: maintenance.originalHistoryId || null,
        correctableIdentityFields: maintenance.correctableIdentityFields || [],
        intentHint: maintenance.intentHint || null
    } : null;
    return withoutVolatileRequestFields({
        input,
        effectiveFrom: C.calendarDate(effectiveFrom)?.toISOString() || null,
        mode,
        historyId,
        maintenance: maintenanceState
    });
}

function uniqueSafeRepairFailure(code, statusCode = 409, extra = {}) {
    const error = failure(code);
    error.statusCode = statusCode;
    Object.assign(error, extra);
    return error;
}

const BUSINESS_FACT_AUTHORITATIVE_FIELDS = Object.freeze([
    'energos', 'hmeromhnia_apoxorhshs',
    'hmeromhnia_isxyos_oron_ergasias_apo',
    'hmeromhnia_isxyos_oron_ergasias_eos'
]);

function originalSaveAfterBusinessFactResolution(profileRequest, selectedPlan, currentBefore) {
    const maintenance = profileRequest.maintenance;
    if (!maintenance) return profileRequest;
    const withoutAuthoritative = value => Object.fromEntries(Object.entries(value || {})
        .filter(([field]) => !BUSINESS_FACT_AUTHORITATIVE_FIELDS.includes(field)));
    const withoutAuthoritativeNames = value => (value || [])
        .filter(field => !BUSINESS_FACT_AUTHORITATIVE_FIELDS.includes(field));
    const authoritativeCurrent = { ...currentBefore, ...selectedPlan.currentPatch };
    return {
        ...profileRequest,
        maintenance: {
            ...maintenance,
            employeeChanges: withoutAuthoritative(maintenance.employeeChanges),
            submittedEmployeeFields: withoutAuthoritativeNames(
                maintenance.submittedEmployeeFields),
            historyChanges: withoutAuthoritative(maintenance.historyChanges),
            submittedHistoryChanges: withoutAuthoritative(
                maintenance.submittedHistoryChanges),
            identity: maintenance.identity ? {
                ...maintenance.identity,
                hmeromhnia_isxyos_oron_ergasias_apo:
                    authoritativeCurrent.hmeromhnia_isxyos_oron_ergasias_apo,
                hmeromhnia_isxyos_oron_ergasias_eos:
                    authoritativeCurrent.hmeromhnia_isxyos_oron_ergasias_eos,
                hmeromhnia_apoxorhshs: authoritativeCurrent.hmeromhnia_apoxorhshs
            } : maintenance.identity
        }
    };
}

function originalSaveAfterUserConfirmedCorrection(profileRequest, selectedPlan, currentBefore,
    verifiedHistory = []) {
    const maintenance = profileRequest.maintenance;
    if (!maintenance) return profileRequest;
    const correctedFields = new Set([
        ...BUSINESS_FACT_AUTHORITATIVE_FIELDS,
        ...Object.values(selectedPlan.historyPatches || {}).flatMap(patch => Object.keys(patch))
            .filter(field => !['employment_history_canonical_status',
                'employment_history_canonical_survivor_id'].includes(field))
    ]);
    const withoutCorrected = value => Object.fromEntries(Object.entries(value || {})
        .filter(([field]) => !correctedFields.has(field)));
    const withoutCorrectedNames = value => (value || [])
        .filter(field => !correctedFields.has(field));
    const authoritativeCurrent = { ...currentBefore, ...selectedPlan.currentPatch };
    const continuedTarget = maintenance.originalHistoryId == null ? null
        : verifiedHistory.find(row => String(row._id) === String(maintenance.originalHistoryId));
    return {
        ...profileRequest,
        maintenance: {
            ...maintenance,
            employeeChanges: withoutCorrected(maintenance.employeeChanges),
            submittedEmployeeFields: withoutCorrectedNames(maintenance.submittedEmployeeFields),
            historyChanges: withoutCorrected(maintenance.historyChanges),
            submittedHistoryChanges: withoutCorrected(maintenance.submittedHistoryChanges),
            submittedProfileFields: withoutCorrectedNames(maintenance.submittedProfileFields),
            expectedRevision: continuedTarget?.updatedAt || maintenance.expectedRevision,
            identity: maintenance.identity ? {
                ...maintenance.identity,
                hmeromhnia_isxyos_oron_ergasias_apo:
                    authoritativeCurrent.hmeromhnia_isxyos_oron_ergasias_apo,
                hmeromhnia_isxyos_oron_ergasias_eos:
                    authoritativeCurrent.hmeromhnia_isxyos_oron_ergasias_eos,
                hmeromhnia_apoxorhshs: authoritativeCurrent.hmeromhnia_apoxorhshs
            } : maintenance.identity
        }
    };
}

async function writeEmployeeEmploymentProfileWithGuidedResolution({
    [ACTIVE_SESSION]: activeSession = null,
    resolutionConfirmation: rawResolutionConfirmation = null,
    repairActor = null,
    actorUserId = undefined, userModel = undefined,
    connection = mongoose.connection,
    employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability,
    businessFactAsOfDate = new Date(),
    correctionCatalogLoader = loadEmployeeHistoryCorrectionCatalogs,
    ...profileRequest
} = {}) {
    const resolutionConfirmation = normalizeEmployeeHistoryResolutionConfirmation(
        rawResolutionConfirmation);
    const { scope, employeeId } = profileRequest;
    if (!scope || !EMPLOYEE_SCOPE_FIELDS.every(field => String(scope[field] ?? '').trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) {
        C.invalid('scope', 'existing scoped employee required');
    }
    const filter = Object.fromEntries(EMPLOYEE_SCOPE_FIELDS
        .map(field => [field, String(scope[field])]));
    const dependencies = { connection, employeeModel, historyModel, auditModel,
        auditCollectionChecker, referenceChecker, capabilityProbe };
    return inProfileTransaction(connection, capabilityProbe, async session => {
        await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session,
            notFoundCode: 'EMPLOYEE_PROFILE_STALE' });
        const current = await requestScopedLean(
            employeeModel.findOne({ ...filter, _id: employeeId }), session,
            LARGE_EMPLOYEE_FIELDS_EXCLUSION);
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current || String(current._id) !== String(employeeId)) {
            throw failure('EMPLOYEE_PROFILE_STALE');
        }
        const completeHistoryRows = (await completeHistoryLean(historyModel, filter, session))
            .sort((left, right) => String(left._id).localeCompare(String(right._id)));
        let correctionAccess = null;
        const assertResolutionRole = async (desiredHistoryRows, currentPatch = {}) => {
            if (actorUserId === undefined) return;
            correctionAccess ||= await getEmployeeHistoryAccess(actorUserId, { userModel, session });
            assertCorrectionRolePolicy({ scope: filter, currentEmployee: current,
                historyBefore: completeHistoryRows, historyAfter: desiredHistoryRows,
                currentAfter: { ...current, ...currentPatch }, accessMode: correctionAccess.mode });
        };
        const canonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: completeHistoryRows });
        let protectedReferenceSummary = {};
        let repairPlan = null;
        let multiplePlan = null;
        let businessFactPlan = null;
        let userCorrectionPlan = null;
        let correctionCatalogs = {};
        let problemScope = null;
        if (canonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY && completeHistoryRows.length) {
            for (const row of completeHistoryRows) {
                const id = String(row._id);
                try {
                    protectedReferenceSummary[id] = await checkedHistoryReferences({
                        referenceChecker, connection, historyIds: [id], session
                    });
                } catch {
                    throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
                }
            }
            repairPlan = planEmployeeHistoryUniqueSafeRepair({
                scope: filter,
                currentEmployee: current,
                completeHistoryRows,
                canonicalResult: canonical,
                protectedReferenceSummary
            });
            if (repairPlan.status !== UNIQUE_SAFE_REPAIR_PLAN_STATUSES.APPLICABLE) {
                problemScope = identifyEmployeeHistoryProblemScope({
                    scope: filter,
                    currentEmployee: current,
                    completeHistoryRows
                });
                multiplePlan = planEmployeeHistoryMultipleSafeResolution({
                    scope: filter,
                    currentEmployee: current,
                    completeHistoryRows,
                    canonicalResult: canonical,
                    problemScope,
                    protectedReferenceSummary
                });
                if (multiplePlan.status !== MULTIPLE_SAFE_RESOLUTION_PLAN_STATUSES.APPLICABLE) {
                    businessFactPlan = planEmployeeHistoryBusinessFactResolution({
                        scope: filter,
                        currentEmployee: current,
                        completeHistoryRows,
                        canonicalResult: canonical,
                        problemScope,
                        protectedReferenceSummary,
                        asOfDate: businessFactAsOfDate
                    });
                    if (businessFactPlan.status !==
                        BUSINESS_FACT_RESOLUTION_PLAN_STATUSES.APPLICABLE) {
                        try {
                            correctionCatalogs = await correctionCatalogLoader({ session });
                        } catch {
                            throw failure('EMPLOYEE_HISTORY_USER_CORRECTION_CATALOG_UNAVAILABLE');
                        }
                        userCorrectionPlan = planEmployeeHistoryUserConfirmedCorrection({
                            scope: filter,
                            currentEmployee: current,
                            completeHistoryRows,
                            canonicalResult: canonical,
                            problemScope,
                            protectedReferenceSummary,
                            catalogs: correctionCatalogs
                        });
                    }
                }
            }
        }

        if (repairPlan?.status === UNIQUE_SAFE_REPAIR_PLAN_STATUSES.APPLICABLE) {
            const uniqueConfirmation = rawResolutionConfirmation == null ? null
                : normalizeUniqueSafeRepairConfirmation(rawResolutionConfirmation);
            const normalizedSaveRequest = normalizedUniqueSafeRepairSaveRequest(profileRequest);
            const confirmationFingerprint = buildUniqueSafeRepairStateFingerprint({
                scope: filter,
                currentEmployee: current,
                completeHistoryRows,
                protectedReferenceSummary,
                repairPlan,
                normalizedSaveRequest
            });
            const resolutionAnalysis = buildUniqueSafeRepairResolutionAnalysis({
                repairPlan, sourceStateFingerprint: confirmationFingerprint
            });
            if (!resolutionAnalysis) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            }
            if (!uniqueConfirmation) {
                await assertResolutionRole(repairPlan.desiredHistoryRows, repairPlan.currentPatch);
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_UNIQUE_SAFE_REPAIR_REQUIRED', 409, {
                    resolutionRequired: true,
                    resolution: buildUniqueSafeRepairPublicResolution({
                        analysis: resolutionAnalysis,
                        fingerprint: confirmationFingerprint
                    })
                });
            }
            if (uniqueConfirmation.fingerprint !== confirmationFingerprint) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_UNIQUE_SAFE_REPAIR_STALE');
            }

            await assertResolutionRole(repairPlan.desiredHistoryRows, repairPlan.currentPatch);
            const physicalPlan = buildFinalHistoryMutationPlan({
                beforeRows: completeHistoryRows,
                desiredRows: repairPlan.desiredHistoryRows,
                historyModel
            });
            const actor = repairActor && typeof repairActor === 'object' ? {
                userId: String(repairActor.userId || '').trim() || null,
                userName: String(repairActor.userName || '').trim() || null,
                ...(String(repairActor.sessionId || '').trim()
                    ? { sessionId: String(repairActor.sessionId).trim() } : {})
            } : null;
            const repair = await executeFinalMutationPlan({
                physicalPlan,
                currentBefore: current,
                currentPatch: repairPlan.currentPatch,
                filter,
                employeeId,
                session,
                employeeModel,
                historyModel,
                auditModel,
                auditCollectionChecker,
                referenceChecker,
                connection,
                diagnostics: {
                    operation: UNIQUE_SAFE_REPAIR_OPERATION,
                    repairKind: repairPlan.planKind,
                    planFingerprint: repairPlan.planFingerprint,
                    confirmationFingerprint,
                    actor,
                    referenceClass: repairPlan.referenceClass,
                    changedHistoryIds: [...repairPlan.changedHistoryIds]
                },
                canonicalRepairRequired: true,
                controlledUniqueSafeRepair: true,
                uniqueSafeRepairPlan: repairPlan
            });
            const saved = await writeEmployeeEmploymentProfile({
                ...profileRequest,
                ...dependencies,
                [ACTIVE_SESSION]: session
            });
            return { ...saved, uniqueSafeRepairApplied: true,
                uniqueSafeRepairKind: repairPlan.planKind,
                uniqueSafeRepairAuditWritten: repair.auditWritten === true };
        }

        if (multiplePlan?.status === MULTIPLE_SAFE_RESOLUTION_PLAN_STATUSES.APPLICABLE) {
            const normalizedSaveRequest = normalizedUniqueSafeRepairSaveRequest(profileRequest);
            const confirmationFingerprint = buildMultipleSafeResolutionStateFingerprint({
                scope: filter,
                currentEmployee: current,
                completeHistoryRows,
                protectedReferenceSummary,
                canonicalResult: canonical,
                problemScope,
                multiplePlan,
                normalizedSaveRequest
            });
            const resolutionAnalysis = buildMultipleSafeResolutionAnalysis({
                multiplePlan,
                sourceStateFingerprint: confirmationFingerprint
            });
            if (!resolutionAnalysis) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            }
            if (!resolutionConfirmation) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_MULTIPLE_SAFE_RESOLUTION_REQUIRED',
                    409, {
                        resolutionRequired: true,
                        resolution: buildMultipleSafePublicResolution({
                            analysis: resolutionAnalysis,
                            fingerprint: confirmationFingerprint
                        })
                    });
            }
            if (resolutionConfirmation.fingerprint !== confirmationFingerprint) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_MULTIPLE_SAFE_STALE');
            }
            const validatedConfirmation = normalizeMultipleSafeResolutionConfirmation(
                resolutionConfirmation, multiplePlan.businessOptions);
            const selectedPlan = resolveEmployeeHistoryMultipleSafeChoice({
                plannerResult: multiplePlan,
                choiceId: validatedConfirmation.choiceId,
                answers: validatedConfirmation.answers,
                currentEmployee: current,
                completeHistoryRows
            });
            await assertResolutionRole(selectedPlan.desiredHistoryRows, selectedPlan.currentPatch);
            const physicalPlan = buildFinalHistoryMutationPlan({
                beforeRows: completeHistoryRows,
                desiredRows: selectedPlan.desiredHistoryRows,
                historyModel,
                replacementByDeletedId: selectedPlan.replacementByDeletedId
            });
            const actor = repairActor && typeof repairActor === 'object' ? {
                userId: String(repairActor.userId || '').trim() || null,
                userName: String(repairActor.userName || '').trim() || null,
                ...(String(repairActor.sessionId || '').trim()
                    ? { sessionId: String(repairActor.sessionId).trim() } : {})
            } : null;
            const resolution = await executeFinalMutationPlan({
                physicalPlan,
                currentBefore: current,
                currentPatch: selectedPlan.currentPatch,
                filter,
                employeeId,
                session,
                employeeModel,
                historyModel,
                auditModel,
                auditCollectionChecker,
                referenceChecker,
                connection,
                diagnostics: {
                    operation: MULTIPLE_SAFE_RESOLUTION_OPERATION,
                    resolutionClass: RESOLUTION_CLASSES.MULTIPLE_SAFE_BUSINESS_PLANS,
                    resolutionKind: multiplePlan.resolutionKind,
                    shapeKind: multiplePlan.shapeKind,
                    selectedBusinessOptionId: selectedPlan.choiceId,
                    normalizedAnswers: selectedPlan.normalizedAnswers,
                    stateFingerprint: confirmationFingerprint,
                    executionPlanFingerprint: selectedPlan.planFingerprint,
                    planFingerprint: selectedPlan.planFingerprint,
                    actor,
                    affectedStableIds: [...new Set([
                        ...selectedPlan.changedHistoryIds,
                        ...selectedPlan.physicalDeleteIds
                    ])].sort(),
                    referenceClass: selectedPlan.referenceClass,
                    referenceClassifications: multiplePlan.diagnostics.referenceState
                },
                canonicalRepairRequired: true,
                controlledMultipleSafeResolution: true,
                multipleSafeResolutionPlan: selectedPlan
            });
            const finalCanonical = canonicalizeEmployeeHistory({
                scope: filter,
                currentEmployee: resolution.verified.current,
                historyRows: resolution.verified.history
            });
            if (finalCanonical.status !== CANONICAL_STATUSES.CLEAN ||
                finalCanonical.cleanupRequired || !finalCanonical.idempotent) {
                throw failure('EMPLOYEE_HISTORY_MULTIPLE_SAFE_FINAL_VERIFICATION_FAILED');
            }
            const saved = await writeEmployeeEmploymentProfile({
                ...profileRequest,
                ...dependencies,
                [ACTIVE_SESSION]: session
            });
            return { ...saved,
                guidedBusinessResolutionApplied: true,
                guidedBusinessResolutionKind: multiplePlan.shapeKind,
                guidedBusinessResolutionChoice: selectedPlan.choiceId,
                guidedBusinessResolutionAuditWritten: resolution.auditWritten === true };
        }

        if (businessFactPlan?.status === BUSINESS_FACT_RESOLUTION_PLAN_STATUSES.APPLICABLE) {
            const normalizedSaveRequest = normalizedUniqueSafeRepairSaveRequest(profileRequest);
            const confirmationFingerprint = buildBusinessFactResolutionStateFingerprint({
                scope: filter,
                currentEmployee: current,
                completeHistoryRows,
                protectedReferenceSummary,
                canonicalResult: canonical,
                problemScope,
                businessFactPlan,
                normalizedSaveRequest
            });
            const resolutionAnalysis = buildBusinessFactResolutionAnalysis({
                businessFactPlan,
                sourceStateFingerprint: confirmationFingerprint
            });
            if (!resolutionAnalysis) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            }
            if (!resolutionConfirmation) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_BUSINESS_FACT_REQUIRED', 409, {
                    resolutionRequired: true,
                    resolution: buildBusinessFactPublicResolution({
                        analysis: resolutionAnalysis,
                        fingerprint: confirmationFingerprint
                    })
                });
            }
            if (resolutionConfirmation.fingerprint !== confirmationFingerprint) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_BUSINESS_FACT_STALE');
            }
            const validatedConfirmation = normalizeBusinessFactResolutionConfirmation(
                resolutionConfirmation, businessFactPlan.factQuestions);
            const selectedPlan = resolveEmployeeHistoryBusinessFacts({
                plannerResult: businessFactPlan,
                answers: validatedConfirmation.answers,
                currentEmployee: current,
                completeHistoryRows
            });
            await assertResolutionRole(selectedPlan.desiredHistoryRows, selectedPlan.currentPatch);
            const physicalPlan = buildFinalHistoryMutationPlan({
                beforeRows: completeHistoryRows,
                desiredRows: selectedPlan.desiredHistoryRows,
                historyModel,
                replacementByDeletedId: selectedPlan.replacementByDeletedId
            });
            const actor = repairActor && typeof repairActor === 'object' ? {
                userId: String(repairActor.userId || '').trim() || null,
                userName: String(repairActor.userName || '').trim() || null,
                ...(String(repairActor.sessionId || '').trim()
                    ? { sessionId: String(repairActor.sessionId).trim() } : {})
            } : null;
            let resolution;
            try {
                resolution = await executeFinalMutationPlan({
                    physicalPlan,
                    currentBefore: current,
                    currentPatch: selectedPlan.currentPatch,
                    filter,
                    employeeId,
                    session,
                    employeeModel,
                    historyModel,
                    auditModel,
                    auditCollectionChecker,
                    referenceChecker,
                    connection,
                    diagnostics: {
                        operation: BUSINESS_FACT_RESOLUTION_OPERATION,
                        resolutionClass: RESOLUTION_CLASSES.BUSINESS_FACT_REQUIRED,
                        resolutionKind: businessFactPlan.resolutionKind,
                        shapeKind: businessFactPlan.shapeKind,
                        questionIds: businessFactPlan.factQuestions.map(question => question.id),
                        normalizedBusinessAnswers: selectedPlan.normalizedAnswers,
                        stateFingerprint: confirmationFingerprint,
                        executionPlanFingerprint: selectedPlan.planFingerprint,
                        planFingerprint: selectedPlan.planFingerprint,
                        actor,
                        affectedStableIds: selectedPlan.affectedStableIds,
                        referenceClass: selectedPlan.referenceClass,
                        referenceClassifications: selectedPlan.referenceClassifications,
                        currentLifecycleBefore: {
                            energos: current.energos,
                            hmeromhnia_apoxorhshs: current.hmeromhnia_apoxorhshs,
                            hmeromhnia_isxyos_oron_ergasias_apo:
                                current.hmeromhnia_isxyos_oron_ergasias_apo,
                            hmeromhnia_isxyos_oron_ergasias_eos:
                                current.hmeromhnia_isxyos_oron_ergasias_eos
                        },
                        currentLifecycleAfter: {
                            energos: selectedPlan.currentPatch.energos,
                            hmeromhnia_apoxorhshs:
                                selectedPlan.currentPatch.hmeromhnia_apoxorhshs,
                            hmeromhnia_isxyos_oron_ergasias_apo:
                                selectedPlan.currentPatch.hmeromhnia_isxyos_oron_ergasias_apo,
                            hmeromhnia_isxyos_oron_ergasias_eos:
                                selectedPlan.currentPatch.hmeromhnia_isxyos_oron_ergasias_eos
                        }
                    },
                    canonicalRepairRequired: true,
                    controlledBusinessFactResolution: true,
                    businessFactResolutionPlan: selectedPlan
                });
            } catch (error) {
                if (error?.code === 'EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED') {
                    throw failure('EMPLOYEE_HISTORY_BUSINESS_FACT_FINAL_VERIFICATION_FAILED');
                }
                throw error;
            }
            const finalCanonical = canonicalizeEmployeeHistory({
                scope: filter,
                currentEmployee: resolution.verified.current,
                historyRows: resolution.verified.history
            });
            if (finalCanonical.status !== CANONICAL_STATUSES.CLEAN ||
                finalCanonical.cleanupRequired || !finalCanonical.idempotent) {
                throw failure('EMPLOYEE_HISTORY_BUSINESS_FACT_FINAL_VERIFICATION_FAILED');
            }
            const continuedRequest = originalSaveAfterBusinessFactResolution(
                profileRequest, selectedPlan, current);
            const saved = await writeEmployeeEmploymentProfile({
                ...continuedRequest,
                ...dependencies,
                [ACTIVE_SESSION]: session
            });
            return { ...saved,
                businessFactResolutionApplied: true,
                businessFactResolutionKind: businessFactPlan.shapeKind,
                businessFactResolutionAuditWritten: resolution.auditWritten === true };
        }

        if (userCorrectionPlan?.status ===
            USER_CONFIRMED_CORRECTION_PLAN_STATUSES.APPLICABLE) {
            const normalizedSaveRequest = normalizedUniqueSafeRepairSaveRequest(profileRequest);
            const confirmationFingerprint = buildUserConfirmedCorrectionStateFingerprint({
                scope: filter,
                currentEmployee: current,
                completeHistoryRows,
                protectedReferenceSummary,
                canonicalResult: canonical,
                problemScope,
                userCorrectionPlan,
                normalizedSaveRequest
            });
            const resolutionAnalysis = buildUserConfirmedCorrectionAnalysis({
                userCorrectionPlan,
                sourceStateFingerprint: confirmationFingerprint
            });
            if (!resolutionAnalysis) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            }
            if (!resolutionConfirmation) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_USER_CORRECTION_REQUIRED', 409, {
                    resolutionRequired: true,
                    resolution: buildUserConfirmedCorrectionPublicResolution({
                        analysis: resolutionAnalysis,
                        fingerprint: confirmationFingerprint
                    })
                });
            }
            if (resolutionConfirmation.fingerprint !== confirmationFingerprint) {
                throw uniqueSafeRepairFailure('EMPLOYEE_HISTORY_USER_CORRECTION_STALE');
            }
            const validatedConfirmation = normalizeUserConfirmedCorrectionConfirmation(
                resolutionConfirmation, userCorrectionPlan.conflicts);
            let selectedPlan;
            try {
                selectedPlan = resolveEmployeeHistoryUserConfirmedCorrection({
                    plannerResult: userCorrectionPlan,
                    confirmation: validatedConfirmation,
                    currentEmployee: current,
                    completeHistoryRows
                });
            } catch (error) {
                if (String(error?.code || '').startsWith('EMPLOYEE_HISTORY_USER_CORRECTION_')) {
                    throw error;
                }
                throw uniqueSafeRepairFailure(
                    'EMPLOYEE_HISTORY_USER_CORRECTION_SIMULATION_FAILED');
            }
            await assertResolutionRole(selectedPlan.desiredHistoryRows, selectedPlan.currentPatch);
            const physicalPlan = buildFinalHistoryMutationPlan({
                beforeRows: completeHistoryRows,
                desiredRows: selectedPlan.desiredHistoryRows,
                historyModel
            });
            const actor = repairActor && typeof repairActor === 'object' ? {
                userId: String(repairActor.userId || '').trim() || null,
                userName: String(repairActor.userName || '').trim() || null,
                ...(String(repairActor.sessionId || '').trim()
                    ? { sessionId: String(repairActor.sessionId).trim() } : {})
            } : null;
            let resolution;
            try {
                resolution = await executeFinalMutationPlan({
                    physicalPlan,
                    currentBefore: current,
                    currentPatch: selectedPlan.currentPatch,
                    filter,
                    employeeId,
                    session,
                    employeeModel,
                    historyModel,
                    auditModel,
                    auditCollectionChecker,
                    referenceChecker,
                    connection,
                    diagnostics: {
                        operation: USER_CONFIRMED_CORRECTION_OPERATION,
                        resolutionClass: RESOLUTION_CLASSES.BUSINESS_FACT_REQUIRED,
                        resolutionKind: userCorrectionPlan.resolutionKind,
                        shapeKind: userCorrectionPlan.shapeKind,
                        responsibilityAccepted: true,
                        conflictsShown: selectedPlan.conflictsShown,
                        normalizedBusinessDecisions: selectedPlan.normalizedDecisions,
                        correctionIntents: selectedPlan.normalizedDecisions
                            .filter(decision => [
                                'CORRECT_EXISTING_HISTORICAL_FACT',
                                'REAL_HISTORICAL_CHANGE'
                            ].includes(decision.intent))
                            .map(decision => decision.intent),
                        stateFingerprint: confirmationFingerprint,
                        executionPlanFingerprint: selectedPlan.planFingerprint,
                        planFingerprint: selectedPlan.planFingerprint,
                        fieldImpactRegistryVersion: selectedPlan.fieldImpactRegistryVersion,
                        actor,
                        affectedStableIds: selectedPlan.affectedStableIds,
                        referenceClass: selectedPlan.referenceClass,
                        referenceClassifications: selectedPlan.referenceClassifications
                    },
                    canonicalRepairRequired: true,
                    controlledUserConfirmedCorrection: true,
                    userConfirmedCorrectionPlan: selectedPlan
                });
            } catch (error) {
                if (error?.code === 'EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED') {
                    throw failure('EMPLOYEE_HISTORY_USER_CORRECTION_FINAL_VERIFICATION_FAILED');
                }
                throw error;
            }
            const continuedRequest = originalSaveAfterUserConfirmedCorrection(
                profileRequest, selectedPlan, current, resolution.verified.history);
            const saved = await writeEmployeeEmploymentProfile({
                ...continuedRequest,
                ...dependencies,
                [ACTIVE_SESSION]: session
            });
            return { ...saved,
                userConfirmedCorrectionApplied: true,
                userConfirmedCorrectionKind: userCorrectionPlan.shapeKind,
                userConfirmedCorrectionAuditWritten: resolution.auditWritten === true };
        }

        if (resolutionConfirmation) {
            const code = resolutionConfirmation.responsibilityAccepted === true
                ? 'EMPLOYEE_HISTORY_USER_CORRECTION_STALE'
                : !Object.hasOwn(resolutionConfirmation, 'choiceId')
                ? 'EMPLOYEE_HISTORY_BUSINESS_FACT_STALE'
                : resolutionConfirmation.choiceId === 'APPLY_UNIQUE_SAFE_PLAN'
                    ? 'EMPLOYEE_HISTORY_UNIQUE_SAFE_REPAIR_STALE'
                    : 'EMPLOYEE_HISTORY_MULTIPLE_SAFE_STALE';
            throw uniqueSafeRepairFailure(code);
        }
        return writeEmployeeEmploymentProfile({
            ...profileRequest,
            ...dependencies,
            [ACTIVE_SESSION]: session
        });
    }, activeSession);
}

// Normal Maintenance keeps its existing writer and its private planning path.
// Only this entry point owns the composite transaction. The browser supplies
// neither a History plan nor historical evidence.
async function writeEmployeeEmploymentProfileWithAutomaticReconstruction({
    reconstruction = null, actorUserId, userModel = require('../../models/userModel'),
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel, auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences, capabilityProbe = transactionCapability,
    correctionCatalogLoader = loadEmployeeHistoryCorrectionCatalogs, ...profileRequest
} = {}) {
    const A = AutomaticReconstruction;
    const S = require('./employeeHistoryAutomaticReconstructionSaveContract');
    const { authorize, actorAccess, buildAutomaticReconstructionAudit } =
        require('./employeeHistoryAutomaticReconstructionApplyService');
    const { buildEmployeeHistoryReconstructionPreview } = require('./employeeHistoryReconstructionPreviewService');
    S.validateApproval(reconstruction);
    const { scope, employeeId } = profileRequest;
    if (!scope || !EMPLOYEE_SCOPE_FIELDS.every(field => typeof scope[field] === 'string' && scope[field].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) C.invalid('scope', 'existing scoped employee required');
    const dependencies = { connection, employeeModel, historyModel, auditModel,
        auditCollectionChecker, referenceChecker, capabilityProbe };
    const submittedRequest = profileRequest;
    const noWrite = Symbol('compositeNoWrite');
    const stateToken = (current, history, plan) => A.buildAutomaticReconstructionPreviewToken({
        scope, currentEmployee: current, completeHistoryRows: history, plan });
    try {
        return await inProfileTransaction(connection, capabilityProbe, async session => {
            // Initial discovery is a read-only snapshot: even the technical fence
            // is absent. Approval acquires the same existing fence before reads.
            if (reconstruction) await acquireEmployeeMutationFence({ filter: scope, employeeId,
                employeeModel, session, notFoundCode: A.PREFIX + 'STALE' });
            const current = await employeeModel.findOne({ ...scope, _id: employeeId })
                .select('+employee_profile_mutation_sequence').session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
            if (!current) throw failure('EMPLOYEE_PROFILE_STALE');
            const profileRequest = normalizeEmployeeNormalSaveRequest(submittedRequest, current);
            const normalizedRequest = normalizedUniqueSafeRepairSaveRequest(profileRequest);
            const query = historyModel.find(scope);
            query.mongooseOptions({ includeRedundantHistoryArtifacts: true });
            const history = await query.select('+history_reference_fence').session(session).lean();
            const plan = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: current, completeHistoryRows: history });
            const freshStateToken = stateToken(current, history, plan);
            const previewToken = S.saveToken(freshStateToken, normalizedRequest, actorUserId);
            if (reconstruction && !A.tokenMatches(reconstruction.previewToken, previewToken)) {
                // Exact successful retries return the original save result without
                // repeating either writer. No-op abort rolls back this attempt's fence.
                const completed = await auditModel.findOne({ mutationSource: A.OPERATION,
                    'employeeScope.employee_id': current._id,
                    ...Object.fromEntries(EMPLOYEE_SCOPE_FIELDS.map(field => [`employeeScope.${field}`, scope[field]])),
                    'diagnostics.applyTokenHash': A.hash(reconstruction.previewToken),
                    'diagnostics.actor.userId': String(actorUserId) }).session(session).lean();
                if (!completed || completed.diagnostics.compositeVersion !== S.VERSION ||
                    completed.diagnostics.saveRequestHash !== A.hash(normalizedUniqueSafeRepairSaveRequest(
                        normalizeEmployeeNormalSaveRequest(submittedRequest, completed.currentBefore))) ||
                    completed.diagnostics.persistedStateHash !== A.hash(freshStateToken)) {
                    throw A.failure('STALE');
                }
                await actorAccess({ actorUserId, userModel, session, scope });
                throw { [noWrite]: true, result: { employee: current,
                    history: history.find(row => String(row._id) === completed.diagnostics.savedHistoryId) || null,
                    mode: completed.diagnostics.savedMode, automaticReconstructionApplied: true, alreadyApplied: true } };
            }
            if (A.isNoOp(plan) || !['PLANNED', 'REVIEW_REQUIRED'].includes(plan.status)) {
                if (reconstruction) throw A.failure('STALE');
                // Existing guided/manual decisions and standalone behavior survive.
                return writeEmployeeEmploymentProfileWithGuidedResolution({ ...profileRequest,
                    ...dependencies, actorUserId, userModel, correctionCatalogLoader, [ACTIVE_SESSION]: session });
            }
            await authorize({ actorUserId, userModel, session, scope, current, history, plan });
            S.assertRecordedValidityBoundaries({ plan, currentEmployee: current, historyRows: history });
            const physicalPlan = A.buildAutomaticReconstructionPhysicalPlan({ plan, completeHistoryRows: history });
            // Only the exact originally selected row's revision may advance
            // after this server-owned reconstruction; the original expectation
            // must match the persisted row before accepting that advancement.
            const maintenance = profileRequest.maintenance;
            const targetId = maintenance?.originalHistoryId || profileRequest.historyId;
            const targetBefore = history.find(row => String(row._id) === targetId);
            if (maintenance?.expectedRevision && targetBefore &&
                new Date(maintenance.expectedRevision).getTime() !== new Date(targetBefore.updatedAt).getTime()) {
                throw failure('EMPLOYEE_PROFILE_STALE');
            }
            const targetAfter = physicalPlan.expectedRows.find(row => String(row._id) === targetId);
            const originalIntent = S.originalSaveWithoutReconstructionEchoes(profileRequest, current, plan, targetAfter);
            const continuedRequest = { ...originalIntent, ...(maintenance ? { maintenance: {
                ...originalIntent.maintenance, expectedRevision: targetAfter?.updatedAt || maintenance.expectedRevision
            } } : {}) };
            const planningState = { current, history: physicalPlan.expectedRows,
                canonicalize: true, reconstructionPreservesHistory: true,
                executionSteps: [], normalizeCurrentPatch(patch) {
                    if (!employeeModel.schema?.path) return patch;
                    // Match the existing Mongoose update's casts/strict boundary
                    // without applying document defaults to persisted facts.
                    return Object.fromEntries(Object.entries(patch).flatMap(([field, value]) => {
                        const path = employeeModel.schema.path(field);
                        return path ? [[field, path.applySetters(value, null)]] : [];
                    }));
                } };
            const saved = await writeEmployeeEmploymentProfile({ ...continuedRequest, ...dependencies,
                [ACTIVE_SESSION]: session, [PLANNING_STATE]: planningState });
            S.assertCompatiblePlans(plan, planningState.history);
            const finalPlan = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: planningState.current, completeHistoryRows: planningState.history });
            const originalIds = new Set(history.map(row => String(row._id)));
            const normalSaveInsertedVersion = planningState.history.some(row => !originalIds.has(String(row._id)));
            // A legitimate new version can supply new optional evidence to the
            // planner. Never use that future evidence to rewrite earlier rows.
            // For ordinary edits the persisted planner must remain exactly NO_OP.
            if (!normalSaveInsertedVersion && (!A.isNoOp(finalPlan) || finalPlan.rowDiffs.length)) throw A.failure('FINAL_VERIFICATION_FAILED');
            if (!reconstruction) {
                const catalogs = await correctionCatalogLoader({ session });
                const error = A.failure('REQUIRED', 200);
                error.previewToken = previewToken;
                error.reconstructionPreview = buildEmployeeHistoryReconstructionPreview({ plan,
                    completeHistoryRows: history, catalogs, scope, currentEmployee: current });
                throw error;
            }
            const persistedToken = stateToken(planningState.current, planningState.history, finalPlan);
            const auditRecord = buildAutomaticReconstructionAudit({ scope, current, history, physicalPlan,
                plan, actorUserId, previewToken, persistedToken });
            Object.assign(auditRecord.diagnostics, { compositeVersion: S.VERSION,
                saveRequestHash: A.hash(normalizedRequest), savedHistoryId: String(saved.history?._id || ''),
                savedMode: saved.mode });
            await executeEmployeeHistoryAutomaticReconstructionPlan({ ...dependencies, physicalPlan,
                currentBefore: current, filter: scope, employeeId, session,
                automaticReconstructionPlan: plan, automaticHistoryBefore: history, automaticAuditRecord: auditRecord });
            let verified;
            for (const step of planningState.executionSteps) {
                if (step.reconstructionCurrentOnly) await executeReconstructionCurrentOnlySave(step);
                else verified = (await executeFinalMutationPlan(step)).verified;
            }
            const finalCurrent = await employeeModel.findOne({ ...scope, _id: employeeId })
                .select('+employee_profile_mutation_sequence').session(session).lean();
            const finalQuery = historyModel.find(scope);
            finalQuery.mongooseOptions({ includeRedundantHistoryArtifacts: true });
            const finalHistory = await finalQuery.select('+history_reference_fence').session(session).lean();
            const persistedPlan = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: finalCurrent, completeHistoryRows: finalHistory });
            if ((!normalSaveInsertedVersion && (!A.isNoOp(persistedPlan) || persistedPlan.rowDiffs.length)) ||
                stateToken(finalCurrent, finalHistory, persistedPlan) !== persistedToken) throw A.failure('FINAL_VERIFICATION_FAILED');
            return { ...saved, employee: verified?.current || finalCurrent,
                history: finalHistory.find(row => String(row._id) === String(saved.history?._id)) || null,
                automaticReconstructionApplied: true };
        });
    } catch (error) {
        if (error?.[noWrite]) return error.result;
        if (error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
            error?.errorLabels?.includes('UnknownTransactionCommitResult')) throw A.failure('COMMIT_UNCERTAIN', 503);
        throw error;
    }
}

const writeEmployeeEmploymentProfileWithUniqueSafeRepair =
    writeEmployeeEmploymentProfileWithGuidedResolution;

// A first-departure Save owns discovery, approval and both mutations. Private
// planning symbols reuse the actual departure guards without touching the DB.
async function writeEmployeeDepartureWithAutomaticReconstruction({ reconstruction = null, actorUserId,
    userModel = require('../../models/userModel'), connection = mongoose.connection,
    employeeModel = ErgazomenoiModel, historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences, capabilityProbe = transactionCapability,
    correctionCatalogLoader = loadEmployeeHistoryCorrectionCatalogs, ...submittedRequest } = {}) {
    const A = AutomaticReconstruction;
    const S = require('./employeeHistoryAutomaticReconstructionSaveContract');
    const D = require('./employeeDepartureAutomaticReconstructionContract');
    const { authorize, buildAutomaticReconstructionAudit } = require('./employeeHistoryAutomaticReconstructionApplyService');
    const { buildEmployeeHistoryReconstructionPreview } = require('./employeeHistoryReconstructionPreviewService');
    S.validateApproval(reconstruction);
    const { scope, employeeId } = submittedRequest;
    if (!scope || !EMPLOYEE_SCOPE_FIELDS.every(field => typeof scope[field] === 'string' && scope[field].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) throw A.failure('INVALID_REQUEST', 400);
    const dependencies = { connection, employeeModel, historyModel, auditModel, auditCollectionChecker,
        referenceChecker, capabilityProbe };
    const historyFailure = error => ['EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED',
        'EMPLOYEE_DEPARTURE_HISTORY_REQUIRED', 'EMPLOYEE_DEPARTURE_CURRENT_CYCLE_MISMATCH',
        'EMPLOYEE_DEPARTURE_CONFLICT'].includes(error?.code);
    const planningState = (current, history, preserve = false) => ({ current, history,
        reconstructionPreservesHistory: preserve, executionSteps: [], normalizeCurrentPatch(patch) {
            if (!employeeModel.schema?.path) return patch;
            return Object.fromEntries(Object.entries(patch).flatMap(([field, value]) => {
                const path = employeeModel.schema.path(field);
                return path ? [[field, path.applySetters(value, null)]] : [];
            }));
        } });
    try {
        return await inProfileTransaction(connection, capabilityProbe, async session => {
            if (reconstruction) await acquireEmployeeMutationFence({ filter: scope, employeeId,
                employeeModel, session, notFoundCode: A.PREFIX + 'STALE' });
            const current = await employeeModel.findOne({ ...scope, _id: employeeId })
                .select('+employee_profile_mutation_sequence').session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
            if (!current) throw A.failure('STALE');
            const history = await completeHistoryLean(historyModel, scope, session, '+history_reference_fence');
            const request = D.normalizeFirstDepartureRequest(normalizeEmployeeNormalSaveRequest({
                ...submittedRequest, maintenance: {
                    ...submittedRequest.maintenance, rejectConcurrentProfileChanges: true } }, current), current);
            const normalizedRequest = { ...normalizedUniqueSafeRepairSaveRequest(request),
                operation: D.OPERATION, departureDate: C.calendarDate(request.departureDate)?.toISOString() || null,
                // Bind the retained form too; it is evidence for echo guards,
                // never an authority for selecting or patching a History row.
                submittedFormValues: withoutVolatileRequestFields(request.maintenance?.submittedFormValues || {}),
                submittedFormFields: request.maintenance?.submittedFormFields || [],
                rejectConcurrentProfileChanges: request.maintenance?.rejectConcurrentProfileChanges === true };
            const plan = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: current, completeHistoryRows: history });
            const token = D.previewToken({ scope, current, history, plan, request: normalizedRequest, actorUserId });
            if (reconstruction && (!A.tokenMatches(reconstruction.previewToken, token) ||
                C.calendarDate(current.hmeromhnia_apoxorhshs))) throw A.failure('STALE');
            const normal = planningState(current, history);
            let normalError;
            try {
                await writeEmployeeDeparture({ ...request, ...dependencies,
                    [ACTIVE_SESSION]: session, [PLANNING_STATE]: normal });
            } catch (error) { normalError = error; }
            if (!reconstruction && !normalError) {
                return writeEmployeeDeparture({ ...request, ...dependencies, [ACTIVE_SESSION]: session });
            }
            if (!normalError) throw A.failure('STALE');
            if (normalError && !historyFailure(normalError)) throw normalError;
            if (A.isNoOp(plan) || !['PLANNED', 'REVIEW_REQUIRED'].includes(plan.status)) {
                throw reconstruction ? A.failure('STALE') : D.manualReview(normalError || plan.status);
            }
            await authorize({ actorUserId, userModel, session, scope, current, history, plan });
            const physicalPlan = A.buildAutomaticReconstructionPhysicalPlan({ plan, completeHistoryRows: history });
            const reconstructed = planningState(current, physicalPlan.expectedRows, true);
            let saved;
            try {
                saved = await writeEmployeeDeparture({ ...request, ...dependencies,
                    [ACTIVE_SESSION]: session, [PLANNING_STATE]: reconstructed });
            } catch (error) {
                if (historyFailure(error) || error?.code === A.PREFIX + 'BOUNDARY_FAILED') throw D.manualReview(error);
                throw error;
            }
            const finalPlan = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: reconstructed.current, completeHistoryRows: reconstructed.history });
            if (!A.isNoOp(finalPlan) || finalPlan.rowDiffs.length || reconstructed.executionSteps.length !== 1) {
                throw D.manualReview('NON_IDEMPOTENT_DEPARTURE');
            }
            // Reference eligibility is checked before offering approval and
            // checked again at both writers' boundaries in the transaction.
            for (const id of new Set([...physicalPlan.rowsToUpdate,
                ...reconstructed.executionSteps[0].physicalPlan.rowsToUpdate].map(update => update.historyId))) {
                try {
                    const references = await checkedHistoryReferences({ referenceChecker, connection, historyIds: [id], session });
                    if (partitionHistoryUpdateReferences(references).liveDereference.length) throw A.failure('REFERENCE_CHECK_FAILED');
                } catch { throw A.failure('REFERENCE_CHECK_FAILED'); }
            }
            if (!reconstruction) {
                const error = A.failure('REQUIRED_FOR_DEPARTURE', 200);
                error.previewToken = token;
                error.reconstructionPreview = buildEmployeeHistoryReconstructionPreview({ plan,
                    completeHistoryRows: history, catalogs: await correctionCatalogLoader({ session }), scope, currentEmployee: current });
                throw error;
            }
            const reconstructionOnlyPlan = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: current, completeHistoryRows: physicalPlan.expectedRows });
            const persistedToken = A.buildAutomaticReconstructionPreviewToken({ scope,
                currentEmployee: current, completeHistoryRows: physicalPlan.expectedRows, plan: reconstructionOnlyPlan });
            const audit = buildAutomaticReconstructionAudit({ scope, current, history, physicalPlan, plan,
                actorUserId, previewToken: token, persistedToken });
            Object.assign(audit.diagnostics, { compositeVersion: D.VERSION, compositeOperation: D.OPERATION,
                saveRequestHash: A.hash(normalizedRequest), requestedDeparture: normalizedRequest.departureDate });
            await executeEmployeeHistoryAutomaticReconstructionPlan({ ...dependencies, physicalPlan,
                currentBefore: current, filter: scope, employeeId, session,
                automaticReconstructionPlan: plan, automaticHistoryBefore: history, automaticAuditRecord: audit });
            // Recompute the real lifecycle plan from fresh, reconstructed
            // transactional documents, rather than executing discovery's plan.
            const afterReconstruction = await completeHistoryLean(historyModel, scope, session, '+history_reference_fence');
            const afterCurrent = await employeeModel.findOne({ ...scope, _id: employeeId })
                .select('+employee_profile_mutation_sequence').session(session).lean();
            const actual = planningState(afterCurrent, afterReconstruction, true);
            saved = await writeEmployeeDeparture({ ...request, ...dependencies,
                [ACTIVE_SESSION]: session, [PLANNING_STATE]: actual });
            if (actual.executionSteps.length !== 1) throw A.failure('FINAL_VERIFICATION_FAILED');
            await executeFinalMutationPlan(actual.executionSteps[0]);
            const finalCurrent = await employeeModel.findOne({ ...scope, _id: employeeId })
                .select('+employee_profile_mutation_sequence').session(session).lean();
            const finalHistory = await completeHistoryLean(historyModel, scope, session, '+history_reference_fence');
            const final = planEmployeeHistoryAutomaticReconstruction({ scope,
                currentEmployee: finalCurrent, completeHistoryRows: finalHistory });
            const employeeState = ({ updatedAt, employee_profile_mutation_sequence, ...row }) => row;
            if (!A.isNoOp(final) || final.rowDiffs.length ||
                !A.equal(employeeState(finalCurrent), employeeState(actual.current)) ||
                !A.equal(A.ordered(finalHistory), A.ordered(actual.history))) throw A.failure('FINAL_VERIFICATION_FAILED');
            return { ...saved, employee: finalCurrent,
                history: finalHistory.find(row => String(row._id) === String(saved.history._id)),
                automaticReconstructionApplied: true };
        });
    } catch (error) {
        if (error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
            error?.errorLabels?.includes('UnknownTransactionCommitResult')) throw A.failure('COMMIT_UNCERTAIN', 503);
        throw error;
    }
}

// First departure closes the current cycle's terminal evidence and latest
// work-terms profile without inserting another history version.
async function writeEmployeeDeparture({ scope, employeeId, departureDate, input = {}, effectiveFrom,
    maintenance = {}, connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability, [ACTIVE_SESSION]: activeSession = null,
    [PLANNING_STATE]: planningState = null }) {
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key =>
        typeof scope[key] === 'string' && scope[key].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) C.invalid('scope', 'complete employee scope required');
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos'].map(key => [key, scope[key]]));
    const submittedInput = input, submittedMaintenance = maintenance;
    return inProfileTransaction(connection, capabilityProbe, async session => {
        if (!planningState) await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session });
        let input = submittedInput, maintenance = submittedMaintenance;
        const current = planningState ? planningState.current
            : await employeeModel.findOne({ ...filter, _id: employeeId }).session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');
        // Normalize submitted base values before checking intent. Unlike derived
        // echoes, canonical zeros must survive omission of unchanged form fields.
        const normalizedEmployeeChanges = { ...maintenance.employeeChanges };
        const canonicalZeroWrites = {};
        const ownedEmployeeFields = new Set(maintenance.submittedEmployeeFields ||
            Object.keys(normalizedEmployeeChanges));
        for (const field of BASE_ZERO_NORMALIZABLE_FIELDS) {
            if (!ownedEmployeeFields.has(field) || !Object.hasOwn(normalizedEmployeeChanges, field)) continue;
            normalizedEmployeeChanges[field] = normalizeBaseExperienceValue(normalizedEmployeeChanges[field]);
            if (normalizedEmployeeChanges[field] === 0 && current[field] !== 0 &&
                departureMaintenanceValuesEqual(field, current[field], 0)) canonicalZeroWrites[field] = 0;
        }
        maintenance = { ...maintenance, employeeChanges: normalizedEmployeeChanges };
        let departureFormEchoFields = new Set(AUTO_DERIVED_READONLY_FIELDS);
        if (maintenance.rejectConcurrentProfileChanges === true) {
            const delta = assertDepartureCorrectionMaintenanceUnchanged({ current, input, maintenance });
            departureFormEchoFields = new Set([...departureFormEchoFields, ...delta.semanticallyUnchangedFields]);
        }
        const persistedRows = planningState ? planningState.history
            : await completeHistoryLean(historyModel, filter, session);
        const initialCanonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: persistedRows });
        let deferredAmbiguityDeparturePlan = null;
        let prepared;
        if (initialCanonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY &&
            initialCanonical.diagnostics?.reason === 'OVERLAPPING_GENUINE_PERIODS') {
            const maintenanceDelta = assertDepartureCorrectionMaintenanceUnchanged({
                current, input, maintenance
            });
            departureFormEchoFields = new Set([...departureFormEchoFields,
                ...(maintenanceDelta.semanticallyUnchangedFields || [])]);
            const protectedReferences = {};
            for (const row of persistedRows) {
                const id = String(row._id);
                try {
                    protectedReferences[id] = await checkedHistoryReferences({
                        referenceChecker, connection, historyIds: [id], session
                    });
                } catch {
                    throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
                }
            }
            deferredAmbiguityDeparturePlan = planEmployeeDepartureWithDeferredHistoryAmbiguity({
                scope: filter,
                currentEmployee: current,
                completeHistoryRows: persistedRows,
                requestedDepartureDate: departureDate,
                protectedReferences
            });
            if (deferredAmbiguityDeparturePlan.status !==
                DEFERRED_AMBIGUITY_DEPARTURE_PLAN_STATUSES.APPLYABLE) {
                const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
                error.canonicalReason = initialCanonical.diagnostics?.reason;
                error.deferredDepartureStatus = deferredAmbiguityDeparturePlan.status;
                error.deferredDepartureReason = deferredAmbiguityDeparturePlan.reason;
                throw error;
            }
            prepared = { canonical: initialCanonical, historyRows: persistedRows,
                reclassificationPlan: null };
        } else {
            prepared = await prepareCanonicalHistoryForMutation({ scope: filter,
                currentEmployee: current, completeHistoryRows: persistedRows,
                referenceChecker, connection, session });
        }
        const canonicalBefore = prepared.canonical;
        const lifecycleReclassificationPlan = prepared.reclassificationPlan;
        // Departure may close the uncovered tail. Its complete proposed state
        // still passes the existing postMutationCanonical before any writes.
        if (!deferredAmbiguityDeparturePlan &&
            canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY &&
            canonicalBefore.diagnostics?.reason !== 'HISTORY_COVERAGE_MISSING') {
            const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            error.canonicalReason = canonicalBefore.diagnostics?.reason;
            throw error;
        }
        const rows = prepared.historyRows;
        const transition = deferredAmbiguityDeparturePlan?.transition ||
            buildEmployeeDepartureTransition({ currentEmployee: current, history: rows, departureDate });
        // Apply the same validated echo interpretation used by the departure guard
        // before either persistence path derives its patches. Hidden browser values
        // are never copied: only fields proven unchanged against transactional current
        // state are omitted, preserving their stored representation.
        if (departureFormEchoFields.size) {
            const withoutFormEchoes = patch => Object.fromEntries(Object.entries(patch || {})
                .filter(([field]) => !departureFormEchoFields.has(field)));
            maintenance = { ...maintenance,
                employeeChanges: withoutFormEchoes(maintenance.employeeChanges),
                historyChanges: withoutFormEchoes(maintenance.historyChanges),
                ...(maintenance.submittedHistoryChanges ? {
                    submittedHistoryChanges: withoutFormEchoes(maintenance.submittedHistoryChanges)
                } : {}) };
            input = withoutFormEchoes(input);
        }
        maintenance = { ...maintenance, employeeChanges: {
            ...maintenance.employeeChanges, ...canonicalZeroWrites
        } };
        if (!rows.length) {
            // Imported employees retain the established one-row baseline transaction.
            // A future schedule start is not the validity start of a same-day
            // departure's first work-terms baseline.
            const baselineFrom = C.calendarDate(effectiveFrom) > C.calendarDate(transition.departure)
                ? current.hmeromhnia_proslhpshs : effectiveFrom;
            // The first physical proposal must already be closed. The final
            // validator must not have to manufacture a departure boundary.
            const departure = C.calendarDate(transition.departure);
            const existingEnd = C.calendarDate(current.hmeromhnia_isxyos_oron_ergasias_eos);
            const baselineClosure = {
                hmeromhnia_apoxorhshs: departure,
                hmeromhnia_isxyos_oron_ergasias_eos:
                    existingEnd && existingEnd < departure ? existingEnd : departure
            };
            return writeEmployeeEmploymentProfile({ scope, employeeId, input, effectiveFrom: baselineFrom,
                maintenance: { ...maintenance,
                    employeeChanges: { ...maintenance.employeeChanges, ...baselineClosure },
                    historyChanges: { ...maintenance.historyChanges, ...baselineClosure } },
                connection, employeeModel, historyModel, capabilityProbe,
                auditModel, auditCollectionChecker, referenceChecker,
                [ACTIVE_SESSION]: session, [PLANNING_STATE]: planningState });
        }
        const departure = C.calendarDate(transition.departure);
        const submitted = new Set(maintenance.submittedFormFields || []);
        const mappedEmployee = cleanMaintenancePatch(maintenance.employeeChanges);
        if (maintenance.submittedEmployeeFields) {
            const owned = new Set(maintenance.submittedEmployeeFields);
            for (const field of Object.keys(mappedEmployee)) if (!owned.has(field)) delete mappedEmployee[field];
        }
        for (const field of [...IDENTITY_FIELDS, 'hmeromhnia_isxyos_dialleimatos_apo']) {
            if (field === 'hmeromhnia_apoxorhshs' || field === 'hmeromhnia_isxyos_oron_ergasias_eos') continue;
            if (submitted.has(field) && Object.hasOwn(mappedEmployee, field) &&
                (C.calendarDate(mappedEmployee[field])?.getTime() ?? null) !==
                (C.calendarDate(current[field])?.getTime() ?? null)) {
                throw failure(field === 'hmeromhnia_proslhpshs'
                    ? 'EMPLOYEE_PROFILE_HIRE_DATE_CHANGE_REQUIRES_REHIRE'
                    : 'EMPLOYEE_DEPARTURE_PROFILE_CHANGE_REQUIRES_SEPARATE_SAVE');
            }
            delete mappedEmployee[field];
        }
        delete mappedEmployee.energos;
        const profileFactsChanged = semanticEmploymentProfileChanged(current, {}, input);
        let factChanges = {};
        if (profileFactsChanged) {
            if (!C.readEmploymentProfile(current).recorded ||
                !C.readEmploymentProfile(transition.latestProfileRow).recorded ||
                effectiveStart(current)?.getTime() !== effectiveStart(transition.latestProfileRow)?.getTime()) {
                throw failure('EMPLOYEE_DEPARTURE_PROFILE_CHANGE_REQUIRES_SEPARATE_SAVE');
            }
            const before = C.normalizeEmploymentProfileSubmission({}, current);
            const after = C.normalizeEmploymentProfileSubmission(input, current);
            factChanges = Object.fromEntries(C.FACT_FIELDS.filter(field =>
                JSON.stringify(before[field]) !== JSON.stringify(after[field])).map(field => [field, after[field]]));
        }
        const employeePatch = { ...mappedEmployee, ...factChanges,
            hmeromhnia_apoxorhshs: departure, energos: false };
        if (!C.calendarDate(current.hmeromhnia_apoxorhshs)) {
            employeePatch.employment_departure_restore = {
                departure: transition.departure,
                terminal_id: String(transition.terminalHistoryRow._id),
                profile_id: String(transition.latestProfileRow._id),
                employee_end_clamped: Boolean(transition.clampEmployeeEnd),
                profile_end_clamped: Boolean(transition.clampProfileEnd),
                employee_end_before: current.hmeromhnia_isxyos_oron_ergasias_eos ?? null,
                profile_end_before: transition.latestProfileRow.hmeromhnia_isxyos_oron_ergasias_eos ?? null
            };
        }
        if (transition.clampEmployeeEnd) employeePatch.hmeromhnia_isxyos_oron_ergasias_eos = departure;
        else delete employeePatch.hmeromhnia_isxyos_oron_ergasias_eos;
        const mappedHistory = cleanMaintenancePatch(
            maintenance.submittedHistoryChanges || maintenance.historyChanges);
        const profilePatch = { ...factChanges };
        for (const [field, value] of Object.entries(mappedHistory)) {
            if (field === 'hmeromhnia_isxyos_dialleimatos_apo') {
                if ((C.calendarDate(value)?.getTime() ?? null) !==
                    (C.calendarDate(current[field])?.getTime() ?? null)) {
                    throw failure('EMPLOYEE_DEPARTURE_PROFILE_CHANGE_REQUIRES_SEPARATE_SAVE');
                }
                continue;
            }
            if (!HISTORY_CURRENT_FIELDS.has(field) || IDENTITY_FIELDS.includes(field) ||
                ['afora_proslhpsh', 'afora_allagh_oron_ergasias', 'afora_allagh_dialleimatos'].includes(field)) continue;
            if (JSON.stringify(value) !== JSON.stringify(current[field])) profilePatch[field] = value;
        }
        const storedEmployeePatch = minimalSetPatch(current, employeePatch);

        const historyPatches = new Map();
        const terminal = transition.terminalHistoryRow;
        const profile = transition.latestProfileRow;
        historyPatches.set(String(terminal._id), { hmeromhnia_apoxorhshs: departure });
        if (transition.clampProfileEnd) {
            const id = String(profile._id);
            historyPatches.set(id, { ...(historyPatches.get(id) || {}),
                hmeromhnia_isxyos_oron_ergasias_eos: departure });
        }
        if (Object.keys(profilePatch).length) {
            const id = String(profile._id);
            historyPatches.set(id, { ...(historyPatches.get(id) || {}), ...profilePatch });
        }
        const desiredRows = rows.map(row => {
            const id = String(row._id);
            const patch = historyPatches.get(id) || {};
            return { ...row, ...patch };
        });
        for (const [id, patch] of historyPatches) {
            const row = rows.find(item => String(item._id) === id);
            const storedPatch = minimalSetPatch(row, patch);
            if (!Object.keys(storedPatch).length) {
                historyPatches.set(id, {});
                continue;
            }
            historyPatches.set(id, storedPatch);
        }
        if (deferredAmbiguityDeparturePlan) {
            const plannedHistoryPatches = Object.fromEntries([...historyPatches]
                .filter(([, patch]) => Object.keys(patch).length)
                .sort(([left], [right]) => left.localeCompare(right)));
            if (stableStringify(storedEmployeePatch) !==
                    stableStringify(deferredAmbiguityDeparturePlan.currentPatch) ||
                stableStringify(plannedHistoryPatches) !==
                    stableStringify(deferredAmbiguityDeparturePlan.historyPatches)) {
                throw failure('EMPLOYEE_DEPARTURE_DEFERRED_AMBIGUITY_INVALID_BOUNDARY');
            }
        }
        const preserve = planningState?.reconstructionPreservesHistory === true;
        // Canonical equivalence is used only to resolve the existing lifecycle
        // target. Reconstruction owns all original rows; departure may close
        // the proven terminal/profile row, never collapse equivalent artifacts.
        if (preserve && (deferredAmbiguityDeparturePlan || lifecycleReclassificationPlan?.status ===
            LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE || Object.keys(profilePatch).length)) {
            throw AutomaticReconstruction.failure('BOUNDARY_FAILED');
        }
        const departureRows = preserve ? persistedRows.map(row => ({ ...row,
            ...(historyPatches.get(String(row._id)) || {}) })) : desiredRows;
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: persistedRows, desiredRows: departureRows,
            historyModel, replacementByDeletedId: canonicalBefore.replacementByDeletedId });
        const applied = await applyOrExecuteFinalMutationPlan({ physicalPlan,
            currentBefore: current, currentPatch: storedEmployeePatch,
            filter, employeeId: current._id, session, employeeModel, historyModel,
            auditModel, auditCollectionChecker, referenceChecker, connection,
            controlledReconstructedDeparture: preserve,
            diagnostics: deferredAmbiguityDeparturePlan
                ? { ...deferredAmbiguityDeparturePlan.diagnostics,
                    planFingerprint: deferredAmbiguityDeparturePlan.planFingerprint,
                    currentPatch: deferredAmbiguityDeparturePlan.currentPatch,
                    historyPatches: deferredAmbiguityDeparturePlan.historyPatches }
                : lifecycleReclassificationAuditDiagnostics(
                    lifecycleReclassificationPlan, persistedRows,
                    { operation: MUTATION_INTENTS.DEPARTURE }),
            canonicalRepairRequired: canonicalBefore.cleanupRequired === true ||
                lifecycleReclassificationPlan?.status ===
                    LIFECYCLE_RECLASSIFICATION_PLAN_STATUSES.APPLYABLE,
            controlledDeferredAmbiguityDeparture: Boolean(deferredAmbiguityDeparturePlan),
            deferredAmbiguityDeparturePlan,
            targetedHistoryId: terminal._id,
            targetedPatch: historyPatches.get(String(terminal._id)) || {} }, planningState);
        return { employee: applied.verified.current, mode: 'MODE_DEPARTURE',
            history: applied.verified.history.find(row => String(row._id) === String(terminal._id)),
            deferredAmbiguityDeparturePlan,
            deferredAmbiguityDeparturePostcondition:
                applied.verified.deferredAmbiguityDeparturePostcondition || null };
    }, activeSession);
}

async function loadDepartureCorrectionAuditContext({ auditModel, filter, employeeId, session }) {
    if (typeof auditModel?.find !== 'function') return [];
    let query = auditModel.find({
        'employeeScope.team': filter.team,
        'employeeScope.company_kod': filter.company_kod,
        'employeeScope.kodikos': filter.kodikos,
        'employeeScope.employee_id': employeeId
    });
    if (typeof query.sort === 'function') query = query.sort({ repairedAt: -1, _id: -1 });
    if (typeof query.limit === 'function') query = query.limit(100);
    if (typeof query.session === 'function') query = query.session(session);
    return typeof query.lean === 'function' ? query.lean() : query;
}

function departureCorrectionFailure(plan) {
    const code = plan.status === DEPARTURE_DATE_CORRECTION_PLAN_STATUSES.BLOCKED_INVALID_DATE &&
        plan.reason === 'REQUESTED_DEPARTURE_BEFORE_HIRE'
        ? 'EMPLOYEE_DEPARTURE_BEFORE_HIRE'
        : plan.status === DEPARTURE_DATE_CORRECTION_PLAN_STATUSES.BLOCKED_INVALID_DATE
            ? 'EMPLOYEE_DEPARTURE_INVALID_DATE'
            : 'EMPLOYEE_DEPARTURE_DATE_CORRECTION_BLOCKED';
    const error = failure(code);
    error.correctionStatus = plan.status;
    error.correctionReason = plan.reason;
    error.planFingerprint = plan.planFingerprint;
    return error;
}

function departureCorrectionMaintenanceDelta({ current, input, maintenance }) {
    const submittedEmployee = new Set(maintenance.submittedEmployeeFields || []);
    const employeeChanges = cleanMaintenancePatch(maintenance.employeeChanges);
    const ignoredEmployeeFields = new Set([
        'energos', 'updatedAt', 'hmeromhnia_apoxorhshs'
    ]);
    const submittedEmployeeChanges = Object.fromEntries([...submittedEmployee]
        .filter(field => Object.hasOwn(employeeChanges, field))
        .map(field => [field, employeeChanges[field]]));
    const isControlledCorrectionFormEcho = field => {
        if (field === 'logos_peratosis' && employeeChanges[field] === '' &&
            current[field] !== undefined && current[field] !== null && current[field] !== '') {
            return true;
        }
        const match = /^stoixeio_symbashs_(\d{2})_hidden$/.exec(field);
        if (!match) return false;
        const authoritativeField = `stoixeio_symbashs_${match[1]}`;
        if (!Object.hasOwn(employeeChanges, authoritativeField)) return false;
        return departureMaintenanceValuesEqual(field, employeeChanges[field],
            employeeChanges[authoritativeField]) &&
            departureMaintenanceValuesEqual(authoritativeField,
                employeeChanges[authoritativeField], current[authoritativeField]);
    };
    const semanticallyUnchangedFields = new Set([...submittedEmployee].filter(field =>
        Object.hasOwn(employeeChanges, field) &&
        (isControlledCorrectionFormEcho(field) || departureMaintenanceFormEchoMatchesCurrent({
            field,
            currentValue: current[field],
            mappedValue: employeeChanges[field],
            formData: maintenance.submittedFormValues || {}
        }))));
    // First departure owns lifecycle boundaries, not today's browser seniority
    // totals. Source inputs still pass through the unchanged mixed-change guard.
    if (!C.calendarDate(current.hmeromhnia_apoxorhshs)) {
        for (const field of AUTO_DERIVED_READONLY_FIELDS) semanticallyUnchangedFields.add(field);
    }
    const employeeFields = [...submittedEmployee].filter(field =>
        !ignoredEmployeeFields.has(field) && Object.hasOwn(employeeChanges, field) &&
        !semanticallyUnchangedFields.has(field) &&
        !departureMaintenanceValuesEqual(field, employeeChanges[field], current[field]));
    const semanticEmployeeChanges = Object.fromEntries(Object.entries(submittedEmployeeChanges)
        .filter(([field]) => !semanticallyUnchangedFields.has(field)));
    const semanticHistoryChanges = Object.fromEntries(Object.entries(
        maintenance.submittedHistoryChanges || {})
        .filter(([field]) => !semanticallyUnchangedFields.has(field)));
    const semanticInput = Object.fromEntries(Object.entries(input || {})
        .filter(([field]) => !semanticallyUnchangedFields.has(field)));
    const semanticPatch = semanticEmploymentProfilePatch(current, {
        employeeChanges: semanticEmployeeChanges,
        historyChanges: semanticHistoryChanges
    }, semanticInput);
    for (const field of ['energos', 'updatedAt', 'hmeromhnia_apoxorhshs']) {
        delete semanticPatch[field];
    }
    return {
        employeeFields: employeeFields.sort(),
        profileOrLifecycleFields: Object.keys(semanticPatch).sort(),
        semanticallyUnchangedFields: [...semanticallyUnchangedFields].sort()
    };
}

function assertDepartureCorrectionMaintenanceUnchanged({ current, input, maintenance }) {
    const delta = departureCorrectionMaintenanceDelta({ current, input, maintenance });
    if (delta.employeeFields.length || delta.profileOrLifecycleFields.length) {
        const error = failure('EMPLOYEE_DEPARTURE_PROFILE_CHANGE_REQUIRES_SEPARATE_SAVE');
        error.departureCorrectionChangedFields = [...new Set([
            ...delta.employeeFields, ...delta.profileOrLifecycleFields
        ])].sort();
        throw error;
    }
    return delta;
}

function assertDepartureCorrectionPhysicalPlan({ physicalPlan, correctionPlan,
    lifecycleReclassificationPlan }) {
    if (physicalPlan.rowsToDelete.length || physicalPlan.rowsToInsert.length ||
        stableStringify(physicalPlan.beforeRows.map(row => String(row._id)).sort()) !==
            stableStringify(physicalPlan.finalRows.map(row => String(row._id)).sort())) {
        throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_INVALID_BOUNDARY');
    }
    const expected = new Map();
    for (const [id, patch] of Object.entries(lifecycleReclassificationPlan?.historyPatches || {})) {
        expected.set(String(id), { ...(expected.get(String(id)) || {}), ...patch });
    }
    for (const [id, patch] of Object.entries(correctionPlan.historyPatches || {})) {
        expected.set(String(id), { ...(expected.get(String(id)) || {}), ...patch });
    }
    const actual = new Map(physicalPlan.rowsToUpdate.map(item => [String(item.historyId),
        Object.fromEntries(Object.entries(item.patch || {}).filter(([field]) => field !== 'updatedAt'))]));
    if (stableStringify(Object.fromEntries([...actual].sort())) !==
        stableStringify(Object.fromEntries([...expected].sort()))) {
        throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_INVALID_BOUNDARY');
    }
}

// Correcting an already stored departure is a dedicated lifecycle operation.
// The form supplies only the requested date and expected revision. Fresh
// persisted state and server-owned lifecycle evidence determine every row patch.
async function writeEmployeeDepartureDateCorrection({ scope, employeeId, requestedDepartureDate,
    expectedRevision, expectedStoredDeparture, input = {}, maintenance = {},
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    departureAuditContextLoader = loadDepartureCorrectionAuditContext,
    capabilityProbe = transactionCapability, [ACTIVE_SESSION]: activeSession = null,
    [PLANNING_STATE]: planningState = null }) {
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key =>
        typeof scope[key] === 'string' && scope[key].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) {
        C.invalid('scope', 'complete employee scope required');
    }
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos']
        .map(key => [key, scope[key]]));
    return inProfileTransaction(connection, capabilityProbe, async session => {
        if (!planningState) await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session,
            notFoundCode: 'EMPLOYEE_DEPARTURE_DATE_CORRECTION_BLOCKED' });
        const current = planningState ? planningState.current : await employeeModel.findOne({ ...filter, _id: employeeId })
            .session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current || current.archived === true) {
            throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_BLOCKED');
        }
        assertExpectedDeparture(current, expectedStoredDeparture);
        assertDepartureCorrectionMaintenanceUnchanged({ current, input, maintenance });
        const persistedRows = planningState ? planningState.history : await completeHistoryLean(historyModel, filter, session);
        const prepared = await prepareCanonicalHistoryForMutation({ scope: filter,
            currentEmployee: current, completeHistoryRows: persistedRows,
            referenceChecker, connection, session });
        const rows = prepared.historyRows;
        const protectedReferences = {};
        for (const row of rows) {
            const id = String(row._id);
            try {
                protectedReferences[id] = await checkedHistoryReferences({
                    referenceChecker, connection, historyIds: [id], session
                });
            } catch {
                throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
            }
        }
        let departureAuditContext;
        try {
            departureAuditContext = await departureAuditContextLoader({
                auditModel, filter, employeeId: current._id, session
            });
        } catch {
            throw failure('EMPLOYEE_HISTORY_AUDIT_COLLECTION_CHECK_FAILED');
        }
        const correctionPlan = planEmployeeDepartureDateCorrection({
            scope: filter,
            currentEmployee: current,
            completeHistoryRows: rows,
            requestedDepartureDate,
            protectedReferences,
            departureAuditContext
        });
        if (!correctionPlan.terminalHistoryId) throw departureCorrectionFailure(correctionPlan);
        assertExpectedHistoryRevision({ rows: persistedRows,
            targetHistoryId: correctionPlan.terminalHistoryId, expectedRevision });
        if (correctionPlan.status === DEPARTURE_DATE_CORRECTION_PLAN_STATUSES.NO_OP) {
            return { employee: current, mode: 'MODE_DEPARTURE_DATE_CORRECTION_NO_OP',
                history: rows.find(row => String(row._id) === correctionPlan.terminalHistoryId) || null,
                plan: correctionPlan, idempotent: true };
        }
        if (![DEPARTURE_DATE_CORRECTION_PLAN_STATUSES.APPLYABLE_DEPARTURE_ONLY,
            DEPARTURE_DATE_CORRECTION_PLAN_STATUSES.APPLYABLE_WITH_PROVEN_CLAMP]
            .includes(correctionPlan.status)) {
            throw departureCorrectionFailure(correctionPlan);
        }
        const verifiedPlan = planEmployeeDepartureDateCorrection({
            scope: filter,
            currentEmployee: current,
            completeHistoryRows: rows,
            requestedDepartureDate,
            protectedReferences,
            departureAuditContext
        });
        if (verifiedPlan.planFingerprint !== correctionPlan.planFingerprint ||
            verifiedPlan.status !== correctionPlan.status) {
            throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_INVALID_BOUNDARY');
        }
        const physicalPlan = buildFinalHistoryMutationPlan({
            beforeRows: persistedRows,
            desiredRows: correctionPlan.desiredHistoryRows,
            historyModel,
            replacementByDeletedId: prepared.canonical.replacementByDeletedId
        });
        assertDepartureCorrectionPhysicalPlan({ physicalPlan, correctionPlan,
            lifecycleReclassificationPlan: prepared.reclassificationPlan });
        const changedFields = {
            current: Object.keys(correctionPlan.currentPatch).sort(),
            history: Object.fromEntries(Object.entries(correctionPlan.historyPatches)
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([id, patch]) => [id, Object.keys(patch).sort()]))
        };
        const applied = await applyOrExecuteFinalMutationPlan({
            physicalPlan,
            currentBefore: current,
            currentPatch: correctionPlan.currentPatch,
            filter,
            employeeId: current._id,
            session,
            employeeModel,
            historyModel,
            auditModel,
            auditCollectionChecker,
            referenceChecker,
            connection,
            targetedHistoryId: correctionPlan.terminalHistoryId,
            targetedPatch: correctionPlan.historyPatches[correctionPlan.terminalHistoryId],
            diagnostics: {
                operation: DEPARTURE_DATE_CORRECTION_OPERATION,
                oldDeparture: correctionPlan.oldDeparture,
                newDeparture: correctionPlan.newDeparture,
                terminalHistoryId: correctionPlan.terminalHistoryId,
                changedFields,
                clampOwnership: correctionPlan.clampOwnership,
                currentPatch: correctionPlan.currentPatch,
                historyPatch: correctionPlan.historyPatches,
                protectedReferenceSummary:
                    correctionPlan.diagnostics.protectedReferenceSummary,
                planFingerprint: correctionPlan.planFingerprint,
                finalLifecycleEvents: correctionPlan.diagnostics.finalLifecycleEvents,
                lifecycleReclassification: prepared.reclassificationPlan ? {
                    status: prepared.reclassificationPlan.status,
                    planFingerprint: prepared.reclassificationPlan.planFingerprint,
                    changedHistoryIds: prepared.reclassificationPlan.changedHistoryIds
                } : null
            },
            canonicalRepairRequired: true,
            auditAfterMutation: true
        }, planningState);
        const finalCanonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: applied.verified.current, historyRows: applied.verified.history });
        const secondCanonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: applied.verified.current,
            historyRows: finalCanonical.canonicalRows });
        if (finalCanonical.status !== CANONICAL_STATUSES.CLEAN ||
            finalCanonical.cleanupRequired || !finalCanonical.idempotent ||
            secondCanonical.status !== CANONICAL_STATUSES.CLEAN ||
            secondCanonical.cleanupRequired || !secondCanonical.idempotent ||
            stableStringify(secondCanonical.canonicalRows) !==
                stableStringify(finalCanonical.canonicalRows) ||
            stableStringify(applied.verified.history.map(row => String(row._id)).sort()) !==
                stableStringify(persistedRows.map(row => String(row._id)).sort())) {
            throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
        }
        return {
            employee: applied.verified.current,
            mode: 'MODE_DEPARTURE_DATE_CORRECTION',
            history: applied.verified.history.find(row =>
                String(row._id) === correctionPlan.terminalHistoryId),
            plan: correctionPlan,
            canonical: finalCanonical,
            idempotent: true
        };
    }, activeSession);
}

function invalidDepartureCorrectionFailure(plan) {
    const code = typeof plan?.reason === 'string' &&
        plan.reason.startsWith('EMPLOYEE_HISTORY_INVALID_DEPARTURE_')
        ? plan.reason : 'EMPLOYEE_HISTORY_INVALID_DEPARTURE_CORRECTION_BLOCKED_OTHER';
    const error = failure(code);
    error.correctionStatus = plan?.status;
    error.correctionReason = plan?.reason;
    error.planFingerprint = plan?.planFingerprint;
    return error;
}

async function applyEmployeeInvalidDepartureCorrection({ filter, current, persistedRows,
    expectedRevision, expectedStoredDeparture, input, maintenance, session, employeeModel,
    historyModel, auditModel, auditCollectionChecker, referenceChecker, connection, planningState = null }) {
    if (!current || current.archived === true) {
        throw failure('EMPLOYEE_HISTORY_INVALID_DEPARTURE_CORRECTION_BLOCKED_OTHER');
    }
    assertExpectedDeparture(current, expectedStoredDeparture);
    assertDepartureCorrectionMaintenanceUnchanged({ current, input, maintenance });
    const currentHire = C.calendarDate(current.hmeromhnia_proslhpshs);
    const currentDeparture = C.calendarDate(current[INVALID_DEPARTURE_FIELD]);
    if (!currentHire || !currentDeparture || currentDeparture >= currentHire) {
        throw failure('EMPLOYEE_HISTORY_INVALID_DEPARTURE_NOT_APPLICABLE');
    }
    const matchingRows = persistedRows.filter(row =>
        !isInactiveHistoryRow(row) &&
        (C.calendarDate(row.hmeromhnia_proslhpshs)?.getTime() ?? null) === currentHire.getTime() &&
        (C.calendarDate(row[INVALID_DEPARTURE_FIELD])?.getTime() ?? null) ===
            currentDeparture.getTime());
    if (matchingRows.length !== 1) {
        throw failure('EMPLOYEE_HISTORY_INVALID_DEPARTURE_TARGET_MISMATCH');
    }
    const targetHistoryId = String(matchingRows[0]._id);
    assertExpectedHistoryRevision({ rows: persistedRows, targetHistoryId, expectedRevision });
    const correctionPlan = planEmployeeHistoryInvalidDepartureCorrection({
        scope: filter,
        currentEmployee: current,
        completeHistoryRows: persistedRows,
        targetHistoryId
    });
    if (correctionPlan.status !== INVALID_DEPARTURE_PLAN_STATUSES.APPLYABLE) {
        throw invalidDepartureCorrectionFailure(correctionPlan);
    }
    const verifiedPlan = planEmployeeHistoryInvalidDepartureCorrection({
        scope: filter,
        currentEmployee: current,
        completeHistoryRows: persistedRows,
        targetHistoryId
    });
    if (verifiedPlan.status !== correctionPlan.status ||
        verifiedPlan.planFingerprint !== correctionPlan.planFingerprint) {
        throw failure('EMPLOYEE_HISTORY_INVALID_DEPARTURE_CORRECTION_INVALID_BOUNDARY');
    }
    const physicalPlan = buildFinalHistoryMutationPlan({
        beforeRows: persistedRows,
        desiredRows: correctionPlan.desiredHistoryRows,
        historyModel
    });
    const applied = await applyOrExecuteFinalMutationPlan({
        physicalPlan,
        currentBefore: current,
        currentPatch: correctionPlan.currentPatch,
        filter,
        employeeId: current._id,
        session,
        employeeModel,
        historyModel,
        auditModel,
        auditCollectionChecker,
        referenceChecker,
        connection,
        diagnostics: {
            ...correctionPlan.diagnostics,
            operation: INVALID_DEPARTURE_CORRECTION_OPERATION,
            planFingerprint: correctionPlan.planFingerprint
        },
        targetedHistoryId: targetHistoryId,
        targetedPatch: { [INVALID_DEPARTURE_FIELD]: null },
        canonicalRepairRequired: true,
        controlledInvalidDepartureCorrection: true,
        invalidDepartureCorrectionPlan: correctionPlan,
        auditAfterMutation: true
    }, planningState);
    return {
        employee: applied.verified.current,
        mode: 'MODE_INVALID_DEPARTURE_CORRECTION',
        history: applied.verified.history.find(row => String(row._id) === targetHistoryId) || null,
        plan: correctionPlan,
        idempotent: true
    };
}

// This public boundary remains server-owned: callers express only cancellation.
// The target history identity is derived from fresh scoped state inside the transaction.
async function writeEmployeeInvalidDepartureCorrection({ scope, employeeId, expectedRevision,
    expectedStoredDeparture, input = {}, maintenance = {}, connection = mongoose.connection,
    employeeModel = ErgazomenoiModel, historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability }) {
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key =>
        typeof scope[key] === 'string' && scope[key].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) {
        C.invalid('scope', 'complete employee scope required');
    }
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos']
        .map(key => [key, scope[key]]));
    return inProfileTransaction(connection, capabilityProbe, async session => {
        await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session,
            notFoundCode: 'EMPLOYEE_HISTORY_INVALID_DEPARTURE_CORRECTION_BLOCKED_OTHER' });
        const current = await employeeModel.findOne({ ...filter, _id: employeeId })
            .session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        const persistedRows = await completeHistoryLean(historyModel, filter, session);
        return applyEmployeeInvalidDepartureCorrection({ filter, current, persistedRows,
            expectedRevision, expectedStoredDeparture, input, maintenance, session, employeeModel,
            historyModel, auditModel, auditCollectionChecker, referenceChecker, connection });
    });
}

// A mistaken departure is reversed only with the before-image recorded by the
// departure writer. Older clamped records without provenance fail closed.
async function writeEmployeeDepartureCancellation({ scope, employeeId, input = {}, maintenance = {},
    expectedRevision, expectedStoredDeparture,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability, [ACTIVE_SESSION]: activeSession = null,
    [PLANNING_STATE]: planningState = null }) {
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key =>
        typeof scope[key] === 'string' && scope[key].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) C.invalid('scope', 'complete employee scope required');
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos'].map(key => [key, scope[key]]));
    return inProfileTransaction(connection, capabilityProbe, async session => {
        if (!planningState) await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session,
            notFoundCode: 'EMPLOYEE_DEPARTURE_CANCELLATION_CONFLICT' });
        const current = planningState ? planningState.current : await employeeModel.findOne({ ...filter, _id: employeeId }).session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current || current.archived === true) {
            throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_CONFLICT');
        }
        assertExpectedDeparture(current, expectedStoredDeparture);
        const persistedRows = planningState ? planningState.history : await completeHistoryLean(historyModel, filter, session);
        const currentHire = C.calendarDate(current.hmeromhnia_proslhpshs);
        const currentDeparture = C.calendarDate(current.hmeromhnia_apoxorhshs);
        if (currentHire && currentDeparture && currentDeparture < currentHire) {
            return applyEmployeeInvalidDepartureCorrection({ filter, current, persistedRows,
                expectedRevision, expectedStoredDeparture, input, maintenance, session,
                employeeModel, historyModel, auditModel, auditCollectionChecker,
                referenceChecker, connection, planningState });
        }
        if (current.energos !== false) {
            throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_CONFLICT');
        }
        const canonicalBefore = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: persistedRows });
        if (canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            error.canonicalReason = canonicalBefore.diagnostics?.reason;
            throw error;
        }
        const rows = canonicalBefore.canonicalRows;
        const departure = C.calendarDate(current.hmeromhnia_apoxorhshs);
        const marker = current.employment_departure_restore;
        if (!departure || !marker || marker.departure !== departure.toISOString().slice(0, 10)) {
            throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_PROVENANCE_REQUIRED');
        }
        const comparable = (field, value) => {
            if (value == null || value === '') return null;
            const path = ErgazomenoiModel.schema.path(field);
            const cast = path ? path.cast(value) : value;
            if (cast == null || cast === '') return null;
            return cast instanceof Date ? cast.toISOString() : JSON.stringify(cast);
        };
        const submitted = new Set(maintenance.submittedEmployeeFields || []);
        const mapped = cleanMaintenancePatch(maintenance.employeeChanges);
        const restoredEnd = marker.employee_end_clamped
            ? marker.employee_end_before : current.hmeromhnia_isxyos_oron_ergasias_eos;
        const hasOtherEmployeeChange = [...submitted].some(field => {
            if (!Object.hasOwn(mapped, field) ||
                ['energos', 'hmeromhnia_apoxorhshs', 'updatedAt'].includes(field)) return false;
            const submittedValue = comparable(field, mapped[field]);
            return submittedValue !== comparable(field, current[field]) &&
                !(field === 'hmeromhnia_isxyos_oron_ergasias_eos' &&
                    submittedValue === comparable(field, restoredEnd));
        });
        const hasOtherHistoryChange = Object.entries(maintenance.submittedHistoryChanges || {})
            .some(([field, value]) => !['hmeromhnia_apoxorhshs', 'updatedAt'].includes(field) &&
                comparable(field, value) !== comparable(field, current[field]));
        if (hasOtherEmployeeChange || hasOtherHistoryChange ||
            semanticEmploymentProfileChanged(current, {}, input)) {
            throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_SEPARATE_SAVE_REQUIRED');
        }
        const cycles = buildEmploymentCycles({ currentEmployee: current, history: rows });
        const cycle = cycles.at(-1);
        if (!cycle?.is_current_cycle || cycle.departure_date !== marker.departure) {
            throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_CONFLICT');
        }
        const terminal = rows.find(row => String(row._id) === marker.terminal_id);
        const profile = rows.find(row => String(row._id) === marker.profile_id);
        if (!terminal || !profile || !cycle.history_ids.includes(marker.terminal_id) ||
            !cycle.history_ids.includes(marker.profile_id) ||
            C.calendarDate(terminal.hmeromhnia_apoxorhshs)?.getTime() !== departure.getTime() ||
            (marker.employee_end_clamped && C.calendarDate(current.hmeromhnia_isxyos_oron_ergasias_eos)?.getTime() !== departure.getTime()) ||
            (marker.profile_end_clamped && C.calendarDate(profile.hmeromhnia_isxyos_oron_ergasias_eos)?.getTime() !== departure.getTime())) {
            throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_CONFLICT');
        }
        assertExpectedHistoryRevision({ rows: persistedRows,
            targetHistoryId: terminal._id, expectedRevision });
        const employeePatch = { hmeromhnia_apoxorhshs: null, energos: true,
            employment_departure_restore: null };
        if (marker.employee_end_clamped) employeePatch.hmeromhnia_isxyos_oron_ergasias_eos = marker.employee_end_before;
        const historyPatches = new Map([[marker.terminal_id, { hmeromhnia_apoxorhshs: null }]]);
        if (marker.profile_end_clamped) historyPatches.set(marker.profile_id,
            { ...(historyPatches.get(marker.profile_id) || {}),
                hmeromhnia_isxyos_oron_ergasias_eos: marker.profile_end_before });
        const desiredRows = rows.map(row => ({ ...row,
            ...(historyPatches.get(String(row._id)) || {}) }));
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: persistedRows, desiredRows,
            historyModel, replacementByDeletedId: canonicalBefore.replacementByDeletedId });
        const applied = await applyOrExecuteFinalMutationPlan({ physicalPlan,
            currentBefore: current, currentPatch: minimalSetPatch(current, employeePatch),
            filter, employeeId: current._id, session, employeeModel, historyModel,
            auditModel, auditCollectionChecker, referenceChecker, connection,
            diagnostics: { operation: MUTATION_INTENTS.CANCEL_DEPARTURE },
            canonicalRepairRequired: canonicalBefore.cleanupRequired === true,
            targetedHistoryId: terminal._id,
            targetedPatch: historyPatches.get(marker.terminal_id) || {} }, planningState);
        return { employee: applied.verified.current, mode: 'MODE_DEPARTURE_CANCELLATION',
            history: applied.verified.history.find(row => String(row._id) === String(terminal._id)) };
    }, activeSession);
}

// Rehire appends a new profile only after the prior lifecycle evidence and
// latest work-terms profile are closed in the same transaction.
async function writeEmployeeRehire({ scope, employeeId, rehireDate, input = {},
    employeeChanges = {}, historyChanges = {},
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability }) {
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key =>
        typeof scope[key] === 'string' && scope[key].trim())) {
        C.invalid('scope', 'complete scope required');
    }
    if (typeof employeeId !== 'string' || !employeeId.trim()) {
        C.invalid('employeeId', 'required');
    }

    const filter = Object.fromEntries(
        ['team', 'company_kod', 'kodikos'].map(key => [key, scope[key]])
    );

    return inProfileTransaction(connection, capabilityProbe, async session => {
        await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session });
        const current = await employeeModel
            .findOne({ ...filter, _id: employeeId })
            .session(session)
            .lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');

        const rows = await completeHistoryLean(historyModel, filter, session);
        const canonicalBefore = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: rows });
        if (canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            error.canonicalReason = canonicalBefore.diagnostics?.reason;
            throw error;
        }
        const semanticRows = canonicalBefore.canonicalRows;
        const transition = buildEmployeeRehireTransition({
            currentEmployee: current,
            history: semanticRows,
            rehireDate,
            employeeChanges,
            historyChanges
        });

        const previousRows = transition.previous_cycle.history_ids.map(id =>
            semanticRows.find(row => String(row._id) === String(id)));
        const terminalRow = previousRows.at(-1);
        const previousRow = [...previousRows].reverse().find(row => row && effectiveStart(row));
        if (!terminalRow || !previousRow) throw failure('EMPLOYEE_REHIRE_HISTORY_REQUIRED');

        const departure = C.calendarDate(transition.previous_cycle.departure_date);
        const previousStart = effectiveStart(previousRow);
        const previousEnd = effectiveEnd(previousRow);
        if (!departure || !previousStart || previousStart > departure) {
            throw failure('EMPLOYEE_REHIRE_HISTORY_INVALID');
        }
        const profilePatch = {};
        if (!previousEnd || previousEnd > departure) profilePatch.hmeromhnia_isxyos_oron_ergasias_eos = departure;
        if (String(previousRow._id) === String(terminalRow._id)) profilePatch.hmeromhnia_apoxorhshs = departure;
        const rehirePatches = new Map();
        if (Object.keys(profilePatch).length) rehirePatches.set(String(previousRow._id), profilePatch);
        if (String(previousRow._id) !== String(terminalRow._id) &&
            C.calendarDate(terminalRow.hmeromhnia_apoxorhshs)?.getTime() !== departure.getTime()) {
            rehirePatches.set(String(terminalRow._id), { hmeromhnia_apoxorhshs: departure });
        }
        const result = await writeEmployeeEmploymentProfile({
            scope,
            employeeId,
            effectiveFrom: transition.effective_from,
            mode: MODE_NEW_VERSION,
            input,
            maintenance: {
                employeeChanges: transition.employee_changes,
                historyChanges: transition.history_changes,
                identity: transition.history_changes
            },
            connection,
            employeeModel,
            historyModel,
            auditModel,
            auditCollectionChecker,
            referenceChecker,
            capabilityProbe,
            [ACTIVE_SESSION]: session,
            [REHIRE_OPERATION]: true,
            [PREMUTATION_HISTORY_PATCHES]: rehirePatches
        });

        return {
            ...result,
            cycle_no: transition.cycle_no,
            rehire_date: transition.effective_from,
            previous_cycle: transition.previous_cycle
        };
    });
}

// Removal of the whole employee aggregate is the sole non-canonical-empty
// mutation: both master and complete scoped history disappear atomically, only
// after the same protected-reference fence has proved that no history id is in use.
async function deleteEmployeeAndEmploymentHistory({ scope, employeeId,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability }) {
    if (!scope || !['team', 'company_kod', 'kodikos'].every(key =>
        typeof scope[key] === 'string' && scope[key].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) {
        C.invalid('scope', 'complete employee scope required');
    }
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos']
        .map(key => [key, scope[key]]));
    return inProfileTransaction(connection, capabilityProbe, async session => {
        await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session });
        const current = await employeeModel.findOne({ ...filter, _id: employeeId })
            .session(session).lean();
        if (!current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');
        const rows = await completeHistoryLean(historyModel, filter, session);
        const canonicalBefore = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: rows });
        if (canonicalBefore.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            error.canonicalReason = canonicalBefore.diagnostics?.reason;
            throw error;
        }
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: rows,
            desiredRows: [], historyModel });
        const applied = await executeFinalMutationPlan({ physicalPlan,
            currentBefore: current, currentPatch: {}, filter, employeeId,
            session, employeeModel, historyModel, auditModel, auditCollectionChecker,
            referenceChecker, connection, diagnostics: { operation: 'DELETE_EMPLOYEE' },
            deleteCurrent: true });
        return { deletedEmployee: 1, deletedHistory: applied.deleted };
    });
}

async function repairEmployeeHistoryCanonical({ scope, employeeId,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability }) {
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos'].map(field => {
        const value = String(scope?.[field] ?? '').trim();
        if (!value) C.invalid('scope', 'complete employee scope required');
        return [field, value];
    }));
    return inProfileTransaction(connection, capabilityProbe, async session => {
        await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session });
        const current = await employeeModel.findOne({ ...filter, _id: employeeId })
            .session(session).lean();
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');
        const rows = await completeHistoryLean(historyModel, filter, session);
        const canonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: current, historyRows: rows });
        if (canonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY) {
            const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
            error.canonicalReason = canonical.diagnostics?.reason;
            throw error;
        }
        if (!canonical.cleanupRequired) return { employee: current, history: rows,
            changed: false, canonical };
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: rows,
            desiredRows: canonical.canonicalRows, historyModel,
            replacementByDeletedId: canonical.replacementByDeletedId });
        const applied = await executeFinalMutationPlan({ physicalPlan,
            currentBefore: current, currentPatch: {}, filter, employeeId: current._id,
            session, employeeModel, historyModel, auditModel, auditCollectionChecker,
            referenceChecker, connection,
            diagnostics: { ...canonical.diagnostics, operation: 'LEGACY_NORMALIZATION' },
            canonicalRepairRequired: true });
        return { employee: applied.verified.current, history: applied.verified.history,
            changed: true, canonical, applied };
    });
}

// One-time legacy policy entry point. The pure plan is deliberately recomputed
// from fresh transactional state and all physical mutations still flow through
// the same canonical mutation boundary used by ordinary history maintenance.
async function repairEmployeeLegacyOpenCycles({ scope, employeeId,
    expectedPlanFingerprint = null,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel,
    auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences,
    capabilityProbe = transactionCapability }) {
    const filter = Object.fromEntries(['team', 'company_kod', 'kodikos'].map(field => {
        const value = String(scope?.[field] ?? '').trim();
        if (!value) C.invalid('scope', 'complete employee scope required');
        return [field, value];
    }));
    if (typeof employeeId !== 'string' || !employeeId.trim()) {
        C.invalid('employeeId', 'exact employee id required');
    }
    if (expectedPlanFingerprint != null &&
        !/^[0-9a-f]{64}$/i.test(String(expectedPlanFingerprint))) {
        C.invalid('expectedPlanFingerprint', 'valid SHA-256 required');
    }
    return inProfileTransaction(connection, capabilityProbe, async session => {
        await acquireEmployeeMutationFence({ filter, employeeId, employeeModel, session });
        const current = await requestScopedLean(
            employeeModel.findOne({ ...filter, _id: employeeId }), session,
            LARGE_EMPLOYEE_FIELDS_EXCLUSION);
        if (SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_REQUIRED');
        if (!current) throw failure('EMPLOYEE_PROFILE_NOT_FOUND');
        const rows = await completeHistoryLean(historyModel, filter, session);
        const cleanupPlan = planEmployeeLegacyOpenCycleCleanup({ scope: filter,
            currentEmployee: current, completeHistoryRows: rows });
        if (cleanupPlan.status !== LEGACY_CLEANUP_PLAN_STATUSES.APPLYABLE) {
            const error = failure(cleanupPlan.status);
            error.cleanupReason = cleanupPlan.reason;
            throw error;
        }
        if (expectedPlanFingerprint &&
            cleanupPlan.planFingerprint !== String(expectedPlanFingerprint).toLowerCase()) {
            throw failure('EMPLOYEE_LEGACY_OPEN_CYCLE_CLEANUP_FINGERPRINT_MISMATCH');
        }
        if (!cleanupPlan.diagnostics.currentEmployeeUnchanged) {
            throw failure('BLOCKED_CURRENT_CHANGE_REQUIRED');
        }
        const referencedPolicyRows = [];
        for (const historyId of cleanupPlan.policyRemovedHistoryIds) {
            let references;
            try {
                references = await checkedHistoryReferences({ referenceChecker, connection,
                    historyIds: [historyId], session });
            } catch {
                throw failure('EMPLOYEE_HISTORY_REFERENCE_CHECK_FAILED');
            }
            if (references.length && !cleanupPlan.replacementByDeletedId[historyId]) {
                referencedPolicyRows.push({ historyId, references });
            }
        }
        if (referencedPolicyRows.length) {
            const error = failure('BLOCKED_REFERENCED_CORRUPTED_CYCLE');
            error.references = referencedPolicyRows;
            throw error;
        }
        const historyDocumentFactory = source => typeof historyModel === 'function'
            ? new historyModel(source, null, source.employment_profile_source === FOUNDATION_SOURCE
                ? { defaults: false } : undefined)
            : source;
        const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: rows,
            desiredRows: cleanupPlan.desiredHistoryRows, historyModel,
            historyDocumentFactory,
            replacementByDeletedId: cleanupPlan.replacementByDeletedId });
        const applied = await executeFinalMutationPlan({ physicalPlan,
            currentBefore: current, currentPatch: {}, filter, employeeId: current._id,
            session, employeeModel, historyModel, auditModel, auditCollectionChecker,
            referenceChecker, connection,
            diagnostics: { ...cleanupPlan.diagnostics,
                operation: 'LEGACY_OPEN_CYCLE_CLEANUP',
                planFingerprint: cleanupPlan.planFingerprint },
            historyDocumentFactory,
            canonicalRepairRequired: true,
            controlledLegacyOpenCycleCleanup: true });
        const verifiedCanonical = canonicalizeEmployeeHistory({ scope: filter,
            currentEmployee: applied.verified.current,
            historyRows: applied.verified.history });
        if (verifiedCanonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY ||
            verifiedCanonical.cleanupRequired || !verifiedCanonical.idempotent ||
            Object.keys(verifiedCanonical.employeePatch || {}).length ||
            stableStringify(applied.verified.current) !== stableStringify(current)) {
            throw failure('EMPLOYEE_PROFILE_FINAL_VERIFICATION_FAILED');
        }
        return { employee: applied.verified.current, history: applied.verified.history,
            changed: true, cleanupPlan, canonical: verifiedCanonical, applied };
    });
}
// Automatic reconstruction retains the sole physical write boundary above.
// Callers must acquire the existing Employee fence and authorize every row.
async function executeEmployeeHistoryAutomaticReconstructionPlan({ approvedHistoryInput = null, ...options }) {
    return executeFinalMutationPlan({ ...options, [MAINTENANCE_APPROVAL]: approvedHistoryInput,
        controlledAutomaticReconstruction: true, currentPatch: {} });
}

// A sealed, freshly authorized single-case proposal. This path deliberately
// bypasses global cleanup/planning while retaining the sole physical boundary.
async function executeEmployeeHistoryApprovedProposalPlan({ proof, ...options }) {
    return executeFinalMutationPlan({ ...options, controlledApprovedProposal: proof,
        currentBefore: proof.current, currentPatch: {}, filter: proof.scope });
}

// Server-owned normal Maintenance: lifecycle writers are used only as planners.
// Their intermediate states never reach MongoDB. Manual History is a separate API.
async function planEmployeeMaintenance({ request, current, history, session, dependencies, reconstructed = false,
    originalHistory = history, approvedHistoryInput = null }) {
    const { normalizeEmployeeMaintenanceIntent } = require('../../utils/ergazomenoi/employeeMaintenanceIntent');
    assertExpectedDeparture(current, request.expectedStoredDeparture);
    const intent = normalizeEmployeeMaintenanceIntent(request, current);
    const { scope, employeeId } = request;
    const physicalHistory = history;
    history = maintenanceHistoryState(approvedHistoryInput, history, current).historyRows;
    const state = { current, history, retainedHistoryRows: physicalHistory,
        canonicalize: true, reconstructionPreservesHistory: reconstructed, executionSteps: [],
        normalizeCurrentPatch(patch) {
            if (!dependencies.employeeModel.schema?.path) return patch;
            return Object.fromEntries(Object.entries(patch).flatMap(([field, value]) => {
                const path = dependencies.employeeModel.schema.path(field);
                return path ? [[field, path.applySetters(value, null)]] : [];
            }));
        } };
    const submitted = intent.maintenance.employeeChanges;
    const departureField = 'hmeromhnia_apoxorhshs';
    const storedDeparture = C.calendarDate(current[departureField]);
    const requestedDeparture = Object.hasOwn(submitted, departureField)
        ? C.calendarDate(submitted[departureField]) : storedDeparture;
    const lifecycleOperation = !storedDeparture && requestedDeparture ? 'FIRST_DEPARTURE'
        : storedDeparture && !requestedDeparture ? 'CANCEL_DEPARTURE'
        : storedDeparture?.getTime() !== requestedDeparture?.getTime() ? 'CORRECT_DEPARTURE' : null;
    const options = { ...dependencies, scope, employeeId, input: {}, maintenance: {},
        [ACTIVE_SESSION]: session, [PLANNING_STATE]: state };
    let lifecycleResult = null;
    const initialCanonical = canonicalizeEmployeeHistory({ scope, currentEmployee: current, historyRows: history });
    const alreadyReconstructed = initialCanonical.status !== CANONICAL_STATUSES.TRUE_AMBIGUITY &&
        initialCanonical.cleanupRequired && AutomaticReconstruction.isNoOp(planEmployeeHistoryAutomaticReconstruction({
            scope, currentEmployee: current, completeHistoryRows: history }));
    const preserveHistory = reconstructed || alreadyReconstructed;
    state.reconstructionPreservesHistory = preserveHistory;
    if (!preserveHistory && initialCanonical.cleanupRequired &&
        !(storedDeparture && storedDeparture < C.calendarDate(current.hmeromhnia_proslhpshs))) {
        throw failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
    }
    if (!history.length) {
        if (physicalHistory.length && require('./employeeHistoryArchiveStateService').archivedIds(approvedHistoryInput).size) {
            // Retired originals are not permission to recreate their terms from
            // today's master. A missing active baseline needs explicit evidence.
            throw require('./employeeHistorySaveValidationService').historySaveFailure({
                issues: [{ reason: 'HISTORY_COVERAGE_MISSING' }], verification: { coverageGaps: [{
                    from: current.hmeromhnia_proslhpshs, to: current.hmeromhnia_apoxorhshs }] } });
        }
        // An imported Employee's first baseline uses persisted historical facts,
        // not a full-form echo. Build it in memory before the lifecycle plan.
        const baseline = Object.fromEntries(Object.entries(current).filter(([field]) => HISTORY_CURRENT_FIELDS.has(field)));
        await writeEmployeeEmploymentProfile({ ...options, effectiveFrom: effectiveStart(current) || current.hmeromhnia_proslhpshs,
            maintenance: { employeeChanges: {}, historyChanges: baseline,
                submittedHistoryChanges: baseline, submittedEmployeeFields: [], submittedProfileFields: [] } });
    }
    if (lifecycleOperation === 'FIRST_DEPARTURE') {
        lifecycleResult = await writeEmployeeDeparture({ ...options, departureDate: requestedDeparture,
            effectiveFrom: effectiveStart(current) || current.hmeromhnia_proslhpshs });
    } else if (lifecycleOperation === 'CORRECT_DEPARTURE') {
        lifecycleResult = await writeEmployeeDepartureDateCorrection({ ...options,
            requestedDepartureDate: requestedDeparture });
    } else if (lifecycleOperation === 'CANCEL_DEPARTURE') {
        lifecycleResult = await writeEmployeeDepartureCancellation(options);
    }
    const lifecycleStep = lifecycleOperation ? state.executionSteps.at(-1) : null;
    const withoutDeparture = patch => Object.fromEntries(Object.entries(patch || {})
        .filter(([field]) => field !== departureField));
    const maintenance = { ...intent.maintenance,
        employeeChanges: withoutDeparture(submitted),
        historyChanges: withoutDeparture(intent.maintenance.historyChanges),
        submittedHistoryChanges: withoutDeparture(intent.maintenance.submittedHistoryChanges),
        expectedRevision: null };
    // A passive clamped end was removed against the original persisted state;
    // an explicit new end survives and takes precedence over cancellation restore.
    let result = lifecycleResult;
    const applicable = planEmployeeMaintenanceHistory({ scope, currentEmployee: state.current,
        historyRows: state.history, submittedState: {} });
    if (applicable.state === MUTATION_STATES.CONFLICT) throw failure(applicable.responseCode);
    // A normal Save corrects the uniquely identified existing current period,
    // including a boundary plus facts. It never implies an appended version.
    maintenance.originalHistoryId = applicable.targetHistoryId;
    if (Object.keys(maintenance.employeeChanges).length || Object.keys(maintenance.historyChanges).length ||
        Object.keys(intent.input || {}).length || !lifecycleResult) {
        result = await writeEmployeeEmploymentProfile({ ...options, input: intent.input,
            effectiveFrom: maintenance.employeeChanges.hmeromhnia_isxyos_oron_ergasias_apo ||
                maintenance.historyChanges.hmeromhnia_isxyos_oron_ergasias_apo ||
                effectiveStart(state.current) || state.current.hmeromhnia_proslhpshs,
            maintenance });
    }
    if (preserveHistory) {
        const ids = new Set(state.history.map(row => String(row._id)));
        state.history = [...state.history, ...history.filter(row => !ids.has(String(row._id)))];
        // Reconstruction can retain several physical rows for ONE logical
        // period. A profile correction belongs to that whole period; leaving
        // an older physical copy unchanged would make the next reconstruction
        // undo the approved original Save. Membership comes only from the
        // server planner, and temporal edits never propagate through this path.
        const baseline = planEmployeeHistoryAutomaticReconstruction({ scope,
            currentEmployee: current, completeHistoryRows: history });
        const targetId = String(result?.history?._id || '');
        const before = history.find(row => String(row._id) === targetId);
        const after = state.history.find(row => String(row._id) === targetId);
        const contract = require('./employeeHistoryAutomaticReconstructionContract');
        const period = baseline.logicalPeriods.find(item =>
            item.sourceHistoryIds.some(id => String(id) === targetId));
        if (AutomaticReconstruction.isNoOp(baseline) && before && after && period?.sourceHistoryIds.length > 1 &&
            [contract.HIRE, contract.START, contract.END, contract.DEPARTURE].every(field =>
                AutomaticReconstruction.equal(before[field], after[field]))) {
            const changedProfile = Object.fromEntries(contract.PROFILE_FIELDS
                .filter(field => !AutomaticReconstruction.equal(before[field], after[field]))
                .map(field => [field, after[field]]));
            const members = new Set(period.sourceHistoryIds.map(String));
            state.history = state.history.map(row => members.has(String(row._id))
                ? { ...row, ...changedProfile } : row);
        }
    }
    const canonical = canonicalizeEmployeeHistory({ scope, currentEmployee: state.current, historyRows: state.history });
    if (canonical.status === CANONICAL_STATUSES.TRUE_AMBIGUITY || !preserveHistory && canonical.cleanupRequired) {
        const error = failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
        error.canonicalReason = canonical.diagnostics?.reason;
        throw error;
    }
    buildEmploymentCycles({ currentEmployee: state.current, history: canonical.canonicalRows });
    // Recompute only for this explicitly saved employee, after controlled
    // departure/cancellation and all profile changes have been planned.
    state.current.energos = employeeActiveValueForSave({ ...state.current,
        energos: request.maintenance?.employeeChanges?.energos ?? current.energos });
    state.history = physicalMaintenanceRows(approvedHistoryInput, state.history);
    const physicalPlan = buildFinalHistoryMutationPlan({ beforeRows: physicalHistory, desiredRows: state.history,
        historyModel: dependencies.historyModel,
        historyDocumentFactory: state.executionSteps.find(step => step.historyDocumentFactory)?.historyDocumentFactory });
    // Ordinary Maintenance never silently consolidates/renumbers existing rows.
    if (history.length && (physicalPlan.rowsToInsert.length || physicalPlan.rowsToDelete.length ||
        physicalPlan.rowsToUpdate.some(row => Object.hasOwn(row.patch, 'aa_eggrafhs')))) {
        throw failure('EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED');
    }
    const currentPatch = minimalSetPatch(current, state.current);
    delete currentPatch.employee_profile_mutation_sequence;
    const target = result?.history || lifecycleResult?.history;
    const expectedRevision = request.maintenance?.expectedRevision;
    if (expectedRevision !== undefined && expectedRevision !== null) {
        const before = originalHistory.find(row => String(row._id) === String(target?._id));
        if (!before || revisionKey(before.updatedAt) !== revisionKey(expectedRevision)) throw failure('EMPLOYEE_PROFILE_STALE');
    }
    return { intent, state, physicalPlan, currentPatch, lifecycleOperation, lifecycleStep,
        targetHistoryId: target ? String(target._id) : null, preserveHistory };
}

function draftEmployeePatch(changes = {}, input = {}, current = {}) {
    Import.assertNoImportSubmission(changes, input);
    const patch = Object.fromEntries(Object.entries(changes).filter(([field, value]) => value !== undefined &&
        !['_id', '__v', 'team', 'company_kod', 'kodikos', 'createdAt', 'updatedAt',
            EMPLOYEE_MUTATION_SEQUENCE, T.ANCHOR, 'employment_departure_restore', 'oristikh_enhmerosh',
            'employee_draft_schedule', 'employment_profile_source', 'afora_proslhpsh',
            'employee_pending_history', 'employee_history_external_actions'].includes(field)));
    for (const field of Object.keys(patch)) {
        if (field.endsWith('_path') || field.startsWith('employment_') || field.startsWith('history_')) delete patch[field];
    }
    const proposed = { ...current, ...patch };
    if (!String(proposed.eponymo || '').trim() || !String(proposed.onoma || '').trim() ||
        !/^\d{9}$/.test(String(proposed.afm || '')) ||
        (proposed.amka && !/^\d{11}$/.test(String(proposed.amka))) ||
        !C.calendarDate(proposed.hmeromhnia_proslhpshs) ||
        C.calendarDate(proposed.hmeromhnia_apoxorhshs) || proposed.archived === true) {
        throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_DATA', 400);
    }
    return { ...patch, ...C.normalizeEmploymentProfileSubmission(input, proposed),
        energos: employeeActiveValueForSave(proposed) };
}

async function persistInitialEmployeeSchedules({ scope, schedules = [], session, scheduleModel }) {
    if (!Array.isArray(schedules) || schedules.length > 367) throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_DATA', 400);
    const existing = await scheduleModel.find(scope).session(session).lean();
    if (existing.length) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_HISTORY_EXISTS');
    for (const schedule of schedules) {
        const { _id, __v, team, company_kod, kodikos, ...values } = schedule;
        // Rows are mapped by the server. No caller-owned scope survives this boundary.
        await scheduleModel.create([{ ...values, ...scope }], { session });
    }
}

// This path owns exactly one business model. It never calls History, schedules,
// documents, mail, contract generators, submission helpers or reconstruction.
async function writeEmployeeDraft({ scope, employeeId = null, newEmployee = null,
    employeeChanges = {}, input = {}, draftSchedule, expectedEmployeeStateToken, actorUserId,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    userModel = require('../../models/userModel'), privilegeModel = require('../../models/privileges').UserPrivilegesModel,
    capabilityProbe = transactionCapability }) {
    if (!scope || !EMPLOYEE_SCOPE_FIELDS.every(field => typeof scope[field] === 'string' && scope[field].trim()) ||
        Boolean(employeeId) === Boolean(newEmployee)) C.invalid('scope', 'one employee identity required');
    const { authorizeEmployeeMaintenance, authorizeEmployeeCreation, authorizeEmployeeDraftCompany } = require('./employeeMaintenanceAuthorizationService');
    return inProfileTransaction(connection, capabilityProbe, async session => {
        await authorizeEmployeeDraftCompany({ scope, session });
        let current;
        let persistedId = employeeId;
        if (employeeId) {
            current = await employeeModel.findOne({ ...scope, _id: employeeId }).session(session).lean();
            await authorizeEmployeeMaintenance({ actorUserId, scope, employeeId, current, session, userModel, privilegeModel });
            if (!SaveState.isTemporaryEmployee(current)) throw SaveState.saveStateError('EMPLOYEE_SAVE_ALREADY_FINAL');
            SaveState.assertEmployeeState(current, expectedEmployeeStateToken, true);
            await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session });
            current = await employeeModel.findOne({ ...scope, _id: employeeId }).session(session).lean();
            SaveState.assertEmployeeState(current, expectedEmployeeStateToken, true);
        } else {
            await authorizeEmployeeCreation({ actorUserId, scope, session, userModel, privilegeModel });
            if (await employeeModel.findOne(scope).session(session).lean() ||
                await employeeModel.findOne({ team: scope.team, company_kod: scope.company_kod,
                    afm: newEmployee.afm }).session(session).lean()) {
                throw SaveState.saveStateError('EMPLOYEE_SAVE_STATE_STALE');
            }
            current = newEmployee;
        }
        const patch = draftEmployeePatch(employeeId ? employeeChanges : newEmployee, input, current);
        if (draftSchedule !== undefined) {
            if (!Array.isArray(draftSchedule) || draftSchedule.length > 367) throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_DATA', 400);
            patch.employee_draft_schedule = [];
            for (const row of draftSchedule) {
                const schedule = new (require('../../models/ergazomenoi').ProdhlomenaOrariaModel)({ ...row, ...scope });
                await schedule.validate();
                const { _id, __v, ...values } = schedule.toObject();
                patch.employee_draft_schedule.push(values);
            }
        }
        patch.oristikh_enhmerosh = false;
        patch.updatedAt = nextHistoryRevision(current.updatedAt);
        // Validate the complete proposed document before a query update as well.
        const document = new ErgazomenoiModel({ ...current, ...patch, ...scope });
        await document.validate();
        if (employeeId) {
            const changed = await employeeModel.updateOne({ ...scope, _id: employeeId }, { $set: patch }, { session });
            if (changed.matchedCount !== 1) throw SaveState.saveStateError('EMPLOYEE_SAVE_STATE_STALE');
        } else {
            const values = document.toObject();
            // The same reservation is used by new ordinary Add requests.
            values._id = new mongoose.Types.ObjectId(SaveState.employeeCreationId(scope));
            await employeeModel.create([values], { session });
            persistedId = String(values._id);
        }
        const employee = await employeeModel.findOne({ ...scope, _id: persistedId }).session(session).lean();
        return { employee, historyUpdated: false, temporary: true,
            employeeStateToken: SaveState.employeeStateToken(employee) };
    }).catch(error => {
        if (error?.hasErrorLabel?.('UnknownTransactionCommitResult')) throw SaveState.saveStateError('EMPLOYEE_SAVE_COMMIT_UNCERTAIN', 503);
        if (error?.code === 11000) throw SaveState.saveStateError('EMPLOYEE_SAVE_STATE_STALE');
        throw error;
    });
}

async function writeEmployeeMaintenance({ reconstruction = null, actorUserId,
    userModel = require('../../models/userModel'), privilegeModel = require('../../models/privileges').UserPrivilegesModel,
    connection = mongoose.connection, employeeModel = ErgazomenoiModel,
    historyModel = IstorikoProslhpseonAllagonModel, auditModel = EmployeeHistoryRepairAuditModel,
    auditCollectionChecker = employeeHistoryRepairAuditCollectionExists,
    referenceChecker = findHistoryIdReferences, capabilityProbe = transactionCapability,
    departureAuditContextLoader = loadDepartureCorrectionAuditContext,
    correctionCatalogLoader = loadEmployeeHistoryCorrectionCatalogs,
    approvedHistoryServiceFactory = null, ...request } = {}) {
    const D = require('./employeeHistoryDeferralService');
    D.assertNoClientEvidence(request);
    Import.assertNoImportSubmission(request.input, request.maintenance?.employeeChanges,
        request.maintenance?.historyChanges, request.maintenance?.submittedFormValues);
    const A = AutomaticReconstruction;
    const S = require('./employeeHistoryAutomaticReconstructionSaveContract');
    const { authorizeEmployeeMaintenance } = require('./employeeMaintenanceAuthorizationService');
    S.validateApproval(reconstruction);
    const { scope, employeeId } = request;
    const explicitlyClearsDeparture = current => {
        const field = 'hmeromhnia_apoxorhshs';
        const maintenance = request.maintenance || {};
        const form = maintenance.submittedFormValues || {};
        return Boolean(C.calendarDate(current[field]) && Object.hasOwn(form, field) &&
            (form[field] === '' || form[field] === null) &&
            maintenance.submittedEmployeeFields?.includes(field) &&
            Object.hasOwn(maintenance.employeeChanges || {}, field) &&
            (maintenance.employeeChanges[field] === '' || maintenance.employeeChanges[field] === null));
    };
    if (!scope || !EMPLOYEE_SCOPE_FIELDS.every(f => typeof scope[f] === 'string' && scope[f].trim()) ||
        typeof employeeId !== 'string' || !employeeId.trim()) C.invalid('scope', 'existing scoped employee required');
    const dependencies = { connection, employeeModel, historyModel, auditModel, auditCollectionChecker,
        referenceChecker, capabilityProbe, departureAuditContextLoader };
    const read = async (session, deferAtomicHistory = false) => {
        const current = await employeeModel.findOne({ ...scope, _id: employeeId })
            .select('+employee_profile_mutation_sequence').session(session).lean();
        // An explicit atomic change loads complete History/approvals in its
        // planner in THIS transaction, on preview and APPLY alike. Defer only
        // these duplicate initial reads. FormSave binds that freshly loaded
        // state and compares Employee before accepting signed confirmation;
        // post-fence and final reads remain independent and mandatory.
        const deferred = deferAtomicHistory &&
            ['NEW_CHANGE', 'CORRECT_SAVED_ERROR'].includes(request.change?.kind) && current &&
            !SaveState.isTemporaryEmployee(current) && !current.hmeromhnia_apoxorhshs && !current[D.FIELD] &&
            !request.pendingResolution && !reconstruction && !request.rehireIntent && !request.operations?.length &&
            !request.departureDate && !request.requestedDepartureDate;
        const history = deferred ? null
            : await completeHistoryLean(historyModel, scope, session, '+history_reference_fence');
        if (!current) throw failure('EMPLOYEE_PROFILE_STALE');
        await authorizeEmployeeMaintenance({ actorUserId, scope, employeeId, current, session, userModel, privilegeModel });
        const approvedHistoryInput = deferred ? null : await loadMaintenanceApprovalInput({ scope, currentEmployee: current,
            completeHistoryRows: history }, auditModel, session);
        return { current, history, approvedHistoryInput };
    };
    const businessHistory = state => maintenanceHistoryState(state.approvedHistoryInput, state.history, state.current).historyRows;
    const inspectMaintenance = (state, includeIssueDetails = false) =>
        require('./employeeHistorySaveValidationService').inspectEmployeeHistorySave({ scope,
            currentEmployee: state.current, historyRows: businessHistory(state),
            approvedHistoryInput: state.approvedHistoryInput, includeIssueDetails });
    const maintenanceBinding = state => {
        const bound = D.binding({ request, ...state, actorUserId });
        const proof = state.approvedHistoryInput;
        return proof && (proof.approvedHistoryDecisions.length || proof.atomicBoundaryAudits.length || proof.archiveAudits?.length)
            ? A.hash({ bound, approvals: proof.approvedHistoryDecisions, boundaries: proof.atomicBoundaryAudits,
                ...(proof.archiveAudits?.length ? { archives: proof.archiveAudits } : {}) }) : bound;
    };
    // Ordinary Save never repairs a problematic History. History repair remains
    // owned by its explicit, separately authorized API.
    let historyPreservationCode;
    const strictClosedHistory = state => {
        try {
            const departure = C.calendarDate(state.current.hmeromhnia_apoxorhshs);
            const hire = C.calendarDate(state.current.hmeromhnia_proslhpshs);
            if (!departure || !hire || departure < hire || departure > C.calendarDate(new Date().toISOString().slice(0,10)) ||
                state.current.energos !== false || !state.history.length) return false;
            const canonical = canonicalizeEmployeeHistory({ scope, currentEmployee: state.current,
                historyRows: businessHistory(state), strictProfileEvidence: true });
            if (canonical.status !== CANONICAL_STATUSES.CLEAN || canonical.cleanupRequired !== false) return false;
            buildEmploymentCycles({ currentEmployee: state.current, history: canonical.canonicalRows });
            // Select from the already verified events. Re-entering the mutable
            // maintenance rebuilder can synchronize master values into a closed
            // historical period and manufacture an ambiguous mutation target.
            const terms = new Set(canonical.classifications.filter(item => item.disposition === 'KEEP' &&
                item.eventTypes.some(type => ['PROFILE_CHANGE', 'PROFILE_CHANGE_DEPARTURE'].includes(type)))
                .map(item => item.historyId));
            const terminal = canonical.canonicalRows.filter(row => terms.has(String(row._id)) &&
                C.calendarDate(row.hmeromhnia_proslhpshs)?.getTime() === hire.getTime() &&
                C.calendarDate(row.hmeromhnia_isxyos_oron_ergasias_eos)?.getTime() === departure.getTime());
            if (terminal.length !== 1) return false;
            const target = state.history.find(row => String(row._id) === String(terminal[0]._id));
            if (request.maintenance?.expectedRevision) {
                if (revisionKey(target?.updatedAt) !== revisionKey(request.maintenance.expectedRevision)) {
                    historyPreservationCode = 'HISTORY_REVISION_CHANGED';
                    return false;
                }
            }
            return target;
        } catch { return false; }
    };
    const strictImportedOpenHistory = state => {
        try {
            const current = state.current;
            const imported = Import.verifiedImport(current);
            if (!imported || current.energos !== true ||
                C.calendarDate(current.hmeromhnia_apoxorhshs)) return false;

            const canonical = canonicalizeEmployeeHistory({
                scope, currentEmployee: current,
                historyRows: businessHistory(state), strictProfileEvidence: true
            });
            if (canonical.status !== CANONICAL_STATUSES.CLEAN ||
                canonical.cleanupRequired || !canonical.idempotent) return false;

            const terms = canonical.classifications.filter(item =>
                item.disposition === 'KEEP' &&
                item.eventTypes.includes('PROFILE_CHANGE'));
            if (terms.length !== 1) return false;

            const target = state.history.find(row =>
                String(row._id) === terms[0].historyId);
            if (!target || target.afora_allagh_oron_ergasias !== true ||
                C.calendarDate(target.hmeromhnia_isxyos_oron_ergasias_apo)
                    ?.getTime() !== C.calendarDate(imported.trackingStartDate)
                    ?.getTime()) return false;

            buildEmploymentCycles({
                currentEmployee: current, history: canonical.canonicalRows
            });
            if (request.maintenance?.expectedRevision &&
                revisionKey(target.updatedAt) !==
                revisionKey(request.maintenance.expectedRevision)) {
                historyPreservationCode = 'HISTORY_REVISION_CHANGED';
                return false;
            }
            return target;
        } catch { return false; }
    };
    const closedHistoryUnchanged = state => {
        const rows = businessHistory(state);
        const unchangedCanonical = canonicalizeEmployeeHistory({ scope,
            currentEmployee: canonicalMaintenanceEmployee(state.approvedHistoryInput, rows, state.current),
            historyRows: rows, strictProfileEvidence: true });
        if (unchangedCanonical.status !== CANONICAL_STATUSES.CLEAN || unchangedCanonical.cleanupRequired) return false;
        const maintenance = request.maintenance || {};
        if (reconstruction || request.rehireIntent || maintenance.submittedFormValues?.rehireIntent ||
            maintenance.originalHistoryId || request.historyId || request.operations?.length ||
            request.rehireDate || request.departureDate || request.requestedDepartureDate ||
            maintenance.correctableIdentityFields?.length || Object.keys(maintenance.identity || {}).length ||
            request.mode === MODE_CORRECT_EXISTING || maintenance.mode === MODE_CORRECT_EXISTING ||
            request.resolutionConfirmation || maintenance.resolutionConfirmation) return false;
        const establishedTarget = strictClosedHistory(state) || strictImportedOpenHistory(state);
        const target = establishedTarget || (inspectMaintenance(state).status === 'CLEAN'
            ? require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus').semanticHistoryRows(businessHistory(state))
                .filter(row => C.calendarDate(row.hmeromhnia_isxyos_oron_ergasias_apo) &&
                    C.calendarDate(row.hmeromhnia_proslhpshs)?.getTime() === C.calendarDate(state.current.hmeromhnia_proslhpshs)?.getTime())
                .sort((a,b) => C.calendarDate(a.hmeromhnia_isxyos_oron_ergasias_apo)-C.calendarDate(b.hmeromhnia_isxyos_oron_ergasias_apo)).at(-1)
            : null);
        if (!target) return false;
        const intent = require('../../utils/ergazomenoi/employeeMaintenanceIntent')
            .normalizeEmployeeMaintenanceIntent(request, state.current);
        // Include every persisted History field, not only TRANSITION_FIELDS:
        // salary, contract amounts, provenance and lifecycle metadata matter too.
        const fields = new Set([...CURRENT_SYNC_FIELDS, ...HISTORY_CURRENT_FIELDS, ...C.FACT_FIELDS,
            ...Object.keys(IstorikoProslhpseonAllagonModel.schema.paths)]);
        const metadata = Object.fromEntries(Object.entries(maintenance.submittedHistoryChanges || maintenance.historyChanges || {})
            .filter(([field, value]) => {
                if (!fields.has(field) || CURRENT_SYNC_FIELDS.includes(field) ||
                    C.FACT_FIELDS.includes(field)) return false;
                if (field === 'afora_allagh_oron_ergasias' &&
                    state.current.energos === true &&
                    target.afora_allagh_oron_ergasias === true &&
                    state.current.afora_allagh_oron_ergasias === false &&
                    Import.verifiedImport(state.current) &&
                    Object.hasOwn(maintenance.submittedFormValues || {}, field) &&
                    departureMaintenanceValuesEqual(field, value, state.current[field]) &&
                    departureMaintenanceValuesEqual(field,
                        maintenance.submittedFormValues[field], state.current[field]))
                    return false; // Unchanged Employee echo, not a History edit.
                return true;
            }));
        for (const [patch, historical] of [[intent.input, false], [intent.maintenance.employeeChanges, false],
            [intent.maintenance.historyChanges, true], [intent.maintenance.submittedHistoryChanges, true], [metadata, true],
            ...(request.effectiveFrom ? [[{ hmeromhnia_isxyos_oron_ergasias_apo: request.effectiveFrom }, false]] : [])]) {
            for (const [field, value] of Object.entries(patch || {})) {
                const stored = historical && !CURRENT_SYNC_FIELDS.includes(field) && !C.FACT_FIELDS.includes(field)
                    ? target[field] : state.current[field];
                if (fields.has(field) && !departureMaintenanceValuesEqual(field, value, stored)) {
                    historyPreservationCode = 'HISTORY_CHANGE_REQUESTED';
                    return false;
                }
            }
        }
        return true;
    };
    const historyProblem = state => {
        if (require('./employeeHistoryArchiveStateService').validArchives(state.approvedHistoryInput).length) return true;
        const disposition = require('./employeeMaintenanceHistorySafetyService')
            .inspectPersistedEmployeeMaintenanceHistory({ scope, currentEmployee: state.current,
                historyRows: businessHistory(state) });
        if (disposition.preserveHistory) historyPreservationCode ||= disposition.reason;
        return disposition.preserveHistory;
    };
    const historyPlanningFailure = error =>
        ['EMPLOYEE_PROFILE_HISTORY_REQUIRED', 'EMPLOYEE_PROFILE_HISTORY_OVERLAP',
            'EMPLOYEE_PROFILE_CURRENT_IDENTITY_MISMATCH', 'EMPLOYEE_PROFILE_CORRECTION_IDENTITY_MISMATCH',
            'EMPLOYEE_PROFILE_AMBIGUOUS_IDENTITY', 'EMPLOYEE_PROFILE_LEGACY_CORRECTION_REQUIRES_FACTS',
            'EMPLOYEE_DEPARTURE_HISTORY_REQUIRED', 'EMPLOYEE_DEPARTURE_CURRENT_CYCLE_MISMATCH',
            'EMPLOYEE_DEPARTURE_CONFLICT', 'EMPLOYEE_HISTORY_INVALID_DEPARTURE_TARGET_MISMATCH',
            'EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED'].includes(error?.code) ||
        ['CONFLICT_AMBIGUOUS_TARGET', 'CONFLICT_INCONSISTENT_HISTORY', 'CONFLICT_OVERLAP',
            'NEW_VERSION_NOT_FUTURE', 'LEGACY_FACTS_REQUIRED'].includes(error?.code);
    const plan = async (snapshot, session) => {
        // Clearing only the Employee date preserves historical evidence. An
        // explicitly submitted reactivation must instead try the controlled
        // cancellation planner, which validates the recorded restore provenance.
        const reactivates = request.maintenance?.submittedEmployeeFields?.includes('energos') &&
            request.maintenance.employeeChanges?.energos === true;
        if (explicitlyClearsDeparture(snapshot.current) && !reactivates) {
            historyPreservationCode = 'DEPARTURE_CANCELLATION_PRESERVED';
            return { ...snapshot, preserveProblemHistory: true };
        }
        try {
            const composed = await planEmployeeMaintenance({ request, ...snapshot, session, dependencies });
            if (reconstruction) throw A.failure('STALE');
            return { ...snapshot, composed, automatic: null };
        } catch (error) {
            // Missing restoration provenance prevents a History reversal, not an
            // explicit correction of Employee. Other safety failures still propagate.
            const employeeOnlyCancellation = error.code ===
                'EMPLOYEE_DEPARTURE_CANCELLATION_PROVENANCE_REQUIRED' &&
                explicitlyClearsDeparture(snapshot.current);
            if (!employeeOnlyCancellation && !historyPlanningFailure(error)) throw error;
            historyPreservationCode = error.code;
            return { ...snapshot, preserveProblemHistory: true };
        }
    };
    try {
        const result = await inProfileTransaction(connection, capabilityProbe, async session => {
            historyPreservationCode = undefined;
            if (reconstruction) await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session, notFoundCode: 'EMPLOYEE_PROFILE_STALE' });
            let snapshot = await SaveTiming.measure('initial_snapshot', () => read(session, true));
            SaveState.assertEmployeeState(snapshot.current, request.expectedEmployeeStateToken,
                SaveState.isTemporaryEmployee(snapshot.current) || Object.hasOwn(request, 'expectedEmployeeStateToken'));
            if (request.expectedTemporary === true && !SaveState.isTemporaryEmployee(snapshot.current)) {
                throw SaveState.saveStateError('EMPLOYEE_SAVE_ALREADY_FINAL');
            }
            if (SaveState.isTemporaryEmployee(snapshot.current) && !snapshot.history.length) {
                if (request.historyPreflight || request.historyDecision) throw D.failure('UNSUPPORTED_LIFECYCLE',
                    'Η πρώτη οριστικοποίηση χρειάζεται πλήρη στοιχεία πρόσληψης και δεν επιτρέπει αναβολή Ιστορικού.');
                await require('./employeeMaintenanceAuthorizationService').authorizeEmployeeDraftCompany({ scope, session });
                if (reconstruction || request.maintenance?.submittedFormValues?.rehireIntent) {
                    throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_MODE', 400);
                }
                await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session });
                snapshot = await read(session);
                SaveState.assertEmployeeState(snapshot.current, request.expectedEmployeeStateToken, true);
                if (snapshot.history.length) throw SaveState.saveStateError('EMPLOYEE_SAVE_DRAFT_HISTORY_EXISTS');
                const submitted = request.maintenance?.submittedEmployeeFields;
                const changes = request.maintenance?.employeeChanges || {};
                const owned = submitted ? Object.fromEntries(submitted.map(field => [field, changes[field]])) : changes;
                const patch = draftEmployeePatch(owned, request.input, snapshot.current);
                const hire = C.calendarDate(patch.hmeromhnia_proslhpshs || snapshot.current.hmeromhnia_proslhpshs);
                const from = C.calendarDate(patch.hmeromhnia_isxyos_oron_ergasias_apo || hire);
                if (!hire || !from || from < hire || C.calendarDate(patch.hmeromhnia_apoxorhshs)) {
                    throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_DATA', 400);
                }
                const result = await writeEmployeeEmploymentProfile({ ...dependencies, scope, employeeId,
                    input: request.input, effectiveFrom: from, [ACTIVE_SESSION]: session,
                    [DRAFT_FINALIZATION]: true, maintenance: { employeeChanges: patch,
                        historyChanges: { ...Object.fromEntries(BASE_HISTORY_FIELDS.map(field =>
                            [field, patch[field] !== undefined ? patch[field] : snapshot.current[field]])),
                            hmeromhnia_proslhpshs: hire, hmeromhnia_isxyos_oron_ergasias_apo: from } } });
                await persistInitialEmployeeSchedules({ scope, session,
                    schedules: request.draftSchedule ?? snapshot.current.employee_draft_schedule ?? [],
                    scheduleModel: request.scheduleModel || require('../../models/ergazomenoi').ProdhlomenaOrariaModel });
                const final = await read(session);
                if (final.current.oristikh_enhmerosh !== true || final.history.length !== 1 ||
                    final.history[0].afora_proslhpsh !== true ||
                    C.calendarDate(final.history[0].hmeromhnia_proslhpshs)?.getTime() !== hire.getTime()) {
                    throw SaveState.saveStateError('EMPLOYEE_SAVE_FAILED');
                }
                return { ...result, employee: final.current, history: final.history[0],
                    employeeUpdated: true, historyUpdated: true, firstFinalization: true };
            }
            for (const changes of [request.maintenance?.employeeChanges, request.maintenance?.historyChanges]) {
                if (Object.hasOwn(changes || {}, 'hmeromhnia_proslhpshs') && changes.hmeromhnia_proslhpshs !== undefined &&
                    C.calendarDate(changes.hmeromhnia_proslhpshs)?.getTime() !==
                    C.calendarDate(snapshot.current.hmeromhnia_proslhpshs)?.getTime()) {
                    throw SaveState.saveStateError('EMPLOYEE_SAVE_HIRE_LOCKED');
                }
            }
            // Ordinary Maintenance can save Employee fields while retaining every
            // physical History row exactly as stored when selection is unsafe.
            const independentPatch = state => {
                assertExpectedDeparture(state.current, request.expectedStoredDeparture);
                const intent = require('../../utils/ergazomenoi/employeeMaintenanceIntent')
                    .normalizeEmployeeMaintenanceIntent(request, state.current);
                // Employee ownership comes from its schema, including fields also
                // present in History. History-only fields are never copied here.
                const patch = cleanMaintenancePatch(intent.maintenance.employeeChanges);
                // Semantic History comparison may equate a missing validity
                // date with the hire/schedule fallback. Employee still owns an
                // explicitly submitted date and must persist that actual value.
                const validity = 'hmeromhnia_isxyos_oron_ergasias_apo';
                const submittedForm = request.maintenance?.submittedFormValues || {};
                if (state.current[validity] == null && submittedForm[validity] &&
                    request.maintenance?.submittedEmployeeFields?.includes(validity)) {
                    patch[validity] = request.maintenance.employeeChanges[validity];
                }
                for (const [field, value] of Object.entries({ ...intent.maintenance.employeeChanges, ...intent.input })) {
                    if (C.FACT_FIELDS.includes(field) && value !== undefined) patch[field] = value;
                }
                // Match normal Maintenance's ownership policy, not a category
                // whitelist. History-only fields cannot reach Employee storage.
                for (const field of Object.keys(patch)) {
                    if (!ErgazomenoiModel.schema.path(field)) delete patch[field];
                }
                const storedHire = C.calendarDate(state.current.hmeromhnia_proslhpshs);
                const proposed = { ...state.current, ...patch };
                if (C.calendarDate(state.current.hmeromhnia_apoxorhshs) &&
                    !C.calendarDate(proposed.hmeromhnia_apoxorhshs)) {
                    if (!explicitlyClearsDeparture(state.current)) {
                        throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_PROVENANCE_REQUIRED');
                    }
                    if (state.current.archived === true) {
                        throw failure('EMPLOYEE_DEPARTURE_CANCELLATION_CONFLICT');
                    }
                    SaveState.assertEmployeeState(state.current, request.expectedEmployeeStateToken, true);
                    const expectedRevision = request.maintenance?.expectedRevision;
                    if (expectedRevision) {
                        // Validate supplied historical evidence without selecting a row to mutate.
                        const matching = state.history.some(row =>
                            C.calendarDate(row.hmeromhnia_proslhpshs)?.getTime() === storedHire?.getTime() &&
                            C.calendarDate(row.hmeromhnia_apoxorhshs)?.getTime() ===
                                C.calendarDate(state.current.hmeromhnia_apoxorhshs).getTime() &&
                            revisionKey(row.updatedAt) === revisionKey(expectedRevision));
                        if (!matching) throw failure('EMPLOYEE_DEPARTURE_DATE_CORRECTION_STALE');
                    }
                    // No guessed restoration of clamped dates. History and its audit
                    // remain untouched; this obsolete Employee marker cannot be reused.
                    patch.employment_departure_restore = null;
                }
                if (Object.hasOwn(patch, 'hmeromhnia_apoxorhshs') && patch.hmeromhnia_apoxorhshs) {
                    const departure = C.calendarDate(patch.hmeromhnia_apoxorhshs);
                    if (!departure) throw failure('EMPLOYEE_DEPARTURE_INVALID_DATE');
                    if (!storedHire || departure < storedHire) throw failure('EMPLOYEE_DEPARTURE_BEFORE_HIRE');
                }
                // Date relationships belong to Employee validity. Overlap with
                // other historical rows does not invalidate an Employee patch.
                for (const [fromField, untilField] of [
                    ['hmeromhnia_allaghs_orarioy_apo', 'hmeromhnia_allaghs_orarioy_eos'],
                    ['hmeromhnia_isxyos_oron_ergasias_apo', 'hmeromhnia_isxyos_oron_ergasias_eos']
                ]) {
                    if (!Object.hasOwn(patch, fromField) && !Object.hasOwn(patch, untilField)) continue;
                    const from = C.calendarDate(proposed[fromField], fromField);
                    const until = C.calendarDate(proposed[untilField], untilField);
                    const departure = C.calendarDate(proposed.hmeromhnia_apoxorhshs);
                    if (from && storedHire && from < storedHire || from && until && until < from ||
                        from && departure && from > departure) C.invalid(fromField, 'invalid Employee date range');
                }
                // Preserve full profile validation before any Employee write.
                if (Object.keys(patch).some(field => C.FACT_FIELDS.includes(field))) {
                    Object.assign(patch, C.normalizeEmploymentProfileSubmission(intent.input || {}, proposed));
                }
                patch.energos = employeeActiveValueForSave(proposed);
                return patch;
            };
            const validatedIndependentPatch = async state => {
                const document = ErgazomenoiModel.hydrate(state.current);
                const proposed = independentPatch(state);
                document.set(proposed);
                await document.validate();
                // Compare the values that would actually be stored. Form echoes
                // and derived active status are not business mutations.
                const patch = Object.fromEntries(Object.keys(proposed).filter(field =>
                    !A.equal(ErgazomenoiModel.schema.path(field).cast(state.current[field]), document.get(field)))
                    .map(field => [field, document.get(field)]));
                return { document, patch };
            };
            const savePolicy = require('./employeeHistorySaveValidationService');
            // PR406_LEGACY_MISSING_DIAGNOSTICS_V2
            const historicalMissingFields = state => {
                const rows = businessHistory(state);
                const inspection = inspectMaintenance(state, true);
                const missing = [...D.missingIssues(inspection, rows).missing];
                const seen = new Set(missing.map(item => `${item.historyId}:${item.field}`));
                const approvedRows = require('./employeeHistoryMaintenanceApprovalService')
                    .approvedMaintenanceRows(state.approvedHistoryInput, rows);
                const archived = require('./employeeHistoryArchiveStateService').archivedIds(state.approvedHistoryInput);
                for (const row of rows) {
                    if (archived.has(String(row._id))) continue;
                    if (approvedRows.has(row)) continue;
                    if (!row.hmeromhnia_isxyos_oron_ergasias_apo &&
                        row.afora_allagh_oron_ergasias !== true) continue;
                    try {
                        const perRow = savePolicy.inspectEmployeeHistoryProposedRowSave(row);
                        for (const item of D.missingIssues({ issues: perRow.issues }, [row]).missing) {
                            const key = `${item.historyId}:${item.field}`;
                            if (!seen.has(key)) { seen.add(key); missing.push(item); }
                        }
                    } catch { /* The strict aggregate stays authoritative for conflicts. */ }
                }
                const iso = value => {
                    try { return C.calendarDate(value)?.toISOString().slice(0, 10) || null; }
                    catch { return null; }
                };
                return missing.map(item => {
                    const row = state.history.find(row => String(row._id) === String(item.historyId));
                    return { ...item,
                        periodFrom: iso(row?.hmeromhnia_isxyos_oron_ergasias_apo),
                        periodUntil: iso(row?.hmeromhnia_isxyos_oron_ergasias_eos) };
                });
            };
            // A full-form echo is not a proposed History mutation. Reuse the
            // existing independent/NO_OP save path when History is verified and
            // unchanged. Its authorization, fresh reads and write fence still
            // apply. Real historical changes and external actions need preflight.
            const unchangedHistoryFinalPreflight = async state => {
                if (request.historyPreflight !== true || request.historyDecision ||
                    state.current[D.FIELD] || reconstruction || request.operations?.length ||
                    request.rehireIntent || request.pendingResolution || request.effectiveFrom ||
                    request.historyId || request.mode || request.rehireDate || request.departureDate ||
                    request.requestedDepartureDate || request.maintenance?.originalHistoryId ||
                    request.maintenance?.mode || request.maintenance?.resolutionConfirmation ||
                    request.maintenance?.submittedFormValues?.rehireIntent) return false;
                const intent = require('../../utils/ergazomenoi/employeeMaintenanceIntent')
                    .normalizeEmployeeMaintenanceIntent(request, state.current);
                const fields = new Set([...HISTORY_CURRENT_FIELDS, ...CURRENT_SYNC_FIELDS]);
                const meaningfulHistoryChange = [intent.input, intent.maintenance.employeeChanges,
                    intent.maintenance.historyChanges, intent.maintenance.submittedHistoryChanges]
                    .some(values => Object.entries(values || {}).some(([field, value]) =>
                        fields.has(field) &&
                        !['energos', 'hmeromhnia_apoxorhshs', 'logos_peratosis',
                            'parathrhseis_peratosis'].includes(field) &&
                        !departureMaintenanceValuesEqual(field, value, state.current[field])));
                if (meaningfulHistoryChange) return false;
                const { patch } = await validatedIndependentPatch(state);
                // A retired finding is not a new History mutation. Use the
                // normalized server intent AND the validated storage delta;
                // lifecycle/History-only changes must still reach the planner.
                const historical = new Set([...fields, 'energos',
                    ...Object.keys(IstorikoProslhpseonAllagonModel.schema.paths)]);
                const independent = [intent.input, intent.maintenance.employeeChanges,
                    intent.maintenance.historyChanges, intent.maintenance.submittedHistoryChanges, patch]
                    .every(values => Object.entries(values || {}).every(([field, value]) =>
                        !historical.has(field) || departureMaintenanceValuesEqual(field, value, state.current[field])));
                if (independent && require('./employeeHistoryArchiveStateService')
                    .validArchives(state.approvedHistoryInput).length) return true;
                if (Object.entries(request.externalIntent || {}).some(([field, value]) =>
                    !['isPermanent', 'erganiUploadMethod'].includes(field) &&
                    value !== false && value != null && value !== '')) return false;
                return Object.keys(patch).length === 0 || closedHistoryUnchanged(state);
            };
            if (request.change || snapshot.current[D.FIELD]?.originalRequest?.change ||
                snapshot.current[D.FIELD] && !request.pendingResolution &&
                require('./employeeApprovedHistoryFormSaveService').isIndependentPendingRequest(request,snapshot.current)) {
                return require('./employeeApprovedHistoryFormSaveService').writeApprovedHistoryFormSave({
                    request:{...request,reconstruction},snapshot,session,actorUserId,
                    dependencies:{...dependencies,userModel,privilegeModel,correctionCatalogLoader},read,
                    validateEmployee:validatedIndependentPatch,binding:maintenanceBinding,
                    serviceFactory:approvedHistoryServiceFactory || require('./employeeApprovedHistoryAtomicMaintenanceService')
                        .createApprovedHistoryAtomicMaintenanceService });
            }
            // PR406_PENDING_CONTACT_PHONE_V1
            // Only email/phone; no salary, insurance, dates or external actions.
            // PR406_PENDING_INDEPENDENT_SAVE_V1
            // A previous History deferral is employee-scoped, not actor-scoped.
            // Only explicitly harmless contact maintenance is allowed while
            // historical profile facts are frozen. No outside actions/documents.
            const pendingContactOnly = async state => {
                if (!state.current[D.FIELD] || !request.maintenance || request.pendingResolution ||
                    reconstruction || request.operations?.length || request.rehireIntent ||
                    request.rehireDate || request.effectiveFrom || request.historyId ||
                    request.departureDate || request.requestedDepartureDate ||
                    request.maintenance?.submittedFormValues?.rehireIntent ||
                    request.mode === MODE_CORRECT_EXISTING ||
                    request.maintenance?.mode === MODE_CORRECT_EXISTING ||
                    D.selectedActions(request.externalIntent).length ||
                    request.externalIntent?.create_contract === true) return null;
                const intent = require('../../utils/ergazomenoi/employeeMaintenanceIntent')
                    .normalizeEmployeeMaintenanceIntent(request, state.current);
                // Covers all client-submitted channels, including profileInput
                // and historyChanges, not just the Employee's resulting patch.
                const unexpected = [intent.input, intent.maintenance.employeeChanges,
                    intent.maintenance.historyChanges, intent.maintenance.submittedHistoryChanges]
                    .some(part => Object.entries(part || {}).some(([field, value]) =>
                        !['email', 'thlefono'].includes(field) &&
                        !departureMaintenanceValuesEqual(field, value, state.current[field])));
                if (unexpected) return null;
                const result = await validatedIndependentPatch(state);
                if (Object.keys(result.patch).some(field => !['email', 'thlefono'].includes(field))) return null;
                return result;
            };
            if (snapshot.current[D.FIELD] && !request.pendingResolution &&
                request.historyPreflight === true && !request.historyDecision) {
                const candidate = await pendingContactOnly(snapshot);
                if (candidate) {
                    if (!Object.keys(candidate.patch).length) {
                        const final = await read(session);
                        if (!A.equal(final.current, snapshot.current) ||
                            !A.equal(A.ordered(final.history), A.ordered(snapshot.history)))
                            throw A.failure('FINAL_VERIFICATION_FAILED');
                        return { employee: final.current, employeeUpdated: false,
                            historyUpdated: false, historyChangedRows: 0,
                            historyStatus: 'PENDING_EMPLOYEE_RECONCILIATION',
                            historyAccessMode: 'READ_ONLY', ambiguousHistoryPreserved: true,
                            historyPreservationReason: { code: 'PENDING_CONTACT_UNCHANGED',
                                message: 'Δεν άλλαξε τίποτα. Η προηγούμενη ιστορική εκκρεμότητα παραμένει.' } };
                    }
                    const bound = maintenanceBinding(snapshot);
                    return { preflight: true, success: true,
                        status: 'READY_FOR_PENDING_CONTACT_SAVE', decision: 'SAVE_PENDING_CONTACT',
                        historyConfirmation: D.issueConfirmation(bound, 'SAVE_PENDING_CONTACT'),
                        pendingHistory: D.publicPending(snapshot.current[D.FIELD]) };
                }
            }
            if (request.historyDecision === 'SAVE_PENDING_CONTACT') {
                const candidate = await pendingContactOnly(snapshot);
                if (!candidate || !Object.keys(candidate.patch).length)
                    throw D.failure('SECOND_CHANGE', 'Η ενέργεια δεν είναι ανεξάρτητη μεταβολή επικοινωνίας.');
                const bound = maintenanceBinding(snapshot);
                D.verifyConfirmation(request.historyConfirmation, bound, 'SAVE_PENDING_CONTACT');
                await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session });
                const fresh = await read(session); // freshly authorize and compare
                if (maintenanceBinding(fresh) !== bound)
                    throw D.failure('STALE', 'Τα στοιχεία ή οι άδειες άλλαξαν πριν από την αποθήκευση.');
                const checked = await pendingContactOnly(fresh);
                if (!checked || !A.equal(candidate.patch, checked.patch))
                    throw D.failure('STALE', 'Δεν επιβεβαιώθηκαν οι ίδιες ανεξάρτητες αλλαγές.');
                const patch = { ...checked.patch,
                    updatedAt: nextHistoryRevision(fresh.current.updatedAt) };
                const doc = ErgazomenoiModel.hydrate(fresh.current);
                doc.set(patch);
                await doc.validate();
                const result = await employeeModel.updateOne({ ...scope, _id: employeeId },
                    { $set: patch }, { session, runValidators: true });
                if (result.matchedCount !== 1) throw D.failure('STALE', 'Ο εργαζόμενος άλλαξε.');
                const final = await read(session);
                if (!A.equal(A.ordered(final.history), A.ordered(fresh.history)) ||
                    D.digest(final.current[D.FIELD]) !== D.digest(fresh.current[D.FIELD]) ||
                    D.digest(final.current[D.ACTIONS]) !== D.digest(fresh.current[D.ACTIONS]) ||
                    Object.entries(checked.patch).some(([field, value]) =>
                        !A.equal(final.current[field], value)))
                    throw A.failure('FINAL_VERIFICATION_FAILED');
                return { employee: final.current, employeeUpdated: true, historyUpdated: false,
                    historyChangedRows: 0, historyAlreadyClean: false, ambiguousHistoryPreserved: true,
                    historyStatus: 'PENDING_EMPLOYEE_RECONCILIATION', historyAccessMode: 'READ_ONLY',
                    historyPreservationReason: { code: 'PENDING_CONTACT_SAVED',
                        message: 'Τα στοιχεία επικοινωνίας ενημερώθηκαν. Η προηγούμενη ιστορική εκκρεμότητα και οι υποβολές ΕΡΓΑΝΗ δεν μεταβλήθηκαν.' } };
            }

            // PR406_LEGACY_SIGNED_FIRST_CHANGE
            // Pre-existing missing facts are allowed to remain legacy; they do
            // not silently create a new, unverified History record. The first
            // deferred business change is preserved as evidence for later HR
            // reconciliation and must be settled before any second change.
            const legacyFirstChange = async state => {
                // OFF until guided, auditable resolution of this legacy marker is
                // certified. Existing safe PR405 deferrals are not feature-gated.
                if (process.env.PAYROLL_PR406_LEGACY_FIRST_CHANGE_ENABLED !== 'true') return null;
                if (state.current[D.FIELD] || reconstruction || request.operations?.length ||
                    request.pendingResolution || request.rehireIntent || request.rehireDate ||
                    request.departureDate || request.requestedDepartureDate ||
                    request.mode === MODE_CORRECT_EXISTING ||
                    request.maintenance?.mode === MODE_CORRECT_EXISTING ||
                    request.maintenance?.submittedFormValues?.rehireIntent) return null;
                if (!historyProblem(state)) return null;
                const missing = historicalMissingFields(state);
                if (!missing.length) return null;
                const independent = await validatedIndependentPatch(state);
                const proposed = { ...state.current, ...independent.patch };
                const changed = Object.keys(independent.patch);
                const hasExternal = D.selectedActions(request.externalIntent).length > 0 ||
                    request.externalIntent?.create_contract === true;
                const profile = new Set([...HISTORY_CURRENT_FIELDS, ...CURRENT_SYNC_FIELDS, ...C.FACT_FIELDS]);
                // Never manufacture a pending historical transaction for an unchanged
                // save, or for a purely personal/contact field change.
                const profileChanged = changed.some(field => profile.has(field));
                if (!profileChanged) return null;
                if (!changed.length && !hasExternal) return null; // read-only NO_OP
                // No new hire, first departure, rehire, or changed cycle identity
                // can use this fallback. Those operations have controlled APIs.
                const guarded = new Set(['hmeromhnia_proslhpshs', 'hmeromhnia_apoxorhshs',
                    'hmeromhnia_lhxhs_symbashs', 'hmeromhnia_isxyos_oron_ergasias_eos']);
                if (changed.some(field => guarded.has(field))) return null;
                // Every deferred mutation must have a verified, explicit effective date.
                // A missing or neutral date never uses a stored/next-cycle guess.
                const form = request.maintenance?.submittedFormValues || {};
                const explicit = C.calendarDate(form.hmeromhnia_metabolhs ||
                    form.hmeromhnia_allaghs_symbashs || form.hmeromhnia_isxyos_oron_ergasias_apo);
                const effectiveFrom = profileChanged ? explicit :
                    C.calendarDate(proposed.hmeromhnia_isxyos_oron_ergasias_apo);
                if (!effectiveFrom) return null; // never infer a historical effective date
                const hire = C.calendarDate(proposed.hmeromhnia_proslhpshs);
                const departure = C.calendarDate(proposed.hmeromhnia_apoxorhshs);
                if (!hire || effectiveFrom < hire || departure && effectiveFrom > departure) return null;
                const semantic = require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus')
                    .semanticHistoryRows(state.history).filter(row =>
                        C.calendarDate(row.hmeromhnia_isxyos_oron_ergasias_apo));
                const starts = semantic.map(row => C.calendarDate(row.hmeromhnia_isxyos_oron_ergasias_apo))
                    .filter(Boolean).sort((a,b) => b-a);
                if (starts.length && effectiveFrom < starts[0]) return null;
                // An ambiguous latest target is not a dated legacy coverage gap.
                if (starts.length > 1 && starts[0].getTime() === starts[1].getTime()) return null;
                return { independent, proposed, missing, effectiveFrom };
            };
            const legacyFirstPreflight = candidate => {
                const bound = maintenanceBinding(snapshot);
                return { preflight: true, status: 'MISSING_REQUIRED_HISTORY_FIELDS',
                    success: true, decision: 'DEFER_LEGACY', missingFields: candidate.missing,
                    historyConfirmation: D.issueConfirmation(bound, 'DEFER_LEGACY'),
                    historyAccessMode: 'READ_ONLY', externalActionsAllowed: true };
            };
            if (request.historyDecision === 'DEFER_LEGACY') {
                const candidate = await legacyFirstChange(snapshot);
                if (!candidate) throw D.failure('UNSAFE', 'Δεν επαληθεύτηκε η αρχική εκκρεμής μεταβολή.');
                const bound = maintenanceBinding(snapshot);
                const requestId = D.verifyConfirmation(request.historyConfirmation, bound, 'DEFER_LEGACY');
                await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session });
                const fresh = await read(session);
                if (maintenanceBinding(fresh) !== bound)
                    throw D.failure('STALE', 'Τα στοιχεία άλλαξαν πριν επιβεβαιωθεί η ενέργεια.');
                const checked = await legacyFirstChange(fresh);
                if (!checked || D.digest(candidate.missing) !== D.digest(checked.missing))
                    throw D.failure('STALE', 'Άλλαξε η εκκρεμότητα ή η αρχική περίοδος.');
                const pending = D.legacyDescriptor({ request, ...fresh,
                    proposed: checked.proposed, missing: checked.missing,
                    actorUserId, requestId, effectiveFrom: checked.effectiveFrom });
                const patch = { ...checked.independent.patch, [D.FIELD]: pending,
                    [D.ACTIONS]: [...(fresh.current[D.ACTIONS] || []), { key: requestId,
                        actorUserId: String(actorUserId),
                        profileFingerprint: D.digest(D.businessState(checked.proposed)),
                        intent: D.storedRequest(request).externalIntent,
                        parameters: D.externalParameters(request, checked.proposed),
                        documents: { status: 'PREPARING', results: [] },
                        actions: D.selectedActions(request.externalIntent).map(type =>
                            ({ type, status: 'SELECTED' })) }],
                    updatedAt: nextHistoryRevision(fresh.current.updatedAt) };
                const doc = ErgazomenoiModel.hydrate(fresh.current);
                doc.set(patch); await doc.validate();
                const changed = await employeeModel.updateOne({ ...scope, _id: employeeId },
                    { $set: patch }, { session, runValidators: true });
                if (changed.matchedCount !== 1) throw D.failure('STALE', 'Άλλαξε ο εργαζόμενος.');
                const final = await read(session);
                if (!A.equal(A.ordered(final.history), A.ordered(fresh.history)) ||
                    D.digest(final.current[D.FIELD]) !== D.digest(pending))
                    throw A.failure('FINAL_VERIFICATION_FAILED');
                return D.pendingResponse(final.current, final.history);
            }
            if ((request.historyPreflight === true && !(await unchangedHistoryFinalPreflight(snapshot))) ||
                request.historyDecision || snapshot.current[D.FIELD]) {
                if (reconstruction || request.operations?.length || request.rehireIntent)
                    throw D.failure('UNSUPPORTED_LIFECYCLE', 'Η συγκεκριμένη αλλαγή κύκλου χρειάζεται τον ειδικό ελεγχόμενο χειρισμό της.');
                const preview = async state => {
                    // PR406_PENDING_SECTION_RIGHTS_V1
                    // Full Employee update/team/actor checks run in read(session).
                    // Finance/insurance completion needs independent persisted rights.
                    if (state.current[D.FIELD]) {
                        await require('./employeePendingHistorySectionAuthorizationService')
                            .assertPendingHistorySectionAuthorization({
                                actorUserId, pending: state.current[D.FIELD],
                                privilegeModel, session
                            });
                    }
                    const independent = await validatedIndependentPatch(state);
                    let composed, replay = null;
                    if (state.current[D.FIELD]) {
                        if (state.current[D.FIELD].mode === 'LEGACY_GUIDED_RECONCILIATION')
                            throw D.failure('GUIDED_REPAIR_REQUIRED',
                                'Η αρχική μεταβολή διατηρείται. Διορθώστε πρώτα τις παλαιές ιστορικές περιόδους μέσω ελεγχόμενης διόρθωσης. Νέα μεταβολή δεν επιτρέπεται.');
                        replay = D.replayRequest({ pending: state.current[D.FIELD], request,
                            current: state.current, history: state.history });
                        composed = await planEmployeeMaintenance({ request: replay.replay, current: replay.before,
                            history: state.history, session, dependencies, approvedHistoryInput: state.approvedHistoryInput });
                        D.assertReplayPlan(state.current[D.FIELD], composed);
                        // The historical plan uses the original before/after;
                        // mutable Employee changes are compared to today's row.
                        composed.currentPatch = minimalSetPatch(state.current, { ...state.current,
                            ...composed.currentPatch, ...independent.patch, [D.FIELD]: null });
                        composed.state.current = { ...state.current, ...composed.currentPatch };
                    } else {
                        composed = await planEmployeeMaintenance({ request, ...state, session, dependencies });
                    }
                    const proposed = { ...state.current, ...independent.patch };
                    if (!C.calendarDate(proposed.hmeromhnia_isxyos_oron_ergasias_apo))
                        throw D.failure('UNSAFE', 'Δεν καταγράφηκε ρητή ημερομηνία ισχύος των όρων εργασίας.');
                    const checked = await executeFinalMutationPlan({ ...dependencies,
                        physicalPlan: composed.physicalPlan, currentBefore: state.current,
                        currentPatch: composed.currentPatch, filter: scope, employeeId, session,
                        controlledMaintenancePreservesHistory: composed.preserveHistory,
                        [MAINTENANCE_APPROVAL]: state.approvedHistoryInput,
                        canonicalRepairRequired: Boolean(composed.lifecycleOperation),
                        diagnostics: { ...(composed.lifecycleStep?.diagnostics || {}),
                            ...(composed.lifecycleOperation ? {} : { operation: 'EMPLOYEE_MAINTENANCE_SAVE' }) },
                        [MAINTENANCE_INSPECTION]: true });
                    // Full details are opt-in, preserving existing certification
                    // fingerprints and error contracts for all other writers.
                    const inspection = inspectMaintenance({ ...state, current: composed.state.current,
                        history: composed.physicalPlan.finalRows }, true);
                    if (checked.inspection.status === 'CLEAN' && inspection.status !== 'CLEAN')
                        throw D.failure('UNSAFE', 'Οι ιστορικοί έλεγχοι δεν συμφωνούν για την προτεινόμενη μεταβολή.');
                    const { missing, unsafe } = D.missingIssues(inspection, composed.physicalPlan.finalRows);
                    if (unsafe.length || missing.some(item => item.historyId !== composed.targetHistoryId))
                        throw D.failure('UNSAFE', 'Βρέθηκαν συγκρούσεις ή ελλείψεις σε άλλες ιστορικές περιόδους. Χρειάζεται τεκμηριωμένος έλεγχος.');
                    if (missing.length && !state.history.some(row => String(row._id) === composed.targetHistoryId))
                        throw D.failure('REPLAY_UNSAFE', 'Δεν υπάρχει καταγεγραμμένος αρχικός ιστορικός στόχος για ακριβή μεταγενέστερη συμπλήρωση.');
                    if (state.current[D.FIELD] && missing.length) throw D.failure('STILL_MISSING',
                        'Τα στοιχεία που συμπληρώθηκαν δεν επαρκούν για την αρχική εκκρεμότητα. Η πρώτη εκκρεμότητα διατηρείται.');
                    const catalogs = await correctionCatalogLoader({ session });
                    const { registryEntry } = require('./employeeHistoryCorrectionFieldRegistryService');
                    const { PARENT_FIELDS, parentKeyForCatalog } = require('./employeeContractDescriptionService');
                    const target = composed.physicalPlan.finalRows.find(row => String(row._id) === composed.targetHistoryId);
                    for (const id of ['KPK', 'CONTRACT_TYPE', 'CONTRACT_CATEGORY', 'SPECIALTY']) {
                        const entry = registryEntry(id), value = target?.[entry.fields[0]];
                        const parentField = PARENT_FIELDS[entry.catalog], parent = parentKeyForCatalog(entry.catalog, target);
                        if (value != null && value !== '' && !(catalogs[entry.catalog] || []).some(item =>
                            String(item.code) === String(value) && (!parentField || !parent || String(item[parentField]) === parent)))
                            throw D.failure('INVALID_CATALOG', 'Ο ασφαλιστικός κωδικός ή τα στοιχεία σύμβασης δεν αντιστοιχούν στους ισχύοντες καταλόγους.');
                    }
                    return { composed, independent, proposed, missing, replay };
                };
                let prepared;
                try { prepared = await preview(snapshot); }
                catch (error) {
                    if (!request.historyPreflight) throw error;
                    if (historyPlanningFailure(error) ||
                        error.code === 'EMPLOYEE_HISTORY_DEFER_UNSAFE') {
                        const candidate = await legacyFirstChange(snapshot);
                        if (candidate) return legacyFirstPreflight(candidate);
                    }
                    // Legacy stored gaps must be explained by actual field/period,
                    // not concealed behind a generic technical status. A failed
                    // planner NEVER authorizes an Employee/History write.
                    const actualMissing = historicalMissingFields(snapshot);
                    return { preflight: true, status: 'UNSAFE_HISTORY_CHANGE', success: false,
                        reason: error.code || 'EMPLOYEE_HISTORY_DEFER_UNSAFE',
                        missingFields: actualMissing, historyStatus: 'LEGACY_REVIEW_REQUIRED',
                        message: actualMissing.length
                            ? 'Βρέθηκαν ελλιπή πεδία σε παλαιές ιστορικές περιόδους, αλλά η προτεινόμενη μεταβολή δεν έχει ακόμη ασφαλή ιστορικό στόχο. Ελέγξτε τα αναφερόμενα πεδία και τις περιόδους. Καμία αλλαγή δεν αποθηκεύτηκε.'
                            : (error.code?.startsWith('EMPLOYEE_HISTORY_DEFER_') ? error.message :
                                D.failure('UNSAFE', 'Η προτεινόμενη μεταβολή δεν πέρασε τους ελέγχους περιόδων ή προστασίας του Ιστορικού.').message) };
                }
                const decision = snapshot.current[D.FIELD] ? 'RESOLVE_PENDING' :
                    prepared.missing.length ? 'DEFER_HISTORY' : 'COMBINED_SAVE';
                const bound = maintenanceBinding(snapshot);
                if (request.historyPreflight) return { preflight: true, success: true,
                    status: prepared.missing.length ? 'MISSING_REQUIRED_HISTORY_FIELDS' : 'READY_FOR_COMBINED_SAVE',
                    missingFields: prepared.missing, pendingHistory: D.publicPending(snapshot.current[D.FIELD]),
                    decision, historyConfirmation: D.issueConfirmation(bound, decision) };
                if (request.historyDecision !== decision) throw D.failure('CONFIRMATION_REQUIRED',
                    'Δεν επιβεβαιώθηκε η ίδια επιλογή αποθήκευσης μετά τον έλεγχο.');
                const requestId = D.verifyConfirmation(request.historyConfirmation, bound, decision);
                // Serialize with every existing Employee/History writer, then
                // re-read/re-authorize and compare the entire physical History.
                await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session });
                const fresh = await read(session);
                if (maintenanceBinding(fresh) !== bound) throw D.failure('STALE',
                    'Τα στοιχεία άλλαξαν όσο επιβεβαιώνατε την αποθήκευση.');
                prepared = await preview(fresh);
                snapshot = fresh;
                if (decision === 'DEFER_HISTORY') {
                    const pending = D.descriptor({ request, ...snapshot, proposed: prepared.proposed,
                        composed: prepared.composed, missing: prepared.missing, actorUserId, requestId });
                    const patch = { ...prepared.independent.patch, [D.FIELD]: pending,
                        [D.ACTIONS]: [...(snapshot.current[D.ACTIONS] || []), { key: requestId,
                            actorUserId: String(actorUserId), profileFingerprint: D.digest(D.businessState(prepared.proposed)),
                            intent: D.storedRequest(request).externalIntent,
                            parameters: D.externalParameters(request, prepared.proposed),
                            documents: { status: 'PREPARING', results: [] },
                            actions: D.selectedActions(request.externalIntent).map(type => ({ type, status: 'SELECTED' })) }],
                        updatedAt: nextHistoryRevision(snapshot.current.updatedAt) };
                    const document = ErgazomenoiModel.hydrate(snapshot.current);
                    document.set(patch); await document.validate();
                    const saved = await employeeModel.updateOne({ ...scope, _id: employeeId }, { $set: patch }, { session, runValidators: true });
                    if (saved.matchedCount !== 1) throw D.failure('STALE', 'Ο εργαζόμενος άλλαξε πριν ολοκληρωθεί η αποθήκευση.');
                    const final = await read(session);
                    if (!A.equal(A.ordered(snapshot.history), A.ordered(final.history)) ||
                        D.digest(final.current[D.FIELD]) !== D.digest(pending) ||
                        Object.keys(prepared.independent.patch).some(field =>
                            !A.equal(ErgazomenoiModel.schema.path(field).cast(final.current[field]), document.get(field))))
                        throw A.failure('FINAL_VERIFICATION_FAILED');
                    return D.pendingResponse(final.current, final.history);
                }
                if (decision === 'RESOLVE_PENDING') {
                    if (prepared.missing.length) throw D.failure('STILL_MISSING', 'Η αρχική εκκρεμότητα δεν έχει ακόμη πλήρη στοιχεία.');
                    const composed = prepared.composed;
                    await executeFinalMutationPlan({ ...dependencies, physicalPlan: composed.physicalPlan,
                        currentBefore: snapshot.current, currentPatch: composed.currentPatch, filter: scope,
                        employeeId, session, auditAfterMutation: true,
                        controlledMaintenancePreservesHistory: composed.preserveHistory,
                        [MAINTENANCE_APPROVAL]: snapshot.approvedHistoryInput,
                        diagnostics: { ...(composed.lifecycleStep?.diagnostics || {}),
                            ...(composed.lifecycleOperation ? {} : { operation: 'EMPLOYEE_MAINTENANCE_SAVE' }),
                            pendingResolution: { id: snapshot.current[D.FIELD].id,
                                effectiveFrom: snapshot.current[D.FIELD].effectiveFrom, actorUserId: String(actorUserId), requestId,
                                evidence: snapshot.current[D.FIELD] } },
                        targetedHistoryId: composed.targetHistoryId });
                    const final = await read(session);
                    savePolicy.assertEmployeeHistorySaveClean({ scope, currentEmployee: final.current,
                        historyRows: businessHistory(final), approvedHistoryInput: snapshot.approvedHistoryInput });
                    if (final.current[D.FIELD]) throw A.failure('FINAL_VERIFICATION_FAILED');
                    return { employee: final.current, employeeUpdated: true, historyUpdated: true,
                        historyDeferred: false, historyStatus: 'CLEAN', pendingResolved: true,
                        externalActionsAllowed: false, historyChangedRows: composed.physicalPlan.rowsToUpdate.length };
                }
                // Complete ordinary Save continues through its unchanged path.
            }
            // Existing-state classification uses its established temporal contract.
            // Full mandatory-field certification belongs to an actual final write.
            if (historyProblem(snapshot) && !(strictClosedHistory(snapshot) || strictImportedOpenHistory(snapshot)) && !closedHistoryUnchanged(snapshot)) {
                const storedInspection = inspectMaintenance(snapshot);
                const intent = require('../../utils/ergazomenoi/employeeMaintenanceIntent').normalizeEmployeeMaintenanceIntent(request, snapshot.current);
                const fields = new Set([...HISTORY_CURRENT_FIELDS, ...CURRENT_SYNC_FIELDS]);
                const requestedChange = [intent.input, intent.maintenance.employeeChanges,
                    intent.maintenance.historyChanges, intent.maintenance.submittedHistoryChanges].some(patch =>
                    Object.entries(patch || {}).some(([field,value]) => fields.has(field) &&
                        !['energos','hmeromhnia_apoxorhshs','logos_peratosis','parathrhseis_peratosis'].includes(field) && !departureMaintenanceValuesEqual(field,value,snapshot.current[field])));
                if (reconstruction || request.operations?.length || requestedChange)
                    throw savePolicy.historySaveFailure(storedInspection, true);
                const { patch } = await validatedIndependentPatch(snapshot);
                if (!Object.keys(patch).length) {
                    const final = await read(session);
                    if (!A.equal(final.current,snapshot.current) || !A.equal(A.ordered(final.history),A.ordered(snapshot.history)))
                        throw A.failure('FINAL_VERIFICATION_FAILED');
                    return { employee: final.current, employeeUpdated: false, historyUpdated: false,
                        historyChangedRows: 0, historyAlreadyClean: false, ambiguousHistoryPreserved: !storedInspection.managementResolved,
                        historyStatus: storedInspection.managementResolved ? 'MANAGEMENT_RESOLVED' : 'LEGACY_REVIEW_REQUIRED',
                        historyAccessMode: storedInspection.managementResolved ? 'NORMAL' : 'READ_ONLY',
                        externalActionsAllowed: storedInspection.managementResolved || require('./employeeHistoryArchiveStateService')
                            .validArchives(snapshot.approvedHistoryInput).length > 0,
                        historyPreservationReason: { code: historyPreservationCode || 'HISTORY_REVIEW_REQUIRED',
                            message: 'Ο έλεγχος διατήρησε το Ιστορικό χωρίς μεταβολή. Δεν αποθηκεύτηκε καμία αλλαγή. ' +
                                '1. Ελέγξτε τις αναφερόμενες περιόδους και επαναφορτώστε τα στοιχεία πριν από ιστορική μεταβολή. ' +
                                '2. Αν παραμένει η εκκρεμότητα, ζητήστε έλεγχο από διαχειριστή. Κωδικός αναφοράς: ' +
                                (historyPreservationCode || 'HISTORY_REVIEW_REQUIRED') + '.' } };
                }
            }
            // A verified, unchanged Save is read-only, including the hidden
            // mutation sequence. Authorization and stale-state checks above
            // still apply; only real writes need the mutation fence below.
            if (!reconstruction && closedHistoryUnchanged(snapshot)) {
                const { patch } = await validatedIndependentPatch(snapshot);
                if (!Object.keys(patch).length) {
                    const final = await read(session);
                    SaveState.assertEmployeeState(final.current, request.expectedEmployeeStateToken);
                    if (!A.equal(final.current, snapshot.current) ||
                        !A.equal(A.ordered(final.history), A.ordered(snapshot.history)) ||
                        !closedHistoryUnchanged(final)) throw A.failure('FINAL_VERIFICATION_FAILED');
                    return { employee: final.current, employeeUpdated: false, historyUpdated: false,
                        historyChangedRows: 0, ambiguousHistoryPreserved: false, historyAlreadyClean: true };
                }
            }
            const discoveredEmployeeToken = SaveState.employeeStateToken(snapshot.current);
            if (!reconstruction) await acquireEmployeeMutationFence({ filter: scope, employeeId, employeeModel, session,
                notFoundCode: 'EMPLOYEE_PROFILE_STALE' });
            snapshot = await read(session);
            SaveState.assertEmployeeState(snapshot.current, request.expectedEmployeeStateToken);
            SaveState.assertEmployeeState(snapshot.current, discoveredEmployeeToken, true);
            const persistedHistoryProblem = historyProblem(snapshot);
            const historyAlreadyClean = closedHistoryUnchanged(snapshot);
            const planned = persistedHistoryProblem || historyAlreadyClean
                ? { preserveProblemHistory: true } : await plan(snapshot, session);
            if (planned.preserveProblemHistory) {
                const { document, patch: independent } = await validatedIndependentPatch(snapshot);
                const managementResolved = inspectMaintenance(snapshot).managementResolved === true;
                const independentHistory = new Set([...HISTORY_CURRENT_FIELDS, ...CURRENT_SYNC_FIELDS,
                    ...Object.keys(IstorikoProslhpseonAllagonModel.schema.paths)]);
                const independentAction = Object.entries(independent).every(([field, value]) => !independentHistory.has(field) ||
                        departureMaintenanceValuesEqual(field, value, snapshot.current[field]));
                if (!historyAlreadyClean && !(strictClosedHistory(snapshot) || strictImportedOpenHistory(snapshot))) {
                    const fields = new Set([...HISTORY_CURRENT_FIELDS, ...CURRENT_SYNC_FIELDS]);
                    const changed = Object.keys(independent).filter(field => fields.has(field) &&
                        !['energos','hmeromhnia_apoxorhshs','logos_peratosis','parathrhseis_peratosis'].includes(field));
                    if (changed.length) {
                        const policy = require('./employeeHistorySaveValidationService');
                        throw policy.historySaveFailure(inspectMaintenance(snapshot), true);
                    }
                }

                const patch = { ...independent,
                    ...(SaveState.isTemporaryEmployee(snapshot.current)
                        ? { oristikh_enhmerosh: true, employee_draft_schedule: [] } : {}),
                    ...(!historyAlreadyClean ? { updatedAt: nextHistoryRevision(snapshot.current.updatedAt) } : {}) };
                document.set(patch);
                await document.validate();
                const changed = await employeeModel.updateOne({ ...scope, _id: employeeId },
                    { $set: Object.fromEntries(Object.keys(patch).map(field => [field, document.get(field)])) },
                    { session, runValidators: true, ...(historyAlreadyClean ? { timestamps: false } : {}) });
                if (changed.matchedCount !== 1) throw failure('EMPLOYEE_PROFILE_STALE');
                const final = await read(session);
                if (!A.equal(A.ordered(final.history), A.ordered(snapshot.history)) ||
                    Object.entries(independent).some(([field, value]) =>
                        !A.equal(ErgazomenoiModel.schema.path(field).cast(final.current[field]), document.get(field)))) {
                    throw A.failure('FINAL_VERIFICATION_FAILED');
                }
                if (historyAlreadyClean && !closedHistoryUnchanged(final)) throw A.failure('FINAL_VERIFICATION_FAILED');
                const reasons = {
                    HISTORY_REVISION_CHANGED: 'Η ιστορική εγγραφή άλλαξε μετά την εμφάνιση της φόρμας. Απαιτείται επαναφόρτωση πριν από ιστορική μεταβολή.',
                    HISTORY_CHANGE_REQUESTED: 'Ζητήθηκε αλλαγή σε ιστορικές αποδοχές, όρους ή στοιχεία της εργασιακής σχέσης. Η αλλαγή αυτή δεν εφαρμόστηκε στο Ιστορικό.',
                    HISTORY_COVERAGE_MISSING: 'Λείπει ιστορική κάλυψη για μέρος της εργασιακής σχέσης.',
                    CURRENT_CYCLE_HISTORY_MISSING: 'Δεν βρέθηκε ιστορική κάλυψη για την τελευταία εργασιακή σχέση.',
                    CONFLICTING_PROFILE_EVENTS: 'Βρέθηκαν διαφορετικές ιστορικές αποδοχές ή όροι για την ίδια περίοδο.',
                    OVERLAPPING_GENUINE_PERIODS: 'Βρέθηκαν ιστορικές περίοδοι που επικαλύπτονται.',
                    EMPLOYMENT_CYCLE_OVERLAP: 'Βρέθηκαν εργασιακές σχέσεις που επικαλύπτονται.',
                    EMPLOYMENT_CYCLE_DEPARTURE_BEFORE_HIRE: 'Στο Ιστορικό υπάρχει αποχώρηση πριν από την πρόσληψη.',
                    EMPLOYMENT_CYCLE_OPEN_BEFORE_NEXT_HIRE: 'Υπάρχει νέα πρόσληψη χωρίς καταχωρισμένη λήξη της προηγούμενης εργασιακής σχέσης.',
                    AMBIGUOUS_LIFECYCLE_EVENTS: 'Υπάρχουν διαφορετικά στοιχεία πρόσληψης ή αποχώρησης για την ίδια εργασιακή σχέση.',
                    PROFILE_EVENT_AFTER_DEPARTURE: 'Στο Ιστορικό υπάρχουν όροι εργασίας μετά την αποχώρηση.',
                    HISTORY_CLEANUP_REQUIRED: 'Ο έλεγχος εντόπισε ιστορικές εγγραφές που χρειάζονται χωριστή ελεγχόμενη διόρθωση.',
                    DEPARTURE_CANCELLATION_PRESERVED: 'Η αλλαγή αποχώρησης αποθηκεύτηκε στα στοιχεία του εργαζομένου. Τα ιστορικά τεκμήρια αποχώρησης διατηρήθηκαν.'
                };
                return { employee: final.current, employeeUpdated: true, historyUpdated: false,
                    historyChangedRows: 0, ambiguousHistoryPreserved: !historyAlreadyClean && !managementResolved, historyAlreadyClean,
                    ...(managementResolved ? { historyStatus: 'MANAGEMENT_RESOLVED', historyAccessMode: 'NORMAL', externalActionsAllowed: true } :
                        !historyAlreadyClean ? { historyStatus: 'LEGACY_REVIEW_REQUIRED', historyAccessMode: 'READ_ONLY',
                            ...(require('./employeeHistoryArchiveStateService').validArchives(snapshot.approvedHistoryInput).length
                                ? { externalActionsAllowed: independentAction } : {}) } : {}),
                    ...(!historyAlreadyClean ? { historyPreservationReason: {
                        code: historyPreservationCode,
                        message: reasons[historyPreservationCode] || 'Ο έλεγχος δεν επιβεβαίωσε πλήρη και μοναδική ιστορική περίοδο για την αποθήκευση.'
                    } } : {}) };
            }
            const { composed } = planned;
            await executeFinalMutationPlan({ ...dependencies, physicalPlan: composed.physicalPlan,
                currentBefore: snapshot.current, currentPatch: composed.currentPatch, filter: scope, employeeId, session,
                canonicalRepairRequired: Boolean(composed.lifecycleOperation || planned.automatic),
                controlledMaintenancePreservesHistory: composed.preserveHistory,
                [MAINTENANCE_APPROVAL]: snapshot.approvedHistoryInput,
                auditAfterMutation: true,
                diagnostics: { ...(composed.lifecycleStep?.diagnostics || {}),
                    ...(composed.lifecycleOperation ? {} : { operation: 'EMPLOYEE_MAINTENANCE_SAVE' }),
                    actor: { userId: String(actorUserId) }, compositeMaintenance: true },
                targetedHistoryId: composed.targetHistoryId,
                historyDocumentFactory: composed.state.executionSteps.find(step => step.historyDocumentFactory)?.historyDocumentFactory });
            const final = await read(session);
            const storageValue = value => {
                const scalar = storedComparable(value);
                if (scalar !== value) return scalar;
                if (Array.isArray(value)) return value.map(storageValue);
                if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, storageValue(v)]));
                return value;
            };
            const comparable = (row, schema, employee = false) => Object.fromEntries(Object.entries(row)
                .filter(([field]) => !employee || !['updatedAt', 'employee_profile_mutation_sequence'].includes(field))
                .map(([field, value]) => {
                    const path = schema?.path(field);
                    // Compare the complete persisted shape using the declared
                    // BSON casts, without supplying defaults or dropping fields.
                    try { return [field, storageValue(path ? path.cast(value) : value)]; }
                    catch { return [field, value]; }
                }));
            const employeeSchema = employeeModel.schema || ErgazomenoiModel.schema;
            const historySchema = historyModel.schema || IstorikoProslhpseonAllagonModel.schema;
            if (!A.equal(comparable(final.current, employeeSchema, true), comparable(composed.state.current, employeeSchema, true)) ||
                !A.equal(A.ordered(final.history).map(row => comparable(row, historySchema)),
                    A.ordered(composed.physicalPlan.finalRows).map(row => comparable(row, historySchema)))) {
                throw A.failure('FINAL_VERIFICATION_FAILED');
            }
            return { employee: final.current, history: final.history.find(row => String(row._id) === composed.targetHistoryId),
                employeeUpdated: Boolean(Object.keys(composed.currentPatch).length),
                historyUpdated: Boolean(composed.physicalPlan.rowsToUpdate.length || composed.physicalPlan.rowsToInsert.length || planned.automatic),
                historyChangedRows: new Set([...(planned.physical?.rowsToUpdate || []),
                    ...composed.physicalPlan.rowsToUpdate].map(row => row.historyId)).size + composed.physicalPlan.rowsToInsert.length,
                automaticReconstructionApplied: Boolean(planned.automatic), lifecycleOperation: composed.lifecycleOperation };
        });
        if (result.completeApprovedCorrection) {
            try { await result.completeApprovedCorrection(); }
            catch (error) { error.saved = true; throw error; }
            delete result.completeApprovedCorrection;
        }
        return result;
    } catch (error) {
        if (error?.hasErrorLabel?.('UnknownTransactionCommitResult')) throw A.failure('COMMIT_UNCERTAIN', 503);
        throw error;
    }
}


module.exports = { MODE_NEW_VERSION, MODE_CORRECT_EXISTING, MODE_LEGACY_MAINTENANCE,
    transactionCapability, inProfileTransaction, acquireEmployeeMutationFence, executeEmployeeHistoryApprovedProposalPlan,
    writeEmployeeDraft, persistInitialEmployeeSchedules,
    writeEmployeeMaintenance, planEmployeeMaintenance,
    executeEmployeeHistoryAutomaticReconstructionPlan,
    normalizeHistoryObjectIds, buildScopedHistoryDeleteFilter,
    writeEmployeeEmploymentProfile, writeEmployeeEmploymentProfileWithGuidedResolution,
    writeEmployeeEmploymentProfileWithUniqueSafeRepair,
    writeEmployeeEmploymentProfileWithAutomaticReconstruction,
    writeEmployeeDepartureWithAutomaticReconstruction,
    normalizedUniqueSafeRepairSaveRequest,
    writeEmployeeDeparture, writeEmployeeDepartureDateCorrection,
    writeEmployeeDepartureCancellation, writeEmployeeInvalidDepartureCorrection,
    writeEmployeeRehire,
    writeEmployeeEmploymentHistoryOperations, prepareEmployeeEmploymentHistorySettlement,
    applyEmployeeEmploymentHistorySettlementInSyntheticStore,
    deleteEmployeeAndEmploymentHistory,
    repairEmployeeHistoryCanonical, repairEmployeeLegacyOpenCycles, selectMaintenanceMode };
