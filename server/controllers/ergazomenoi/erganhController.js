const { providerLogFields } = require('../../services/ergazomenoi/employeeExternalRecoveryEvidence');
const { readOperationalHistory } = require('../../services/ergazomenoi/employeeHistoryOperationalReadService');
const { assertErganiResultsCurrent, assertErganiScopeCurrent, pendingResultResponse, readErganiSourceRevision, assertErganiRevisionMatches } = require('../../services/ergazomenoi/erganiResultFreshnessService');
const { setScheduleDownloadStage, sendScheduleDownloadFailure, scheduleDownloadFailureCode,
    recordScheduleDownload } = require('../../utils/erganh/scheduleDownloadDiagnostics');
const { resolveFinalWtoDailySubmittedDocument } = require('../../services/ergazomenoi/wtoDailyFinalSubmittedDocumentService');
const WtoDailySubmissionRevisionModel = require('../../models/wtoDailySubmissionRevision');
const { currentApprovedRevision, submitApprovedRevision, assertPreviousAttemptResolved } = require('../../services/ergazomenoi/wtoDailyRevisionTransmissionService');
const { resolveReviewRestState } = require('../../services/ergazomenoi/apasxoliseisReviewRestStateService');
const { finalizedEmployeeFilter } = require('./../../utils/ergazomenoi/finalizedEmployeeFilter');
const { deriveApprovedTimeShift } = require('../../services/ergazomenoi/apasxoliseisApprovedTimeShiftService');
const { resolveArrangementContext } = require('../../services/ergazomenoi/apasxoliseisEffectiveHolidayContextProviderService');
const { deriveApprovedHourlyLeave, scheduledWorkingDay } = require('../../services/ergazomenoi/apasxoliseisApprovedHourlyLeaveService');
const { buildHrSelectableLeaveCategoryQuery } = require('../../services/ergazomenoi/apasxoliseisHrLeaveCategoryPolicyService');
const temporalProfile = require('../../utils/ergazomenoi/employmentProfileTemporal');
const { assertVerifiedHistoryCoverageForDate } = require('../../utils/ergazomenoi/employmentHistoryCoverage');
const { frozenReadError, resolveProfileForStoredRead, projectStoredFrozenReview, projectStoredDraftReview } = require('../../services/ergazomenoi/apasxoliseisStoredReviewReadService');
const { getOrarioTermsForDate: resolveTemporalWorkTerms } = require('../../utils/ergazomenoi/getOrarioTermsForDate');
const { resolveEmploymentProfileFactsForDate: resolveTemporalFacts } = require('../../utils/ergazomenoi/employmentProfileHistory');
const { appendStage4BlockedDeviationRows } = require('../../services/ergazomenoi/apasxoliseisStage4BlockedDeviationPresentationService');
// module.exports = erganhController;

const mongoose = require('mongoose');

const { Builder, By, Key, until } = require('selenium-webdriver');
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const fsPromises = require('fs').promises;
const PDFDocument = require('pdfkit');
const { chromium } = require('playwright');
const {
    startOfWeekMondayUtc,
    endOfWeekSundayUtc
} = require('../../utils/date/mondaySundayWeek');
const {
    employmentReviewPdfCache
} = require('../../services/ergazomenoi/employmentReviewPdfCacheService');

const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { s3Client } = require('../../config/aws');
const {
    getScopedErganiLogFilter,
    createOpenErganiPdfHandler
} = require('./erganiPdfAccess');

const { generateWTOXML } = require('../../utils/xmlGenerators/wto_v1Generator');
const { generateWtoXML, generateWTOWeekJSON } = require('../../utils/xmlGenerators/wtoGenerator');
const { generateWTOOvXML } = require('../../utils/xmlGenerators/wtoOv_v1Generator');
const { generateE7NXML, generateE7NJSON } = require('../../utils/xmlGenerators/e7N_v1Generator');
const { uploadE3ToErganh } = require('../../utils/erganh/e3Uploader');
const { uploadJsonDocumentToErgani, assertRestSubmitAllowed } = require('../../utils/erganh/jsonDocumentUploader');
const {
    downloadSubmittedErganiPdfWithPlaywright
} = require('../../utils/erganh/erganiSubmittedPdfDownloader');
const {
    safeFilenamePart,
    buildSubmittedErganiPdfStorageIdentity,
    buildSubmittedErganiPdfDisplayFilename
} = require('../../services/ergazomenoi/submittedErganiPdfStorageIdentityService');
const {
    SCHEDULE_CATEGORY: ERGANI_SCHEDULE_CATEGORY,
    parseErganiScheduleCell
} = require('../../services/ergani/erganiScheduleCellParserService');
const { generateE3XML, generateE3NJSON } = require('../../utils/xmlGenerators/e3N_v1Generator');
const {
    compareE3NPreSubmit
} = require('../../services/ergani/e3nPreSubmitComparisonService');
const {
    buildDeclaredScheduleUpdate
} = require('../../services/ergazomenoi/prodhlomenaOrariaSchedulePolicy');
const {
    updateBorrowedEmployeeDeclaredSchedules,
    updateBorrowedEmployeeDigitalCards
} = require('../../services/ergazomenoi/daneizomenoiProdhlomenaOrariaUpdateService');
const {
    buildDigitalCardsUpdateFromPairs
} = require('../../services/ergazomenoi/prodhlomenaOrariaCardsPolicy');
const { generateMAJSON } = require('../../utils/xmlGenerators/e3_MA_v1Generator');
const { validateMaMutationDate } = require('../../utils/erganh/validateMaMutationDate');
const { generateE5NJSON } = require('../../utils/xmlGenerators/e5N_v1Generator');
const {
    generateE6NMPXML,
    generateE6NMPJSON,
    generateE6NXPXML,
    generateE6NXPJSON,
    normalizeE6NType,
    E6N_CONFIG
} = require('../../utils/xmlGenerators/e6n_v1Generator');

async function tryGenerateE5NPdfForRest(
    ergazomenos,
    companyData,
    ypokatasthmataData,
    options = {}
) {
    // Για το WebE5N REST το f_file είναι υποχρεωτικό.
    // Προσπαθούμε να χρησιμοποιήσουμε τον υπάρχοντα PDF generator της εφαρμογής.
    // Αν δεν υπάρχει διαθέσιμος generator ή αποτύχει, αφήνουμε το generateE5NJSON()
    // να πετάξει καθαρό validation error για το f_file.
    const candidateModules = [
        '../../utils/pdfGenerators/e5nTemplatePdfGenerator',
        '../../utils/pdfGenerators/E5NTemplatePdfGenerator',
        '../../utils/pdfGenerators/e5NPdfGenerator',
        '../../utils/pdfGenerators/e5nPdfGenerator'
    ];

    for (const modulePath of candidateModules) {
        try {
            const mod = require(modulePath);
            const generateE5NPdf =
                mod.generateE5NPdf ||
                mod.generateE5NTemplatePdf ||
                mod.generatePdf ||
                mod.default ||
                (typeof mod === 'function' ? mod : null);

            if (typeof generateE5NPdf !== 'function') continue;

            console.log('[submitE5NToErganh] Δημιουργία PDF Ε5Ν με:', modulePath);
            const result = await generateE5NPdf(
                ergazomenos,
                companyData,
                ypokatasthmataData,
                options
            );

            const pdfPath =
                result?.s3Key ||
                result?.s3_key ||
                result?.relativePath ||
                result?.relative_path ||
                result?.path ||
                result?.pdfPath ||
                result?.pdf_path ||
                result?.key ||
                '';

            const pdfBase64 = result?.base64 || result?.pdfBase64 || result?.pdf_base64 || '';

            if (pdfPath || pdfBase64) {
                return { pdfPath, pdfBase64, result };
            }
        } catch (error) {
            if (error?.code === 'MODULE_NOT_FOUND') continue;
            console.error('[submitE5NToErganh] Αποτυχία δημιουργίας PDF Ε5Ν:', error.message);
            throw error;
        }
    }

    return { pdfPath: '', pdfBase64: '', result: null };
}

const {
    authenticateErgani,
    logoutErgani,
    getSubmissionDocument,
    cancelSubmittedDocument
} = require('../../utils/erganh/erganiRestClient');
const phaseDetectorService = require('../../services/kinhseis/phaseDetectorService');
const { buildPreparedPhaseHistoryMaps } = require(
    '../../services/kinhseis/preparedPhaseHistoryDatasetService');
const {
    buildApasxoliseisScenarioFacts
} = require('../../services/ergazomenoi/apasxoliseisScenarioFactsService');
const {
    resolveApologistikoArrivalDecision,
    buildDurationAnchoredInterval,
    buildValidSplitProgramCardProjection,
    totalDeclaredDailyMinutes
} = require('../../services/ergazomenoi/apasxoliseisAttendanceDerivedScheduleService');
const {
    matchApasxoliseisScenarioFacts
} = require('../../services/ergazomenoi/apasxoliseisScenarioMatcherService');
const {
    getApasxoliseisPolicyCatalog: getApasxoliseisPolicyCatalogDefinitions,
    getPolicyResultStatuses,
    getPolicyModes,
    validateApasxoliseisPolicyCatalog,
    POLICY_CATEGORIES
} = require('../../services/ergazomenoi/apasxoliseisPolicyCatalogService');
const {
    buildApasxoliseisPolicyPreviewRows,
    summarizeApasxoliseisPolicyPreviewResults
} = require('../../services/ergazomenoi/apasxoliseisPolicyPreviewService');
const {
    buildRestPeriodPolicyPreviewRows
} = require('../../services/ergazomenoi/apasxoliseisRestPeriodPreviewService');
const {
    buildApasxoliseisPolicyPreviewGrouping
} = require('../../services/ergazomenoi/apasxoliseisPolicyPreviewGroupingService');
const {
    buildWeeklyRepoTransferAtomicInputs,
    buildWeeklyRepoTransferAtomicInputForPreparedWeek,
    buildWeeklyRepoTransferAtomicPageProjection,
    composePolicyPreviewResponse,
    getAtomicPeriodRangeDiagnostic,
    buildCompanyWideUniqueEmployeeByKodikos,
    isEmployeeCompatibleWithBranch,
    INPUT_REASON: ATOMIC_INPUT_REASON
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAtomicPageProjectionService');
const {
    ATOMIC_REPO_TRANSFER_ROW_FIELDS,
    ATOMIC_REPO_TRANSFER_EMPLOYEE_FIELDS,
    ATOMIC_REPO_TRANSFER_HISTORY_FIELDS,
    getCompanyHolidayFlags,
    buildArgiesByDateKey,
    buildNoCardsDisplayContext,
    resolveNoCardsDisplayStatus,
    getEffectiveRepoProfileForDate,
    getProfileDateForDeviation,
    getWeeklyRepoProfileInfo,
    getDailyRepoProfileInfo
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAuthoritativeContextService');
const {
    LEAVE_PROVENANCE,
    classifyLeaveProvenance
} = require('../../services/ergazomenoi/apasxoliseisLeaveProvenanceService');
const {
    EMPLOYMENT_REGIME,
    resolveFullTimeFromWorkTerms,
    resolveEmploymentRegimeFromWorkTerms,
    resolveReviewIsFullTimeProfile,
    resolveNoWorkDaySemanticFromWorkTerms,
    normalizeEmploymentType: normalizeReviewEmploymentType
} = require('../../services/ergazomenoi/apasxoliseisReviewEmploymentProfileService');
const {
    employeeKey: borrowedProfileEmployeeKey,
    resolveEffectiveEmploymentProfileForReviewDate,
    preloadBorrowedEmploymentProfileContexts
} = require('../../services/ergazomenoi/apasxoliseisBorrowedEmploymentProfileResolverService');
const {
    resolveCanonicalRepoDayCountState
} = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalRepoCountService');
const {
    loadAppliedRepoTransferProtectionContext
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAppliedProtectionContextService');
const {
    DIAGNOSTIC: APPLIED_PROTECTION_DIAGNOSTIC,
    buildAppliedRepoTransferProtectionContext,
    sanitizeAppliedRepoTransferUpdate
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAppliedProtectionService');
const {
    RAW_CARD_FIELDS,
    removeClientRawCardUpdates,
    buildEmploymentReviewUpdateErrorResponse,
    persistOrphanResolutionWrite
} = require('../../services/ergazomenoi/apasxoliseisOrphanResolutionPersistenceService');
const {
    buildPostDepartureExclusionDescriptors,
    isDateWithinEmploymentPeriod,
    assertEmploymentReviewDateOwned,
    isWeekFullyWithinEmploymentPeriod,
    restrictBoundaryContextToPeriodEmployees,
    deriveEmploymentOwnedDateScope,
    restrictWeeklyReviewRowsToEmploymentDates,
    buildFullMonthBoundaryContextPreflight,
    deriveDeferredWeekScope,
    isDeferredWeekPending,
    DEFERRED_WEEK_STATUS,
    DEFERRED_WEEK_MESSAGE
} = require('../../services/ergazomenoi/apasxoliseisEmploymentPeriodScopeService');
const {
    preloadEmployeeEmploymentCycleContexts,
    distinctHireDates
} = require('../../services/ergazomenoi/employeeEmploymentCycleContextLoaderService');
const {
    POLICY_VERSION: WEEKLY_REPO_DEVIATION_POLICY_VERSION,
    SOURCE_VERSION: WEEKLY_REPO_DEVIATION_SOURCE_VERSION,
    buildWeeklyRepoDeviationPreview,
    attachSixthDayPresentationToRows,
    normalizeLegacyDeviation,
    resolveWeeklyRepoPreviewAsOfDate
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoDeviationPreviewService');
const {
    createPolicyPreviewApprovalRecord,
    createOrphanReusablePolicyDecisionRecord,
    revokePolicyPreviewApprovalRecord,
    listPolicyPreviewApprovalRecords,
    listActiveReusablePolicyDecisionRecords
} = require('../../services/ergazomenoi/apasxoliseisPolicyPreviewApprovalService');
const {
    POLICY_VERSION: ORPHAN_CARD_POLICY_VERSION,
    RESOLUTION_SCOPE: ORPHAN_RESOLUTION_SCOPE,
    resolveOrphanCardResolution,
    orphanWorkPreviewFingerprint, orphanWorkError,
    attachOrphanResolutionPreviews
} = require('../../services/ergazomenoi/apasxoliseisOrphanCardResolutionService');
const {
    resolveZeroLengthCardResolution,
    persistZeroLengthCardResolutionWrite
} = require('../../services/ergazomenoi/apasxoliseisZeroLengthCardResolutionService');
const {
    withHrDailyPreviewRowFields,
    isApprovedHrDailyActualWorkResolution,
    previewHrDailyActualWorkResolution,
    assertHrDailyActualWorkPreviewFingerprint,
    resolveHrDailyActualWorkResolution,
    persistHrDailyActualWorkResolutionWrite
} = require('../../services/ergazomenoi/apasxoliseisHrDailyActualWorkResolutionService');
const { detectSuspiciousShortCardInterval } = require(
    '../../services/ergazomenoi/apasxoliseisSuspiciousShortCardIntervalService');
const {
    resolveBreakConfigurationForDate
} = require('../../utils/ergazomenoi/resolveBreakConfigurationForDate');
const {
    applyReusablePolicyDecisionsToPreviewRows,
    groupWeeklyReusableCases
} = require('../../services/ergazomenoi/apasxoliseisReusablePolicyDecisionService');
const {
    runPolicyPreviewApplyDryRun
} = require('../../services/ergazomenoi/apasxoliseisPolicyPreviewApplyDryRunService');
const {
    runPolicyPreviewApplyPlan
} = require('../../services/ergazomenoi/apasxoliseisPolicyPreviewApplyPlanService');
const {
    runPolicyPreviewApplyExecutionLocked
} = require('../../services/ergazomenoi/apasxoliseisPolicyPreviewApplyExecutionService');
const {
    createWeeklyRepoTransferDecision,
    listWeeklyRepoTransferDecisions
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferDecisionService');
const {
    loadWeeklyRepoTransferDecisionBatch
} = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferDecisionBatchService');
const { applyWeeklyRepoTransfer } = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyService');
const { preflightWeeklyRepoTransferApplyPrepared } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyPreflightService');
const {
    runPossibleLeaveRepoAutoRuntime
} = require('../../services/ergazomenoi/apasxoliseisPossibleLeaveRepoAutoRuntimeService');
const { validateApplySession } = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyCommandService');
const { getWeeklyRepoTransferApplyRuntimeState } = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyRuntimeGuardService');
const { assertWeeklyRepoTransferApplyIndexesReady,
    getWeeklyRepoTransferApplyIndexState } = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyIndexGuardService');
const {
    analyzeWeeklySixthSeventhDay
} = require('../../services/ergazomenoi/apasxoliseisWeeklySixthSeventhDayPolicyService');
const {
    buildReviewExportProjection
} = require('../../services/ergazomenoi/apasxoliseisReviewExportProjectionService');
const {
    buildEmploymentReviewReportProjection,
    buildEmploymentReviewWorkbook,
    buildEmploymentReviewPdf,
    buildSimplePdfFileName,
    buildDossierPdfFileName
} = require('../../services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const ApasxoliseisPolicyPreviewApprovalModel = require('../../models/apasxoliseisPolicyPreviewApproval');
const ApasxoliseisWeeklyRepoTransferDecisionModel = require('../../models/apasxoliseisWeeklyRepoTransferDecision');
const ApasxoliseisWeeklyRepoTransferExecutionModel = require('../../models/apasxoliseisWeeklyRepoTransferExecution');
const { buildPreview, resolveDeferredCrossPeriodRepo } = require('../../services/ergazomenoi/deferredCrossPeriodRepoHrFlowService');
const { resolveEffectiveDeferredCrossPeriodDecision } = require('../../services/ergazomenoi/deferredCrossPeriodRepoDecisionRevisionService');
const { reconstructAuthoritativeDeferredCrossPeriod, assessDeferredCrossPeriodRequirement,
    assessDeferredCrossPeriodRequirementsBulk,
    REQUIREMENT_STATUS } = require('../../services/ergazomenoi/deferredCrossPeriodRepoAuthoritativeService');
const { assertDeferredCrossPeriodResolutionIndexReady } = require('../../services/ergazomenoi/deferredCrossPeriodRepoResolutionIndexGuardService');
const { loadWtoDailyDeferredBoundaryContext, assertWtoDailyBoundaryReady } = require('../../services/ergazomenoi/wtoDailyDeferredBoundaryContextService');
const { prepareFinalWtoDailyInput } = require('../../services/ergazomenoi/wtoDailyDeferredBoundaryIntegrationService');
const { canSubmitFinalWtoDaily } = require('../../services/ergazomenoi/wtoDailyPeriodControlActionService');
const ApasxoliseisWeeklyCanonicalDecisionModel = require('../../models/apasxoliseisWeeklyCanonicalDecision');
const {
    buildWeeklyCanonicalDecisionSnapshotInput,
    weeklyCanonicalDecisionGroupKey,
    groupWeeklyCanonicalDecisions
} = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalDecisionSnapshotInputService');
const {
    resolveWeeklyCanonicalDecisionAnalysis
} = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalDecisionResolutionService');
const {
    CANONICAL_EMPLOYEE_PROFILE_FIELDS,
    HISTORY_SELECT_FIELDS: CANONICAL_HISTORY_SELECT_FIELDS,
    loadWeeklyCanonicalDecisionContext,
    resolveWeeklyCanonicalDecisionForLoadedWeek,
    validateCommandForCurrentContext,
    projectCurrentContext,
    safeDecisionProjection
} = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalDecisionContextService');
const {
    recordWeeklyCanonicalDecision,
    buildCanonicalWeeklyDecisionSnapshot
} = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalDecisionService');
const {
    getWeeklyCanonicalDecisionIndexState
} = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalDecisionIndexGuardService');
const {
    timeToMinutesSafe,
    minutesToTimeSafe,
    hasTime,
    addDaysUtc,
    dateKeyUtc,
    isSundayOrHoliday,
    isDeclaredContinuousSchedule,
    isCardsContinuousSchedule,
    isZeroLengthTimePair,
    getRawCardIntervals,
    getRawDailyCardsMinutes,
    expandIntervalFromTimes,
    emptyClassifiedMinutes,
    addClassifiedMinute,
    toHours,
    buildWeeklyIllegalOvertimeUpdate,
    getCardIntervals,
    isMinuteNight,
    isMinuteSundayOrHoliday,
    getApologistikaIntervals,
    getPayrollCalculationIntervals
} = require('../../services/ergazomenoi/apasxoliseisWeeklyIllegalOvertimeCalculationService');
const {
    buildDailyCompensationBreakdown
} = require('../../services/ergazomenoi/apasxoliseisDailyCompensationBreakdownService');
const {
    buildWeeklyRepoPostCheckWritePlan
} = require('../../services/ergazomenoi/apasxoliseisWeeklyPostCheckWritePlanService');
const {
    buildPartialVerifiedCardUpdate
} = require('../../services/ergazomenoi/apasxoliseisIncompleteCardSafetyService');
const {
    buildAutoAttendanceReset
} = require('../../services/ergazomenoi/apasxoliseisAttendanceDerivedScheduleService');
const {
    applyCardDerivedAbsenceMetrics
} = require('../../services/ergazomenoi/apasxoliseisStage1DailyClassificationBulkService');
const {
    isCriticalEmploymentDecisionRoleAllowed,
    assertCriticalEmploymentDecisionRole
} = require('../../services/ergazomenoi/apasxoliseisCriticalActionAuthorizationService');
const {
    authorizeHistoricalReconstruction,
    completeHistoricalReconstruction,
    failHistoricalReconstruction
} = require('../../services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
const {
    resolveCardPairVerification
} = require('../../services/ergazomenoi/apasxoliseisCardPairResolverService');
const {
    countOrphanHitsByEmployee
} = require('../../services/ergazomenoi/apasxoliseisOrphanQualityCheckService');
const ApasxoliseisCompanyPolicyRuleModel = require('../../models/apasxoliseisCompanyPolicyRule');
const ApasxoliseisPeriodFrozenSnapshotModel = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const ApasxoliseisPeriodCorrectiveCaseModel = require('../../models/apasxoliseisPeriodCorrectiveCase');
const ApasxoliseisCorrectivePayrollPostingModel = require('../../models/apasxoliseisCorrectivePayrollPosting');
const { fenceEmployeeHistoryReferences } =
    require('../../services/ergazomenoi/employeeHistoryReferenceWriteFenceService');
const { ApasxolhseisModel, ApasxolhseisPeriodFactsModel } = require('../../models/kinhseis');
const {
    getPeriodControl,
    assertNormalPeriod,
    assertReviewReadablePeriod,
    fencePeriodForWrite,
    runWithPeriodWriteFence,
    acquirePeriodCalculationOwnership,
    runWithPeriodCalculationWriteFence,
    fencePeriodCalculationForWrite,
    releasePeriodCalculationOwnership,
    transitionPeriodControl,
    isDateInsideEmploymentPeriod,
    isWeekAllowedForEmploymentPeriod,
    runWithStaleStage1CompletionWriteFence,
    runWithStaleStage2MaterializationWriteFence,
    runWithStaleStage3ResolutionWriteFence,
    runWithStaleOrphanResolutionWriteFence,
    runWithStaleZeroLengthResolutionWriteFence
} = require('../../services/ergazomenoi/apasxoliseisPeriodControlService');
const {
    getPeriodControlIndexState,
    assertPeriodControlIndexesReady
} = require('../../services/ergazomenoi/apasxoliseisPeriodControlIndexGuardService');
const {
    finalizeEmploymentPeriod,
    linkEmploymentPeriodSubmission,
    openCorrectiveCase,
    saveCorrectiveResult,
    closeCorrectiveCase
} = require('../../services/ergazomenoi/apasxoliseisPeriodLifecycleService');
const { normalizeCorrectionCommands } = require('../../services/ergazomenoi/apasxoliseisPeriodCorrectiveService');
const { previewSubmissionRevision, createSubmissionRevision } = require('../../services/ergazomenoi/wtoDailySubmissionRevisionService');
const {
    getPeriodLifecycleIndexState,
    assertPeriodLifecycleIndexesReady
} = require('../../services/ergazomenoi/apasxoliseisPeriodLifecycleIndexGuardService');
const { projectFrozenReview,
    canonicalize } = require('../../services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
const {
    buildWtoDailySubmissionProjection,
    buildWTODayilyAPayload, assertWtoDailyControlPayloadParity
} = require('../../services/ergazomenoi/wtoDailySubmissionProjectionService');
const { getWtoDailySubmissionIndexState,
    assertWtoDailySubmissionIndexesReady } = require('../../services/ergazomenoi/wtoDailySubmissionIndexGuardService');
const { assertWtoDailyFrozenSnapshotVersion, resolveWtoDailyRestIdentity,
    buildWtoDailyPayloadFingerprint } = require('../../services/ergazomenoi/wtoDailyRestIdentityService');
const { buildEmploymentDailyPreliminaryUpdate, buildEmploymentDailyCalculationUpdate,
    buildStage1EffectiveHolidayDailyCalculationUpdate } =
    require('../../services/ergazomenoi/apasxoliseisEmploymentDailyCalculationAdapterService');
const {
    preloadEffectiveHolidayContextProvider
} = require('../../services/ergazomenoi/apasxoliseisEffectiveHolidayContextProviderService');
const { postCorrectivePayroll } = require('../../services/ergazomenoi/apasxoliseisCorrectivePayrollPostingService');
const ApasxoliseisWeeklyHrWorkflowStateModel = require('../../models/apasxoliseisWeeklyHrWorkflowState');
const ApasxoliseisWeeklyHrWorkflowAuditModel = require('../../models/apasxoliseisWeeklyHrWorkflowAudit');
const {
    buildWeeklyHrWorkflowProjection
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowProjectionService');
const { reviewErrorResponse } = require('../../services/ergazomenoi/apasxoliseisReviewErrorPresentationService');
const {
    buildWeeklyHrLifecycleProjection,
    buildFinalizedWeeklyHrLifecyclePresentation,
    withWeeklyAnalysisPresentationStatus,
    stage3FingerprintResolvedDates
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrLifecycleProjectionService');
const { buildWeeklyLifecycleWithStage2State } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrLifecycleStage2StateService'
);
const { resolveWeeklyRepoTransferStage2StateFromPreparedBatch,
    resolveWeeklyRepoTransferDecisionFromPreparedWeek,
    buildWeeklyRepoTransferPreparedLookups } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferPreparedStage2ResolverService');
const {
    getWeeklyHrWorkflowIndexState,
    assertWeeklyHrWorkflowIndexesReady
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowIndexGuardService');
const {
    completeWeeklyHrWorkflowStage1
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage1CompletionService');
const {
    completeWeeklyHrWorkflowStage1Bulk, createStage1BulkPeriodAccessResolver
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage1BulkCompletionService');
const {
    completeWeeklyHrStage1PeriodSlice
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage1PeriodSliceCompletionService');
const { deriveStage1PeriodSlice } = require('../../services/ergazomenoi/apasxoliseisStage1PeriodSliceService');
const {
    completeWeeklyHrWorkflowStage2
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage2CompletionService');
const { buildWeeklyHrStage2BulkPreview, publicWeeklyHrStage2BulkPreview } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrStage2BulkPreviewService');
const { completeWeeklyHrWorkflowStage2Bulk } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage2BulkCompletionService');
const { WeeklyHrStage2BulkStateCache } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrStage2BulkStateCacheService');
const { buildWeeklyHrStage2BulkContextScope } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrStage2BulkContextScopeService');
const { loadWeeklyHrStage2TargetedReadGroups } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrStage2TargetedBatchLoaderService');
const { loadWeeklyHrStage2BulkSearchPresentation } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrStage2BulkSearchGateService');
const { buildWeeklyHrStage2BulkDetails } = require(
    '../../services/ergazomenoi/apasxoliseisWeeklyHrStage2BulkDetailsService');
const { planCanonicalDailyClassification, writeCanonicalDailyClassification } = require(
    '../../services/ergazomenoi/apasxoliseisCanonicalDailyClassificationWriterService');
const stage2BulkStateCache = new WeeklyHrStage2BulkStateCache();
function stage2BulkRequestScope(req, input = {}) {
    return { team: req.session.userTeam, company_kod: req.session.companyInUse,
        ypokatasthma: input.ypokatasthma, period_start: input.period_start,
        period_end: input.period_end, user_id: req.session.userId };
}
function createWeeklyHrStage2BulkResponseStream(req, res) {
    const requested = String(req.get?.('accept') || req.headers?.accept || '')
        .toLowerCase().includes('application/x-ndjson');
    let started = false;
    const write = (event) => {
        if (!started) {
            res.status(200);
            res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('X-Accel-Buffering', 'no');
            if (typeof res.flushHeaders === 'function') res.flushHeaders();
            started = true;
        }
        res.write(`${JSON.stringify(event)}\n`);
        if (typeof res.flush === 'function') res.flush();
    };
    return Object.freeze({ requested, get started() { return started; },
        progress: ({ processed, total }) => write({ type: 'progress',
            processed_in_batch: processed, total_in_batch: total }),
        result: (response) => { write({ type: 'result', ...response }); res.end(); },
        error: (error) => {
            if (!started) return false;
            write({ type: 'error', ...reviewErrorResponse(error, 'STAGE2_BULK_COMPLETION_FAILED') });
            res.end(); return true;
        }
    });
}
const {
    resolveWeeklyHrStage3Day: executeWeeklyHrStage3Day
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage3ResolutionService');
const {
    buildWeeklyHrStage3BulkPreview
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrStage3BulkPreviewService');
const {
    normalizeStage3BulkApplyCommand,
    inspectStage3BulkIdempotency,
    applyWeeklyHrStage3Bulk
} = require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage3BulkApplyService');
const {
    resolveDailyActualWorkFacts: resolveStage3DailyActualWorkFacts
} = require('../../services/ergazomenoi/apasxoliseisDailyActualWorkFactsService');
const {
    saveStage1DailyClassificationsBulk,
    classificationUpdates: buildStage1ClassificationUpdates,
    resolveAuthoritativeHolidayClassification,
    loadAuthoritativeStage1HolidayContext,
    applyCanonicalAbsenceMetrics
} = require('../../services/ergazomenoi/apasxoliseisStage1DailyClassificationBulkService');
const {
    assertHrSelectableLeaveCategory
} = require('../../services/ergazomenoi/apasxoliseisHrLeaveCategoryPolicyService');

const REPO_TRANSFER_APPLY_ERRORS = Object.freeze({
    APPLY_RUNTIME_DISABLED: [503, 'Η εφαρμογή εγκεκριμένων μεταφορών ρεπό δεν είναι ενεργοποιημένη.'],
    APPLY_INDEXES_NOT_READY: [503, 'Η ασφαλής εφαρμογή δεν είναι ακόμη διαθέσιμη στο ενεργό περιβάλλον.'],
    TRANSACTIONS_UNAVAILABLE: [503, 'Η ασφαλής ατομική εφαρμογή δεν υποστηρίζεται από την ενεργή βάση.'],
    APPLY_NOT_AUTHORIZED: [403, 'Δεν έχετε δικαίωμα εφαρμογής εγκεκριμένης πρότασης.'],
    DECISION_NOT_FOUND: [404, 'Η απόφαση δεν βρέθηκε στο ενεργό εταιρικό πλαίσιο.'],
    DECISION_NOT_APPROVED: [409, 'Μόνο εγκεκριμένη απόφαση μπορεί να εφαρμοστεί.'],
    DECISION_ALREADY_APPLIED: [409, 'Η απόφαση έχει ήδη εφαρμοστεί.'],
    REQUEST_ID_CONFLICT: [409, 'Το αναγνωριστικό αιτήματος έχει χρησιμοποιηθεί για διαφορετική εντολή.'],
    STALE_FINGERPRINT: [409, 'Τα δεδομένα της πρότασης έχουν αλλάξει. Δεν εφαρμόστηκε καμία μεταβολή.'],
    SOURCE_STALE: [409, 'Τα δεδομένα της πρότασης έχουν αλλάξει. Δεν εφαρμόστηκε καμία μεταβολή.'],
    TARGET_STALE: [409, 'Τα δεδομένα της πρότασης έχουν αλλάξει. Δεν εφαρμόστηκε καμία μεταβολή.'],
    PAIR_IDENTITY_MISMATCH: [409, 'Τα δεδομένα της πρότασης έχουν αλλάξει. Δεν εφαρμόστηκε καμία μεταβολή.'],
    SCOPE_MISMATCH: [409, 'Τα δεδομένα της πρότασης έχουν αλλάξει. Δεν εφαρμόστηκε καμία μεταβολή.'],
    SOURCE_LOCKED: [409, 'Μία από τις δύο ημέρες είναι κλειδωμένη. Δεν εφαρμόστηκε καμία μεταβολή.'],
    TARGET_LOCKED: [409, 'Μία από τις δύο ημέρες είναι κλειδωμένη. Δεν εφαρμόστηκε καμία μεταβολή.'],
    PERIOD_CONTROL_LOCKED: [409, 'Η περίοδος είναι κλειδωμένη. Η μεταφορά δεν εφαρμόστηκε.'],
    PERIOD_CONTROL_CORRECTIVE_ONLY: [409, 'Η περίοδος επιτρέπει μόνο διορθωτική μισθοδοσία. Η μεταφορά δεν εφαρμόστηκε.'],
    PERIOD_CONTROL_STATE_CONFLICT: [409, 'Η κατάσταση της περιόδου άλλαξε. Η μεταφορά δεν εφαρμόστηκε.'],
    PERIOD_CONTROL_SCOPE_MISMATCH: [409, 'Οι ημέρες της μεταφοράς δεν ανήκουν στην ενεργή περίοδο.']
});

const Models_A = require('../../models/stathera_arxeia');
const Models_B = require('../../models/privileges');
const Models_C = require('../../models/companies');
const Models_D = require('../../models/ergazomenoi');

const { ArgiesModel, PeriodsModel } = Models_A;

const { UserPrivilegesModel } = Models_B;

const { CompaniesModel, PasswordsModel, YpokatasthmataModel } = Models_C;

const {
    ErgazomenoiModel,
    // Ιστορικό προσλήψεων/αλλαγών.
    // Χρησιμοποιείται στον υπολογισμό απασχολήσεων ώστε κάθε ημερομηνία
    // να διαβάζει τους όρους εργασίας που ίσχυαν τότε και όχι μόνο
    // την τρέχουσα εικόνα του εργαζόμενου.
    IstorikoProslhpseonAllagonModel,
    OrariaFromErganhModel,
    OrariaFromCardsModel,
    OrariaApologistikaModel,
    ProdhlomenaOrariaModel,
    ProdhlomenaOrariaDeviationsModel,
    ProdhlomenaOrariaAuditModel,
    ErgazomenoiErganhModel
} = Models_D;

// Έλεγχος αν είμαστε σε παραγωγή (production)
const isProduction = process.env.NODE_ENV === 'production';

const host = process.env.HOST || 'localhost';
const port = process.env.PORT || 5000;

// Έλεγχος και δημιουργία του φακέλου downloads αν δεν υπάρχει
if (isProduction) {
    const downloadPath = '/tmp/downloads';
    if (!fs.existsSync(downloadPath)) {
        fs.mkdirSync(downloadPath, { recursive: true });
        // Δίνουμε πλήρη δικαιώματα (777) στον φάκελο
        fs.chmodSync(downloadPath, 0o777);
    }
}

let team, company, username, _pdfUrlPath;
let orphanResolutionBoundaryTestOverrides = null;

// ============================================================
// Διαφορά σε ώρες (decimal) μεταξύ "HH:MM" - "HH:MM"
// Αν eos < apo → θεωρεί ότι περνάει μεσάνυχτα (+24h)
// ============================================================
function diffHours(apo, eos) {
    if (!apo || !eos) return 0;
    const [ah, am] = apo.split(':').map(Number);
    const [eh, em] = eos.split(':').map(Number);
    if (isNaN(ah) || isNaN(am) || isNaN(eh) || isNaN(em)) return 0;

    let apoMin = ah * 60 + am;
    let eosMin = eh * 60 + em;
    if (eosMin < apoMin) eosMin += 24 * 60; // crosses midnight
    return (eosMin - apoMin) / 60;
}





function durationMinutesSafe(apoOra, eosOra) {
    const apo = timeToMinutesSafe(apoOra);
    const eos = timeToMinutesSafe(eosOra);

    if (apo === null || eos === null) return 0;

    let diff = eos - apo;
    if (diff < 0) diff += 1440;

    return diff;
}

function calculateNightMinutes(apoOra, eosOra) {
    const apo = timeToMinutesSafe(apoOra);
    const eos = timeToMinutesSafe(eosOra);

    if (apo === null || eos === null) return 0;

    let start = apo;
    let end = eos;

    if (end <= start) {
        end += 1440;
    }

    let totalNightMinutes = 0;

    for (let minute = start; minute < end; minute++) {
        const currentMinute = minute % 1440;

        const isNight = currentMinute >= 22 * 60 || currentMinute < 6 * 60;

        if (isNight) {
            totalNightMinutes++;
        }
    }

    return totalNightMinutes;
}

function checkEarlyOrLateCard(context, pairNo) {
    const { rec, evelikthProselefshMinutes } = context;

    const apoField = `apo_ora_0${pairNo}`;
    const eosField = `eos_ora_0${pairNo}`;
    const cardApoField = `cards_apo_ora_0${pairNo}`;
    const apoApologField = `apo_ora_0${pairNo}_apologistika`;
    const eosApologField = `eos_ora_0${pairNo}_apologistika`;

    const decision = resolveApologistikoArrivalDecision({
        declaredStart: rec[apoField], actualArrival: rec[cardApoField],
        flexibleArrivalMinutes: evelikthProselefshMinutes
    });

    if (decision.resolved && decision.requiresBook) {
        const anchored = buildDurationAnchoredInterval({ row: rec, actualArrival: rec[cardApoField] });
        if (!anchored) return {};

        return {
            apologistiko_biblio: true,
            apo_ora_01_apologistika: anchored.start,
            eos_ora_01_apologistika: anchored.end,
            apo_ora_02_apologistika: '', eos_ora_02_apologistika: '',
            apo_ora_03_apologistika: '', eos_ora_03_apologistika: ''
        };
    }

    return {};
}



function getRawDeclaredIntervals(rec) {
    return [
        {
            index: 1,
            apo: rec.apo_ora_01,
            eos: rec.eos_ora_01
        },
        {
            index: 2,
            apo: rec.apo_ora_02,
            eos: rec.eos_ora_02
        },
        {
            index: 3,
            apo: rec.apo_ora_03,
            eos: rec.eos_ora_03
        }
    ]
        .map((interval) => {
            const expanded = expandIntervalFromTimes(interval.apo, interval.eos);

            if (!expanded) return null;

            return {
                ...interval,
                start: expanded.start,
                end: expanded.end
            };
        })
        .filter(Boolean);
}

function checkBrokenProgramVsBrokenCards(context) {
    const { rec, evelikthProselefshMinutes } = context;

    const declaredIntervals = getRawDeclaredIntervals(rec);
    const cardIntervals = getRawCardIntervals(rec);

    if (declaredIntervals.length <= 1 || cardIntervals.length <= 1) return {};

    const cardIntervalsByIndex = new Map(cardIntervals.map((interval) => [interval.index, interval]));
    const matchedIntervals = [];

    for (const declaredInterval of declaredIntervals) {
        const cardInterval = cardIntervalsByIndex.get(declaredInterval.index);

        if (!cardInterval) continue;

        matchedIntervals.push({
            declaredInterval,
            cardInterval
        });
    }

    if (matchedIntervals.length <= 1) return {};

    const hasDeviation = matchedIntervals.some(({ declaredInterval, cardInterval }) =>
        resolveApologistikoArrivalDecision({ declaredStart: declaredInterval.apo,
            actualArrival: cardInterval.apo,
            flexibleArrivalMinutes: evelikthProselefshMinutes }).requiresBook);

    if (!hasDeviation) return {};

    const preservedSplitProjection = buildValidSplitProgramCardProjection(rec, {
        flexibleArrivalMinutes: evelikthProselefshMinutes
    });
    if (preservedSplitProjection) return preservedSplitProjection;

    const firstArrival = matchedIntervals[0].cardInterval.apo;
    const anchored = buildDurationAnchoredInterval({ row: rec, actualArrival: firstArrival });
    if (!anchored) return {};
    return {
        apologistiko_biblio: true,
        apo_ora_01_apologistika: anchored.start,
        eos_ora_01_apologistika: anchored.end,
        apo_ora_02_apologistika: '',
        eos_ora_02_apologistika: '',
        apo_ora_03_apologistika: '',
        eos_ora_03_apologistika: ''
    };
}

function checkContinuousVsBrokenCards(context) {
    const { rec } = context;

    const programIsContinuous =
        hasTime(rec.apo_ora_01) &&
        hasTime(rec.eos_ora_01) &&
        !hasTime(rec.apo_ora_02) &&
        !hasTime(rec.eos_ora_02) &&
        !hasTime(rec.apo_ora_03) &&
        !hasTime(rec.eos_ora_03);

    const cardsAreBroken =
        hasTime(rec.cards_apo_ora_01) &&
        hasTime(rec.cards_eos_ora_01) &&
        hasTime(rec.cards_apo_ora_02) &&
        hasTime(rec.cards_eos_ora_02);

    if (!programIsContinuous || !cardsAreBroken) return {};

    const totalProgramMinutes = Math.round((Number(rec.ores_ergasias) || 0) * 60);

    const card1Minutes = durationMinutesSafe(rec.cards_apo_ora_01, rec.cards_eos_ora_01);
    const card2Minutes = durationMinutesSafe(rec.cards_apo_ora_02, rec.cards_eos_ora_02);

    const hasThirdCard = hasTime(rec.cards_apo_ora_03) && hasTime(rec.cards_eos_ora_03);

    const update = {
        apologistiko_biblio: true,
        apo_ora_01_apologistika: rec.cards_apo_ora_01 || '',
        eos_ora_01_apologistika: rec.cards_eos_ora_01 || '',
        apo_ora_02_apologistika: rec.cards_apo_ora_02 || ''
    };

    if (!hasThirdCard) {
        const remainingMinutes = totalProgramMinutes - card1Minutes;
        const card2Start = timeToMinutesSafe(rec.cards_apo_ora_02);

        update.eos_ora_02_apologistika =
            card2Start === null ? '' : minutesToTimeSafe(card2Start + remainingMinutes);

        update.apo_ora_03_apologistika = '';
        update.eos_ora_03_apologistika = '';

        return update;
    }

    update.eos_ora_02_apologistika = rec.cards_eos_ora_02 || '';
    update.apo_ora_03_apologistika = rec.cards_apo_ora_03 || '';

    const remainingMinutes = totalProgramMinutes - (card1Minutes + card2Minutes);
    const card3Start = timeToMinutesSafe(rec.cards_apo_ora_03);

    update.eos_ora_03_apologistika =
        card3Start === null ? '' : minutesToTimeSafe(card3Start + remainingMinutes);

    return update;
}

function checkBrokenProgramVsContinuousCards(context) {
    const { rec } = context;

    const programIsBroken =
        hasTime(rec.apo_ora_01) &&
        hasTime(rec.eos_ora_01) &&
        hasTime(rec.apo_ora_02) &&
        hasTime(rec.eos_ora_02);

    const cardsAreContinuous =
        hasTime(rec.cards_apo_ora_01) &&
        hasTime(rec.cards_eos_ora_01) &&
        !hasTime(rec.cards_apo_ora_02) &&
        !hasTime(rec.cards_eos_ora_02) &&
        !hasTime(rec.cards_apo_ora_03) &&
        !hasTime(rec.cards_eos_ora_03);

    if (!programIsBroken || !cardsAreContinuous) return {};

    const totalProgramMinutes = getDailyDeclaredMinutes(rec);
    const card1Start = timeToMinutesSafe(rec.cards_apo_ora_01);

    if (card1Start === null || totalProgramMinutes <= 0) return {};

    return {
        apologistiko_biblio: true,
        apo_ora_01_apologistika: rec.cards_apo_ora_01 || '',
        eos_ora_01_apologistika: minutesToTimeSafe(card1Start + totalProgramMinutes),
        apo_ora_02_apologistika: '',
        eos_ora_02_apologistika: '',
        apo_ora_03_apologistika: '',
        eos_ora_03_apologistika: ''
    };
}

function getEmployeeDailyAverageMinutes(ergazomenos) {
    if (!ergazomenos) return 8 * 60;

    const raw =
        ergazomenos.mo_oron_hmerhsias_ergasias ??
        ergazomenos.m_o_hmerhsias_ergasias ??
        ergazomenos.mesos_oros_hmerhsias_ergasias ??
        ergazomenos.ores_ergasias ??
        8;

    if (typeof raw === 'string') {
        const trimmed = raw.trim();

        if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
            const [hh, mm] = trimmed.split(':').map(Number);
            return hh * 60 + mm;
        }

        const normalized = trimmed.replace(',', '.');
        const numeric = Number(normalized);

        if (!Number.isNaN(numeric) && numeric > 0) {
            return Math.round(numeric * 60);
        }
    }

    const numeric = Number(raw);

    if (!Number.isNaN(numeric) && numeric > 0) {
        return Math.round(numeric * 60);
    }

    return 8 * 60;
}

function hasDeclaredSchedule(rec) {
    return (
        hasTime(rec.apo_ora_01) ||
        hasTime(rec.eos_ora_01) ||
        hasTime(rec.apo_ora_02) ||
        hasTime(rec.eos_ora_02) ||
        hasTime(rec.apo_ora_03) ||
        hasTime(rec.eos_ora_03)
    );
}

function hasCardPairAny(rec, pairNo) {
    const p = String(pairNo).padStart(2, '0');

    return hasTime(rec[`cards_apo_ora_${p}`]) || hasTime(rec[`cards_eos_ora_${p}`]);
}

function absoluteMinuteAfter(referenceMinute, timeValue) {
    const minute = timeToMinutesSafe(timeValue);

    if (minute === null) return null;

    let absoluteMinute = minute;

    while (absoluteMinute <= referenceMinute) {
        absoluteMinute += 1440;
    }

    return absoluteMinute;
}

function checkNoDeclaredScheduleCards(context) {
    const { rec, ergazomenos } = context;

    if (hasDeclaredSchedule(rec)) return {};

    const hasPair1 = hasCardPairAny(rec, 1);
    const hasPair2 = hasCardPairAny(rec, 2);
    const hasPair3 = hasCardPairAny(rec, 3);

    if (!hasPair1 || hasPair3) return {};

    const dailyAverageMinutes = getEmployeeDailyAverageMinutes(ergazomenos);

    if (dailyAverageMinutes <= 0) return {};

    const update = {
        apologistiko_biblio: true,
        apo_ora_01_apologistika: '',
        eos_ora_01_apologistika: '',
        apo_ora_02_apologistika: '',
        eos_ora_02_apologistika: '',
        apo_ora_03_apologistika: '',
        eos_ora_03_apologistika: ''
    };

    const card1Start = timeToMinutesSafe(rec.cards_apo_ora_01);
    const card1End = timeToMinutesSafe(rec.cards_eos_ora_01);

    // A1: υπάρχει μόνο 1ο ζεύγος καρτών.
    if (!hasPair2) {
        if (card1Start !== null) {
            update.apo_ora_01_apologistika = minutesToTimeSafe(card1Start);
            update.eos_ora_01_apologistika = minutesToTimeSafe(card1Start + dailyAverageMinutes);
            return update;
        }

        if (card1End !== null) {
            update.apo_ora_01_apologistika = minutesToTimeSafe(card1End - dailyAverageMinutes);
            update.eos_ora_01_apologistika = minutesToTimeSafe(card1End);
            return update;
        }

        return {};
    }

    // B1: υπάρχουν 1ο και 2ο ζεύγος καρτών, χωρίς 3ο.
    // Η λογική αυτή εφαρμόζεται μόνο όταν το 1ο ζεύγος είναι πλήρες.
    if (card1Start === null || card1End === null) {
        return {};
    }

    let card1EndAbs = card1End;

    if (card1EndAbs <= card1Start) {
        card1EndAbs += 1440;
    }

    const firstPairMinutes = Math.max(0, card1EndAbs - card1Start);
    const remainingMinutes = Math.max(0, dailyAverageMinutes - firstPairMinutes);

    update.apo_ora_01_apologistika = minutesToTimeSafe(card1Start);
    update.eos_ora_01_apologistika = minutesToTimeSafe(card1EndAbs);

    if (remainingMinutes <= 0) {
        return update;
    }

    const card2Start = timeToMinutesSafe(rec.cards_apo_ora_02);
    const card2EndRaw = timeToMinutesSafe(rec.cards_eos_ora_02);

    // B1α: αν υπάρχει έναρξη στο 2ο ζεύγος, κρατάμε την έναρξη και συμπληρώνουμε το υπόλοιπο.
    if (card2Start !== null) {
        let card2StartAbs = card2Start;

        while (card2StartAbs <= card1EndAbs) {
            card2StartAbs += 1440;
        }

        update.apo_ora_02_apologistika = minutesToTimeSafe(card2StartAbs);
        update.eos_ora_02_apologistika = minutesToTimeSafe(card2StartAbs + remainingMinutes);

        return update;
    }

    // B1β: αν υπάρχει μόνο αποχώρηση στο 2ο ζεύγος, γυρίζουμε προς τα πίσω.
    if (card2EndRaw !== null) {
        const card2EndAbs = absoluteMinuteAfter(card1EndAbs, rec.cards_eos_ora_02);

        if (card2EndAbs === null) return update;

        let card2StartAbs = card2EndAbs - remainingMinutes;
        let finalCard2EndAbs = card2EndAbs;

        // Αν το κενό μεταξύ 1ου τέλους και 2ης έναρξης δεν είναι > 3h,
        // πιέζουμε την 2η έναρξη στο 1ο τέλος + 3h και ξαναϋπολογίζουμε τη 2η λήξη.
        if (card2StartAbs - card1EndAbs <= 3 * 60) {
            card2StartAbs = card1EndAbs + 3 * 60;
            finalCard2EndAbs = card2StartAbs + remainingMinutes;
        }

        update.apo_ora_02_apologistika = minutesToTimeSafe(card2StartAbs);
        update.eos_ora_02_apologistika = minutesToTimeSafe(finalCard2EndAbs);

        return update;
    }

    return update;
}

function checkNightHours(context) {
    const { rec, ergazomenos } = context;

    let totalNightMinutes = 0;

    for (const interval of getPayrollCalculationIntervals(rec, ergazomenos)) {
        for (let minute = interval.start; minute < interval.end; minute++) {
            if (isMinuteNight(minute)) {
                totalNightMinutes++;
            }
        }
    }

    return {
        ores_nyxtas_apologistika: +(totalNightMinutes / 60).toFixed(2)
    };
}







function calculateSundayHolidayMinutesForInterval(baseDate, apoOra, eosOra, argiesDateSet) {
    const apo = timeToMinutesSafe(apoOra);
    const eos = timeToMinutesSafe(eosOra);

    if (apo === null || eos === null) return 0;

    let start = apo;
    let end = eos;

    // Αν περνάει μεσάνυχτα
    if (end <= start) {
        end += 1440;
    }

    let totalMinutes = 0;

    // Κομμάτι 1: τρέχουσα ημερομηνία, από start μέχρι max 24:00
    const firstDayMinutes = Math.max(0, Math.min(end, 1440) - start);
    if (firstDayMinutes > 0 && isSundayOrHoliday(baseDate, argiesDateSet)) {
        totalMinutes += firstDayMinutes;
    }

    // Κομμάτι 2: επόμενη ημερομηνία, από 00:00 μέχρι end αν end > 24:00
    const secondDayMinutes = Math.max(0, end - 1440);
    if (secondDayMinutes > 0) {
        const nextDate = addDaysUtc(baseDate, 1);
        if (isSundayOrHoliday(nextDate, argiesDateSet)) {
            totalMinutes += secondDayMinutes;
        }
    }

    return totalMinutes;
}

function calculateSundayHolidayMinutesForRange(baseDate, start, end, argiesDateSet) {
    let totalMinutes = 0;

    for (let minute = start; minute < end; minute++) {
        if (isMinuteSundayOrHoliday(baseDate, minute, argiesDateSet)) {
            totalMinutes++;
        }
    }

    return totalMinutes;
}

function checkSundayHolidayHours(context) {
    const { rec, ergazomenos, argiesDateSet } = context;

    const isCurrentDateSunday = new Date(rec.hmeromhnia).getUTCDay() === 0;

    let cardHolidayMinutes = 0;

    for (const interval of getPayrollCalculationIntervals(rec, ergazomenos)) {
        cardHolidayMinutes += calculateSundayHolidayMinutesForRange(
            rec.hmeromhnia,
            interval.start,
            interval.end,
            argiesDateSet
        );
    }

    if (rec?.orphan_card_resolution?.status === 'HR_APPROVED' ||
        rec?.zero_length_card_resolution?.status === 'HR_APPROVED' ||
        isApprovedHrDailyActualWorkResolution(rec)) {
        cardHolidayMinutes = Math.min(
            cardHolidayMinutes,
            getPayrollDailyWorkMinutes(rec, ergazomenos)
        );
    }

    const hasDeclaredSchedule =
        hasTime(rec.apo_ora_01) ||
        hasTime(rec.eos_ora_01) ||
        hasTime(rec.apo_ora_02) ||
        hasTime(rec.eos_ora_02) ||
        hasTime(rec.apo_ora_03) ||
        hasTime(rec.eos_ora_03);

    const holidayHours = +(cardHolidayMinutes / 60).toFixed(2);

    return {
        ores_argion_prosayxhsh_apologistika: hasDeclaredSchedule ? holidayHours : 0,
        ores_argion_ergasia_apologistika: hasDeclaredSchedule ? 0 : holidayHours,
        kyriakes_apologistika: isCurrentDateSunday
    };
}

function checkRepoAdeiaAstheneiaApologistika(context) {
    const { rec, ergazomenos } = context;

    const declaredHours = Number(rec.ores_ergasias || 0);
    const cardsHours = Number(rec.cards_ores_ergasias || 0);

    const update = { astheneia_apologistika: false };

    if (isApprovedHrDailyActualWorkResolution(rec)) {
        return {
            repo_apologistika: false,
            adeia_apologistika: false,
            kathgoria_adeias_apologistika:
                rec.ektakth_oroadeia_apologistika === true
                    ? String(rec.kathgoria_adeias_apologistika || '').trim() : '',
            astheneia_apologistika: false,
            apousia_apologistika: false,
            kathgoria_ergasias_apologistika: 'ΕΡΓ'
        };
    }

    if (rec?.orphan_card_resolution?.status === 'HR_APPROVED' ||
        rec?.zero_length_card_resolution?.status === 'HR_APPROVED') {
        return {
            repo_apologistika: false,
            adeia_apologistika: false,
            kathgoria_adeias_apologistika: '',
            astheneia_apologistika: false,
            apousia_apologistika: false,
            kathgoria_ergasias_apologistika: 'ΕΡΓ'
        };
    }

    const hasAuthoritativeLeave = rec.adeia === true ||
        String(rec.kathgoria_adeias || '').trim() !== '' ||
        rec.hr_declared_leave === true;
    if (hasAuthoritativeLeave) {
        update.repo_apologistika = false;
        update.adeia_apologistika = true;
        update.kathgoria_adeias_apologistika = String(rec.kathgoria_adeias || '').trim();
        return update;
    }

    if (rec.astheneia === true) {
        update.repo_apologistika = false;
        update.adeia_apologistika = false;
        update.kathgoria_adeias_apologistika = '';
        update.astheneia_apologistika = true;
        return update;
    }

    if (rec.argia === true || rec.argia_apologistika === true) {
        update.repo_apologistika = false;
        update.adeia_apologistika = false;
        update.kathgoria_adeias_apologistika = '';
        return update;
    }

    // ΡΕΠΟ / ΜΗ ΕΡΓΑΣΙΑ και δεν υπάρχουν κάρτες
    if ((rec.repo === true || declaredHours === 0) && cardsHours === 0) {
        const semantic = resolveNoWorkDaySemanticFromWorkTerms(ergazomenos);
        if (semantic.status !== 'RESOLVED') {
            return {
                ...update,
                repo_apologistika: false,
                kathgoria_ergasias_apologistika: '',
                adeia_apologistika: false,
                kathgoria_adeias_apologistika: '',
                apousia_apologistika: false
            };
        }
        return {
            ...update,
            ...planCanonicalDailyClassification({
                row: rec,
                classification: semantic.classification
            })
        };
    }

    // Έχει προδηλωμένη εργασία αλλά δεν υπάρχουν κάρτες
    if (declaredHours !== 0 && cardsHours === 0) {
        update.repo_apologistika = false;
        update.adeia_apologistika = false;
        update.kathgoria_adeias_apologistika = 'POSSIBLE_LEAVE';
        return update;
    }

    // Κανονικά είχε κάρτες
    update.repo_apologistika = false;
    update.adeia_apologistika = false;
    update.kathgoria_adeias_apologistika = '';

    return update;
}

function canReviewEdit(req) {
    return isCriticalEmploymentDecisionRoleAllowed(req.session?.userRole);
}

function assertReviewDecisionMutualExclusion(row = {}) {
    const selected = [
        ['ΡΕΠΟ', row.repo_apologistika === true],
        ['ΑΔΕΙΑ', row.adeia_apologistika === true],
        ['ΑΣΘΕΝΕΙΑ', row.astheneia_apologistika === true],
        ['ΑΠΟΥΣΙΑ', row.apousia_apologistika === true]
    ].filter(([, enabled]) => enabled).map(([label]) => label);
    if (selected.length > 1) {
        throw weeklyHrApiError('INCOMPATIBLE_DAILY_REVIEW_DECISIONS', 400,
            `Η ημέρα δεν μπορεί να χαρακτηριστεί ταυτόχρονα ως ${selected.join(', ')}.`);
    }
}

async function activeEmploymentReviewPeriodDates(req, session = null) {
    const query = PeriodsModel.findOne({
        xrhsh: req.session.yearInUse,
        kodikos: req.session.periodInUse
    }).select('apo eos');
    const period = await (session ? query.session(session) : query).lean();
    if (!period?.apo || !period?.eos) {
        throw weeklyHrApiError('INVALID_PERIOD_SCOPE', 400, 'Δεν βρέθηκε η ενεργή περίοδος.');
    }
    return { period_start: period.apo, period_end: period.eos };
}

async function activeEmploymentReviewPeriodScope(req, branchOverride = '', session = null) {
    const dates = await activeEmploymentReviewPeriodDates(req, session);
    const branch = String(branchOverride || req.body?.ypokatasthma || req.query?.ypokatasthma || '').trim();
    if (!branch || branch.toUpperCase() === 'ALL' || branch.includes(',')) {
        const error = new Error('Δεν ήταν δυνατό να προσδιοριστεί η περίοδος και το παράρτημα.');
        error.code = 'INVALID_PERIOD_SCOPE'; error.statusCode = 400; throw error;
    }
    const normalizedBranch = branch.padStart(4, '0');
    const branchQuery = YpokatasthmataModel.findOne({
        team: req.session.userTeam,
        companykod_object: String(req.session.companyInUse || ''),
        kodikos: normalizedBranch
    }).select('_id');
    const branchRecord = await (session ? branchQuery.session(session) : branchQuery).lean();
    if (!branchRecord) {
        const error = new Error('Το παράρτημα δεν ανήκει στην ενεργή εταιρεία.');
        error.code = 'PERIOD_CONTROL_SCOPE_FORBIDDEN'; error.statusCode = 403; throw error;
    }
    return {
        team: req.session.userTeam,
        company_kod: String(req.session.companyInUse || ''),
        ypokatasthma: normalizedBranch,
        period_start: dates.period_start,
        period_end: dates.period_end
    };
}

async function assertActiveEmploymentReviewPeriodNormal(req, branchOverride = '', expectedToken = null, requiredRange = null) {
    const scope = await activeEmploymentReviewPeriodScope(req, branchOverride);
    if (requiredRange) {
        const weeklyContext = requiredRange.kind === 'WEEKLY_CONTEXT';
        const insideScope = weeklyContext
            ? isWeekAllowedForEmploymentPeriod({
                period_start: scope.period_start,
                period_end: scope.period_end,
                week_start: requiredRange.start,
                week_end: requiredRange.end
            })
            : isDateInsideEmploymentPeriod({
                period_start: scope.period_start,
                period_end: scope.period_end,
                date: requiredRange.start
            }) && isDateInsideEmploymentPeriod({
                period_start: scope.period_start,
                period_end: scope.period_end,
                date: requiredRange.end || requiredRange.start
            });
        if (!insideScope) {
            const error = new Error('Η ενέργεια δεν ανήκει στην ενεργή περίοδο.');
            error.code = 'PERIOD_CONTROL_SCOPE_MISMATCH'; error.statusCode = 409; throw error;
        }
    }
    return { scope, ...(await assertNormalPeriod({ scope, expectedToken })) };
}

async function assertActiveEmploymentReviewCardEvidenceResolutionPeriod(
    req, branchOverride, date, resolutionLabel = 'στοιχείων κάρτας',
    unavailableCode = 'PERIOD_CONTROL_CARD_EVIDENCE_RESOLUTION_NOT_ALLOWED'
) {
    const scope = await activeEmploymentReviewPeriodScope(req, branchOverride);
    const periodAccess = await assertReviewReadablePeriod({ scope });
    if (!isDateInsideEmploymentPeriod({
        period_start: scope.period_start, period_end: scope.period_end, date
    })) {
        const error = new Error(`Η επίλυση ${resolutionLabel} δεν ανήκει στην ενεργή περίοδο.`);
        error.code = 'PERIOD_CONTROL_SCOPE_MISMATCH'; error.statusCode = 409; throw error;
    }
    const mode = periodAccess.state?.effective_mode;
    if (!['NORMAL', 'HISTORICAL_RECONSTRUCTED',
        'HISTORICAL_RECONSTRUCTION_STALE'].includes(mode)) {
        const error = new Error(`Η περίοδος δεν επιτρέπει επίλυση ${resolutionLabel}.`);
        error.code = unavailableCode;
        error.statusCode = 409; throw error;
    }
    return { scope, ...periodAccess };
}

function assertActiveEmploymentReviewOrphanResolutionPeriod(req, branchOverride, date) {
    return assertActiveEmploymentReviewCardEvidenceResolutionPeriod(
        req, branchOverride, date, 'ορφανού χτυπήματος',
        'PERIOD_CONTROL_ORPHAN_RESOLUTION_NOT_ALLOWED'
    );
}

async function timeReviewRead(req, name, read) {
    const started = performance.now();
    try { return await read(); }
    finally {
        if (process.env.NODE_ENV !== 'production') {
            req.__reviewReadSpans ||= {};
            req.__reviewReadSpans[name] = (req.__reviewReadSpans[name] || 0) + performance.now() - started;
            req.__reviewReadCounts ||= {};
            req.__reviewReadCounts[name] = (req.__reviewReadCounts[name] || 0) + 1;
        }
    }
}

// Execute the unchanged full period-control read in the same authenticated request.
async function combinedReviewPeriodControl(req) {
    let payload;
    await erganhController.getEmploymentReviewPeriodControl(req, {
        status() { return this; },
        json(value) { payload = value; return value; }
    });
    return payload;
}

function beginReviewReadDiagnostics(req, res) {
    if (process.env.NODE_ENV === 'production' || typeof res.setHeader !== 'function') return;
    const started = performance.now();
    const json = res.json;
    res.json = function (payload) {
        const stats = req.__employmentReviewPeriodReadCache?.stats();
        res.setHeader('Server-Timing', [
            `review_read;dur=${(performance.now() - started).toFixed(1)}`,
            `period_control;dur=${(req.__employmentReviewPeriodReadMs || 0).toFixed(1)}`,
            `request_context;desc="${stats ? (stats.enabled ? 'enabled' : 'disabled_memory') :
                process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED === 'false' ? 'disabled_request' : 'not_created'}"`,
            `period_ram_hits;desc="${req.__periodReadCounters?.hits || 0}"`,
            `period_ram_misses;desc="${req.__periodReadCounters?.misses || 0}"`,
            `period_ram_coalesced;desc="${req.__periodReadCounters?.coalesced || 0}"`,
            `request_ram_hits;desc="${stats?.hits || 0}"`,
            `request_ram_misses;desc="${stats?.misses || 0}"`,
            `request_ram_coalesced;desc="${stats?.coalesced || 0}"`,
            ...Object.entries(req.__reviewReadSpans || {}).map(([name, duration]) => `${name};dur=${duration.toFixed(1)};desc="calls=${req.__reviewReadCounts?.[name] || 0}; nested or parallel span"`)
        ].join(', '));
        return json.call(this, payload);
    };
}

// Only these GET presentations share a first read within the same request.
// Mutation and transaction paths always call the original resolver independently.
async function readPresentationPeriodRecord(req, { scope }) {
    const load = () => require('../../models/apasxoliseisPeriodControl').findOne(scope).lean();
    const { BoundedMemoryCache } = require('../../utils/boundedMemoryCache');
    const cache = req.__employmentReviewPeriodReadCache ||
        (req.__employmentReviewPeriodReadCache = new BoundedMemoryCache({ enabled: true }));
    const key = JSON.stringify(['period_record', req.session.userId, req.session.userRole,
        req.session.userStatus, scope.team, String(scope.company_kod), scope.ypokatasthma,
        dateKeyUtc(scope.period_start), dateKeyUtc(scope.period_end)]);
    const packed = await cache.getOrLoad(key, async () => mongoose.mongo.BSON.serialize({ record: await load() }));
    return mongoose.mongo.BSON.deserialize(packed).record;
}

async function readPresentationPeriodControl(req, options) {
    if (req.method !== 'GET' || ![
        '/api/prodhlomena-oraria/review',
        '/api/prodhlomena-oraria/review/period-control/current'
    ].includes(req.path) || process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED === 'false') {
        return getPeriodControl(options);
    }
    const { BoundedMemoryCache } = require('../../utils/boundedMemoryCache');
    const cache = req.__employmentReviewPeriodReadCache ||
        (req.__employmentReviewPeriodReadCache = new BoundedMemoryCache({ enabled: true }));
    const key = JSON.stringify([req.session.userId, req.session.userRole,
        req.session.userStatus, options.scope.team, String(options.scope.company_kod),
        options.scope.ypokatasthma, dateKeyUtc(options.scope.period_start),
        dateKeyUtc(options.scope.period_end)]);
    const before = cache.stats();
    const result = cache.getOrLoad(key, async () => {
        const started = performance.now();
        try { const state = await getPeriodControl({ ...options,
            recordResolver: options.recordResolver || (options.periodControlModel ? null : input => readPresentationPeriodRecord(req, input)),
            historicalFingerprintResolver: options.historicalFingerprintResolver || (input =>
                timeReviewRead(req, 'period_fingerprints', () =>
                    require('../../services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService')
                        .calculateHistoricalFingerprints({ ...input, requestReadCache: cache,
                            measureRead: (name, work) => timeReviewRead(req, name, work) }))) });
            return mongoose.mongo.BSON.serialize({ state }); }
        finally { req.__employmentReviewPeriodReadMs = (req.__employmentReviewPeriodReadMs || 0) + performance.now() - started; }
    });
    const after = cache.stats();
    req.__periodReadCounters ||= { hits: 0, misses: 0, coalesced: 0 };
    for (const name of ['hits', 'misses', 'coalesced']) {
        req.__periodReadCounters[name] += after[name] - before[name];
    }
    return result.then(packed => mongoose.mongo.BSON.deserialize(packed).state);
}

// Only live, unfiltered boundary contexts with the exact same scope are shared.
// BSON preserves ObjectId/Date values through the bounded cache's value cloning.
async function readPresentationBoundaryContext(req, options) {
    const load = () => loadWtoDailyDeferredBoundaryContext(options);
    if (req.method !== 'GET' || ![
        '/api/prodhlomena-oraria/review',
        '/api/prodhlomena-oraria/review/period-control/current'
    ].includes(req.path) || options.frozenSnapshot || options.models || options.assessor ||
        process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED === 'false') return load();
    const { BoundedMemoryCache } = require('../../utils/boundedMemoryCache');
    const snapshotCodec = require('../../utils/requestReadSnapshotCodec');
    const cache = req.__employmentReviewPeriodReadCache ||
        (req.__employmentReviewPeriodReadCache = new BoundedMemoryCache({ enabled: true }));
    // Keep full timestamps: a midnight period end and an end-of-day query differ.
    const key = JSON.stringify(['boundary', req.session.userId, req.session.userRole,
        req.session.userStatus, options.scope.team, String(options.scope.company_kod),
        options.scope.ypokatasthma, new Date(options.scope.period_start).toISOString(),
        new Date(options.scope.period_end).toISOString(), Boolean(options.batchReads)]);
    const packed = await cache.getOrLoad(key, async () =>
        snapshotCodec.serialize({ context: await loadWtoDailyDeferredBoundaryContext({
            ...options, batchReads: true, requestReadCache: cache,
            measureRead: (name, work) => timeReviewRead(req,
                `${options.batchReads ? 'review' : 'current'}_${name}`, work) }) }));
    return snapshotCodec.deserialize(packed).context;
}

async function assertActiveEmploymentReviewPeriodReadable(req, branchOverride = '', requiredRange = null) {
    const scope = await activeEmploymentReviewPeriodScope(req, branchOverride);
    const periodAccess = await assertReviewReadablePeriod({ scope,
        stateResolver: options => readPresentationPeriodControl(req, options) });
    if (requiredRange) {
        const insideScope = isWeekAllowedForEmploymentPeriod({
            period_start: scope.period_start,
            period_end: scope.period_end,
            week_start: requiredRange.start,
            week_end: requiredRange.end,
            period_control: periodAccess.state,
            historical_as_of: resolveWeeklyRepoPreviewAsOfDate({
                sessionAppDate: req.session.appDate,
                periodEnd: scope.period_end,
                periodControl: periodAccess.state
            }),
            authoritative_row_dates: requiredRange.authoritativeRowDates,
            required_authoritative_dates: requiredRange.requiredAuthoritativeDates,
            allow_stale_completed_context: true
        });
        if (!insideScope) {
            const error = new Error('Η ανάγνωση δεν ανήκει στην ενεργή περίοδο.');
            error.code = 'PERIOD_CONTROL_SCOPE_MISMATCH';
            error.statusCode = 409;
            throw error;
        }
    }
    return { scope, ...periodAccess };
}

async function assertActiveEmploymentReviewPeriodPresentationReadable(
    req, branchOverride = '', requiredRange = null
) {
    const scope = await activeEmploymentReviewPeriodScope(req, branchOverride);
    const state = await getPeriodControl({ scope });
    const lockedWithAuthoritativeResult = state.effective_mode === 'LOCKED' &&
        state.has_authoritative_calculation_result === true;
    if (!lockedWithAuthoritativeResult && !['NORMAL', 'HISTORICAL_RECONSTRUCTED',
        'HISTORICAL_RECONSTRUCTION_STALE', 'FINALIZED'].includes(state.effective_mode)) {
        const error = new Error(
            'Απαιτείται ρητή ανακατασκευή πριν από την ανάγνωση του εβδομαδιαίου ελέγχου.'
        );
        error.code = 'PERIOD_CONTROL_REVIEW_NOT_AVAILABLE';
        error.statusCode = 409;
        throw error;
    }
    if (requiredRange) {
        const requestedPresentationStart = dateKeyUtc(requiredRange.periodStart);
        const requestedPresentationEnd = dateKeyUtc(requiredRange.periodEnd);
        const activePeriodStart = dateKeyUtc(scope.period_start);
        const activePeriodEnd = dateKeyUtc(scope.period_end);
        const presentationSliceInsideActivePeriod = Boolean(
            requestedPresentationStart && requestedPresentationEnd &&
            requestedPresentationStart <= requestedPresentationEnd &&
            requestedPresentationStart >= activePeriodStart &&
            requestedPresentationEnd <= activePeriodEnd
        );
        const insideScope = isWeekAllowedForEmploymentPeriod({
            period_start: scope.period_start,
            period_end: scope.period_end,
            week_start: requiredRange.start,
            week_end: requiredRange.end,
            period_control: state,
            historical_as_of: resolveWeeklyRepoPreviewAsOfDate({
                sessionAppDate: req.session.appDate,
                periodEnd: scope.period_end,
                periodControl: state
            }),
            authoritative_row_dates: requiredRange.authoritativeRowDates,
            required_authoritative_dates: requiredRange.requiredAuthoritativeDates,
            allow_stale_completed_context: true,
            allow_presentation_boundary_slice: presentationSliceInsideActivePeriod
        });
        if (!insideScope) {
            const error = new Error('Η ανάγνωση δεν ανήκει στην ενεργή περίοδο.');
            error.code = 'PERIOD_CONTROL_SCOPE_MISMATCH';
            error.statusCode = 409;
            throw error;
        }
    }
    return { scope, state };
}

async function loadEmploymentPeriodFrozenSnapshotInput(req, scope, dbSession = null) {
    const range = { $gte: asDateOnlyUtc(scope.period_start), $lte: asDateOnlyUtc(scope.period_end, true) };
    const weeklyRange = { $gte: startOfWeekMondayUtc(scope.period_start),
        $lte: endOfWeekSundayUtc(scope.period_end) };
    const base = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma };
    const loads = [
        () => ProdhlomenaOrariaModel.find({ ...base, hmeromhnia: mongoose.trusted(range) }).sort({ kodikos: 1, hmeromhnia: 1 }).session(dbSession).lean(),
        () => ProdhlomenaOrariaModel.find({ ...base, hmeromhnia: mongoose.trusted(weeklyRange) }).sort({ kodikos: 1, hmeromhnia: 1 }).session(dbSession).lean(),
        () => ErgazomenoiModel.find(finalizedEmployeeFilter(base)).select(temporalProfile.profileSelect('kodikos afm eponymo onoma hmeromhnia_proslhpshs hmeromhnia_apoxorhshs aa_eggrafhs hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas mo_oron_hmerhsias_ergasias kathestos_apasxolhshs typos_apasxolhshs typos_ebdomadas typos_ergazomenon eidikh_kathgoria_ergazomenoy eidikh_periptosh dialleima_entos_ektos_orarioy dialleima_se_lepta evelikth_proselefsh plhrhs_apasxolhsh pliris_apasxolhsh merikh_apasxolhsh pososto_prosayxhshs_6hs_hmeras nomimoHmeromisthio nomimoOromisthio pragmatikoHmeromisthio pragmatikoOromisthio afora_daneismo_ergazomenoy typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth')).session(dbSession).lean(),
        () => ProdhlomenaOrariaDeviationsModel.find({ ...base, period_apo: asDateOnlyUtc(scope.period_start), period_eos: asDateOnlyUtc(scope.period_end, true) }).sort({ kodikos: 1, week_apo: 1 }).session(dbSession).lean(),
        () => ApasxoliseisWeeklyCanonicalDecisionModel.find({ ...base, week_start: mongoose.trusted({ $lte: scope.period_end }), week_end: mongoose.trusted({ $gte: scope.period_start }), decision_status: 'RECORDED' }).sort({ employee_kodikos: 1, week_start: 1 }).session(dbSession).lean(),
        () => ApasxoliseisWeeklyRepoTransferExecutionModel.find({ ...base, week_start: mongoose.trusted({ $lte: scope.period_end }), week_end: mongoose.trusted({ $gte: scope.period_start }), execution_status: 'APPLIED' }).sort({ employee_kodikos: 1, week_start: 1 }).session(dbSession).lean(),
        () => ApasxolhseisModel.find({ ...base, xrhsh: String(req.session.yearInUse), periodos: String(req.session.periodInUse) }).sort({ kodikos: 1, typos_apodoxon: 1, aa_misthodosias: 1 }).session(dbSession).lean(),
        () => ApasxolhseisPeriodFactsModel.find({ ...base, apo: mongoose.trusted({ $lte: scope.period_end }), eos: mongoose.trusted({ $gte: scope.period_start }) }).sort({ kodikos: 1, apo: 1 }).session(dbSession).lean(),
        () => ApasxoliseisCompanyPolicyRuleModel.find({ team: scope.team, company_kod: scope.company_kod }).sort({ policy_code: 1, effective_from: 1 }).session(dbSession).lean(),
        () => CompaniesModel.findOne({ _id: scope.company_kod, team: scope.team }).select(
            'elegxos_ypopta_mikron_diastimaton_kartas ' +
            'poly_mikro_diastima_kartas_eos_lepta mikro_diastima_kartas_eos_lepta ' +
            'mikro_diastima_kartas_max_pososto_programmatos ' +
            'mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta').session(dbSession).lean()
    ];
    const loaded = [];
    if (dbSession) { for (const read of loads) loaded.push(await read()); }
    else loaded.push(...await Promise.all(loads.map(read => read())));
    const [dailyResults, weeklyDailyResults, employees, deviations, canonicalDecisions, appliedRepoTransfers,
        payrollResults, payrollPhaseFacts, policyRules, companySettings] = loaded;
    assertErganiResultsCurrent(dailyResults);
    assertErganiResultsCurrent(weeklyDailyResults);
    const employeeByCode = new Map(employees.map((employee) => [String(employee.kodikos || ''), employee]));
    const historyRows = weeklyDailyResults.length ? await readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
        team: scope.team, company_kod: scope.company_kod,
        kodikos: mongoose.trusted({ $in: [...employeeByCode.keys()] })
    }).sort({ kodikos: 1, hmeromhnia_isxyos_oron_ergasias_apo: 1, hmeromhnia_allaghs_orarioy_apo: 1 }).session(dbSession).lean()) : [];
    const historyByCode = new Map();
    historyRows.forEach((row) => { const key = String(row.kodikos || '');
        if (!historyByCode.has(key)) historyByCode.set(key, []); historyByCode.get(key).push(row); });
    const borrowedProfileContexts = await preloadBorrowedEmploymentProfileContexts({
        team: scope.team, employees, session: dbSession
    });
    const hasApprovedLeaveProfile = [...historyRows,
        ...[...borrowedProfileContexts.values()].flatMap(context => context.borrowingHistory || [])]
        .some(row => row.typos_egkekrimenhs_rythmishs === 'APPROVED_LEAVE_INTERRUPTION');
    const frozenLeaveCategories = hasApprovedLeaveProfile
        ? await Models_A.KathgoriesAdeiasModel.find(buildHrSelectableLeaveCategoryQuery())
            .select('kodikos perigrafh').session(dbSession).lean() : [];
    const decorateFrozenRow = (row) => {
        const currentEmployee = employeeByCode.get(String(row.kodikos || '')) || {};
        const currentHistory = historyByCode.get(String(row.kodikos || '')) || [];
        const profile = resolveEffectiveEmploymentProfileForReviewDate({
            reviewDate: row.hmeromhnia,
            normalEmployee: currentEmployee,
            normalHistory: currentHistory,
            borrowedContext: borrowedProfileContexts.get(
                borrowedProfileEmployeeKey(currentEmployee)) || null
        });
        const sixthHours = Number(row.compensation_breakdown_apologistika?.hours?.sixthDayHours) || 0;
        const resolvedProfile = Object.fromEntries([
            'hmeres_ergasias_ebdomadas', 'ores_ergasias_ebdomadas', 'mo_oron_hmerhsias_ergasias',
            'kathestos_apasxolhshs', 'typos_apasxolhshs', 'typos_ebdomadas', 'typos_ergazomenon',
            'eidikh_kathgoria_ergazomenoy', 'eidikh_periptosh', 'dialleima_entos_ektos_orarioy',
            'dialleima_se_lepta', 'evelikth_proselefsh', 'pososto_prosayxhshs_6hs_hmeras',
            'nomimoHmeromisthio', 'nomimoOromisthio', 'pragmatikoHmeromisthio', 'pragmatikoOromisthio',
            'source', 'employment_profile_source', 'istorikoId', 'resolution_source',
            'resolution_blocked', 'resolution_reason', 'profile_company_id',
            'profile_employee_id', 'profile_history_id', 'review_date'
        ].map((field) => [field, profile[field] ?? currentEmployee[field]]).filter(([, value]) => value !== undefined));
        const hasTimeShiftProfile = [...currentHistory,
            ...(borrowedProfileContexts.get(borrowedProfileEmployeeKey(currentEmployee))?.borrowingHistory || [])]
            .some(item => item.typos_egkekrimenhs_rythmishs === 'APPROVED_TIME_SHIFT_INTERRUPTION');
        if ((hasApprovedLeaveProfile || hasTimeShiftProfile) && profile.resolution_blocked !== true) {
            const resolvedArrangement = resolveArrangementContext({ employee: currentEmployee,
                reviewDate: row.hmeromhnia, normalHistory: currentHistory,
                scheduledWorkingDay: scheduledWorkingDay(row),
                borrowedContext: borrowedProfileContexts.get(borrowedProfileEmployeeKey(currentEmployee)) });
            if (resolvedArrangement.arrangementEffective &&
                resolvedArrangement.facts.typos_egkekrimenhs_rythmishs === 'APPROVED_TIME_SHIFT_INTERRUPTION') {
                resolvedProfile.approved_time_shift_context = { resolvedArrangement,
                    hrAuthoritative: row.orphan_card_resolution?.status === 'HR_APPROVED',
                    breakProfile: Object.fromEntries(['dialleima_se_lepta', 'dialleima_entos_ektos_orarioy',
                        ...['01', '02', '03'].flatMap(pair => [`dialleima_apo_ora_${pair}`, `dialleima_eos_ora_${pair}`])]
                        .map(field => [field, resolvedArrangement.facts[field]])) };
            }
            if (resolvedArrangement.arrangementEffective &&
                resolvedArrangement.facts.typos_egkekrimenhs_rythmishs === 'APPROVED_LEAVE_INTERRUPTION') {
                resolvedProfile.approved_hourly_leave_context = { resolvedArrangement,
                    leaveCategories: frozenLeaveCategories.filter(category =>
                        category.kodikos === resolvedArrangement.facts.kathgoria_adeias_egkekrimenhs_rythmishs),
                    breakProfile: Object.fromEntries(['dialleima_se_lepta', 'dialleima_entos_ektos_orarioy',
                        ...['01', '02', '03'].flatMap(pair => [`dialleima_apo_ora_${pair}`, `dialleima_eos_ora_${pair}`])]
                        .map(field => [field, resolvedArrangement.facts[field]])) };
            }
        }
        return { ...row, effective_sixth_day_rate: profile.pososto_prosayxhshs_6hs_hmeras ?? null,
            effective_profile_source: profile.resolution_source || profile.source || '',
            effective_profile_date: getProfileDateForDeviation(profile, row.hmeromhnia),
            effective_profile_istoriko_id: profile.istorikoId || null, effective_profile_resolved: resolvedProfile,
            repo_original_identity: row.repo === true || row.repo === 1,
            repo_effective_identity: row.repo_apologistika === true || row.repo_apologistika === 1,
            sixth_day_hours: sixthHours,
            sixth_seventh_classification: sixthHours > 0 ? 'SIXTH' : '' };
    };
    const frozenDailyResults = dailyResults.map(decorateFrozenRow);
    const frozenWeeklyRows = weeklyDailyResults.map(decorateFrozenRow);
    const frozenHolidayContext = await buildNoCardsDisplayContext({ team: scope.team,
        companyId: scope.company_kod, companyKodikos: req.session.companyKodikos,
        etos: req.session.yearInUse, periodStart: weeklyRange.$gte,
        periodEnd: addDaysUtc(weeklyRange.$lte, 1),
        companiesModel: { findOne: (...args) => CompaniesModel.findOne(...args).session(dbSession) },
        argiesModel: { find: (...args) => ArgiesModel.find(...args).session(dbSession) } });
    const calendarFacts = [];
    for (let cursor = weeklyRange.$gte; cursor <= addDaysUtc(weeklyRange.$lte, 1); cursor = addDaysUtc(cursor, 1)) {
        const key = dateKeyUtc(cursor); const holiday = frozenHolidayContext.argiesByDateKey?.get(key);
        calendarFacts.push({ hmeromhnia: key, ypokatasthma: scope.ypokatasthma,
            is_holiday: Boolean(holiday?.isHoliday || holiday?.argia || holiday === true),
            holiday_reference: holiday?._id || holiday?.kodikos || '' });
    }
    const holidayRows = await ArgiesModel.find({ team: scope.team, company_kod: frozenHolidayContext.company_kodikos,
        hmeromhnia: mongoose.trusted(weeklyRange) }).session(dbSession).lean();
    const writeDependencies = [
        [ProdhlomenaOrariaModel, weeklyDailyResults], [ErgazomenoiModel, employees],
        [IstorikoProslhpseonAllagonModel, historyRows], [ProdhlomenaOrariaDeviationsModel, deviations],
        [ApasxoliseisWeeklyCanonicalDecisionModel, canonicalDecisions],
        [ApasxoliseisWeeklyRepoTransferExecutionModel, appliedRepoTransfers],
        [ApasxolhseisModel, payrollResults], [ApasxolhseisPeriodFactsModel, payrollPhaseFacts],
        [ApasxoliseisCompanyPolicyRuleModel, policyRules], [CompaniesModel, companySettings ? [companySettings] : []],
        [ArgiesModel, holidayRows], [Models_A.KathgoriesAdeiasModel, frozenLeaveCategories],
        [ErgazomenoiModel, [...borrowedProfileContexts.values()].map(context => context.borrowingEmployee).filter(Boolean)],
        [IstorikoProslhpseonAllagonModel, [...borrowedProfileContexts.values()].flatMap(context => context.borrowingHistory || [])]
    ];
    return { writeDependencies, dailyResults: frozenDailyResults, weeklyDailyResults: frozenWeeklyRows,
        profileHistory: historyRows, calendarFacts, employees, deviations, canonicalDecisions, appliedRepoTransfers,
        appliedTransferProtection: { executions: appliedRepoTransfers.map((execution) => ({
            execution_id: execution._id, source_prodhlomena_oraria_id: execution.source_prodhlomena_oraria_id,
            target_prodhlomena_oraria_id: execution.target_prodhlomena_oraria_id,
            before_snapshot: execution.before_snapshot, after_snapshot: execution.after_snapshot,
            execution_status: execution.execution_status })) },
        payrollResults, payrollPhaseFacts, policyContext: { rules: policyRules,
            suspicious_short_card_policy: companySettings || {} },
        sourceCalculationVersion: 'employment-calculation:v2' };
}

// Snapshot reads alone cannot detect an input changed after snapshot creation.
// Keep write intent on exactly the documents loaded for this finalization,
// restoring the existing version and its BSON type in this same transaction.
async function claimEmploymentPeriodFrozenSnapshotInputs(input, session) {
    const seen = new Set();
    for (const [model, rows] of input.writeDependencies) for (const row of rows) {
        const key = model.collection.name + ':' + row._id;
        if (seen.has(key)) continue; seen.add(key);
        const filter = { _id: row._id };
        const actual = await model.collection.findOne(filter, { session, projection: { __v: 1 }, promoteValues: false });
        if (!actual || (await model.collection.updateOne(filter, { $inc: { __v: 1 } }, { session })).matchedCount !== 1)
            throw Object.assign(new Error('Η οριστικοποίηση σταμάτησε επειδή άλλαξαν τα στοιχεία της περιόδου. Δεν αποθηκεύτηκε οριστικοποίηση.\n1. Ανανεώστε τα αποτελέσματα.\n2. Ελέγξτε και οριστικοποιήστε ξανά την περίοδο.\nΚωδικός αναφοράς: PERIOD_FINALIZE_SNAPSHOT_STALE.'),
                { code: 'PERIOD_FINALIZE_SNAPSHOT_STALE', statusCode: 409 });
        await model.collection.updateOne(filter, Object.hasOwn(actual, '__v')
            ? { $set: { __v: actual.__v } } : { $unset: { __v: 1 } }, { session });
    }
}

// Συνάρτηση για ανάγνωση του Excel αρχείου
async function readXLSFile(filePath) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    const worksheet = workbook.worksheets[0];
    const data = [];

    worksheet.eachRow((row) => {
        const values = row.values.slice(1); // row.values[0] είναι άδειο
        data.push(values);
    });

    return data; // επιστρέφει πίνακα 2D
}

// ============================================================
// Βοηθητική συνάρτηση: ασφαλής μετατροπή σε Date
// ============================================================
function safeToDate(value) {
    if (!value) return null;
    if (value instanceof Date) {
        return isNaN(value.getTime()) ? null : value;
    }
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
}

// ============================================================
// Βοηθητική συνάρτηση: ασφαλής .toISOString()
// ============================================================
function safeToISOString(value) {
    const d = safeToDate(value);
    if (!d) return null;
    return d.toISOString();
}

async function adjustOvernightEntries(data, interval) {
    // Αφαίρεση της πρώτης γραμμής (επικεφαλίδας)
    data.splice(0, 1); // Εναλλακτικά μπορούμε να χρησιμοποιήσουμε την data.shift();

    // Ξεκινάμε από τη δεύτερη γραμμή (αφού η πρώτη έχει αφαιρεθεί)
    for (let index = 0; index < data.length; index++) {
        let row = data[index];
        let afm = row[1];
        let startDate = row[4];
        let [day, month, year] = startDate.split('/'); // Εξαγωγή ημέρας, μήνα, έτους
        let startTime = row[5];
        let endTime = row[6];

        if (startTime && !endTime) {
            let nextRow = data[index + 1];
            if (nextRow && formatDate(nextRow[4]) === nextDay(startDate) && !nextRow[5]) {
                row[6] = nextRow[6]; // Παίρνει το EndTime της επόμενης γραμμής (nextRow)
                data.splice(index + 1, 1); // Διαγραφή της επόμενης εγγραφής
            }
        }
        if (!startTime && endTime) {
            let nextRow = data[index + 1];
            if (nextRow && formatDate(nextRow[4]) === nextDay(startDate) && !nextRow[6]) {
                row[5] = nextRow[5]; // Παίρνει το StartTime της επόμενης γραμμής (nextRow)
                data.splice(index + 1, 1); // Διαγραφή της επόμενης εγγραφής
            }
        }
        let roundedArrival = roundTime(row[5], interval);
        let roundedDeparture = roundTime(row[6], interval);
        row[5] = roundedArrival;
        row[6] = roundedDeparture;
    }
    return data; // Επιστροφή του τροποποιημένου πίνακα
}

// Συνάρτηση που επιστρέφει την επόμενη ημέρα στη μορφή dd/mm/yyyy
function nextDay(dateStr) {
    let [day, month, year] = dateStr.split('/');
    let date = new Date(`${year}-${month}-${day}`);
    date.setDate(date.getDate() + 1);

    let nextDay = String(date.getDate()).padStart(2, '0');
    let nextMonth = String(date.getMonth() + 1).padStart(2, '0'); // Οι μήνες ξεκινούν από το 0
    let nextYear = date.getFullYear();

    return `${nextDay}/${nextMonth}/${nextYear}`; // Επιστροφή της επόμενης ημέρας στη μορφή dd/mm/yyyy
}

// Συνάρτηση που διασφαλίζει ότι η ημερομηνία έχει σωστή μορφή dd/mm/yyyy
function formatDate(dateStr) {
    let [day, month, year] = dateStr.split('/');
    let formattedDay = String(day).padStart(2, '0');
    let formattedMonth = String(month).padStart(2, '0');
    return `${formattedDay}/${formattedMonth}/${year}`;
}

// Συνάρτηση για στρογγυλοποίηση της ώρας
function roundTime(timeStr, interval) {
    if (!interval) interval = 1;
    if (timeStr) {
        const [hours, minutes] = timeStr.split(':').map(Number);
        const totalMinutes = hours * 60 + minutes;
        const roundedTotalMinutes =
            Math.round(totalMinutes / parseInt(interval)) * parseInt(interval);
        const finalTotalMinutes = roundedTotalMinutes % (24 * 60);
        const finalHours = Math.floor(finalTotalMinutes / 60);
        const finalMinutes = finalTotalMinutes % 60;
        const formattedHours = String(finalHours).padStart(2, '0');
        const formattedMinutes = String(finalMinutes).padStart(2, '0');
        return `${formattedHours}:${formattedMinutes}`;
    }
}

// Συνάρτηση για μετατροπή ωρών σε λεπτά
function convertTimeToMinutes(time) {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
}

// Συνάρτηση για υπολογισμό ωρών εργασίας, υπερεργασίας κλπ
function calculateWorkHoursForIntervals(intervals, isHoliday, isNextHoliday) {
    const NIGHT_START = 22 * 60;
    const NIGHT_END = 6 * 60;

    const WORK_HOURS_LIMIT = 8 * 60;
    const OVERTIME_LIMIT = WORK_HOURS_LIMIT + 60;
    const LEGAL_OVERTIME_LIMIT = OVERTIME_LIMIT + 180;

    let totalMinutesWorked = 0;

    let working = 0;
    let night = 0;
    let holiday = 0;
    let overwork = 0;
    let nightOverwork = 0;
    let holidayOverwork = 0;
    let nightHolidayOverwork = 0;
    let overtime = 0;
    let nightOvertime = 0;
    let holidayOvertime = 0;
    let nightHolidayOvertime = 0;
    let overtimeIllegal = 0;
    let nightOvertimeIllegal = 0;
    let holidayOvertimeIllegal = 0;
    let nightHolidayOvertimeIllegal = 0;
    let shift = 0;

    intervals.forEach((interval) => {
        let startMinute = interval.start;
        let endMinute = interval.end;
        shift = interval.shift;
        let hasCrossedMidnight = false;
        let prevMinute = startMinute;

        for (let i = startMinute; i < endMinute; i++) {
            let currentMinute = i % 1440;

            // Ελέγχουμε αν το τρέχον λεπτό είναι πριν τα μεσάνυχτα ή μετά τα μεσάνυχτα.
            if (currentMinute < prevMinute) {
                hasCrossedMidnight = true;
            }

            let isNight = currentMinute >= NIGHT_START || currentMinute < NIGHT_END;
            // Ελέγχουμε αν είναι αργία πριν τα μεσάνυχτα ή μετά τα μεσάνυχτα
            let isEffectiveHoliday =
                (isHoliday && !hasCrossedMidnight) || (isNextHoliday && hasCrossedMidnight);

            if (totalMinutesWorked < WORK_HOURS_LIMIT) {
                if (isEffectiveHoliday) {
                    holiday++;
                    working++;
                    if (isNight) night++;
                } else {
                    working++;
                    if (isNight) night++;
                }
            } else if (totalMinutesWorked < OVERTIME_LIMIT) {
                if (isNight && isEffectiveHoliday) {
                    nightHolidayOverwork++;
                } else if (isEffectiveHoliday) {
                    holidayOverwork++;
                } else if (isNight) {
                    nightOverwork++;
                } else {
                    overwork++;
                }
            } else if (totalMinutesWorked < LEGAL_OVERTIME_LIMIT) {
                if (isNight && isEffectiveHoliday) {
                    nightHolidayOvertime++;
                } else if (isEffectiveHoliday) {
                    holidayOvertime++;
                } else if (isNight) {
                    nightOvertime++;
                } else {
                    overtime++;
                }
            } else {
                if (isNight && isEffectiveHoliday) {
                    nightHolidayOvertimeIllegal++;
                } else if (isEffectiveHoliday) {
                    holidayOvertimeIllegal++;
                } else if (isNight) {
                    nightOvertimeIllegal++;
                } else {
                    overtimeIllegal++;
                }
            }

            prevMinute = currentMinute;
            totalMinutesWorked++;
        }
    });

    return {
        working: working / 60,
        night: night / 60,
        holiday: holiday / 60,
        overwork: overwork / 60,
        nightOverwork: nightOverwork / 60,
        holidayOverwork: holidayOverwork / 60,
        nightHolidayOverwork: nightHolidayOverwork / 60,
        overtime: overtime / 60,
        nightOvertime: nightOvertime / 60,
        holidayOvertime: holidayOvertime / 60,
        nightHolidayOvertime: nightHolidayOvertime / 60,
        overtimeIllegal: overtimeIllegal / 60,
        nightOvertimeIllegal: nightOvertimeIllegal / 60,
        holidayOvertimeIllegal: holidayOvertimeIllegal / 60,
        nightHolidayOvertimeIllegal: nightHolidayOvertimeIllegal / 60,
        shift: shift
    };
}

function calculateTimePeriodsInPairs(timePeriods, orariaNoCards) {
    // Συνάρτηση που μετατρέπει λεπτά σε "HH:MM"
    function minutesToTime(minutes) {
        let newHours = Math.floor(minutes / 60);
        let newMinutes = minutes % 60;
        return String(newHours).padStart(2, '0') + ':' + String(newMinutes).padStart(2, '0');
    }

    // Υπολογισμός για το πρώτο ζεύγος [0] και [1]
    if (typeof timePeriods[1] === 'undefined') {
        let apoOra = orariaNoCards[0]._doc.apo_ora_01;
        let eosOra = orariaNoCards[0]._doc.eos_ora_01;
        let apoOraInMinutes = convertTimeToMinutes(apoOra);
        let eosOraInMinutes = convertTimeToMinutes(eosOra);
        let minutesDiff = eosOraInMinutes - apoOraInMinutes;

        // let minutesDiff = orariaNoCards[0]._doc.eos_ora_01 - orariaNoCards[0]._doc.apo_ora_01;
        let timeInMinutes = convertTimeToMinutes(timePeriods[0]);
        let newTimeInMinutes = timeInMinutes + minutesDiff;
        timePeriods[1] = minutesToTime(newTimeInMinutes);
    }

    // Υπολογισμός για το δεύτερο ζεύγος [2] και [3] (αν υπάρχει)
    if (timePeriods.length >= 4 && typeof timePeriods[3] === 'undefined') {
        let minutesDiff = orariaNoCards[0]._doc.eos_ora_02 - orariaNoCards[0]._doc.apo_ora_02;
        let timeInMinutes = convertTimeToMinutes(timePeriods[2]);
        let newTimeInMinutes = timeInMinutes + minutesDiff;
        timePeriods[3] = minutesToTime(newTimeInMinutes);
    }

    // Υπολογισμός για το τρίτο ζεύγος [4] και [5] (αν υπάρχει)
    if (timePeriods.length >= 6 && typeof timePeriods[5] === 'undefined') {
        let minutesDiff = orariaNoCards[0]._doc.eos_ora_03 - orariaNoCards[0]._doc.apo_ora_03;
        let timeInMinutes = convertTimeToMinutes(timePeriods[4]);
        let newTimeInMinutes = timeInMinutes + minutesDiff;
        timePeriods[5] = minutesToTime(newTimeInMinutes);
    }

    return timePeriods;
}

function isDateInsideRange(date, fromDate, toDate) {
    const d = new Date(date).getTime();
    return d >= fromDate.getTime() && d <= toDate.getTime();
}

function getWeekKeyMonday(date) {
    return dateKeyUtc(startOfWeekMondayUtc(date));
}

async function loadAppliedProtectionForRows(rows = []) {
    const rowIdsByScope = new Map();
    for (const row of rows) {
        const team = String(row?.team || '').trim();
        const company_kod = String(row?.company_kod || '').trim();
        const ypokatasthma = String(row?.ypokatasthma || '').trim();
        if (!row?._id || !team || !company_kod || !ypokatasthma) continue;
        const key = `${team}|${company_kod}|${ypokatasthma}`;
        if (!rowIdsByScope.has(key)) {
            rowIdsByScope.set(key, { team, company_kod, ypokatasthma, loadedRowIds: [] });
        }
        rowIdsByScope.get(key).loadedRowIds.push(row._id);
    }
    return loadAppliedRepoTransferProtectionContext({ scopes: [...rowIdsByScope.values()] });
}

function blocksInteractiveAppliedIdentityChange(result) {
    const attemptedIdentityChange =
        result.removedIdentityFields.length > 0 || result.blockedIdentityFields.length > 0;
    return (
        result.blockedIdentityFields.length > 0 ||
        (attemptedIdentityChange &&
            result.diagnostics.includes(
                APPLIED_PROTECTION_DIAGNOSTIC.CURRENT_IDENTITY_DIFFERS_FROM_APPLIED_EXECUTION
            ))
    );
}

function clampDateStartUtc(date) {
    const d = new Date(date);
    d.setUTCHours(0, 0, 0, 0);
    return d;
}

function clampDateEndUtc(date) {
    const d = new Date(date);
    d.setUTCHours(23, 59, 59, 999);
    return d;
}

function isZeroHours(value) {
    const num = Number(value || 0);
    return !Number.isFinite(num) || Math.abs(num) < 0.000001;
}

function isNonZeroHours(value) {
    const num = Number(value || 0);
    return Number.isFinite(num) && Math.abs(num) >= 0.000001;
}

function isNoCardDeclaredWorkRow(row = {}) {
    return (
        String(row.kathgoria_ergasias || '').trim() === 'ΕΡΓ' &&
        isNonZeroHours(row.ores_ergasias) &&
        isZeroHours(row.cards_ores_ergasias)
    );
}

function isMisthotosEmployee(row = {}) {
    return String(row.typos_ergazomenon || '').trim() === 'Μ';
}

function buildReviewHolidayResponseFields(row = {}, context = {}) {
    const holiday = context.argiesByDateKey?.get(dateKeyUtc(row.hmeromhnia));

    return {
        holiday_description: holiday?.description || '',
        holiday_is_mandatory: holiday?.isMandatoryHoliday === true,
        holiday_is_optional: holiday?.isOptionalHoliday === true,
        holiday_company_operates: holiday?.companyOperatesOnHoliday === true,
        holiday_blocks_repo_transfer: holiday?.blocksRepoTransfer === true
    };
}

function resolveReviewNoCardsDisplayStatus(row = {}, context = {}) {
    if (row.argia === true || row.argia_apologistika === true) return 'ΑΡΓΙΑ';
    return resolveNoCardsDisplayStatus(row, context);
}

function getExpectedWeeklyRepo(ergazomenos) {
    const contractualWorkdays = Number(ergazomenos?.hmeres_ergasias_ebdomadas);
    return Number.isSafeInteger(contractualWorkdays) &&
        contractualWorkdays >= 1 &&
        contractualWorkdays <= 6
        ? 7 - contractualWorkdays
        : 0;
}

function isFullTimeWorkTerms(workTerms = {}) {
    return resolveFullTimeFromWorkTerms(workTerms) === true;
}

function asDateOnlyUtc(value, endOfDay = false) {
    const d = new Date(value);
    if (endOfDay) {
        d.setUTCHours(23, 59, 59, 999);
    } else {
        d.setUTCHours(0, 0, 0, 0);
    }
    return d;
}

function getEffectiveKathgoriaErgasias(row) {
    const apologistika = String(row?.kathgoria_ergasias_apologistika || '').trim();
    if (apologistika !== '') return apologistika;
    return String(row?.kathgoria_ergasias || '').trim();
}

async function buildAtomicRepoTransferPolicyPreviewProjection({
    sessionTeam,
    companyId,
    fullPeriodFilter,
    requestedPeriodStart,
    requestedPeriodEnd,
    authoritativeAsOfDate,
    holidayByDateKey,
    holidayContextResolved,
    reusableApprovals = [],
    includeContextGroups = false,
    sameRunDailyCalculatedRowIds = new Set()
}) {
    const rangeDiagnostic = getAtomicPeriodRangeDiagnostic({
        periodStart: requestedPeriodStart,
        periodEnd: requestedPeriodEnd
    });
    if (rangeDiagnostic) {
        return buildWeeklyRepoTransferAtomicPageProjection({
            weeklyInputs: [],
            inputReasonCodes: [rangeDiagnostic]
        });
    }
    if (holidayContextResolved !== true) {
        return buildWeeklyRepoTransferAtomicPageProjection({
            weeklyInputs: [],
            inputReasonCodes: [ATOMIC_INPUT_REASON.HOLIDAY_CONTEXT_NOT_RESOLVED]
        });
    }

    const analysisPeriodStart = startOfWeekMondayUtc(requestedPeriodStart);
    const analysisPeriodEnd = endOfWeekSundayUtc(requestedPeriodEnd);
    const atomicReadFilter = {
        ...fullPeriodFilter,
        hmeromhnia: mongoose.trusted({
            $gte: analysisPeriodStart,
            $lte: analysisPeriodEnd
        })
    };
    const atomicRows = await ProdhlomenaOrariaModel.find(atomicReadFilter)
        .select(ATOMIC_REPO_TRANSFER_ROW_FIELDS)
        .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1, _id: 1 })
        .lean();
    const kodikoi = [
        ...new Set(
            atomicRows
                .map((row) => String(row?.kodikos || '').trim())
                .filter(Boolean)
        )
    ];
    const rowIds = atomicRows.map((row) => row?._id).filter(Boolean);
    const employeeFilter = {
        team: sessionTeam,
        company_kod: companyId,
        kodikos: mongoose.trusted({ $in: kodikoi })
    };

    const [employeeRows, historyRows, auditRows] = await Promise.all([
        kodikoi.length
            ? ErgazomenoiModel.find(finalizedEmployeeFilter(employeeFilter))
                  .select(ATOMIC_REPO_TRANSFER_EMPLOYEE_FIELDS)
                  .lean()
            : [],
        kodikoi.length && IstorikoProslhpseonAllagonModel
            ? readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
                  team: sessionTeam,
                  company_kod: companyId,
                  kodikos: mongoose.trusted({ $in: kodikoi }),
                  $or: mongoose.trusted([
                      {
                          hmeromhnia_isxyos_oron_ergasias_apo: mongoose.trusted({
                              $lte: analysisPeriodEnd
                          })
                      },
                      {
                          hmeromhnia_isxyos_oron_ergasias_apo: null,
                          hmeromhnia_allaghs_orarioy_apo: mongoose.trusted({
                              $lte: analysisPeriodEnd
                          })
                      }
                  ])
              })
                  .select(ATOMIC_REPO_TRANSFER_HISTORY_FIELDS)
                  .sort({
                      kodikos: 1,
                      hmeromhnia_isxyos_oron_ergasias_apo: 1,
                      hmeromhnia_allaghs_orarioy_apo: 1,
                      createdAt: 1
                  })
                  .lean())
            : [],
        rowIds.length
            ? ProdhlomenaOrariaAuditModel.find({
                  team: sessionTeam,
                  company_kod: companyId,
                  prodhlomena_oraria_id: mongoose.trusted({ $in: rowIds })
              })
                  .select('prodhlomena_oraria_id')
                  .lean()
            : []
    ]);

    const employeeByKodikos = buildCompanyWideUniqueEmployeeByKodikos(employeeRows);
    const atomicPolicyRows = atomicRows.filter((row) => {
        const employee = employeeByKodikos.get(String(row?.kodikos || '').trim());
        if (!employee) return true;
        return isWeekFullyWithinEmploymentPeriod(row.hmeromhnia, employee);
    });
    const historyByKodikos = new Map();
    historyRows.forEach((history) => {
        const kodikos = String(history?.kodikos || '').trim();
        if (!kodikos) return;
        if (!historyByKodikos.has(kodikos)) historyByKodikos.set(kodikos, []);
        historyByKodikos.get(kodikos).push(history);
    });
    const existingAuditCountByRowKey = new Map();
    auditRows.forEach((audit) => {
        const rowId = String(audit?.prodhlomena_oraria_id || '').trim();
        if (!rowId) return;
        existingAuditCountByRowKey.set(
            rowId,
            (existingAuditCountByRowKey.get(rowId) || 0) + 1
        );
    });

    const builtInputs = buildWeeklyRepoTransferAtomicInputs({
        rows: atomicPolicyRows,
        periodStart: analysisPeriodStart,
        periodEnd: analysisPeriodEnd,
        validationPeriodStart: requestedPeriodStart,
        validationPeriodEnd: requestedPeriodEnd,
        asOfDate: authoritativeAsOfDate,
        holidayByDateKey,
        existingAuditCountByRowKey,
        resolveEmploymentProfile: ({
            ypokatasthma,
            employee_kodikos,
            week_start,
            week_end
        }) => {
            const employee = employeeByKodikos.get(employee_kodikos);
            if (!employee || !isEmployeeCompatibleWithBranch(employee, ypokatasthma)) return null;

            const weekStart = new Date(`${week_start}T00:00:00.000Z`);
            const weekEnd = new Date(`${week_end}T23:59:59.999Z`);
            const weeklyProfileInfo = getWeeklyRepoProfileInfo({
                week: {
                    naturalWeekStart: weekStart,
                    naturalWeekEnd: weekEnd,
                    weekStart,
                    weekEnd,
                    isFullWeek: true
                },
                istorikoRows: historyByKodikos.get(employee_kodikos) || [],
                ergazomenos: employee
            });
            const effectiveProfile = weeklyProfileInfo.effectiveProfile || {};

            return {
                typos_apasxolhshs: effectiveProfile.typos_apasxolhshs || '',
                pososto_prosayxhshs_6hs_hmeras:
                    effectiveProfile.pososto_prosayxhshs_6hs_hmeras,
                hmeres_ergasias_ebdomadas:
                    effectiveProfile.hmeres_ergasias_ebdomadas,
                mo_oron_hmerhsias_ergasias:
                    Number(effectiveProfile.mo_oron_hmerhsias_ergasias || 0),
                external_break_minutes:
                    employee.dialleima_entos_ektos_orarioy === true
                        ? 0
                        : Math.max(Number.parseInt(employee.dialleima_se_lepta || 0, 10) || 0, 0),
                eidikh_kathgoria_ergazomenoy:
                    employee.eidikh_kathgoria_ergazomenoy || '',
                eidikh_periptosh: employee.eidikh_periptosh || '',
                source:
                    effectiveProfile.employment_profile_source || effectiveProfile.source || '',
                istorikoId: effectiveProfile.istorikoId || null,
                effective_date: weeklyProfileInfo.effectiveProfileDate,
                profile_changed_inside_week: weeklyProfileInfo.profileChangedInsideWeek === true
            };
        }
    });

    return buildWeeklyRepoTransferAtomicPageProjection(builtInputs, {
        presentationStart: includeContextGroups ? analysisPeriodStart : requestedPeriodStart,
        presentationEnd: includeContextGroups ? analysisPeriodEnd : requestedPeriodEnd,
        reusableApprovals,
        sameRunDailyCalculatedRowIds
    });
}

function getWeekRangesInsidePeriod(apoDate, eosDate) {
    const periodStart = clampDateStartUtc(apoDate);
    const periodEnd = clampDateEndUtc(eosDate);
    const ranges = [];

    let cursor = startOfWeekMondayUtc(periodStart);

    while (cursor.getTime() <= periodEnd.getTime()) {
        const naturalWeekStart = startOfWeekMondayUtc(cursor);
        const naturalWeekEnd = endOfWeekSundayUtc(cursor);

        const weekStart =
            naturalWeekStart.getTime() < periodStart.getTime() ? periodStart : naturalWeekStart;
        const weekEnd = naturalWeekEnd.getTime() > periodEnd.getTime() ? periodEnd : naturalWeekEnd;

        const isFullWeek =
            dateKeyUtc(weekStart) === dateKeyUtc(naturalWeekStart) &&
            dateKeyUtc(weekEnd) === dateKeyUtc(naturalWeekEnd);

        ranges.push({
            naturalWeekStart,
            naturalWeekEnd,
            weekStart,
            weekEnd,
            isFullWeek
        });

        cursor = addDaysUtc(naturalWeekStart, 7);
    }

    return ranges;
}

async function runWeeklyRepoPostCheck({
    sessionTeam,
    companyId,
    apoDate,
    eosDate,
    selectedYpokatasthma = '',
    noCardsDisplayContext = {},
    appliedProtectionContext,
    appliedProtectionReasonsByWeek = new Map(),
    sameRunDailyCalculatedRowIds = new Set(),
    effectiveHolidayContextProvider = null,
    periodControlScope = null,
    calculationId = null,
    transactionEvidence = null
}) {
    const result = {
        recordsChecked: 0,
        recordsUpdated: 0,
        deviations: [],
        compensationBreakdowns: {
            ready: 0,
            needsHrDecision: 0,
            daysWithRejectedCompanyRule: 0
        }
    };

    const periodStart = clampDateStartUtc(apoDate);
    const periodEnd = clampDateEndUtc(eosDate);
    const naturalContextStart = startOfWeekMondayUtc(periodStart);
    const naturalContextEnd = endOfWeekSundayUtc(periodEnd);

    const employeeQuery = {
        team: sessionTeam,
        company_kod: companyId,
        $and: mongoose.trusted([
            {
                $or: mongoose.trusted([
                    { hmeromhnia_proslhpshs: null },
                    { hmeromhnia_proslhpshs: mongoose.trusted({ $lte: periodEnd }) }
                ])
            },
            {
                $or: mongoose.trusted([
                    { hmeromhnia_apoxorhshs: null },
                    { hmeromhnia_apoxorhshs: mongoose.trusted({ $gte: periodStart }) }
                ])
            }
        ])
    };

    if (selectedYpokatasthma) {
        employeeQuery.ypokatasthma = selectedYpokatasthma;
    }

    const employees = await ErgazomenoiModel.find(finalizedEmployeeFilter(employeeQuery))
        .select(temporalProfile.profileSelect(
            'company_kod ypokatasthma kodikos eponymo onoma ' +
                'hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
                'hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs ' +
                'typos_apasxolhshs typos_ebdomadas ' +
                'typos_ergazomenon eidikh_kathgoria_ergazomenoy eidikh_periptosh ' +
                'pososto_prosayxhshs_6hs_hmeras nomimoOromisthio pragmatikoOromisthio ' +
                'afora_daneismo_ergazomenoy typos_ergodoth_daneismoy ' +
                'hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy ' +
                'afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth'
        ))
        .sort({ kodikos: 1 })
        .lean();

    const employeesByKodikos = new Map();
    const kodikoi = [];

    for (const erg of employees) {
        if (!erg?.kodikos) continue;
        employeesByKodikos.set(String(erg.kodikos), erg);
        kodikoi.push(erg.kodikos);
    }

    if (kodikoi.length === 0) {
        return result;
    }

    const istorikoRowsByKodikos = new Map();

    if (IstorikoProslhpseonAllagonModel) {
        const istorikoRows = await readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
            team: sessionTeam,
            company_kod: companyId,
            kodikos: mongoose.trusted({ $in: kodikoi }),
            $or: mongoose.trusted([
                temporalProfile.legacyBreakQuery(naturalContextEnd, mongoose.trusted),
                {
                    hmeromhnia_isxyos_oron_ergasias_apo: mongoose.trusted({ $lte: naturalContextEnd }),
                    $or: mongoose.trusted([
                        {
                            hmeromhnia_isxyos_oron_ergasias_eos: mongoose.trusted({
                                $gte: naturalContextStart
                            })
                        },
                        { hmeromhnia_isxyos_oron_ergasias_eos: null }
                    ])
                },
                {
                    hmeromhnia_isxyos_oron_ergasias_apo: null,
                    hmeromhnia_allaghs_orarioy_apo: mongoose.trusted({ $lte: naturalContextEnd }),
                    $or: mongoose.trusted([
                        {
                            hmeromhnia_allaghs_orarioy_eos: mongoose.trusted({
                                $gte: naturalContextStart
                            })
                        },
                        { hmeromhnia_allaghs_orarioy_eos: null }
                    ])
                },
                {
                    // Fallback για ιστορικά records που έχουν μόνο ημερομηνία αλλαγής σύμβασης.
                    hmeromhnia_isxyos_oron_ergasias_apo: null,
                    hmeromhnia_allaghs_orarioy_apo: null,
                    hmeromhnia_allaghs_symbashs: mongoose.trusted({ $lte: naturalContextEnd })
                }
            ])
        })
            .select(temporalProfile.profileSelect(
                'kodikos aa_eggrafhs hmeromhnia_allaghs_symbashs ' +
                    'hmeromhnia_allaghs_orarioy_apo hmeromhnia_allaghs_orarioy_eos ' +
                    'hmeromhnia_isxyos_oron_ergasias_apo hmeromhnia_isxyos_oron_ergasias_eos ' +
                    'hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                    'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs ' +
                    'typos_apasxolhshs typos_ebdomadas ' +
                    'pososto_prosayxhshs_6hs_hmeras ' +
                    'nomimoOromisthio pragmatikoOromisthio ' +
                    'employment_profile_source afora_allagh_oron_ergasias createdAt'
            ))
            .sort({
                kodikos: 1,
                hmeromhnia_isxyos_oron_ergasias_apo: 1,
                hmeromhnia_allaghs_orarioy_apo: 1,
                hmeromhnia_allaghs_symbashs: 1,
                createdAt: 1
            })
            .lean());

        for (const row of istorikoRows) {
            const key = String(row.kodikos || '').trim();
            if (!key) continue;
            if (!istorikoRowsByKodikos.has(key)) istorikoRowsByKodikos.set(key, []);
            istorikoRowsByKodikos.get(key).push(row);
        }
    }

    const postCheckRowsQuery = {
        team: sessionTeam,
        company_kod: companyId,
        kodikos: mongoose.trusted({ $in: kodikoi }),
        hmeromhnia: mongoose.trusted({
            $gte: naturalContextStart,
            $lte: naturalContextEnd
        })
    };

    if (selectedYpokatasthma) {
        postCheckRowsQuery.ypokatasthma = selectedYpokatasthma;
    }

    const loadedRows = await ProdhlomenaOrariaModel.find(postCheckRowsQuery)
        .select(
            'team company_kod kodikos hmeromhnia kathgoria_ergasias kathgoria_ergasias_apologistika repo repo_apologistika ' +
                'apousia_apologistika hmeres_apoysias_apologistika explicit_hourly_leave_hours ektakth_oroadeia_apologistika ektakta_diastimata_oroadeias_apologistika ores_ektakths_oroadeias_apologistika egkekrimenh_anaplhrosh_apologistika egkekrimenh_oroadeia_apologistika egkekrimena_diastimata_oroadeias_apologistika ' +
                'apo_ora_01 eos_ora_01 apo_ora_02 eos_ora_02 apo_ora_03 eos_ora_03 ' +
                'dialleima_apo_ora_01 dialleima_eos_ora_01 dialleima_apo_ora_02 dialleima_eos_ora_02 dialleima_apo_ora_03 dialleima_eos_ora_03 ' +
                'ores_ergasias ores_ergasias_apologistika ores_apoysias_apologistika compensation_breakdown_apologistika cards_ores_ergasias ores_apoysias adeia adeia_apologistika ' +
                'kathgoria_adeias kathgoria_adeias_apologistika argia argia_apologistika ' +
                'astheneia astheneia_apologistika apologistiko_biblio is_locked ' +
                'cards_apo_ora_01 cards_eos_ora_01 cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 ' +
                'apo_ora_01_apologistika eos_ora_01_apologistika ' +
                'apo_ora_02_apologistika eos_ora_02_apologistika ' +
                'apo_ora_03_apologistika eos_ora_03_apologistika ' +
                'ores_nyxtas_apologistika ores_argion_prosayxhsh_apologistika ores_argion_ergasia_apologistika ' +
                'ores_paranomhs_yperorias_apologistika ores_paranomhs_yperorias_nyxtas_apologistika ' +
                'ores_paranomhs_yperorias_argion_apologistika ores_paranomhs_yperorias_argion_nyxtas_apologistika'
        )
        .sort({ kodikos: 1, hmeromhnia: 1 })
        .lean();

    const weeklyContextRows = loadedRows.filter((row) => {
        const employee = employeesByKodikos.get(String(row.kodikos || ''));
        return employee
            ? isDateWithinEmploymentPeriod(row.hmeromhnia, employee)
            : false;
    });

    const rows = weeklyContextRows.filter((row) => {
        const rowDate = clampDateStartUtc(row.hmeromhnia).getTime();
        return rowDate >= periodStart.getTime() && rowDate <= periodEnd.getTime();
    });

    const postCheckArgiesDateSet = new Set(
        weeklyContextRows
            .filter((row) => row.argia === true || row.argia_apologistika === true)
            .map((row) => dateKeyUtc(row.hmeromhnia))
    );

    result.recordsChecked = rows.length;

    const companyPolicyRules = await ApasxoliseisCompanyPolicyRuleModel.find({
        team: sessionTeam,
        company_kod: companyId,
        status: 'ACTIVE',
        effective_from: mongoose.trusted({ $lte: periodEnd }),
        $or: mongoose.trusted([
            { effective_to: mongoose.trusted({ $gte: periodStart }) },
            { effective_to: null }
        ])
    })
        .lean();

    const canonicalDecisionQuery = { team: sessionTeam, company_kod: companyId,
        decision_status: 'RECORDED', $or: mongoose.trusted([
            { employee_kodikos: mongoose.trusted({ $in: kodikoi }),
                week_start: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
                week_end: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) }) },
            { reuse_scope: 'FUTURE_IDENTICAL', reuse_status: 'ACTIVE',
                reuse_effective_from: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
                $or: mongoose.trusted([
                    { reuse_effective_to: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) }) },
                    { reuse_effective_to: null }
                ]) }
        ]) };
    if (selectedYpokatasthma) canonicalDecisionQuery.ypokatasthma = selectedYpokatasthma;
    const canonicalDecisionsByWeek = groupWeeklyCanonicalDecisions(
        await ApasxoliseisWeeklyCanonicalDecisionModel.find(canonicalDecisionQuery)
            .sort({ created_at: -1 }).lean()
    );
    const borrowedProfileContexts = effectiveHolidayContextProvider
        ? null
        : await preloadBorrowedEmploymentProfileContexts({ team: sessionTeam, employees });
    const postCheckHistoryByEmployeeKey = new Map(employees.map((employee) => [
        borrowedProfileEmployeeKey(employee),
        istorikoRowsByKodikos.get(String(employee.kodikos || '').trim()) || []
    ]));
    const postCheckHolidayProvider = effectiveHolidayContextProvider ||
        await preloadEffectiveHolidayContextProvider({
            team: sessionTeam,
            employees,
            etos: String(periodStart.getUTCFullYear()),
            periodStart: naturalContextStart,
            periodEnd: naturalContextEnd,
            normalHistoryByEmployeeKey: postCheckHistoryByEmployeeKey,
            borrowedProfileContexts: borrowedProfileContexts || undefined
        });
    const resolvePostCheckHoliday = ({ reviewDate, employee, history }) => {
        const resolution = postCheckHolidayProvider.resolveForEmployeeDate({
            employee, reviewDate, normalHistory: history
        });
        if (resolution.blocked === true) {
            throw Object.assign(new Error(
                'Απαιτείται έλεγχος HR για το profile δανεισμού.'), {
                code: resolution.resolution_reason,
                statusCode: 409
            });
        }
        return resolution;
    };

    const writePlan = buildWeeklyRepoPostCheckWritePlan({
        sessionTeam,
        companyId,
        apoDate,
        eosDate,
        employees,
        rows,
        weeklyContextRows,
        istorikoRowsByKodikos,
        companyPolicyRules,
        companySettings: await CompaniesModel.findOne({ _id: companyId, team: sessionTeam })
            .select('apoysies_meionoyn_apodoxes').lean() || {},
        resolveWorkMinutes: getPayrollDailyWorkMinutes,
        postCheckArgiesDateSet,
        noCardsDisplayContext,
        appliedProtectionContext,
        appliedProtectionReasonsByWeek,
        canonicalDecisionsByWeek,
        sameRunDailyCalculatedRowIds,
        resolveProfileForDate: (input) =>
            resolvePostCheckHoliday(input).effectiveProfile,
        resolveHolidayContextForDate: (input) =>
            resolvePostCheckHoliday(input).holidayContext,
        buildWeeklyIllegalOvertimeUpdate
    });
    const bulkOps = writePlan.bulkOps;
    result.deviations = writePlan.deviations;
    result.compensationBreakdowns = writePlan.compensationBreakdowns;
    const CHUNK_SIZE = 1000;

    if (transactionEvidence) {
        transactionEvidence.assertScope(periodControlScope,
            require('../../services/ergazomenoi/crossPeriodRestReassessmentCoordinator').childRequestId(
                (await transactionEvidence.progress()).requestId, periodControlScope));
        await transactionEvidence.ensureBudget(Math.ceil(bulkOps.length / CHUNK_SIZE) + 4);
    }
    for (let i = 0; i < bulkOps.length; i += CHUNK_SIZE) {
        const chunk = bulkOps.slice(i, i + CHUNK_SIZE);
        const writeResult = transactionEvidence ? await transactionEvidence.run({
            chunkId: `weekly:${i / CHUNK_SIZE}`, calculationId,
            planFingerprint: require('node:crypto').createHash('sha256').update(JSON.stringify(chunk)).digest('hex'),
            runTransaction: work => runWithPeriodCalculationWriteFence({ scope: periodControlScope, calculationId, work }),
            work: ({ session }) => ProdhlomenaOrariaModel.bulkWrite(chunk, { ordered: false, session })
        }) : periodControlScope
            ? await runWithPeriodCalculationWriteFence({
                scope: periodControlScope,
                calculationId,
                work: ({ session }) => ProdhlomenaOrariaModel.bulkWrite(chunk, { ordered: false, session })
            })
            : await ProdhlomenaOrariaModel.bulkWrite(chunk, { ordered: false });
        result.recordsUpdated += writeResult.modifiedCount || 0;
    }

    // Αποθήκευση αποκλίσεων ρεπό ανά περίοδο.
    // Πριν γράψουμε τα νέα αποτελέσματα, καθαρίζουμε μόνο τις αποκλίσεις
    // της ίδιας ομάδας/εταιρείας/περιόδου, ώστε το review να δείχνει πάντα
    // το τελευταίο αποτέλεσμα του υπολογισμού χωρίς να χρειάζεται νέο re-calc.
    const deviationsCleanupFilter = {
        team: sessionTeam,
        company_kod: companyId,
        period_apo: asDateOnlyUtc(apoDate),
        period_eos: asDateOnlyUtc(eosDate, true)
    };

    if (selectedYpokatasthma) {
        deviationsCleanupFilter.ypokatasthma = selectedYpokatasthma;
    }

    const deviationRecords = result.deviations.map((d) => ({
        team: d.team,
        company_kod: d.company_kod,
        period_apo: d.period_apo,
        period_eos: d.period_eos,
        ypokatasthma: d.ypokatasthma,
        kodikos: d.kodikos,
        eponymo: d.eponymo,
        onoma: d.onoma,
        week_apo: d.week_apo,
        week_eos: d.week_eos,
        policyVersion: d.policyVersion,
        sourceVersion: d.sourceVersion,
        expected_repo: d.expected_repo,
        actual_repo: d.actual_repo,
        missing_repo: d.missing_repo,
        status: d.status || undefined,
        reasons: Array.isArray(d.reasons) ? d.reasons : undefined,
        profile_changed_inside_week: d.profile_changed_inside_week,
        excess_repo: d.excess_repo,
        effective_expected_repo: d.effective_expected_repo,
        effective_weekly_workdays: d.effective_weekly_workdays,
        expected_repo_source: d.expected_repo_source,
        effective_typos_apasxolhshs: d.effective_typos_apasxolhshs,
        effective_profile_source: d.effective_profile_source,
        effective_profile_date: d.effective_profile_date,
        effective_profile_istoriko_id: d.effective_profile_istoriko_id,
        previous_typos_apasxolhshs: d.previous_typos_apasxolhshs,
        previous_profile_source: d.previous_profile_source,
        previous_profile_date: d.previous_profile_date,
        previous_profile_istoriko_id: d.previous_profile_istoriko_id,
        deviation_type: d.deviation_type,
        note: d.note
    }));
    await replaceWeeklyRepoDeviations({ deviationsCleanupFilter, deviationRecords,
        periodControlScope, calculationId, transactionEvidence });

    result.deviationsSaved = result.deviations.length;

    return result;
}

// Shared by the production post-check and the narrow MongoDB concurrency seam.
// Keep the real models, reference fence and both transaction branches together.
async function replaceWeeklyRepoDeviations({ deviationsCleanupFilter, deviationRecords,
    periodControlScope = null, calculationId = null, transactionEvidence = null }) {
    const replaceDeviations = async (session) => {
        await fenceEmployeeHistoryReferences({ collectionName: 'Prodhlomena_Oraria_Deviations',
            documents: deviationRecords, session, preserveMetadata: true });
        // Empty replacements rely on Settlement's claims on the OLD documents.
        // Keep deletion and insertion in this same transaction, even when empty.
        await ProdhlomenaOrariaDeviationsModel.deleteMany(deviationsCleanupFilter, session ? { session } : undefined);
        if (deviationRecords.length > 0) await ProdhlomenaOrariaDeviationsModel.insertMany(
            deviationRecords,
            session ? { session, ordered: false } : { ordered: false }
        );
    };
    if (transactionEvidence) {
        await transactionEvidence.run({ chunkId: 'weekly:deviations', calculationId,
            planFingerprint: require('node:crypto').createHash('sha256').update(JSON.stringify({ deviationsCleanupFilter, deviationRecords })).digest('hex'),
            runTransaction: work => runWithPeriodCalculationWriteFence({ scope: periodControlScope, calculationId, work }),
            work: async ({ session }) => { await replaceDeviations(session); return { modifiedCount: deviationRecords.length }; } });
    } else if (periodControlScope) {
        await runWithPeriodCalculationWriteFence({
            scope: periodControlScope,
            calculationId,
            work: ({ session }) => replaceDeviations(session)
        });
    } else {
        const referenceSession = await mongoose.startSession();
        try {
            await referenceSession.withTransaction(() => replaceDeviations(referenceSession));
        } finally {
            await referenceSession.endSession();
        }
    }

}


// The bulk controller and isolated concurrency tests execute this same pair path.
async function completeBulkSafePairTransfer({ session: userSession, prepared, context,
    request_id, reason_or_notes }) {
    const command = context.preparedStage2Record?.current_proposal?.command;
    const preparedPair = context.preparedStage2Pair;
    if (!command || !preparedPair || preparedPair.fingerprint !==
        context.preparedStage2Record.current_proposal_fingerprint) {
        throw weeklyHrApiError('STAGE2_INPUT_CHANGED', 409,
            'Η canonical πρόταση μεταφοράς άλλαξε.');
    }
    const existingDecision = context.preparedStage2Record.current_decision;
    // Request replays must still pass the service's command-identity check,
    // even when the prepared projection already contains an approval.
    const created = existingDecision?.decision_code === 'APPROVE_PROPOSAL' &&
        !prepared.decisionByRequestId.has(request_id)
        ? { decision: existingDecision, idempotent: true }
        : await createWeeklyRepoTransferDecision({
            session: userSession, payload: { ...command,
                decision_code: 'APPROVE_PROPOSAL', notes: reason_or_notes,
                request_id },
            reconstruct: input => input.session
                ? require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferDecisionReconstructionService')
                    .reconstructWeeklyRepoTransferDecision(input)
                : Promise.resolve(preparedPair),
            revalidateInTransaction: true,
            claimReconstructedInputs: true,
            periodGuard: async () => {},
            mutationRunner: async (write) => {
                const referenceSession = await mongoose.startSession();
                try {
                    let result;
                    await referenceSession.withTransaction(async () => {
                        await fencePeriodForWrite({ scope: prepared.periodAccess.scope,
                            session: referenceSession });
                        result = await write(referenceSession);
                    });
                    return result;
                } finally {
                    await referenceSession.endSession();
                }
            },
            preloadedDecisionByRequestId: prepared.decisionByRequestId,
            preloadedDecisionByProposalIdentity:
                prepared.decisionByProposalIdentity });
    const decisionId = String(created.decision.id ||
        created.decision._id || '');
    let rawDecision = prepared.decisionByRequestId.get(request_id) ||
        prepared.decisionById.get(decisionId) || existingDecision;
    // A committed decision may have lost its application acknowledgement;
    // duplicate-key recovery returns a presentation before the maps are filled.
    if (!rawDecision?.canonical_snapshot) {
        rawDecision = await ApasxoliseisWeeklyRepoTransferDecisionModel.findOne({
            _id: decisionId, team: userSession.userTeam,
            company_kod: userSession.companyInUse }).lean();
        if (rawDecision) {
            prepared.decisionByRequestId.set(rawDecision.request_id, rawDecision);
            prepared.decisionByProposalIdentity.set(rawDecision.snapshot_fingerprint, rawDecision);
        }
    }
    if (rawDecision?._id) prepared.decisionById.set(
        String(rawDecision._id), rawDecision);
    const applied = await applyWeeklyRepoTransfer({ session: userSession,
        payload: { decision_id: decisionId, request_id },
        preflight: (input) => preflightWeeklyRepoTransferApplyPrepared({
            ...input,
            requestExecution: prepared.executionByRequestId.get(request_id),
            decision: rawDecision,
            decisionExecution:
                prepared.executionByDecisionId.get(decisionId),
            rebuilt: preparedPair,
            currentRowById: prepared.freshRowsById }),
        revalidateInTransaction: true,
        refreshDecisionInTransaction: true,
        writerOptions: { preloadedRowsById: prepared.freshRowsById },
        periodWriteGuard: async () => {}, periodFence: ({ session }) =>
            fencePeriodForWrite({ scope: prepared.periodAccess.scope,
                session }) });
    return { completed: true, idempotent:
        created.idempotent === true || applied.idempotent === true };
}

function automaticRepoTransferCallbacks({ session: userSession, periodScope, calculationId, transactionEvidence = null }) {
    return {
        ...(transactionEvidence ? { applyBatch: async operations => {
            if (!operations.length || operations.length > 4 ||
                new Set(operations.map(value => value.employeeCode)).size !== operations.length)
                throw new Error('REPO_BATCH_INVALID');
            const identity = require('node:crypto').createHash('sha256')
                .update(JSON.stringify(operations.map(({ command, request_id, authorization_metadata }) =>
                    ({ command, request_id, authorization_metadata })))).digest('hex');
            const result = await transactionEvidence.run({ chunkId: `auto-batch:${identity}`, calculationId,
                planFingerprint: identity,
                runTransaction: work => runWithPeriodCalculationWriteFence({ scope: periodScope, calculationId, work }),
                work: async ({ session: dbSession }) => {
                    const results = [], evidenceAuditIds = [];
                    for (const operation of operations) {
                        const created = await createWeeklyRepoTransferDecision({ session: userSession,
                            payload: operation.command, dbSession,
                            revalidateInTransaction: true, claimReconstructedInputs: true });
                        const applied = await applyWeeklyRepoTransfer({ session: userSession,
                            payload: { decision_id: created.decision.id, request_id: operation.request_id },
                            dbSession, authorizationMetadata: operation.authorization_metadata,
                            revalidateInTransaction: true, refreshDecisionInTransaction: true,
                            periodFence: ({ session }) => fencePeriodCalculationForWrite({
                                scope: periodScope, calculationId, session }) });
                        evidenceAuditIds.push(created.decision.id, applied.execution.id);
                        results.push({ decision: created.decision, execution: applied.execution });
                    }
                    return { results, evidenceAuditIds };
                } });
            return result.results;
        } } : {}),
        createDecision: async ({ command }) => {
            const created = await createWeeklyRepoTransferDecision({
                session: userSession,
                payload: command,
                revalidateInTransaction: true,
                claimReconstructedInputs: true,
                mutationRunner: (write) => transactionEvidence ? transactionEvidence.run({
                    chunkId: `auto-decision:${command.request_id}`, calculationId,
                    planFingerprint: require('node:crypto').createHash('sha256').update(JSON.stringify(command)).digest('hex'),
                    runTransaction: work => runWithPeriodCalculationWriteFence({ scope: periodScope, calculationId, work }),
                    work: ({ session }) => write(session)
                }) : runWithPeriodCalculationWriteFence({
                    scope: periodScope,
                    calculationId,
                    work: ({ session }) => write(session)
                })
            });
            return created.decision;
        },
        applyDecision: async ({ decision_id, request_id, authorization_metadata }) => {
            const applied = await applyWeeklyRepoTransfer({
                session: userSession,
                payload: { decision_id, request_id },
                authorizationMetadata: authorization_metadata,
                ...(transactionEvidence ? { writerOptions: { transactionRunner: ({ session, work }) => transactionEvidence.run({
                    chunkId: `auto-transfer:${request_id}`, calculationId,
                    planFingerprint: require('node:crypto').createHash('sha256').update(JSON.stringify({ decision_id, request_id, authorization_metadata })).digest('hex'),
                    runTransaction: async callback => { let output; await session.withTransaction(async () => { output = await callback({ session }); }); return output; },
                    work: () => work()
                }) } } : {}),
                revalidateInTransaction: true,
                periodFence: ({ session }) => fencePeriodCalculationForWrite({
                    scope: periodScope,
                    calculationId,
                    session
                })
            });
            return applied.execution;
        }
    };
}

function getDailyDeclaredMinutes(rec) {
    return totalDeclaredDailyMinutes(rec);
}

function isPartTimeEmployee(ergazomenos) {
    return (
        ergazomenos.plhrhs_apasxolhsh === false ||
        ergazomenos.pliris_apasxolisi === false ||
        ergazomenos.plhrhs === false ||
        ergazomenos.merikh_apasxolhsh === true ||
        ergazomenos.meriki_apasxolisi === true
    );
}











function normalizeZeroLengthCardPairs(rec = {}) {
    let normalized = rec;
    let changed = false;

    for (let pairNo = 1; pairNo <= 3; pairNo++) {
        const p = String(pairNo).padStart(2, '0');
        const apoField = `cards_apo_ora_${p}`;
        const eosField = `cards_eos_ora_${p}`;

        if (!isZeroLengthTimePair(rec[apoField], rec[eosField])) continue;

        if (!changed) normalized = { ...rec };

        normalized[apoField] = '';
        normalized[eosField] = '';
        changed = true;
    }

    if (changed) {
        normalized.cards_ores_ergasias = +(getRawDailyCardsMinutes(normalized) / 60).toFixed(2);
    }

    return normalized;
}







function getDailyCardsMinutes(rec, ergazomenos = null) {
    return getCardIntervals(rec, ergazomenos).reduce(
        (total, interval) => total + Math.max(0, interval.end - interval.start),
        0
    );
}

function getNumber(value, fallback = 0) {
    if (value === null || value === undefined || value === '') return fallback;

    const normalized = String(value).replace(',', '.').trim();
    const n = Number(normalized);

    return Number.isFinite(n) ? n : fallback;
}

function normalizeDateOnlyForCalc(value) {
    if (!value) return null;

    const d = new Date(value);

    if (Number.isNaN(d.getTime())) return null;

    d.setUTCHours(0, 0, 0, 0);
    return d;
}

function buildWorkTermsFromEmployee(ergazomenos = {}) {
    const hmeres = getNumber(ergazomenos.hmeres_ergasias_ebdomadas, 5);
    const weeklyHours = getNumber(ergazomenos.ores_ergasias_ebdomadas, 40);
    const averageDailyHours =
        getNumber(ergazomenos.mo_oron_hmerhsias_ergasias, 0) || weeklyHours / Math.max(hmeres, 1);
    const employmentType =
        ergazomenos.kathestos_apasxolhshs || ergazomenos.typos_apasxolhshs || '';

    return {
        source: 'ERG_AKTUAL',
        istorikoId: null,
        hmeres_ergasias_ebdomadas: hmeres,
        ores_ergasias_ebdomadas: weeklyHours,
        mo_oron_hmerhsias_ergasias: averageDailyHours,
        kathestos_apasxolhshs: employmentType,
        typos_apasxolhshs: employmentType,
        typos_ebdomadas: ergazomenos.typos_ebdomadas || '',
        typos_ergazomenon: ergazomenos.typos_ergazomenon || '',
        employment_profile_source: 'ERG_AKTUAL',
        hmeromhnia_allaghs_symbashs: null
    };
}

function buildWorkTermsFromHistory(row = {}, fallbackErgazomenos = {}) {
    const fallback = buildWorkTermsFromEmployee(fallbackErgazomenos);

    const hmeres = getNumber(row.hmeres_ergasias_ebdomadas, fallback.hmeres_ergasias_ebdomadas);
    const weeklyHours = getNumber(row.ores_ergasias_ebdomadas, fallback.ores_ergasias_ebdomadas);
    const averageDailyHours =
        getNumber(row.mo_oron_hmerhsias_ergasias, 0) || weeklyHours / Math.max(hmeres, 1);
    const employmentType =
        row.kathestos_apasxolhshs ||
        row.typos_apasxolhshs ||
        fallback.kathestos_apasxolhshs ||
        fallback.typos_apasxolhshs ||
        '';

    return {
        source: 'ISTORIKO',
        istorikoId: row._id || null,
        hmeres_ergasias_ebdomadas: hmeres,
        ores_ergasias_ebdomadas: weeklyHours,
        mo_oron_hmerhsias_ergasias: averageDailyHours,
        kathestos_apasxolhshs: employmentType,
        typos_apasxolhshs: employmentType,
        typos_ebdomadas: row.typos_ebdomadas || fallback.typos_ebdomadas || '',
        typos_ergazomenon: row.typos_ergazomenon || fallback.typos_ergazomenon || '',
        employment_profile_source: row.employment_profile_source || 'ISTORIKO',
        hmeromhnia_allaghs_symbashs: row.hmeromhnia_allaghs_symbashs || null,
        hmeromhnia_allaghs_orarioy_apo: row.hmeromhnia_allaghs_orarioy_apo || null,
        hmeromhnia_allaghs_orarioy_eos: row.hmeromhnia_allaghs_orarioy_eos || null,
        hmeromhnia_isxyos_oron_ergasias_apo:
            row.hmeromhnia_isxyos_oron_ergasias_apo || row.hmeromhnia_allaghs_orarioy_apo || null,
        hmeromhnia_isxyos_oron_ergasias_eos: row.hmeromhnia_isxyos_oron_ergasias_eos || null
    };
}

function getIstorikoTermsApo(row = {}) {
    return (
        normalizeDateOnlyForCalc(row.hmeromhnia_isxyos_oron_ergasias_apo) ||
        normalizeDateOnlyForCalc(row.hmeromhnia_allaghs_orarioy_apo)
    );
}

function getIstorikoTermsEos(row = {}) {
    return (
        normalizeDateOnlyForCalc(row.hmeromhnia_isxyos_oron_ergasias_eos) ||
        normalizeDateOnlyForCalc(row.hmeromhnia_allaghs_orarioy_eos)
    );
}

function getOrarioTermsForDate(date, istorikoRows = [], ergazomenos = {}) {
    istorikoRows = require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus').semanticHistoryRows(istorikoRows);
    const compatible = resolveEffectiveEmploymentProfileForReviewDate({ reviewDate: date,
        normalEmployee: ergazomenos, normalHistory: istorikoRows });
    if (compatible.history_terms_unavailable === true) return compatible;
    if (temporalProfile.versioned(ergazomenos, istorikoRows)) return resolveTemporalWorkTerms(date, istorikoRows, ergazomenos);
    const targetDate = normalizeDateOnlyForCalc(date);

    if (!targetDate) {
        return buildWorkTermsFromEmployee(ergazomenos);
    }

    const matchingRows = (Array.isArray(istorikoRows) ? istorikoRows : [])
        .filter((row) => {
            if (!row) return false;

            const isOrarioChange =
                row.afora_allagh_oron_ergasias === true ||
                row.hmeromhnia_isxyos_oron_ergasias_apo ||
                row.hmeromhnia_isxyos_oron_ergasias_eos ||
                row.hmeromhnia_allaghs_orarioy_apo ||
                row.hmeromhnia_allaghs_orarioy_eos;

            if (!isOrarioChange) return false;

            // Για τους όρους εργασίας προτιμάμε τα νέα hmeromhnia_isxyos_oron_ergasias_*
            // και κρατάμε fallback στα παλιά hmeromhnia_allaghs_orarioy_* για παλιές εγγραφές.
            const apo = getIstorikoTermsApo(row);
            const eos = getIstorikoTermsEos(row);

            if (!apo) return false;

            return targetDate >= apo && (!eos || targetDate <= eos);
        })
        .sort((a, b) => {
            const apoA = getIstorikoTermsApo(a);
            const apoB = getIstorikoTermsApo(b);

            return (apoB?.getTime() || 0) - (apoA?.getTime() || 0);
        });

    if (matchingRows.length === 0) {
        // Fallback για παλιά δεδομένα ή εργαζομένους χωρίς ιστορικό.
        // ΣΗΜΑΝΤΙΚΟ: για σωστό 5ήμερο->6ήμερο μέσα στην περίοδο,
        // πρέπει να υπάρχει και η κλεισμένη προηγούμενη ιστορική εγγραφή.
        return buildWorkTermsFromEmployee(ergazomenos);
    }

    return buildWorkTermsFromHistory(matchingRows[0], ergazomenos);
}

function getEffectiveEmployeeForDate(rec, ergazomenos = {}, istorikoRows = []) {
    const workTerms = getOrarioTermsForDate(rec?.hmeromhnia, istorikoRows, ergazomenos);
    if (workTerms.history_terms_unavailable === true) return { ...ergazomenos, ...workTerms };

    // Επιστρέφουμε merged object ώστε οι υπάρχουσες συναρτήσεις που περιμένουν
    // ergazomenos να συνεχίσουν να δουλεύουν χωρίς μεγάλο refactor.
    return {
        ...ergazomenos,
        ...(temporalProfile.versioned(ergazomenos, istorikoRows) ? resolveTemporalFacts(rec?.hmeromhnia, istorikoRows, { currentEmployee: ergazomenos }).facts : {}),
        ...workTerms,
        _workTermsSource: workTerms.source,
        _workTermsIstorikoId: workTerms.istorikoId
    };
}

function getWorkTimeRules(workTerms = {}) {
    // ============================================================
    // Κανόνες εργασίας με βάση το effective snapshot της ημέρας.
    // Δεν πρέπει να χρησιμοποιούμε μόνο την τρέχουσα εικόνα του εργαζόμενου,
    // γιατί μέσα στην περίοδο μπορεί να αλλάξει:
    // - 5ήμερο -> 6ήμερο ή αντίστροφα
    // - 40h -> 30h ή αντίστροφα
    // - πλήρης -> μερική απασχόληση ή αντίστροφα
    // ============================================================

    const hmeres = parseInt(workTerms.hmeres_ergasias_ebdomadas || 5, 10);
    const weeklyHours = getNumber(workTerms.ores_ergasias_ebdomadas, 40);

    const averageDailyHours =
        getNumber(workTerms.mo_oron_hmerhsias_ergasias, 0) || weeklyHours / Math.max(hmeres, 1);

    const contractualDailyLimitMinutes = Math.round(averageDailyHours * 60);

    if (hmeres === 6) {
        return {
            workingDaysPerWeek: 6,
            contractualDailyLimitMinutes,
            dailyLegalLimitMinutes: 8 * 60,
            weeklyOverworkThresholdMinutes: 40 * 60,
            weeklyLegalLimitMinutes: 48 * 60,
            weeklyOverworkCapMinutes: 8 * 60
        };
    }

    return {
        workingDaysPerWeek: 5,
        contractualDailyLimitMinutes,
        dailyLegalLimitMinutes: 9 * 60,
        weeklyOverworkThresholdMinutes: 40 * 60,
        weeklyLegalLimitMinutes: 45 * 60,
        weeklyOverworkCapMinutes: 5 * 60
    };
}

function isRegularWorkingDayForOverwork(rec, ergazomenos = null) {
    const workedMinutes = getPayrollDailyWorkMinutes(rec, ergazomenos);

    if (workedMinutes <= 0) return false;
    if (rec.argia === true) return false;

    return true;
}









function chunkArray(arr, size = 300) {
    const chunks = [];

    for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
    }

    return chunks;
}

function normalizeEmploymentTypeForAdditionalWork(workTerms = {}) {
    const raw = String(workTerms.typos_apasxolhshs ?? '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '_');

    if (['0', '00', 'ΠΛΗΡΗΣ', 'PLHRHS', 'PLIRIS', 'FULL', 'FULL_TIME'].includes(raw)) {
        return 'FULL';
    }

    if (['1', '01', 'ΜΕΡΙΚΗ', 'MERIKH', 'MERIKI', 'PART_TIME'].includes(raw)) {
        return 'PARTIAL';
    }

    if (
        [
            '2',
            '02',
            'ΕΚ_ΠΕΡΙΤΡΟΠΗΣ',
            'ΕΚ_ΠΕΡΙΤΡΟΠΗΣ_ΑΠΑΣΧΟΛΗΣΗ',
            'EK_PERITROPHS',
            'EK_PERITROPHIS',
            'ROTATIONAL'
        ].includes(raw)
    ) {
        return 'ROTATIONAL';
    }

    // Fallback μόνο όταν λείπει καθαρός τύπος απασχόλησης.
    // Αν οι εβδομαδιαίες ώρες είναι <40 και το ημερήσιο συμβατικό όριο είναι >=8h,
    // το αντιμετωπίζουμε ως εκ περιτροπής, όχι ως μερική.
    const weeklyHours = getNumber(workTerms.ores_ergasias_ebdomadas, 0);
    const hmeres = Math.max(1, getNumber(workTerms.hmeres_ergasias_ebdomadas, 0));
    const averageDailyHours =
        getNumber(workTerms.mo_oron_hmerhsias_ergasias, 0) || weeklyHours / hmeres;

    if (weeklyHours > 0 && weeklyHours < 40) {
        return averageDailyHours >= 8 ? 'ROTATIONAL' : 'PARTIAL';
    }

    if (weeklyHours >= 40) {
        return 'FULL';
    }

    return '';
}

function isPartialEmploymentForAdditionalWork(workTerms = {}) {
    return normalizeEmploymentTypeForAdditionalWork(workTerms) === 'PARTIAL';
}

function calculateAdditionalAndOverworkForDay(context, weeklyState) {
    const compensation = context.approvedTimeShift?.matchedCompensationIntervals || [];
    const isCompensation = minute => compensation.some(x => minute >= x.apo_lepto && minute < x.eos_lepto);
    const { rec, ergazomenos, argiesDateSet } = context;

    const rules = getWorkTimeRules(ergazomenos);
    const employmentTypeForAdditional = normalizeEmploymentTypeForAdditionalWork(ergazomenos);
    const isPartialEmployment = employmentTypeForAdditional === 'PARTIAL';

    const declaredMinutes = getDailyDeclaredMinutes(rec);
    const dailyCardsMinutes = getPayrollDailyWorkMinutes(rec, ergazomenos);
    // Στην πλήρη απασχόληση η μικρότερη προδήλωση δεν επιτρέπεται να κατεβάζει
    // τη συμβατική ημερήσια βάση και να δημιουργεί πλασματική υπερεργασία.
    // Η απόκλιση από το προδηλωμένο πρόγραμμα ελέγχεται χωριστά.
    const baseWorkMinutes = employmentTypeForAdditional === 'FULL'
        ? rules.contractualDailyLimitMinutes
        : declaredMinutes > 0
            ? declaredMinutes
            : rules.contractualDailyLimitMinutes;

    const regularDay = isRegularWorkingDayForOverwork(rec, ergazomenos);

    let prosthetiMinutes = 0;

    const yperergasia = emptyClassifiedMinutes();
    const nomimiYperoria = emptyClassifiedMinutes();
    const paranomiYperoria = emptyClassifiedMinutes();

    // ============================================================
    // Διάστημα νόμιμης υπερωρίας για ΕΡΓΑΝΗ.
    //
    // Κρατάμε ΜΟΝΟ τα λεπτά που τελικά ταξινομούνται ως νόμιμη
    // υπερωρία (όχι υπερεργασία και όχι παράνομη υπερωρία).
    // ============================================================
    let firstLegalOvertimeMinute = null;
    let lastLegalOvertimeMinute = null;
    let totalLegalOvertimeMinutes = 0;

    const addLegalOvertimeMinute = (minute) => {
        if (firstLegalOvertimeMinute === null) {
            firstLegalOvertimeMinute = minute;
        }

        lastLegalOvertimeMinute = minute;
        totalLegalOvertimeMinutes++;
        addClassifiedMinute(nomimiYperoria, rec, minute, argiesDateSet);
    };

    const buildResult = () => {
        const legalOvertimeStartTime = totalLegalOvertimeMinutes > 0
            ? minutesToTimeSafe(firstLegalOvertimeMinute) : '';
        const legalOvertimeEndTime = totalLegalOvertimeMinutes > 0
            ? minutesToTimeSafe(lastLegalOvertimeMinute + 1) : '';

        return {
            ores_prostheths_ergasias_apologistika: toHours(prosthetiMinutes),

            ores_yperergasias_apologistika: toHours(yperergasia.normal),
            ores_yperergasias_nyxtas_apologistika: toHours(yperergasia.night),
            ores_yperergasias_argion_apologistika: toHours(yperergasia.holiday),
            ores_yperergasias_argion_nyxtas_apologistika: toHours(yperergasia.holidayNight),

            ores_nominhs_yperorias_apologistika: toHours(nomimiYperoria.normal),
            ores_nominhs_yperorias_nyxtas_apologistika: toHours(nomimiYperoria.night),
            ores_nominhs_yperorias_argion_apologistika: toHours(nomimiYperoria.holiday),
            ores_nominhs_yperorias_argion_nyxtas_apologistika: toHours(nomimiYperoria.holidayNight),

            ores_paranomhs_yperorias_apologistika: toHours(paranomiYperoria.normal),
            ores_paranomhs_yperorias_nyxtas_apologistika: toHours(paranomiYperoria.night),
            ores_paranomhs_yperorias_argion_apologistika: toHours(paranomiYperoria.holiday),
            ores_paranomhs_yperorias_argion_nyxtas_apologistika: toHours(
                paranomiYperoria.holidayNight
            ),

            // Ώρα έναρξης/λήξης ΜΟΝΟ της νόμιμης υπερωρίας.
            // Δεν περιλαμβάνει υπερεργασία ούτε παράνομη υπερωρία.
            apo_ora_yperories: legalOvertimeStartTime,
            eos_ora_yperories: legalOvertimeEndTime
        };
    };

    if (dailyCardsMinutes <= 0) {
        return buildResult();
    }

    const intervals = getPayrollCalculationIntervals(rec, ergazomenos);

    // ============================================================
    // ΜΕΡΙΚΗ ΑΠΑΣΧΟΛΗΣΗ
    // ============================================================
    // Πλήρης απασχόληση: ΔΕΝ υπάρχει πρόσθετη εργασία εδώ.
    // Εκ περιτροπής: ΔΕΝ υπάρχει πρόσθετη εργασία εδώ.
    // Μερική:
    //   έως προδηλωμένες ώρες       -> κανονικά
    //   από προδηλωμένες έως 8h     -> πρόσθετη εργασία
    //   πάνω από 8h έως 11h         -> νόμιμη υπερωρία
    //   πάνω από 11h                -> παράνομη υπερωρία
    // ============================================================
    if (isPartialEmployment) {
        const partialDeclaredLimitMinutes = Math.min(baseWorkMinutes, 8 * 60);
        const partialAdditionalEndMinutes = 8 * 60;
        const partialLegalOvertimeEndMinutes = partialAdditionalEndMinutes + 3 * 60;

        let workedSoFarToday = 0;
        let regularWorkedSoFarToday = 0;

        for (const interval of intervals) {
            for (let minute = interval.start; minute < interval.end; minute++) {
                workedSoFarToday++;

                if (regularDay) {
                    regularWorkedSoFarToday++;
                }

                if (workedSoFarToday <= partialLegalOvertimeEndMinutes && isCompensation(minute)) continue;
                if (workedSoFarToday <= partialDeclaredLimitMinutes) {
                    continue;
                }

                if (workedSoFarToday <= partialAdditionalEndMinutes) {
                    prosthetiMinutes++;
                    continue;
                }

                if (workedSoFarToday <= partialLegalOvertimeEndMinutes) {
                    addLegalOvertimeMinute(minute);
                    continue;
                }

                addClassifiedMinute(paranomiYperoria, rec, minute, argiesDateSet);
            }
        }

        if (regularDay && weeklyState) {
            weeklyState.processedRegularMinutes += regularWorkedSoFarToday;
        }

        return buildResult();
    }

    // Η υπερεργασία πρέπει να προηγείται ΠΑΝΤΑ της νόμιμης υπερωρίας.
    // 5ήμερο πλήρους απασχόλησης: 8h -> 9h = υπερεργασία, >9h = υπερωρία.
    // 6ήμερο: από το συμβατικό ημερήσιο όριο μέχρι το dailyLegalLimit = υπερεργασία.
    // Αν για οποιονδήποτε λόγο η βάση ημέρας είναι ίση ή μεγαλύτερη από το dailyLegalLimit,
    // δίνουμε τουλάχιστον 1 ώρα ζώνη υπερεργασίας πριν ξεκινήσει η υπερωρία.
    const overworkStartMinutes = baseWorkMinutes;
    const overworkEndMinutes = Math.max(
        rules.dailyLegalLimitMinutes,
        baseWorkMinutes + 60
    );

    const legalOvertimeStartMinutes = overworkEndMinutes;
    const legalOvertimeEndMinutes = legalOvertimeStartMinutes + 3 * 60;

    let workedSoFarToday = 0;
    let regularWorkedSoFarToday = 0;

    for (const interval of intervals) {
        for (let minute = interval.start; minute < interval.end; minute++) {
            workedSoFarToday++;

            let weeklyRegularPosition = null;

            if (regularDay) {
                regularWorkedSoFarToday++;
                weeklyRegularPosition =
                    weeklyState.processedRegularMinutes + regularWorkedSoFarToday;
            }

            const isDailyIllegalOvertime = workedSoFarToday > legalOvertimeEndMinutes;

            const isDailyLegalOvertime =
                workedSoFarToday > legalOvertimeStartMinutes &&
                workedSoFarToday <= legalOvertimeEndMinutes;

            const isWeeklyLegalOvertime =
                regularDay &&
                weeklyRegularPosition !== null &&
                weeklyRegularPosition > rules.weeklyLegalLimitMinutes;

            if (isDailyIllegalOvertime) {
                addClassifiedMinute(paranomiYperoria, rec, minute, argiesDateSet);
                continue;
            }

            if (isCompensation(minute)) continue;
            const isOverworkZone =
                regularDay &&
                workedSoFarToday > overworkStartMinutes &&
                workedSoFarToday <= overworkEndMinutes;

            // ============================================================
            // Κανόνας υπερεργασίας / υπερωρίας με εβδομαδιαίο 40ωρο.
            //
            // Το weeklyRegularCardsMinutes έχει ήδη υπολογιστεί για ΟΛΗ την
            // εβδομάδα του record. Για την 1η εβδομάδα της επιλεγμένης περιόδου
            // φορτώνουμε από την προηγούμενη Κυριακή (calculationStartDate), άρα
            // ο έλεγχος 40ώρου γίνεται σωστά και για μερική αρχική εβδομάδα.
            //
            // Αν η εβδομάδα ΔΕΝ ξεπερνά τις 40h:
            //   - η 9η ώρα της ημέρας ΔΕΝ είναι υπερεργασία
            //   - τα λεπτά πάνε σε νόμιμη υπερωρία
            //
            // Αν η εβδομάδα ξεπερνά τις 40h:
            //   - η 9η ώρα παραμένει υπερεργασία
            //   - πάνω από τη 9η ώρα πάει σε υπερωρία από τα isDailyLegalOvertime checks
            // ============================================================
            const weeklyRegularCardsMinutes = Number(weeklyState?.weeklyRegularCardsMinutes || 0);

            const weeklyDoesNotExceed40Hours =
                weeklyRegularCardsMinutes < rules.weeklyOverworkThresholdMinutes;

            if (isOverworkZone) {
                if (weeklyDoesNotExceed40Hours) {
                    addLegalOvertimeMinute(minute);
                } else {
                    addClassifiedMinute(yperergasia, rec, minute, argiesDateSet);
                }
                continue;
            }

            if (isDailyLegalOvertime || isWeeklyLegalOvertime) {
                addLegalOvertimeMinute(minute);
                continue;
            }
        }
    }

    if (regularDay) {
        weeklyState.processedRegularMinutes += regularWorkedSoFarToday;
    }

    return buildResult();
}



function expandIntervalMinutes(apoOra, eosOra) {
    return expandIntervalFromTimes(apoOra, eosOra);
}





function calculateOverworkClassifiedMinutes(
    rec,
    overworkStartOffset,
    overworkMinutes,
    argiesDateSet
) {
    if (!overworkMinutes || overworkMinutes <= 0) {
        return {
            normal: 0,
            night: 0,
            holiday: 0,
            holidayNight: 0
        };
    }

    let workedSoFar = 0;
    let remaining = overworkMinutes;

    let normal = 0;
    let night = 0;
    let holiday = 0;
    let holidayNight = 0;

    const intervals = getPayrollCalculationIntervals(rec, ergazomenos);

    for (const interval of intervals) {
        for (let minute = interval.start; minute < interval.end; minute++) {
            workedSoFar++;

            if (workedSoFar < overworkStartOffset) continue;
            if (remaining <= 0) break;

            const isNight = isMinuteNight(minute);
            const isHoliday = isMinuteSundayOrHoliday(rec.hmeromhnia, minute, argiesDateSet);

            if (isNight && isHoliday) {
                holidayNight++;
            } else if (isHoliday) {
                holiday++;
            } else if (isNight) {
                night++;
            } else {
                normal++;
            }

            remaining--;
        }

        if (remaining <= 0) break;
    }

    return { normal, night, holiday, holidayNight };
}

function calculateWorkSegmentClassifiedMinutes(rec, startOffset, segmentMinutes, argiesDateSet) {
    if (!segmentMinutes || segmentMinutes <= 0) {
        return {
            normal: 0,
            night: 0,
            holiday: 0,
            holidayNight: 0
        };
    }

    let workedSoFar = 0;
    let remaining = segmentMinutes;

    let normal = 0;
    let night = 0;
    let holiday = 0;
    let holidayNight = 0;

    const intervals = getCardIntervals(rec);

    for (const interval of intervals) {
        const expanded = expandIntervalMinutes(interval.apo, interval.eos);
        if (!expanded) continue;

        for (let minute = expanded.start; minute < expanded.end; minute++) {
            workedSoFar++;

            if (workedSoFar < startOffset) continue;
            if (remaining <= 0) break;

            const isNight = isMinuteNight(minute);
            const isHoliday = isMinuteSundayOrHoliday(rec.hmeromhnia, minute, argiesDateSet);

            if (isNight && isHoliday) {
                holidayNight++;
            } else if (isHoliday) {
                holiday++;
            } else if (isNight) {
                night++;
            } else {
                normal++;
            }

            remaining--;
        }

        if (remaining <= 0) break;
    }

    return { normal, night, holiday, holidayNight };
}

// ============================================================
// Υπολογισμός απολογιστικών λεπτών από τα πεδία *_apologistika.
// Χρησιμοποιείται όταν δεν υπάρχουν προδηλωμένα ωράρια ή όταν το
// απολογιστικό ωράριο έχει παραχθεί από κάρτες.
//
// Παράδειγμα:
// apo_ora_01_apologistika = 12:02
// eos_ora_01_apologistika = 20:02
// => 8.00 ώρες απολογιστικής εργασίας, ακόμη κι αν οι raw κάρτες
//    είναι 12:02 - 22:22.
// ============================================================
function getApologistikaMinutes(rec = {}) {
    return (
        durationMinutesSafe(rec.apo_ora_01_apologistika, rec.eos_ora_01_apologistika) +
        durationMinutesSafe(rec.apo_ora_02_apologistika, rec.eos_ora_02_apologistika) +
        durationMinutesSafe(rec.apo_ora_03_apologistika, rec.eos_ora_03_apologistika)
    );
}



function getEffectiveWorkIntervalsForApologistika(rec, ergazomenos = null) {
    const apologistikaIntervals = getApologistikaIntervals(rec);

    // Αν έχουν ήδη παραχθεί απολογιστικά ζεύγη, αυτά είναι το αναγνωρισμένο
    // απολογιστικό ωράριο και πρέπει να χρησιμοποιούνται στους υπολογισμούς
    // ωρών/νύχτας/αργίας/υπερεργασίας αντί για τις raw κάρτες.
    if (apologistikaIntervals.length > 0) {
        return apologistikaIntervals;
    }

    return getCardIntervals(rec, ergazomenos);
}

function getEffectiveDailyWorkMinutesForApologistika(rec, ergazomenos = null) {
    return getEffectiveWorkIntervalsForApologistika(rec, ergazomenos).reduce(
        (total, interval) => total + Math.max(0, interval.end - interval.start),
        0
    );
}

// ============================================================
// Intervals που χρησιμοποιούνται αποκλειστικά για payroll buckets
// (νύχτα, αργίες, πρόσθετη εργασία, υπερεργασία, υπερωρίες).
//
// Κανόνας:
// - Αν υπάρχει ελλιπές ζεύγος, χρησιμοποιούμε μόνο τα ανεξάρτητα πλήρη
//   ζεύγη. Δεν μαντεύουμε την ώρα που λείπει και δεν συνδέουμε διαφορετικά
//   slots μεταξύ τους.
// - Με πλήρεις κάρτες χρησιμοποιούμε τις πραγματικές κάρτες και μόνο ως
//   fallback ήδη έγκυρα απολογιστικά διαστήματα.
// ============================================================


function getPayrollDailyWorkMinutes(rec, ergazomenos = null) {
    return getPayrollCalculationIntervals(rec, ergazomenos).reduce(
        (total, interval) => total + Math.max(0, interval.end - interval.start), 0
    );
}

// Preserve the pre-Stage-2 operation input for employees outside this feature.
// Newly selected authority metadata is still available to the leave derivation.
function approvedLeaveCalculationRow(row, fact, timeShift) {
    if (fact?.arrangementEffective || timeShift?.arrangementEffective || row.egkekrimenh_oroadeia_apologistika === true) return row;
    const addedAuthorityFields = new Set(['kathgoria_ergasias', 'adeia_apologistika',
        'kathgoria_adeias_apologistika', 'orphan_card_resolution']);
    return Object.fromEntries(Object.entries(row).filter(([field]) => !addedAuthorityFields.has(field)));
}

function checkOresApoysias(context) {
    if (context.approvedTimeShift?.shortageMinutes > 0) {
        const remainder = context.approvedTimeShift.unexplainedMinutes;
        const tolerance = Number(context.proorhApoxorhshMinutes) || 0;
        return {
            ores_ergasias_apologistika: +(getPayrollDailyWorkMinutes(context.rec, context.ergazomenos) / 60).toFixed(2),
            ores_apoysias_apologistika: remainder > tolerance ? +(remainder / 60).toFixed(2) : 0
        };
    }
    if (context.approvedHourlyLeave?.creditedMinutes > 0) {
        const remainder = context.approvedHourlyLeave.unexplainedMinutes;
        const tolerance = Number(context.proorhApoxorhshMinutes) || 0;
        return {
            ores_ergasias_apologistika: +(getPayrollDailyWorkMinutes(context.rec, context.ergazomenos) / 60).toFixed(2),
            ores_apoysias_apologistika: remainder > tolerance ? +(remainder / 60).toFixed(2) : 0
        };
    }
    const { rec, ergazomenos, proorhApoxorhshMinutes } = context;

    // ============================================================
    // Έλεγχος αν υπάρχουν καθόλου κάρτες εργασίας.
    // Αν ΟΛΑ τα πεδία καρτών είναι κενά ή null,
    // τότε δεν υπολογίζουμε ούτε ώρες εργασίας ούτε απουσίες.
    // ============================================================
    const cardFields = [
        rec.cards_apo_ora_01,
        rec.cards_apo_ora_02,
        rec.cards_apo_ora_03,
        rec.cards_eos_ora_01,
        rec.cards_eos_ora_02,
        rec.cards_eos_ora_03
    ];

    const hasAnyCardTime = cardFields.some(
        (value) => value !== null && value !== undefined && String(value).trim() !== ''
    );

    if (!hasAnyCardTime) {
        return {
            ores_ergasias_apologistika: 0,
            ores_apoysias_apologistika: 0
        };
    }

    // ============================================================
    // b = Προδηλωμένες ώρες ημέρας.
    // Από τα ζεύγη apo/eos ή fallback στο rec.ores_ergasias.
    // ============================================================
    const declaredMinutes = getDailyDeclaredMinutes(rec);
    const declaredHours = toHours(declaredMinutes);

    // ============================================================
    // Οι πραγματικές ώρες προέρχονται από τα ίδια καθαρά χρονικά διαστήματα
    // που χρησιμοποιούν νύχτα, αργίες και υπερωρίες. Το μικτό πεδίο καρτών
    // παραμένει αμετάβλητο και δεν αφαιρείται δεύτερη φορά διάρκεια.
    const effectiveCardsHours = getPayrollDailyWorkMinutes(rec, ergazomenos) / 60;

    // ============================================================
    // d = Επιτρεπόμενη πρόωρη αποχώρηση σε ώρες.
    // Από CompanyModel.xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta.
    // Έρχεται εδώ ως proorhApoxorhshMinutes.
    // ============================================================
    const toleranceHours = (Number(proorhApoxorhshMinutes) || 0) / 60;

    // ============================================================
    // f = ores_apoysias_apologistika
    //
    // if (e >= b) -> f = 0
    // if (e < b)  -> αν (b - e) > d τότε f = b - e, αλλιώς f = 0
    // ============================================================
    const absenceDiff = declaredHours - effectiveCardsHours;

    const absenceHours =
        declaredHours > 0 && absenceDiff > toleranceHours ? +absenceDiff.toFixed(2) : 0;

    // ============================================================
    // Αυτός ο βοηθητικός υπολογισμός ενημερώνει αποκλειστικά εργασία και απουσία.
    // Δεν πειράζει:
    // - υπερεργασίες
    // - νόμιμες υπερωρίες
    // - παράνομες υπερωρίες
    // - apo_ora_yperories / eos_ora_yperories
    //
    // Οι παραπάνω κατηγορίες υπολογίζονται από τις εξειδικευμένες υπηρεσίες
    // ημερήσιας ταξινόμησης και ανάλυσης αποδοχών.
    // ============================================================
    return {
        ores_ergasias_apologistika: +effectiveCardsHours.toFixed(2),
        ores_apoysias_apologistika: absenceHours
    };
}

function mmToPoints(mm) {
    return parseFloat(mm * 2.834645669);
}

async function generatePDF(_company, companyName, employees, hmeromhniesArgion) {
    const doc = new PDFDocument({
        size: 'A4',
        margins: {
            top: mmToPoints(10),
            left: mmToPoints(10),
            right: mmToPoints(10),
            bottom: mmToPoints(10)
        }
    });

    const currentTimeInMs = Date.now();
    const fileName = `263${_company[0]._id}${currentTimeInMs}.pdf`;
    const outputPath = path.join(__dirname, '..', '..', '..', 'public', 'pdf', fileName);
    const readPath = path.join(
        __dirname,
        '..',
        '..',
        '..',
        'public',
        'txt',
        '263-Parathrhseis Elegxoy.txt'
    );

    const writeStream = fs.createWriteStream(outputPath);
    doc.pipe(writeStream);

    let currentPage = 1;
    const fullWidth = mmToPoints(190); // max printable width
    const nameWidthInPoints = mmToPoints(80);
    const pageHeight = mmToPoints(297) - mmToPoints(10);
    const rightMargin = mmToPoints(10);

    const addHeader = (doc, companyName) => {
        const x = mmToPoints(10);
        const y = mmToPoints(10);
        const pageWidth = mmToPoints(200);

        doc.fontSize(8)
            .font('./fonts/JetBrainsMono/JetBrainsMono-Bold.ttf')
            .fillColor('blue')
            .text(companyName, x, y, { align: 'left', width: 500 })
            .fillColor('black');

        const now = new Date();
        const dateStr = now.toLocaleDateString('el-GR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        });
        const timeStr = now.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit' });

        const printedText = `Εκτυπώθηκε την ${dateStr} ${timeStr}`;

        doc.fontSize(7)
            .font('./fonts/JetBrainsMono/JetBrainsMono-Regular.ttf')
            .fillColor('gray')
            .text(printedText, x, y, { align: 'right', width: pageWidth - x })
            .fillColor('black');

        const lineY = y + mmToPoints(5);
        doc.moveTo(x, lineY)
            .strokeColor('grey')
            .lineTo(mmToPoints(200), lineY)
            .lineWidth(0.5)
            .stroke()
            .strokeColor('black')
            .fillColor('black');
    };

    const addFooter = (doc, pageNumber) => {
        const pageWidth = mmToPoints(200);
        const pageHeight = mmToPoints(297);
        const rightMargin = mmToPoints(10);
        const leftMargin = mmToPoints(10);
        const bottomMargin = mmToPoints(5);
        const y = pageHeight - bottomMargin - leftMargin;
        const lineY = pageHeight - mmToPoints(16);

        doc.moveTo(leftMargin, lineY)
            .strokeColor('grey')
            .lineTo(pageWidth, lineY)
            .lineWidth(0.5)
            .stroke();

        const currentYear = new Date().getFullYear();
        const footerText = `© 2009-${currentYear} WebPayrollSolutions.com * Τηλ. 2421056825 * Κιν. 6972012650 * eMail support@WebPayrollSolutions.com`;

        doc.fontSize(7)
            .fillColor('gray')
            .text(footerText, leftMargin, y, { align: 'left' })
            .fontSize(8)
            .text(`Σελ. ${pageNumber}`, pageWidth - rightMargin - mmToPoints(17.64), y, {
                align: 'right'
            });

        doc.fillColor('black');
    };

    const checkPageChange = (doc, contentHeight) => {
        if (doc.y + contentHeight > pageHeight) {
            addFooter(doc, currentPage);
            doc.addPage();
            currentPage++;
            addHeader(doc, companyName);
        }
    };

    // ========== ΕΚΤΥΠΩΣΗ ΠΕΡΙΕΧΟΜΕΝΟΥ ==========
    addHeader(doc, companyName);

    doc.moveDown(mmToPoints(0.5));
    doc.fontSize(12)
        .font('./fonts/JetBrainsMono/JetBrainsMono-Bold.ttf')
        .text(
            'ΑΠΟΤΕΛΕΣΜΑΤΑ ΕΛΕΓΧΟΥ ΜΕΤΑ ΤΗΝ ΕΠΕΞΕΡΓΑΣΙΑ ΤΩΝ ΨΗΦΙΑΚΩΝ ΩΡΑΡΙΩΝ ΚΑΙ ΤΩΝ ΚΑΡΤΩΝ ΕΡΓΑΣΙΑΣ',
            { align: 'center' }
        );

    doc.moveDown(mmToPoints(0.4));

    const txtContent = await fs.promises.readFile(readPath, 'utf8');
    doc.fontSize(9)
        .font('./fonts/JetBrainsMono/JetBrainsMono-Regular.ttf')
        .text(txtContent, {
            align: 'justify',
            indent: mmToPoints(10),
            height: mmToPoints(25),
            ellipsis: true
        });

    doc.moveDown((0.5 * 72) / 25.4);

    for (const employee of employees) {
        const startY = doc.y;
        const textX = mmToPoints(10);

        doc.fontSize(11)
            .font('./fonts/JetBrainsMono/JetBrainsMono-Regular.ttf')
            .text(employee.onomateponymo, textX, startY, {
                width: nameWidthInPoints,
                align: 'left'
            });

        const formatDate = (dateStr) => {
            const [d, m, y] = dateStr.split(/[\/\-]/).map((x) => x.padStart(2, '0'));
            return `${d}/${m}/${y}`;
        };

        const combinedText = Array.isArray(employee.hmeromhnies)
            ? employee.hmeromhnies
                  .map((h) => {
                      const normalized = formatDate(h.trim());
                      return hmeromhniesArgion.includes(normalized) ? `${h} Αργία` : h;
                  })
                  .join(', ')
            : '';

        const textStartY = doc.y;
        const textHeight = doc.heightOfString(combinedText, {
            width: fullWidth,
            align: 'left'
        });

        checkPageChange(doc, textHeight);

        doc.fontSize(8)
            .font('./fonts/JetBrainsMono/JetBrainsMono-Regular.ttf')
            .text(combinedText, textX, textStartY, {
                width: fullWidth,
                align: 'left'
            });

        doc.moveDown((3 / 25.4) * 72);
        const y = doc.y - 80;
        doc.moveTo(mmToPoints(10), y)
            .lineTo(mmToPoints(200) - rightMargin, y)
            .lineWidth(0.5)
            .stroke();

        doc.moveDown(14.17323);
    }

    addFooter(doc, currentPage);

    // return new Promise((resolve, reject) => {
    //     doc.end();
    //     _pdfUrlPath = `/pdf/${fileName}`;
    //     writeStream.on('finish', () => resolve(`/pdf/${fileName}`));
    //     writeStream.on('error', reject);
    // });

    return new Promise((resolve, reject) => {
        doc.end();
        const url = `/pdf/${fileName}`; // ✔ προσωρινή μεταβλητή
        writeStream.on('finish', () => {
            _pdfUrlPath = url; // ✔ ορίζεται ΜΟΛΙΣ τελειώσει το γράψιμο
            resolve(url);
        });
        writeStream.on('error', reject);
    });
}

// =======================================================================================================

// ============================================================================
// REVIEW EXPORT HELPERS - Excel/PDF grouped exports
// ============================================================================
function reviewNum(value) {
    const n = Number(String(value ?? 0).replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
}
function reviewHours(value) {
    return reviewNum(value).toFixed(2);
}
function reviewDateOnly(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
function reviewDateWithDay(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const days = ['Κυ', 'Δε', 'Τρ', 'Τε', 'Πε', 'Πα', 'Σα'];
    return `${days[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
function reviewInterval(row, apoField, eosField) {
    const apo = String(row?.[apoField] || '').trim();
    const eos = String(row?.[eosField] || '').trim();
    return apo || eos ? `${apo || ''}-${eos || ''}` : '';
}
function reviewIntervals(row, apoPrefix, eosPrefix, suffix = '') {
    return [1, 2, 3]
        .map((n) => String(n).padStart(2, '0'))
        .map((p) => reviewInterval(row, `${apoPrefix}_${p}${suffix}`, `${eosPrefix}_${p}${suffix}`))
        .filter(Boolean)
        .join(' / ');
}

function reviewHasCardEvidence(row = {}) {
    return (
        reviewNum(row.cards_ores_ergasias) > 0 ||
        [1, 2, 3].some((n) => {
            const p = String(n).padStart(2, '0');
            return Boolean(
                String(row[`cards_apo_ora_${p}`] || '').trim() ||
                String(row[`cards_eos_ora_${p}`] || '').trim()
            );
        })
    );
}

function reviewHasDeclaredWorkEvidence(row = {}) {
    return (
        reviewNum(row.ores_ergasias) > 0 ||
        Boolean(reviewIntervals(row, 'apo_ora', 'eos_ora'))
    );
}

function reviewEffectiveKathgoria(row = {}) {
    const apologistiki = String(row.kathgoria_ergasias_apologistika || '').trim();
    return apologistiki || String(row.kathgoria_ergasias || '').trim();
}

function normalizeReviewNonFullNonWorkRow(row = {}, effectiveProfile = {}, phaseCode = '') {
    const declaredKathgoria = String(
        row.kathgoria_ergasias_original ?? row.kathgoria_ergasias ?? ''
    ).trim();
    const apologistikiKathgoria = String(row.kathgoria_ergasias_apologistika || '').trim();
    const reviewPhaseCode = String(phaseCode || '').trim();
    const hasCards = reviewHasCardEvidence(row);
    const hasNoCards = !hasCards;
    const noWorkSemantic = resolveNoWorkDaySemanticFromWorkTerms(effectiveProfile);
    const isNonWorkPhase = noWorkSemantic.status === 'RESOLVED' &&
        noWorkSemantic.classification === 'NON_WORK';

    // Δηλωμένη εργασία + κάρτες αποκλείουν το «ΜΕ» σε κάθε ημερήσια φάση.
    // Καθαρίζεται και στην απόκριση ώστε παλιά δεδομένα να μη φαίνονται λάθος
    // πριν από τον επόμενο επανυπολογισμό.
    if (
        reviewHasDeclaredWorkEvidence(row) &&
        hasCards &&
        apologistikiKathgoria === 'ΜΕ'
    ) {
        return {
            ...row,
            kathgoria_ergasias_apologistika: '',
            repo_apologistika: false,
            review_phase_code: reviewPhaseCode,
            review_kathestos_code: reviewPhaseCode
        };
    }

    // Σε ημερήσια μερική/εκ περιτροπής φάση, το προδηλωμένο «ΜΕ» χωρίς
    // κάρτες είναι ήδη η ορθή κατάσταση «ΜΗ ΕΡΓΑΣΙΑ». Δεν αποτελεί
    // απολογιστική μεταβολή, επομένως η απολογιστική στήλη μένει ουδέτερη.
    if (
        isNonWorkPhase &&
        declaredKathgoria === 'ΜΕ' &&
        hasNoCards &&
        (apologistikiKathgoria === 'ΑΝ' || apologistikiKathgoria === 'ΜΕ')
    ) {
        return {
            ...row,
            kathgoria_ergasias_apologistika: '',
            repo_apologistika: false,
            review_phase_code: reviewPhaseCode,
            review_kathestos_code: reviewPhaseCode
        };
    }

    if (
        isNonWorkPhase &&
        declaredKathgoria === 'ΕΡΓ' &&
        hasNoCards &&
        apologistikiKathgoria === 'ΑΝ'
    ) {
        return {
            ...row,
            kathgoria_ergasias_apologistika: 'ΜΕ',
            review_phase_code: reviewPhaseCode,
            review_kathestos_code: reviewPhaseCode
        };
    }

    return {
        ...row,
        review_phase_code: reviewPhaseCode,
        review_kathestos_code: reviewPhaseCode
    };
}

function prepareWeeklyHrStage2LifecycleRow({ row = {}, effectiveProfile = {},
    reviewPhaseCode = '' } = {}) {
    // Empty legacy daily snapshots must not hide the explicitly provisional profile.
    const dailyEmploymentType = String(row.kathestos_apasxolhshs_hmeras ?? '').trim()
        ? row.kathestos_apasxolhshs_hmeras : undefined;
    if (effectiveProfile.history_terms_unavailable === true) return { ...row,
        history_terms_unavailable: true,
        legacy_fallback_status: effectiveProfile.legacy_fallback_status,
        assumed_work_terms: effectiveProfile.assumed_work_terms,
        history_warning: effectiveProfile.history_warning,
        unavailable_financial_fields: effectiveProfile.unavailable_financial_fields,
        all_financial_results_documented: false,
        effective_profile_date: effectiveProfile.review_date || dateKeyUtc(row.hmeromhnia),
        effective_profile_istoriko_id: effectiveProfile.profile_history_id || effectiveProfile.istorikoId || null,
        effective_profile_source: effectiveProfile.resolution_source || effectiveProfile.source,
        effective_weekly_workdays: effectiveProfile.hmeres_ergasias_ebdomadas,
        effective_weekly_hours: effectiveProfile.ores_ergasias_ebdomadas,
        effective_daily_hours: effectiveProfile.mo_oron_hmerhsias_ergasias,
        effective_kathestos_apasxolhshs: dailyEmploymentType ?? effectiveProfile.kathestos_apasxolhshs,
        effective_typos_apasxolhshs: dailyEmploymentType ?? effectiveProfile.typos_apasxolhshs,
        effective_typos_ebdomadas: effectiveProfile.typos_ebdomadas,
        effective_daily_employment_source: effectiveProfile.daily_employment_snapshot_source || '',
        effective_daily_employment_effective_from: effectiveProfile.hmeromhnia_isxyos_oron_ergasias_apo ||
            effectiveProfile.hmeromhnia_allaghs_orarioy_apo || null,
        effective_is_full_time: null, effective_hourly_rate: null,
        effective_profile_resolution_blocked: false,
        effective_profile_company_id: effectiveProfile.profile_company_id,
        effective_profile_employee_id: effectiveProfile.profile_employee_id };
    const normalizedRow = normalizeReviewNonFullNonWorkRow(
        row, effectiveProfile, reviewPhaseCode);
    const effectiveKathgoria = getEffectiveKathgoriaErgasias(normalizedRow);
    const explicitEmploymentCode = normalizeReviewEmploymentType(
        effectiveProfile.kathestos_apasxolhshs
    ) || normalizeReviewEmploymentType(effectiveProfile.typos_apasxolhshs);
    const authoritativeEmploymentCode = explicitEmploymentCode;
    return { ...normalizedRow,
        unavailable_financial_fields: effectiveProfile.unavailable_financial_fields,
        all_financial_results_documented: effectiveProfile.all_financial_results_documented,
        review_rest_state: resolveReviewRestState(row),
        kathgoria_ergasias_original: normalizedRow.kathgoria_ergasias || '',
        // Presentation can neutralize an unchanged declared ME. Freshness must
        // still compare the persisted classification reviewed by HR.
        kathgoria_ergasias_apologistika_original:
            row.kathgoria_ergasias_apologistika_original ?? row.kathgoria_ergasias_apologistika ?? '',
        repo_apologistika_original: row.repo_apologistika_original ?? row.repo_apologistika ?? false,
        kathgoria_ergasias: effectiveKathgoria,
        kathgoria_ergasias_effective: effectiveKathgoria,
        effective_is_full_time: resolveReviewIsFullTimeProfile(effectiveProfile),
        effective_kathestos_apasxolhshs: authoritativeEmploymentCode,
        effective_typos_apasxolhshs: authoritativeEmploymentCode,
        effective_typos_ebdomadas: effectiveProfile.typos_ebdomadas || '',
        effective_weekly_workdays:
            Number(effectiveProfile.hmeres_ergasias_ebdomadas) || 0,
        effective_weekly_hours: Number(effectiveProfile.ores_ergasias_ebdomadas) || 0,
        effective_daily_hours: Number(effectiveProfile.mo_oron_hmerhsias_ergasias) || 0,
        effective_sixth_day_rate:
            effectiveProfile.pososto_prosayxhshs_6hs_hmeras ?? null,
        effective_special_category: effectiveProfile.eidikh_kathgoria_ergazomenoy || '',
        effective_special_case: effectiveProfile.eidikh_periptosh || '',
        effective_hourly_rate: effectiveProfile.pragmatikoOromisthio ?? null,
        effective_profile_source:
            effectiveProfile.resolution_source || effectiveProfile.source || '',
        effective_daily_employment_source:
            effectiveProfile.daily_employment_snapshot_source || '',
        effective_daily_employment_effective_from:
            effectiveProfile.hmeromhnia_isxyos_oron_ergasias_apo ||
            effectiveProfile.hmeromhnia_allaghs_orarioy_apo || null,
        effective_profile_resolution_blocked: effectiveProfile.resolution_blocked === true,
        effective_profile_resolution_reason: effectiveProfile.resolution_reason || '',
        effective_profile_company_id: effectiveProfile.profile_company_id || null,
        effective_profile_employee_id: effectiveProfile.profile_employee_id || null,
        effective_schedule_phase_code: reviewPhaseCode,
        effective_profile_date: getProfileDateForDeviation(
            effectiveProfile, normalizedRow.hmeromhnia),
        effective_profile_istoriko_id: effectiveProfile.istorikoId || null };
}

function weeklyHrStage2LifecycleProfileFromRow(row = {}) {
    return { history_terms_unavailable: row.history_terms_unavailable === true ||
        row.effective_profile_source === 'LEGACY_HISTORY_UNAVAILABLE',
        legacy_fallback_status: row.legacy_fallback_status,
        assumed_work_terms: row.assumed_work_terms,
        history_warning: row.history_warning,
        unavailable_financial_fields: row.unavailable_financial_fields,
        all_financial_results_documented: row.all_financial_results_documented,
        review_date: row.effective_profile_date,
        profile_history_id: row.effective_profile_istoriko_id,
        istorikoId: row.effective_profile_istoriko_id,
        pragmatikoOromisthio: row.effective_hourly_rate,
        hmeres_ergasias_ebdomadas: row.effective_weekly_workdays,
        ores_ergasias_ebdomadas: row.effective_weekly_hours,
        mo_oron_hmerhsias_ergasias: row.effective_daily_hours,
        kathestos_apasxolhshs: row.effective_kathestos_apasxolhshs,
        typos_apasxolhshs: row.effective_typos_apasxolhshs,
        typos_ebdomadas: row.effective_typos_ebdomadas,
        pososto_prosayxhshs_6hs_hmeras: row.effective_sixth_day_rate,
        eidikh_kathgoria_ergazomenoy: row.effective_special_category,
        eidikh_periptosh: row.effective_special_case,
        source: row.effective_profile_source,
        resolution_source: row.effective_profile_source,
        daily_employment_snapshot_source: row.effective_daily_employment_source || '',
        hmeromhnia_isxyos_oron_ergasias_apo:
            row.effective_daily_employment_effective_from || null,
        resolution_blocked: row.effective_profile_resolution_blocked === true,
        resolution_reason: row.effective_profile_resolution_reason || '',
        profile_company_id: row.effective_profile_company_id || null,
        profile_employee_id: row.effective_profile_employee_id || null };
}

function resolveWeeklyHrSearchDailyProfile({ row = {}, employee = {}, istorikoRows = [],
    resolveProfileForDate = null } = {}) {
    return getDailyRepoProfileInfo({ row, istorikoRows, ergazomenos: employee,
        resolveProfileForDate }).profile;
}

function findReviewOperationalPhaseForDate(phases = [], dateKey = '') {
    if (!dateKey) return null;

    return (
        phases.find((phase) => {
            const apoKey = String(phase?.apo || '').slice(0, 10);
            const eosKey = String(phase?.eos || '').slice(0, 10);
            return apoKey && eosKey && dateKey >= apoKey && dateKey <= eosKey;
        }) || null
    );
}

async function buildReviewPhaseContextByKodikos({
    team,
    company_kod,
    kodikoi = [],
    ypokatasthma = '',
    periodStart,
    periodEnd,
    employeeByCode = null,
    contractStatusHistoryByEmployee = null,
    workingTermsHistoryByEmployee = null,
    rowsByEmployee = null
}) {
    const phaseContextByKodikos = new Map();

    if (!team || !company_kod || !periodStart || !periodEnd || kodikoi.length === 0) {
        return phaseContextByKodikos;
    }

    const apo = dateKeyUtc(periodStart);
    const eos = dateKeyUtc(periodEnd);

    await Promise.all(
        kodikoi.map(async (kodikos) => {
            const key = String(kodikos || '').trim();
            if (!key) return;

            try {
                const phaseContext = await phaseDetectorService.detectPayrollPhasesForDateRange({
                    team,
                    company_kod,
                    kodikos: key,
                    ypokatasthma,
                    apo,
                    eos,
                    ...(employeeByCode && contractStatusHistoryByEmployee &&
                        workingTermsHistoryByEmployee && rowsByEmployee ? {
                        preparedContext: {
                            employee: employeeByCode.get(key) || null,
                            contractStatusHistoryRows:
                                contractStatusHistoryByEmployee.get(key) || [],
                            workingTermsHistoryRows:
                                workingTermsHistoryByEmployee.get(key) || [],
                            rows: rowsByEmployee.get(key) || []
                        }
                    } : {})
                });
                phaseContextByKodikos.set(key, phaseContext);
            } catch (error) {
                if (pendingResultResponse(error)) throw error;
                console.error(
                    '[buildReviewPhaseContextByKodikos] phase detection failed:',
                    key,
                    error.message
                );
            }
        })
    );

    return phaseContextByKodikos;
}

function getReviewPhaseCodeForRow(row = {}, phaseContextByKodikos = new Map()) {
    const key = String(row.kodikos || '').trim();
    const phaseContext = phaseContextByKodikos.get(key);
    const phases = Array.isArray(phaseContext?.operationalPhases)
        ? phaseContext.operationalPhases
        : [];
    const phase = findReviewOperationalPhaseForDate(phases, dateKeyUtc(row.hmeromhnia));

    return String(phase?.detectedKathestosCode || '').trim();
}

function reviewIsFullTimeProfile(row = {}) {
    if (
        row.effective_is_full_time === true ||
        row.effective_is_full_time === 'true' ||
        row.effective_is_full_time === 1 ||
        row.effective_is_full_time === '1'
    ) {
        return true;
    }
    if (
        row.effective_is_full_time === false ||
        row.effective_is_full_time === 'false' ||
        row.effective_is_full_time === 0 ||
        row.effective_is_full_time === '0'
    ) {
        return false;
    }

    const reviewPhaseCode = String(row.review_phase_code ?? row.review_kathestos_code ?? '').trim();
    return resolveReviewIsFullTimeProfile(
        {
            kathestos_apasxolhshs:
                row.effective_kathestos_apasxolhshs ?? row.kathestos_apasxolhshs,
            typos_apasxolhshs:
                row.effective_typos_apasxolhshs ?? row.typos_apasxolhshs,
            hmeres_ergasias_ebdomadas:
                row.effective_weekly_workdays ?? row.hmeres_ergasias_ebdomadas,
            ores_ergasias_ebdomadas:
                row.effective_weekly_hours ?? row.ores_ergasias_ebdomadas,
            mo_oron_hmerhsias_ergasias:
                row.effective_daily_hours ?? row.mo_oron_hmerhsias_ergasias
        },
        reviewPhaseCode
    );
}

function reviewLeaveProvenance(row = {}) {
    const persisted = String(row.leave_provenance || '').trim();
    return persisted || classifyLeaveProvenance(row);
}

function reviewProgramDisplay(row = {}) {
    const isDeclaredRestOrNonWork =
        row.apologistiko_biblio !== true &&
        reviewNum(row.ores_ergasias) === 0 &&
        reviewNum(row.cards_ores_ergasias) === 0;

    if (!isDeclaredRestOrNonWork) {
        return { text: reviewIntervals(row, 'apo_ora', 'eos_ora') || '-', type: '' };
    }

    if (reviewIsFullTimeProfile(row)) {
        return { text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ', type: 'declared_repo' };
    }

    return { text: 'ΜΗ ΕΡΓΑΣΙΑ', type: 'non_work' };
}

function reviewApologistikoDisplay(row = {}) {
    const effectiveKathgoria = reviewEffectiveKathgoria(row);
    const hasCards = reviewHasCardEvidence(row);
    const hasNoCards = !hasCards;
    const isFullTimeProfile = reviewIsFullTimeProfile(row);

    const persistedCategory = String(
        row.kathgoria_ergasias_apologistika || ''
    ).trim();
    const declaredCategory = String(
        row.kathgoria_ergasias_original ?? row.kathgoria_ergasias ?? ''
    ).trim();
    const intervals = reviewIntervals(row, 'apo_ora', 'eos_ora', '_apologistika');

    if (
        persistedCategory === 'ΜΕ' &&
        reviewHasDeclaredWorkEvidence(row) &&
        hasCards
    ) {
        return intervals
            ? { text: intervals, type: 'apologistiko' }
            : { text: '-', type: '' };
    }

    // Το προδηλωμένο «ΜΕ» χωρίς κάρτες αποτυπώνεται αποκλειστικά στη
    // στήλη Προδηλωμένο. Δεν επαναλαμβάνεται ως απολογιστική μεταβολή.
    if (
        declaredCategory === 'ΜΕ' &&
        hasNoCards &&
        !reviewIntervals(row, 'apo_ora', 'eos_ora', '_apologistika') &&
        (persistedCategory === '' || persistedCategory === 'ΑΝ' || persistedCategory === 'ΜΕ')
    ) {
        return { text: '-', type: '' };
    }
    if (
        row.repo_apologistika === true ||
        (
            persistedCategory === 'ΑΝ' &&
            row.apologistiko_biblio === true &&
            hasNoCards &&
            isFullTimeProfile
        )
    ) {
        return { text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ', type: 'repo' };
    }

    if (
        row.apologistiko_biblio === true &&
        effectiveKathgoria === 'ΑΝ' &&
        hasNoCards &&
        isFullTimeProfile
    ) {
        return { text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ', type: 'repo' };
    }

    if (
        row.apologistiko_biblio === true &&
        (effectiveKathgoria === 'ΜΕ' ||
            (effectiveKathgoria === 'ΑΝ' && !isFullTimeProfile)) &&
        hasNoCards
    ) {
        return { text: 'ΜΗ ΕΡΓΑΣΙΑ', type: 'non_work' };
    }

    if ([LEAVE_PROVENANCE.POSSIBLE_LEAVE, LEAVE_PROVENANCE.AUTO_CALCULATED_LEAVE]
        .includes(reviewLeaveProvenance(row))) {
        return { text: 'ΠΙΘΑΝΗ ΑΔΕΙΑ', type: 'adeia_suggestion' };
    }

    if (!persistedCategory) {
        const noCardsDisplayStatus = String(row.noCardsDisplayStatus || '').trim();
        if (noCardsDisplayStatus === 'ΑΔΕΙΑ' || noCardsDisplayStatus === 'ΑΡΓΙΑ') {
            return {
                text: noCardsDisplayStatus,
                type: `no_cards_${noCardsDisplayStatus}`
            };
        }
    }

    if (intervals) return { text: intervals, type: 'apologistiko' };
    if (persistedCategory) return { text: persistedCategory, type: 'persisted' };

    if (String(row.kathgoria_adeias_apologistika || '').trim()) {
        return { text: '-', type: 'adeia_suggestion' };
    }

    return { text: '-', type: '' };
}

function reviewEmploymentTypeLabel(value) {
    const v = String(value ?? '').trim();
    if (v === '0') return 'Πλήρης';
    if (v === '1') return 'Μερική';
    if (v === '2') return 'Εκ Περιτροπής';
    return v || '-';
}

function buildReviewDeviationsFilter(req) {
    const filter = { team: req.session.userTeam, company_kod: req.session.companyInUse };
    const { apo_hmeromhnia, eos_hmeromhnia, ypokatasthma, kodikos } = req.query;

    if (apo_hmeromhnia && eos_hmeromhnia) {
        filter.period_apo = asDateOnlyUtc(`${apo_hmeromhnia}T00:00:00.000Z`);
        filter.period_eos = asDateOnlyUtc(`${eos_hmeromhnia}T23:59:59.999Z`, true);
    }

    if (ypokatasthma && String(ypokatasthma).trim() !== '') {
        filter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
    }

    if (kodikos && String(kodikos).trim() !== '') {
        filter.kodikos = String(kodikos).trim();
    }

    return filter;
}

function mapDeviationForReviewExport(d = {}) {
    return {
        _id: d._id,
        ypokatasthma: d.ypokatasthma || '',
        kodikos: d.kodikos || '',
        eponymo: d.eponymo || '',
        onoma: d.onoma || '',
        week_apo: d.week_apo,
        week_eos: d.week_eos,
        weekStart: dateKeyUtc(d.week_apo),
        weekEnd: dateKeyUtc(d.week_eos),
        expected_repo: Number(d.expected_repo || 0),
        actual_repo: Number(d.actual_repo || 0),
        missing_repo: Number(d.missing_repo || 0),
        ...(d.status ? { status: d.status } : {}),
        ...(Array.isArray(d.reasons) ? { reasons: [...d.reasons] } : {}),
        profile_changed_inside_week: d.profile_changed_inside_week === true,
        excess_repo: Number(d.excess_repo || 0),
        effective_expected_repo: Number(
            d.effective_expected_repo ?? d.expected_repo ?? 0
        ),
        effective_weekly_workdays: Number(d.effective_weekly_workdays || 0),
        expected_repo_source: d.expected_repo_source || '',
        effective_typos_apasxolhshs: d.effective_typos_apasxolhshs || '',
        effective_profile_source: d.effective_profile_source || '',
        effective_profile_date: d.effective_profile_date,
        previous_typos_apasxolhshs: d.previous_typos_apasxolhshs || '',
        previous_profile_date: d.previous_profile_date,
        deviation_type: d.deviation_type || '',
        note: d.note || ''
    };
}

function reviewDeviationProfileText(dev = {}) {
    const repo = dev.effective_expected_repo ?? dev.expected_repo ?? '';
    const type = reviewEmploymentTypeLabel(dev.effective_typos_apasxolhshs);
    const parts = [];
    if (dev.profile_changed_inside_week) parts.push('Τελικό προφίλ εβδομάδας');
    if (type && type !== '-') parts.push(type);
    if (dev.effective_weekly_workdays) {
        parts.push(`${dev.effective_weekly_workdays} συμβατικές ημέρες εργασίας`);
    }
    parts.push(`${repo} αναμενόμενες ημέρες μη εργασίας`);
    if (dev.effective_profile_date)
        parts.push(`Ισχύει από: ${reviewDateOnly(dev.effective_profile_date)}`);
    return parts.join(' | ');
}

function reviewDeviationNoteText(dev = {}) {
    if (dev.profile_changed_inside_week) {
        const excess = Number(dev.actual_repo || 0) - Number(dev.expected_repo || 0);
        return [
            'Αλλαγή όρων εργασίας μέσα στην εβδομάδα.',
            'Υπερισχύουν οι όροι εργασίας που ίσχυαν το Σάββατο.',
            excess > 0 ? `Πλεονάζοντα ρεπό: ${excess}` : '',
            dev.note || ''
        ]
            .filter(Boolean)
            .join(' ');
    }

    return dev.note || '';
}

function reviewYperergasiaTotal(row) {
    return (
        reviewNum(row.ores_yperergasias_apologistika) +
        reviewNum(row.ores_yperergasias_nyxtas_apologistika) +
        reviewNum(row.ores_yperergasias_argion_apologistika) +
        reviewNum(row.ores_yperergasias_argion_nyxtas_apologistika)
    );
}
function reviewNomimiYperoriaTotal(row) {
    return (
        reviewNum(row.ores_nominhs_yperorias_apologistika) +
        reviewNum(row.ores_nominhs_yperorias_nyxtas_apologistika) +
        reviewNum(row.ores_nominhs_yperorias_argion_apologistika) +
        reviewNum(row.ores_nominhs_yperorias_argion_nyxtas_apologistika)
    );
}
function reviewParanomiYperoriaTotal(row) {
    return (
        reviewNum(row.ores_paranomhs_yperorias_apologistika) +
        reviewNum(row.ores_paranomhs_yperorias_nyxtas_apologistika) +
        reviewNum(row.ores_paranomhs_yperorias_argion_apologistika) +
        reviewNum(row.ores_paranomhs_yperorias_argion_nyxtas_apologistika)
    );
}

function reviewPdfOvertimeBreakdown(row = {}, fieldNames = []) {
    const labels = ['Καν.', 'Νύχ.', 'Αργ.', 'Αρ.Ν'];
    const parts = fieldNames
        .map((field, index) => ({
            label: labels[index],
            value: reviewNum(row[field])
        }))
        .filter((part) => part.value !== 0);

    const total = fieldNames.reduce((sum, field) => sum + reviewNum(row[field]), 0);
    const hasSpecialComponent = fieldNames.slice(1).some((field) => reviewNum(row[field]) !== 0);

    return {
        total,
        needsBreakdown: total !== 0 && hasSpecialComponent,
        parts
    };
}

function reviewPdfYperergasiaBreakdown(row = {}) {
    return reviewPdfOvertimeBreakdown(row, [
        'ores_yperergasias_apologistika',
        'ores_yperergasias_nyxtas_apologistika',
        'ores_yperergasias_argion_apologistika',
        'ores_yperergasias_argion_nyxtas_apologistika'
    ]);
}

function reviewPdfNomimiYperoriaBreakdown(row = {}) {
    return reviewPdfOvertimeBreakdown(row, [
        'ores_nominhs_yperorias_apologistika',
        'ores_nominhs_yperorias_nyxtas_apologistika',
        'ores_nominhs_yperorias_argion_apologistika',
        'ores_nominhs_yperorias_argion_nyxtas_apologistika'
    ]);
}

function reviewPdfParanomiYperoriaBreakdown(row = {}) {
    return reviewPdfOvertimeBreakdown(row, [
        'ores_paranomhs_yperorias_apologistika',
        'ores_paranomhs_yperorias_nyxtas_apologistika',
        'ores_paranomhs_yperorias_argion_apologistika',
        'ores_paranomhs_yperorias_argion_nyxtas_apologistika'
    ]);
}
function reviewArgiaTotal(row) {
    return (
        reviewNum(row.ores_argion_prosayxhsh_apologistika) +
        reviewNum(row.ores_argion_ergasia_apologistika)
    );
}
function createReviewTotals() {
    return {
        ores_ergasias_apologistika: 0,
        ores_apoysias_apologistika: 0,
        ores_nyxtas_apologistika: 0,
        argia: 0,
        ores_prostheths_ergasias_apologistika: 0,

        // Σύνολα υπερεργασίας αναλυμένα όπως στις ημερήσιες γραμμές PDF
        ores_yperergasias_apologistika: 0,
        ores_yperergasias_nyxtas_apologistika: 0,
        ores_yperergasias_argion_apologistika: 0,
        ores_yperergasias_argion_nyxtas_apologistika: 0,
        yperergasia: 0,

        // Σύνολα νόμιμης υπερωρίας αναλυμένα όπως στις ημερήσιες γραμμές PDF
        ores_nominhs_yperorias_apologistika: 0,
        ores_nominhs_yperorias_nyxtas_apologistika: 0,
        ores_nominhs_yperorias_argion_apologistika: 0,
        ores_nominhs_yperorias_argion_nyxtas_apologistika: 0,
        nomimiYperoria: 0,

        // Σύνολα παράνομης υπερωρίας αναλυμένα όπως στις ημερήσιες γραμμές PDF
        ores_paranomhs_yperorias_apologistika: 0,
        ores_paranomhs_yperorias_nyxtas_apologistika: 0,
        ores_paranomhs_yperorias_argion_apologistika: 0,
        ores_paranomhs_yperorias_argion_nyxtas_apologistika: 0,
        paranomiYperoria: 0,
        sixthDayCount: 0,
        seventhDayCount: 0,
        sixthDayHours: 0
    };
}
function addReviewTotals(t, row) {
    t.ores_ergasias_apologistika += reviewNum(row.ores_ergasias_apologistika);
    t.ores_apoysias_apologistika += reviewNum(row.ores_apoysias_apologistika);
    t.ores_nyxtas_apologistika += reviewNum(row.ores_nyxtas_apologistika);
    t.argia += reviewArgiaTotal(row);
    t.ores_prostheths_ergasias_apologistika += reviewNum(row.ores_prostheths_ergasias_apologistika);

    t.ores_yperergasias_apologistika += reviewNum(row.ores_yperergasias_apologistika);
    t.ores_yperergasias_nyxtas_apologistika += reviewNum(row.ores_yperergasias_nyxtas_apologistika);
    t.ores_yperergasias_argion_apologistika += reviewNum(row.ores_yperergasias_argion_apologistika);
    t.ores_yperergasias_argion_nyxtas_apologistika += reviewNum(
        row.ores_yperergasias_argion_nyxtas_apologistika
    );
    t.yperergasia += reviewYperergasiaTotal(row);

    t.ores_nominhs_yperorias_apologistika += reviewNum(row.ores_nominhs_yperorias_apologistika);
    t.ores_nominhs_yperorias_nyxtas_apologistika += reviewNum(
        row.ores_nominhs_yperorias_nyxtas_apologistika
    );
    t.ores_nominhs_yperorias_argion_apologistika += reviewNum(
        row.ores_nominhs_yperorias_argion_apologistika
    );
    t.ores_nominhs_yperorias_argion_nyxtas_apologistika += reviewNum(
        row.ores_nominhs_yperorias_argion_nyxtas_apologistika
    );
    t.nomimiYperoria += reviewNomimiYperoriaTotal(row);

    t.ores_paranomhs_yperorias_apologistika += reviewNum(row.ores_paranomhs_yperorias_apologistika);
    t.ores_paranomhs_yperorias_nyxtas_apologistika += reviewNum(
        row.ores_paranomhs_yperorias_nyxtas_apologistika
    );
    t.ores_paranomhs_yperorias_argion_apologistika += reviewNum(
        row.ores_paranomhs_yperorias_argion_apologistika
    );
    t.ores_paranomhs_yperorias_argion_nyxtas_apologistika += reviewNum(
        row.ores_paranomhs_yperorias_argion_nyxtas_apologistika
    );
    t.sixthDayCount += row.policy?.classification === 'SIXTH' ? 1 : 0;
    t.seventhDayCount += row.policy?.classification === 'SEVENTH' ? 1 : 0;
    t.sixthDayHours += reviewNum(row.policy?.sixthDayHours);
    t.paranomiYperoria += reviewParanomiYperoriaTotal(row);
}
function buildProdhlomenaReviewFilter(req) {
    const filter = { team: req.session.userTeam, company_kod: req.session.companyInUse };
    const {
        apo_hmeromhnia,
        eos_hmeromhnia,
        ypokatasthma,
        kodikos,
        only_apologistiko,
        only_nyxta,
        only_argia,
        only_yperergasia
    } = req.query;
    if (apo_hmeromhnia && eos_hmeromhnia)
        filter.hmeromhnia = mongoose.trusted({
            $gte: new Date(`${apo_hmeromhnia}T00:00:00.000Z`),
            $lte: new Date(`${eos_hmeromhnia}T23:59:59.999Z`)
        });
    if (ypokatasthma && String(ypokatasthma).trim() !== '')
        filter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
    if (kodikos && String(kodikos).trim() !== '') filter.kodikos = String(kodikos).trim();
    const andFilters = [];
    if (only_apologistiko === 'true') andFilters.push({ apologistiko_biblio: true });
    if (only_nyxta === 'true')
        andFilters.push({ ores_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) });
    if (only_argia === 'true')
        andFilters.push({
            $or: [
                { ores_argion_prosayxhsh_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_argion_ergasia_apologistika: mongoose.trusted({ $gt: 0 }) },
                { kyriakes_apologistika: true },
                { argia: true }
            ]
        });
    if (only_yperergasia === 'true')
        andFilters.push({
            $or: [
                { ores_prostheths_ergasias_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_yperergasias_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_yperergasias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_yperergasias_argion_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_yperergasias_argion_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_nominhs_yperorias_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_nominhs_yperorias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_nominhs_yperorias_argion_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_nominhs_yperorias_argion_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_paranomhs_yperorias_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_paranomhs_yperorias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                { ores_paranomhs_yperorias_argion_apologistika: mongoose.trusted({ $gt: 0 }) },
                {
                    ores_paranomhs_yperorias_argion_nyxtas_apologistika: mongoose.trusted({
                        $gt: 0
                    })
                }
            ]
        });
    if (andFilters.length > 0) filter.$and = mongoose.trusted(andFilters);
    return filter;
}

function applyPostDepartureExclusionsToFilter(filter, descriptors = []) {
    if (!filter || descriptors.length === 0) return filter;
    const exclusions = descriptors.map((descriptor) => {
        const exclusion = {
            kodikos: descriptor.kodikos,
            hmeromhnia: mongoose.trusted({
                $gt: descriptor.departureEnd,
                ...(descriptor.nextHireStart ? { $lt: descriptor.nextHireStart } : {})
            })
        };
        if (descriptor.ypokatasthma) {
            exclusion.ypokatasthma = descriptor.ypokatasthma;
        }
        return exclusion;
    });
    const existing = Array.isArray(filter.$nor) ? filter.$nor : [];
    filter.$nor = mongoose.trusted([...existing, ...exclusions]);
    return filter;
}

async function applyEmploymentDepartureScopeToFilters({
    filters = [],
    team,
    companyId,
    ypokatasthma = '',
    kodikos = ''
}) {
    const lifecycle = await require('../../services/ergazomenoi/employmentReviewLifecycleScopeService')
        .loadEmploymentReviewLifecycleScope({ team, companyId, ypokatasthma, kodikos });
    for (const filter of filters) require('../../services/ergazomenoi/employmentReviewLifecycleScopeService')
        .applyEmploymentReviewLifecycleScope(filter, lifecycle.employmentScope);
    return lifecycle;
}

// PDF creation and later cache reads use the same verified lifecycle capability.
async function readReviewErganiSourceRevision(scope) {
    return readErganiSourceRevision(scope, { loadEmploymentScope: async () => {
        const { employmentScope } = await applyEmploymentDepartureScopeToFilters({
            team: scope.team, companyId: scope.company_kod, ypokatasthma: scope.ypokatasthma });
        return employmentScope;
    } });
}

async function assertReviewRowEmploymentDate({ req, row }) {
    const { employees } = await applyEmploymentDepartureScopeToFilters({
        team: req.session.userTeam, companyId: req.session.companyInUse,
        ypokatasthma: row.ypokatasthma, kodikos: row.kodikos
    });
    assertEmploymentReviewDateOwned(row.hmeromhnia, employees);
}

const REVIEW_SELECT_FIELDS = withHrDailyPreviewRowFields(
    'ergani_pipeline ' +
    'kathestos_apasxolhshs_hmeras hmeres_apoysias_apologistika ores_apoysias_base_apologistika ' +
    'team company_kod updatedAt ypokatasthma kodikos hmeromhnia kathgoria_ergasias kathgoria_ergasias_apologistika apo_ora_01 eos_ora_01 apo_ora_02 eos_ora_02 apo_ora_03 eos_ora_03 dialleima_apo_ora_01 dialleima_eos_ora_01 dialleima_apo_ora_02 dialleima_eos_ora_02 dialleima_apo_ora_03 dialleima_eos_ora_03 ores_ergasias cards_apo_ora_01 cards_eos_ora_01 cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 cards_ores_ergasias orphan_card_resolution zero_length_card_resolution hr_daily_actual_work_resolution apo_ora_01_apologistika eos_ora_01_apologistika apo_ora_02_apologistika eos_ora_02_apologistika apo_ora_03_apologistika eos_ora_03_apologistika repo adeia kathgoria_adeias ores_apoysias hr_declared_leave argia argia_apologistika perigrafh_argias apologistiko_biblio kyriakes_apologistika repo_apologistika adeia_apologistika kathgoria_adeias_apologistika astheneia astheneia_apologistika apousia_apologistika ores_ergasias_apologistika ores_pragmatikhs_ergasias_apologistika ores_adeias_pistomenes_apologistika egkekrimenh_oroadeia_apologistika ektakth_oroadeia_apologistika ektakta_diastimata_oroadeias_apologistika ores_ektakths_oroadeias_apologistika ores_argias_pistomenes_apologistika compensation_breakdown_apologistika ores_apoysias_apologistika ores_nyxtas_apologistika ores_argion_prosayxhsh_apologistika ores_argion_ergasia_apologistika ores_prostheths_ergasias_apologistika ores_yperergasias_apologistika ores_yperergasias_nyxtas_apologistika ores_yperergasias_argion_apologistika ores_yperergasias_argion_nyxtas_apologistika ores_nominhs_yperorias_apologistika ores_nominhs_yperorias_nyxtas_apologistika ores_nominhs_yperorias_argion_apologistika ores_nominhs_yperorias_argion_nyxtas_apologistika ores_paranomhs_yperorias_apologistika ores_paranomhs_yperorias_nyxtas_apologistika ores_paranomhs_yperorias_argion_apologistika ores_paranomhs_yperorias_argion_nyxtas_apologistika is_locked locked_by locked_at unlocked_by unlocked_at');

const SUSPICIOUS_SHORT_COMPANY_SELECT_FIELDS =
    'elegxos_ypopta_mikron_diastimaton_kartas ' +
    'poly_mikro_diastima_kartas_eos_lepta mikro_diastima_kartas_eos_lepta ' +
    'mikro_diastima_kartas_max_pososto_programmatos ' +
    'mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta';

async function loadHrDailyActualWorkResolutionContext({ sessionTeam, companyId, row }) {
    const [employee, histories] = await Promise.all([
        ErgazomenoiModel.findOne(finalizedEmployeeFilter({ team: sessionTeam, company_kod: companyId,
            ypokatasthma: row.ypokatasthma, kodikos: row.kodikos })).lean(),
        readOperationalHistory(IstorikoProslhpseonAllagonModel.find({ team: sessionTeam,
            company_kod: companyId, kodikos: row.kodikos })
            .select(CANONICAL_HISTORY_SELECT_FIELDS).lean())
    ]);
    const breakConfiguration = resolveBreakConfigurationForDate(
        row.hmeromhnia, histories, employee || {});
    const effectiveEmployee = {
        ...getEffectiveEmployeeForDate(row, employee || {}, histories),
        dialleima_entos_ektos_orarioy: breakConfiguration.break_inside_schedule,
        dialleima_se_lepta: breakConfiguration.break_minutes,
        _breakConfiguration: breakConfiguration
    };
    return { effectiveEmployee, breakConfiguration };
}

async function loadSuspiciousShortCompanySettings({ team, companyId, session = null }) {
    let query = CompaniesModel.findOne({ _id: companyId, team })
        .select(SUSPICIOUS_SHORT_COMPANY_SELECT_FIELDS);
    if (session) query = query.session(session);
    return await query.lean() || {};
}

function weeklyHrApiError(code, statusCode, message) {
    return Object.assign(new Error(message), { code, statusCode });
}

function stage1HolidayEligibilityContext(holidayRecord, companyFlags = {}) {
    const resolvedOperation = typeof holidayRecord?.companyOperatesOnHoliday === 'boolean'
        ? holidayRecord.companyOperatesOnHoliday : null;
    return {
        holiday: {
            isHoliday: Boolean(holidayRecord),
            isMandatoryHoliday: holidayRecord?.ypoxreotikh_argia === true,
            isOptionalHoliday: Boolean(holidayRecord) &&
                holidayRecord?.ypoxreotikh_argia !== true,
            description: holidayRecord?.description || ''
        },
        companyFlags: {
            companyWorksOnMandatoryHoliday: resolvedOperation ??
                (companyFlags.apasxolhsh_kata_tis_argies === true),
            companyWorksOnOptionalHoliday: resolvedOperation ??
                (companyFlags.leitoyrgia_stis_mh_ypoxreotikes_argies === true)
        }
    };
}

function normalizeNaturalWeek(startValue, endValue) {
    const startKey = dateKeyUtc(startValue);
    const endKey = dateKeyUtc(endValue);
    const start = startKey ? new Date(`${startKey}T00:00:00.000Z`) : null;
    const end = endKey ? new Date(`${endKey}T00:00:00.000Z`) : null;
    if (!start || !end || start.getUTCDay() !== 1 || end.getUTCDay() !== 0 ||
        end.getTime() - start.getTime() !== 6 * 86400000) {
        throw weeklyHrApiError('INVALID_WEEK_SCOPE', 400,
            'Απαιτείται φυσική εβδομάδα Δευτέρα-Κυριακή.');
    }
    return { start, end, startKey, endKey };
}

async function loadFinalizedWeeklyHrPresentationSnapshot(req, input = {}) {
    if (!input.period_start || !input.period_end || !input.ypokatasthma) return null;
    const scope = await activeEmploymentReviewPeriodScope(req, input.ypokatasthma);
    if (dateKeyUtc(scope.period_start) !== dateKeyUtc(input.period_start) ||
        dateKeyUtc(scope.period_end) !== dateKeyUtc(input.period_end)) return null;
    const state = await getPeriodControl({ scope });
    if (state.stored_status !== 'FINALIZED') return null;
    if (!state.frozen_snapshot_id) throw frozenReadError();
    const document = await ApasxoliseisPeriodFrozenSnapshotModel.findOne({
        _id: state.frozen_snapshot_id, ...scope
    }).lean();
    if (!document?.frozen_snapshot) throw weeklyHrApiError(
        'FINALIZED_SNAPSHOT_MISSING', 409,
        'Η οριστικοποιημένη περίοδος δεν διαθέτει παγωμένο αποτέλεσμα.'
    );
    return document.frozen_snapshot;
}

async function annotateWeeklyRestUndoEvidence(rows, session = null) {
    const pending = rows.filter(row => row.is_locked === true &&
        row.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE' && row.repo_apologistika !== true);
    if (!pending.length) return rows;
    const scopes = pending.map(row => ({ team: row.team, company_kod: String(row.company_kod),
        prodhlomena_oraria_id: row._id }));
    const query = value => session ? value.session(session) : value;
    const [audits, decisions] = await Promise.all([
        query(ProdhlomenaOrariaAuditModel.find({ $or: mongoose.trusted(scopes) })).lean(),
        query(ApasxoliseisWeeklyHrWorkflowAuditModel.find({ $or: mongoose.trusted(scopes),
            action: 'STAGE3_DAILY_RESOLVED' })).lean()
    ]);
    return require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService')
        .annotateReopenedRepoUndoRows(rows, audits, decisions);
}

async function loadWeeklyHrContext({ req, input, session = null,
    presentationSnapshot = null, allowDeferredPresentation = false, presentationOnly = false,
    completePeriodSlice = false }) {
    const branch = String(input.ypokatasthma || '').trim().padStart(4, '0');
    const employeeId = String(input.employee_id || '').trim();
    const week = normalizeNaturalWeek(input.week_start, input.week_end);
    const periodScope = await activeEmploymentReviewPeriodScope(req, branch, session);
    if (!mongoose.isValidObjectId(employeeId)) {
        throw weeklyHrApiError('INVALID_WEEK_SCOPE', 400, 'Μη έγκυρη ταυτότητα εργαζομένου.');
    }
    const base = { team: req.session.userTeam, company_kod: String(req.session.companyInUse || ''),
        ypokatasthma: branch };
    const applySession = (query) => session ? query.session(session) : query;
    const liveCompanySettings = await applySession(CompaniesModel.findOne({
        _id: req.session.companyInUse, team: req.session.userTeam
    }).select('elegxos_ypopta_mikron_diastimaton_kartas ' +
        'poly_mikro_diastima_kartas_eos_lepta mikro_diastima_kartas_eos_lepta ' +
        'mikro_diastima_kartas_max_pososto_programmatos ' +
        'mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta')).lean() || {};
    const companySettings = presentationSnapshot?.policy_context
        ?.suspicious_short_card_policy || liveCompanySettings;
    const liveEmployee = await applySession(ErgazomenoiModel.findOne(finalizedEmployeeFilter({ ...base, _id: employeeId }))
        .select(`${CANONICAL_EMPLOYEE_PROFILE_FIELDS} eponymo onoma ` +
            'hmeromhnia_proslhpshs hmeromhnia_apoxorhshs afora_daneismo_ergazomenoy ' +
            'typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy ' +
            'afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth')).lean();
    if (!liveEmployee) throw weeklyHrApiError('WEEKLY_HR_EMPLOYEE_NOT_FOUND', 404,
        'Ο εργαζόμενος δεν βρέθηκε στο ενεργό εταιρικό πλαίσιο.');
    const frozenEmployee = (presentationSnapshot?.employees || []).find((candidate) =>
        String(candidate.kodikos || '') === String(liveEmployee.kodikos || '')) || null;
    const employee = frozenEmployee ? { ...liveEmployee, ...frozenEmployee,
        _id: liveEmployee._id, eponymo: liveEmployee.eponymo, onoma: liveEmployee.onoma } : liveEmployee;
    const frozenRows = presentationSnapshot?.weekly_calculation_context?.rows;
    const loadedRows = Array.isArray(frozenRows)
        ? frozenRows.filter((row) => String(row.ypokatasthma || '').padStart(4, '0') === branch &&
            String(row.kodikos || '') === String(employee.kodikos || '') &&
            dateKeyUtc(row.hmeromhnia) >= week.startKey && dateKeyUtc(row.hmeromhnia) <= week.endKey)
            .sort((a, b) => dateKeyUtc(a.hmeromhnia).localeCompare(dateKeyUtc(b.hmeromhnia)))
        : await applySession(ProdhlomenaOrariaModel.find({ ...base,
            kodikos: employee.kodikos,
            hmeromhnia: mongoose.trusted({ $gte: week.start, $lte: week.end }) })
            .select(REVIEW_SELECT_FIELDS).sort({ hmeromhnia: 1 })).lean();
    assertErganiResultsCurrent(loadedRows);
    if (!presentationSnapshot && presentationOnly) {
        const boundaryDecisions = await applySession(ApasxoliseisWeeklyRepoTransferDecisionModel.find({
            ...base, employee_id: employee._id,
            resolution_kind: 'DEFERRED_CROSS_PERIOD_REPO_RESOLUTION', resolution_status: 'RESOLVED',
            week_start: week.start, week_end: week.end
        })).lean();
        projectSavedBoundaryRepoDecisions([loadedRows], boundaryDecisions);
    }
    if (!presentationSnapshot) await annotateWeeklyRestUndoEvidence(loadedRows, session);
    const frozenHistories = presentationSnapshot?.weekly_calculation_context?.profile_history;
    const histories = Array.isArray(frozenHistories)
        ? frozenHistories.filter((row) => String(row.kodikos || '') ===
            String(employee.kodikos || ''))
        : await readOperationalHistory(applySession(IstorikoProslhpseonAllagonModel.find({
            team: base.team, company_kod: base.company_kod, kodikos: employee.kodikos
        }).select(CANONICAL_HISTORY_SELECT_FIELDS)
            .sort({ hmeromhnia_isxyos_oron_ergasias_apo: 1 })).lean(), { useCorrections: !presentationSnapshot });
    const lifecycleEmployee = distinctHireDates(employee, histories).size > 1
        ? { ...employee, employment_history: histories } : employee;
    const borrowedContexts = await preloadBorrowedEmploymentProfileContexts({
        team: base.team, employees: [employee], session, useCorrections: !presentationSnapshot
    });
    const readWarnings = [];
    const strictProfileForDate = (reviewDate) => resolveEffectiveEmploymentProfileForReviewDate({
        reviewDate, normalEmployee: employee, normalHistory: histories,
        borrowedContext: borrowedContexts.get(borrowedProfileEmployeeKey(employee)) || null });
    const resolveProfileForDate = (reviewDate) => presentationOnly
        ? resolveProfileForStoredRead(() => strictProfileForDate(reviewDate), { employeeKodikos: employee.kodikos, warnings: readWarnings })
        : strictProfileForDate(reviewDate);
    const employmentDateScope = deriveEmploymentOwnedDateScope({
        natural_week_start: week.startKey,
        natural_week_end: week.endKey,
        period_start: periodScope.period_start,
        period_end: periodScope.period_end,
        hire_date: employee.hmeromhnia_proslhpshs,
        departure_date: employee.hmeromhnia_apoxorhshs,
        employee: lifecycleEmployee
    });
    const expectedDates = employmentDateScope?.employment_owned_dates || [];
    const expectedDateSet = new Set(expectedDates);
    const rows = loadedRows.filter((row) => expectedDateSet.has(dateKeyUtc(row.hmeromhnia)));
    const dates = rows.map((row) => dateKeyUtc(row.hmeromhnia));
    const deferredScope = allowDeferredPresentation ? deriveDeferredWeekScope({
        scope: { ...base, employee_id: employee._id,
            week_start: week.startKey, week_end: week.endKey },
        employmentDateScope }) : null;
    const deferredPending = isDeferredWeekPending({ boundary: deferredScope });
    const requiredDates = deferredPending
        ? expectedDates.filter(date => date <= deferredScope.period_end) : expectedDates;
    if (completePeriodSlice) {
        if (dateKeyUtc(input.period_start) !== dateKeyUtc(periodScope.period_start) ||
            dateKeyUtc(input.period_end) !== dateKeyUtc(periodScope.period_end)) {
            throw weeklyHrApiError('PERIOD_CONTROL_SCOPE_MISMATCH', 409,
                'Η ολοκλήρωση δεν ανήκει στην ενεργή περίοδο.');
        }
        deriveStage1PeriodSlice({ weekRows: rows, week_start: week.startKey, week_end: week.endKey,
            period_start: periodScope.period_start, period_end: periodScope.period_end,
            employment_date_scope: employmentDateScope, require_complete_slice: true });
    } else if ((!deferredPending && rows.length !== expectedDates.length) || new Set(dates).size !== dates.length ||
        requiredDates.some((date) => !dates.includes(date))) {
        throw weeklyHrApiError('INCOMPLETE_NATURAL_WEEK', 409,
            'Δεν βρέθηκαν όλες οι ημερήσιες εγγραφές της πραγματικής σχέσης εργασίας.');
    }
    const profile = getWeeklyRepoProfileInfo({
        week: { weekStart: new Date(`${expectedDates[0]}T00:00:00.000Z`),
            weekEnd: new Date(`${expectedDates.at(-1)}T00:00:00.000Z`),
            naturalWeekEnd: new Date(`${expectedDates.at(-1)}T00:00:00.000Z`) },
        istorikoRows: histories, ergazomenos: employee, resolveProfileForDate
    });
    const effectiveProfilesByDate = Object.fromEntries(rows.map((row) => [
        dateKeyUtc(row.hmeromhnia),
        getDailyRepoProfileInfo({ row, istorikoRows: histories, ergazomenos: employee,
            resolveProfileForDate }).profile
    ]));
    return { readWarnings, base, employee: lifecycleEmployee, rows, week, histories, resolveProfileForDate,
        employmentDateScope, periodScope,
        companySettings,
        effectiveProfile: profile.effectiveProfile,
        effectiveProfilesByDate };
}

function prepareWeeklyHrStage3LifecycleInputs({ weekly, phaseContextByKodikos }) {
    const preparedRows = weekly.rows.map((row) => {
        const effectiveProfile = resolveWeeklyHrSearchDailyProfile({ row,
            employee: weekly.employee, istorikoRows: weekly.histories,
            resolveProfileForDate: weekly.resolveProfileForDate });
        return prepareWeeklyHrStage2LifecycleRow({ row, effectiveProfile,
            reviewPhaseCode: getReviewPhaseCodeForRow(row, phaseContextByKodikos) });
    });
    const preparedProfilesByDate = Object.fromEntries(preparedRows.map((row) => [
        dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row) ]));
    return { preparedRows, preparedProfilesByDate,
        effectiveProfile: preparedProfilesByDate[dateKeyUtc(preparedRows.at(-1)?.hmeromhnia)] || {} };
}

async function reopenCrossPeriodRepoUndo({ load, session }) {
                        const post = await load({ session });
                        const state = post.workflowState;
                        if (!state?.stage1) throw weeklyHrApiError('STAGE3_REPO_UNDO_CONFLICT', 409, 'Δεν βρέθηκε η αρχική εξέταση της εβδομάδας.');
                        const stage1 = { ...state.stage1, version: Number(state.stage1.version || 0) + 1 };
                        const effective = post.upstream.stage1_current_fingerprint;
                        if (!effective) throw weeklyHrApiError('STAGE3_REPO_UNDO_CONFLICT', 409, 'Δεν επιβεβαιώθηκε η ενημέρωση της εβδομάδας.');
                        if (post.upstream.stage1_attestation_scope === 'PERIOD_SLICE') {
                            stage1.period_slices = (stage1.period_slices || []).map(slice =>
                                dateKeyUtc(slice.period_start) === dateKeyUtc(post.upstream.stage1_period_start) &&
                                dateKeyUtc(slice.period_end) === dateKeyUtc(post.upstream.stage1_period_end)
                                    ? { ...slice, effective_fingerprint: effective,
                                        context_fingerprint: post.upstream.stage1_context_fingerprint,
                                        version: Number(slice.version || 0) + 1 } : slice);
                        } else stage1.effective_fingerprint = effective;
                        const update = await ApasxoliseisWeeklyHrWorkflowStateModel.collection.updateOne({
                            _id: state._id, 'stage1.version': state.stage1.version,
                            'stage3.version': state.stage3.version
                        }, { $set: { stage1, stage3: { ...state.stage3, status: 'OPEN',
                            completion_fingerprint: '', completed_at: null,
                            completed_by_user_id: null, completed_by_user_name: '',
                            completed_by_user_role: '', reason_or_notes: '' } } }, { session });
                        if (update.matchedCount !== 1) throw weeklyHrApiError('STAGE3_REPO_UNDO_CONFLICT', 409, 'Η εξέταση της εβδομάδας άλλαξε.');
}

async function loadWeeklyHrStage3DecisionContext({ req, input, session = null }) {
    const weekly = await loadWeeklyHrContext({ req, input, session });
    // Reuse this employee/history on every load. Transactional reads retain
    // the same session snapshot for phases, daily rows and workflow state.
    let phasePreparedContext = null;
    {
        const phaseRows = await ProdhlomenaOrariaModel.find({ ...weekly.base,
            kodikos: weekly.employee.kodikos,
            hmeromhnia: mongoose.trusted({
                $gte: startOfWeekMondayUtc(weekly.periodScope.period_start),
                $lte: endOfWeekSundayUtc(weekly.periodScope.period_end) })
        }).sort({ hmeromhnia: 1 }).session(session).lean();
        const employeeByCode = new Map([[String(weekly.employee.kodikos), weekly.employee]]);
        const historyByEmployee = new Map([[String(weekly.employee.kodikos), weekly.histories]]);
        phasePreparedContext = { employeeByCode,
            ...buildPreparedPhaseHistoryMaps({ historyByEmployee, employeeByCode,
                periodStart: weekly.periodScope.period_start,
                periodEnd: weekly.periodScope.period_end }),
            rowsByEmployee: new Map([[String(weekly.employee.kodikos), phaseRows]]) };
    }
    const phaseContextByKodikos = await buildReviewPhaseContextByKodikos({
        team: weekly.base.team, company_kod: weekly.base.company_kod,
        kodikoi: [String(weekly.employee.kodikos)],
        ypokatasthma: weekly.base.ypokatasthma,
        periodStart: weekly.periodScope.period_start,
        periodEnd: weekly.periodScope.period_end,
        ...(phasePreparedContext || {}) });
    const { preparedRows, preparedProfilesByDate, effectiveProfile } =
        prepareWeeklyHrStage3LifecycleInputs({ weekly, phaseContextByKodikos });
    const applySession = (query) => session ? query.session(session) : query;
    const state = await applySession(ApasxoliseisWeeklyHrWorkflowStateModel.findOne({
        ...weekly.base, employee_id: weekly.employee._id,
        week_start: weekly.week.start, week_end: weekly.week.end
    })).lean();
    const periodScope = weekly.employmentDateScope?.context_only_dates?.length
        ? weekly.periodScope : null;
    const lifecycle = buildWeeklyHrLifecycleProjection({
        weekRows: preparedRows.map((row) => ({ ...row, team: weekly.base.team,
            company_kod: weekly.base.company_kod, employee_id: weekly.employee._id })),
        effectiveProfile,
        effectiveProfilesByDate: preparedProfilesByDate,
        persistedStage1State: state?.stage1 || null,
        persistedStage2State: state?.stage2 || null,
        persistedStage3State: state?.stage3 || null,
        scope: { ...weekly.base, employee_id: weekly.employee._id,
            employee_kodikos: weekly.employee.kodikos,
            week_start: weekly.week.start, week_end: weekly.week.end },
        periodScope,
        employmentDateScope: weekly.employmentDateScope,
        companySettings: weekly.companySettings
    });
    const rowId = String(input.row_id || '').trim();
    const decisionDate = dateKeyUtc(input.decision_date);
    const row = preparedRows.find((candidate) => String(candidate._id) === rowId &&
        dateKeyUtc(candidate.hmeromhnia) === decisionDate);
    if (!row) throw weeklyHrApiError('STAGE3_ROW_SCOPE_MISMATCH', 409,
        'Η ημερήσια εγγραφή δεν ανήκει στο επιλεγμένο εβδομαδιαίο πλαίσιο.');
    const stage3 = lifecycle.stages.stage3;
    const scope = { ...weekly.base, employee_id: weekly.employee._id,
        employee_kodikos: weekly.employee.kodikos,
        week_start: weekly.week.start, week_end: weekly.week.end,
        ...(periodScope || {}) };
    return { scope, employee_name:
        `${weekly.employee.eponymo || ''} ${weekly.employee.onoma || ''}`.trim(),
        row: { ...row, team: weekly.base.team,
        company_kod: weekly.base.company_kod },
        weekRows: preparedRows,
        dailyProfile: preparedProfilesByDate[decisionDate] || {},
        actualFacts: resolveStage3DailyActualWorkFacts(row, {
            companySettings: weekly.companySettings
        }),
        isResidual: (stage3.pending_dates || []).includes(decisionDate),
        remaining_dates: [...(stage3.pending_dates || [])],
        stage2: { fingerprint: stage3.stage2_fingerprint,
            status: stage3.stage2_status, resolution: stage3.stage2_resolution,
            resolved_dates: stage3FingerprintResolvedDates(stage3) },
        upstream: { stage1_attestation_scope: lifecycle.stages.stage1.attestation_scope,
            stage1_period_start: lifecycle.stages.stage1.period_slice?.period_start || '',
            stage1_period_end: lifecycle.stages.stage1.period_slice?.period_end || '',
            stage1_context_fingerprint: lifecycle.stages.stage1.current_context_fingerprint,
            stage1_current_fingerprint: lifecycle.stages.stage1.current_completion_fingerprint,
            stage1_completion_fingerprint: String(lifecycle.stages.stage1.period_slice
                ?.completion_fingerprint || state?.stage1?.completion_fingerprint || ''),
            stage1_effective_fingerprint: String(lifecycle.stages.stage1.period_slice
                ?.effective_fingerprint || lifecycle.stages.stage1.period_slice
                ?.completion_fingerprint || state?.stage1?.effective_fingerprint ||
                state?.stage1?.completion_fingerprint || ''),
            stage1_version: Number(lifecycle.stages.stage1.period_slice?.version ||
                state?.stage1?.version || 0),
            stage2_fingerprint: stage3.stage2_fingerprint,
            stage2_version: Number(state?.stage2?.version || 0),
            stage3_version: Number(state?.stage3?.version || 0) },
        lifecycle, workflowState: state,
        simulation_inputs: { effectiveProfile,
            effectiveProfilesByDate: preparedProfilesByDate,
            periodScope, employmentDateScope: weekly.employmentDateScope,
            companySettings: weekly.companySettings } };
}

async function assertActiveEmploymentReviewStage3DayWritable(req, initial, input) {
    if (!input.period_start || !input.period_end) {
        return assertActiveEmploymentReviewPeriodReadable(
            req, initial.scope.ypokatasthma,
            { kind: 'WEEKLY_CONTEXT', start: initial.scope.week_start,
                end: initial.scope.week_end,
                authoritativeRowDates: initial.weekRows.map((row) => row.hmeromhnia) }
        );
    }
    const periodAccess = await assertActiveEmploymentReviewPeriodReadable(
        req, initial.scope.ypokatasthma
    );
    const targetDate = dateKeyUtc(initial.row?.hmeromhnia);
    const weekStart = dateKeyUtc(initial.scope.week_start);
    const weekEnd = dateKeyUtc(initial.scope.week_end);
    const authoritativeDates = initial.lifecycle?.employment_date_scope
        ?.authoritative_date_set || [];
    const exactActivePeriod = dateKeyUtc(input.period_start) ===
            dateKeyUtc(periodAccess.scope.period_start) &&
        dateKeyUtc(input.period_end) === dateKeyUtc(periodAccess.scope.period_end);
    const targetInsideActivePeriod = targetDate &&
        targetDate >= dateKeyUtc(periodAccess.scope.period_start) &&
        targetDate <= dateKeyUtc(periodAccess.scope.period_end);
    const targetInsideNaturalWeek = targetDate && targetDate >= weekStart && targetDate <= weekEnd;
    const targetIsAuthoritative = authoritativeDates.includes(targetDate);
    if (!exactActivePeriod || !targetInsideActivePeriod ||
        !targetInsideNaturalWeek || !targetIsAuthoritative) {
        throw weeklyHrApiError('STAGE3_DATE_OUTSIDE_ACTIVE_PERIOD', 409,
            'Η ημερομηνία Stage 3 δεν αποτελεί στόχο εγγραφής της ενεργής περιόδου.');
    }
    return periodAccess;
}

async function loadWeeklyHrStage2CompletionContext({ req, input, session = null }) {
    const weekly = await loadWeeklyHrContext({ req, input, session });
    const applySession = (query) => session ? query.session(session) : query;
    const state = await applySession(ApasxoliseisWeeklyHrWorkflowStateModel.findOne({
        ...weekly.base, employee_id: weekly.employee._id,
        week_start: weekly.week.start, week_end: weekly.week.end
    })).lean();
    const periodScope = weekly.employmentDateScope?.context_only_dates?.length
        ? weekly.periodScope : null;
    const scope = { ...weekly.base, employee_id: weekly.employee._id,
        employee_kodikos: weekly.employee.kodikos,
        week_start: weekly.week.start, week_end: weekly.week.end,
        ...(periodScope || {}) };
    const lifecycle = buildWeeklyHrLifecycleProjection({
        weekRows: weekly.rows.map((row) => ({ ...row, team: weekly.base.team,
            company_kod: weekly.base.company_kod, employee_id: weekly.employee._id })),
        effectiveProfile: weekly.effectiveProfile,
        effectiveProfilesByDate: weekly.effectiveProfilesByDate,
        persistedStage1State: state?.stage1 || null,
        persistedStage2State: state?.stage2 || null,
        persistedStage3State: state?.stage3 || null, scope, periodScope,
        employmentDateScope: weekly.employmentDateScope,
        companySettings: weekly.companySettings
    });
    return { scope, rows: weekly.rows, lifecycle,
        effectiveProfilesByDate: weekly.effectiveProfilesByDate,
        upstream: { stage1_current_fingerprint:
            lifecycle.stages.stage1.current_completion_fingerprint,
        stage1_version: Number(state?.stage1?.version || 0),
        stage2_version: Number(state?.stage2?.version || 0) } };
}

async function prepareWeeklyHrStage2PairRecords({ req, rowsByWeek, employeeByCode,
    historyByCode, auditsByRowId, holidayContext, decisions = null, executions = null }) {
    const allRows = [...rowsByWeek.values()].flat();
    const start = allRows.map((row) => dateKeyUtc(row.hmeromhnia)).filter(Boolean).sort()[0];
    const end = allRows.map((row) => dateKeyUtc(row.hmeromhnia)).filter(Boolean).sort().at(-1);
    const base = { team: req.session.userTeam,
        company_kod: String(req.session.companyInUse || ''),
        ypokatasthma: String(req.query.ypokatasthma || req.body?.ypokatasthma || '')
            .trim().padStart(4, '0') };
    if (!decisions) decisions = start && end ? await
        ApasxoliseisWeeklyRepoTransferDecisionModel.find({ ...base,
            decision_status: 'RECORDED',
            week_start: mongoose.trusted({ $lte: new Date(`${end}T00:00:00Z`) }),
            week_end: mongoose.trusted({ $gte: new Date(`${start}T00:00:00Z`) }) }).lean() : [];
    if (!executions) {
        const decisionIds = decisions.map((item) => item._id).filter(Boolean);
        executions = decisionIds.length ? await ApasxoliseisWeeklyRepoTransferExecutionModel.find({
            team: base.team, company_kod: base.company_kod,
            decision_id: mongoose.trusted({ $in: decisionIds }) }).lean() : [];
    }
    const preparedLookups = buildWeeklyRepoTransferPreparedLookups({ decisions, executions });
    let authorized = true;
    try { validateApplySession(req.session); } catch (_) { authorized = false; }
    let runtimeState = { enabled: false }; let indexState = { ready: false };
    try { runtimeState = await getWeeklyRepoTransferApplyRuntimeState(); } catch (_) {}
    if (runtimeState.enabled) {
        try { indexState = await getWeeklyRepoTransferApplyIndexState(); } catch (_) {}
    }
    const records = new Map();
    for (const [key, rawRows] of rowsByWeek) {
        const weekRows = rawRows.slice().sort((a, b) =>
            dateKeyUtc(a.hmeromhnia).localeCompare(dateKeyUtc(b.hmeromhnia)));
        const first = weekRows[0] || {}; const effective = weekRows.at(-1) || {};
        const weekStart = dateKeyUtc(startOfWeekMondayUtc(first.hmeromhnia));
        const weekEnd = dateKeyUtc(endOfWeekSundayUtc(first.hmeromhnia));
        const resolvedInput = buildWeeklyRepoTransferAtomicInputForPreparedWeek({ bucket: {
            ...base, companyKod: base.company_kod, employeeKodikos: String(first.kodikos || ''),
            weekStart, weekEnd, rows: weekRows.map((row) => ({ row,
                dateKey: dateKeyUtc(row.hmeromhnia) })) }, periodEndKey: weekEnd,
        asOfDateKey: dateKeyUtc(req.session.appDate),
        holidayByDateKey: holidayContext?.argiesByDateKey || new Map(),
        existingAuditCountByRowKey: new Map(weekRows.map((row) => [String(row._id),
            (auditsByRowId.get(String(row._id)) || []).length])),
        resolveEmploymentProfile: () => ({
            typos_apasxolhshs: effective.effective_typos_apasxolhshs || '',
            pososto_prosayxhshs_6hs_hmeras: effective.effective_sixth_day_rate,
            hmeres_ergasias_ebdomadas: effective.effective_weekly_workdays,
            mo_oron_hmerhsias_ergasias: Number(effective.effective_daily_hours || 0),
            external_break_minutes: Number(effective.effective_external_break_minutes || 0),
            eidikh_kathgoria_ergazomenoy: effective.effective_special_category || '',
            eidikh_periptosh: effective.effective_special_case || '',
            profile_source: effective.effective_profile_source || '',
            resolution_blocked: effective.effective_profile_resolution_blocked === true,
            resolution_reason: effective.effective_profile_resolution_reason || '',
            profile_istoriko_id: effective.effective_profile_istoriko_id || null,
            profile_effective_date: effective.effective_profile_date || null,
            profile_changed_inside_week: new Set(weekRows.map((row) =>
                String(row.effective_profile_istoriko_id || ''))).size > 1 }) });
        if (resolvedInput.reason) continue;
        const employeeCode = String(first.kodikos || '').trim();
        const resolved = resolveWeeklyRepoTransferDecisionFromPreparedWeek({
            weeklyInput: resolvedInput.weeklyInput,
            scope: { ...base, company_kodikos: req.session.companyKodikos },
            canonicalDecisionContext: { employee: employeeByCode.get(employeeCode) || first,
                history: historyByCode.get(employeeCode) || [],
                audits: weekRows.flatMap((row) => auditsByRowId.get(String(row._id)) || []),
                companyFlags: holidayContext?.companyFlags || {},
                companyKodikos: holidayContext?.company_kodikos || '' },
            decisions, executions, preparedLookups, applyProtection: { authorized,
                runtimeEnabled: runtimeState.enabled, indexReady: indexState.ready },
            presentationStart: weekStart, presentationEnd: weekEnd });
        if (resolved.record) records.set(key, resolved);
    }
    return { records, runtimeReady: runtimeState.enabled === true,
        indexReady: indexState.ready === true };
}

async function loadWeeklyHrStage2BatchPreparedContexts({ req, input, batchScopes,
    cachedSeeds }) {
    const periodAccess = await assertActiveEmploymentReviewPeriodReadable(req, input.ypokatasthma);
    const periodStart = dateKeyUtc(periodAccess.scope.period_start);
    const periodEnd = dateKeyUtc(periodAccess.scope.period_end);
    if (dateKeyUtc(input.period_start) !== periodStart || dateKeyUtc(input.period_end) !== periodEnd) {
        throw weeklyHrApiError('STAGE2_BULK_PERIOD_SCOPE_MISMATCH', 409,
            'Η μαζική εντολή δεν ταυτίζεται με την ενεργή περίοδο.');
    }
    if (!Array.isArray(batchScopes) || batchScopes.length > 100 ||
        !Array.isArray(cachedSeeds) || cachedSeeds.length !== batchScopes.length) {
        throw weeklyHrApiError('STAGE2_BULK_BATCH_CONTEXT_MISSING', 409,
            'Η στοχευμένη παρτίδα Stage 2 δεν είναι πλέον διαθέσιμη.');
    }
    const base = { team: req.session.userTeam,
        company_kod: String(req.session.companyInUse || ''),
        ypokatasthma: String(input.ypokatasthma || '').trim().padStart(4, '0') };
    const rowIds = [...new Set(cachedSeeds.flatMap((seed) =>
        (seed.row_ids || []).filter(Boolean)))];
    const employeeIds = [...new Set(batchScopes.map((scope) => scope.employee_id).filter(Boolean))];
    const employeeCodes = [...new Set(batchScopes.map((scope) =>
        String(scope.employee_kodikos || '').trim()).filter(Boolean))];
    const weekStarts = batchScopes.map((scope) => dateKeyUtc(scope.week_start)).sort();
    const weekEnds = batchScopes.map((scope) => dateKeyUtc(scope.week_end)).sort();
    const rangeStart = new Date(`${weekStarts[0]}T00:00:00Z`);
    const rangeEnd = new Date(`${weekEnds.at(-1)}T23:59:59Z`);
    const phaseRangeStart = startOfWeekMondayUtc(periodStart);
    const phaseRangeEnd = endOfWeekSundayUtc(periodEnd);
    const targeted = await loadWeeklyHrStage2TargetedReadGroups({ batchScopes,
        readGroups: {
            freshRows: () => rowIds.length ? ProdhlomenaOrariaModel.find({ ...base,
                _id: mongoose.trusted({ $in: rowIds }) }).select(`${REVIEW_SELECT_FIELDS} __v`)
                .sort({ kodikos: 1, hmeromhnia: 1 }).lean() : [],
            employees: () => employeeIds.length ? ErgazomenoiModel.find(finalizedEmployeeFilter({ team: base.team,
                company_kod: base.company_kod, _id: mongoose.trusted({ $in: employeeIds }) }))
                .select(temporalProfile.profileSelect(
                    'kodikos eponymo onoma ypokatasthma hmeromhnia_proslhpshs ' +
                    'hmeromhnia_apoxorhshs hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                    'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs typos_apasxolhshs ' +
                    'typos_ebdomadas pososto_prosayxhshs_6hs_hmeras pragmatikoOromisthio ' +
                    'eidikh_kathgoria_ergazomenoy eidikh_periptosh dialleima_se_lepta ' +
                    'dialleima_entos_ektos_orarioy')).lean() : [],
            histories: () => employeeCodes.length ? readOperationalHistory(IstorikoProslhpseonAllagonModel.find({ team: base.team,
                company_kod: base.company_kod,
                kodikos: mongoose.trusted({ $in: employeeCodes }) })
                .select(CANONICAL_HISTORY_SELECT_FIELDS)
                .sort({ kodikos: 1, hmeromhnia_isxyos_oron_ergasias_apo: 1, createdAt: 1 })
                .lean()) : [],
            phaseRows: () => employeeCodes.length ? ProdhlomenaOrariaModel.find({ ...base,
                kodikos: mongoose.trusted({ $in: employeeCodes }),
                hmeromhnia: mongoose.trusted({ $gte: phaseRangeStart, $lte: phaseRangeEnd }) })
                .select(REVIEW_SELECT_FIELDS).sort({ kodikos: 1, hmeromhnia: 1 }).lean() : [],
            companyPolicyRules: () => ApasxoliseisCompanyPolicyRuleModel.find({
                team: base.team, company_kod: base.company_kod
            }).sort({ policy_code: 1, effective_from: 1 }).lean(),
            states: () => employeeIds.length ? ApasxoliseisWeeklyHrWorkflowStateModel.find({ ...base,
                employee_id: mongoose.trusted({ $in: employeeIds }),
                week_start: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) }).lean() : [],
            workflowAudits: () => employeeIds.length ? ApasxoliseisWeeklyHrWorkflowAuditModel.find({ ...base,
                employee_id: mongoose.trusted({ $in: employeeIds }),
                week_start: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) }).lean() : [],
            rowAudits: () => rowIds.length ? ProdhlomenaOrariaAuditModel.find({ team: base.team,
                company_kod: base.company_kod,
                prodhlomena_oraria_id: mongoose.trusted({ $in: rowIds }) })
                .select('_id prodhlomena_oraria_id changedAt').lean() : [],
            decisions: () => employeeCodes.length ? ApasxoliseisWeeklyRepoTransferDecisionModel.find({ ...base,
                employee_kodikos: mongoose.trusted({ $in: employeeCodes }),
                decision_status: 'RECORDED',
                week_start: mongoose.trusted({ $lte: rangeEnd }),
                week_end: mongoose.trusted({ $gte: rangeStart }) }).lean() : []
        } });
    const { freshRows, employees, histories, phaseRows, companyPolicyRules, states,
        workflowAudits, rowAudits, decisions } = targeted;
    const companySettings = await loadSuspiciousShortCompanySettings({
        team: base.team, companyId: base.company_kod
    });
    const decisionIds = decisions.map((decision) => decision._id).filter(Boolean);
    const executions = decisionIds.length ? await ApasxoliseisWeeklyRepoTransferExecutionModel
        .find({ team: base.team, company_kod: base.company_kod,
            decision_id: mongoose.trusted({ $in: decisionIds }) }).lean() : [];
    const freshById = new Map(freshRows.map((row) => [String(row._id), row]));
    const employeeByCode = new Map(employees.map((employee) =>
        [String(employee.kodikos || '').trim(), employee]));
    const historyByCode = new Map();
    for (const history of histories) {
        const code = String(history.kodikos || '').trim();
        if (!historyByCode.has(code)) historyByCode.set(code, []);
        historyByCode.get(code).push(history);
    }
    const auditsByRowId = new Map();
    for (const audit of rowAudits) {
        const id = String(audit.prodhlomena_oraria_id || '');
        if (!auditsByRowId.has(id)) auditsByRowId.set(id, []);
        auditsByRowId.get(id).push(audit);
    }
    const stateByKey = new Map(states.map((state) => [
        `${String(state.employee_id)}|${dateKeyUtc(state.week_start)}`, state]));
    const workflowAuditsByKey = new Map();
    for (const audit of workflowAudits) {
        const key = `${String(audit.employee_id)}|${dateKeyUtc(audit.week_start)}`;
        if (!workflowAuditsByKey.has(key)) workflowAuditsByKey.set(key, []);
        workflowAuditsByKey.get(key).push(audit);
    }
    const borrowedContexts = await preloadBorrowedEmploymentProfileContexts({
        team: base.team, employees });
    const phaseRowsByEmployee = new Map();
    for (const row of phaseRows) {
        const code = String(row.kodikos || '').trim();
        if (!phaseRowsByEmployee.has(code)) phaseRowsByEmployee.set(code, []);
        phaseRowsByEmployee.get(code).push(row);
    }
    const preparedPhaseHistories = buildPreparedPhaseHistoryMaps({
        historyByEmployee: historyByCode, employeeByCode,
        periodStart, periodEnd });
    const phaseContextByKodikos = await buildReviewPhaseContextByKodikos({
        team: base.team, company_kod: base.company_kod, kodikoi: employeeCodes,
        ypokatasthma: base.ypokatasthma, periodStart, periodEnd,
        employeeByCode, ...preparedPhaseHistories, rowsByEmployee: phaseRowsByEmployee });
    const rowsByWeek = new Map();
    assertErganiResultsCurrent(targeted.freshRows || []);
    assertErganiResultsCurrent(targeted.phaseRows || []);
    const contexts = cachedSeeds.map((seed) => {
        const missingAuthoritativeRow = (seed.row_ids || []).some((rowId) =>
            !freshById.has(String(rowId)));
        let rows = (seed.row_ids || []).map((rowId) => freshById.get(String(rowId)) || null)
            .filter(Boolean).sort((left, right) =>
                dateKeyUtc(left.hmeromhnia).localeCompare(dateKeyUtc(right.hmeromhnia)));
        const scope = { ...base, employee_id: seed.employee_id,
            employee_kodikos: seed.employee_kodikos, week_start: seed.week_start,
            week_end: seed.week_end };
        const pairKey = `${String(seed.employee_kodikos || '').trim()}|${dateKeyUtc(
            seed.week_start)}`;
        const stateKey = `${String(seed.employee_id)}|${dateKeyUtc(seed.week_start)}`;
        const state = stateByKey.get(stateKey) || {};
        if (missingAuthoritativeRow || !rows.length) return { scope, rows,
            workflowState: state, stage2StateDiagnostic: 'STAGE2_INPUT_CHANGED' };
        const employeeCode = String(seed.employee_kodikos || '').trim();
        const employee = employeeByCode.get(employeeCode) || {};
        if (!employee._id || String(employee._id) !== String(seed.employee_id)) return { scope,
            rows, workflowState: state,
            stage2StateDiagnostic: 'STAGE2_INPUT_CHANGED' };
        const employeeHistory = historyByCode.get(employeeCode) || [];
        const employmentDateScope = deriveEmploymentOwnedDateScope({
            natural_week_start: seed.week_start, natural_week_end: seed.week_end,
            period_start: periodStart, period_end: periodEnd,
            hire_date: employee.hmeromhnia_proslhpshs,
            departure_date: employee.hmeromhnia_apoxorhshs,
            employee: distinctHireDates(employee, employeeHistory).size > 1
                ? { ...employee, employment_history: employeeHistory } : employee });
        rows = restrictWeeklyReviewRowsToEmploymentDates(rows, employmentDateScope);
        const resolveProfileForDate = (reviewDate) =>
            resolveEffectiveEmploymentProfileForReviewDate({
                reviewDate, normalEmployee: employee, normalHistory: employeeHistory,
                borrowedContext: borrowedContexts.get(
                    borrowedProfileEmployeeKey(employee)) || null });
        const resolvedProfilesByDate = Object.fromEntries(rows.map((row) => [
            dateKeyUtc(row.hmeromhnia), getDailyRepoProfileInfo({ row,
                istorikoRows: employeeHistory, ergazomenos: employee,
                resolveProfileForDate }).profile ]));
        rows = rows.map((row) => {
            const profile = resolvedProfilesByDate[dateKeyUtc(row.hmeromhnia)] || {};
            const preparedRow = prepareWeeklyHrStage2LifecycleRow({ row, effectiveProfile: profile,
                reviewPhaseCode: getReviewPhaseCodeForRow(row, phaseContextByKodikos) });
            return { ...preparedRow,
                effective_external_break_minutes:
                    employee.dialleima_entos_ektos_orarioy === true ? 0 : Math.max(
                        Number.parseInt(employee.dialleima_se_lepta || 0, 10) || 0, 0) };
        });
        const effectiveProfilesByDate = Object.fromEntries(rows.map((row) => [
            dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row) ]));
        const effectiveProfile = effectiveProfilesByDate[
            dateKeyUtc(rows.at(-1)?.hmeromhnia)] || {};
        rowsByWeek.set(pairKey, rows);
        const periodScope = employmentDateScope?.context_only_dates?.length
            ? periodAccess.scope : null;
        const lifecycle = buildWeeklyHrLifecycleProjection({ weekRows: rows,
            effectiveProfile, effectiveProfilesByDate,
            persistedStage1State: state.stage1 || null,
            persistedStage2State: state.stage2 || null,
            persistedStage3State: state.stage3 || null, scope,
            periodScope, employmentDateScope, companyPolicyRules, companySettings });
        return { scope, rows, lifecycle, workflowState: state, employee,
            effectiveProfile, effectiveProfilesByDate, periodScope, employmentDateScope,
            companySettings,
            audits: workflowAuditsByKey.get(stateKey) || [], upstream: {
                stage1_current_fingerprint:
                    lifecycle.stages?.stage1?.current_completion_fingerprint,
                stage1_version: Number(state.stage1?.version || 0),
                stage2_version: Number(state.stage2?.version || 0) } };
    });
    const holidayContext = await buildNoCardsDisplayContext({ team: base.team,
        companyId: base.company_kod, companyKodikos: req.session.companyKodikos,
        etos: req.session.yearInUse, periodStart: rangeStart, periodEnd: rangeEnd });
    const pairRecords = await prepareWeeklyHrStage2PairRecords({ req, rowsByWeek,
        employeeByCode, historyByCode, auditsByRowId, holidayContext,
        decisions, executions });
    for (const context of contexts) {
        const key = `${String(context.scope.employee_kodikos || '').trim()}|${dateKeyUtc(
            context.scope.week_start)}`;
        context.preparedStage2Record = pairRecords.records.get(key)?.record || null;
        context.preparedStage2Pair = pairRecords.records.get(key)?.prepared || null;
        context.period_writable = ['NORMAL', 'HISTORICAL_RECONSTRUCTED'].includes(
            periodAccess.state?.effective_mode);
    }
    return { contexts, periodAccess, decisions, executions, freshRowsById: freshById,
        decisionById: new Map(decisions.map((item) => [String(item._id), item])),
        decisionByRequestId: new Map(decisions.map((item) => [String(item.request_id), item])),
        decisionByProposalIdentity: new Map(decisions.map((item) =>
            [String(item.proposal_identity), item])),
        executionByRequestId: new Map(executions.map((item) =>
            [String(item.request_id), item])),
        executionByDecisionId: new Map(executions.map((item) =>
            [String(item.decision_id), item])) };
}

async function loadWeeklyHrStage2BulkPreparedContexts({ req, input }) {
    const periodAccess = await assertActiveEmploymentReviewPeriodReadable(req, input.ypokatasthma);
    const periodStart = dateKeyUtc(periodAccess.scope.period_start);
    const periodEnd = dateKeyUtc(periodAccess.scope.period_end);
    if (dateKeyUtc(input.period_start) !== periodStart || dateKeyUtc(input.period_end) !== periodEnd) {
        throw weeklyHrApiError('STAGE2_BULK_PERIOD_SCOPE_MISMATCH', 409,
            'Η μαζική εντολή δεν ταυτίζεται με την ενεργή περίοδο.');
    }
    req.query = { ...req.query, ypokatasthma: input.ypokatasthma,
        apo_hmeromhnia: periodStart, eos_hmeromhnia: periodEnd, kodikos: '' };
    const rows = await getReviewRowsForExport(req, { includeLifecycle: true,
        tolerateIncompleteLifecycle: true });
    const rowsByWeek = new Map();
    for (const row of rows.__preparedPolicyContextRows || rows) {
        const key = `${String(row.kodikos || '').trim()}|${dateKeyUtc(
            startOfWeekMondayUtc(row.hmeromhnia))}`;
        if (!rowsByWeek.has(key)) rowsByWeek.set(key, []);
        rowsByWeek.get(key).push(row);
    }
    const states = new Map((rows.__workflowStates || []).map((state) => [
        `${String(state.employee_kodikos || '').trim()}|${dateKeyUtc(state.week_start)}`, state
    ]));
    const audits = new Map();
    for (const audit of rows.__workflowAudits || []) {
        const key = `${String(audit.employee_kodikos || '').trim()}|${dateKeyUtc(audit.week_start)}`;
        if (!audits.has(key)) audits.set(key, []);
        audits.get(key).push(audit);
    }
    const contexts = [];
    for (const [key, lifecycle] of rows.__lifecycleByWeek || new Map()) {
        const weekRows = (rowsByWeek.get(key) || []).slice().sort((left, right) =>
            dateKeyUtc(left.hmeromhnia).localeCompare(dateKeyUtc(right.hmeromhnia)));
        if (!weekRows.length || !lifecycle?.scope) continue;
        const state = states.get(key) || {};
        const effectiveProfilesByDate = Object.fromEntries(weekRows.map((row) => [
            dateKeyUtc(row.hmeromhnia), { hmeres_ergasias_ebdomadas: row.effective_weekly_workdays,
                ores_ergasias_ebdomadas: row.effective_weekly_hours,
                mo_oron_hmerhsias_ergasias: row.effective_daily_hours,
                kathestos_apasxolhshs: row.effective_kathestos_apasxolhshs,
                typos_apasxolhshs: row.effective_typos_apasxolhshs,
                typos_ebdomadas: row.effective_typos_ebdomadas,
                pososto_prosayxhshs_6hs_hmeras: row.effective_sixth_day_rate,
                eidikh_kathgoria_ergazomenoy: row.effective_special_category,
                eidikh_periptosh: row.effective_special_case } ]));
        const effectiveProfile = effectiveProfilesByDate[dateKeyUtc(weekRows.at(-1).hmeromhnia)] || {};
        contexts.push({ scope: lifecycle.scope, rows: weekRows, lifecycle,
            effectiveProfile, effectiveProfilesByDate,
            employmentDateScope: lifecycle.employment_date_scope || null,
            periodScope: lifecycle.employment_date_scope?.context_only_dates?.length
                ? periodAccess.scope : null,
            workflowState: state, audits: audits.get(key) || [],
            upstream: { stage1_current_fingerprint:
                lifecycle.stages?.stage1?.current_completion_fingerprint,
            stage1_version: Number(state.stage1?.version || 0),
            stage2_version: Number(state.stage2?.version || 0) } });
    }
    const pairRecords = await prepareWeeklyHrStage2PairRecords({ req, rowsByWeek,
        employeeByCode: rows.__employeeByCode || new Map(),
        historyByCode: rows.__historyByCode || new Map(), auditsByRowId,
        holidayContext: rows.__atomicHolidayContext || {},
        decisions: rows.__rawRepoTransferDecisions || [],
        executions: rows.__rawRepoTransferExecutions || [] });
    for (const context of contexts) {
        const key = `${String(context.scope.employee_kodikos || '').trim()}|${dateKeyUtc(
            context.scope.week_start)}`;
        context.preparedStage2Record = pairRecords.records.get(key)?.record || null;
        context.preparedStage2Pair = pairRecords.records.get(key)?.prepared || null;
        context.period_writable = ['NORMAL', 'HISTORICAL_RECONSTRUCTED'].includes(
            periodAccess.state?.effective_mode);
    }
    return { contexts, periodAccess };
}

function validateActiveEmploymentReviewStage1CompletionScope(req, initial, input, periodAccess) {
    if (!input.period_start || !input.period_end) {
        const authoritativeDates = initial.employmentDateScope?.authoritative_date_set || null;
        const insideScope = isWeekAllowedForEmploymentPeriod({
            period_start: periodAccess.scope.period_start,
            period_end: periodAccess.scope.period_end,
            week_start: initial.week.start,
            week_end: initial.week.end,
            period_control: periodAccess.state,
            historical_as_of: resolveWeeklyRepoPreviewAsOfDate({
                sessionAppDate: req.session.appDate,
                periodEnd: periodAccess.scope.period_end,
                periodControl: periodAccess.state
            }),
            authoritative_row_dates: initial.rows.filter((row) =>
                authoritativeDates?.includes(dateKeyUtc(row.hmeromhnia)))
                .map((row) => row.hmeromhnia),
            required_authoritative_dates: authoritativeDates,
            allow_stale_completed_context: true
        });
        if (!insideScope) throw weeklyHrApiError('PERIOD_CONTROL_SCOPE_MISMATCH', 409,
            'Η ανάγνωση δεν ανήκει στην ενεργή περίοδο.');
        return periodAccess;
    }
    const exactActivePeriod = dateKeyUtc(input.period_start) ===
            dateKeyUtc(periodAccess.scope.period_start) &&
        dateKeyUtc(input.period_end) === dateKeyUtc(periodAccess.scope.period_end);
    const authoritativeDates = initial.employmentDateScope?.authoritative_date_set || [];
    const authoritativeDateSet = new Set(authoritativeDates);
    const authoritativeRowDates = initial.rows.map((row) => dateKeyUtc(row.hmeromhnia))
        .filter((date) => authoritativeDateSet.has(date));
    const exactAuthoritativeRows = new Set(authoritativeRowDates).size ===
            authoritativeDateSet.size &&
        authoritativeDates.every((date) => authoritativeRowDates.includes(date));
    const authoritativeSliceInsideActivePeriod = authoritativeDates.length > 0 &&
        authoritativeDates.every((date) => date >= dateKeyUtc(periodAccess.scope.period_start) &&
            date <= dateKeyUtc(periodAccess.scope.period_end) &&
            date >= initial.week.startKey && date <= initial.week.endKey);
    if (!exactActivePeriod || !exactAuthoritativeRows || !authoritativeSliceInsideActivePeriod) {
        throw weeklyHrApiError('PERIOD_CONTROL_SCOPE_MISMATCH', 409,
            'Η ολοκλήρωση δεν ανήκει στην ενεργή περίοδο.');
    }
    return periodAccess;
}

async function assertActiveEmploymentReviewStage1CompletionReadable(
    req, initial, input, periodAccessResolver = null
) {
    const periodAccess = periodAccessResolver
        ? await periodAccessResolver(initial.periodScope)
        : await assertActiveEmploymentReviewPeriodReadable(req, initial.base.ypokatasthma);
    return validateActiveEmploymentReviewStage1CompletionScope(req, initial, input, periodAccess);
}

async function completeWeeklyHrStage1ForScope({ req, input, requestId, reason,
    indexesAlreadyChecked = false, periodAccessResolver = null }) {
    const allowedInputFields = new Set(['ypokatasthma', 'employee_id', 'week_start', 'week_end',
        'period_start', 'period_end', 'period_control_token', 'request_id', 'reason_or_notes']);
    const forbiddenInputFields = Object.keys(input || {}).filter((field) =>
        !allowedInputFields.has(field));
    if (forbiddenInputFields.length) throw weeklyHrApiError(
        'STAGE1_COMPLETION_SCOPE_FIELDS_NOT_ALLOWED', 400,
        'Το αίτημα ολοκλήρωσης Stage 1 περιέχει μη επιτρεπτά πεδία.');
    if (!indexesAlreadyChecked) await assertWeeklyHrWorkflowIndexesReady();
    const completePeriodSlice = Boolean(input.period_start && input.period_end);
    const initial = await loadWeeklyHrContext({ req, input, completePeriodSlice });
    const periodAccess = await assertActiveEmploymentReviewStage1CompletionReadable(
        req, initial, input, periodAccessResolver
    );
    const staleHistoricalCompletion =
        periodAccess.state.effective_mode === 'HISTORICAL_RECONSTRUCTION_STALE';
    const runCompletionFence = staleHistoricalCompletion
        ? runWithStaleStage1CompletionWriteFence : runWithPeriodWriteFence;
    const commandScope = { ...initial.base, employee_id: initial.employee._id,
            employee_kodikos: initial.employee.kodikos,
            week_start: initial.week.start, week_end: initial.week.end };
    const actor = { user_id: req.session.userId, user_name:
            req.session.userName || req.session.username || String(req.session.userId || ''),
            role: req.session.userRole };
    const transactionRunner = async (work) => (await runCompletionFence({
        scope: periodAccess.scope, expectedToken: periodAccess.token,
        work: ({ session }) => work(session)
    })).result;
    const loadFreshWeekRows = async ({ session }) => (await loadWeeklyHrContext({
        req, input, session, completePeriodSlice
    })).rows;
    if (input.period_start && input.period_end) {
        return completeWeeklyHrStage1PeriodSlice({ scope: commandScope,
            period_start: input.period_start, period_end: input.period_end,
            weekRows: initial.rows, effectiveProfile: initial.effectiveProfile,
            effectiveProfilesByDate: initial.effectiveProfilesByDate,
            employment_date_scope: initial.employmentDateScope,
            companySettings: initial.companySettings,
            actor, reason_or_notes: reason, request_id: requestId,
            stateModel: ApasxoliseisWeeklyHrWorkflowStateModel,
            auditModel: ApasxoliseisWeeklyHrWorkflowAuditModel,
            transactionRunner, loadFreshWeekRows });
    }
    return completeWeeklyHrWorkflowStage1({
        scope: commandScope,
        weekRows: initial.rows,
        actor,
        reason_or_notes: reason, request_id: requestId,
        workflow_context: { effectiveProfile: initial.effectiveProfile,
            effectiveProfilesByDate: initial.effectiveProfilesByDate,
            companySettings: initial.companySettings,
            expected_date_keys: initial.employmentDateScope?.employment_owned_dates || null },
        stateModel: ApasxoliseisWeeklyHrWorkflowStateModel,
        auditModel: ApasxoliseisWeeklyHrWorkflowAuditModel,
        transactionRunner,
        fenceWeeklyInput: async ({ session }) => {
            if (!session) throw weeklyHrApiError('STAGE1_INPUT_FENCE_REQUIRED', 503,
                'Απαιτείται ενεργή συναλλαγή για τη φραγή της εβδομάδας.');
        },
        loadFreshWeekRows
    });
}
const CORRECTIVE_DELTA_LABELS = Object.freeze({
    ores_ergasias_apologistika: 'Ώρες εργασίας', ores_prostheths_ergasias_apologistika: 'Πρόσθετη εργασία',
    ores_yperergasias_apologistika: 'Υπερεργασία', ores_nominhs_yperorias_apologistika: 'Νόμιμη υπερωρία',
    ores_paranomhs_yperorias_apologistika: 'Παράνομη υπερωρία', ores_nyxtas_apologistika: 'Νυχτερινές ώρες',
    ores_argion_prosayxhsh_apologistika: 'Προσαύξηση Κυριακής/αργίας',
    ores_argion_ergasia_apologistika: 'Εργασία Κυριακής/αργίας', sixth_day_hours: 'Ώρες 6ης ημέρας',
    seventh_day_hours: 'Ώρες 7ης ημέρας', baseActualWorkAmount: 'Βασικές αποδοχές',
    premiumTotalAmount: 'Σύνολο προσαυξήσεων', grossWorkAmount: 'Συνολικό ποσό'
});
function correctiveDeltaPresentation(delta = {}) {
    const output = [];
    for (const row of delta.rows || []) for (const [field, label] of Object.entries(CORRECTIVE_DELTA_LABELS)) {
        if (Number(row[field]) !== 0) output.push({ identity: row.key || '', field: label, value: Number(row[field]) });
    }
    for (const [field, label] of Object.entries(CORRECTIVE_DELTA_LABELS)) {
        if (Number(delta.totals?.[field]) !== 0) output.push({ identity: 'Σύνολο', field: label, value: Number(delta.totals[field]) });
    }
    return output;
}

const { projectSavedBoundaryRepoDecisions } = require('../../services/ergazomenoi/savedBoundaryRepoProjectionService');

function stage3UndoAvailability(rows, audits, dailyAuditsById, {correctionEnabled=false} = {}) {
    const latest = new Map(), result = {};
    const rowIds = new Set((rows || []).map(row => String(row._id)));
    for (const audit of audits || []) {
        if (audit.action !== 'STAGE3_DAILY_RESOLVED') continue;
        const id=String(audit.prodhlomena_oraria_id || '');
        if (!rowIds.has(id)) continue;
        const previous=latest.get(id);
        if (!previous || new Date(audit.performed_at)>new Date(previous.performed_at)) latest.set(id,audit);
    }
    for (const row of rows || []) {
        const id=String(row._id), decision=latest.get(id);
        const classification=row.repo_apologistika===true && row.kathgoria_ergasias_apologistika==='ΑΝ'
            ? 'REST_REPO' : require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService').positiveClassification(row);
        if (!decision || classification!==decision.final_classification) continue;
        try {
            require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').planStage3RepoUndo({row,decision,audits:dailyAuditsById?.get(id)||[]});
            result[id]={undo_available:true,undo_classification:classification};
        } catch(error) {
            result[id]={undo_available:false,undo_classification:classification,undo_reason:error.message,
                correction_available:correctionEnabled &&
                    error.code==='STAGE3_UNDO_PRIOR_STATE_UNPROVEN',
                correction_classifications:['LEAVE','SICKNESS','ABSENCE','NON_WORK','REST_REPO'].filter(value=>value!==classification)};
            if (correctionEnabled && erganhController.stage3RestoreForDecisionBackendValidated) {
                try {
                    require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').planRestoreForDecision({
                        row,decision,audits:dailyAuditsById?.get(id)||[]});
                    result[id].restore_for_decision_available=true;
                } catch { /* The individual decision and its lock must be proven. */ }
            }
        }
    }
    return result;
}
function stage3RepoUndoCandidateRowIds(rows, audits, dailyAuditsById) {
    return Object.entries(stage3UndoAvailability(rows,audits,dailyAuditsById)).filter(([,state])=>state.undo_available).map(([id])=>id);
}

function stage3AuditDecisionDatesByEmployeeWeek(audits = []) {
    const byWeek = new Map();
    for (const audit of audits) {
        if (audit.action !== 'STAGE3_DAILY_RESOLVED') continue;
        const key = `${String(audit.employee_id || '')}|${dateKeyUtc(audit.week_start)}`;
        const dates = byWeek.get(key) || [];
        dates.push(audit.decision_date);
        byWeek.set(key, dates);
    }
    return byWeek;
}

async function buildPreparedReviewLifecycleContext({ req, policyContextRows, ownershipPeriod,
    lifecycleByKodikos, employeeByCode, periodStart, periodEnd,
    canonicalResolutionsByWeek = new Map(), preparedCompanySettings = null }) {
    await annotateWeeklyRestUndoEvidence(policyContextRows || []);
    const rowsByEmployeeWeek = new Map();
    for (const row of policyContextRows || []) {
        const key = `${String(row.kodikos || '').trim()}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`;
        if (!rowsByEmployeeWeek.has(key)) rowsByEmployeeWeek.set(key, []);
        rowsByEmployeeWeek.get(key).push(row);
    }
    const employeeCodes = [...new Set((policyContextRows || []).map((row) =>
        String(row.kodikos || '').trim()).filter(Boolean))];
    const workflowScope = { team: req.session.userTeam,
        company_kod: String(req.session.companyInUse || ''),
        ...(String(req.query.ypokatasthma || '').trim() ? {
            ypokatasthma: String(req.query.ypokatasthma).trim().padStart(4, '0') } : {}),
        ...(employeeCodes.length ? { employee_kodikos: mongoose.trusted({ $in: employeeCodes }) } : {}),
        ...(periodStart && periodEnd ? {
            week_start: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
            week_end: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) }) } : {}) };
    const [workflowStates, workflowAudits, companyPolicyRules, companySettings] = await Promise.all([
        ApasxoliseisWeeklyHrWorkflowStateModel.find(workflowScope).lean(),
        ApasxoliseisWeeklyHrWorkflowAuditModel.find(workflowScope)
            .sort({ performed_at: 1 }).lean(),
        ApasxoliseisCompanyPolicyRuleModel.find({ team: req.session.userTeam,
            company_kod: String(req.session.companyInUse || '') })
            .sort({ policy_code: 1, effective_from: 1 }).lean(),
        preparedCompanySettings || CompaniesModel.findOne({ _id: req.session.companyInUse,
            team: req.session.userTeam }).select(
            'elegxos_ypopta_mikron_diastimaton_kartas ' +
            'poly_mikro_diastima_kartas_eos_lepta mikro_diastima_kartas_eos_lepta ' +
            'mikro_diastima_kartas_max_pososto_programmatos ' +
            'mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta').lean()
    ]);
    const workflowByEmployeeWeek = new Map(workflowStates.map((state) => [
        `${String(state.employee_kodikos || '').trim()}|${dateKeyUtc(state.week_start)}`, state
    ]));
    const stage3AuditDatesByEmployeeWeek =
        stage3AuditDecisionDatesByEmployeeWeek(workflowAudits);
    const lifecycleByWeek = new Map();
    for (const [key, loadedWeekRows] of rowsByEmployeeWeek) {
        const firstRow = loadedWeekRows[0];
        const employee = lifecycleByKodikos.get(String(firstRow.kodikos || '')) ||
            employeeByCode.get(String(firstRow.kodikos || '')) || {};
        const weekStart = startOfWeekMondayUtc(firstRow.hmeromhnia);
        const weekEnd = endOfWeekSundayUtc(firstRow.hmeromhnia);
        const employmentDateScope = deriveEmploymentOwnedDateScope({
            natural_week_start: weekStart, natural_week_end: weekEnd,
            period_start: ownershipPeriod.period_start, period_end: ownershipPeriod.period_end,
            hire_date: employee.hmeromhnia_proslhpshs,
            departure_date: employee.hmeromhnia_apoxorhshs, employee });
        const weekRows = restrictWeeklyReviewRowsToEmploymentDates(
            loadedWeekRows, employmentDateScope);
        const effectiveProfilesByDate = Object.fromEntries(weekRows.map((row) => [
            dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row)
        ]));
        const state = workflowByEmployeeWeek.get(key) || {};
        lifecycleByWeek.set(key, buildWeeklyHrLifecycleProjection({
            weekRows: weekRows.map((row) => ({ ...row, team: req.session.userTeam,
                company_kod: String(req.session.companyInUse || '') })),
            effectiveProfile: effectiveProfilesByDate[dateKeyUtc(weekRows.at(-1)?.hmeromhnia)] || {},
            effectiveProfilesByDate, persistedStage1State: state.stage1 || null,
            canonicalDecisionResolution: canonicalResolutionsByWeek.get(key) || null,
            persistedStage2State: state.stage2 || null,
            persistedStage3State: state.stage3 || null,
            stage3AuditDecisionDates: stage3AuditDatesByEmployeeWeek.get(
                `${String(state.employee_id || employee._id || '')}|${dateKeyUtc(weekStart)}`) || [],
            scope: { team: req.session.userTeam,
                company_kod: String(req.session.companyInUse || ''),
                ypokatasthma: String(firstRow.ypokatasthma || '').padStart(4, '0'),
                employee_id: employee._id || firstRow.employee_id,
                employee_kodikos: firstRow.kodikos, week_start: weekStart, week_end: weekEnd },
            periodScope: employmentDateScope?.authoritative_date_set?.length &&
                employmentDateScope?.context_only_dates?.length ? ownershipPeriod : null,
            employmentDateScope, companyPolicyRules, companySettings: companySettings || {} }));
    }
    return { rowsByEmployeeWeek, workflowStates, workflowAudits, companyPolicyRules,
        companySettings: companySettings || {},
        workflowByEmployeeWeek, lifecycleByWeek };
}

function preparedSearchStage1Payload({ entry, weekRows, state, companySettings, indexState, readWarnings }) {
    weekRows = restrictWeeklyReviewRowsToEmploymentDates(weekRows, entry.lifecycle_projection?.employment_date_scope);
    const employmentDateScope = entry.lifecycle_projection?.employment_date_scope || {};
    const effectiveProfilesByDate = Object.fromEntries(weekRows.map(row => [dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row)]));
    const workflow = buildWeeklyHrWorkflowProjection({ weekRows, effectiveProfilesByDate,
        effectiveProfile: effectiveProfilesByDate[dateKeyUtc(weekRows.at(-1)?.hmeromhnia)] || {},
        persistedStage1State: state.stage1 || null, indexState, companySettings,
        expected_date_keys: employmentDateScope.employment_owned_dates || null,
        period_scope: employmentDateScope, employment_date_scope: employmentDateScope, scope: entry.scope });
                const stage1DailyPresentation = weekRows.map((row) => {
                    const actualFacts = resolveStage3DailyActualWorkFacts(row, {
                        companySettings: companySettings
                    });
                    const holidayEligibility = resolveAuthoritativeHolidayClassification({
                        row,
                        ...stage1HolidayEligibilityContext(
                            row.holiday_is_mandatory === true || row.holiday_is_optional === true ? {
                            description: row.holiday_description || '',
                            ypoxreotikh_argia: row.holiday_is_mandatory === true,
                            companyOperatesOnHoliday: row.holiday_company_operates === true
                            } : null)
                    });
                    const employmentType = normalizeReviewEmploymentType(
                        row.effective_kathestos_apasxolhshs ?? row.effective_typos_apasxolhshs
                    );
                    const intervals = (prefix) => [1, 2, 3].map((number) => ({
                        start: String(row?.[`${prefix}apo_ora_0${number}`] || ''),
                        end: String(row?.[`${prefix}eos_ora_0${number}`] || '')
                    })).filter((item) => item.start || item.end);
                    return { date: dateKeyUtc(row.hmeromhnia), employment_type: employmentType,
                        employment_label: employmentType === '0' ? 'Πλήρης'
                            : employmentType === '1' ? 'Μερική'
                                : employmentType === '2' ? 'Εκ περιτροπής / Μερική' : 'Άγνωστο',
                        declared_intervals: intervals(''), declared_hours: actualFacts.declaredWorkHours,
                        actual_work_hours: actualFacts.actualWorkHours,
                        card_intervals: intervals('cards_'), card_hours: actualFacts.cardHours,
                        holiday_classification_eligible: holidayEligibility.eligible,
                        current_apologistiko_classification:
                            row.apousia_apologistika === true ? 'ΑΠΟΥΣΙΑ'
                                : row.astheneia_apologistika === true ? 'ΑΣΘΕΝΕΙΑ'
                                    : row.adeia_apologistika === true ? 'ΑΔΕΙΑ'
                                        : String(row.kathgoria_ergasias_apologistika ||
                                            row.kathgoria_adeias_apologistika || '') };
                });

    const first = weekRows[0] || {};
    return { ...entry, scope: { ...entry.scope,
        ...(employmentDateScope.context_only_dates?.length ? {
            period_start: employmentDateScope.period_start, period_end: employmentDateScope.period_end
        } : {}) }, success: true, rows: weekRows,
        employee_name: first.employeeName || `${first.eponymo || ''} ${first.onoma || ''}`.trim(),
        read_warnings: readWarnings.filter(warning => String(warning.employee_kodikos) === String(first.kodikos)),
        stage1_daily_presentation: stage1DailyPresentation, stage1: state.stage1 || null, ...workflow,
        period_slice: entry.lifecycle_projection?.stages?.stage1?.period_slice,
        stage1_status: entry.lifecycle_projection?.stages?.stage1?.persisted_status };
}

async function loadStoredFinalizedReview(req, input = req.query, { deferValidation = false } = {}) {
    const scope = await activeEmploymentReviewPeriodScope(req, input.ypokatasthma);
    const from = input.apo_hmeromhnia || input.period_start || scope.period_start;
    const to = input.eos_hmeromhnia || input.period_end || scope.period_end;
    if (!dateKeyUtc(from) || !dateKeyUtc(to)) throw frozenReadError('INVALID_PERIOD_SCOPE');
    if (deferValidation && req.method === 'GET' && req.path === '/api/prodhlomena-oraria/review' &&
        process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED !== 'false' && process.env.PAYROLL_MEMORY_CACHE_ENABLED !== 'false') {
        const record = await readPresentationPeriodRecord(req, { scope });
        if (record?.status !== 'FINALIZED') {
            const stateRead = readPresentationPeriodControl(req, { scope });
            stateRead.catch(() => {});
            return { scope, state: null, stateRead, projection: null };
        }
    }
    const state = await readPresentationPeriodControl(req, { scope });
    if (state.stored_status !== 'FINALIZED') return { scope, state, projection: null };
    if (dateKeyUtc(from) < dateKeyUtc(scope.period_start) || dateKeyUtc(to) > dateKeyUtc(scope.period_end) ||
        dateKeyUtc(from) > dateKeyUtc(to)) throw frozenReadError('PERIOD_CONTROL_SCOPE_MISMATCH');
    if (!state.frozen_snapshot_id) throw frozenReadError();
    const document = await ApasxoliseisPeriodFrozenSnapshotModel.findOne({
        _id: state.frozen_snapshot_id, ...scope,
        ...(state.frozen_snapshot_fingerprint ? {
            frozen_snapshot_fingerprint: state.frozen_snapshot_fingerprint } : {})
    }).lean();
    const projection = projectStoredFrozenReview({ snapshot: document?.frozen_snapshot, scope,
        kodikos: input.kodikos || '', from, to });
    projection.frozen_snapshot_fingerprint = document.frozen_snapshot_fingerprint;
    projection.rows.__frozenSnapshotFingerprint = document.frozen_snapshot_fingerprint;
    const corrective = await ApasxoliseisPeriodCorrectiveCaseModel.findOne({ ...scope,
        status: mongoose.trusted({ $in: ['ACTIVE', 'CLOSED'] }) })
        .select('case_id status corrected_result corrective_delta corrected_result_fingerprint requires_new_submission can_submit_correction')
        .sort({ opened_at: -1 }).lean();
    if (corrective) corrective.payroll_postings = await ApasxoliseisCorrectivePayrollPostingModel
        .find({ ...scope, case_id: corrective.case_id }).lean();
    projection.corrective = corrective;
    projection.rows.__corrective = corrective;
    return { scope, state, projection };
}

async function loadStoredDraftReview(req, rows, warnings, scope, employees = []) {
    const workflowStates = await ApasxoliseisWeeklyHrWorkflowStateModel.find({
        team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
        week_start: mongoose.trusted({ $lte: endOfWeekSundayUtc(scope.period_end) }),
        week_end: mongoose.trusted({ $gte: startOfWeekMondayUtc(scope.period_start) })
    }).lean();
    const projection = projectStoredDraftReview({ rows, scope, employees, workflowStates, warnings });
    projection.rows.__storedStage1Payloads = projection.payloads;
    return projection;
}

function storedStage1Payload(projection, input) {
    const result = projection.payloads.find(payload =>
        dateKeyUtc(payload.scope.week_start) === dateKeyUtc(input.week_start) &&
        dateKeyUtc(payload.scope.week_end) === dateKeyUtc(input.week_end) &&
        (input.employee_kodikos ? String(payload.scope.employee_kodikos) === String(input.employee_kodikos)
            : String(payload.scope.employee_id) === String(input.employee_id)) &&
        (!input.employee_id || !payload.scope.employee_id ||
            String(input.employee_id) === String(payload.scope.employee_id)));
    if (!result) throw frozenReadError('FINALIZED_WEEK_NOT_FOUND');
    return result;
}

async function getReviewRowsForExport(req, { includeLifecycle = true,
    tolerateIncompleteLifecycle = false } = {}) {
    const storedRead = await loadStoredFinalizedReview(req);
    if (storedRead?.projection) return storedRead.projection.rows;
    const ownershipPeriod = await activeEmploymentReviewPeriodDates(req);
    const reviewFilter = buildProdhlomenaReviewFilter(req);
    const { employees: lifecycleEmployees, employmentScope } = await applyEmploymentDepartureScopeToFilters({
        filters: [reviewFilter],
        team: req.session.userTeam,
        companyId: req.session.companyInUse,
        ypokatasthma: req.query.ypokatasthma,
        kodikos: req.query.kodikos
    });
    const lifecycleByKodikos = new Map(
        lifecycleEmployees.map((employee) => [String(employee.kodikos || ''), employee])
    );
    await assertErganiScopeCurrent(ProdhlomenaOrariaModel, reviewFilter, null, { employmentScope });
    const loadedReviewRows = await ProdhlomenaOrariaModel.find(reviewFilter)
        .select(REVIEW_SELECT_FIELDS)
        .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })
        .lean();
    assertErganiResultsCurrent(loadedReviewRows);
    const employmentIdentity = row => `${String(row.ypokatasthma || '').padStart(4, '0')}|${String(row.kodikos || '')}`;
    const lifecycleByIdentity = new Map();
    for (const employee of lifecycleEmployees) {
        const key = employmentIdentity(employee);
        if (!lifecycleByIdentity.has(key)) lifecycleByIdentity.set(key, []);
        lifecycleByIdentity.get(key).push(employee);
    }
    const rows = loadedReviewRows.filter((row) => {
        const employees = lifecycleByIdentity.get(employmentIdentity(row));
        return !employees || !dateKeyUtc(row.hmeromhnia) ||
            employees.some(employee => isDateWithinEmploymentPeriod(row.hmeromhnia, employee));
    });
    const companySettings = await loadSuspiciousShortCompanySettings({
        team: req.session.userTeam, companyId: req.session.companyInUse
    });

    const kodikoi = [...new Set(rows.map((r) => r.kodikos).filter(Boolean))];

    const ergazomenoi = kodikoi.length
        ? await ErgazomenoiModel.find(finalizedEmployeeFilter({
              team: req.session.userTeam,
              company_kod: req.session.companyInUse,
              kodikos: mongoose.trusted({ $in: kodikoi })
          }))
              .select(temporalProfile.profileSelect(
                  'kodikos eponymo onoma ypokatasthma hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
                      'hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                      'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs ' +
                      'typos_apasxolhshs typos_ebdomadas pososto_prosayxhshs_6hs_hmeras ' +
                      'nomimoOromisthio pragmatikoOromisthio typos_ergazomenon ' +
                      'eidikh_kathgoria_ergazomenoy eidikh_periptosh ' +
                      'afora_daneismo_ergazomenoy typos_ergodoth_daneismoy ' +
                      'hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy ' +
                      'afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth'
              ))
              .lean()
        : [];

    const ergByKodikos = new Map(ergazomenoi.map((e) => [e.kodikos, e]));

    const periodStart = req.query.apo_hmeromhnia
        ? clampDateStartUtc(`${req.query.apo_hmeromhnia}T00:00:00.000Z`)
        : rows.length
          ? clampDateStartUtc(rows[0].hmeromhnia)
          : null;

    const periodEnd = req.query.eos_hmeromhnia
        ? clampDateEndUtc(`${req.query.eos_hmeromhnia}T23:59:59.999Z`)
        : rows.length
          ? clampDateEndUtc(rows[rows.length - 1].hmeromhnia)
          : null;

    const istorikoRowsByKodikos = new Map();

    if (kodikoi.length > 0 && periodStart && periodEnd) {
        const istorikoRows = await readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
            team: req.session.userTeam,
            company_kod: req.session.companyInUse,
            kodikos: mongoose.trusted({ $in: kodikoi }),
            $or: mongoose.trusted([
                temporalProfile.legacyBreakQuery(periodEnd, mongoose.trusted),
                {
                    hmeromhnia_isxyos_oron_ergasias_apo: mongoose.trusted({ $lte: periodEnd }),
                    $or: mongoose.trusted([
                        {
                            hmeromhnia_isxyos_oron_ergasias_eos: mongoose.trusted({
                                $gte: periodStart
                            })
                        },
                        { hmeromhnia_isxyos_oron_ergasias_eos: null }
                    ])
                },
                {
                    hmeromhnia_isxyos_oron_ergasias_apo: null,
                    hmeromhnia_allaghs_orarioy_apo: mongoose.trusted({ $lte: periodEnd }),
                    $or: mongoose.trusted([
                        { hmeromhnia_allaghs_orarioy_eos: mongoose.trusted({ $gte: periodStart }) },
                        { hmeromhnia_allaghs_orarioy_eos: null }
                    ])
                },
                {
                    hmeromhnia_isxyos_oron_ergasias_apo: null,
                    hmeromhnia_allaghs_orarioy_apo: null,
                    hmeromhnia_allaghs_symbashs: mongoose.trusted({ $lte: periodEnd })
                }
            ])
        })
            .select(temporalProfile.profileSelect(
                'kodikos aa_eggrafhs hmeromhnia_allaghs_symbashs ' +
                    'hmeromhnia_allaghs_orarioy_apo hmeromhnia_allaghs_orarioy_eos ' +
                    'hmeromhnia_isxyos_oron_ergasias_apo hmeromhnia_isxyos_oron_ergasias_eos ' +
                    'hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                    'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs ' +
                    'typos_apasxolhshs typos_ebdomadas pososto_prosayxhshs_6hs_hmeras ' +
                    'nomimoOromisthio pragmatikoOromisthio ' +
                    'employment_profile_source afora_allagh_oron_ergasias createdAt'
            ))
            .sort({
                kodikos: 1,
                hmeromhnia_isxyos_oron_ergasias_apo: 1,
                hmeromhnia_allaghs_orarioy_apo: 1,
                hmeromhnia_allaghs_symbashs: 1,
                createdAt: 1
            })
            .lean());

        for (const row of istorikoRows) {
            const key = String(row.kodikos || '').trim();
            if (!key) continue;
            if (!istorikoRowsByKodikos.has(key)) istorikoRowsByKodikos.set(key, []);
            istorikoRowsByKodikos.get(key).push(row);
        }
    }

    const borrowedProfileContexts = await preloadBorrowedEmploymentProfileContexts({
        team: req.session.userTeam, employees: ergazomenoi
    });
    const readWarnings = [];
    const resolveReviewProfile = (reviewDate, employee, history) =>
        resolveProfileForStoredRead(() => resolveEffectiveEmploymentProfileForReviewDate({ reviewDate,
            normalEmployee: employee, normalHistory: history,
            borrowedContext: borrowedProfileContexts.get(
                borrowedProfileEmployeeKey(employee)) || null }),
        { employeeKodikos: employee.kodikos, warnings: readWarnings });

    const deviations = await ProdhlomenaOrariaDeviationsModel.find(buildReviewDeviationsFilter(req))
        .sort({ ypokatasthma: 1, kodikos: 1, week_apo: 1 })
        .lean();

    const phasePreparedRows = periodStart && periodEnd && kodikoi.length
        ? await ProdhlomenaOrariaModel.find({
            team: req.session.userTeam,
            company_kod: String(req.session.companyInUse || ''),
            ...(String(req.query.ypokatasthma || '').trim() ? {
                ypokatasthma: String(req.query.ypokatasthma).trim().padStart(4, '0') } : {}),
            kodikos: mongoose.trusted({ $in: kodikoi }),
            hmeromhnia: mongoose.trusted({
                $gte: startOfWeekMondayUtc(periodStart),
                $lte: endOfWeekSundayUtc(periodEnd) })
        }).sort({ kodikos: 1, hmeromhnia: 1 }).lean()
        : rows;
    const phaseRowsByEmployee = new Map();
    for (const row of phasePreparedRows) {
        const key = String(row.kodikos || '').trim();
        if (!phaseRowsByEmployee.has(key)) phaseRowsByEmployee.set(key, []);
        phaseRowsByEmployee.get(key).push(row);
    }
    const preparedPhaseHistories = buildPreparedPhaseHistoryMaps({
        historyByEmployee: istorikoRowsByKodikos, employeeByCode: ergByKodikos,
        periodStart, periodEnd });
    const phaseContextByKodikos = await buildReviewPhaseContextByKodikos({
        team: req.session.userTeam,
        company_kod: req.session.companyInUse,
        kodikoi,
        ypokatasthma: String(req.query.ypokatasthma || '').trim(),
        periodStart,
        periodEnd,
        employeeByCode: ergByKodikos,
        ...preparedPhaseHistories,
        rowsByEmployee: phaseRowsByEmployee
    });

    const noCardsDisplayContext =
        periodStart && periodEnd
            ? await buildNoCardsDisplayContext({
                  team: req.session.userTeam,
                  companyId: req.session.companyInUse,
                  companyKodikos: req.session.companyKodikos,
                  etos: req.session.yearInUse,
                  periodStart,
                  periodEnd
              })
            : {};

    const enrichReviewRow = (row) => {
        const erg = ergByKodikos.get(row.kodikos) || {};
        const istorikoRowsForEmployee =
            istorikoRowsByKodikos.get(String(row.kodikos || '').trim()) || [];
        const effectiveProfile = resolveReviewProfile(
            row.hmeromhnia, erg || {}, istorikoRowsForEmployee
        );
        const reviewPhaseCode = getReviewPhaseCodeForRow(row, phaseContextByKodikos);
        const preparedRow = effectiveProfile.resolution_blocked ? { ...row,
            effective_profile_resolution_blocked: true,
            effective_profile_resolution_reason: effectiveProfile.resolution_reason
        } : prepareWeeklyHrStage2LifecycleRow({ row, effectiveProfile, reviewPhaseCode });
        const leaveProvenance = classifyLeaveProvenance(preparedRow);

        return {
            ...preparedRow, ...row,
            suspicious_short_card_interval: detectSuspiciousShortCardInterval(
                preparedRow, companySettings),
            noCardsDisplayStatus: resolveReviewNoCardsDisplayStatus(
                preparedRow,
                noCardsDisplayContext
            ),
            leave_provenance: leaveProvenance,
            is_auto_calculated_leave:
                leaveProvenance === LEAVE_PROVENANCE.AUTO_CALCULATED_LEAVE,
            eponymo: erg.eponymo || '',
            onoma: erg.onoma || '',
            employeeName: `${erg.eponymo || ''} ${erg.onoma || ''}`.trim(),
            exportYpokatasthma: preparedRow.ypokatasthma || erg.ypokatasthma || '',
            effective_external_break_minutes: erg.dialleima_entos_ektos_orarioy === true
                ? 0 : Math.max(Number.parseInt(erg.dialleima_se_lepta || 0, 10) || 0, 0)
        };
    };
    const enrichedRows = rows.map(enrichReviewRow);
    await annotateWeeklyRestUndoEvidence(enrichedRows);
    let policyContextRows = enrichedRows;
    if (rows.length > 0 && periodStart && periodEnd) {
        const boundaryContextRows = phasePreparedRows.map(enrichReviewRow);
        policyContextRows = restrictBoundaryContextToPeriodEmployees(
            enrichedRows,
            boundaryContextRows
        );
    }

    const exportDeviations = deviations
        .filter((deviation) =>
            isWeekFullyWithinEmploymentPeriod(
                deviation.week_apo,
                lifecycleByKodikos.get(String(deviation.kodikos)) ||
                    ergByKodikos.get(String(deviation.kodikos)) ||
                    {}
            )
        )
        .map(mapDeviationForReviewExport);

    const decisionRangeFilter = periodStart && periodEnd ? {
        week_start: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
        week_end: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) })
    } : {};
    const [approvals, decisions, executions, canonicalDecisions] = await Promise.all([
        ApasxoliseisPolicyPreviewApprovalModel.find({
            team: req.session.userTeam,
            company_kod: req.session.companyInUse,
            decision_status: 'RECORDED',
            ...(periodStart && periodEnd ? {
                apo_hmeromhnia: mongoose.trusted({ $lte: periodEnd }),
                eos_hmeromhnia: mongoose.trusted({ $gte: periodStart })
            } : {})
        }).sort({ created_at: -1 }).lean(),
        ApasxoliseisWeeklyRepoTransferDecisionModel.find({
            team: req.session.userTeam,
            company_kod: req.session.companyInUse,
            decision_status: 'RECORDED',
            ...decisionRangeFilter
        }).sort({ created_at: -1 }).lean(),
        ApasxoliseisWeeklyRepoTransferExecutionModel.find({
            team: req.session.userTeam,
            company_kod: req.session.companyInUse,
            execution_status: 'APPLIED',
            ...decisionRangeFilter
        }).sort({ applied_at: -1 }).lean(),
        kodikoi.length && periodStart && periodEnd
            ? ApasxoliseisWeeklyCanonicalDecisionModel.find({
            team: req.session.userTeam,
            company_kod: req.session.companyInUse,
            decision_status: 'RECORDED',
            ...(String(req.query.ypokatasthma || '').trim()
                ? { ypokatasthma: String(req.query.ypokatasthma).trim().padStart(4, '0') } : {}),
            $or: mongoose.trusted([
                { employee_kodikos: mongoose.trusted({ $in: kodikoi }), ...decisionRangeFilter },
                { reuse_scope: 'FUTURE_IDENTICAL', reuse_status: 'ACTIVE',
                    reuse_effective_from: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
                    $or: mongoose.trusted([
                        { reuse_effective_to: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) }) },
                        { reuse_effective_to: null }
                    ]) }
            ])
        }).sort({ created_at: -1 }).lean()
            : Promise.resolve([])
    ]);
    projectSavedBoundaryRepoDecisions([enrichedRows, policyContextRows],
        decisions.filter(decision => decision.resolution_kind === 'DEFERRED_CROSS_PERIOD_REPO_RESOLUTION'));
    const executionByDecisionId = new Map(
        executions.map((execution) => [String(execution.decision_id || ''), execution])
    );
    const decisionsWithApplyState = decisions.map((decision) => ({
        ...decision,
        ...(executionByDecisionId.get(String(decision._id || '')) || {})
    }));
    const atomicAnalysisStart = periodStart ? startOfWeekMondayUtc(periodStart) : null;
    const atomicAnalysisEnd = periodEnd ? endOfWeekSundayUtc(periodEnd) : null;
    const atomicScenarioContext = atomicAnalysisStart && atomicAnalysisEnd
        ? await buildNoCardsDisplayContext({
              team: req.session.userTeam,
              companyId: req.session.companyInUse,
              companyKodikos: req.session.companyKodikos,
              etos: req.session.yearInUse,
              periodStart: atomicAnalysisStart,
              periodEnd: atomicAnalysisEnd
          })
        : null;
    const activeReusableApprovals = await listActiveReusablePolicyDecisionRecords({
        session: req.session,
        ypokatasthma: String(req.query.ypokatasthma || '').trim()
    });
    const atomicGroupProjection = await buildAtomicRepoTransferPolicyPreviewProjection({
        sessionTeam: req.session.userTeam,
        companyId: req.session.companyInUse,
        fullPeriodFilter: reviewFilter,
        requestedPeriodStart: periodStart,
        requestedPeriodEnd: periodEnd,
        authoritativeAsOfDate: req.session.appDate,
        holidayByDateKey: atomicScenarioContext?.argiesByDateKey || new Map(),
        holidayContextResolved: Boolean(atomicScenarioContext?.argiesByDateKey instanceof Map),
        reusableApprovals: activeReusableApprovals,
        includeContextGroups: true
    });
    const canonicalDecisionsByWeek = groupWeeklyCanonicalDecisions(canonicalDecisions);
    const executionsByEmployeeWeek = new Map();
    for (const execution of executions) {
        const key = `${String(execution.employee_kodikos || '')}|${dateKeyUtc(execution.week_start)}|${dateKeyUtc(execution.week_end)}`;
        if (!executionsByEmployeeWeek.has(key)) executionsByEmployeeWeek.set(key, []);
        executionsByEmployeeWeek.get(key).push(execution);
    }
    const canonicalResolutionsByWeek = new Map();
    const finalWeeklyAnalysisByWeek = new Map();
    const stage2DailyResolutionsByDate = new Map();
    const reviewWeekRows = new Map();
    for (const row of policyContextRows) {
        const weekStart = dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia));
        const key = `${String(row.kodikos || '').trim()}|${weekStart}`;
        if (!reviewWeekRows.has(key)) reviewWeekRows.set(key, []);
        reviewWeekRows.get(key).push(row);
    }
    const classicStage1States = includeLifecycle === false && reviewWeekRows.size > 0
        ? await ApasxoliseisWeeklyHrWorkflowStateModel.find({
            team: req.session.userTeam,
            company_kod: String(req.session.companyInUse || ''),
            ...(String(req.query.ypokatasthma || '').trim()
                ? { ypokatasthma: String(req.query.ypokatasthma).trim().padStart(4, '0') }
                : {}),
            ...(kodikoi.length
                ? { employee_kodikos: mongoose.trusted({ $in: kodikoi }) }
                : {}),
            week_start: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
            week_end: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) })
        }).select('employee_kodikos week_start stage1').lean()
        : [];
    const classicStage1StateByWeek = new Map(classicStage1States.map((state) => [
        `${String(state.employee_kodikos || '').trim()}|${dateKeyUtc(state.week_start)}`,
        state.stage1 || null
    ]));
    for (const [projectionKey, weekRows] of reviewWeekRows) {
        const firstRow = weekRows[0];
        const employee = lifecycleByKodikos.get(String(firstRow.kodikos || '')) ||
            ergByKodikos.get(firstRow.kodikos) || {};
        const naturalWeekStart = startOfWeekMondayUtc(firstRow.hmeromhnia);
        const naturalWeekEnd = endOfWeekSundayUtc(firstRow.hmeromhnia);
        const week = { naturalWeekStart, naturalWeekEnd, weekStart: naturalWeekStart,
            weekEnd: naturalWeekEnd, isFullWeek: weekRows.length === 7 };
        const histories = istorikoRowsByKodikos.get(String(firstRow.kodikos || '').trim()) || [];
        const employmentDateScope = deriveEmploymentOwnedDateScope({
            natural_week_start: naturalWeekStart,
            natural_week_end: naturalWeekEnd,
            period_start: ownershipPeriod.period_start,
            period_end: ownershipPeriod.period_end,
            hire_date: employee.hmeromhnia_proslhpshs,
            departure_date: employee.hmeromhnia_apoxorhshs,
            employee
        });
        const employmentOwnedDateSet = new Set(
            employmentDateScope?.employment_owned_dates || weekRows.map((row) => dateKeyUtc(row.hmeromhnia))
        );
        const analysisRows = weekRows.filter((row) =>
            employmentOwnedDateSet.has(dateKeyUtc(row.hmeromhnia)));
        const effectiveProfilesByDate = Object.fromEntries(analysisRows.map((row) => [
            dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row)
        ]));
        const effectiveProfile = effectiveProfilesByDate[
            dateKeyUtc(analysisRows.at(-1)?.hmeromhnia)
        ] || {};
        const automaticAnalysis = analyzeWeeklySixthSeventhDay({
            weekRows: analysisRows,
            effectiveProfile,
            effectiveProfilesByDate,
            companySettings,
            expectedDateKeys: employmentDateScope?.employment_owned_dates || null,
            hourlyRate: effectiveProfile.pragmatikoOromisthio
        });
        if (includeLifecycle === false) {
            const lifecycle = buildWeeklyHrLifecycleProjection({
                weekRows: analysisRows.map((row) => ({ ...row,
                    team: req.session.userTeam,
                    company_kod: String(req.session.companyInUse || ''),
                    employee_id: employee._id || row.employee_id
                })),
                effectiveProfile,
                effectiveProfilesByDate,
                persistedStage1State: classicStage1StateByWeek.get(projectionKey) || null,
                scope: {
                    team: req.session.userTeam,
                    company_kod: String(req.session.companyInUse || ''),
                    ypokatasthma: String(firstRow.ypokatasthma || '').padStart(4, '0'),
                    employee_id: employee._id || firstRow.employee_id,
                    employee_kodikos: firstRow.kodikos,
                    week_start: naturalWeekStart,
                    week_end: naturalWeekEnd
                },
                periodScope: null,
                employmentDateScope,
                companySettings
            });
            (lifecycle.stages.stage3.stage2_automatic_resolution_items || []).forEach((item) => {
                stage2DailyResolutionsByDate.set(
                    `${String(firstRow.kodikos || '').trim()}|${item.date}`,
                    { date: item.date, classification: item.classification }
                );
            });
        }
        const decisionKey = weeklyCanonicalDecisionGroupKey({
            ypokatasthma: firstRow.ypokatasthma || employee.ypokatasthma,
            employee_kodikos: firstRow.kodikos,
            week_start: naturalWeekStart,
            week_end: naturalWeekEnd
        });
        const records = [
            ...(canonicalDecisionsByWeek.get(decisionKey) || []),
            ...(canonicalDecisionsByWeek.get('__REUSABLE__') || [])
        ];
        let finalAnalysis = automaticAnalysis;
        if (records.length && automaticAnalysis.status === 'NEEDS_HR_DECISION') {
            const matchingExecutions = executionsByEmployeeWeek.get(
                `${String(firstRow.kodikos || '')}|${dateKeyUtc(naturalWeekStart)}|${dateKeyUtc(naturalWeekEnd)}`
            ) || [];
            const entriesByRowId = {};
            matchingExecutions.forEach((execution) => {
                for (const [field, role] of [['source_prodhlomena_oraria_id', 'SOURCE'],
                    ['target_prodhlomena_oraria_id', 'TARGET']]) {
                    const rowId = String(execution[field] || '');
                    if (rowId) entriesByRowId[rowId] = { state: 'PROTECTED', rowId,
                        executionId: String(execution._id || ''), role };
                }
            });
            const snapshotInput = buildWeeklyCanonicalDecisionSnapshotInput({
                team: req.session.userTeam, company_kod: req.session.companyInUse,
                employee, week, weekRows: analysisRows, effectiveProfile, profileHistory: histories,
                automaticAnalysis, appliedProtectionContext: { entriesByRowId }
            });
            const canonicalResolution = resolveWeeklyCanonicalDecisionAnalysis({
                automaticAnalysis, snapshotInput, decisionRecords: records, weekRows: analysisRows,
                effectiveProfile, employee, profileHistory: histories
            });
            canonicalResolutionsByWeek.set(projectionKey, canonicalResolution);
            finalAnalysis = canonicalResolution?.analysis || automaticAnalysis;
        }
        finalWeeklyAnalysisByWeek.set(projectionKey, finalAnalysis);
    }
    const projection = buildReviewExportProjection({
        rows: enrichedRows,
        policyRows: policyContextRows,
        approvals,
        decisions: decisionsWithApplyState,
        canonicalResolutionsByWeek,
        deviations: exportDeviations,
        atomicGroupProjection,
        findingsOnly: false
    });
    projection.rows.__readWarnings = readWarnings;
    projection.rows.__deviations = exportDeviations;
    projection.rows.__projectionTotals = projection.totals;
    projection.rows.__policyVersion = projection.policyVersion;
    projection.rows.__repoTransferDecisions = decisionsWithApplyState;
    projection.rows.__rawRepoTransferDecisions = decisions;
    projection.rows.__rawRepoTransferExecutions = executions;
    projection.rows.__employeeByCode = ergByKodikos;
    projection.rows.__historyByCode = istorikoRowsByKodikos;
    projection.rows.__atomicHolidayContext = atomicScenarioContext;
    projection.rows.__periodStart = periodStart;
    projection.rows.__periodEnd = periodEnd;
    projection.rows.__finalWeeklyAnalysisByWeek = finalWeeklyAnalysisByWeek;
    projection.rows.__stage2DailyResolutionsByDate = stage2DailyResolutionsByDate;
    projection.rows.__preparedPolicyContextRows = policyContextRows;
    projection.rows.__companySettings = companySettings;
    if (includeLifecycle === false) return projection.rows;

    const workflowScope = {
        team: req.session.userTeam,
        company_kod: String(req.session.companyInUse || ''),
        ...(String(req.query.ypokatasthma || '').trim()
            ? { ypokatasthma: String(req.query.ypokatasthma).trim().padStart(4, '0') }
            : {}),
        ...(kodikoi.length ? { employee_kodikos: mongoose.trusted({ $in: kodikoi }) } : {}),
        ...(periodStart && periodEnd ? {
            week_start: mongoose.trusted({ $lte: endOfWeekSundayUtc(periodEnd) }),
            week_end: mongoose.trusted({ $gte: startOfWeekMondayUtc(periodStart) })
        } : {})
    };
    const [workflowStates, workflowAudits, companyPolicyRules] = await Promise.all([
        ApasxoliseisWeeklyHrWorkflowStateModel.find(workflowScope).lean(),
        ApasxoliseisWeeklyHrWorkflowAuditModel.find(workflowScope)
            .sort({ performed_at: 1 }).lean(),
        ApasxoliseisCompanyPolicyRuleModel.find({
            team: req.session.userTeam,
            company_kod: String(req.session.companyInUse || '')
        }).sort({ policy_code: 1, effective_from: 1 }).lean()
    ]);
    const workflowStateByWeek = new Map(workflowStates.map((state) => [
        `${String(state.employee_kodikos || '').trim()}|${dateKeyUtc(state.week_start)}`,
        state
    ]));
    const stage3AuditDatesByEmployeeWeek =
        stage3AuditDecisionDatesByEmployeeWeek(workflowAudits);
    const lifecycleByWeek = new Map();
    for (const [key, loadedWeekRows] of reviewWeekRows) {
        const firstRow = loadedWeekRows[0];
        const employee = lifecycleByKodikos.get(String(firstRow.kodikos || '')) ||
            ergByKodikos.get(String(firstRow.kodikos || '')) || {};
        const naturalWeekStart = startOfWeekMondayUtc(firstRow.hmeromhnia);
        const naturalWeekEnd = endOfWeekSundayUtc(firstRow.hmeromhnia);
        const employmentDateScope = deriveEmploymentOwnedDateScope({
            natural_week_start: naturalWeekStart,
            natural_week_end: naturalWeekEnd,
            period_start: ownershipPeriod.period_start,
            period_end: ownershipPeriod.period_end,
            hire_date: employee.hmeromhnia_proslhpshs,
            departure_date: employee.hmeromhnia_apoxorhshs,
            employee
        });
        const weekRows = restrictWeeklyReviewRowsToEmploymentDates(
            loadedWeekRows, employmentDateScope);
        const effectiveProfilesByDate = Object.fromEntries(weekRows.map((row) => [
            dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row)
        ]));
        const effectiveProfile = effectiveProfilesByDate[dateKeyUtc(weekRows.at(-1)?.hmeromhnia)] || {};
        const state = workflowStateByWeek.get(key) || {};
        try { lifecycleByWeek.set(key, buildWeeklyHrLifecycleProjection({
            weekRows: weekRows.map((row) => ({ ...row,
                team: req.session.userTeam,
                company_kod: String(req.session.companyInUse || '')
            })),
            effectiveProfile,
            effectiveProfilesByDate,
            persistedStage1State: state.stage1 || null,
            persistedStage2State: state.stage2 || null,
            persistedStage3State: state.stage3 || null,
            stage3AuditDecisionDates: stage3AuditDatesByEmployeeWeek.get(
                `${String(state.employee_id || employee._id || '')}|${dateKeyUtc(naturalWeekStart)}`) || [],
            scope: {
                team: req.session.userTeam,
                company_kod: String(req.session.companyInUse || ''),
                ypokatasthma: String(firstRow.ypokatasthma || '').padStart(4, '0'),
                employee_id: employee._id || firstRow.employee_id,
                employee_kodikos: firstRow.kodikos,
                week_start: naturalWeekStart,
                week_end: naturalWeekEnd
            },
            periodScope: employmentDateScope?.authoritative_date_set?.length &&
                employmentDateScope?.context_only_dates?.length ? ownershipPeriod : null,
            employmentDateScope,
            companyPolicyRules,
            companySettings
        })); } catch (error) {
            if (!(tolerateIncompleteLifecycle && error?.code === 'INCOMPLETE_NATURAL_WEEK')) {
                throw error;
            }
        }
    }
    projection.rows.__workflowStates = workflowStates;
    projection.rows.__workflowAudits = workflowAudits;
    projection.rows.__lifecycleByWeek = lifecycleByWeek;
    return projection.rows;
}

async function buildEmploymentReviewReportForRequest(req, { includeLifecycle = true } = {}) {
    const rows = await getReviewRowsForExport(req, { includeLifecycle });
    let periodControl = null;
    try {
        const scope = await activeEmploymentReviewPeriodScope(req, req.query.ypokatasthma);
        periodControl = await getPeriodControl({ scope });
    } catch (_) {
        periodControl = null;
    }
    return buildEmploymentReviewReportProjection({
        rows,
        workflowStates: rows.__workflowStates || [],
        workflowAudits: rows.__workflowAudits || [],
        lifecycleByWeek: rows.__lifecycleByWeek || new Map(),
        finalWeeklyAnalysisByWeek: rows.__finalWeeklyAnalysisByWeek || new Map(),
        stage2DailyResolutionsByDate: rows.__stage2DailyResolutionsByDate || new Map(),
        repoTransferDecisions: rows.__repoTransferDecisions || [],
        metadata: {
            team: req.session.userTeam || '',
            generatedBy: req.session.userName || req.session.username ||
                String(req.session.userId || ''),
            companyName: req.session.companyDescription || req.session.companyKodikos ||
                String(req.session.companyInUse || ''),
            companyCode: req.session.companyKodikos || '',
            branch: String(req.query.ypokatasthma || '').trim().padStart(4, '0'),
            periodStart: rows.__periodStart || req.query.apo_hmeromhnia,
            periodEnd: rows.__periodEnd || req.query.eos_hmeromhnia,
            periodStatus: periodControl?.stored_status || '',
            periodVersion: periodControl?.version || periodControl?.period_control_version || '',
            reconstructionStatus: periodControl?.historical_reconstruction_status || '',
            reconstructionVersion: periodControl?.historical_reconstruction_version || '',
            policyVersion: rows.__policyVersion || '',
            frozenFingerprint: rows.__frozenSnapshotFingerprint || '',
            generatedAt: new Date()
        }
    });
}

async function sendEmploymentReviewWorkbook(req, res) {
    const report = await buildEmploymentReviewReportForRequest(req, { includeLifecycle: false });
    const workbook = buildEmploymentReviewWorkbook(report);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="elegxos_apasxolhseon_${Date.now()}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
}

async function sendEmploymentReviewPdf(req, res, { dossier = false } = {}) {
    const previewId = String(req.query?.preview_id || '').trim();
    if (previewId && !employmentReviewPdfCache.isValidPreviewId(previewId)) {
        return res.status(400).json({ success: false, message: 'Μη έγκυρο αναγνωριστικό προεπισκόπησης PDF.' });
    }
    const sourceScope = await activeEmploymentReviewPeriodScope(req, req.query.ypokatasthma);
    const sourceRevision = await readReviewErganiSourceRevision(sourceScope);
    const report = await buildEmploymentReviewReportForRequest(req, {
        includeLifecycle: dossier
    });
    assertErganiRevisionMatches(sourceRevision, await readReviewErganiSourceRevision(sourceScope));
    const doc = buildEmploymentReviewPdf(report, { dossier });
    const fileNameInput = { team: report.metadata.team,
            companyCode: report.metadata.companyCode,
            companyName: report.metadata.companyName,
            periodStart: report.metadata.periodStart,
            periodEnd: report.metadata.periodEnd };
    const fileName = dossier
        ? buildDossierPdfFileName(fileNameInput)
        : buildSimplePdfFileName(fileNameInput);
    res.removeHeader('X-Frame-Options');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'");
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
        `inline; filename="employment_review.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    if (!previewId) {
        doc.pipe(res);
        doc.end();
        return;
    }
    const entry = await employmentReviewPdfCache.storeDocument({
        previewId,
        fileName,
        sessionId: req.sessionID,
        userId: req.session?.userId,
        reportType: dossier ? 'dossier' : 'simple',
        document: doc,
        sourceBinding: { scope: sourceScope, revision: sourceRevision }
    });
    fs.createReadStream(entry.filePath).pipe(res);
}
function makeReviewPdfDocument() {
    const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        // Μικρότερα margins ώστε ο πίνακας να πιάνει πραγματικά όλο το πλάτος
        // της A4 landscape και να μην μένει κενός χώρος δεξιά.
        margins: { top: 18, left: 10, right: 10, bottom: 18 },
        bufferPages: true
    });

    const fontCandidates = [
        {
            regular: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            bold: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
        },
        {
            regular: path.join(process.cwd(), 'fonts/DejaVuSans/DejaVuSans.ttf'),
            bold: path.join(process.cwd(), 'fonts/DejaVuSans/DejaVuSans-Bold.ttf')
        },
        {
            regular: path.join(process.cwd(), 'fonts/JetBrainsMono/JetBrainsMono-Regular.ttf'),
            bold: path.join(process.cwd(), 'fonts/JetBrainsMono/JetBrainsMono-Bold.ttf')
        }
    ];

    const selectedFonts = fontCandidates.find(
        (candidate) => fs.existsSync(candidate.regular) && fs.existsSync(candidate.bold)
    );

    if (selectedFonts) {
        doc.registerFont('ReviewRegular', selectedFonts.regular);
        doc.registerFont('ReviewBold', selectedFonts.bold);
        doc.font('ReviewRegular');
    } else {
        doc.font('Helvetica');
    }

    return doc;
}

// ============================================================================
// E7N REST helpers
// ============================================================================
function parseErganiSubmitDate(value) {
    if (!value) return null;

    const raw = String(value).trim();
    const match = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);

    if (match) {
        const [, dd, mm, yyyy, hh = '00', min = '00'] = match;
        const date = new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min));
        return Number.isNaN(date.getTime()) ? null : date;
    }

    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function saveSubmittedErganiPdfToS3({
    pdfBuffer,
    contentType,
    ergazomenos,
    companyData,
    restResult,
    submissionFolder = 'E7N',
    submissionContext = {}
}) {
    if (!pdfBuffer || !Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
        return {
            pdfSaved: false,
            pdfFilename: null,
            pdfS3Key: null,
            pdfS3Url: null,
            pdfRelativePath: null,
            pdfSizeBytes: 0,
            pdfContentType: contentType || 'application/pdf',
            pdfSaveError: 'Δεν υπάρχει PDF buffer από το ΕΡΓΑΝΗ.'
        };
    }

    try {
        const { uploadBufferToS3 } = require('../../utils/s3Helper');

        const storageIdentity = buildSubmittedErganiPdfStorageIdentity({
            submissionCode: submissionContext.submission_code || submissionFolder,
            submission: submissionContext,
            ergazomenos,
            restResult
        });
        const filename = storageIdentity.filename;
        const companyNameClean = safeFilenamePart(
            companyData?.eponymia || companyData?.perigrafh || 'UNKNOWN'
        );
        const companyKod = safeFilenamePart(companyData?.kod || companyData?.kodikos || 'UNKNOWN');
        const team = storageIdentity.team;

        const s3Key = `ergani-submissions/${team}/${companyKod}_${companyNameClean}/${safeFilenamePart(submissionFolder, 'E7N')}/${filename}`;

        const uploadResult = await uploadBufferToS3(
            pdfBuffer,
            s3Key,
            contentType || 'application/pdf'
        );

        return {
            pdfSaved: true,
            pdfFilename: filename,
            pdfS3Key: uploadResult.s3Key,
            pdfS3Url: uploadResult.s3Url || uploadResult.localPath || null,
            pdfRelativePath: uploadResult.s3Key,
            pdfSizeBytes: pdfBuffer.length,
            pdfContentType: contentType || 'application/pdf',
            pdfSaveError: null
        };
    } catch (err) {
        return {
            pdfSaved: false,
            pdfFilename: null,
            pdfS3Key: null,
            pdfS3Url: null,
            pdfRelativePath: null,
            pdfSizeBytes: pdfBuffer.length,
            pdfContentType: contentType || 'application/pdf',
            pdfSaveError: err.message || String(err)
        };
    }
}

function sanitizeErganiResultForResponse(restResult) {
    if (!restResult) return null;

    return {
        success: restResult.success === true,
        submission: restResult.submission || null,
        protocol: restResult.protocol || null,
        submitDate: restResult.submitDate || null,
        id: restResult.id || null,
        error: restResult.error || null,
        raw: restResult.raw || null,
        submittedPdf: restResult.submittedPdf
            ? {
                  fetched: !!restResult.submittedPdf.buffer,
                  contentType: restResult.submittedPdf.contentType || null,
                  sizeBytes: restResult.submittedPdf.buffer?.length || 0,
                  error: restResult.submittedPdf.error || null,
                  pdfDeferred: restResult.submittedPdf.pdfDeferred === true,
                  source: restResult.submittedPdf.source || null
              }
            : null
    };
}

function getErganiPdfDeferredWarning(pdfDeferred) {
    return pdfDeferred
        ? 'Η υποβολή ολοκληρώθηκε επιτυχώς. Το PDF δεν ήταν άμεσα διαθέσιμο από το ΕΡΓΑΝΗ και μπορεί να ανακτηθεί αργότερα από το ιστορικό ΕΡΓΑΝΗ.'
        : null;
}

function getErganiS3BucketFromUrl(url) {
    const raw = String(url || '').trim();
    if (!raw || raw.startsWith('file://')) return '';

    try {
        const parsed = new URL(raw);

        // Virtual-hosted-style S3 URL:
        // https://bucket-name.s3.eu-central-1.amazonaws.com/key
        const virtualHostedMatch = parsed.hostname.match(
            /^(.+)\.s3[.-][a-z0-9-]+\.amazonaws\.com$/i
        );
        if (virtualHostedMatch?.[1]) {
            return virtualHostedMatch[1];
        }

        // Path-style S3 URL:
        // https://s3.eu-central-1.amazonaws.com/bucket-name/key
        const pathStyleMatch = parsed.hostname.match(/^s3[.-][a-z0-9-]+\.amazonaws\.com$/i);
        if (pathStyleMatch) {
            return parsed.pathname.split('/').filter(Boolean)[0] || '';
        }
    } catch (_) {}

    return '';
}

function getErganiS3Bucket(rec = {}) {
    return (
        process.env.AWS_S3_BUCKET ||
        process.env.AWS_S3_BUCKET_NAME ||
        process.env.S3_BUCKET ||
        process.env.S3_BUCKET_NAME ||
        process.env.AWS_BUCKET ||
        process.env.AWS_BUCKET_NAME ||
        getErganiS3BucketFromUrl(rec.pdf_s3_url) ||
        'payroll-s3-uploader'
    );
}

function getErganiPdfRoute(id) {
    return id ? `/ergazomenoi/ergazomenoi/ergani/pdf/${id}` : '';
}

function formatDateDdMmYyyy(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';

    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();

    return `${dd}/${mm}/${yyyy}`;
}

const AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS = Object.freeze({
    normalizeZeroLengthCardPairs, resolveCardPairVerification, buildPartialVerifiedCardUpdate,
    checkBrokenProgramVsBrokenCards, checkEarlyOrLateCard, checkContinuousVsBrokenCards,
    checkBrokenProgramVsContinuousCards, checkNoDeclaredScheduleCards, checkNightHours,
    checkSundayHolidayHours, checkRepoAdeiaAstheneiaApologistika, checkOresApoysias,
    calculateAdditionalAndOverworkForDay, sanitizeAppliedRepoTransferUpdate
});

const ORPHAN_DAILY_DERIVED_FIELDS = Object.freeze([
    'kathgoria_ergasias_apologistika', 'repo_apologistika', 'adeia_apologistika',
    'kathgoria_adeias_apologistika', 'astheneia_apologistika', 'apousia_apologistika',
    'kyriakes_apologistika', 'ores_ergasias_apologistika',
    'ores_apoysias_apologistika', 'ores_apoysias_base_apologistika',
    'hmeres_apoysias_apologistika', 'ores_nyxtas_apologistika',
    'ores_argion_prosayxhsh_apologistika', 'ores_argion_ergasia_apologistika'
]);

const ORPHAN_DERIVED_PREVIEW_FIELDS = Object.freeze([
    'ores_ergasias_apologistika', 'ores_pragmatikhs_ergasias_apologistika',
    'ores_apoysias_apologistika', 'ores_nyxtas_apologistika',
    'ores_argion_prosayxhsh_apologistika', 'ores_argion_ergasia_apologistika',
    'ores_prostheths_ergasias_apologistika', 'ores_yperergasias_apologistika',
    'ores_yperergasias_nyxtas_apologistika', 'ores_yperergasias_argion_apologistika',
    'ores_yperergasias_argion_nyxtas_apologistika',
    'ores_nominhs_yperorias_apologistika', 'ores_nominhs_yperorias_nyxtas_apologistika',
    'ores_nominhs_yperorias_argion_apologistika',
    'ores_nominhs_yperorias_argion_nyxtas_apologistika',
    'ores_paranomhs_yperorias_apologistika',
    'ores_paranomhs_yperorias_nyxtas_apologistika',
    'ores_paranomhs_yperorias_argion_apologistika',
    'ores_paranomhs_yperorias_argion_nyxtas_apologistika',
    'repo_apologistika', 'adeia_apologistika', 'astheneia_apologistika',
    'apousia_apologistika', 'kyriakes_apologistika'
]);

const ORPHAN_WEEKLY_DEPENDENT_FIELDS = Object.freeze([
    'ores_prostheths_ergasias_apologistika', 'ores_yperergasias_apologistika',
    'ores_yperergasias_nyxtas_apologistika', 'ores_yperergasias_argion_apologistika',
    'ores_yperergasias_argion_nyxtas_apologistika',
    'ores_nominhs_yperorias_apologistika', 'ores_nominhs_yperorias_nyxtas_apologistika',
    'ores_nominhs_yperorias_argion_apologistika',
    'ores_nominhs_yperorias_argion_nyxtas_apologistika',
    'ores_paranomhs_yperorias_apologistika',
    'ores_paranomhs_yperorias_nyxtas_apologistika',
    'ores_paranomhs_yperorias_argion_apologistika',
    'ores_paranomhs_yperorias_argion_nyxtas_apologistika'
]);

function pickOrphanDailyDerivedFields(update = {}) {
    return Object.fromEntries(ORPHAN_DAILY_DERIVED_FIELDS
        .filter((field) => Object.prototype.hasOwnProperty.call(update, field))
        .map((field) => [field, update[field]]));
}

function buildApprovedOrphanDailyDerivedUpdate({ row, effectiveEmployee, argiesDateSet,
    approvedOrphanResolution, appliedProtectionContext = null,
    proorhProseleyshMinutes = 0, proorhApoxorhshMinutes = 0 }) {
    const approvedUpdate = {
        ...buildAutoAttendanceReset(),
        ...(approvedOrphanResolution?.approvedUpdates || {}),
        orphan_card_resolution: {
            status: 'HR_APPROVED',
            policy_version: approvedOrphanResolution?.policyVersion,
            orphan_type: approvedOrphanResolution?.orphanType,
            raw_cards_preserved: true
        }
    };
    const workingRow = { ...row, ...approvedUpdate };
    const context = {
        rec: workingRow,
        ergazomenos: effectiveEmployee,
        argiesDateSet,
        proorhProseleyshMinutes,
        proorhApoxorhshMinutes,
        evelikthProselefshMinutes:
            parseInt(effectiveEmployee?.evelikth_proselefsh || 0, 10) || 0
    };
    const update = { ...approvedUpdate };
    Object.assign(update, checkNightHours(context));
    Object.assign(update, checkSundayHolidayHours(context));
    Object.assign(update, checkRepoAdeiaAstheneiaApologistika(context));
    Object.assign(update, checkOresApoysias(context));
    Object.assign(update, applyCardDerivedAbsenceMetrics(row, update));
    const protectedUpdate = sanitizeAppliedRepoTransferUpdate({
        rowId: row._id,
        currentRow: row,
        update,
        protectionContext: appliedProtectionContext
    });
    return Object.freeze({
        derivedUpdate: Object.freeze(pickOrphanDailyDerivedFields(
            protectedUpdate.sanitizedUpdate
        )),
        workingRow: { ...row, ...protectedUpdate.sanitizedUpdate },
        protectionDiagnostics: protectedUpdate.diagnostics || []
    });
}

function buildApprovedOrphanDerivedPreview({ row, effectiveEmployee, argiesDateSet,
    approvedOrphanResolution, appliedProtectionContext = null,
    proorhProseleyshMinutes = 0, proorhApoxorhshMinutes = 0 }) {
    const calculation = buildApprovedOrphanDailyDerivedUpdate({
        row, effectiveEmployee, argiesDateSet, approvedOrphanResolution,
        appliedProtectionContext, proorhProseleyshMinutes, proorhApoxorhshMinutes
    });
    const finalApprovedUpdate = {
        ...(approvedOrphanResolution?.approvedUpdates || {}),
        ...calculation.derivedUpdate
    };
    const fields = Object.fromEntries(ORPHAN_DERIVED_PREVIEW_FIELDS.map((field) => [
        field,
        Object.prototype.hasOwnProperty.call(finalApprovedUpdate, field)
            ? finalApprovedUpdate[field]
            : row[field]
    ]));
    return Object.freeze({
        fields: Object.freeze(fields),
        daily_fields: Object.freeze([...new Set([
            ...Object.keys(approvedOrphanResolution?.approvedUpdates || {}),
            ...Object.keys(calculation.derivedUpdate)
        ])]),
        weekly_dependent_fields: ORPHAN_WEEKLY_DEPENDENT_FIELDS,
        calculation_source: 'buildApprovedOrphanDailyDerivedUpdate',
        workingRow: calculation.workingRow,
        protectionDiagnostics: calculation.protectionDiagnostics
    });
}

function buildStaleOrphanResolutionWriteSet({ approvedUpdates = {}, metadata = null,
    derivedUpdate = {} } = {}) {
    return Object.freeze({
        ...approvedUpdates,
        ...(metadata ? { orphan_card_resolution: metadata } : {}),
        ...pickOrphanDailyDerivedFields(derivedUpdate)
    });
}

function buildStaleZeroLengthResolutionWriteSet({ approvedUpdates = {}, metadata = null,
    derivedUpdate = {} } = {}) {
    return Object.freeze({
        ...approvedUpdates,
        ...(metadata ? { zero_length_card_resolution: metadata } : {}),
        ...pickOrphanDailyDerivedFields(derivedUpdate)
    });
}

function runFrozenAuthoritativeEmploymentWeek({ employeeKodikos, weekStart, frozenRows,
    baselineSnapshot }) {
    const employee = (baselineSnapshot.employees || []).find((item) =>
        String(item.kodikos) === String(employeeKodikos)) || {};
    const effectiveEmployeeForRow = (row) => ({ ...employee,
        ...(temporalProfile.versioned(employee, baselineSnapshot.weekly_calculation_context?.profile_history || [])
            ? getEffectiveEmployeeForDate(row, employee, baselineSnapshot.weekly_calculation_context?.profile_history || []) : {}),
        ...(row.effective_profile_resolved || {}),
        ...(row.effective_profile_resolved?.approved_hourly_leave_context?.breakProfile || {}),
        ...(row.effective_profile_resolved?.approved_time_shift_context?.breakProfile || {}),
        kodikos: employeeKodikos, ypokatasthma: row.ypokatasthma || baselineSnapshot.scope?.ypokatasthma });
    const firstEffectiveEmployee = effectiveEmployeeForRow(frozenRows[0] || {});
    const argiesDateSet = new Set((baselineSnapshot.weekly_calculation_context?.calendar_facts || [])
        .filter((fact) => fact.is_holiday === true).map((fact) => dateKeyUtc(fact.hmeromhnia)));
    const loadedRowIds = frozenRows.map((row) => row._id);
    const protectionContext = buildAppliedRepoTransferProtectionContext({
        executions: baselineSnapshot.applied_repo_transfers || [],
        scope: { team: baselineSnapshot.scope.team, company_kod: baselineSnapshot.scope.company_kod,
            ypokatasthma: baselineSnapshot.scope.ypokatasthma }, loadedRowIds });
    const state = { weeklyRegularCardsMinutes: 0, processedRegularMinutes: 0,
        weeklyOverworkCapMinutes: getWorkTimeRules(firstEffectiveEmployee).weeklyOverworkCapMinutes,
        weeklyLegalLimitMinutes: getWorkTimeRules(firstEffectiveEmployee).weeklyLegalLimitMinutes,
        usedOverworkMinutes: 0, isFirstPartialWeek: false };
    const approvedTimeShiftByRowId = new Map();
    const approvedHourlyLeaveByRowId = new Map();
    for (const row of frozenRows) {
        const effectiveEmployee = effectiveEmployeeForRow(row);
        const frozenLeaveContext = row.effective_profile_resolved?.approved_hourly_leave_context;
        const approvedHourlyLeave = frozenLeaveContext ? deriveApprovedHourlyLeave({ row,
            effectiveEmployee, ...frozenLeaveContext,
            hrAuthoritative: Boolean(protectionContext?.entriesByRowId?.[String(row._id)]) }) : null;
        const frozenTimeShiftContext = row.effective_profile_resolved?.approved_time_shift_context;
        const approvedTimeShift = frozenTimeShiftContext ? deriveApprovedTimeShift({ row,
            effectiveEmployee, ...frozenTimeShiftContext,
            hrAuthoritative: frozenTimeShiftContext.hrAuthoritative === true ||
                Boolean(protectionContext?.entriesByRowId?.[String(row._id)]) }) : null;
        approvedTimeShiftByRowId.set(String(row._id), approvedTimeShift);
        approvedHourlyLeaveByRowId.set(String(row._id), approvedHourlyLeave);
        const preliminary = buildEmploymentDailyPreliminaryUpdate({ row, effectiveEmployee,
            approvedHourlyLeave, approvedTimeShift,
            argiesDateSet, operations: AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS });
        if (isRegularWorkingDayForOverwork(preliminary.workingRow, effectiveEmployee)) {
            state.weeklyRegularCardsMinutes += getPayrollDailyWorkMinutes(preliminary.workingRow, effectiveEmployee);
        }
    }
    const firstStageRows = frozenRows.map((row) => {
        if (row.is_locked === true) return { ...row };
        const effectiveEmployee = effectiveEmployeeForRow(row);
        const plan = buildEmploymentDailyCalculationUpdate({ row, effectiveEmployee, argiesDateSet,
            approvedHourlyLeave: approvedHourlyLeaveByRowId.get(String(row._id)),
            approvedTimeShift: approvedTimeShiftByRowId.get(String(row._id)),
            weeklyState: state, appliedProtectionContext: protectionContext,
            operations: AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS });
        return { ...row, ...plan.sanitizedUpdate };
    });
    const historyRows = (baselineSnapshot.weekly_calculation_context?.profile_history || [])
        .filter((row) => String(row.kodikos) === String(employeeKodikos));
    const periodStart = dateKeyUtc(baselineSnapshot.scope.period_start);
    const periodEnd = dateKeyUtc(baselineSnapshot.scope.period_end);
    const plannedStart = weekStart < periodStart ? periodStart : weekStart;
    const naturalEnd = dateKeyUtc(endOfWeekSundayUtc(new Date(`${weekStart}T00:00:00.000Z`)));
    const plannedEnd = naturalEnd > periodEnd ? periodEnd : naturalEnd;
    const writePlan = buildWeeklyRepoPostCheckWritePlan({ sessionTeam: baselineSnapshot.scope.team,
        companyId: baselineSnapshot.scope.company_kod, apoDate: new Date(`${plannedStart}T00:00:00.000Z`),
        eosDate: new Date(`${plannedEnd}T00:00:00.000Z`), employees: [employee],
        rows: firstStageRows, istorikoRowsByKodikos: new Map([[String(employeeKodikos), historyRows]]),
        companyPolicyRules: baselineSnapshot.policy_context?.rules || [], postCheckArgiesDateSet: argiesDateSet,
        noCardsDisplayContext: {}, appliedProtectionContext: protectionContext,
        appliedProtectionReasonsByWeek: new Map(),
        canonicalDecisionsByWeek: groupWeeklyCanonicalDecisions(baselineSnapshot.canonical_decisions || []),
        resolveProfileForDate: ({ reviewDate }) => {
            const key = dateKeyUtc(reviewDate);
            const row = frozenRows.find((candidate) => dateKeyUtc(candidate.hmeromhnia) === key);
            return row?.effective_profile_resolved || effectiveEmployeeForRow(row || {});
        },
        buildWeeklyIllegalOvertimeUpdate });
    const byId = new Map(firstStageRows.map((row) => [String(row._id), { ...row }]));
    for (const operation of writePlan.bulkOps) {
        const target = byId.get(String(operation.updateOne?.filter?._id));
        if (target) Object.assign(target, operation.updateOne.update?.$set || {});
    }
    return { correctedRows: frozenRows.map((row) => byId.get(String(row._id))),
        deviations: writePlan.deviations, diagnostics: writePlan.diagnostics,
        canonical: writePlan.deviations.map((item) => ({ week_start: item.week_apo,
            status: item.status, reasons: item.reasons || [] })) };
}

class erganhController {
    static mainApologistikosPinakasForm = async (req, res) => {
        const locals = {
            title: 'Απολογιστικός Πίνακας',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            // Έλεγχος CRUD των δικαιωμάτων του χρήστη
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'ApologistikosPinakasOrarion'
            }).exec();

            const passwordsData = await PasswordsModel.find({
                companykod_object: companyId,
                kodikos: '0001'
            });

            const cleanedPasswordsData = passwordsData.map((data) => data._doc);

            const periodRec = await PeriodsModel.findOne({
                xrhsh: req.session.yearInUse,
                kodikos: req.session.periodInUse
            }).lean();

            res.render('ergazomenoi/programmata/apologistikosPinakasOrarion', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                companyId: companyId,
                passwords: cleanedPasswordsData,
                periodRec: periodRec,
                rec: {}
            });
        } catch (error) {
            console.log(
                'Error into programmataController -> mainApologistikosPinakasForm :',
                error
            );
        }
    };

    static mainApologistikosPinakasYperorionForm = async (req, res) => {
        const locals = {
            title: 'Απολογιστικός Πίνακας Υπερωριών',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            // Έλεγχος CRUD των δικαιωμάτων του χρήστη
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'ApologistikosPinakasYperorion'
            }).exec();

            const passwordsData = await PasswordsModel.find({
                companykod_object: companyId,
                kodikos: '0001'
            });

            const cleanedPasswordsData = passwordsData.map((data) => data._doc);

            const periodRec = await PeriodsModel.findOne({
                xrhsh: req.session.yearInUse,
                kodikos: req.session.periodInUse
            }).lean();

            res.render('ergazomenoi/programmata/apologistikosPinakasYperorion', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                companyId: companyId,
                passwords: cleanedPasswordsData,
                periodRec: periodRec,
                rec: {}
            });
        } catch (error) {
            console.log(
                'Error into programmataController -> mainApologistikosPinakasForm :',
                error
            );
        }
    };

    static deletePdfFile = async (req, res) => {
        const pdfFilePath = req.programmataAccessScope.pdfFilePath;
        try {
            await fsPromises.unlink(pdfFilePath);
            res.json({ success: true, message: 'Το PDF διαγράφηκε επιτυχώς' });
        } catch (err) {
            console.error('Σφάλμα κατά τη διαγραφή του PDF αρχείου:', err);
            res.status(500).json({ success: false, message: 'Αδυναμία διαγραφής του PDF' });
        }
    };

    static getPeriods = async (req, res) => {
        const xrhsh = req.session.yearInUse;

        try {
            const periodsData = await PeriodsModel.find({ xrhsh: xrhsh }).sort({ kodikos: 1 });

            res.json({ periodsData });
        } catch (error) {
            console.log('Error into erganhController -> getPeriods :', error);
        }
    };

    static mainExagoghOrarionSeErganhForm = async (req, res) => {
        const locals = {
            title: 'Ενημέρωση Ψηφιακών Ωραρίων ΕΓΑΝΗ',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            // Έλεγχος CRUD των δικαιωμάτων του χρήστη
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'ExagoghOrarionSeErganh'
            }).exec();

            const ergazomenoi = await ErgazomenoiModel.find(finalizedEmployeeFilter({
                team: sessionTeam,
                company_kod: companyId,
                energos: true
            }));

            res.render('ergazomenoi/programmata/exagoghOrarionSeErganh', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                companyId: companyId,
                ergazomenoi: ergazomenoi
            });
        } catch (error) {
            console.log('Error into erganhController -> mainEisagoghOrarionApoErganhForm :', error);
        }
    };

    static mainLhpshOrarionApoErganhForm = async (req, res) => {
        const locals = {
            title: 'Λήψη Ωραρίων από Εργάνη',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'LhpshOrarionApoErganh'
            }).exec();

            // Διαβάζουμε τα credentials με kodikos = '0002'
            const passwordsData = await PasswordsModel.find({
                companykod_object: companyId,
                kodikos: '0002'
            });

            const cleanedPasswordsData = passwordsData.map((data) => data._doc);

            const periodRec = await PeriodsModel.findOne({
                xrhsh: req.session.yearInUse,
                kodikos: req.session.periodInUse
            }).lean();

            res.render('ergazomenoi/programmata/lhpshOrarionApoErganh', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                companyId: companyId,
                passwords: cleanedPasswordsData,
                rec: {},
                periodRec
            });
        } catch (error) {
            console.log('Error into erganhController -> mainLhpshOrarionApoErganhForm :', error);
        }
    };

    static mainLhpshProdhlomenonOrarionMonoDaneizomenonForm = async (req, res) => {
        const companyId = req.programmataAccessScope.companyId;
        try {
            const [userPrivileges, periodRec] = await Promise.all([
                UserPrivilegesModel.findOne({
                    userId: req.session.userId,
                    form: 'LhpshProdhlomenonOrarionMonoDaneizomenon'
                }).exec(),
                PeriodsModel.findOne({
                    xrhsh: req.session.yearInUse,
                    kodikos: req.session.periodInUse
                }).lean()
            ]);
            return res.render(
                'ergazomenoi/programmata/lhpshProdhlomenonOrarionMonoDaneizomenon',
                {
                    userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                    locals: {
                        title: 'Ενημέρωση Ωραρίων από Δανειζόμενη Εταιρεία',
                        description: 'Web Payroll Solutions'
                    },
                    companyInUse: companyId,
                    rec: {},
                    periodRec
                }
            );
        } catch (error) {
            console.error('[mainLhpshProdhlomenonOrarionMonoDaneizomenonForm]', error);
            return res.status(500).send('Παρουσιάστηκε σφάλμα κατά την επεξεργασία');
        }
    };

    static updateProdhlomenaOrariaMonoDaneizomenon = async (req, res) => {
        try {
            const scope = req.programmataAccessScope;
            const summary = await updateBorrowedEmployeeDeclaredSchedules({
                scope: {
                    team: scope.effectiveTeam,
                    company_kod: scope.companyId,
                    target_ypokatasthma: scope.target_ypokatasthma,
                    source_ypokatasthma: scope.source_ypokatasthma,
                    startDate: scope.dateRange.startDate,
                    endDate: scope.dateRange.endDate
                },
                sourceContext: scope.sourceContext
            });
            return res.status(200).json({ success: true, summary });
        } catch (error) {
            console.error('[updateProdhlomenaOrariaMonoDaneizomenon]', error);
            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ενημέρωση των Προδηλωμένων Ωραρίων'
            });
        }
    };

    static getBorrowedSourceBranches = async (req, res) => {
        try {
            const scope = req.programmataAccessScope;
            const branches = await YpokatasthmataModel.find({
                team: scope.effectiveTeam,
                companykod_object: scope.sourceCompanyId
            }).select('kodikos perigrafh').sort({ kodikos: 1 }).lean();
            return res.status(200).json({
                success: true,
                sourceCompanyResolved: true,
                branches: branches.map((row) => ({
                    kodikos: String(row.kodikos || '').trim(),
                    perigrafh: String(row.perigrafh || '').trim()
                }))
            });
        } catch (error) {
            console.error('[getBorrowedSourceBranches]', error);
            return res.status(500).json({ success: false, message: 'Σφάλμα φόρτωσης Παραρτημάτων' });
        }
    };

    static mainLhpshPshfiakonKartonMonoDaneizomenonForm = async (req, res) => {
        try {
            const [userPrivileges, periodRec] = await Promise.all([
                UserPrivilegesModel.findOne({
                    userId: req.session.userId,
                    form: 'LhpshPshfiakonKartonMonoDaneizomenon'
                }).exec(),
                PeriodsModel.findOne({
                    xrhsh: req.session.yearInUse,
                    kodikos: req.session.periodInUse
                }).lean()
            ]);
            return res.render('ergazomenoi/programmata/lhpshPshfiakonKartonMonoDaneizomenon', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals: {
                    title: 'Ενημέρωση Ψηφιακών Καρτών από Δανειζόμενη Εταιρεία',
                    description: 'Web Payroll Solutions'
                },
                companyInUse: req.programmataAccessScope.companyId,
                rec: {},
                periodRec
            });
        } catch (error) {
            console.error('[mainLhpshPshfiakonKartonMonoDaneizomenonForm]', error);
            return res.status(500).send('Παρουσιάστηκε σφάλμα κατά την επεξεργασία');
        }
    };

    static updatePshfiakesKartesMonoDaneizomenon = async (req, res) => {
        try {
            const scope = req.programmataAccessScope;
            const summary = await updateBorrowedEmployeeDigitalCards({
                scope: {
                    team: scope.effectiveTeam,
                    company_kod: scope.companyId,
                    target_ypokatasthma: scope.target_ypokatasthma,
                    source_ypokatasthma: scope.source_ypokatasthma,
                    startDate: scope.dateRange.startDate,
                    endDate: scope.dateRange.endDate
                },
                sourceContext: scope.sourceContext
            });
            return res.status(200).json({ success: true, summary });
        } catch (error) {
            console.error('[updatePshfiakesKartesMonoDaneizomenon]', error);
            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ενημέρωση των Ψηφιακών Καρτών'
            });
        }
    };

    static lhpshOrarionApoErganh = async (req, res) => {
        const diagnostic = req.scheduleDownloadDiagnostics;
        try {
            const {
                effectiveTeam: selectedTeam,
                companyId: selectedCompany,
                externalDateRange,
                ypokatasthma: selectedPararthma
            } = req.programmataAccessScope;
            const fromDate = externalDateRange.startValue;
            const toDate = externalDateRange.endValue;

            // 1. Credentials από PasswordsModel (kodikos = '0002')
            setScheduleDownloadStage(req, 'credentials');
            const passwordRecord = await PasswordsModel.findOne({
                team: selectedTeam,
                companykod_object: selectedCompany,
                kodikos: '0002'
            });

            if (!passwordRecord) {
                return sendScheduleDownloadFailure(req, res, 404, 'SCHEDULE_CREDENTIALS_MISSING');
            }

            const username = passwordRecord.username;
            const password = passwordRecord.password;

            // 2. Στοιχεία session για το path αποθήκευσης
            const userTeam = req.programmataAccessScope.effectiveTeam;
            const companyKodikos = req.session.companyKodikos;
            const companyDescription = req.session.companyDescription;
            let periodInUseDescr = req.session.periodInUseDescr;
            const yearInUse = req.session.yearInUse;

            // ============================================================
            // ✅ Έλεγχος μήνα από fromDate ("dd/mm/yyyy")
            // Αν ο μήνας ταιριάζει με το session.periodInUseDescr → χρήση session.
            // Αλλιώς → ανάκτηση perigrafh από PeriodsModel (xrhsh + kodikos).
            // ============================================================

            setScheduleDownloadStage(req, 'period');
            const _monthStr = fromDate ? fromDate.split('/')[1].padStart(2, '0') : null;

            // Βρες το αντίστοιχο Period για να ξέρουμε το "σωστό" perigrafh του μήνα
            let _periodForMonth = null;
            if (_monthStr) {
                _periodForMonth = await PeriodsModel.findOne({
                    xrhsh: yearInUse,
                    kodikos: _monthStr
                }).lean();
            }

            if (_periodForMonth && _periodForMonth.perigrafh !== req.session.periodInUseDescr) {
                // Ο μήνας του apo_hmeromhnia ΔΕΝ είναι ίδιος με την περίοδο της session
                periodInUseDescr = _periodForMonth.perigrafh;
            }

            // 3. savePath
            setScheduleDownloadStage(req, 'file-preparation');
            const fileName = `${periodInUseDescr}_${yearInUse}.xlsx`;
            const savePath = path.join(
                process.cwd(),
                'uploads',
                's3-mock',
                'xlsx',
                userTeam,
                `${companyKodikos}_${companyDescription}`,
                'Oraria_Apo_Erganh',
                fileName
            );

            // 4. Διαγραφή παλιού αρχείου αν υπάρχει
            diagnostic.storageState = 'uncertain';
            try {
                await fs.promises.unlink(savePath);
            } catch (e) {
                // Δεν υπάρχει παλιό αρχείο — συνεχίζουμε κανονικά
            }

            // 5. Δημιουργία φακέλου
            await fs.promises.mkdir(path.dirname(savePath), { recursive: true });

            // 6. Download xlsx από Εργάνη ως Buffer
            const xlsxBuffer = await downloadOrariaToBuffer(
                username,
                password,
                fromDate,
                toDate,
                selectedPararthma,
                {
                    onStage: (stage) => setScheduleDownloadStage(req, stage),
                    logger: { error: (_tag, details) => {
                        setScheduleDownloadStage(req, details.stage);
                        diagnostic.failureName = details.playwrightErrorName;
                        recordScheduleDownload(req, null, details.errorCode);
                    } }
                }
            );

            // 7α. Αποθήκευση τοπικά
            setScheduleDownloadStage(req, 'local-save');
            await fs.promises.writeFile(savePath, xlsxBuffer);

            // 8. Επεξεργασία xlsx ← ΠΡΩΤΑ
            setScheduleDownloadStage(req, 'processing');
            await processOrariaXlsx(savePath, req.session.yearInUse, {
                team: selectedTeam,
                company_kod: String(selectedCompany),
                ypokatasthma: selectedPararthma
            });

            // 7β. ✅ Αποθήκευση στο S3 ← ΜΕΤΑ με το επεξεργασμένο αρχείο
            diagnostic.storageState = 'completed';
            setScheduleDownloadStage(req, 'archive');
            try {
                const { uploadBufferToS3 } = require('../../utils/s3Helper');
                const s3Key = `xlsx/${userTeam}/${companyKodikos}_${companyDescription}/Oraria_Apo_Erganh/${fileName}`;

                // ✅ Διάβασε το επεξεργασμένο αρχείο από τον δίσκο
                const processedBuffer = await fs.promises.readFile(savePath);

                await uploadBufferToS3(
                    processedBuffer,
                    s3Key,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                );
            } catch (s3Error) {
                recordScheduleDownload(req, 200, 'SCHEDULE_ARCHIVE_FAILED', 'warn');
            }

            setScheduleDownloadStage(req, 'completed');
            diagnostic.code = 'SCHEDULE_OK';
            return res.status(200).json({
                success: true,
                correlationId: diagnostic.correlationId,
                message: 'Τα προδηλωμένα ωράρια αποθηκεύτηκαν. Ακολουθούν Κάρτες → Υπολογισμός → Έλεγχος.',
                pendingStages: ['CARDS', 'CALCULATION', 'REVIEW'],
                pipelineComplete: false,
                redirectUrl: '/ergazomenoi/programmata/lhpshOrarionApoErganh'
            });
        } catch (error) {
            const code = scheduleDownloadFailureCode(req, error);
            const status = code.startsWith('EMPLOYEE_WORK_WRITE_') ? 409 : 500;
            return sendScheduleDownloadFailure(req, res, status, code);
        }
    };

    static mainLhpshOrarionApoKartesForm = async (req, res) => {
        const locals = {
            title: 'Λήψη Ωραρίων από Εργάνη',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'LhpshOrarionApoKartes'
            }).exec();

            // Διαβάζουμε τα credentials με kodikos = '0002'
            const passwordsData = await PasswordsModel.find({
                companykod_object: companyId,
                kodikos: '0002'
            });

            const cleanedPasswordsData = passwordsData.map((data) => data._doc);

            const periodRec = await PeriodsModel.findOne({
                xrhsh: req.session.yearInUse,
                kodikos: req.session.periodInUse
            }).lean();

            res.render('ergazomenoi/programmata/lhpshOrarionApoKartes', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                companyId: companyId,
                passwords: cleanedPasswordsData,
                rec: {},
                periodRec
            });
        } catch (error) {
            console.log('Error into erganhController -> mainLhpshOrarionApoErganhForm :', error);
        }
    };

    static lhpshOrarionApoKartes = async (req, res) => {
        try {
            const {
                ypokatasthma: selectedPararthma,
                externalDateRange
            } = req.programmataAccessScope;
            const apoHmeromhnia = externalDateRange.startValue;
            const eosHmeromhnia = externalDateRange.endValue;

            // 1. Credentials (kodikos = '0002')
            const companyId = req.programmataAccessScope.companyId;
            const passwordRecord = await PasswordsModel.findOne({
                team: req.programmataAccessScope.effectiveTeam,
                companykod_object: companyId,
                kodikos: '0002'
            });

            if (!passwordRecord) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials (kodikos=0002)'
                });
            }

            const username = passwordRecord.username;
            const password = passwordRecord.password;

            // 2. Session στοιχεία
            const userTeam = req.programmataAccessScope.effectiveTeam;
            const companyKodikos = req.session.companyKodikos;
            const companyDescription = req.session.companyDescription;
            let periodInUseDescr = req.session.periodInUseDescr;
            const yearInUse = req.session.yearInUse;

            // ============================================================
            // ✅ Έλεγχος μήνα από fromDate ("dd/mm/yyyy")
            // Αν ο μήνας ταιριάζει με το session.periodInUseDescr → χρήση session.
            // Αλλιώς → ανάκτηση perigrafh από PeriodsModel (xrhsh + kodikos).
            // ============================================================

            const _monthStr = apoHmeromhnia ? apoHmeromhnia.split('/')[1].padStart(2, '0') : null;

            // Βρες το αντίστοιχο Period για να ξέρουμε το "σωστό" perigrafh του μήνα
            let _periodForMonth = null;
            if (_monthStr) {
                _periodForMonth = await PeriodsModel.findOne({
                    xrhsh: yearInUse,
                    kodikos: _monthStr
                }).lean();
            }

            if (_periodForMonth && _periodForMonth.perigrafh !== req.session.periodInUseDescr) {
                // Ο μήνας του apo_hmeromhnia ΔΕΝ είναι ίδιος με την περίοδο της session
                periodInUseDescr = _periodForMonth.perigrafh;
                console.log(
                    `[lhpshOrarionApoErganh] ℹ️ Χρήση periodInUseDescr από PeriodsModel: "${periodInUseDescr}" ` +
                        `(session ήταν: "${req.session.periodInUseDescr}")`
                );
            }

            // 3. Canonical storage key (S3 σε production, local s3-mock σε development)
            const fileName = `${periodInUseDescr}_${yearInUse}.xlsx`;
            const s3Key = `xlsx/${userTeam}/${companyKodikos}_${companyDescription}/Apasxolhseis_Apo_Kartes/${fileName}`;
            const { uploadBufferToS3 } = require('../../utils/s3Helper');

            // Storage-first / DB-last best-effort consistency.
            await downloadPrepareStoreAndPersistCards({
                username,
                password,
                selectedPararthma,
                apoHmeromhnia,
                eosHmeromhnia,
                s3Key,
                authorizedScope: {
                    team: userTeam,
                    company_kod: String(companyId),
                    ypokatasthma: selectedPararthma
                }
            }, {
                store: (buffer, key) => uploadBufferToS3(
                    buffer,
                    key,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                )
            });

            return res.status(200).json({
                success: true,
                message: 'Οι ψηφιακές κάρτες αποθηκεύτηκαν. Ακολουθούν Υπολογισμός → Έλεγχος.',
                pendingStages: ['CALCULATION', 'REVIEW'],
                pipelineComplete: false,
                redirectUrl: '/ergazomenoi/programmata/lhpshOrarionApoKartes'
            });
        } catch (error) {
            const reportedCode = String(error?.code || '');
            const code = Object.values(ERGANH_CARDS_CODES).includes(reportedCode)
                ? reportedCode
                : ERGANH_CARDS_CODES.downloadFailed;
            console.error('[lhpshOrarionApoKartes]', { code });

            const messages = {
                [ERGANH_CARDS_CODES.loginOrNavigation]:
                    'Η σύνδεση ή η μετάβαση στη σελίδα Καρτών του ΕΡΓΑΝΗ ΙΙ απέτυχε.',
                [ERGANH_CARDS_CODES.selectorMissing]:
                    'Το πεδίο επιλογής παραρτήματος δεν βρέθηκε στη σελίδα Καρτών του ΕΡΓΑΝΗ ΙΙ.',
                [ERGANH_CARDS_CODES.optionMissing]:
                    'Το επιλεγμένο παράρτημα δεν είναι διαθέσιμο στη σελίδα Καρτών του ΕΡΓΑΝΗ ΙΙ.',
                [ERGANH_CARDS_CODES.selectionFailed]:
                    'Η ασφαλής επιλογή παραρτήματος στη σελίδα Καρτών του ΕΡΓΑΝΗ ΙΙ απέτυχε.',
                'ERGANI_CARDS_DOWNLOAD_INVALID':
                    'Το αρχείο που επέστρεψε το ΕΡΓΑΝΗ ΙΙ δεν είναι έγκυρο Excel.',
                [ERGANH_CARDS_CODES.downloadFailed]:
                    'Η λήψη του Excel Καρτών από το ΕΡΓΑΝΗ ΙΙ δεν ολοκληρώθηκε.',
                'ERGANI_CARDS_PROCESSING_FAILED':
                    'Η επεξεργασία του Excel Καρτών δεν ολοκληρώθηκε.',
                'ERGANI_CARDS_UPLOAD_FAILED':
                    'Η αποθήκευση του Excel Καρτών δεν ολοκληρώθηκε.',
                'ERGANI_CARDS_DATABASE_UNCONFIRMED':
                    'Το αρχείο καρτών αποθηκεύτηκε, αλλά δεν μπορεί να επιβεβαιωθεί αν αποθηκεύτηκαν αλλαγές στις εγγραφές εργασίας. Η επιβεβαίωση της συναλλαγής δεν ολοκληρώθηκε. 1. Ελέγξτε τα στοιχεία στις ίδιες ημερομηνίες. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε τη λήψη. Κωδικός αναφοράς: ERGANI_CARDS_DATABASE_UNCONFIRMED',
                'ERGANI_CARDS_DATABASE_FAILED':
                    'Το αρχείο καρτών παραλήφθηκε, αλλά δεν επιβεβαιώθηκε η ενημέρωση όλων των αναμενόμενων εγγραφών. 1. Ελέγξτε την εταιρεία, το παράρτημα και τους εργαζομένους. 2. Βεβαιωθείτε ότι έχουν ληφθεί τα προδηλωμένα ωράρια για τις ίδιες ημέρες και ότι η περίοδος δεν είναι οριστικοποιημένη. Δεν αποθηκεύτηκε καμία αλλαγή στις εγγραφές εργασίας από αυτή την προσπάθεια. Το αρχείο λήψης έχει αποθηκευτεί χωριστά. Κωδικός αναφοράς: ERGANI_CARDS_DATABASE_FAILED'
            };

            return res.status(500).json({
                success: false,
                code,
                message: messages[code] || messages[ERGANH_CARDS_CODES.downloadFailed]
            });
        }
    };

    static mainCalcApasxolhseisPeriodoyForm = async (req, res) => {
        const locals = {
            title: 'Υπολογισμός Απασχολήσεων Βάσει Καρτών',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'CalcApasxolhseisPeriodoy'
            }).exec();

            const periodRec = await PeriodsModel.findOne({
                xrhsh: req.session.yearInUse,
                kodikos: req.session.periodInUse
            }).lean();

            const companyRec = await CompaniesModel.findById(companyId)
                .select('xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta')
                .lean();

            const xronosEpitrepomenhsProorhsApoxorhshsSeLepta = Number(
                companyRec?.xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta || 0
            );

            res.render('ergazomenoi/programmata/calcApasxolhseisPeriodoy', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                companyId: companyId,
                rec: {},
                periodRec,
                xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta:
                    xronosEpitrepomenhsProorhsApoxorhshsSeLepta
            });
        } catch (error) {
            console.log('Error into erganhController -> mainCalcApasxolhseisPeriodoyForm :', error);
        }
    };

    static mainElegxosApasxolhseonPeriodoyForm = async (req, res) => {
        const locals = {
            title: 'Έλεγχος Απασχολήσεων Περιόδου',
            description: 'Web Payroll Solutions'
        };

        const companyId = req.programmataAccessScope.companyId;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.programmataAccessScope.effectiveTeam;

        try {
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'ElegxosApasxolhseonPeriodoy'
            }).exec();

            const periodRec = await PeriodsModel.findOne({
                xrhsh: req.session.yearInUse,
                kodikos: req.session.periodInUse
            }).lean();

            res.render('ergazomenoi/programmata/elegxosApasxolhseonPeriodoy', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam,
                companyId,
                userRole: req.session.userRole,
                periodRec,
                rec: {}
            });
        } catch (error) {
            console.log(
                'Error into erganhController -> mainElegxosApasxolhseonPeriodoyForm :',
                error
            );

            res.status(500).send('Σφάλμα κατά την εμφάνιση της φόρμας ελέγχου απασχολήσεων.');
        }
    };

    static getProdhlomenaOrariaForReview = async (req, res) => {
        beginReviewReadDiagnostics(req, res);
        try {
            const periodControlRead = req.query.include_period_control === 'true'
                ? combinedReviewPeriodControl(req).catch(() => null) : null;
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;

            const {
                apo_hmeromhnia,
                eos_hmeromhnia,
                ypokatasthma,
                kodikos,
                only_apologistiko,
                only_nyxta,
                only_argia,
                only_yperergasia,
                page = 1,
                limit = 50
            } = req.query;

            const ownershipPeriod = await activeEmploymentReviewPeriodDates(req);
            const pageNum = Math.max(parseInt(page, 10) || 1, 1);
            const limitNum = Math.min(Math.max(parseInt(limit, 10) || 5000, 10), 10000);
            const skip = (pageNum - 1) * limitNum;
            let finalizedReadOnly = false;
            let presentationPeriodState = null;

            const storedRead = await timeReviewRead(req, 'review_initial_period_gate', () => loadStoredFinalizedReview(req, req.query, { deferValidation: true }));
            presentationPeriodState = storedRead?.state || null;
            if (storedRead?.projection) {
                const projected = storedRead.projection;
                return res.json({ success: true, ...projected,
                    period_control: periodControlRead ? await periodControlRead : undefined,
                    storedStage1Payloads: projected.payloads,
                    rows: projected.rows.slice(skip, skip + limitNum), page: pageNum, limit: limitNum,
                    totalPages: Math.ceil(projected.total / limitNum),
                    stage2BulkPreview: null, pendingDeviationWeeks: [], legacyDeviations: [] });
            }


            const filter = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (apo_hmeromhnia && eos_hmeromhnia) {
                filter.hmeromhnia = mongoose.trusted({
                    $gte: new Date(`${apo_hmeromhnia}T00:00:00.000Z`),
                    $lte: new Date(`${eos_hmeromhnia}T23:59:59.999Z`)
                });
            }

            if (ypokatasthma && String(ypokatasthma).trim() !== '') {
                filter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
            }

            if (kodikos && String(kodikos).trim() !== '') {
                filter.kodikos = String(kodikos).trim();
            }

            const andFilters = [];

            if (only_apologistiko === 'true') {
                andFilters.push({ apologistiko_biblio: true });
            }

            if (only_nyxta === 'true') {
                andFilters.push({
                    $or: [
                        { ores_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                        { ores_yperergasias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                        {
                            ores_nominhs_yperorias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 })
                        },
                        {
                            ores_paranomhs_yperorias_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        }
                    ]
                });
            }

            if (only_argia === 'true') {
                andFilters.push({
                    $or: [
                        { argia: true },
                        { kyriakes_apologistika: true },
                        { ores_argion_prosayxhsh_apologistika: mongoose.trusted({ $gt: 0 }) },
                        { ores_argion_ergasia_apologistika: mongoose.trusted({ $gt: 0 }) },
                        { ores_yperergasias_argion_apologistika: mongoose.trusted({ $gt: 0 }) },
                        {
                            ores_yperergasias_argion_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        {
                            ores_nominhs_yperorias_argion_apologistika: mongoose.trusted({ $gt: 0 })
                        },
                        {
                            ores_nominhs_yperorias_argion_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        {
                            ores_paranomhs_yperorias_argion_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        {
                            ores_paranomhs_yperorias_argion_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        }
                    ]
                });
            }

            if (only_yperergasia === 'true') {
                andFilters.push({
                    $or: [
                        { ores_prostheths_ergasias_apologistika: mongoose.trusted({ $gt: 0 }) },
                        { ores_yperergasias_apologistika: mongoose.trusted({ $gt: 0 }) },
                        { ores_yperergasias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 }) },
                        { ores_yperergasias_argion_apologistika: mongoose.trusted({ $gt: 0 }) },
                        {
                            ores_yperergasias_argion_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        { ores_nominhs_yperorias_apologistika: mongoose.trusted({ $gt: 0 }) },
                        {
                            ores_nominhs_yperorias_nyxtas_apologistika: mongoose.trusted({ $gt: 0 })
                        },
                        {
                            ores_nominhs_yperorias_argion_apologistika: mongoose.trusted({ $gt: 0 })
                        },
                        {
                            ores_nominhs_yperorias_argion_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        { ores_paranomhs_yperorias_apologistika: mongoose.trusted({ $gt: 0 }) },
                        {
                            ores_paranomhs_yperorias_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        {
                            ores_paranomhs_yperorias_argion_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        },
                        {
                            ores_paranomhs_yperorias_argion_nyxtas_apologistika: mongoose.trusted({
                                $gt: 0
                            })
                        }
                    ]
                });
            }

            if (andFilters.length > 0) {
                filter.$and = mongoose.trusted(andFilters);
            }

            const requestedPeriodStart = apo_hmeromhnia
                ? clampDateStartUtc(`${apo_hmeromhnia}T00:00:00.000Z`)
                : null;
            const requestedPeriodEnd = eos_hmeromhnia
                ? clampDateEndUtc(`${eos_hmeromhnia}T23:59:59.999Z`)
                : null;
            const deviationContextFilter = {
                team: sessionTeam,
                company_kod: companyId
            };
            if (requestedPeriodStart && requestedPeriodEnd) {
                deviationContextFilter.hmeromhnia = mongoose.trusted({
                    $gte: startOfWeekMondayUtc(requestedPeriodStart),
                    $lte: endOfWeekSundayUtc(requestedPeriodEnd)
                });
            }
            if (ypokatasthma && String(ypokatasthma).trim() !== '') {
                deviationContextFilter.ypokatasthma = String(ypokatasthma)
                    .trim()
                    .padStart(4, '0');
            }
            if (kodikos && String(kodikos).trim() !== '') {
                deviationContextFilter.kodikos = String(kodikos).trim();
            }

            const { employees: lifecycleEmployees, employmentScope } =
                await applyEmploymentDepartureScopeToFilters({
                filters: [filter, deviationContextFilter],
                team: sessionTeam,
                companyId,
                ypokatasthma,
                kodikos
            });
            const lifecycleByKodikos = new Map(
                lifecycleEmployees.map((employee) => [
                    String(employee.kodikos || ''),
                    employee
                ])
            );

            await timeReviewRead(req, 'review_freshness', () => assertErganiScopeCurrent(ProdhlomenaOrariaModel, filter, null, { employmentScope }));
            // The boundary reader uses only the authorized scope and requested dates.
            // Start after freshness succeeds; join it at the original final barrier.
            const loadReviewBoundaryContext = (start, end) => timeReviewRead(req, 'review_boundary', () => readPresentationBoundaryContext(req, {
                batchReads: true,
                scope: { team: sessionTeam, company_kod: companyId,
                    ypokatasthma: String(ypokatasthma || '').padStart(4, '0'),
                    period_start: start, period_end: end }, session: req.session
            }));
            const earlyReviewBoundaryContext = requestedPeriodStart && requestedPeriodEnd
                ? loadReviewBoundaryContext(requestedPeriodStart, requestedPeriodEnd) : null;
            // An earlier unrelated read may fail before the final join is reached.
            // Keep the original rejection for that join without an unhandled promise.
            earlyReviewBoundaryContext?.catch(() => {});
            const [rows, total, deviationContextRows] = await timeReviewRead(req, 'review_daily_reads', () => Promise.all([
                ProdhlomenaOrariaModel.find(filter)
                    .select(
                        'ypokatasthma kodikos hmeromhnia ergani_pipeline kathestos_apasxolhshs_hmeras hmeres_apoysias_apologistika ores_adeias_pistomenes_apologistika kathgoria_ergasias kathgoria_ergasias_apologistika ' +
                            'apo_ora_01 eos_ora_01 apo_ora_02 eos_ora_02 apo_ora_03 eos_ora_03 ' +
                            'dialleima_apo_ora_01 dialleima_eos_ora_01 dialleima_apo_ora_02 dialleima_eos_ora_02 dialleima_apo_ora_03 dialleima_eos_ora_03 ' +
                            'cards_apo_ora_01 cards_eos_ora_01 cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 ' +
                            'orphan_card_resolution zero_length_card_resolution hr_daily_actual_work_resolution ' +
                            'apo_ora_01_apologistika eos_ora_01_apologistika apo_ora_02_apologistika eos_ora_02_apologistika apo_ora_03_apologistika eos_ora_03_apologistika ' +
                            'repo adeia kathgoria_adeias ores_apoysias hr_declared_leave ' +
                            'argia argia_apologistika perigrafh_argias apologistiko_biblio kyriakes_apologistika ' +
                            'ores_ergasias cards_ores_ergasias ores_apoysias_apologistika ores_nyxtas_apologistika ores_argion_prosayxhsh_apologistika ores_argion_ergasia_apologistika ' +
                            'ores_prostheths_ergasias_apologistika ' +
                            'ores_yperergasias_apologistika ores_yperergasias_nyxtas_apologistika ores_yperergasias_argion_apologistika ores_yperergasias_argion_nyxtas_apologistika ' +
                            'ores_nominhs_yperorias_apologistika ores_nominhs_yperorias_nyxtas_apologistika ores_nominhs_yperorias_argion_apologistika ores_nominhs_yperorias_argion_nyxtas_apologistika ' +
                            'ores_paranomhs_yperorias_apologistika ores_paranomhs_yperorias_nyxtas_apologistika ores_paranomhs_yperorias_argion_apologistika ores_paranomhs_yperorias_argion_nyxtas_apologistika ' +
                            'repo_apologistika adeia_apologistika kathgoria_adeias_apologistika ' +
                            'astheneia astheneia_apologistika apousia_apologistika ' +
                            'ores_ergasias_apologistika ores_pragmatikhs_ergasias_apologistika ' +
                            'ores_adeias_pistomenes_apologistika ores_argias_pistomenes_apologistika ' +
                            'egkekrimenh_anaplhrosh_apologistika compensation_breakdown_apologistika egkekrimenh_oroadeia_apologistika explicit_hourly_leave_hours egkekrimena_diastimata_oroadeias_apologistika apo_ora_egkekrimenhs_oroadeias_apologistika eos_ora_egkekrimenhs_oroadeias_apologistika ' +
                            'ektakth_oroadeia_apologistika ektakta_diastimata_oroadeias_apologistika ores_ektakths_oroadeias_apologistika ' +
                            'ores_argion_prosayxhsh_apologistika ores_argion_ergasia_apologistika ' +
                            'is_locked locked_by locked_at unlocked_by unlocked_at'
                    )
                    .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })
                    .skip(skip)
                    .limit(limitNum)
                    .lean(),
                ProdhlomenaOrariaModel.countDocuments(filter),
                requestedPeriodStart && requestedPeriodEnd
                    ? ProdhlomenaOrariaModel.find(deviationContextFilter)
                          // This natural-week set is the authoritative lifecycle input.
                          // Keep complete documents, exactly as the Stage-1 detail loader
                          // does, so Search and lazy detail cannot derive different states
                          // from different row projections.
                          .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })
                          .lean()
                    : []
            ]));
            assertErganiResultsCurrent(rows);

            const kodikoiRows = [
                ...new Set(
                    [...rows, ...deviationContextRows]
                        .map((r) => r.kodikos)
                        .filter(Boolean)
                )
            ];

            const ergazomenoi = await timeReviewRead(req, 'review_employees', () => ErgazomenoiModel.find(finalizedEmployeeFilter({
                team: sessionTeam,
                company_kod: companyId,
                kodikos: mongoose.trusted({ $in: kodikoiRows })
            }))
                .select(temporalProfile.profileSelect(
                    'kodikos eponymo onoma pososto_prosayxhshs_6hs_hmeras ' +
                        'hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
                        'hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                        'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs ' +
                        'typos_apasxolhshs typos_ebdomadas'
                        + ' dialleima_se_lepta dialleima_entos_ektos_orarioy'
                        + ' eidikh_kathgoria_ergazomenoy eidikh_periptosh'
                        + ' afora_daneismo_ergazomenoy typos_ergodoth_daneismoy'
                        + ' hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy'
                        + ' afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth'
                        + ` ${CANONICAL_EMPLOYEE_PROFILE_FIELDS}`
                ))
                .lean());

            const ergByKodikos = new Map(ergazomenoi.map((e) => [e.kodikos, e]));
            const companySuspiciousShortSettings = await CompaniesModel.findOne({
                _id: companyId, team: sessionTeam
            }).select('elegxos_ypopta_mikron_diastimaton_kartas ' +
                'poly_mikro_diastima_kartas_eos_lepta mikro_diastima_kartas_eos_lepta ' +
                'mikro_diastima_kartas_max_pososto_programmatos ' +
                'mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta')
                .lean() || {};

            // ============================================================
            // Ιστορικό profile ανά ημέρα για το review.
            // Δεν αρκεί η τρέχουσα εικόνα του ErgazomenoiModel, γιατί μέσα
            // στην περίοδο μπορεί να έχει αλλάξει 5ήμερο/6ήμερο ή
            // πλήρης/μερική/εκ περιτροπής απασχόληση.
            // ============================================================
            const reviewPeriodStart = requestedPeriodStart
                ? requestedPeriodStart
                : rows.length > 0
                  ? clampDateStartUtc(rows[0].hmeromhnia)
                  : null;

            const reviewPeriodEnd = requestedPeriodEnd
                ? requestedPeriodEnd
                : rows.length > 0
                  ? clampDateEndUtc(rows[rows.length - 1].hmeromhnia)
                  : null;
            const reviewAnalysisStart = reviewPeriodStart
                ? startOfWeekMondayUtc(reviewPeriodStart)
                : null;
            const reviewAnalysisEnd = reviewPeriodEnd
                ? endOfWeekSundayUtc(reviewPeriodEnd)
                : null;

            const istorikoRowsByKodikos = new Map();

            if (
                IstorikoProslhpseonAllagonModel &&
                kodikoiRows.length > 0 &&
                reviewPeriodStart &&
                reviewPeriodEnd
            ) {
                const istorikoRows = await timeReviewRead(req, 'review_history', () => readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: mongoose.trusted({ $in: kodikoiRows }),
                    $or: mongoose.trusted([
                temporalProfile.legacyBreakQuery(reviewAnalysisEnd, mongoose.trusted),
                        {
                            hmeromhnia_isxyos_oron_ergasias_apo: mongoose.trusted({
                                $lte: reviewAnalysisEnd
                            }),
                            $or: mongoose.trusted([
                                {
                                    hmeromhnia_isxyos_oron_ergasias_eos: mongoose.trusted({
                                        $gte: reviewAnalysisStart
                                    })
                                },
                                { hmeromhnia_isxyos_oron_ergasias_eos: null }
                            ])
                        },
                        {
                            hmeromhnia_isxyos_oron_ergasias_apo: null,
                            hmeromhnia_allaghs_orarioy_apo: mongoose.trusted({
                                $lte: reviewAnalysisEnd
                            }),
                            $or: mongoose.trusted([
                                {
                                    hmeromhnia_allaghs_orarioy_eos: mongoose.trusted({
                                        $gte: reviewAnalysisStart
                                    })
                                },
                                { hmeromhnia_allaghs_orarioy_eos: null }
                            ])
                        },
                        {
                            hmeromhnia_isxyos_oron_ergasias_apo: null,
                            hmeromhnia_allaghs_orarioy_apo: null,
                            hmeromhnia_allaghs_symbashs: mongoose.trusted({
                                $lte: reviewAnalysisEnd
                            })
                        }
                    ])
                })
                    .select(CANONICAL_HISTORY_SELECT_FIELDS)
                    .sort({
                        kodikos: 1,
                        hmeromhnia_isxyos_oron_ergasias_apo: 1,
                        hmeromhnia_allaghs_orarioy_apo: 1,
                        hmeromhnia_allaghs_symbashs: 1,
                        createdAt: 1
                    })
                    .lean()));

                for (const row of istorikoRows) {
                    const key = String(row.kodikos || '').trim();
                    if (!key) continue;
                    if (!istorikoRowsByKodikos.has(key)) istorikoRowsByKodikos.set(key, []);
                    istorikoRowsByKodikos.get(key).push(row);
                }
            }

            const borrowedProfileContexts = await preloadBorrowedEmploymentProfileContexts({
                team: sessionTeam, employees: ergazomenoi
            });
            const readWarnings = [];
            const resolveReviewProfile = (reviewDate, employee, history) => {
                const resolve = () => resolveEffectiveEmploymentProfileForReviewDate({ reviewDate,
                    normalEmployee: employee, normalHistory: history,
                    borrowedContext: borrowedProfileContexts.get(
                        borrowedProfileEmployeeKey(employee)) || null });
                // Expanded weeks may contain days before hire or between
                // employment cycles. Their history cannot downgrade the owned
                // days to stored-only presentation or suppress Stage 2 checks.
                const lifecycleEmployee = lifecycleByKodikos.get(String(employee.kodikos || ''));
                return lifecycleEmployee && !isDateWithinEmploymentPeriod(reviewDate, lifecycleEmployee)
                    ? resolve()
                    : resolveProfileForStoredRead(resolve,
                        { employeeKodikos: employee.kodikos, warnings: readWarnings });
            };

            const deviationsFilter = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (apo_hmeromhnia && eos_hmeromhnia) {
                deviationsFilter.period_apo = asDateOnlyUtc(`${apo_hmeromhnia}T00:00:00.000Z`);
                deviationsFilter.period_eos = asDateOnlyUtc(
                    `${eos_hmeromhnia}T23:59:59.999Z`,
                    true
                );
            }

            if (ypokatasthma && String(ypokatasthma).trim() !== '') {
                deviationsFilter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
            }

            if (kodikos && String(kodikos).trim() !== '') {
                deviationsFilter.kodikos = String(kodikos).trim();
            }

            const deviations = await ProdhlomenaOrariaDeviationsModel.find(deviationsFilter)
                .sort({ ypokatasthma: 1, kodikos: 1, week_apo: 1 })
                .lean();

            const phaseRowsByEmployee = new Map();
            for (const row of deviationContextRows) {
                const key = String(row.kodikos || '').trim();
                if (!phaseRowsByEmployee.has(key)) phaseRowsByEmployee.set(key, []);
                phaseRowsByEmployee.get(key).push(row);
            }
            const preparedPhaseHistories = buildPreparedPhaseHistoryMaps({
                historyByEmployee: istorikoRowsByKodikos, employeeByCode: ergByKodikos,
                periodStart: reviewPeriodStart, periodEnd: reviewPeriodEnd });
            const [phaseContextByKodikos, noCardsDisplayContext, deviationAuditRows] = await Promise.all([
                buildReviewPhaseContextByKodikos({
                team: sessionTeam,
                company_kod: companyId,
                kodikoi: kodikoiRows,
                ypokatasthma: String(ypokatasthma || '').trim(),
                periodStart: reviewPeriodStart,
                periodEnd: reviewPeriodEnd,
                employeeByCode: ergByKodikos,
                ...preparedPhaseHistories,
                rowsByEmployee: phaseRowsByEmployee
            }),
                reviewPeriodStart && reviewPeriodEnd
                    ? buildNoCardsDisplayContext({
                          team: sessionTeam,
                          companyId,
                          companyKodikos: req.session.companyKodikos,
                          etos: req.session.yearInUse,
                          requestReadCache: req.__employmentReviewPeriodReadCache,
                          periodStart: reviewPeriodStart,
                          periodEnd: reviewPeriodEnd
                      })
                    : {},
                deviationContextRows.length
                ? ProdhlomenaOrariaAuditModel.find({
                      team: sessionTeam,
                      company_kod: companyId,
                      prodhlomena_oraria_id: mongoose.trusted({
                          $in: deviationContextRows.map((row) => row._id)
                      })
                  })
                      .select('_id prodhlomena_oraria_id changedAt oldValues newValues changedBy reason')
                      .lean()
                : []
            ]);
            const deviationAuditCountByRowKey = new Map();
            const deviationAuditsByRowId = new Map();
            deviationAuditRows.forEach((audit) => {
                const rowId = String(audit.prodhlomena_oraria_id || '').trim();
                if (!rowId) return;
                deviationAuditCountByRowKey.set(
                    rowId,
                    (deviationAuditCountByRowKey.get(rowId) || 0) + 1
                );
                if (!deviationAuditsByRowId.has(rowId)) deviationAuditsByRowId.set(rowId, []);
                deviationAuditsByRowId.get(rowId).push(audit);
            });

            const canonicalDecisionRangeFilter =
                reviewPeriodStart && reviewPeriodEnd
                    ? {
                          week_start: mongoose.trusted({
                              $lte: endOfWeekSundayUtc(reviewPeriodEnd)
                          }),
                          week_end: mongoose.trusted({
                              $gte: startOfWeekMondayUtc(reviewPeriodStart)
                          })
                      }
                    : {};
            const canonicalDecisionQuery = {
                team: sessionTeam,
                company_kod: companyId,
                decision_status: 'RECORDED',
                ...(String(ypokatasthma || '').trim()
                    ? { ypokatasthma: String(ypokatasthma).trim().padStart(4, '0') }
                    : {}),
                $or: mongoose.trusted([
                    {
                        employee_kodikos: mongoose.trusted({ $in: kodikoiRows }),
                        ...canonicalDecisionRangeFilter
                    },
                    {
                        reuse_scope: 'FUTURE_IDENTICAL',
                        reuse_status: 'ACTIVE',
                        reuse_effective_from: mongoose.trusted({
                            $lte: endOfWeekSundayUtc(reviewPeriodEnd)
                        }),
                        $or: mongoose.trusted([
                            {
                                reuse_effective_to: mongoose.trusted({
                                    $gte: startOfWeekMondayUtc(reviewPeriodStart)
                                })
                            },
                            { reuse_effective_to: null }
                        ])
                    }
                ])
            };
            const [weeklyCanonicalDecisions, appliedRepoTransferExecutions] =
                reviewPeriodStart && reviewPeriodEnd && kodikoiRows.length
                    ? await Promise.all([
                          ApasxoliseisWeeklyCanonicalDecisionModel.find(
                              canonicalDecisionQuery
                          )
                              .sort({ created_at: -1 })
                              .lean(),
                          ApasxoliseisWeeklyRepoTransferExecutionModel.find({
                              team: sessionTeam,
                              company_kod: companyId,
                              execution_status: 'APPLIED',
                              ...(String(ypokatasthma || '').trim()
                                  ? {
                                        ypokatasthma: String(ypokatasthma)
                                            .trim()
                                            .padStart(4, '0')
                                    }
                                  : {}),
                              ...canonicalDecisionRangeFilter
                          })
                              .sort({ applied_at: -1 })
                              .lean()
                      ])
                      : [[], []];
            const appliedExecutionsByEmployeeWeek = new Map();
            for (const execution of appliedRepoTransferExecutions) {
                const key = `${String(execution.employee_kodikos || '')}|${dateKeyUtc(execution.week_start)}|${dateKeyUtc(execution.week_end)}`;
                if (!appliedExecutionsByEmployeeWeek.has(key)) {
                    appliedExecutionsByEmployeeWeek.set(key, []);
                }
                appliedExecutionsByEmployeeWeek.get(key).push(execution);
            }
            const weeklyCanonicalDecisionsByWeek = groupWeeklyCanonicalDecisions(
                weeklyCanonicalDecisions
            );

            const enrichLoadedReviewRow = (r) => {
                const erg = ergByKodikos.get(r.kodikos);
                const istorikoRowsForEmployee =
                    istorikoRowsByKodikos.get(String(r.kodikos || '').trim()) || [];
                const resolveProfileForDate = (date) => resolveReviewProfile(
                    date, erg || {}, istorikoRowsForEmployee);
                const effectiveProfile = resolveWeeklyHrSearchDailyProfile({ row: r,
                    employee: erg || {}, istorikoRows: istorikoRowsForEmployee,
                    resolveProfileForDate });
                const breakConfiguration = resolveBreakConfigurationForDate(
                    r.hmeromhnia, istorikoRowsForEmployee, erg || {}
                );
                const reviewPhaseCode = getReviewPhaseCodeForRow(r, phaseContextByKodikos);
                const preparedRow = effectiveProfile.resolution_blocked ? { ...r,
                    effective_profile_resolution_blocked: true,
                    effective_profile_resolution_reason: effectiveProfile.resolution_reason
                } : prepareWeeklyHrStage2LifecycleRow({ row: r, effectiveProfile, reviewPhaseCode });
                const leaveProvenance = classifyLeaveProvenance(preparedRow);

                return {
                    ...preparedRow, ...r,
                    suspicious_short_card_interval: detectSuspiciousShortCardInterval(
                        preparedRow, companySuspiciousShortSettings),
                    noCardsDisplayStatus: resolveReviewNoCardsDisplayStatus(
                        preparedRow,
                        noCardsDisplayContext
                    ),
                    leave_provenance: leaveProvenance,
                    is_auto_calculated_leave:
                        leaveProvenance === LEAVE_PROVENANCE.AUTO_CALCULATED_LEAVE,
                    ...buildReviewHolidayResponseFields(
                        preparedRow,
                        noCardsDisplayContext
                    ),
                    employee_id: erg?._id || null,
                    eponymo: erg?.eponymo || '',
                    onoma: erg?.onoma || '',
                    hmeromhnia_apoxorhshs: erg?.hmeromhnia_apoxorhshs || null,

                    // Ιστορικά σωστό profile για την ΗΜΕΡΑ της εγγραφής.
                    // Χρησιμοποιείται από το frontend για display τύπου:
                    // Η ημερήσια schedule phase καθορίζει τη σημασία του
                    // προδηλωμένου «ΜΕ». Η απολογιστική στήλη παραμένει
                    // ουδέτερη όταν δεν υπάρχει πραγματική μεταβολή.
                    effective_break_configuration: breakConfiguration
                };
            };
            const enrichedRows = rows.map(enrichLoadedReviewRow);
            const enrichedDeviationContextRows = deviationContextRows.map(enrichLoadedReviewRow);
            const boundaryDecisions = await ApasxoliseisWeeklyRepoTransferDecisionModel.find({
                team: sessionTeam, company_kod: companyId,
                ypokatasthma: String(ypokatasthma || '').padStart(4, '0'),
                resolution_kind: 'DEFERRED_CROSS_PERIOD_REPO_RESOLUTION', resolution_status: 'RESOLVED',
                week_start: mongoose.trusted({ $lte: reviewPeriodEnd }),
                week_end: mongoose.trusted({ $gte: reviewPeriodStart })
            }).lean();
            if (!finalizedReadOnly) projectSavedBoundaryRepoDecisions(
                [rows, deviationContextRows, enrichedRows, enrichedDeviationContextRows], boundaryDecisions);

            const canonicalResolutionsByWeek = new Map();
            const deviationPreview =
                reviewPeriodStart && reviewPeriodEnd
                    ? buildWeeklyRepoDeviationPreview({
                          rows: deviationContextRows,
                          useStoredWorkHours: true,
                          periodStart: reviewPeriodStart,
                          periodScope: ownershipPeriod,
                          periodEnd: reviewPeriodEnd,
                          asOfDate: req.session.appDate,
                          resolveCanonicalAnalysis: ({
                              base,
                              weekRows
                          }) => {
                              const employee =
                                  ergByKodikos.get(String(base.kodikos || '')) || {};
                              const histories =
                                  istorikoRowsByKodikos.get(String(base.kodikos || '')) || [];
                              const weekStart = new Date(`${base.weekStart}T00:00:00.000Z`);
                              const weekEnd = new Date(`${base.weekEnd}T23:59:59.999Z`);
                              const decisionKey = weeklyCanonicalDecisionGroupKey({
                                  ypokatasthma: base.ypokatasthma,
                                  employee_kodikos: base.kodikos,
                                  week_start: weekStart,
                                  week_end: weekEnd
                              });
                              const decisionRecords = [
                                  ...(weeklyCanonicalDecisionsByWeek.get(decisionKey) || []),
                                  ...(weeklyCanonicalDecisionsByWeek.get('__REUSABLE__') || [])
                              ];
                              if (!decisionRecords.length) return null;
                              const matchingExecutions = appliedExecutionsByEmployeeWeek.get(
                                  `${String(base.kodikos || '')}|${base.weekStart}|${base.weekEnd}`
                              ) || [];
                              const appliedProtectionContext =
                                  buildAppliedRepoTransferProtectionContext({
                                      executions: matchingExecutions,
                                      scope: {
                                          team: sessionTeam,
                                          company_kod: companyId,
                                          ypokatasthma: base.ypokatasthma
                                      },
                                      loadedRowIds: weekRows.map((row) => row._id)
                                  });
                              const week = {
                                  naturalWeekStart: weekStart,
                                  naturalWeekEnd: weekEnd,
                                  weekStart,
                                  weekEnd,
                                  isFullWeek: weekRows.length === 7
                              };
                              const canonicalWeeklyProfile = getWeeklyRepoProfileInfo({
                                  week,
                                  istorikoRows: histories,
                                  ergazomenos: employee,
                                  resolveProfileForDate: (date) =>
                                      resolveReviewProfile(date, employee, histories)
                              });
                              const canonicalEffectiveProfile =
                                  canonicalWeeklyProfile.effectiveProfile || {};
                              const { resolution } = resolveWeeklyCanonicalDecisionForLoadedWeek({
                                  team: sessionTeam, company: companyId, employee,
                                  rows: weekRows, histories, weekContext: week,
                                  effectiveProfile: canonicalEffectiveProfile,
                                  appliedProtectionContext, decisionRecords
                              });
                              canonicalResolutionsByWeek.set(
                                  `${String(base.kodikos || '')}|${base.weekStart}`, resolution);
                              return resolution;
                          },
                          resolveWeeklyProfile: ({ kodikos: employeeKodikos, weekStart, weekEnd }) => {
                              const employee =
                                  ergByKodikos.get(String(employeeKodikos)) || {};
                              const histories = istorikoRowsByKodikos.get(
                                  String(employeeKodikos)) || [];
                              const weeklyProfile = getWeeklyRepoProfileInfo({
                                  week: {
                                      naturalWeekStart: new Date(`${weekStart}T00:00:00.000Z`),
                                      naturalWeekEnd: new Date(`${weekEnd}T23:59:59.999Z`),
                                      weekStart: new Date(`${weekStart}T00:00:00.000Z`),
                                      weekEnd: new Date(`${weekEnd}T23:59:59.999Z`),
                                      isFullWeek: true
                                  },
                                  istorikoRows: histories,
                                  ergazomenos: employee,
                                  resolveProfileForDate: (date) =>
                                      resolveReviewProfile(date, employee, histories)
                              });
                              return {
                                  ...weeklyProfile,
                                  effectiveProfile: {
                                      ...(weeklyProfile.effectiveProfile || {}),
                                      external_break_minutes:
                                          employee.dialleima_entos_ektos_orarioy === true
                                              ? 0
                                              : Math.max(
                                                    Number.parseInt(
                                                        employee.dialleima_se_lepta || 0,
                                                        10
                                                    ) || 0,
                                                    0
                                                ),
                                      eidikh_kathgoria_ergazomenoy:
                                          employee.eidikh_kathgoria_ergazomenoy || '',
                                      eidikh_periptosh:
                                          employee.eidikh_periptosh || ''
                                  }
                              };
                          },
                          holidayByDateKey:
                              noCardsDisplayContext.argiesByDateKey || new Map(),
                          existingAuditCountByRowKey:
                              deviationAuditCountByRowKey,
                          resolveEmploymentPeriod: ({ kodikos: employeeKodikos }) => {
                              const employee = ergByKodikos.get(String(employeeKodikos)) || {};
                              return {
                                  employmentStart: employee.hmeromhnia_proslhpshs || null,
                                  employmentEnd: employee.hmeromhnia_apoxorhshs || null
                              };
                          },
                          resolveDailyProfile: (row) =>
                              resolveReviewProfile(row.hmeromhnia,
                                  ergByKodikos.get(String(row.kodikos)) || {},
                                  istorikoRowsByKodikos.get(String(row.kodikos)) || []),
                          isFullTimeProfile: isFullTimeWorkTerms
                      })
                    : { deviations: [], pendingWeeks: [], policyVersion: null };
            const withEmployeeNames = (item) => {
                const erg = ergByKodikos.get(String(item.kodikos)) || {};
                return {
                    ...item,
                    eponymo: erg.eponymo || '',
                    onoma: erg.onoma || ''
                };
            };
            let enrichedDeviations = deviationPreview.deviations.map(withEmployeeNames);
            const weeklyReusableCases = [];
            for (const deviation of enrichedDeviations) {
                if (deviation.status !== 'NEEDS_HR_DECISION' ||
                    !(deviation.reasons || []).includes('CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC')) continue;
                const employee = ergByKodikos.get(String(deviation.kodikos || '')) || {};
                const weekStart = startOfWeekMondayUtc(deviation.week_apo || deviation.weekStart);
                const weekEnd = endOfWeekSundayUtc(deviation.week_eos || deviation.weekEnd);
                const weekRows = deviationContextRows.filter((row) =>
                    String(row.kodikos || '') === String(deviation.kodikos || '') &&
                    dateKeyUtc(row.hmeromhnia) >= dateKeyUtc(weekStart) &&
                    dateKeyUtc(row.hmeromhnia) <= dateKeyUtc(weekEnd));
                const weekContext = { naturalWeekStart: weekStart, naturalWeekEnd: weekEnd,
                    weekStart, weekEnd, isFullWeek: weekRows.length === 7 };
                const weeklyProfile = getWeeklyRepoProfileInfo({ week: weekContext,
                    istorikoRows: istorikoRowsByKodikos.get(String(deviation.kodikos || '')) || [],
                    ergazomenos: employee,
                    resolveProfileForDate: (date) => resolveReviewProfile(date, employee,
                        istorikoRowsByKodikos.get(String(deviation.kodikos || '')) || []) });
                const automatic = analyzeWeeklySixthSeventhDay({ weekRows,
                    effectiveProfile: weeklyProfile.effectiveProfile || {} });
                if (automatic.status !== 'NEEDS_HR_DECISION' ||
                    !(automatic.reasons || []).includes('CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC')) continue;
                const snapshotInput = buildWeeklyCanonicalDecisionSnapshotInput({
                    team: req.session.userTeam, company_kod: req.session.companyInUse,
                    employee, week: weekContext, weekRows,
                    effectiveProfile: weeklyProfile.effectiveProfile || {},
                    profileHistory: istorikoRowsByKodikos.get(String(deviation.kodikos || '')) || [],
                    automaticAnalysis: automatic
                });
                weeklyReusableCases.push({ decision_type: 'CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC',
                    snapshot_result: buildCanonicalWeeklyDecisionSnapshot(snapshotInput),
                    case: { employee_kodikos: deviation.kodikos,
                        week_start: dateKeyUtc(weekStart), week_end: dateKeyUtc(weekEnd) } });
            }
            const weeklyGroups = groupWeeklyReusableCases(weeklyReusableCases);
            const groupByCase = new Map();
            weeklyGroups.forEach((group) => group.cases.forEach((item) =>
                groupByCase.set(`${item.employee_kodikos}|${item.week_start}`, group)));
            enrichedDeviations = enrichedDeviations.map((deviation) => {
                const group = groupByCase.get(`${deviation.kodikos}|${dateKeyUtc(deviation.week_apo || deviation.weekStart)}`);
                return group ? { ...deviation, canonical_identical_group_key: group.group_key,
                    canonical_identical_group_count: group.count,
                    canonical_identical_employees_count: group.employees_count } : deviation;
            });
            const pendingDeviationWeeks = deviationPreview.pendingWeeks.map(withEmployeeNames);
            const orphanReusableApprovals = await listActiveReusablePolicyDecisionRecords({
                session: req.session,
                ypokatasthma
            });
            const rowsWithOrphanPreview = attachOrphanResolutionPreviews({
                rows: enrichedRows,
                contextRows: deviationContextRows,
                reusableApprovals: orphanReusableApprovals
            });
            const reviewRows = attachSixthDayPresentationToRows(
                rowsWithOrphanPreview,
                enrichedDeviations
            );
            const legacyDeviations = deviations
                .filter((deviation) => {
                    const employee =
                        lifecycleByKodikos.get(String(deviation.kodikos)) ||
                        ergByKodikos.get(String(deviation.kodikos)) ||
                        {};
                    return isWeekFullyWithinEmploymentPeriod(
                        deviation.week_apo,
                        employee
                    );
                })
                .map((d) =>
                    normalizeLegacyDeviation({
                        _id: d._id,
                        ypokatasthma: d.ypokatasthma || '',
                        kodikos: d.kodikos || '',
                        eponymo: d.eponymo || '',
                        onoma: d.onoma || '',
                        week_apo: d.week_apo,
                        week_eos: d.week_eos,
                        expected_repo: Number(d.expected_repo || 0),
                        actual_repo: Number(d.actual_repo || 0),
                        deviation_type: d.deviation_type || '',
                        note: d.note || '',
                        policyVersion: d.policyVersion || null,
                        sourceVersion: d.sourceVersion || null
                    })
                )
                .filter((d) => d.is_legacy_policy === true);

            const boundaryScope = buildFullMonthBoundaryContextPreflight({
                period_start: reviewPeriodStart,
                period_end: reviewPeriodEnd,
                employees: lifecycleEmployees
            });
            const loadBoundaryCardRows = async (side) => {
                if (!side?.dates?.length || !side.affected_employee_codes?.length) return [];
                if (requestedPeriodStart && requestedPeriodEnd &&
                    side.dates[0] >= dateKeyUtc(reviewAnalysisStart) && side.dates.at(-1) <= dateKeyUtc(reviewAnalysisEnd)) {
                    const codes = new Set(side.affected_employee_codes.map(String));
                    return deviationContextRows.filter(row => codes.has(String(row.kodikos)) &&
                        side.dates.includes(dateKeyUtc(row.hmeromhnia)));
                }
                const boundaryFilter = {
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: mongoose.trusted({ $in: side.affected_employee_codes }),
                    hmeromhnia: mongoose.trusted({
                        $gte: clampDateStartUtc(`${side.dates[0]}T00:00:00.000Z`),
                        $lte: clampDateEndUtc(`${side.dates.at(-1)}T23:59:59.999Z`)
                    })
                };
                if (ypokatasthma && String(ypokatasthma).trim()) {
                    boundaryFilter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
                }
                return ProdhlomenaOrariaModel.find(boundaryFilter)
                    .select('ypokatasthma kodikos hmeromhnia cards_apo_ora_01 cards_eos_ora_01 ' +
                        'cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 ' +
                        'cards_ores_ergasias')
                    .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })
                    .lean();
            };
            const [previousBoundaryRows, nextBoundaryRows] = boundaryScope
                ? await Promise.all([
                    loadBoundaryCardRows(boundaryScope.previous),
                    loadBoundaryCardRows(boundaryScope.next)
                ]) : [[], []];
            const boundaryContextPreflight = boundaryScope
                ? buildFullMonthBoundaryContextPreflight({
                    period_start: reviewPeriodStart,
                    period_end: reviewPeriodEnd,
                    employees: lifecycleEmployees,
                    previous_rows: previousBoundaryRows,
                    next_rows: nextBoundaryRows
                }) : null;

            const stage1IndexStateRead = getWeeklyHrWorkflowIndexState();
            const preparedLifecycleContext = await timeReviewRead(req, 'review_weekly', () => buildPreparedReviewLifecycleContext({
                req, policyContextRows: enrichedDeviationContextRows,
                ownershipPeriod, lifecycleByKodikos, employeeByCode: ergByKodikos,
                periodStart: reviewPeriodStart, periodEnd: reviewPeriodEnd,
                canonicalResolutionsByWeek, preparedCompanySettings: companySuspiciousShortSettings
            }));
            // Validation remains mandatory before writable-stage eligibility and the response.
            if (storedRead.stateRead) presentationPeriodState = await storedRead.stateRead;
            const reconstructionRequiredReadOnly =
                presentationPeriodState?.effective_mode ===
                'HISTORICAL_RECONSTRUCTION_REQUIRED';
            const stage2PreviewScope = stage2BulkRequestScope(req, {
                ypokatasthma, period_start: reviewPeriodStart, period_end: reviewPeriodEnd });
            const stage2BulkPresentation = await loadWeeklyHrStage2BulkSearchPresentation({
                finalizedReadOnly,
                reconstructionRequiredReadOnly,
                loadWritablePresentation: async () => {
                    const preparedStage2Pairs = await prepareWeeklyHrStage2PairRecords({ req,
                        rowsByWeek: preparedLifecycleContext.rowsByEmployeeWeek,
                        employeeByCode: ergByKodikos, historyByCode: istorikoRowsByKodikos,
                        auditsByRowId: deviationAuditsByRowId,
                        holidayContext: noCardsDisplayContext });
                    const stage2PeriodAccess = await assertActiveEmploymentReviewPeriodReadable(
                        req, ypokatasthma);
                    const contexts = [...preparedLifecycleContext.lifecycleByWeek]
                        .map(([key, lifecycle]) => {
                            const weekRows = preparedLifecycleContext.rowsByEmployeeWeek.get(key) || [];
                            const state = preparedLifecycleContext.workflowByEmployeeWeek.get(key) || {};
                            const employeeKodikos = String(key).split('|')[0];
                            const scope = buildWeeklyHrStage2BulkContextScope({ key, lifecycle,
                                weekRows, preparedEmployee:
                                    ergByKodikos.get(employeeKodikos) || null });
                            return { scope, rows: weekRows, lifecycle,
                                effectiveProfilesByDate: Object.fromEntries(weekRows.map((row) => [
                                    dateKeyUtc(row.hmeromhnia),
                                    weeklyHrStage2LifecycleProfileFromRow(row) ])),
                                workflowState: state, upstream: { stage1_current_fingerprint:
                                    lifecycle.stages?.stage1?.current_completion_fingerprint },
                                preparedStage2Record:
                                    preparedStage2Pairs.records.get(key)?.record || null,
                                preparedStage2Pair:
                                    preparedStage2Pairs.records.get(key)?.prepared || null,
                                period_writable: ['NORMAL', 'HISTORICAL_RECONSTRUCTED'].includes(
                                    stage2PeriodAccess.state?.effective_mode) };
                        });
                    const internalPreview = buildWeeklyHrStage2BulkPreview({ contexts,
                        preview_scope: stage2PreviewScope });
                    stage2BulkStateCache.put({ preview: internalPreview,
                        scope: stage2PreviewScope, contexts });
                    return { preview: publicWeeklyHrStage2BulkPreview(internalPreview) };
                }
            });
            const stage2BulkPreview = stage2BulkPresentation?.preview || null;
            const canonicalLifecycleRows = enrichedRows;
            canonicalLifecycleRows.__lifecycleByWeek = preparedLifecycleContext.lifecycleByWeek;
            canonicalLifecycleRows.__workflowStates = preparedLifecycleContext.workflowStates;
            canonicalLifecycleRows.__preparedPolicyContextRows = enrichedDeviationContextRows;
            canonicalLifecycleRows.__companySettings = preparedLifecycleContext.companySettings;
            let canonicalLifecycleProjections = [
                ...(canonicalLifecycleRows.__lifecycleByWeek || new Map())
            ].map(([scopeKey, lifecycleProjection]) => {
                const employeeKodikos = String(scopeKey).split('|')[0];
                const weekRows = preparedLifecycleContext.rowsByEmployeeWeek.get(scopeKey) || [];
                const undoAvailability=stage3UndoAvailability(weekRows,preparedLifecycleContext.workflowAudits || [],deviationAuditsByRowId,
                    {correctionEnabled:erganhController.stage3CorrectionBackendValidated});
                return {
                    scope: buildWeeklyHrStage2BulkContextScope({ key: scopeKey,
                        lifecycle: lifecycleProjection, weekRows,
                        preparedEmployee: ergByKodikos.get(employeeKodikos) || null }),
                    repo_undo_candidate_ids: Object.keys(undoAvailability).filter(id=>undoAvailability[id].undo_available),
                    repo_undo_items: weekRows.map(row => ({ _id: String(row._id),
                        hmeromhnia: row.hmeromhnia, kodikos: row.kodikos, ...(undoAvailability[String(row._id)] || {}) })),
                    lifecycle_projection:
                        withWeeklyAnalysisPresentationStatus(lifecycleProjection)
                };
            });
            // The submission guard and the dialog consume the same authoritative pending set.
            const boundaryPendingContext = await (earlyReviewBoundaryContext ||
                loadReviewBoundaryContext(reviewPeriodStart, reviewPeriodEnd));
            const boundaryPendingReadiness = require('../../services/ergazomenoi/wtoDailyDeferredBoundaryReadinessService')
                .resolveWtoDailyDeferredBoundaryReadiness({ ...boundaryPendingContext,
                    periodStart: reviewPeriodStart, periodEnd: reviewPeriodEnd });
            const pendingByDeferredId = new Map(boundaryPendingReadiness.pending.map(item => [item.deferred_week_id, item]));
            canonicalLifecycleProjections = canonicalLifecycleProjections.map(entry => {
                const deferred = entry.lifecycle_projection?.deferred_week;
                if (!deferred) return entry;
                const pending = pendingByDeferredId.get(deferred.deferred_week_id);
                return { ...entry, lifecycle_projection: { ...entry.lifecycle_projection,
                    deferred_action_required: Boolean(pending),
                    deferred_week: pending ? { ...deferred, resolution_status: 'REQUIRED',
                        source_candidates: pending.source_candidates,
                        target_candidates: pending.target_candidates,
                        assessment_error: pending.assessment_error,
                        employee_name: pending.employee } : null } };
            });

            const stage1IndexState = await stage1IndexStateRead;
            const storedStage1Payloads = reconstructionRequiredReadOnly ? undefined : canonicalLifecycleProjections.map(entry => {
                const key = `${String(entry.scope.employee_kodikos || '')}|${dateKeyUtc(entry.scope.week_start)}`;
                return preparedSearchStage1Payload({ entry,
                    weekRows: preparedLifecycleContext.rowsByEmployeeWeek.get(key) || [],
                    state: preparedLifecycleContext.workflowByEmployeeWeek.get(key) || {},
                    companySettings: preparedLifecycleContext.companySettings, indexState: stage1IndexState,
                    readWarnings });
            });
            return res.json({
                storedStage1Payloads,
                period_control: periodControlRead ? await periodControlRead : undefined,
                success: true,
                page: pageNum,
                limit: limitNum,
                total,
                totalPages: Math.ceil(total / limitNum),
                rows: reviewRows,
                read_warnings: readWarnings,
                deviations: appendStage4BlockedDeviationRows({ deviations: enrichedDeviations,
                    canonicalLifecycleProjections, reviewRows }),
                pendingDeviationWeeks,
                legacyDeviations,
                canonicalLifecycleProjections,
                deferredRepoPending: boundaryPendingReadiness.pending,
                stage2BulkPreview,
                historical_reconstruction_required: reconstructionRequiredReadOnly,
                historical_reconstruction_message: reconstructionRequiredReadOnly
                    ? 'Η περίοδος είναι εκπρόθεσμη και πρέπει πρώτα να γίνει Ανακατασκευή Εκπρόθεσμης Περιόδου.'
                    : '',
                finalized: finalizedReadOnly,
                boundaryContextPreflight,
                deviationPolicyVersion: deviationPreview.policyVersion
            });
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('[getProdhlomenaOrariaForReview] ❌', error);

            const controlled = Number.isInteger(error?.statusCode) &&
                error.statusCode >= 400 && error.statusCode < 500 && error?.code;
            return res.status(controlled ? error.statusCode : 500).json({
                success: false,
                code: controlled ? error.code : 'EMPLOYMENT_REVIEW_SEARCH_FAILED',
                message: controlled ? error.message
                    : 'Σφάλμα κατά την ανάκτηση των απασχολήσεων.'
            });
        }
    };

    static getProdhlomenaOrariaOrphanQualityCheck = async (req, res) => {
        try {
            const { apo_hmeromhnia, eos_hmeromhnia, ypokatasthma, kodikos } = req.query;
            const branch = String(ypokatasthma || '').trim();
            const employeeCode = String(kodikos || '').trim();
            const start = /^\d{4}-\d{2}-\d{2}$/.test(String(apo_hmeromhnia || ''))
                ? new Date(`${apo_hmeromhnia}T00:00:00.000Z`) : null;
            const end = /^\d{4}-\d{2}-\d{2}$/.test(String(eos_hmeromhnia || ''))
                ? new Date(`${eos_hmeromhnia}T23:59:59.999Z`) : null;

            if (!start || !end || start > end || !branch || branch.toUpperCase() === 'ALL' ||
                branch.includes(',')) {
                return res.status(400).json({ success: false,
                    message: 'Μη έγκυρο εύρος ελέγχου ορφανών χτυπημάτων.' });
            }

            const filter = {
                team: req.session.userTeam,
                company_kod: req.session.companyInUse,
                ypokatasthma: branch.padStart(4, '0'),
                hmeromhnia: mongoose.trusted({ $gte: start, $lte: end })
            };
            if (employeeCode) filter.kodikos = employeeCode;

            await applyEmploymentDepartureScopeToFilters({
                filters: [filter],
                team: req.session.userTeam,
                companyId: req.session.companyInUse,
                ypokatasthma: branch,
                kodikos: employeeCode
            });

            const rows = await ProdhlomenaOrariaModel.find(filter)
                .select('kodikos hmeromhnia cards_apo_ora_01 cards_eos_ora_01 ' +
                    'cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 ' +
                    'orphan_card_resolution')
                .lean();
            const result = countOrphanHitsByEmployee(rows);
            const flaggedCodes = result.employees.map((employee) => employee.kodikos);
            const employeeRows = flaggedCodes.length ? await ErgazomenoiModel.find(finalizedEmployeeFilter({
                team: req.session.userTeam,
                company_kod: req.session.companyInUse,
                ypokatasthma: branch.padStart(4, '0'),
                kodikos: mongoose.trusted({ $in: flaggedCodes })
            })).select('kodikos eponymo onoma').lean() : [];
            const employeeByCode = new Map(employeeRows.map((employee) => [
                String(employee.kodikos || ''), employee
            ]));

            return res.json({ success: true, ...result,
                employees: result.employees.map((employee) => {
                    const details = employeeByCode.get(employee.kodikos) || {};
                    return { ...employee, eponymo: details.eponymo || '', onoma: details.onoma || '' };
                }) });
        } catch (error) {
            console.error('[getProdhlomenaOrariaOrphanQualityCheck] ❌', error);
            return res.status(500).json({ success: false,
                message: 'Δεν κατέστη δυνατός ο έλεγχος ορφανών χτυπημάτων.' });
        }
    };

    static getApasxoliseisPolicyCatalog = async (_req, res) => {
        try {
            const validation = validateApasxoliseisPolicyCatalog();

            if (!validation.isValid) {
                return res.status(500).json({
                    success: false,
                    catalogVersion: 'foundation:v1',
                    validation,
                    errors: validation.errors
                });
            }

            return res.json({
                success: true,
                catalogVersion: 'foundation:v1',
                validation,
                categories: POLICY_CATEGORIES,
                modes: getPolicyModes(),
                resultStatuses: getPolicyResultStatuses(),
                policies: getApasxoliseisPolicyCatalogDefinitions()
            });
        } catch (error) {
            console.error('[getApasxoliseisPolicyCatalog] ❌', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ανάκτηση του policy catalog απασχολήσεων.',
                error: error.message
            });
        }
    };

    static getProdhlomenaOrariaPolicyPreview = async (req, res) => {
        try {
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;

            const {
                apo_hmeromhnia,
                eos_hmeromhnia,
                ypokatasthma,
                kodikos,
                page = 1,
                limit = 50,
                policy_code,
                mode
            } = req.query;

            const pageNum = Math.max(parseInt(page, 10) || 1, 1);
            const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
            const skip = (pageNum - 1) * limitNum;
            const filter = {
                team: sessionTeam,
                company_kod: companyId
            };
            let requestedPeriodStart = null;
            let requestedPeriodEnd = null;

            if (apo_hmeromhnia || eos_hmeromhnia) {
                const apoKey = String(apo_hmeromhnia || '').trim();
                const eosKey = String(eos_hmeromhnia || '').trim();

                if (
                    !/^\d{4}-\d{2}-\d{2}$/.test(apoKey) ||
                    !/^\d{4}-\d{2}-\d{2}$/.test(eosKey)
                ) {
                    return res.status(400).json({
                        success: false,
                        message: 'Μη έγκυρο εύρος ημερομηνιών.'
                    });
                }

                requestedPeriodStart = new Date(`${apoKey}T00:00:00.000Z`);
                requestedPeriodEnd = new Date(`${eosKey}T23:59:59.999Z`);

                if (
                    Number.isNaN(requestedPeriodStart.getTime()) ||
                    Number.isNaN(requestedPeriodEnd.getTime()) ||
                    requestedPeriodStart.toISOString().slice(0, 10) !== apoKey ||
                    requestedPeriodEnd.toISOString().slice(0, 10) !== eosKey ||
                    requestedPeriodStart > requestedPeriodEnd
                ) {
                    return res.status(400).json({
                        success: false,
                        message: 'Μη έγκυρο εύρος ημερομηνιών.'
                    });
                }

                filter.hmeromhnia = mongoose.trusted({
                    $gte: requestedPeriodStart,
                    $lte: requestedPeriodEnd
                });
            }

            if (ypokatasthma && String(ypokatasthma).trim() !== '') {
                filter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
            }

            if (kodikos && String(kodikos).trim() !== '') {
                filter.kodikos = String(kodikos).trim();
            }

            const { descriptors: lifecycleDescriptors, employmentScope } =
                await applyEmploymentDepartureScopeToFilters({
                    filters: [filter],
                    team: sessionTeam,
                    companyId,
                    ypokatasthma,
                    kodikos
                });

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, filter, null, { employmentScope });
            const [rows, total] = await Promise.all([
                ProdhlomenaOrariaModel.find(filter)
                    .select(
                        'team company_kod ypokatasthma kodikos hmeromhnia ergani_pipeline ' +
                            'kathgoria_ergasias apo_ora_01 eos_ora_01 apo_ora_02 eos_ora_02 apo_ora_03 eos_ora_03 ' +
                            'apo_ora_01_break eos_ora_01_break apo_ora_02_break eos_ora_02_break apo_ora_03_break eos_ora_03_break ' +
                            'ores_ergasias repo adeia kathgoria_adeias astheneia ' +
                            'cards_apo_ora_01 cards_eos_ora_01 cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 cards_ores_ergasias ' +
                            'apo_ora_01_apologistika eos_ora_01_apologistika apo_ora_02_apologistika eos_ora_02_apologistika apo_ora_03_apologistika eos_ora_03_apologistika ' +
                            'kathgoria_ergasias_apologistika ores_ergasias_apologistika ores_pragmatikhs_ergasias_apologistika compensation_breakdown_apologistika apologistiko_biblio ' +
                            'repo_apologistika adeia_apologistika kathgoria_adeias_apologistika astheneia_apologistika argia kyriakes_apologistika ores_apoysias_apologistika ' +
                            'is_locked locked_by locked_at'
                    )
                    .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })
                    .skip(skip)
                    .limit(limitNum)
                    .lean(),
                ProdhlomenaOrariaModel.countDocuments(filter)
            ]);
            assertErganiResultsCurrent(rows);

            const kodikoiRows = [
                ...new Set(
                    rows
                        .map((row) => String(row.kodikos || '').trim())
                        .filter((rowKodikos) => rowKodikos !== '')
                )
            ];
            const employeeContextByKodikos = new Map();

            if (kodikoiRows.length > 0) {
                const employeeRows = await ErgazomenoiModel.find(finalizedEmployeeFilter({
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: mongoose.trusted({ $in: kodikoiRows })
                }))
                    .select('kodikos karta_ergasias')
                    .lean();

                employeeRows.forEach((employee) => {
                    const employeeKodikos = String(employee.kodikos || '').trim();
                    if (!employeeKodikos) return;

                    employeeContextByKodikos.set(employeeKodikos, {
                        karta_ergasias: employee.karta_ergasias
                    });
                });
            }

            const rowStartDates = rows
                .map((row) => clampDateStartUtc(row.hmeromhnia))
                .filter(Boolean);
            const rowEndDates = rows
                .map((row) => clampDateEndUtc(row.hmeromhnia))
                .filter(Boolean);
            const periodStart =
                requestedPeriodStart ||
                (rowStartDates.length > 0
                    ? new Date(Math.min(...rowStartDates.map((date) => date.getTime())))
                    : null);
            const periodEnd =
                requestedPeriodEnd ||
                (rowEndDates.length > 0
                    ? new Date(Math.max(...rowEndDates.map((date) => date.getTime())))
                    : null);
            let restContextRows = rows;
            const requestedPolicyCode = String(policy_code || '').trim();

            if (
                !requestedPolicyCode &&
                kodikoiRows.length > 0 &&
                periodStart &&
                periodEnd
            ) {
                const restContextStart = new Date(
                    periodStart.getTime() - 24 * 60 * 60 * 1000
                );
                const restContextEnd = new Date(
                    periodEnd.getTime() + 24 * 60 * 60 * 1000
                );
                const restContextFilter = {
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: mongoose.trusted({ $in: kodikoiRows }),
                    hmeromhnia: mongoose.trusted({
                        $gte: restContextStart,
                        $lte: restContextEnd
                    })
                };

                applyPostDepartureExclusionsToFilter(
                    restContextFilter,
                    lifecycleDescriptors
                );
                restContextRows = await ProdhlomenaOrariaModel.find(restContextFilter)
                    .select(
                        'team company_kod ypokatasthma kodikos hmeromhnia ergani_pipeline ' +
                            'kathgoria_ergasias kathgoria_ergasias_apologistika ' +
                            'cards_apo_ora_01 cards_eos_ora_01 cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 cards_ores_ergasias'
                    )
                    .sort({ kodikos: 1, hmeromhnia: 1 })
                    .lean();
            }
            const scenarioContext =
                periodStart && periodEnd
                    ? await buildNoCardsDisplayContext({
                          team: sessionTeam,
                          companyId,
                          companyKodikos: req.session.companyKodikos,
                          etos: req.session.yearInUse,
                          periodStart,
                          periodEnd
                    })
                    : { companyFlags: {}, argiesByDateKey: new Map() };
            const atomicAnalysisStart = requestedPeriodStart
                ? startOfWeekMondayUtc(requestedPeriodStart)
                : null;
            const atomicAnalysisEnd = requestedPeriodEnd
                ? endOfWeekSundayUtc(requestedPeriodEnd)
                : null;
            const atomicScenarioContext =
                atomicAnalysisStart && atomicAnalysisEnd
                    ? await buildNoCardsDisplayContext({
                          team: sessionTeam,
                          companyId,
                          companyKodikos: req.session.companyKodikos,
                          etos: req.session.yearInUse,
                          periodStart: atomicAnalysisStart,
                          periodEnd: atomicAnalysisEnd
                      })
                    : null;
            const companyFlags = scenarioContext.companyFlags || {};
            const normalizedCompanyFlags = {
                companyWorksOnMandatoryHoliday:
                    companyFlags.apasxolhsh_kata_tis_argies === true,
                companyWorksOnOptionalHoliday:
                    companyFlags.leitoyrgia_stis_mh_ypoxreotikes_argies === true
            };
            const basePreviewRows = buildApasxoliseisPolicyPreviewRows({
                rows,
                argiesByDateKey: scenarioContext.argiesByDateKey || new Map(),
                companyFlags: normalizedCompanyFlags,
                employeeContextByKodikos,
                policyCode: requestedPolicyCode,
                defaultPolicyMode: String(mode || '').trim()
            });
            const restPreviewRows = requestedPolicyCode
                ? []
                : buildRestPeriodPolicyPreviewRows({
                      rows: restContextRows,
                      presentationRowIds: rows.map((row) => String(row._id || ''))
                  });
            const reusableDecisionRules = await listActiveReusablePolicyDecisionRecords({
                session: req.session,
                ypokatasthma: String(ypokatasthma || '').trim()
            });
            const previewRows = applyReusablePolicyDecisionsToPreviewRows({
                rows: [...basePreviewRows, ...restPreviewRows],
                rules: reusableDecisionRules
            });
            const summary = summarizeApasxoliseisPolicyPreviewResults(previewRows);
            const grouping = buildApasxoliseisPolicyPreviewGrouping(previewRows);
            const atomicGroupProjection = await buildAtomicRepoTransferPolicyPreviewProjection({
                sessionTeam,
                companyId,
                fullPeriodFilter: filter,
                requestedPeriodStart,
                requestedPeriodEnd,
                authoritativeAsOfDate: req.session.appDate,
                holidayByDateKey: atomicScenarioContext?.argiesByDateKey || new Map(),
                holidayContextResolved: Boolean(
                    atomicScenarioContext?.argiesByDateKey instanceof Map
                ),
                reusableApprovals: reusableDecisionRules
            });

            return res.json(
                composePolicyPreviewResponse({
                    baseResponse: {
                        success: true,
                        page: pageNum,
                        limit: limitNum,
                        total,
                        totalPages: Math.ceil(total / limitNum),
                        count: previewRows.length,
                        summary,
                        grouping,
                        rows: previewRows
                    },
                    atomicGroupProjection
                })
            );
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('[getProdhlomenaOrariaPolicyPreview] ❌', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την παραγωγή προεπισκόπησης πολιτικών απασχολήσεων.',
                error: error.message
            });
        }
    };

    static getProdhlomenaOrariaPolicyPreviewApprovals = async (req, res) => {
        try {
            const result = await listPolicyPreviewApprovalRecords({
                session: req.session,
                filters: req.query,
                page: req.query.page,
                limit: req.query.limit
            });

            return res.json({
                success: true,
                ...result
            });
        } catch (error) {
            console.error('[getProdhlomenaOrariaPolicyPreviewApprovals] ❌', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message:
                    error.statusCode && error.statusCode < 500
                        ? error.message
                        : 'Σφάλμα κατά την ανάκτηση των αποφάσεων πολιτικών απασχολήσεων.'
            });
        }
    };

    static getProdhlomenaOrariaPolicyPreviewApplyDryRun = async (req, res) => {
        try {
            const result = await runPolicyPreviewApplyDryRun({
                session: req.session,
                filters: req.query
            });

            return res.json({ success: true, ...result });
        } catch (error) {
            console.error('[getProdhlomenaOrariaPolicyPreviewApplyDryRun] ❌', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message:
                    error.statusCode && error.statusCode < 500
                        ? error.message
                        : 'Σφάλμα κατά την προεπισκόπηση εφαρμογής εγκεκριμένων προτάσεων.'
            });
        }
    };

    static getProdhlomenaOrariaPolicyPreviewApplyPlan = async (req, res) => {
        try {
            const result = await runPolicyPreviewApplyPlan({
                session: req.session,
                filters: req.query
            });

            return res.json({ success: true, ...result });
        } catch (error) {
            console.error('[getProdhlomenaOrariaPolicyPreviewApplyPlan] ❌', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message:
                    error.statusCode && error.statusCode < 500
                        ? error.message
                        : 'Σφάλμα κατά την επικύρωση πλάνου εφαρμογής εγκεκριμένων προτάσεων.'
            });
        }
    };

    static runProdhlomenaOrariaPolicyPreviewApplyExecutionLocked = async (req, res) => {
        try {
            await assertActiveEmploymentReviewPeriodNormal(
                req,
                req.body?.ypokatasthma,
                null,
                req.body?.apo_hmeromhnia && req.body?.eos_hmeromhnia
                    ? { start: req.body.apo_hmeromhnia, end: req.body.eos_hmeromhnia }
                    : null
            );
            const result = await runPolicyPreviewApplyExecutionLocked({
                session: req.session,
                filters: req.body
            });

            return res.json({ success: true, ...result });
        } catch (error) {
            console.error('[runProdhlomenaOrariaPolicyPreviewApplyExecutionLocked] ❌', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                code: error.code || 'APPLY_EXECUTION_ERROR',
                message:
                    error.statusCode && error.statusCode < 500
                        ? error.message
                        : 'Σφάλμα κατά τον έλεγχο εκτέλεσης εφαρμογής εγκεκριμένων προτάσεων.'
            });
        }
    };

    static createProdhlomenaOrariaPolicyPreviewApproval = async (req, res) => {
        try {
            const requestedDecisionGrain = String(
                req.body?.group?.decision_grain || ''
            ).trim().toUpperCase();
            let authoritativeAtomicGroup = null;
            let authoritativeAtomicOverlap = null;
            if (requestedDecisionGrain === 'ATOMIC_LINKED_SET') {
                const requestedPeriodStart = asDateOnlyUtc(req.body?.apo_hmeromhnia);
                const requestedPeriodEnd = asDateOnlyUtc(req.body?.eos_hmeromhnia, true);
                const branchInput = String(req.body?.ypokatasthma || '').trim();
                const branch = branchInput ? branchInput.padStart(4, '0') : '';
                if (
                    Number.isNaN(requestedPeriodStart.getTime()) ||
                    Number.isNaN(requestedPeriodEnd.getTime()) ||
                    requestedPeriodStart > requestedPeriodEnd ||
                    !branch
                ) {
                    const error = new Error('Λείπει το έγκυρο πεδίο ατομικής προεπισκόπησης του διακομιστή.');
                    error.statusCode = 400;
                    throw error;
                }
                const fullPeriodFilter = {
                    team: req.session.userTeam,
                    company_kod: req.session.companyInUse,
                    ypokatasthma: branch
                };
                await applyEmploymentDepartureScopeToFilters({
                    filters: [fullPeriodFilter],
                    team: req.session.userTeam,
                    companyId: req.session.companyInUse,
                    ypokatasthma: branch
                });
                const atomicScenarioContext = await buildNoCardsDisplayContext({
                    team: req.session.userTeam,
                    companyId: req.session.companyInUse,
                    companyKodikos: req.session.companyKodikos,
                    etos: req.session.yearInUse,
                    periodStart: startOfWeekMondayUtc(requestedPeriodStart),
                    periodEnd: endOfWeekSundayUtc(requestedPeriodEnd)
                });
                const projection = await buildAtomicRepoTransferPolicyPreviewProjection({
                    sessionTeam: req.session.userTeam,
                    companyId: req.session.companyInUse,
                    fullPeriodFilter,
                    requestedPeriodStart,
                    requestedPeriodEnd,
                    authoritativeAsOfDate: req.session.appDate,
                    holidayByDateKey: atomicScenarioContext?.argiesByDateKey || new Map(),
                    holidayContextResolved: Boolean(
                        atomicScenarioContext?.argiesByDateKey instanceof Map
                    )
                });
                const requestedGroupId = String(req.body?.group?.group_id || '').trim();
                const requestedGroupKey = String(req.body?.group?.group_key || '').trim();
                const requestedRowIds = new Set(
                    (Array.isArray(req.body?.items) ? req.body.items : [])
                        .map((item) => String(item?.prodhlomena_oraria_id || '').trim())
                        .filter(Boolean)
                );
                authoritativeAtomicGroup = projection.groups.find((group) =>
                    group.group_id === requestedGroupId &&
                    group.group_key === requestedGroupKey &&
                    group.items.length === requestedRowIds.size &&
                    group.items.every((item) => requestedRowIds.has(
                        String(item.prodhlomena_oraria_id || '')
                    ))
                ) || null;
                authoritativeAtomicOverlap = authoritativeAtomicGroup
                    ? {
                          conflict: authoritativeAtomicGroup.atomic_reusable_diagnostics
                              .includes('ATOMIC_LINKED_SET_ROW_OVERLAP')
                      }
                    : null;
            }
            const approval = await createPolicyPreviewApprovalRecord({
                session: req.session,
                payload: req.body,
                authoritativeAtomicGroup,
                authoritativeAtomicOverlap
            });

            return res.status(201).json({
                success: true,
                approval_id: approval._id,
                reuse_scope: approval.reuse_scope,
                message:
                    approval.reuse_scope === 'FUTURE_IDENTICAL'
                        ? 'Η απόφαση καταγράφηκε και θα χρησιμοποιείται σε μελλοντικές ίδιες περιπτώσεις.'
                        : 'Η απόφαση καταγράφηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('[createProdhlomenaOrariaPolicyPreviewApproval] ❌', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                code: error.code || undefined,
                existing_approval: error.existingApproval || undefined,
                message:
                    error.statusCode && error.statusCode < 500
                        ? error.message
                        : 'Σφάλμα κατά την καταγραφή της απόφασης πολιτικής απασχολήσεων.'
            });
        }
    };

    static revokeProdhlomenaOrariaPolicyPreviewApproval = async (req, res) => {
        try {
            const approval = await revokePolicyPreviewApprovalRecord({
                session: req.session,
                approvalId: req.params.approvalId,
                reason: req.body?.reason
            });
            return res.json({ success: true, approval, message: 'Η επαναχρησιμοποιήσιμη πολιτική ανακλήθηκε.' });
        } catch (error) {
            console.error('[revokeProdhlomenaOrariaPolicyPreviewApproval] ❌', error);
            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode && error.statusCode < 500
                    ? error.message
                    : 'Σφάλμα κατά την ανάκληση της επαναχρησιμοποιήσιμης πολιτικής.'
            });
        }
    };

    static getWeeklyCanonicalDecisionCurrent = async (req, res) => {
        try {
            const context = await loadWeeklyCanonicalDecisionContext({
                session: req.session,
                ypokatasthma: req.query?.ypokatasthma,
                employee_kodikos: req.query?.employee_kodikos,
                week_start: req.query?.week_start
            });
            const indexReadiness = await getWeeklyCanonicalDecisionIndexState();
            return res.json(projectCurrentContext(context, indexReadiness));
        } catch (error) {
            console.error('[getWeeklyCanonicalDecisionCurrent]', error?.code || 'INTERNAL_ERROR');
            return res.status(error.statusCode || 500).json({
                success: false,
                code: error.code || undefined,
                message: error.statusCode && error.statusCode < 500
                    ? error.message : 'Δεν ήταν δυνατή η ανακατασκευή της εβδομαδιαίας απόφασης.'
            });
        }
    };

    static getEmploymentReviewPeriodControl = async (req, res) => {
        beginReviewReadDiagnostics(req, res);
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.query?.ypokatasthma);
            const [state, indexReadiness, latestCorrective] = await Promise.all([
                readPresentationPeriodControl(req, { scope }),
                getPeriodControlIndexState(),
                ApasxoliseisPeriodCorrectiveCaseModel.findOne({ ...scope }).sort({ opened_at: -1 })
                    .select('case_id status opened_at reason corrective_delta corrected_result_fingerprint').lean()
            ]);
            const [submittedDocument, lifecycleIndexReadiness, finalSubmissionIndexReadiness] = await Promise.all([
                resolveFinalWtoDailySubmittedDocument({ scope, periodControlResolver: async () => state }),
                getPeriodLifecycleIndexState(),
                getWtoDailySubmissionIndexState()
            ]);
            const finalSnapshot = state.stored_status === 'FINALIZED' && state.frozen_snapshot_id
                ? await ApasxoliseisPeriodFrozenSnapshotModel.findOne({ _id: state.frozen_snapshot_id,
                    ...scope, frozen_snapshot_fingerprint: state.frozen_snapshot_fingerprint })
                    .select('frozen_snapshot').lean() : null;
            const finalRows = finalSnapshot?.frozen_snapshot?.daily_results || [];
            let finalProjection = null;
            let finalProjectionError = null;
            let deferredBoundaryReadiness = { status: 'READY', unresolved_deferred_week_ids: [] };
            if (finalSnapshot?.frozen_snapshot) {
                try {
                    const boundaryContext = await loadWtoDailyDeferredBoundaryContext({ scope,
                        frozenSnapshot: finalSnapshot.frozen_snapshot, session: req.session });
                    const prepared = prepareFinalWtoDailyInput({ frozenSnapshot: finalSnapshot.frozen_snapshot,
                        ...boundaryContext, branch: scope.ypokatasthma, periodStart: scope.period_start,
                        periodEnd: scope.period_end });
                    finalProjection = prepared.projection; deferredBoundaryReadiness = prepared.readiness;
                } catch (error) {
                    finalProjectionError = { code: error.code, message: error.message };
                    if (error.code === 'WTODAILY_DEFERRED_BOUNDARY_RESOLUTION_REQUIRED') {
                        deferredBoundaryReadiness = { status: error.code,
                            pending: error.details?.pending || [],
                            unresolved_deferred_week_ids: error.details?.unresolved_deferred_week_ids || [] };
                    }
                }
            }
            if (!finalSnapshot?.frozen_snapshot && state.stored_status !== 'FINALIZED') {
                try { deferredBoundaryReadiness = await timeReviewRead(req, 'current_boundary', () => assertWtoDailyBoundaryReady({ scope, session: req.session },
                    options => readPresentationBoundaryContext(req, options))); }
                catch (error) {
                    finalProjectionError = { code: error.code, message: error.message };
                    deferredBoundaryReadiness = error.details || { status: error.code };
                }
            }
            const finalEmployeeCount = new Set((finalProjection?.employees || []).map((row) => row.f_afm)).size;
            const correctivePosting = latestCorrective?.status === 'CLOSED' ?
                await ApasxoliseisCorrectivePayrollPostingModel.find({ ...scope, case_id: latestCorrective.case_id })
                    .select('employee_kodikos typos_apodoxon corrective_aa_misthodosias gross_corrective_delta offset_applied withholding_amount payable_now carry_forward_created posting_status').lean() : [];
            return res.json({
                success: true,
                status: state.stored_status,
                effective_mode: state.effective_mode,
                deadline: state.deadline,
                past_deadline: state.past_deadline,
                locked_at: state.locked_at,
                locked_by_user_name: state.locked_by_user_name,
                locked_by_user_role: state.locked_by_user_role,
                finalized_at: state.finalized_at,
                finalized_by_user_name: state.finalized_by_user_name,
                submitted_at: submittedDocument.submittedAt || state.submitted_at,
                submission_protocol: submittedDocument.protocol || state.submission_protocol,
                submission_status: submittedDocument.found ? 'SUCCESS' : state.submission_status,
                submission_corrective: submittedDocument.corrective === true,
                submission_timeliness: submittedDocument.submissionTimeliness || state.submission_timeliness,
                corrective_case: latestCorrective ? { case_id: latestCorrective.case_id,
                    status: latestCorrective.status, opened_at: latestCorrective.opened_at,
                    reason: latestCorrective.reason, has_delta: Boolean(latestCorrective.corrective_delta),
                    payroll_postings: correctivePosting } : null,
                version: state.version,
                historical_reconstruction: {
                    status: state.historical_reconstruction_status,
                    version: state.historical_reconstruction_version,
                    pending_version: state.historical_reconstruction_pending_version,
                    started_at: state.historical_reconstruction_started_at,
                    completed_at: state.historical_reconstruction_completed_at,
                    started_by_user_name: state.historical_reconstruction_started_by_user_name,
                    started_by_user_role: state.historical_reconstruction_started_by_user_role,
                    reason: state.historical_reconstruction_reason,
                    dependency_window_start: state.historical_dependency_window_start,
                    dependency_window_end: state.historical_dependency_window_end,
                    dependency_status: state.dependency_status
                },
                calculation: {
                    successful_version: state.successful_calculation_version,
                    completed_at: state.last_successful_calculation_at,
                    authoritative_result: state.has_authoritative_calculation_result
                },
                allowed_actions: {
                    calculate: state.can_calculate,
                    record_decision: state.can_record_decision,
                    repo_transfer: state.can_repo_transfer,
                    manual_edit: state.can_manual_edit,
                    historical_reconstruct: state.can_historical_reconstruct,
                    historical_reassess: state.can_historical_reassess,
                    historical_calculate: state.can_historical_calculate,
                    lock_period: ['NORMAL', 'HISTORICAL_RECONSTRUCTED'].includes(state.effective_mode),
                    unlock_period: state.can_unlock_period,
                    finalize_period: state.can_finalize && lifecycleIndexReadiness.ready && deferredBoundaryReadiness.status === 'READY',
                    submit_final_wtodailya: !submittedDocument.found && canSubmitFinalWtoDaily({ state,
                        frozenSnapshot: finalSnapshot?.frozen_snapshot,
                        lifecycleIndexesReady: lifecycleIndexReadiness.ready,
                        submissionIndexesReady: finalSubmissionIndexReadiness.ready,
                        finalProjection, deferredBoundaryReadiness }),
                    open_corrective: state.can_corrective && lifecycleIndexReadiness.ready,
                    corrective: state.can_corrective,
                    post_corrective_payroll: latestCorrective?.status === 'CLOSED' &&
                        Boolean(latestCorrective.corrected_result_fingerprint) && lifecycleIndexReadiness.ready
                },
                final_submission_summary: {
                    branch: scope.ypokatasthma,
                    period_start: scope.period_start.toISOString().slice(0, 10),
                    period_end: scope.period_end.toISOString().slice(0, 10),
                    employees_count: finalEmployeeCount,
                    employee_days_count: finalProjection?.employees?.length || 0,
                    validation_error: finalProjectionError,
                    deferred_boundary_readiness: deferredBoundaryReadiness
                },
                index_readiness: indexReadiness,
                lifecycle_index_readiness: lifecycleIndexReadiness,
                final_submission_index_readiness: finalSubmissionIndexReadiness
            });
        } catch (error) {
            return res.status(error.statusCode || 500).json({ success: false, code: error.code,
                message: error.statusCode && error.statusCode < 500 ? error.message : 'Δεν ήταν δυνατή η ανάκτηση της κατάστασης περιόδου.' });
        }
    };

    static previewDeferredCrossPeriodRepoResolution = async (req, res) => {
        try {
            assertCriticalEmploymentDecisionRole(req.session);
            const scope = await activeEmploymentReviewPeriodScope(req, req.query?.ypokatasthma);
            // Match the transaction write gate before offering candidates or doing expensive reconstruction.
            await assertNormalPeriod({ scope });
            const assessed = await assessDeferredCrossPeriodRequirement({
                deferredWeekId: req.query?.deferred_week_id, session: req.session });
            if (assessed.requirement_status === REQUIREMENT_STATUS.NOT_REQUIRED) return res.json({
                success: true, requirement_status: REQUIREMENT_STATUS.NOT_REQUIRED,
                message: 'Η ολοκληρωμένη εβδομάδα δεν απαιτεί απόφαση μεταφοράς ρεπό.' });
            if (assessed.requirement_status === REQUIREMENT_STATUS.NO_VALID_REST_DAY) return res.json({
                success: true, requirement_status: REQUIREMENT_STATUS.NO_VALID_REST_DAY,
                message: 'Δεν βρέθηκε κατάλληλη ημέρα χωρίς εργασία στην άλλη περίοδο της εβδομάδας. Οι ημέρες με εργασία, επιβεβαιωμένη άδεια, ασθένεια ή κλειδωμένο χαρακτηρισμό δεν μπορούν να επιλεγούν. 1. Ελέγξτε τα ωράρια και τις κάρτες των ημερών χωρίς εργασία. 2. Ανοίξτε ξανά τις εκκρεμότητες. Δεν αποθηκεύτηκε καμία αλλαγή.' });
            if (assessed.requirement_status === REQUIREMENT_STATUS.ERGANI_CORRECTION_REQUIRED) return res.json({
                success: true, requirement_status: REQUIREMENT_STATUS.ERGANI_CORRECTION_REQUIRED,
                message: 'Η απολογιστική δήλωση έχει ήδη υποβληθεί. Η αλλαγή απαιτεί διορθωτική διαχείριση ΕΡΓΑΝΗ.' });
            const selection = { source_candidates: assessed.source_candidates,
                target_candidates: assessed.target_candidates,
                employee: { employee_kodikos: assessed.context.employee.kodikos,
                    employee_name: `${assessed.context.employee.eponymo || ''} ${assessed.context.employee.onoma || ''}`.trim() } };
            const previousRecords = await ApasxoliseisWeeklyRepoTransferDecisionModel.find({
                team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
                deferred_week_id: req.query?.deferred_week_id,
                resolution_kind: 'DEFERRED_CROSS_PERIOD_REPO_RESOLUTION', resolution_status: 'RESOLVED'
            }).sort({ resolution_revision: 1 }).lean();
            const previous = resolveEffectiveDeferredCrossPeriodDecision(previousRecords,
                req.query?.deferred_week_id);
            const sourceId = String(req.query?.source_row_id || assessed.source_candidates[0]?.prodhlomena_oraria_id || '');
            const targetId = String(req.query?.target_row_id || assessed.target_candidates[0]?.prodhlomena_oraria_id || '');
            if (!req.query?.source_row_id || !req.query?.target_row_id) return res.json({ success: true,
                requirement_status: REQUIREMENT_STATUS.REQUIRED, selection_required: true,
                ...selection });
            const authoritativeInput = await reconstructAuthoritativeDeferredCrossPeriod({
                command: { deferred_week_id: req.query?.deferred_week_id, source_row_id: sourceId,
                    target_row_id: targetId }, session: req.session, assessedContext: assessed,
                resolutionPeriod: { period_start: dateKeyUtc(scope.period_start), period_end: dateKeyUtc(scope.period_end) }
            });
            authoritativeInput.resolution_reason = String(req.query?.resolution_reason || '').trim() ||
                'Ρητή απόφαση HR για το πραγματικό ρεπό οριακής εβδομάδας';
            const preview = buildPreview({ authoritativeInput, session: req.session });
            return res.json({ success: true, ...selection, preview, current_decision: previous ? {
                decision_id: String(previous._id), resolution_fingerprint: previous.resolution_fingerprint,
                resolution_revision: Number(previous.resolution_revision || 1) } : null,
                message: 'Η προεπισκόπηση δεν μεταβάλλει την οριστικοποιημένη μισθοδοσία.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Η προεπισκόπηση επίλυσης απέτυχε.' }); }
    };

    static resolveDeferredCrossPeriodRepoResolution = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            // Match the transaction write gate before offering candidates or doing expensive reconstruction.
            await assertNormalPeriod({ scope });
            const deferred = require('../../services/ergazomenoi/deferredCrossPeriodRepoAuthoritativeService')
                .parseDeferredWeekId(req.body?.deferred_week_id);
            if (deferred.team !== String(scope.team) || deferred.company_kod !== String(scope.company_kod) ||
                deferred.ypokatasthma !== scope.ypokatasthma) throw Object.assign(new Error(
                'Η επιλογή ρεπό σταμάτησε επειδή η εβδομάδα ανήκει σε διαφορετική εταιρεία ή παράρτημα από την επιλεγμένη περίοδο. Δεν αποθηκεύτηκε νέα αλλαγή.\n1. Επιλέξτε την εταιρεία και το παράρτημα της εβδομάδας.\n2. Ανανεώστε την προεπισκόπηση και επιβεβαιώστε ξανά.\nΚωδικός αναφοράς: DEFERRED_RESOLUTION_EMPLOYEE_SCOPE_MISMATCH.'),
                { code: 'DEFERRED_RESOLUTION_EMPLOYEE_SCOPE_MISMATCH', statusCode: 403 });
            const storeFor = (dbSession = null) => ({
                findByRequest: (requestId) => ApasxoliseisWeeklyRepoTransferDecisionModel.findOne({
                    team: scope.team, company_kod: scope.company_kod, request_id: requestId }).session(dbSession).lean(),
                findByDeferredWeek: (deferredWeekId) => ApasxoliseisWeeklyRepoTransferDecisionModel.find({
                    team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
                    deferred_week_id: deferredWeekId, resolution_kind: 'DEFERRED_CROSS_PERIOD_REPO_RESOLUTION',
                    resolution_status: 'RESOLVED' }).sort({ resolution_revision: 1 }).session(dbSession).lean(),
                create: async (record) => {
                    await fenceEmployeeHistoryReferences({ collectionName: 'Apasxoliseis_Weekly_Repo_Transfer_Decisions',
                        documents: [record], session: dbSession });
                    const [created] = await ApasxoliseisWeeklyRepoTransferDecisionModel.create([record], { session: dbSession });
                    return created;
                }
            });
            const result = await resolveDeferredCrossPeriodRepo({ body: req.body, session: req.session,
                decisionStore: storeFor(), transactionRunner: async work => {
                    const dbSession = await mongoose.startSession();
                    try { let result; await dbSession.withTransaction(async () => {
                        await fencePeriodForWrite({ scope, session: dbSession });
                        result = await work({ dbSession, decisionStore: storeFor(dbSession) });
                    }); return result; } finally { await dbSession.endSession(); }
                }, indexGuard: assertDeferredCrossPeriodResolutionIndexReady,
                reconstruct: ({ command, session, dbSession }) => reconstructAuthoritativeDeferredCrossPeriod({
                    command, session, dbSession, resolutionPeriod: { period_start: dateKeyUtc(scope.period_start),
                        period_end: dateKeyUtc(scope.period_end) } }) });
            return res.status(result.idempotent ? 200 : 201).json({ success: true,
                idempotent: result.idempotent, deferred_week_id: result.decision.deferred_week_id,
                resolution_status: 'RESOLVED', message: result.idempotent ?
                    'Η ίδια απόφαση είχε ήδη καταγραφεί.' : 'Η απόφαση HR καταγράφηκε χωρίς μεταβολή μισθοδοτικών δεδομένων.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Η επίλυση οριακής εβδομάδας απέτυχε.' }); }
    };

    static authorizeEmploymentReviewHistoricalReconstruction = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const result = await authorizeHistoricalReconstruction({ session: req.session, scope,
                reason: req.body?.reason, requestId: req.body?.request_id,
                confirmation: req.body?.confirmation === true });
            return res.status(result.idempotent ? 200 : 201).json({ success: true,
                idempotent: result.idempotent,
                historical_reconstruction_version: result.record.historical_reconstruction_pending_version,
                request_id: result.record.last_historical_reconstruction_request_id,
                message: 'Η ιστορική ανακατασκευή εξουσιοδοτήθηκε και μπορεί να εκτελεστεί.' });
        } catch (error) {
            return res.status(error.statusCode || 500).json({ success: false, code: error.code,
                message: error.statusCode ? error.message : 'Η εξουσιοδότηση ιστορικής ανακατασκευής απέτυχε.' });
        }
    };

    static finalizeEmploymentReviewPeriod = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const snapshotInput = await loadEmploymentPeriodFrozenSnapshotInput(req, scope);
            await assertWtoDailyBoundaryReady({ scope, session: req.session,
                frozenSnapshot: { scope, daily_results: snapshotInput.dailyResults, employees: snapshotInput.employees } });
            const result = await finalizeEmploymentPeriod({ session: req.session, scope,
                reason: req.body?.reason, requestId: req.body?.request_id, snapshotInput,
                loadFreshSnapshotInput: ({ session }) => loadEmploymentPeriodFrozenSnapshotInput(req, scope, session),
                claimSnapshotInputs: (input, session) => claimEmploymentPeriodFrozenSnapshotInputs(input, session),
                indexGuard: assertPeriodLifecycleIndexesReady });
            return res.status(result.idempotent ? 200 : 201).json({ success: true,
                idempotent: result.idempotent, status: 'FINALIZED',
                message: 'Η περίοδος οριστικοποιήθηκε και το ιστορικό αποτέλεσμα πάγωσε.',
                frozen_snapshot_fingerprint: result.snapshot.frozen_snapshot_fingerprint });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Η οριστικοποίηση περιόδου απέτυχε.' }); }
    };

    static previewWtoDailySubmissionRevision = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const preview = await previewSubmissionRevision({ scope, session: req.session, command: req.body });
            return res.json({ success: true, preview });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false, code: error.code,
            message: error.statusCode ? error.message : 'Δεν επιβεβαιώθηκε η δημιουργία προεπισκόπησης. 1. Ελέγξτε την επιλεγμένη περίοδο. 2. Ζητήστε τεχνικό έλεγχο πριν επαναλάβετε. Δεν αποθηκεύτηκε διορθωτική έκδοση και δεν στάλθηκε υποβολή στο ΕΡΓΑΝΗ. Κωδικός αναφοράς: WTODAILY_REVISION_PREVIEW_FAILED.' }); }
    };

    static createWtoDailySubmissionRevision = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const result = await createSubmissionRevision({ scope, session: req.session, command: req.body });
            return res.status(result.idempotent ? 200 : 201).json({ success: true, ...result,
                message: 'Η διορθωτική έκδοση αποθηκεύτηκε χωριστά από το αρχικό αποτέλεσμα. Δεν στάλθηκε υποβολή στο ΕΡΓΑΝΗ.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false, code: error.code,
            message: error.statusCode ? error.message : 'Δεν επιβεβαιώθηκε η αποθήκευση διορθωτικής έκδοσης. 1. Ζητήστε έλεγχο της καταχώρισης πριν επαναλάβετε. 2. Επαναλάβετε μόνο αφού ο υπεύθυνος επιβεβαιώσει την κατάσταση της διορθωτικής έκδοσης. Η κατάσταση αποθήκευσης χρειάζεται επιβεβαίωση. Δεν στάλθηκε υποβολή στο ΕΡΓΑΝΗ. Κωδικός αναφοράς: WTODAILY_REVISION_SAVE_UNCONFIRMED.' }); }
    };

    static currentWtoDailySubmissionRevision = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const result = await currentApprovedRevision({ scope, session: req.session,
                releaseEnabled: process.env.ALLOW_WTODAILY_REVISION_SUBMIT === 'true' });
            return res.json({ success: true, ...result });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false, code: error.code,
            message: 'Δεν επιβεβαιώθηκε η εγκεκριμένη διορθωτική έκδοση. 1. Ελέγξτε την επιλεγμένη περίοδο και εταιρεία. 2. Ζητήστε τεχνικό έλεγχο αν το πρόβλημα παραμένει. Δεν αποθηκεύτηκε αλλαγή και δεν στάλθηκε υποβολή. Κωδικός αναφοράς: ' + (error.code || 'WTODAILY_REVISION_READ_FAILED') + '.' }); }
    };

    static submitWtoDailySubmissionRevision = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            let context;
            const result = await submitApprovedRevision({ scope, session: req.session, command: req.body,
                releaseEnabled: process.env.ALLOW_WTODAILY_REVISION_SUBMIT === 'true',
                preflight: async ({ revision, document }) => {
                    await assertPreviousAttemptResolved({ scope });
                    assertRestSubmitAllowed();
                    await assertWtoDailySubmissionIndexesReady();
                    const [state, readiness] = await Promise.all([getPeriodControl({ scope }), getPeriodLifecycleIndexState()]);
                    if (!readiness.ready || state.stored_status !== 'FINALIZED' || state.past_deadline) {
                        throw Object.assign(new Error('Η περίοδος δεν επιτρέπει ασφαλή εμπρόθεσμη υποβολή.'), { code: 'WTODAILY_REVISION_PERIOD_NOT_READY', statusCode: 409 });
                    }
                    const snapshot = JSON.parse(JSON.stringify(document.frozen_snapshot));
                    for (const correction of revision.corrections) {
                        const row = snapshot.daily_results.find(item => String(item._id) === correction.row_id);
                        Object.assign(row, correction.after);
                    }
                    const boundary = await loadWtoDailyDeferredBoundaryContext({ scope, frozenSnapshot: snapshot, session: req.session });
                    const prepared = prepareFinalWtoDailyInput({ frozenSnapshot: snapshot, ...boundary,
                        branch: scope.ypokatasthma, periodStart: scope.period_start, periodEnd: scope.period_end });
                    assertWtoDailyControlPayloadParity(prepared.canonicalRows, revision.payload);
                    const fingerprint = buildWtoDailyPayloadFingerprint({ team: scope.team, company: scope.company_kod,
                        branch: scope.ypokatasthma, periodStart: scope.period_start, periodEnd: scope.period_end, payload: revision.payload });
                    const accepted = await ErgazomenoiErganhModel.findOne({ team: scope.team, companykod_object: scope.company_kod,
                        ypokatasthma_kodikos: scope.ypokatasthma, employment_period_start: scope.period_start,
                        employment_period_end: scope.period_end, submission_code: 'WTODailyA', submission_status: 'SUCCESS',
                        is_final: true, document_status: 'ACTIVE' }).lean();
                    if (accepted) throw Object.assign(new Error('Υπάρχει ήδη αποδεκτή υποβολή για την περίοδο.'), { code: 'WTODAILY_REVISION_PREVIOUS_SUCCESS', statusCode: 409 });
                    const [company, branch, password] = await Promise.all([
                        CompaniesModel.findOne({ _id: scope.company_kod, team: scope.team }).lean(),
                        YpokatasthmataModel.findOne({ companykod_object: scope.company_kod, team: scope.team, kodikos: scope.ypokatasthma }).lean(),
                        PasswordsModel.findOne({ team: scope.team, companykod_object: scope.company_kod, kodikos: '0002' }).lean()
                    ]);
                    if (!company || !branch || !password?.username || !password?.password) {
                        throw Object.assign(new Error('Λείπουν τα απαιτούμενα στοιχεία της εταιρείας για την αποστολή.'), { code: 'WTODAILY_SUBMISSION_CONTEXT_MISSING', statusCode: 409 });
                    }
                    context = { company, branch, password, fingerprint };
                },
                send: payload => uploadJsonDocumentToErgani({ submissionCode: 'WTODailyA', payload,
                    creds: { username: context.password.username, password: context.password.password,
                        userType: process.env.ERGANI_USERTYPE || '01' }, fetchSubmittedPdf: false }),
                recordSuccess: async ({ revision, result: restResult, dbSession, requestId }) => {
                    const identity = resolveWtoDailyRestIdentity(restResult, process.env.ERGANI_ENV);
                    const submittedAt = parseErganiSubmitDate(restResult.submitDate);
                    if (!submittedAt) throw new Error('Invalid submission date');
                    const [record] = await ErgazomenoiErganhModel.create([{ team: scope.team,
                        companykod_object: scope.company_kod, companykod: context.company.kod || context.company.kodikos || '',
                        ypokatasthma_object: context.branch._id, ypokatasthma_kodikos: scope.ypokatasthma,
                        ...identity, upload_method: 'REST', process_description: 'Διορθωτική έκδοση Απολογιστικού Πίνακα Ωραρίων',
                        submission_description: restResult.submission?.description || '', submission_status: 'SUCCESS',
                        is_temporary: false, is_final: true, document_status: 'ACTIVE', protocol: restResult.protocol,
                        submit_date_text: restResult.submitDate, submit_date: submittedAt, erganh_submission_id: String(restResult.id),
                        employment_period_start: scope.period_start, employment_period_end: scope.period_end,
                        submission_year: submittedAt.getFullYear(), submission_month: submittedAt.getMonth() + 1, submission_day: submittedAt.getDate(),
                        request_payload: revision.payload, payload_fingerprint: context.fingerprint, request_id: requestId,
                        erganh_raw_response: restResult.raw || null, pdf_deferred: true,
                        created_by_user: req.session.userId, created_by_username: req.session.userName || req.session.username || '',
                        actor_role: req.session.userRole }], { session: dbSession });
                    return record;
                } });
            return res.status(result.success ? 200 : 409).json({ ...result,
                message: result.success ? 'Η διορθωτική έκδοση έγινε δεκτή και καταγράφηκε το πρωτόκολλο υποβολής. Το αρχικό στιγμιότυπο παραμένει αμετάβλητο.' :
                    result.transmission?.status === 'REJECTED' ?
                    'Το ΕΡΓΑΝΗ απέρριψε τη διορθωτική υποβολή: ' + String(result.transmission.result?.error || 'Δεν δόθηκε αιτιολογία.').replace(/\b\d{9}\b/g, '[απόκρυψη ΑΦΜ]') +
                    ' 1. Ελέγξτε την αιτία απόρριψης. 2. Επιβεβαιώστε στο ΕΡΓΑΝΗ ότι δεν υπάρχει επιτυχής υποβολή πριν εγκρίνετε χωριστά νέα απόπειρα. Η απόρριψη αποθηκεύτηκε. Η εγκεκριμένη έκδοση και το αρχικό αποτέλεσμα δεν άλλαξαν. Κωδικός αναφοράς: WTODAILY_REVISION_REJECTED.' :
                    'Η αποστολή δεν επιβεβαιώθηκε ως επιτυχής. 1. Ελέγξτε την απόπειρα στο ΕΡΓΑΝΗ. 2. Ζητήστε συμφωνία της καταγραφής πριν από οποιαδήποτε νέα ενέργεια. Η απόπειρα αποθηκεύτηκε και δεν θα επαναληφθεί αυτόματα. Κωδικός αναφοράς: WTODAILY_REVISION_RECONCILIATION_REQUIRED.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false, code: error.code,
            message: error.statusCode ? error.message + ' 1. Ελέγξτε την κατάσταση της περιόδου και της προηγούμενης απόπειρας. 2. Ζητήστε έλεγχο πριν επαναλάβετε. Δεν επιβεβαιώνεται αποστολή από αυτή την ενέργεια.' :
                'Δεν επιβεβαιώθηκε η αποστολή της διορθωτικής έκδοσης. 1. Ελέγξτε πρώτα την καταγεγραμμένη απόπειρα. 2. Ζητήστε τεχνική συμφωνία πριν επαναλάβετε. Η κατάσταση αποθήκευσης χρειάζεται επιβεβαίωση. Κωδικός αναφοράς: WTODAILY_REVISION_SUBMISSION_UNCONFIRMED.' }); }
    };

    static submitFinalWTODayilyA = async (req, res) => {
        let externalSuccess = null;
        let pendingAttempt = null;
        let attemptedPayload = null;
        try {
            const body = req.body || {};
            if (body.revision_id !== undefined || body.submission_revision_id !== undefined) {
                const error = new Error('Η αποστολή διορθωτικής έκδοσης δεν έχει ενεργοποιηθεί. ' +
                    '1. Επιβεβαιώστε την κατάσταση της προηγούμενης απόπειρας στο ΕΡΓΑΝΗ και τον χειρισμό των εφαπτόμενων διαστημάτων. ' +
                    '2. Ελέγξτε ολόκληρη την προεπισκόπηση και δώστε χωριστή ρητή εντολή για την αποστολή όταν διατεθεί ασφαλής διαδικασία. ' +
                    'Δεν αποθηκεύτηκε καμία αλλαγή και δεν στάλθηκε υποβολή στο ΕΡΓΑΝΗ. Κωδικός αναφοράς: WTODAILY_REVISION_SUBMISSION_DISABLED.');
                error.code = 'WTODAILY_REVISION_SUBMISSION_DISABLED'; error.statusCode = 409; throw error;
            }
            if (body.WTOS !== undefined || body.employees !== undefined || body.payload !== undefined ||
                body.protocol !== undefined || body.f_rel_protocol !== undefined || body.f_rel_date !== undefined) {
                const error = new Error('Το αίτημα περιέχει μη επιτρεπτά authoritative πεδία.');
                error.code = 'FORGED_WTODAILY_PAYLOAD'; error.statusCode = 400; throw error;
            }
            const reason = String(body.reason || '').trim();
            const requestId = String(body.request_id || '').trim();
            if (!reason || !requestId) {
                const error = new Error('Απαιτούνται αιτιολογία και αναγνωριστικό αιτήματος.');
                error.code = 'INVALID_WTODAILY_COMMAND'; error.statusCode = 400; throw error;
            }
            const scope = await activeEmploymentReviewPeriodScope(req, body.ypokatasthma);
            await assertWtoDailySubmissionIndexesReady();
            const [state, readiness] = await Promise.all([
                getPeriodControl({ scope }), getPeriodLifecycleIndexState()
            ]);
            if (!readiness.ready) {
                const error = new Error('Οι απαιτούμενες ασφαλείς υπηρεσίες/indexes δεν είναι διαθέσιμες.');
                error.code = 'PERIOD_LIFECYCLE_INDEXES_NOT_READY'; error.statusCode = 503; throw error;
            }
            if (state.stored_status !== 'FINALIZED') {
                const error = new Error('Η τελική WTODailyA υποβολή απαιτεί οριστικοποιημένη περίοδο.');
                error.code = 'WTODAILY_PERIOD_NOT_FINALIZED'; error.statusCode = 409; throw error;
            }
            const submittedDocument = await resolveFinalWtoDailySubmittedDocument({ scope,
                periodControlResolver: async () => state });
            if (submittedDocument.found) throw Object.assign(new Error(
                `Η περίοδος έχει ήδη υποβληθεί στο ΕΡΓΑΝΗ με πρωτόκολλο ${submittedDocument.protocol}. ` +
                '1. Ανοίξτε την Εκτύπωση Οριστικού Απολογιστικού Πίνακα. 2. Ελέγξτε το επίσημο αποδεικτικό. Δεν αποθηκεύτηκε αλλαγή και δεν έγινε νέα υποβολή. Κωδικός αναφοράς: WTODAILY_PERIOD_ALREADY_SUBMITTED.'),
                { code: 'WTODAILY_PERIOD_ALREADY_SUBMITTED', statusCode: 409 });
            if (await WtoDailySubmissionRevisionModel.exists({ ...scope, baseline_snapshot_id: state.frozen_snapshot_id })) {
                throw Object.assign(new Error('Υπάρχει εγκεκριμένη διορθωτική έκδοση. 1. Ανοίξτε τη Διορθωτική έκδοση απολογιστικών διαστημάτων στις Ενέργειες περιόδου. 2. Ελέγξτε και εγκρίνετε χωριστά την αποστολή της. Δεν αποθηκεύτηκε αλλαγή και δεν στάλθηκε το αρχικό αποτέλεσμα. Κωδικός αναφοράς: WTODAILY_APPROVED_REVISION_REQUIRED.'), { code: 'WTODAILY_APPROVED_REVISION_REQUIRED', statusCode: 409 });
            }
            if (state.past_deadline) {
                const error = new Error('Η προθεσμία τελικής WTODailyA υποβολής έχει παρέλθει.');
                error.code = 'WTODAILY_DEADLINE_PASSED'; error.statusCode = 409; throw error;
            }
            const frozen = await ApasxoliseisPeriodFrozenSnapshotModel.findOne({
                _id: state.frozen_snapshot_id, ...scope,
                frozen_snapshot_fingerprint: state.frozen_snapshot_fingerprint
            }).lean();
            if (!frozen?.frozen_snapshot) {
                const error = new Error('Δεν υπάρχει έγκυρο frozen snapshot για την περίοδο.');
                error.code = 'WTODAILY_FROZEN_SNAPSHOT_REQUIRED'; error.statusCode = 409; throw error;
            }
            assertWtoDailyFrozenSnapshotVersion(frozen.frozen_snapshot);
            const boundaryContext = await loadWtoDailyDeferredBoundaryContext({ scope,
                frozenSnapshot: frozen.frozen_snapshot, session: req.session });
            const { projection } = prepareFinalWtoDailyInput({ frozenSnapshot: frozen.frozen_snapshot,
                ...boundaryContext, branch: scope.ypokatasthma, periodStart: scope.period_start,
                periodEnd: scope.period_end, comments: reason });
            const payload = buildWTODayilyAPayload(projection);
            const fingerprint = buildWtoDailyPayloadFingerprint({ team: scope.team,
                company: scope.company_kod, branch: scope.ypokatasthma,
                periodStart: scope.period_start, periodEnd: scope.period_end, payload });
            const requestRecord = await ErgazomenoiErganhModel.findOne({ team: scope.team,
                companykod_object: scope.company_kod, request_id: requestId,
                submission_code: 'WTODailyA' }).lean();
            if (requestRecord && requestRecord.payload_fingerprint !== fingerprint) {
                const error = new Error('Το request_id έχει χρησιμοποιηθεί για διαφορετικό authoritative payload.');
                error.code = 'WTODAILY_REQUEST_ID_CONFLICT'; error.statusCode = 409; throw error;
            }
            const existing = requestRecord || await ErgazomenoiErganhModel.findOne({ team: scope.team,
                companykod_object: scope.company_kod, ypokatasthma_kodikos: scope.ypokatasthma,
                employment_period_start: scope.period_start, employment_period_end: scope.period_end,
                submission_code: 'WTODailyA', payload_fingerprint: fingerprint,
                submission_status: 'SUCCESS', is_final: true, document_status: 'ACTIVE' }).lean();
            if (existing && existing.submission_status !== 'SUCCESS') {
                throw Object.assign(new Error('Η προηγούμενη απόπειρα δεν έχει καταγραφεί ως επιτυχής. 1. Ελέγξτε την κατάστασή της. 2. Χρησιμοποιήστε τη διορθωτική προεπισκόπηση μόνο μετά από επιβεβαιωμένη απόρριψη. Δεν έγινε νέα αποθήκευση ή αποστολή. Κωδικός αναφοράς: WTODAILY_PREVIOUS_ATTEMPT_REQUIRED.'), { code: 'WTODAILY_PREVIOUS_ATTEMPT_REQUIRED', statusCode: 409 });
            }
            if (existing) {
                const existingPdfSaved = Boolean(
                    existing.pdf_s3_key || existing.pdf_relative_path || existing.pdf_s3_url
                );
                return res.json({ success: true, idempotent: true,
                    submissionCode: 'WTODailyA', protocol: existing.protocol,
                    submitDate: existing.submit_date_text, erganhSubmissionId: existing.erganh_submission_id,
                    erganhLogId: existing._id,
                    pdfFilename: buildSubmittedErganiPdfDisplayFilename(existing),
                    pdfSaved: existingPdfSaved,
                    pdfUrl: existingPdfSaved ? getErganiPdfRoute(existing._id) : '',
                    pdfDeferred: !existingPdfSaved && existing.pdf_deferred === true });
            }
            const [company, branch, password] = await Promise.all([
                CompaniesModel.findOne({ _id: scope.company_kod, team: scope.team }).lean(),
                YpokatasthmataModel.findOne({ companykod_object: scope.company_kod, team: scope.team,
                    kodikos: scope.ypokatasthma }).lean(),
                PasswordsModel.findOne({ team: scope.team, companykod_object: scope.company_kod, kodikos: '0002' }).lean()
            ]);
            if (!company || !branch || !password?.username || !password?.password) {
                const error = new Error('Λείπουν authoritative στοιχεία εταιρείας, παραρτήματος ή credentials ΕΡΓΑΝΗ.');
                error.code = 'WTODAILY_SUBMISSION_CONTEXT_MISSING'; error.statusCode = 409; throw error;
            }
            await assertPreviousAttemptResolved({ scope });
            pendingAttempt = await ErgazomenoiErganhModel.create({ team: scope.team, companykod_object: scope.company_kod,
                companykod: company.kod || company.kodikos || '', ypokatasthma_object: branch._id,
                ypokatasthma_kodikos: scope.ypokatasthma, submission_code: 'WTODailyA', upload_method: 'REST',
                environment: process.env.ERGANI_ENV || 'trial', submission_status: 'FAILED', is_final: true,
                employment_period_start: scope.period_start, employment_period_end: scope.period_end,
                request_payload: payload, payload_fingerprint: fingerprint, request_id: requestId,
                reconciliation_required: true, error_message: 'Η απόπειρα αναμένει επιβεβαίωση αποτελέσματος.',
                created_by_user: req.session.userId, actor_role: req.session.userRole });
            attemptedPayload = payload;
            const restResult = await uploadJsonDocumentToErgani({ submissionCode: 'WTODailyA', payload,
                creds: { username: password.username, password: password.password,
                    userType: process.env.ERGANI_USERTYPE || '01' }, fetchSubmittedPdf: true });
            if (!restResult?.success) {
                const rejected = restResult?.outcome === 'REJECTED';
                const failureMessage = [password.username, password.password].filter(Boolean).reduce(
                    (message, secret) => message.split(String(secret)).join('[αποκρύφτηκε]'),
                    String(restResult?.error || 'Η υποβολή WTODailyA δεν επιβεβαιώθηκε.'))
                    .replace(/Bearer\s+\S+/gi, 'Bearer [αποκρύφτηκε]')
                    .replace(/((?:access[_-]?token|refresh[_-]?token|password|authorization)["']?\s*[:=]\s*["']?)[^\s,}"']+/gi, '$1[αποκρύφτηκε]');
                await ErgazomenoiErganhModel.updateOne({ _id: pendingAttempt._id }, { $set: {
                    reconciliation_required: !rejected, error_message: failureMessage } });
                return res.status(502).json({ success: false, code: 'WTODAILY_REST_SUBMISSION_FAILED',
                    submission_outcome: rejected ? 'REJECTED' : 'UNKNOWN', source_submission_id: String(pendingAttempt._id),
                    rejected_payload: payload, message: failureMessage });
            }
            const resolvedIdentity = resolveWtoDailyRestIdentity(restResult, process.env.ERGANI_ENV);
            externalSuccess = { protocol: restResult.protocol, id: restResult.id, submitDate: restResult.submitDate };
            let pdfStorage = { pdfSaved: false, pdfS3Key: null, pdfS3Url: null, pdfRelativePath: null,
                pdfFilename: null, pdfContentType: null, pdfSizeBytes: 0,
                pdfSaveError: restResult?.submittedPdf?.error || null };
            const pdfBuffer = restResult?.submittedPdf?.buffer;
            if (Buffer.isBuffer(pdfBuffer) && pdfBuffer.subarray(0, 5).toString() === '%PDF-') {
                pdfStorage = await saveSubmittedErganiPdfToS3({ pdfBuffer, contentType: 'application/pdf',
                    ergazomenos: { team: scope.team }, companyData: company, restResult,
                    submissionFolder: 'WTODailyA', submissionContext: {
                        submission_code: 'WTODailyA', team: scope.team,
                        ypokatasthma_kodikos: scope.ypokatasthma,
                        employment_period_start: scope.period_start,
                        employment_period_end: scope.period_end
                    } });
            }
            const submittedAt = parseErganiSubmitDate(restResult.submitDate);
            if (!submittedAt || !restResult.protocol || !restResult.id) {
                const error = new Error('Το REST success δεν περιέχει authoritative protocol/id/submitDate.');
                error.code = 'WTODAILY_REST_RESULT_INCOMPLETE'; error.statusCode = 502; throw error;
            }
            const record = await ErgazomenoiErganhModel.findOneAndUpdate({ _id: pendingAttempt._id }, { $set: { reconciliation_required: false, team: scope.team,
                companykod_object: scope.company_kod, companykod: company.kod || company.kodikos || '',
                ypokatasthma_object: branch._id, ypokatasthma_kodikos: scope.ypokatasthma,
                submission_code: resolvedIdentity.submission_code,
                submission_id: resolvedIdentity.submission_id,
                submission_description: restResult.submission?.description || '',
                process_description: 'Απολογιστικός Πίνακας Ωραρίων', upload_method: 'REST',
                environment: resolvedIdentity.environment,
                submission_status: 'SUCCESS',
                is_temporary: false, is_final: true, document_status: 'ACTIVE',
                protocol: restResult.protocol, submit_date_text: restResult.submitDate,
                submit_date: submittedAt, erganh_submission_id: String(restResult.id),
                employment_period_start: scope.period_start, employment_period_end: scope.period_end,
                submission_year: submittedAt.getFullYear(), submission_month: submittedAt.getMonth() + 1,
                submission_day: submittedAt.getDate(), request_payload: payload,
                payload_fingerprint: fingerprint, request_id: requestId,
                erganh_raw_response: restResult.raw || null, error_message: pdfStorage.pdfSaveError,
                pdf_s3_key: pdfStorage.pdfS3Key, pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath, pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType, pdf_size_bytes: pdfStorage.pdfSizeBytes,
                pdf_deferred: !pdfStorage.pdfSaved, created_by_user: req.session.userId,
                created_by_username: req.session.userName || req.session.username || '', actor_role: req.session.userRole } }, { new: true });
            if (!record) throw new Error('Missing submission record');
            await linkEmploymentPeriodSubmission({ session: req.session, scope, reason,
                submissionId: record._id, submissionModel: ErgazomenoiErganhModel });
            return res.status(201).json({ success: true, idempotent: false,
                submissionCode: 'WTODailyA', protocol: restResult.protocol,
                submitDate: restResult.submitDate, erganhSubmissionId: restResult.id,
                erganhLogId: record._id, pdfSaved: pdfStorage.pdfSaved,
                pdfFilename: pdfStorage.pdfFilename || '',
                pdfUrl: pdfStorage.pdfSaved ? getErganiPdfRoute(record._id) : '',
                pdfDeferred: !pdfStorage.pdfSaved });
        } catch (error) {
            console.error('[submitFinalWTODayilyA]', error.code || error.message);
            if (externalSuccess) return res.status(503).json({ success: false,
                code: 'WTODAILY_RECONCILIATION_REQUIRED', reconciliation_required: true,
                protocol: externalSuccess.protocol, erganhSubmissionId: externalSuccess.id,
                submitDate: externalSuccess.submitDate,
                message: 'Η υποβολή έγινε δεκτή από το ΕΡΓΑΝΗ, αλλά η τοπική καταγραφή/σύνδεση απέτυχε. Απαιτείται συμφωνία χωρίς αυτόματη επανυποβολή.' });
            if (pendingAttempt) return res.status(503).json({ success: false, submission_outcome: 'UNKNOWN',
                code: 'WTODAILY_PREVIOUS_ATTEMPT_UNKNOWN', source_submission_id: String(pendingAttempt._id),
                rejected_payload: attemptedPayload,
                message: 'Η προηγούμενη αποστολή δεν επιβεβαιώθηκε. 1. Ελέγξτε την κατάσταση στο ΕΡΓΑΝΗ. 2. Ζητήστε συμφωνία της καταγραφής πριν από νέα αποστολή. Η απόπειρα αποθηκεύτηκε και δεν θα επαναληφθεί αυτόματα. Κωδικός αναφοράς: WTODAILY_PREVIOUS_ATTEMPT_UNKNOWN.' });
            return res.status(error.statusCode || 500).json({ success: false,
                code: error.code, message: error.statusCode && error.statusCode < 500 ? error.message :
                    'Η τελική υποβολή WTODailyA δεν ολοκληρώθηκε.' });
        }
    };

    static linkEmploymentReviewPeriodSubmission = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const updated = await linkEmploymentPeriodSubmission({ session: req.session, scope,
                reason: req.body?.reason, submissionId: req.body?.submission_reference,
                submissionModel: ErgazomenoiErganhModel });
            return res.status(201).json({ success: true, submitted_at: updated.submitted_at,
                submission_protocol: updated.submission_protocol,
                submission_status: updated.submission_status,
                submission_timeliness: updated.submission_timeliness,
                message: 'Η υποβολή συνδέθηκε με την οριστικοποιημένη περίοδο.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Η σύνδεση υποβολής απέτυχε.' }); }
    };

    static openEmploymentReviewCorrectiveCase = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const corrective = await openCorrectiveCase({ session: req.session, scope,
                reason: req.body?.reason, caseId: req.body?.case_id,
                indexGuard: assertPeriodLifecycleIndexesReady });
            return res.status(201).json({ success: true, case_id: corrective.case_id,
                status: corrective.status, message: 'Η διορθωτική μισθοδοσία άνοιξε.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Το άνοιγμα διορθωτικής μισθοδοσίας απέτυχε.' }); }
    };

    static calculateEmploymentReviewCorrectiveCase = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const corrections = normalizeCorrectionCommands(req.body);
            const result = await saveCorrectiveResult({ session: req.session, scope,
                caseId: req.body?.case_id, reason: req.body?.reason,
                requestId: req.body?.request_id, corrections,
                runAuthoritativeWeek: runFrozenAuthoritativeEmploymentWeek,
                requiresNewSubmission: req.body?.requires_new_submission === true });
            const record = result.record;
            return res.status(result.idempotent ? 200 : 201).json({ success: true,
                idempotent: result.idempotent, case_id: record.case_id,
                status: record.status, result_version: record.result_version,
                requires_new_submission: record.requires_new_submission,
                can_submit_correction: record.can_submit_correction,
                message: 'Ο διορθωτικός υπολογισμός ολοκληρώθηκε από τα ιστορικά στοιχεία.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Ο διορθωτικός υπολογισμός απέτυχε.' }); }
    };

    static closeEmploymentReviewCorrectiveCase = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const corrective = await closeCorrectiveCase({ session: req.session, scope,
                caseId: req.body?.case_id, reason: req.body?.reason });
            return res.json({ success: true, case_id: corrective.case_id, status: corrective.status,
                message: 'Η διορθωτική μισθοδοσία έκλεισε και παραμένει διαθέσιμη στο ιστορικό.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Το κλείσιμο διορθωτικής μισθοδοσίας απέτυχε.' }); }
    };

    static postEmploymentReviewCorrectivePayroll = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const result = await postCorrectivePayroll({ session: req.session, scope,
                caseId: req.body?.case_id, employeeKodikos: req.body?.employee_kodikos,
                typosApodoxon: req.body?.typos_apodoxon, requestId: req.body?.request_id,
                reason: req.body?.reason,
                indexGuard: assertPeriodLifecycleIndexesReady });
            const posting = result.posting;
            return res.status(result.idempotent ? 200 : 201).json({ success: true,
                idempotent: result.idempotent, case_id: posting.case_id,
                employee_kodikos: posting.employee_kodikos, typos_apodoxon: posting.typos_apodoxon,
                aa_misthodosias: posting.corrective_aa_misthodosias,
                gross_corrective_delta: posting.gross_corrective_delta,
                offset_applied: posting.offset_applied,
                withholding_amount: posting.withholding_amount,
                payable_now: posting.payable_now, carry_forward_created: posting.carry_forward_created,
                message: 'Η διορθωτική μισθοδοσία καταχωρίστηκε με ξεχωριστό α/α μισθοδοσίας.' });
        } catch (error) { return res.status(error.statusCode || 500).json({ success: false,
            code: error.code, message: error.statusCode ? error.message : 'Η καταχώριση διορθωτικής μισθοδοσίας απέτυχε.' }); }
    };

    static transitionEmploymentReviewPeriodControl = async (req, res) => {
        try {
            const scope = await activeEmploymentReviewPeriodScope(req, req.body?.ypokatasthma);
            const result = await transitionPeriodControl({
                session: req.session,
                scope,
                action: String(req.params.action || '').toUpperCase(),
                reason: req.body?.reason,
                requestId: req.body?.request_id,
                expectedVersion: req.body?.expected_version,
                indexGuard: assertPeriodControlIndexesReady
            });
            return res.status(result.idempotent ? 200 : 201).json({
                success: true,
                idempotent: result.idempotent,
                status: result.state.stored_status,
                effective_mode: result.state.effective_mode,
                deadline: result.state.deadline,
                version: result.state.version,
                message: result.state.stored_status === 'LOCKED'
                    ? 'Η περίοδος κλειδώθηκε.' : 'Η περίοδος ξεκλειδώθηκε.'
            });
        } catch (error) {
            const status = error.code === 'PERIOD_CONTROL_INDEXES_NOT_READY' ? 503 : error.statusCode || 500;
            return res.status(status).json({ success: false, code: error.code,
                message: status < 500 || status === 503 ? error.message : 'Η μεταβολή κατάστασης περιόδου απέτυχε.' });
        }
    };

    static getWeeklyCanonicalDecisions = async (req, res) => {
        try {
            const context = await loadWeeklyCanonicalDecisionContext({
                session: req.session,
                ypokatasthma: req.query?.ypokatasthma,
                employee_kodikos: req.query?.employee_kodikos,
                week_start: req.query?.week_start
            });
            return res.json({
                success: true,
                scope: context.scope,
                applicability: context.resolution.applicability,
                records: context.decisionRecords.map((record) => ({
                    ...safeDecisionProjection(record),
                    applicability: record.snapshot_fingerprint === context.snapshot?.fingerprint
                        ? context.resolution.applicability : 'STALE'
                }))
            });
        } catch (error) {
            console.error('[getWeeklyCanonicalDecisions]', error?.code || 'INTERNAL_ERROR');
            return res.status(error.statusCode || 500).json({
                success: false,
                code: error.code || undefined,
                message: error.statusCode && error.statusCode < 500
                    ? error.message : 'Δεν ήταν δυνατή η ανάκτηση του ιστορικού αποφάσεων.'
            });
        }
    };

    static createWeeklyCanonicalDecision = async (req, res) => {
        try {
            const body = req.body || {};
            const context = await loadWeeklyCanonicalDecisionContext({
                session: req.session,
                ypokatasthma: body.ypokatasthma,
                employee_kodikos: body.employee_kodikos,
                week_start: body.week_start
            });
            const periodAccess = await assertActiveEmploymentReviewPeriodNormal(req, body.ypokatasthma, null, {
                start: context.scope.week_start,
                end: context.scope.week_end,
                kind: 'WEEKLY_CONTEXT'
            });
            const command = validateCommandForCurrentContext({ session: req.session, body, context });
            const result = await recordWeeklyCanonicalDecision({
                session: req.session,
                command,
                currentInput: context.snapshotInput,
                mutationRunner: async (write) => {
                    const fenced = await runWithPeriodWriteFence({
                        scope: periodAccess.scope,
                        expectedToken: periodAccess.token,
                        work: ({ session }) => write(session)
                    });
                    return fenced.result;
                }
            });
            return res.status(result.idempotent ? 200 : 201).json({
                success: true,
                idempotent: result.idempotent,
                decision: safeDecisionProjection(result.record),
                message: result.idempotent
                    ? 'Η απόφαση είχε ήδη καταγραφεί.'
                    : 'Η εβδομαδιαία απόφαση καταγράφηκε. Εκτελέστε ξανά τον υπολογισμό απασχολήσεων.'
            });
        } catch (error) {
            console.error('[createWeeklyCanonicalDecision]', error?.code || 'INTERNAL_ERROR');
            const status = error?.code === 'CANONICAL_DECISION_INDEXES_NOT_READY' ? 503
                : ['REQUEST_ID_CONFLICT', 'CONFLICTING_APPLICABLE_DECISIONS',
                    'APPLIED_ATOMIC_REPO_TRANSFER_CONFLICT',
                    'CANONICAL_DECISION_APPLIED_TRANSFER_CONFLICT',
                    'CANONICAL_DECISION_CLASSIFICATION_INVALID',
                    'CANONICAL_DECISION_PROFILE_REFERENCE_INVALID',
                    'CANONICAL_WEEK_NOT_BLOCKED'].includes(error?.code) ? 409
                    : error.statusCode || 500;
            return res.status(status).json(reviewErrorResponse(error, 'CANONICAL_DECISION_SAVE_FAILED'));
        }
    };

    static createWeeklyRepoTransferDecision = async (req, res) => {
        try {
            let periodAccess = null;
            const result = await createWeeklyRepoTransferDecision({
                session: req.session,
                payload: req.body,
                revalidateInTransaction: true,
                periodGuard: async ({ ypokatasthma, week_start, week_end }) => {
                    periodAccess = await assertActiveEmploymentReviewPeriodNormal(req, ypokatasthma, null, {
                        start: week_start,
                        end: week_end,
                        kind: 'WEEKLY_CONTEXT'
                    });
                    return periodAccess;
                },
                mutationRunner: async (write) => {
                    if (!periodAccess) throw Object.assign(new Error('Δεν επιλύθηκε η ενεργή περίοδος.'), { code: 'PERIOD_CONTROL_STATE_CONFLICT', statusCode: 409 });
                    const fenced = await runWithPeriodWriteFence({
                        scope: periodAccess.scope,
                        expectedToken: periodAccess.token,
                        work: ({ session }) => write(session)
                    });
                    return fenced.result;
                }
            });
            return res.status(result.idempotent ? 200 : 201).json({
                success: true,
                idempotent: result.idempotent,
                decision: result.decision,
                message: result.idempotent
                    ? 'Η απόφαση είχε ήδη καταγραφεί.'
                    : 'Η απόφαση για τη συνδεδεμένη πρόταση καταγράφηκε.'
            });
        } catch (error) {
            console.error(
                '[createWeeklyRepoTransferDecision]',
                error?.statusCode || 500,
                error?.message
            );
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'REPO_DECISION_SAVE_FAILED'));
        }
    };

    static getWeeklyRepoTransferDecisions = async (req, res) => {
        try {
            const records = await listWeeklyRepoTransferDecisions({
                session: req.session,
                filters: req.query
            });
            return res.json({ success: true, records });
        } catch (error) {
            console.error(
                '[getWeeklyRepoTransferDecisions]',
                error?.statusCode || 500,
                error?.message
            );
            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode && error.statusCode < 500
                    ? error.message
                    : 'Δεν ήταν δυνατή η ανάκτηση των αποφάσεων.'
            });
        }
    };

    static applyWeeklyRepoTransferDecision = async (req, res) => {
        if (req.body?.rest_workflow === true) return erganhController.runCrossPeriodRestWorkflow(req, res, 'TRANSFER');
        try {
            const decision = await ApasxoliseisWeeklyRepoTransferDecisionModel.findOne({
                _id: req.params.decisionId,
                team: req.session.userTeam,
                company_kod: req.session.companyInUse
            }).select('ypokatasthma week_start week_end').lean();
            if (!decision) {
                const error = new Error('DECISION_NOT_FOUND'); error.code = 'DECISION_NOT_FOUND'; throw error;
            }
            const periodAccess = await assertActiveEmploymentReviewPeriodNormal(req, decision.ypokatasthma, null, {
                start: decision.week_start,
                end: decision.week_end,
                kind: 'WEEKLY_CONTEXT'
            });
            if (isDeferredWeekPending({ boundary: deriveDeferredWeekScope({ scope: decision,
                periodScope: periodAccess.scope }) })) {
                throw weeklyHrApiError(DEFERRED_WEEK_STATUS, 409, DEFERRED_WEEK_MESSAGE);
            }
            validateApplySession(req.session);
            const runtime = getWeeklyRepoTransferApplyRuntimeState();
            if (!runtime.enabled) {
                const error = new Error(runtime.code); error.code = runtime.code; throw error;
            }
            await assertWeeklyRepoTransferApplyIndexesReady();
            await assertPeriodControlIndexesReady();
            const result = await applyWeeklyRepoTransfer({
                session: req.session,
                payload: { decision_id: req.params.decisionId, request_id: req.body.request_id },
                periodWriteGuard: async ({ plan }) => {
                    await assertActiveEmploymentReviewPeriodNormal(req, decision.ypokatasthma, null, {
                        start: plan.source.date,
                        end: plan.source.date
                    });
                    await assertActiveEmploymentReviewPeriodNormal(req, decision.ypokatasthma, null, {
                        start: plan.target.date,
                        end: plan.target.date
                    });
                },
                periodFence: ({ session }) => fencePeriodForWrite({
                    scope: periodAccess.scope,
                    expectedToken: periodAccess.token,
                    session
                })
            });
            return res.status(result.idempotent ? 200 : 201).json({
                success: true, idempotent: result.idempotent, execution: result.execution,
                message: 'Η εγκεκριμένη μεταφορά ρεπό εφαρμόστηκε και στις δύο ημέρες.'
            });
        } catch (error) {
            console.error('[applyWeeklyRepoTransferDecision]', error?.code || 'INTERNAL_ERROR');
            const mapped = REPO_TRANSFER_APPLY_ERRORS[error?.code];
            return res.status(mapped?.[0] || 500).json(reviewErrorResponse(error, 'REPO_APPLY_FAILED'));
        }
    };

    static getWeeklyRepoTransferDecisionBatch = async (req, res) => {
        try {
            const result = await loadWeeklyRepoTransferDecisionBatch({
                session: req.session,
                filters: req.query
            });
            return res.json({ success: true, ...result });
        } catch (error) {
            console.error(
                '[getWeeklyRepoTransferDecisionBatch]',
                error?.statusCode || 500,
                error?.message
            );
            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode && error.statusCode < 500
                    ? error.message
                    : 'Δεν ήταν δυνατή η ανάκτηση των αποφάσεων.'
            });
        }
    };

    static getProdhlomenaOrariaScenarioClassifications = async (req, res) => {
        try {
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;

            const {
                apo_hmeromhnia,
                eos_hmeromhnia,
                ypokatasthma,
                kodikos,
                page = 1,
                limit = 50
            } = req.query;

            const pageNum = Math.max(parseInt(page, 10) || 1, 1);
            const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
            const skip = (pageNum - 1) * limitNum;
            const filter = {
                team: sessionTeam,
                company_kod: companyId
            };
            let requestedPeriodStart = null;
            let requestedPeriodEnd = null;

            if (apo_hmeromhnia || eos_hmeromhnia) {
                const apoKey = String(apo_hmeromhnia || '').trim();
                const eosKey = String(eos_hmeromhnia || '').trim();

                if (
                    !/^\d{4}-\d{2}-\d{2}$/.test(apoKey) ||
                    !/^\d{4}-\d{2}-\d{2}$/.test(eosKey)
                ) {
                    return res.status(400).json({
                        success: false,
                        message: 'Μη έγκυρο εύρος ημερομηνιών.'
                    });
                }

                requestedPeriodStart = new Date(`${apoKey}T00:00:00.000Z`);
                requestedPeriodEnd = new Date(`${eosKey}T23:59:59.999Z`);

                if (
                    Number.isNaN(requestedPeriodStart.getTime()) ||
                    Number.isNaN(requestedPeriodEnd.getTime()) ||
                    requestedPeriodStart.toISOString().slice(0, 10) !== apoKey ||
                    requestedPeriodEnd.toISOString().slice(0, 10) !== eosKey ||
                    requestedPeriodStart > requestedPeriodEnd
                ) {
                    return res.status(400).json({
                        success: false,
                        message: 'Μη έγκυρο εύρος ημερομηνιών.'
                    });
                }

                filter.hmeromhnia = mongoose.trusted({
                    $gte: requestedPeriodStart,
                    $lte: requestedPeriodEnd
                });
            }

            if (ypokatasthma && String(ypokatasthma).trim() !== '') {
                filter.ypokatasthma = String(ypokatasthma).trim().padStart(4, '0');
            }

            if (kodikos && String(kodikos).trim() !== '') {
                filter.kodikos = String(kodikos).trim();
            }

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, filter);
            const [rows, total] = await Promise.all([
                ProdhlomenaOrariaModel.find(filter)
                    .select(
                        'team company_kod ypokatasthma kodikos hmeromhnia ergani_pipeline ' +
                            'kathgoria_ergasias apo_ora_01 eos_ora_01 apo_ora_02 eos_ora_02 apo_ora_03 eos_ora_03 ' +
                            'apo_ora_01_break eos_ora_01_break apo_ora_02_break eos_ora_02_break apo_ora_03_break eos_ora_03_break ' +
                            'ores_ergasias repo adeia kathgoria_adeias astheneia ' +
                            'cards_apo_ora_01 cards_eos_ora_01 cards_apo_ora_02 cards_eos_ora_02 cards_apo_ora_03 cards_eos_ora_03 cards_ores_ergasias ' +
                            'apo_ora_01_apologistika eos_ora_01_apologistika apo_ora_02_apologistika eos_ora_02_apologistika apo_ora_03_apologistika eos_ora_03_apologistika ' +
                            'kathgoria_ergasias_apologistika ores_ergasias_apologistika ores_pragmatikhs_ergasias_apologistika compensation_breakdown_apologistika apologistiko_biblio ' +
                            'repo_apologistika adeia_apologistika kathgoria_adeias_apologistika astheneia_apologistika argia kyriakes_apologistika ores_apoysias_apologistika ' +
                            'zero_length_card_resolution hr_daily_actual_work_resolution ' +
                            'ektakth_oroadeia_apologistika ektakta_diastimata_oroadeias_apologistika ' +
                            'ores_ektakths_oroadeias_apologistika is_locked locked_by locked_at'
                    )
                    .sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })
                    .skip(skip)
                    .limit(limitNum)
                    .lean(),
                ProdhlomenaOrariaModel.countDocuments(filter)
            ]);
            assertErganiResultsCurrent(rows);

            const rowStartDates = rows
                .map((row) => clampDateStartUtc(row.hmeromhnia))
                .filter(Boolean);
            const rowEndDates = rows
                .map((row) => clampDateEndUtc(row.hmeromhnia))
                .filter(Boolean);
            const periodStart =
                requestedPeriodStart ||
                (rowStartDates.length > 0
                    ? new Date(Math.min(...rowStartDates.map((date) => date.getTime())))
                    : null);
            const periodEnd =
                requestedPeriodEnd ||
                (rowEndDates.length > 0
                    ? new Date(Math.max(...rowEndDates.map((date) => date.getTime())))
                    : null);
            const scenarioContext =
                periodStart && periodEnd
                    ? await buildNoCardsDisplayContext({
                          team: sessionTeam,
                          companyId,
                          companyKodikos: req.session.companyKodikos,
                          etos: req.session.yearInUse,
                          periodStart,
                          periodEnd
                      })
                    : { companyFlags: {}, argiesByDateKey: new Map() };
            const argiesByDateKey = scenarioContext.argiesByDateKey || new Map();
            const companyFlags = scenarioContext.companyFlags || {};

            const classificationRows = rows.map((row) => {
                const argiaRec = argiesByDateKey.get(dateKeyUtc(row.hmeromhnia));
                const isHoliday = Boolean(argiaRec);
                const facts = buildApasxoliseisScenarioFacts(row, {
                    holiday: {
                        isHoliday,
                        isMandatoryHoliday: argiaRec?.ypoxreotikh_argia === true,
                        isOptionalHoliday: isHoliday && argiaRec?.ypoxreotikh_argia !== true,
                        description: argiaRec?.description || ''
                    },
                    companyFlags: {
                        companyWorksOnMandatoryHoliday:
                            companyFlags.apasxolhsh_kata_tis_argies === true,
                        companyWorksOnOptionalHoliday:
                            companyFlags.leitoyrgia_stis_mh_ypoxreotikes_argies === true
                    }
                });
                const decision = matchApasxoliseisScenarioFacts(facts);

                return {
                    prodhlomena_oraria_id: facts.identity.prodhlomena_oraria_id,
                    team: facts.identity.team,
                    company_kod: facts.identity.company_kod,
                    ypokatasthma: facts.identity.ypokatasthma,
                    kodikos: facts.identity.kodikos,
                    hmeromhnia: facts.identity.hmeromhnia,
                    facts_summary: {
                        declared_category: facts.declared.kathgoria_ergasias,
                        declared_hours: facts.declared.declaredHours,
                        card_hours: facts.cards.cardHours,
                        has_cards: facts.cards.hasCards,
                        has_card_evidence: facts.cards.hasAnyCardEvidence,
                        has_zero_length_card_interval: facts.cards.hasZeroLengthCardInterval,
                        is_holiday: facts.holiday.isHoliday,
                        is_mandatory_holiday: facts.holiday.isMandatoryHoliday,
                        is_optional_holiday: facts.holiday.isOptionalHoliday,
                        is_locked: facts.review.is_locked,
                        has_manual_override: facts.review.hasManualOverride
                    },
                    decision
                };
            });

            return res.json({
                success: true,
                page: pageNum,
                limit: limitNum,
                total,
                totalPages: Math.ceil(total / limitNum),
                count: classificationRows.length,
                rows: classificationRows
            });
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('[getProdhlomenaOrariaScenarioClassifications] ❌', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ταξινόμηση σεναρίων απασχολήσεων.',
                error: error.message
            });
        }
    };

    static exportProdhlomenaOrariaReviewExcel = async (req, res) => {
        try {
            return await sendEmploymentReviewWorkbook(req, res);
            /* istanbul ignore next -- η παλιά μορφοποίηση διατηρείται προσωρινά μόνο για ασφαλή σύγκριση. */
            const rows = await getReviewRowsForExport(req);
            const deviations = rows.__deviations || [];
            const deviationsByKodikos = new Map();
            deviations.forEach((dev) => {
                const key = String(dev.kodikos || '').trim();
                if (!key) return;
                if (!deviationsByKodikos.has(key)) deviationsByKodikos.set(key, []);
                deviationsByKodikos.get(key).push(dev);
            });

            const workbook = new ExcelJS.Workbook();
            workbook.creator = 'Payroll-NodeJs';

            if (rows.__corrective) {
                const correctiveWorksheet = workbook.addWorksheet('Διορθωτική διαφορά');
                correctiveWorksheet.columns = [
                    { header: 'Εργαζόμενος / ημερομηνία', key: 'identity', width: 30 },
                    { header: 'Μεταβολή', key: 'field', width: 38 },
                    { header: 'Διαφορά', key: 'value', width: 18 }
                ];
                correctiveWorksheet.addRows([
                    { identity: 'Υπόθεση', field: rows.__corrective.case_id || '', value: '' },
                    ...correctiveDeltaPresentation(rows.__corrective.corrective_delta),
                    { identity: 'Νέα υποβολή', field: rows.__corrective.requires_new_submission ? 'Απαιτείται' : 'Δεν απαιτείται',
                        value: rows.__corrective.can_submit_correction ? 'Επιτρέπεται' : 'Δεν επιτρέπεται' },
                    ...(rows.__corrective.payroll_postings || []).flatMap((posting) => [
                        { identity: posting.employee_kodikos, field: 'Συμψηφισμός', value: posting.offset_applied },
                        { identity: posting.employee_kodikos, field: 'Παρακράτηση', value: posting.withholding_amount },
                        { identity: posting.employee_kodikos, field: 'Πληρωτέα διαφορά', value: posting.payable_now },
                        { identity: posting.employee_kodikos, field: 'Νέος α/α μισθοδοσίας', value: posting.corrective_aa_misthodosias }
                    ])
                ]);
                correctiveWorksheet.getRow(1).font = { bold: true };
                correctiveWorksheet.eachRow((row) => row.eachCell((cell) => {
                    cell.alignment = { vertical: 'top', wrapText: true };
                }));
            }

            const worksheet = workbook.addWorksheet('Έλεγχος απασχολήσεων', {
                views: [{ state: 'frozen', ySplit: 1, xSplit: 3 }],
                properties: { outlineLevelRow: 2 },
                pageSetup: {
                    paperSize: 9,
                    orientation: 'landscape',
                    fitToPage: true,
                    fitToWidth: 1,
                    fitToHeight: 0,
                    horizontalCentered: false,
                    verticalCentered: false,
                    margins: {
                        left: 0.15,
                        right: 0.15,
                        top: 0.25,
                        bottom: 0.25,
                        header: 0.1,
                        footer: 0.1
                    }
                }
            });

            // Πλάτη στηλών ρυθμισμένα ώστε το print preview να γεμίζει όλο το πλάτος
            // της Α4 Landscape. Το fitToWidth=1 θα κάνει scale down αν χρειαστεί,
            // αλλά δεν θα μένει κενό δεξιά από την τελευταία στήλη.
            worksheet.columns = [
                { header: 'Ημ/νία\nΗμέρα', key: 'hmeromhnia', width: 17 },
                { header: 'Παράρτημα', key: 'ypokatasthma', width: 9 },
                { header: 'Κωδικός', key: 'kodikos', width: 9 },
                { header: 'Επώνυμο', key: 'eponymo', width: 16 },
                { header: 'Όνομα', key: 'onoma', width: 14 },
                { header: 'Προδηλωμένο\nΩράριο', key: 'program', width: 22 },
                { header: 'Κάρτες\nΕργασίας', key: 'cards', width: 22 },
                { header: 'Απολογιστικό\nΩράριο', key: 'apologistiko_intervals', width: 22 },
                { header: 'Ώρες\nΕργασίας', key: 'ores_ergasias_apologistika', width: 9 },
                { header: 'Ώρες\nΑπουσίας', key: 'ores_apoysias_apologistika', width: 9 },
                { header: 'Ώρες\nΝύχτας', key: 'ores_nyxtas_apologistika', width: 9 },
                { header: 'Ώρες\nΑργίας', key: 'argia_total', width: 9 },
                {
                    header: 'Πρόσθετη\nΕργασία',
                    key: 'ores_prostheths_ergasias_apologistika',
                    width: 9
                },
                { header: 'Ώρες\nΥπερεργ.', key: 'yperergasia_total', width: 9 },
                { header: 'Νόμιμη\nΥπερωρία', key: 'nomimi_total', width: 9 },
                { header: 'Παράνομη\nΥπερωρία', key: 'paranomi_total', width: 9 },
                { header: 'Απολογ.\nΒιβλίο', key: 'apologistiko_biblio', width: 9 },
                { header: 'Άδεια\nΑπολογ.', key: 'adeia_apologistika', width: 9 },
                { header: 'Κατηγορία\nΆδειας', key: 'kathgoria_adeias_apologistika', width: 13 },
                { header: 'Κυριακή', key: 'kyriakes_apologistika', width: 9 },
                { header: 'Περιγραφή\nΑργίας', key: 'perigrafh_argias', width: 20 },
                { header: 'Κλειδ.', key: 'is_locked', width: 9 },
                { header: 'Εβδομάδα από', key: 'policy_week_start', width: 13 },
                { header: 'Εβδομάδα έως', key: 'policy_week_end', width: 13 },
                { header: 'Χαρακτηρισμός ημέρας', key: 'policy_classification', width: 17 },
                { header: 'Πηγή χαρακτηρισμού', key: 'policy_source', width: 15 },
                { header: 'Κατάσταση πολιτικής', key: 'policy_status', width: 18 },
                { header: 'Σοβαρότητα', key: 'policy_severity', width: 27 },
                { header: 'Ώρες 6ης ημέρας', key: 'sixth_day_hours', width: 13 },
                { header: 'Ποσοστό προσαύξησης 6ης ημέρας', key: 'sixth_day_rate', width: 16 },
                { header: 'Αιτιολογία / σημείωση πολιτικής', key: 'policy_note', width: 38 },
                { header: 'Παράνομη υπερωρία κανονική', key: 'illegal_normal', width: 15 },
                { header: 'Παράνομη υπερωρία νύχτας', key: 'illegal_night', width: 15 },
                { header: 'Παράνομη υπερωρία Κυριακής/αργίας', key: 'illegal_holiday', width: 18 },
                { header: 'Παράνομη υπερωρία Κυριακής/αργίας και νύχτας', key: 'illegal_holiday_night', width: 20 },
                { header: 'Σύνολο παράνομης υπερωρίας', key: 'illegal_total', width: 16 },
                { header: 'Έλεγχος συνέπειας', key: 'consistency_check', width: 22 }
            ];

            const HEADER_ROW_HEIGHT = 42;
            const GROUP_ROW_HEIGHT = 22;
            const EMPLOYEE_TOTAL_ROW_HEIGHT = 20;
            const LAST_EXCEL_COLUMN = 'AK';
            const LAST_EXCEL_COLUMN_NUMBER = 37;

            const styleExcelRange = (row, fromCol = 1, toCol = LAST_EXCEL_COLUMN_NUMBER, styleFn = null) => {
                for (let col = fromCol; col <= toCol; col++) {
                    const cell = row.getCell(col);

                    if (styleFn) styleFn(cell, col);

                    cell.border = cell.border || {
                        top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        right: { style: 'thin', color: { argb: 'FFD9D9D9' } }
                    };
                }
            };

            const numericColumnColors = {
                9: 'FFE2F0D9', // Ώρες
                10: 'FFFFC7CE', // Απουσίες
                11: 'FFD9EAF7', // Νύχτα
                12: 'FFFCE4D6', // Αργία
                13: 'FFEADCF8', // Πρόσθετη
                14: 'FFFFF2CC', // Υπερεργασία
                15: 'FFF8CBAD', // Νόμιμη υπερωρία
                16: 'FFF4CCCC' // Παράνομη υπερωρία
            };

            const applyNumericColors = (row) => {
                Object.entries(numericColumnColors).forEach(([col, color]) => {
                    const cell = row.getCell(Number(col));
                    const value = Number(String(cell.value ?? 0).replace(',', '.'));

                    if (Number.isFinite(value) && value !== 0) {
                        cell.fill = {
                            type: 'pattern',
                            pattern: 'solid',
                            fgColor: { argb: color }
                        };
                        cell.font = {
                            name: 'DejaVu Sans',
                            size: 9,
                            bold: true,
                            color: { argb: 'FF000000' }
                        };
                    }
                });
            };

            const applyBaseExcelFont = (cell, extra = {}) => {
                const oldFont = cell.font || {};
                cell.font = {
                    name: 'DejaVu Sans',
                    size: 9,
                    ...oldFont,
                    ...extra
                };
            };

            const centerColumns = new Set([2, 3, 17, 18, 19, 20, 21, 22]);

            const headerRow = worksheet.getRow(1);
            headerRow.height = HEADER_ROW_HEIGHT;
            headerRow.font = {
                name: 'DejaVu Sans',
                size: 7,
                bold: true,
                color: { argb: 'FFFFFFFF' }
            };
            headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF212529' } };
            headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

            let currentBranch = null;
            let currentEmployee = null;
            let currentEmployeeKodikos = '';
            let branchTotals = createReviewTotals();
            let employeeTotals = createReviewTotals();
            const grandTotals = createReviewTotals();

            const addTotalsRow = (label, t, level = 0, fill = 'FFD9EAD3', options = {}) => {
                const r = worksheet.addRow({
                    hmeromhnia: label,
                    ores_ergasias_apologistika: t.ores_ergasias_apologistika,
                    ores_apoysias_apologistika: t.ores_apoysias_apologistika,
                    ores_nyxtas_apologistika: t.ores_nyxtas_apologistika,
                    argia_total: t.argia,
                    ores_prostheths_ergasias_apologistika: t.ores_prostheths_ergasias_apologistika,
                    yperergasia_total: t.yperergasia,
                    nomimi_total: t.nomimiYperoria,
                    paranomi_total: t.paranomiYperoria,
                    policy_classification: `6ες: ${t.sixthDayCount} | 7ες: ${t.seventhDayCount}`,
                    sixth_day_hours: t.sixthDayHours,
                    illegal_normal: t.ores_paranomhs_yperorias_apologistika,
                    illegal_night: t.ores_paranomhs_yperorias_nyxtas_apologistika,
                    illegal_holiday: t.ores_paranomhs_yperorias_argion_apologistika,
                    illegal_holiday_night: t.ores_paranomhs_yperorias_argion_nyxtas_apologistika,
                    illegal_total: t.paranomiYperoria
                });

                r.font = { name: 'DejaVu Sans', size: 9, bold: true };
                r.outlineLevel = level;
                r.height = options.employeeTotal ? EMPLOYEE_TOTAL_ROW_HEIGHT : undefined;

                worksheet.mergeCells(`A${r.number}:H${r.number}`);
                r.getCell(1).value = label;

                styleExcelRange(r, 1, LAST_EXCEL_COLUMN_NUMBER, (c) => {
                    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
                    c.alignment = {
                        vertical: 'middle',
                        horizontal: 'left',
                        wrapText: false,
                        shrinkToFit: true
                    };
                });

                for (let col = 9; col <= 16; col++) {
                    r.getCell(col).numFmt = '0.00';
                    r.getCell(col).alignment = {
                        vertical: 'middle',
                        horizontal: 'right',
                        wrapText: true
                    };
                }

                r.getCell(1).alignment = {
                    vertical: 'middle',
                    horizontal: 'left',
                    wrapText: false,
                    shrinkToFit: true
                };
                applyBaseExcelFont(r.getCell(1), { bold: true });

                applyNumericColors(r);

                return r;
            };

            const addDeviationRowsForEmployee = (kodikos) => {
                const employeeDeviations =
                    deviationsByKodikos.get(String(kodikos || '').trim()) || [];
                if (employeeDeviations.length === 0) return;

                const title = worksheet.addRow({ hmeromhnia: 'Αποκλίσεις εβδομαδιαίων ρεπό' });
                title.outlineLevel = 1;
                title.hidden = true;
                title.font = {
                    name: 'DejaVu Sans',
                    size: 9,
                    bold: true,
                    color: { argb: 'FF7F3300' }
                };
                title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };

                const header = worksheet.addRow({
                    hmeromhnia: 'Από',
                    ypokatasthma: 'Έως',
                    kodikos: 'Αναμ.',
                    eponymo: 'Πραγμ.',
                    onoma: 'Προφίλ',
                    program: 'Σχόλιο'
                });
                header.outlineLevel = 1;
                header.hidden = true;
                header.font = { name: 'DejaVu Sans', size: 9, bold: true };
                header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };

                employeeDeviations.forEach((dev) => {
                    const r = worksheet.addRow({
                        hmeromhnia: reviewDateWithDay(dev.week_apo),
                        ypokatasthma: reviewDateWithDay(dev.week_eos),
                        kodikos: dev.expected_repo,
                        eponymo: dev.actual_repo,
                        onoma: reviewDeviationProfileText(dev),
                        program: reviewDeviationNoteText(dev)
                    });
                    r.outlineLevel = 1;
                    r.hidden = true;
                    r.fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: dev.profile_changed_inside_week ? 'FFFFF2CC' : 'FFFFFFFF' }
                    };
                });
            };

            const closeEmployee = () => {
                if (!currentEmployee) return;

                const totalRow = addTotalsRow(
                    `Σύνολα εργαζομένου: ${currentEmployee}`,
                    employeeTotals,
                    1,
                    'FFE2F0D9',
                    { employeeTotal: true }
                );
                totalRow.hidden = true;

                addDeviationRowsForEmployee(currentEmployeeKodikos);
                employeeTotals = createReviewTotals();
            };

            const closeBranch = () => {
                if (!currentBranch) return;
                closeEmployee();
                addTotalsRow(
                    `Σύνολα υποκαταστήματος: ${currentBranch}`,
                    branchTotals,
                    0,
                    'FFB7DEE8'
                );
                branchTotals = createReviewTotals();
            };

            for (const row of rows) {
                const branch = row.exportYpokatasthma || '-';
                const employeeKey = `${row.kodikos || ''} | ${row.employeeName || ''}`.trim();

                if (branch !== currentBranch) {
                    closeBranch();
                    currentBranch = branch;
                    currentEmployee = null;
                    currentEmployeeKodikos = '';

                    const br = worksheet.addRow({ hmeromhnia: `Υποκατάστημα: ${branch}` });
                    br.height = GROUP_ROW_HEIGHT;
                    worksheet.mergeCells(`A${br.number}:${LAST_EXCEL_COLUMN}${br.number}`);
                    br.getCell(1).value = `Υποκατάστημα: ${branch}`;
                    br.font = {
                        name: 'DejaVu Sans',
                        size: 9,
                        bold: true,
                        color: { argb: 'FFFFFFFF' }
                    };
                    styleExcelRange(br, 1, LAST_EXCEL_COLUMN_NUMBER, (c) => {
                        c.fill = {
                            type: 'pattern',
                            pattern: 'solid',
                            fgColor: { argb: 'FF305496' }
                        };
                        c.alignment = {
                            vertical: 'middle',
                            horizontal: 'left',
                            wrapText: false,
                            shrinkToFit: true
                        };
                    });
                }

                if (employeeKey !== currentEmployee) {
                    closeEmployee();
                    currentEmployee = employeeKey;
                    currentEmployeeKodikos = row.kodikos || '';

                    const employeeDeviations =
                        deviationsByKodikos.get(String(currentEmployeeKodikos || '').trim()) || [];
                    const changeBadge = employeeDeviations.some(
                        (dev) => dev.profile_changed_inside_week
                    )
                        ? '  |  ⚠ Αλλαγή όρων'
                        : '';
                    const er = worksheet.addRow({
                        hmeromhnia: `Εργαζόμενος: ${employeeKey}${changeBadge}`
                    });
                    er.height = GROUP_ROW_HEIGHT;
                    er.outlineLevel = 1;
                    er.hidden = true;
                    worksheet.mergeCells(`A${er.number}:${LAST_EXCEL_COLUMN}${er.number}`);
                    er.getCell(1).value = `Εργαζόμενος: ${employeeKey}${changeBadge}`;
                    er.font = { name: 'DejaVu Sans', size: 9, bold: true };
                    styleExcelRange(er, 1, LAST_EXCEL_COLUMN_NUMBER, (c) => {
                        c.fill = {
                            type: 'pattern',
                            pattern: 'solid',
                            fgColor: { argb: 'FFD9EAF7' }
                        };
                        c.alignment = {
                            vertical: 'middle',
                            horizontal: 'left',
                            wrapText: false,
                            shrinkToFit: true
                        };
                    });
                }

                const programDisplay = reviewProgramDisplay(row);
                const apologistikoDisplay = reviewApologistikoDisplay(row);

                const detail = worksheet.addRow({
                    hmeromhnia: reviewDateWithDay(row.hmeromhnia),
                    ypokatasthma: row.exportYpokatasthma || '',
                    kodikos: row.kodikos || '',
                    eponymo: row.eponymo || '',
                    onoma: row.onoma || '',
                    program: programDisplay.text,
                    cards: reviewIntervals(row, 'cards_apo_ora', 'cards_eos_ora'),
                    apologistiko_intervals: apologistikoDisplay.text,
                    ores_ergasias_apologistika: reviewNum(row.ores_ergasias_apologistika),
                    ores_apoysias_apologistika: reviewNum(row.ores_apoysias_apologistika),
                    ores_nyxtas_apologistika: reviewNum(row.ores_nyxtas_apologistika),
                    argia_total: reviewArgiaTotal(row),
                    ores_prostheths_ergasias_apologistika: reviewNum(
                        row.ores_prostheths_ergasias_apologistika
                    ),
                    yperergasia_total: reviewYperergasiaTotal(row),
                    nomimi_total: reviewNomimiYperoriaTotal(row),
                    paranomi_total: reviewParanomiYperoriaTotal(row),
                    apologistiko_biblio: row.apologistiko_biblio ? 'ΝΑΙ' : '',
                    repo: row.repo ? 'ΝΑΙ' : '',
                    adeia_apologistika: row.adeia_apologistika ? 'ΝΑΙ' : '',
                    kathgoria_adeias_apologistika: row.kathgoria_adeias_apologistika || '',
                    kyriakes_apologistika: row.kyriakes_apologistika ? 'ΝΑΙ' : '',
                    perigrafh_argias: row.perigrafh_argias || '',
                    is_locked: row.is_locked ? 'ΝΑΙ' : '',
                    policy_week_start: row.policy?.weekStart || '',
                    policy_week_end: row.policy?.weekEnd || '',
                    policy_classification: row.policy?.classificationLabel || '',
                    policy_source: row.policy?.sourceLabel || '',
                    policy_status: row.policy?.statusLabel || '',
                    policy_severity: row.policy?.severity || '',
                    sixth_day_hours: reviewNum(row.policy?.sixthDayHours),
                    sixth_day_rate: row.policy?.sixthDayRate ?? '',
                    policy_note: row.policy?.note || '',
                    illegal_normal: row.illegalOvertime?.normal || 0,
                    illegal_night: row.illegalOvertime?.night || 0,
                    illegal_holiday: row.illegalOvertime?.holiday || 0,
                    illegal_holiday_night: row.illegalOvertime?.holidayNight || 0,
                    illegal_total: row.illegalOvertime?.total || 0,
                    consistency_check: row.illegalOvertime?.mismatch ? 'ΑΣΥΜΦΩΝΙΑ ΔΕΔΟΜΕΝΩΝ' : ''
                });

                detail.outlineLevel = 2;
                detail.hidden = true;

                detail.eachCell((c) => {
                    c.alignment = { vertical: 'middle', wrapText: true };
                    c.border = {
                        top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        right: { style: 'thin', color: { argb: 'FFD9D9D9' } }
                    };
                });

                for (const col of [9,10,11,12,13,14,15,16,29,30,32,33,34,35,36]) {
                    detail.getCell(col).numFmt = '0.00';
                }

                const displayFills = {
                    declared_repo: 'FFFFF2CC',
                    repo: 'FFFFF2CC',
                    non_work: 'FFE9ECEF',
                    adeia_suggestion: 'FFFDEBD0',
                    apologistiko: 'FFE2F0D9'
                };
                if (displayFills[programDisplay.type]) {
                    detail.getCell(6).fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: displayFills[programDisplay.type] }
                    };
                    detail.getCell(6).font = {
                        name: 'DejaVu Sans',
                        size: 9,
                        bold: true,
                        color: { argb: 'FF000000' }
                    };
                }
                if (displayFills[apologistikoDisplay.type]) {
                    detail.getCell(8).fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: displayFills[apologistikoDisplay.type] }
                    };
                    detail.getCell(8).font = {
                        name: 'DejaVu Sans',
                        size: 9,
                        bold: true,
                        color: { argb: 'FF000000' }
                    };
                }
                if (row.kathgoria_adeias_apologistika) {
                    detail.getCell(18).fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: 'FFFDEBD0' }
                    };
                    detail.getCell(19).fill = {
                        type: 'pattern',
                        pattern: 'solid',
                        fgColor: { argb: 'FFFDEBD0' }
                    };
                    detail.getCell(18).font = {
                        name: 'DejaVu Sans',
                        size: 9,
                        bold: true,
                        color: { argb: 'FF7F3300' }
                    };
                    detail.getCell(19).font = {
                        name: 'DejaVu Sans',
                        size: 9,
                        bold: true,
                        color: { argb: 'FF7F3300' }
                    };
                }

                if (row.is_locked) {
                    detail.eachCell((c) => {
                        if (!c.fill) {
                            c.fill = {
                                type: 'pattern',
                                pattern: 'solid',
                                fgColor: { argb: 'FFFFF2CC' }
                            };
                        }
                    });
                }

                applyNumericColors(detail);

                addReviewTotals(employeeTotals, row);
                addReviewTotals(branchTotals, row);
                addReviewTotals(grandTotals, row);
            }

            closeBranch();
            addTotalsRow('Γενικά σύνολα', grandTotals, 0, 'FFFFC000');

            worksheet.eachRow((r, i) => {
                r.eachCell((c, colNumber) => {
                    applyBaseExcelFont(
                        c,
                        i === 1 ? { size: 7, bold: true, color: { argb: 'FFFFFFFF' } } : {}
                    );

                    c.alignment = c.alignment || { vertical: 'middle', wrapText: i === 1 };

                    if (centerColumns.has(colNumber)) {
                        c.alignment = {
                            ...c.alignment,
                            horizontal: 'center',
                            vertical: 'middle'
                        };
                    }

                    c.border = c.border || {
                        top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                        right: { style: 'thin', color: { argb: 'FFD9D9D9' } }
                    };
                });

                if (i > 1) {
                    for (const col of [9,10,11,12,13,14,15,16,29,30,32,33,34,35,36]) r.getCell(col).numFmt = '0.00';
                }
            });

            worksheet.autoFilter = { from: 'A1', to: 'AK1' };

            // Τα πλάτη έχουν οριστεί ρητά πιο πάνω ώστε να γεμίζουν όλο το πλάτος
            // της Α4 Landscape. Δεν κάνουμε auto-fit εδώ, γιατί θα ξαναστενέψει/ανοίξει
            // απρόβλεπτα τις στήλες και θα χαλάσει το print layout.
            worksheet.pageSetup.printArea = `A1:${LAST_EXCEL_COLUMN}${worksheet.rowCount}`;
            worksheet.pageSetup.fitToPage = true;
            worksheet.pageSetup.fitToWidth = 1;
            worksheet.pageSetup.fitToHeight = 0;

            const buffer = await workbook.xlsx.writeBuffer();

            res.setHeader(
                'Content-Type',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
            res.setHeader(
                'Content-Disposition',
                `attachment; filename="elegxos_apasxolhseon_grouped_${Date.now()}.xlsx"`
            );

            return res.send(buffer);
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending && !res.headersSent) return res.status(409).json(pending);
            console.error('[exportProdhlomenaOrariaReviewExcel] ❌', error);
            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά το export Excel.',
                error: error.message
            });
        }
    };

    static exportProdhlomenaOrariaReviewPdf = async (req, res) => {
        try {
            return await sendEmploymentReviewPdf(req, res);
            /* istanbul ignore next -- η παλιά μορφοποίηση διατηρείται προσωρινά μόνο για ασφαλή σύγκριση. */
            const rows = await getReviewRowsForExport(req);
            const deviations = rows.__deviations || [];
            const deviationsByKodikos = new Map();
            deviations.forEach((dev) => {
                const key = String(dev.kodikos || '').trim();
                if (!key) return;
                if (!deviationsByKodikos.has(key)) deviationsByKodikos.set(key, []);
                deviationsByKodikos.get(key).push(dev);
            });

            const doc = makeReviewPdfDocument();

            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader(
                'Content-Disposition',
                `inline; filename="elegxos_apasxolhseon_${Date.now()}.pdf"`
            );

            doc.pipe(res);

            const left = doc.page.margins.left;
            const right = doc.page.width - doc.page.margins.right;
            // Κρατάμε επιπλέον χώρο για το footer, ώστε η τελευταία γραμμή
            // δεδομένων να μην πέφτει πάνω στο υποσέλιδο.
            const bottom = doc.page.height - doc.page.margins.bottom - 15;
            const availableWidth = right - left;
            let y = doc.page.margins.top;

            const regular = doc._fontFamilies.ReviewRegular ? 'ReviewRegular' : 'Helvetica';
            const bold = doc._fontFamilies.ReviewBold ? 'ReviewBold' : regular;
            if (rows.__corrective) {
                doc.font(bold).fontSize(9).text('Διορθωτική διαφορά', left, y);
                y = doc.y + 3;
                const deltaLines = correctiveDeltaPresentation(rows.__corrective.corrective_delta)
                    .map((item) => `${item.identity} — ${item.field}: ${item.value}`);
                for (const posting of rows.__corrective.payroll_postings || []) deltaLines.push(
                    `${posting.employee_kodikos} — Συμψηφισμός: ${posting.offset_applied}, ` +
                    `Παρακράτηση: ${posting.withholding_amount}, Πληρωτέα διαφορά: ${posting.payable_now}, ` +
                    `Νέος α/α μισθοδοσίας: ${posting.corrective_aa_misthodosias}`);
                doc.font(regular).fontSize(7).text(
                    deltaLines.length ? deltaLines.join('\n') : 'Δεν προέκυψε αριθμητική διαφορά.',
                    left,
                    y,
                    { width: availableWidth }
                );
                y = doc.y + 8;
            }
            const companyDisplayName =
                req.session.companyDescription ||
                req.session.companyDescr ||
                req.session.companyName ||
                req.session.companyKodikos ||
                '';
            const formatQueryDateForPdf = (value) =>
                value ? reviewDateOnly(`${value}T00:00:00.000Z`) || String(value) : '';

            const baseCols = [
                ['Ημερομηνία', 47],
                ['Προδηλωμένα\nΩράρια', 50],
                ['Από\nΚάρτες', 50],
                ['Απολογιστικά\nΩράρια', 58],
                ['Ώρες\nΕργασίας', 45],
                ['Ώρες\nΑπουσίας', 45],
                ['Ώρες\nΝύχτας', 43],
                ['Ώρες\nΑργιών', 43],
                ['Πρόσθετη\nΕργασία', 44],
                ['Υπερ-\nεργασία', 50],
                ['Νόμιμη\nΥπερωρία', 50],
                ['Παράνομη\nΥπερωρία', 50]
            ];

            const baseWidth = baseCols.reduce((sum, [, w]) => sum + w, 0);
            const scale = availableWidth / baseWidth;
            // Χρησιμοποιούμε δεκαδικά πλάτη και όχι Math.floor, ώστε το άθροισμα
            // να είναι ίσο με το διαθέσιμο πλάτος της σελίδας.
            const cols = baseCols.map(([label, w]) => [label, w * scale]);
            const tableWidth = availableWidth;
            const x0 = left;

            const numericPdfColors = {
                4: '#E2F0D9',
                5: '#F8CBAD',
                6: '#D9EAF7',
                7: '#FCE4D6',
                8: '#EADCF8',
                9: '#FFF2CC',
                10: '#F8CBAD',
                11: '#F4CCCC'
            };

            const numericTextColors = {
                5: '#9C0006',
                10: '#7F3300',
                11: '#9C0006'
            };

            const displayPdfFills = {
                declared_repo: '#FFF3CD',
                repo: '#FFF3CD',
                non_work: '#E9ECEF',
                adeia_suggestion: '#FDEBD0',
                apologistiko: '#DFF0D8'
            };

            const drawHeader = () => {
                const headerTopY = y;

                if (companyDisplayName) {
                    doc.font(regular)
                        .fontSize(6.4)
                        .fillColor('#555')
                        .text(String(companyDisplayName), left, headerTopY, {
                            width: availableWidth * 0.3,
                            align: 'left',
                            ellipsis: true,
                            lineBreak: false
                        });
                }

                doc.font(bold)
                    .fontSize(11)
                    .fillColor('#000')
                    .text(
                        'Έλεγχος Απασχολήσεων Από Κάρτες Εργασίας ΕΡΓΑΝΗ ΙΙ',
                        left,
                        headerTopY + 2,
                        {
                            width: availableWidth,
                            align: 'center'
                        }
                    );

                y += 17;

                doc.font(regular)
                    .fontSize(7.4)
                    .fillColor('#555')
                    .text(
                        `Περίοδος: ${formatQueryDateForPdf(req.query.apo_hmeromhnia)} έως ${formatQueryDateForPdf(req.query.eos_hmeromhnia)}`,
                        left,
                        y,
                        { width: availableWidth, align: 'center' }
                    );

                y += 13;
            };

            const addReviewPdfPage = () => {
                doc.addPage({
                    size: 'A4',
                    layout: 'landscape',
                    margins: { top: 18, left: 10, right: 10, bottom: 18 }
                });
                y = doc.page.margins.top;
                drawHeader();
            };

            const newPageIfNeeded = (height = 16) => {
                if (y + height <= bottom) return false;
                addReviewPdfPage();
                return true;
            };

            const drawCell = (x, rowY, w, h, value, options = {}) => {
                const {
                    fill = null,
                    font = regular,
                    fontSize = 6.4,
                    color = '#000',
                    align = 'left',
                    boldText = false,
                    ellipsis = true,
                    lineGap = 0
                } = options;

                if (fill) doc.save().rect(x, rowY, w, h).fill(fill).restore();

                doc.save()
                    .rect(x, rowY, w, h)
                    .strokeColor('#D9D9D9')
                    .lineWidth(0.25)
                    .stroke()
                    .restore();

                doc.font(boldText ? bold : font)
                    .fontSize(fontSize)
                    .fillColor(color)
                    .text(String(value || '-'), x + 1.2, rowY + 2, {
                        width: w - 2.4,
                        height: h - 3,
                        ellipsis,
                        align,
                        lineGap
                    });
            };

            const drawBreakdownCell = (x, rowY, w, h, breakdown, options = {}) => {
                const {
                    fill = null,
                    fontSize = 5.7,
                    color = '#000',
                    boldText = true,
                    paddingTop = 1.8,
                    paddingBottom = 1.7,
                    labelWidth = Math.max(16, w * 0.48)
                } = options;

                if (fill) doc.save().rect(x, rowY, w, h).fill(fill).restore();

                doc.save()
                    .rect(x, rowY, w, h)
                    .strokeColor('#D9D9D9')
                    .lineWidth(0.25)
                    .stroke()
                    .restore();

                const parts = Array.isArray(breakdown?.parts) ? breakdown.parts.slice(0, 4) : [];
                const usableHeight = Math.max(1, h - paddingTop - paddingBottom);
                const lineHeight = Math.max(
                    fontSize + 1.1,
                    usableHeight / Math.max(parts.length, 1)
                );

                parts.forEach((part, index) => {
                    const lineY = rowY + paddingTop + index * lineHeight;
                    doc.font(boldText ? bold : regular)
                        .fontSize(fontSize)
                        .fillColor(color)
                        .text(part.label, x + 1.6, lineY, {
                            width: labelWidth,
                            height: lineHeight,
                            ellipsis: true,
                            align: 'left'
                        });

                    doc.font(boldText ? bold : regular)
                        .fontSize(fontSize)
                        .fillColor(color)
                        .text(reviewHours(part.value), x + 1.6, lineY, {
                            width: w - 3.2,
                            height: lineHeight,
                            ellipsis: true,
                            align: 'right'
                        });
                });
            };

            const drawTotalsBreakdownCell = (x, rowY, w, h, breakdown, options = {}) => {
                const {
                    fill = null,
                    totalFontSize = 10.2,
                    detailFontSize = 5.7,
                    color = '#000',
                    paddingTop = 2.2,
                    labelWidth = Math.max(19, w * 0.5)
                } = options;

                if (fill) doc.save().rect(x, rowY, w, h).fill(fill).restore();

                doc.save()
                    .rect(x, rowY, w, h)
                    .strokeColor('#D9D9D9')
                    .lineWidth(0.25)
                    .stroke()
                    .restore();

                doc.font(bold)
                    .fontSize(totalFontSize)
                    .fillColor(color)
                    .text(reviewHours(breakdown?.total || 0), x + 1.6, rowY + paddingTop, {
                        width: w - 3.2,
                        height: totalFontSize + 2,
                        ellipsis: true,
                        align: 'right'
                    });

                const parts = Array.isArray(breakdown?.parts) ? breakdown.parts.slice(0, 4) : [];
                const detailsTop = rowY + paddingTop + totalFontSize + 3.6;
                const usableHeight = Math.max(1, rowY + h - 2.2 - detailsTop);
                const lineHeight = Math.max(
                    detailFontSize + 1.2,
                    usableHeight / Math.max(parts.length, 1)
                );

                parts.forEach((part, index) => {
                    const lineY = detailsTop + index * lineHeight;
                    doc.font(bold)
                        .fontSize(detailFontSize)
                        .fillColor(color)
                        .text(part.label, x + 1.6, lineY, {
                            width: labelWidth,
                            height: lineHeight,
                            ellipsis: true,
                            align: 'left'
                        });

                    doc.font(bold)
                        .fontSize(detailFontSize)
                        .fillColor(color)
                        .text(reviewHours(part.value), x + 1.6, lineY, {
                            width: w - 3.2,
                            height: lineHeight,
                            ellipsis: true,
                            align: 'right'
                        });
                });
            };

            const drawTableHeader = (options = {}) => {
                const labelsOverride = Array.isArray(options.labelsOverride)
                    ? options.labelsOverride
                    : null;
                newPageIfNeeded(27);
                let x = x0;
                const h = 26;
                doc.rect(x0, y, tableWidth, h).fill('#212529');
                doc.font(bold).fontSize(7.2).fillColor('#FFF');
                cols.forEach(([label, w], index) => {
                    const headerLabel = labelsOverride ? (labelsOverride[index] ?? label) : label;
                    doc.text(headerLabel, x + 1, y + 3.5, {
                        width: w - 2,
                        height: h - 7,
                        align: 'center',
                        lineGap: -0.2,
                        ellipsis: false
                    });
                    x += w;
                });
                y += h;
            };

            const drawEmployeeTotalsSummaryTableHeader = () => {
                const labels = cols.map(([label]) => label);
                labels[0] = 'Εργαζόμενος';
                labels[1] = '';
                labels[2] = '';
                labels[3] = '';
                drawTableHeader({ labelsOverride: labels });
            };

            let currentBranch = null;
            let currentEmployee = null;
            let currentEmployeeKodikos = '';
            let employeeTotals = createReviewTotals();
            let branchTotals = createReviewTotals();
            let printedEmployees = 0;
            let branchHeaderPending = false;
            const grandTotals = createReviewTotals();
            const employeeTotalsSummary = [];
            let currentEmployeePolicyRows = [];

            const drawEmployeePolicyTable = () => {
                if (currentEmployeePolicyRows.length === 0) return;
                const policyCols = [
                    ['Εβδομάδα Δευτέρα–Κυριακή', 76], ['Χαρακτηρισμός', 52],
                    ['Πηγή', 38], ['Κατάσταση / σοβαρότητα', 92],
                    ['6η ώρες / %', 47], ['Παράν. καν.', 38], ['Νύχτα', 34],
                    ['Κυρ./αργ.', 40], ['Κυρ./αργ. νύχτα', 45], ['Σύνολο', 36],
                    ['Αιτιολογία / warnings', 100]
                ];
                const policyScale = tableWidth / policyCols.reduce((sum, [, width]) => sum + width, 0);
                const scaled = policyCols.map(([label, width]) => [label, width * policyScale]);
                newPageIfNeeded(29);
                doc.rect(x0, y, tableWidth, 11).fill('#5B2C6F');
                doc.font(bold).fontSize(6.5).fillColor('#FFF')
                    .text('Πολιτική v2 — εβδομάδα Δευτέρα έως Κυριακή', x0 + 3, y + 2.5, { width: tableWidth - 6 });
                y += 11;
                let x = x0;
                scaled.forEach(([label, width]) => {
                    drawCell(x, y, width, 18, label, { fill: '#E8DAEF', fontSize: 5.4, boldText: true, align: 'center', ellipsis: false });
                    x += width;
                });
                y += 18;
                currentEmployeePolicyRows.forEach((row) => {
                    const note = row.policy?.note || '';
                    const values = [
                        `${row.policy?.weekStart || ''} – ${row.policy?.weekEnd || ''}`,
                        row.policy?.classificationLabel, row.policy?.sourceLabel,
                        [row.policy?.statusLabel, row.policy?.severity].filter(Boolean).join('\n'),
                        row.policy?.classification === 'SIXTH' ? `${reviewHours(row.policy.sixthDayHours)} / ${row.policy.sixthDayRate ?? '-'}%` : '-',
                        reviewHours(row.illegalOvertime?.normal), reviewHours(row.illegalOvertime?.night),
                        reviewHours(row.illegalOvertime?.holiday), reviewHours(row.illegalOvertime?.holidayNight),
                        reviewHours(row.illegalOvertime?.total), note || '-'
                    ];
                    doc.font(regular).fontSize(5.2);
                    const rowH = Math.max(17, doc.heightOfString(String(note || '-'), { width: scaled.at(-1)[1] - 3 }) + 5);
                    newPageIfNeeded(rowH);
                    x = x0;
                    values.forEach((value, index) => {
                        drawCell(x, y, scaled[index][1], rowH, value, {
                            fontSize: 5.2, ellipsis: false,
                            fill: row.policy?.severity ? '#FFF3CD' : null,
                            align: index >= 4 && index <= 9 ? 'right' : 'left'
                        });
                        x += scaled[index][1];
                    });
                    y += rowH;
                });
                currentEmployeePolicyRows = [];
            };

            const cloneReviewTotalsForPdf = (sourceTotals = {}) => {
                const cloned = createReviewTotals();
                Object.keys(cloned).forEach((key) => {
                    cloned[key] = reviewNum(sourceTotals[key]);
                });
                return cloned;
            };

            const drawTotals = (label, totals, fill = '#E2F0D9', options = {}) => {
                const yperergasiaBreakdown = reviewPdfYperergasiaBreakdown(totals);
                const nomimiYperoriaBreakdown = reviewPdfNomimiYperoriaBreakdown(totals);
                const paranomiYperoriaBreakdown = reviewPdfParanomiYperoriaBreakdown(totals);
                const overtimeBreakdowns = {
                    9: yperergasiaBreakdown,
                    10: nomimiYperoriaBreakdown,
                    11: paranomiYperoriaBreakdown
                };
                const hasOvertimeBreakdown = Object.values(overtimeBreakdowns).some(
                    (breakdown) => breakdown?.needsBreakdown
                );

                const totalValueFontSize = options.totalValueFontSize || 10.2;
                const totalLabelFontSize = options.totalLabelFontSize || 7.2;
                const h = hasOvertimeBreakdown
                    ? options.breakdownHeight || 43
                    : Math.max(options.normalHeight || 19, 27);
                const movedToNewPage = newPageIfNeeded(h + 3);
                if (movedToNewPage && typeof options.afterPageBreak === 'function') {
                    options.afterPageBreak();
                }
                const rowY = y;
                doc.rect(x0, rowY, tableWidth, h).fill(fill);
                doc.rect(x0, rowY, tableWidth, h).strokeColor('#BFBFBF').lineWidth(0.25).stroke();
                doc.font(bold)
                    .fontSize(totalLabelFontSize)
                    .fillColor('#000')
                    .text(`${label}\n6ες ημέρες: ${totals.sixthDayCount || 0} | 7ες ημέρες: ${totals.seventhDayCount || 0} | Ώρες 6ης: ${reviewHours(totals.sixthDayHours)}`, x0 + 2, rowY + 3.4, {
                        width: cols.slice(0, 4).reduce((a, [, w]) => a + w, 0) - 4,
                        height: h - 5,
                        ellipsis: true
                    });

                const values = [
                    reviewHours(totals.ores_ergasias_apologistika),
                    reviewHours(totals.ores_apoysias_apologistika),
                    reviewHours(totals.ores_nyxtas_apologistika),
                    reviewHours(totals.argia),
                    reviewHours(totals.ores_prostheths_ergasias_apologistika),
                    reviewHours(yperergasiaBreakdown.total),
                    reviewHours(nomimiYperoriaBreakdown.total),
                    reviewHours(paranomiYperoriaBreakdown.total)
                ];

                let x = x0 + cols.slice(0, 4).reduce((a, [, w]) => a + w, 0);
                values.forEach((value, i) => {
                    const numericIndex = 4 + i;
                    const n = Number(String(value || 0).replace(',', '.'));
                    const w = cols[numericIndex][1];
                    const breakdown = overtimeBreakdowns[numericIndex];
                    const cellFill =
                        Number.isFinite(n) && n !== 0 ? numericPdfColors[numericIndex] : fill;

                    if (breakdown?.needsBreakdown) {
                        drawTotalsBreakdownCell(x, rowY, w, h, breakdown, {
                            fill: cellFill,
                            totalFontSize: totalValueFontSize,
                            detailFontSize: options.breakdownFontSize || 5.7,
                            color: numericTextColors[numericIndex] || '#000',
                            labelWidth: Math.max(19, w * 0.5)
                        });
                    } else {
                        drawCell(x, rowY, w, h, value, {
                            fill: cellFill,
                            font: bold,
                            fontSize: totalValueFontSize,
                            color: numericTextColors[numericIndex] || '#000',
                            align: 'right',
                            boldText: true,
                            ellipsis: true
                        });
                    }
                    x += w;
                });

                if (options.strongBottomLine) {
                    doc.save()
                        .moveTo(x0, rowY + h)
                        .lineTo(x0 + tableWidth, rowY + h)
                        .strokeColor('#666666')
                        .lineWidth(0.9)
                        .stroke()
                        .restore();
                }

                y += h;
            };

            const drawBranchHeader = (branch) => {
                newPageIfNeeded(13);
                doc.rect(x0, y, tableWidth, 12).fill('#305496');
                doc.font(bold)
                    .fontSize(7.2)
                    .fillColor('#FFF')
                    .text(`Υποκατάστημα: ${branch}`, x0 + 3, y + 3, {
                        width: tableWidth - 6
                    });
                y += 12;
            };

            const drawEmployeeDeviations = (kodikos) => {
                const employeeDeviations =
                    deviationsByKodikos.get(String(kodikos || '').trim()) || [];
                if (employeeDeviations.length === 0) return;

                newPageIfNeeded(24);
                doc.rect(x0, y, tableWidth, 12).fill('#FFF3CD');
                doc.font(bold)
                    .fontSize(7)
                    .fillColor('#7F3300')
                    .text('Αποκλίσεις εβδομαδιαίων ρεπό', x0 + 3, y + 3, { width: tableWidth - 6 });
                y += 12;

                employeeDeviations.forEach((dev) => {
                    const lines = [
                        `${reviewDateWithDay(dev.week_apo)} - ${reviewDateWithDay(dev.week_eos)} | Αναμ.: ${dev.expected_repo} | Πραγμ.: ${dev.actual_repo}`,
                        reviewDeviationProfileText(dev),
                        reviewDeviationNoteText(dev)
                    ].filter(Boolean);
                    const text = lines.join('\n');

                    doc.font(dev.profile_changed_inside_week ? bold : regular).fontSize(6.1);
                    const textHeight = doc.heightOfString(text, {
                        width: tableWidth - 6,
                        lineGap: 0.45
                    });
                    const rowH = Math.max(18, textHeight + 7);
                    newPageIfNeeded(rowH + 1);

                    drawCell(x0, y, tableWidth, rowH, text, {
                        fill: dev.profile_changed_inside_week ? '#FFF3CD' : '#FFFFFF',
                        fontSize: 6.1,
                        color: '#000',
                        boldText: dev.profile_changed_inside_week,
                        ellipsis: false,
                        lineGap: 0.45
                    });
                    y += rowH;
                });
            };

            const drawEmployeeTotalsSummaryHeader = () => {
                newPageIfNeeded(43);
                doc.rect(x0, y, tableWidth, 14).fill('#305496');
                doc.font(bold)
                    .fontSize(8)
                    .fillColor('#FFF')
                    .text('Ανακεφαλαίωση συνόλων ανά εργαζόμενο', x0 + 3, y + 4, {
                        width: tableWidth - 6,
                        align: 'center'
                    });
                y += 14;
                drawEmployeeTotalsSummaryTableHeader();
            };

            const drawEmployeeTotalsSummaryPage = () => {
                if (employeeTotalsSummary.length === 0) return;

                addReviewPdfPage();
                drawEmployeeTotalsSummaryHeader();

                employeeTotalsSummary.forEach((entry) => {
                    const branchPart = entry.branch ? ` | Υποκ.: ${entry.branch}` : '';
                    drawTotals(
                        `Σύνολα εργαζομένου: ${entry.employee}${branchPart}`,
                        entry.totals,
                        '#E2F0D9',
                        {
                            breakdownHeight: 45,
                            normalHeight: 20,
                            breakdownFontSize: 5.8,
                            totalValueFontSize: 10.2,
                            totalLabelFontSize: 7.4,
                            strongBottomLine: true,
                            afterPageBreak: drawEmployeeTotalsSummaryHeader
                        }
                    );
                });
            };

            const closeEmployee = () => {
                if (!currentEmployee) return;
                drawEmployeePolicyTable();
                drawTotals(`Σύνολα εργαζομένου: ${currentEmployee}`, employeeTotals, '#E2F0D9', {
                    breakdownHeight: 45,
                    normalHeight: 20,
                    breakdownFontSize: 5.8,
                    totalValueFontSize: 10.2,
                    totalLabelFontSize: 7.4,
                    strongBottomLine: true
                });
                employeeTotalsSummary.push({
                    branch: currentBranch,
                    employee: currentEmployee,
                    kodikos: currentEmployeeKodikos,
                    totals: cloneReviewTotalsForPdf(employeeTotals)
                });
                drawEmployeeDeviations(currentEmployeeKodikos);
                employeeTotals = createReviewTotals();
            };

            const closeBranch = () => {
                if (!currentBranch) return;
                closeEmployee();
                drawTotals(`Σύνολα υποκαταστήματος: ${currentBranch}`, branchTotals, '#B7DEE8', {
                    breakdownHeight: 45,
                    normalHeight: 20,
                    breakdownFontSize: 5.8,
                    totalValueFontSize: 10.2,
                    totalLabelFontSize: 7.4,
                    strongBottomLine: true
                });
                branchTotals = createReviewTotals();
            };

            drawHeader();

            for (const row of rows) {
                const branch = row.exportYpokatasthma || '-';
                const employee = `${row.kodikos || ''} | ${row.employeeName || ''}`.trim();

                if (branch !== currentBranch) {
                    closeBranch();
                    currentBranch = branch;
                    currentEmployee = null;
                    currentEmployeeKodikos = '';
                    branchHeaderPending = true;
                }

                if (employee !== currentEmployee) {
                    closeEmployee();

                    if (printedEmployees > 0) {
                        doc.addPage({
                            size: 'A4',
                            layout: 'landscape',
                            margins: { top: 18, left: 10, right: 10, bottom: 18 }
                        });
                        y = doc.page.margins.top;
                        drawHeader();
                        branchHeaderPending = true;
                    } else {
                        newPageIfNeeded(39);
                    }

                    if (branchHeaderPending) {
                        drawBranchHeader(currentBranch);
                        branchHeaderPending = false;
                    }

                    currentEmployee = employee;
                    currentEmployeeKodikos = row.kodikos || '';

                    const employeeDeviations =
                        deviationsByKodikos.get(String(currentEmployeeKodikos || '').trim()) || [];
                    const changeBadge = employeeDeviations.some(
                        (dev) => dev.profile_changed_inside_week
                    )
                        ? '  |  ⚠ Αλλαγή όρων'
                        : '';

                    newPageIfNeeded(38);
                    doc.rect(x0, y, tableWidth, 12).fill('#D9EAF7');
                    doc.font(bold)
                        .fontSize(7)
                        .fillColor('#000')
                        .text(`Εργαζόμενος: ${employee}${changeBadge}`, x0 + 3, y + 3, {
                            width: tableWidth - 6
                        });
                    y += 12;
                    drawTableHeader();
                    printedEmployees += 1;
                }

                newPageIfNeeded(15);

                const programDisplay = reviewProgramDisplay(row);
                const apologistikoDisplay = reviewApologistikoDisplay(row);
                const yperergasiaBreakdown = reviewPdfYperergasiaBreakdown(row);
                const nomimiYperoriaBreakdown = reviewPdfNomimiYperoriaBreakdown(row);
                const paranomiYperoriaBreakdown = reviewPdfParanomiYperoriaBreakdown(row);
                const overtimeBreakdowns = {
                    9: yperergasiaBreakdown,
                    10: nomimiYperoriaBreakdown,
                    11: paranomiYperoriaBreakdown
                };

                const vals = [
                    reviewDateWithDay(row.hmeromhnia),
                    programDisplay.text,
                    reviewIntervals(row, 'cards_apo_ora', 'cards_eos_ora'),
                    apologistikoDisplay.text,
                    reviewHours(row.ores_ergasias_apologistika),
                    reviewHours(row.ores_apoysias_apologistika),
                    reviewHours(row.ores_nyxtas_apologistika),
                    reviewHours(reviewArgiaTotal(row)),
                    reviewHours(row.ores_prostheths_ergasias_apologistika),
                    reviewHours(yperergasiaBreakdown.total),
                    reviewHours(nomimiYperoriaBreakdown.total),
                    reviewHours(paranomiYperoriaBreakdown.total)
                ];

                const hasOvertimeBreakdown = Object.values(overtimeBreakdowns).some(
                    (breakdown) => breakdown?.needsBreakdown
                );
                const rowY = y;
                const rowH = hasOvertimeBreakdown ? 24 : 14;
                let x = x0;

                vals.forEach((value, index) => {
                    const w = cols[index][1];
                    const isNumeric = index >= 4;
                    const n = isNumeric ? Number(String(value || 0).replace(',', '.')) : 0;
                    const breakdown = overtimeBreakdowns[index];
                    let fill = null;
                    if (index === 1) fill = displayPdfFills[programDisplay.type] || null;
                    if (index === 3) fill = displayPdfFills[apologistikoDisplay.type] || null;
                    if (!fill && isNumeric && Number.isFinite(n) && n !== 0)
                        fill = numericPdfColors[index];

                    if (breakdown?.needsBreakdown) {
                        drawBreakdownCell(x, rowY, w, rowH, breakdown, {
                            fill,
                            fontSize: 5.7,
                            color: numericTextColors[index] || '#000',
                            boldText: true
                        });
                    } else {
                        drawCell(x, rowY, w, rowH, value, {
                            fill,
                            font: regular,
                            fontSize: 6.2,
                            color: isNumeric ? numericTextColors[index] || '#000' : '#000',
                            align: isNumeric ? 'right' : 'left',
                            boldText:
                                (isNumeric && Number.isFinite(n) && n !== 0) ||
                                programDisplay.type ||
                                apologistikoDisplay.type
                        });
                    }
                    x += w;
                });

                y += rowH;

                addReviewTotals(employeeTotals, row);
                addReviewTotals(branchTotals, row);
                addReviewTotals(grandTotals, row);
                currentEmployeePolicyRows.push(row);
            }

            closeBranch();
            drawTotals('Γενικά σύνολα', grandTotals, '#FFC000', {
                breakdownHeight: 45,
                normalHeight: 20,
                breakdownFontSize: 5.8,
                totalValueFontSize: 10.2,
                totalLabelFontSize: 7.4,
                strongBottomLine: true
            });
            drawEmployeeTotalsSummaryPage();

            const range = doc.bufferedPageRange();
            const footerLeftText = `(c) Copyright: www.WebPayrollSolutions.com  |  Ιωλκού 266α Βόλος  |  Τηλ. : 2421 0 56825  |  Κιν. : 697 20 12 650  |  eMail : support@WebPayrollSolutions.com`;
            for (let i = range.start; i < range.start + range.count; i++) {
                doc.switchToPage(i);
                const footerY = doc.page.height - doc.page.margins.bottom - 8;

                doc.font(regular)
                    .fontSize(5.5)
                    .fillColor('#666')
                    .text(footerLeftText, left, footerY, {
                        width: availableWidth * 0.82,
                        align: 'left',
                        ellipsis: true,
                        lineBreak: false
                    });

                doc.font(regular)
                    .fontSize(6)
                    .fillColor('#666')
                    .text(`Σελίδα ${i + 1} / ${range.count}`, left, footerY, {
                        width: availableWidth,
                        align: 'right',
                        lineBreak: false
                    });
            }

            doc.end();
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending && !res.headersSent) return res.status(409).json(pending);
            console.error('[exportProdhlomenaOrariaReviewPdf] ❌', error);
            if (!res.headersSent) {
                return res.status(500).json({
                    success: false,
                    message: 'Σφάλμα κατά το export PDF.',
                    error: error.message
                });
            }
        }
    };

    static employmentPeriodCalculationDependencies = () => ({
            ATOMIC_REPO_TRANSFER_ROW_FIELDS,
            AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS,
            ErgazomenoiModel,
            IstorikoProslhpseonAllagonModel,
            Models_A,
            ProdhlomenaOrariaModel,
            acquirePeriodCalculationOwnership,
            approvedLeaveCalculationRow,
            asDateOnlyUtc,
            assertCardsReceivedForCalculation,
            assertCriticalEmploymentDecisionRole,
            assertWeeklyRepoTransferApplyIndexesReady,
            automaticRepoTransferCallbacks,
            borrowedProfileEmployeeKey,
            buildAtomicRepoTransferPolicyPreviewProjection,
            buildEmploymentDailyPreliminaryUpdate,
            buildHrSelectableLeaveCategoryQuery,
            buildNoCardsDisplayContext,
            buildStage1EffectiveHolidayDailyCalculationUpdate,
            chunkArray,
            completeCalculationPipeline,
            completeHistoricalReconstruction,
            dateKeyUtc,
            deriveApprovedHourlyLeave,
            deriveApprovedTimeShift,
            endOfWeekSundayUtc,
            failHistoricalReconstruction,
            finalizedEmployeeFilter,
            getPayrollDailyWorkMinutes,
            getWeekKeyMonday,
            getWeeklyRepoTransferApplyRuntimeState,
            getWorkTimeRules,
            isDateInsideRange,
            isDateWithinEmploymentPeriod,
            isRegularWorkingDayForOverwork,
            listActiveReusablePolicyDecisionRecords,
            loadAppliedRepoTransferProtectionContext,
            mongoose,
            normalizeZeroLengthCardPairs,
            preloadBorrowedEmploymentProfileContexts,
            preloadEffectiveHolidayContextProvider,
            readOperationalHistory,
            releasePeriodCalculationOwnership,
            runPossibleLeaveRepoAutoRuntime,
            runWeeklyRepoPostCheck,
            runWithPeriodCalculationWriteFence,
            scheduledWorkingDay,
            startOfWeekMondayUtc,
            temporalProfile,
            validateApplySession
    });

    static calcApasxolhseisPeriodoy = async (req, res) => {
        const { createEmploymentPeriodCalculationService } = require('../../services/ergazomenoi/employmentPeriodCalculationService');
        const calculate = createEmploymentPeriodCalculationService(erganhController.employmentPeriodCalculationDependencies());
        const outcome = await calculate({ input: req.body,
            accessScope: req.programmataAccessScope, actorSession: req.session,
            resolvePeriodScope: branch => activeEmploymentReviewPeriodScope(req, branch) });
        return res.status(outcome.statusCode).json(outcome.result);
    };

    // Stored facts only, on the same authenticated/form-authorized read route.
    static readWeeklyHrStoredDays = async (req,res) => {
        res.setHeader('Cache-Control','no-store');
        try {
            const week=normalizeNaturalWeek(req.query.week_start,req.query.week_end);
            const employeeId=String(req.query.employee_id || '').trim();
            const branch=String(req.query.ypokatasthma || '').trim().padStart(4,'0');
            const dates=[...new Set(String(req.query.missing_dates || '').split(','))];
            if (!mongoose.isValidObjectId(employeeId) || !/^\d{4}$/.test(branch) ||
                !dates.length || dates.length>7 || dates.some(date=>!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
                    dateKeyUtc(date)!==date || date<week.startKey || date>week.endKey))
                throw weeklyHrApiError('INVALID_WEEK_SCOPE',400,'Η εβδομάδα ή οι ημέρες δεν είναι έγκυρες.');
            const base={team:req.session.userTeam,company_kod:String(req.session.companyInUse || ''),ypokatasthma:branch};
            const [period,branchRecord,employee]=await Promise.all([
                PeriodsModel.findOne({xrhsh:req.session.yearInUse,kodikos:req.session.periodInUse}).select('apo eos').read('primary').lean(),
                YpokatasthmataModel.findOne({team:base.team,companykod_object:base.company_kod,kodikos:branch}).select('_id').read('primary').lean(),
                ErgazomenoiModel.findOne(finalizedEmployeeFilter({...base,_id:employeeId})).select('_id kodikos eponymo onoma').read('primary').lean()
            ]);
            if (!branchRecord || !employee) throw weeklyHrApiError('WEEKLY_HR_EMPLOYEE_NOT_FOUND',404,'Ο εργαζόμενος δεν βρέθηκε στο ενεργό παράρτημα.');
            if (!period?.apo || !period?.eos || week.end<new Date(period.apo) || week.start>new Date(period.eos))
                throw weeklyHrApiError('INVALID_WEEK_SCOPE',400,'Η εβδομάδα δεν ανήκει στο πλαίσιο της ενεργής περιόδου.');
            if (req.query.employee_kodikos && String(req.query.employee_kodikos)!==String(employee.kodikos))
                throw weeklyHrApiError('WEEKLY_HR_EMPLOYEE_NOT_FOUND',409,'Τα στοιχεία ταυτότητας του εργαζομένου άλλαξαν.');
            const fields=['team','company_kod','ypokatasthma','kodikos','hmeromhnia','updatedAt','ergani_pipeline',
                'kathgoria_ergasias','repo','adeia','astheneia','kathgoria_adeias','argia','apologistiko_biblio',
                'kathgoria_ergasias_apologistika','repo_apologistika','adeia_apologistika','astheneia_apologistika',
                'apousia_apologistika','kathgoria_adeias_apologistika','argia_apologistika','is_locked'];
            for (const prefix of ['', 'cards_', 'apologistika']) for (const n of [1,2,3])
                for (const side of ['apo','eos']) fields.push(prefix==='apologistika' ? `${side}_ora_0${n}_apologistika` : `${prefix}${side}_ora_0${n}`);
            const scope={...base,kodikos:employee.kodikos};
            const [,rows]=await Promise.all([
                assertErganiScopeCurrent(ProdhlomenaOrariaModel,{...scope,hmeromhnia:mongoose.trusted({$gte:week.start,$lte:week.end})}),
                ProdhlomenaOrariaModel.find({...scope,hmeromhnia:mongoose.trusted({$in:dates.map(date=>new Date(`${date}T00:00:00.000Z`))})})
                    .select(fields.join(' ')).sort({hmeromhnia:1}).read('primary').lean()
            ]);
            assertErganiResultsCurrent(rows);
            return res.json({success:true,read_only:true,scope:{...base,employee_id:String(employee._id),employee_kodikos:employee.kodikos,
                week_start:week.startKey,week_end:week.endKey},employee_name:`${employee.eponymo || ''} ${employee.onoma || ''}`.trim(),rows});
        } catch(error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error,'WEEKLY_STORED_DAYS_READ_FAILED',{readOnly:true}));
        }
    };

    static getWeeklyHrWorkflowStage1 = async (req, res) => {
        if (req.query.read_only_week === 'true') return erganhController.readWeeklyHrStoredDays(req,res);
        try {
            const actualPeriod = await activeEmploymentReviewPeriodScope(req, req.query.ypokatasthma);
            const input = { ...req.query, period_start: dateKeyUtc(actualPeriod.period_start),
                period_end: dateKeyUtc(actualPeriod.period_end) };
            const storedRead = await loadStoredFinalizedReview(req, input);
            if (storedRead?.projection) return res.json(storedStage1Payload(storedRead.projection, input));
            const presentationSnapshot = await loadFinalizedWeeklyHrPresentationSnapshot(
                req, input);
            const context = await loadWeeklyHrContext({ req, input,
                presentationSnapshot, allowDeferredPresentation: true, presentationOnly: true });
            await assertActiveEmploymentReviewPeriodPresentationReadable(
                req, context.base.ypokatasthma, {
                    kind: 'WEEKLY_CONTEXT', start: context.week.start, end: context.week.end,
                    authoritativeRowDates: context.rows.filter((row) =>
                        context.employmentDateScope?.authoritative_date_set?.includes(
                            dateKeyUtc(row.hmeromhnia)
                        )).map((row) => row.hmeromhnia),
                    requiredAuthoritativeDates:
                        context.employmentDateScope?.authoritative_date_set || null,
                    periodStart: input.period_start,
                    periodEnd: input.period_end
                });
            const state = await ApasxoliseisWeeklyHrWorkflowStateModel.findOne({
                ...context.base, employee_id: context.employee._id,
                week_start: context.week.start, week_end: context.week.end
            }).lean();
            const indexState = await getWeeklyHrWorkflowIndexState();
            const projection = buildWeeklyHrWorkflowProjection({ weekRows: context.rows,
                effectiveProfile: context.effectiveProfile,
                effectiveProfilesByDate: context.effectiveProfilesByDate,
                persistedStage1State: state?.stage1 || null, indexState,
                period_scope: context.employmentDateScope,
                employment_date_scope: context.employmentDateScope,
                companySettings: context.companySettings,
                scope: { ...context.base, employee_id: context.employee._id },
                expected_date_keys:
                    context.employmentDateScope?.employment_owned_dates || null });
            const periodScope = context.employmentDateScope?.context_only_dates?.length
                ? context.periodScope : null;
            const stage3Audits = state?.stage3 ? await
                ApasxoliseisWeeklyHrWorkflowAuditModel.find({ ...context.base,
                    employee_id: context.employee._id,
                    week_start: context.week.start, week_end: context.week.end,
                    action: 'STAGE3_DAILY_RESOLVED' })
                    .select('decision_date action prodhlomena_oraria_id final_classification performed_at').lean() : [];
            const lifecycleInput = {
                weekRows: context.rows.map((row) => ({ ...row,
                    team: context.base.team,
                    company_kod: context.base.company_kod })),
                effectiveProfile: context.effectiveProfile,
                effectiveProfilesByDate: context.effectiveProfilesByDate,
                persistedStage1State: state?.stage1 || null,
                persistedStage2State: state?.stage2 || null,
                persistedStage3State: state?.stage3 || null,
                stage3AuditDecisionDates: stage3Audits.map((audit) => audit.decision_date),
                scope: { ...context.base, employee_id: context.employee._id,
                    employee_kodikos: context.employee.kodikos,
                    week_start: context.week.start, week_end: context.week.end },
                periodScope,
                employmentDateScope: context.employmentDateScope,
                companySettings: context.companySettings
            };
            const lifecycleProjection = presentationSnapshot
                ? buildFinalizedWeeklyHrLifecyclePresentation(
                    buildWeeklyHrLifecycleProjection(lifecycleInput))
                : await buildWeeklyLifecycleWithStage2State({
                    projectionInput: lifecycleInput,
                    buildProjection: buildWeeklyHrLifecycleProjection,
                    loadStage2State: async () => {
                        const batch = await loadWeeklyRepoTransferDecisionBatch({
                            session: req.session,
                            filters: { apo_hmeromhnia: context.week.startKey,
                                eos_hmeromhnia: context.week.endKey,
                                ypokatasthma: context.base.ypokatasthma,
                                kodikos: context.employee.kodikos }
                        });
                        return resolveWeeklyRepoTransferStage2StateFromPreparedBatch({
                            records: batch.records || [], scope: {
                                employee_kodikos: context.employee.kodikos,
                                week_start: context.week.startKey,
                                week_end: context.week.endKey }
                        });
                    }
                });
            const stage1HolidayContext = await loadAuthoritativeStage1HolidayContext({
                    team: context.base.team,
                    companyId: context.base.company_kod,
                    etos: String(context.week.start.getUTCFullYear()),
                    periodStart: context.week.start,
                    periodEnd: context.week.end,
                    presentationSnapshot,
                    loadHolidayContext: buildNoCardsDisplayContext
                });
            const stage1DailyPresentation = context.rows.map((row) => {
                const rowDate = dateKeyUtc(row.hmeromhnia);
                const dailyProfile = context.effectiveProfilesByDate[rowDate] ||
                    context.effectiveProfile;
                const employmentType = normalizeReviewEmploymentType(
                    dailyProfile?.kathestos_apasxolhshs ?? dailyProfile?.typos_apasxolhshs
                );
                const actualFacts = resolveStage3DailyActualWorkFacts(row, {
                    companySettings: context.companySettings
                });
                const holidayRecord = stage1HolidayContext.argiesByDateKey
                    .get(rowDate);
                const holidayEligibility = resolveAuthoritativeHolidayClassification({
                    row,
                    ...stage1HolidayEligibilityContext(holidayRecord,
                        stage1HolidayContext.companyFlags)
                });
                const intervals = (prefix) => [1, 2, 3].map((index) => ({
                    start: String(row?.[`${prefix}apo_ora_0${index}`] || ''),
                    end: String(row?.[`${prefix}eos_ora_0${index}`] || '')
                })).filter((item) => item.start || item.end);
                return { date: rowDate, employment_type: employmentType,
                    employment_label: employmentType === '0' ? 'Πλήρης'
                        : employmentType === '1' ? 'Μερική'
                            : employmentType === '2' ? 'Εκ περιτροπής / Μερική' : 'Άγνωστο',
                    declared_intervals: intervals(''),
                    declared_hours: actualFacts.declaredWorkHours,
                    actual_work_hours: actualFacts.actualWorkHours,
                    card_intervals: intervals('cards_'),
                    card_hours: actualFacts.cardHours,
                    holiday_classification_eligible: holidayEligibility.eligible,
                    current_apologistiko_classification:
                        row.apousia_apologistika === true ? 'ΑΠΟΥΣΙΑ'
                            : row.astheneia_apologistika === true ? 'ΑΣΘΕΝΕΙΑ'
                                : row.adeia_apologistika === true ? 'ΑΔΕΙΑ'
                                    : String(row.kathgoria_ergasias_apologistika ||
                                        row.kathgoria_adeias_apologistika || '') };
            });
            return res.json({ success: true, scope: { ...context.base,
                employee_id: String(context.employee._id), employee_kodikos: context.employee.kodikos,
                week_start: context.week.startKey, week_end: context.week.endKey,
                ...(periodScope || {}) },
                employee_name: `${context.employee.eponymo || ''} ${context.employee.onoma || ''}`.trim(),
                rows: context.rows.map((row) => ({ ...row,
                    suspicious_short_card_interval: resolveStage3DailyActualWorkFacts(row, {
                        companySettings: context.companySettings
                    }).suspiciousShortCardInterval || null })),
                repo_undo_candidate_ids: stage3RepoUndoCandidateRowIds(context.rows, stage3Audits),
                read_warnings: context.readWarnings,
                stage1_daily_presentation: stage1DailyPresentation,
                stage1: state?.stage1 || null, ...projection,
                employment_date_scope: context.employmentDateScope,
                period_slice: lifecycleProjection.stages.stage1.period_slice,
                stage1_status: lifecycleProjection.stages.stage1.persisted_status,
                lifecycle_projection: lifecycleProjection });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'WEEKLY_HR_WORKFLOW_READ_FAILED', { readOnly: true }));
        }
    };

    static getWeeklyHrWorkflowStage1Bulk = async (req, res) => {
        try {
            const requestedScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : [];
            if (!requestedScopes.length || requestedScopes.length > 12000) {
                throw weeklyHrApiError('INVALID_STAGE1_BULK_SCOPE', 400,
                    'Απαιτείται μη κενή και εύλογου μεγέθους λίστα εβδομαδιαίων πεδίων.');
            }
            const actualPeriod = await activeEmploymentReviewPeriodScope(
                req, req.body.ypokatasthma
            );
            const periodStart = dateKeyUtc(actualPeriod.period_start);
            const periodEnd = dateKeyUtc(actualPeriod.period_end);
            const requestedCodes = [...new Set(requestedScopes.map(scope =>
                String(scope.employee_kodikos || '').trim()))];
            req.query = { ...req.query, ypokatasthma: req.body.ypokatasthma,
                ...(requestedCodes.length === 1 && /^\d+$/.test(requestedCodes[0])
                    ? { kodikos: requestedCodes[0] } : {}),
                apo_hmeromhnia: periodStart, eos_hmeromhnia: periodEnd };
            const storedRead = await loadStoredFinalizedReview(req);
            if (storedRead?.projection) return res.json({ success: true,
                payloads: requestedScopes.map(input => storedStage1Payload(storedRead.projection, input)) });
            const rows = await getReviewRowsForExport(req, { includeLifecycle: true,
                tolerateIncompleteLifecycle: true });
            if (rows.__storedStage1Payloads) return res.json({ success: true,
                payloads: requestedScopes.map(input => storedStage1Payload(
                    { payloads: rows.__storedStage1Payloads }, input)) });
            const lifecycleByWeek = rows.__lifecycleByWeek || new Map();
            const workflowStateByWeek = new Map((rows.__workflowStates || []).map((state) => [
                `${String(state.employee_kodikos || '').trim()}|${dateKeyUtc(state.week_start)}`,
                state
            ]));
            const stage3AuditDatesByEmployeeWeek =
                stage3AuditDecisionDatesByEmployeeWeek(rows.__workflowAudits || []);
            const rowsByWeek = new Map();
            const preparedRows = rows.__preparedPolicyContextRows || rows;
            await annotateWeeklyRestUndoEvidence(preparedRows);
            for (const row of preparedRows) {
                const key = `${String(row.kodikos || '').trim()}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`;
                if (!rowsByWeek.has(key)) rowsByWeek.set(key, []);
                rowsByWeek.get(key).push(row);
            }
            const requestedKeys = new Set(requestedScopes.map((requested) =>
                `${String(requested.employee_kodikos || '').trim()}|${dateKeyUtc(requested.week_start)}`));
            const preparedRowIds = [...rowsByWeek.entries()]
                .filter(([key]) => requestedKeys.has(key))
                .flatMap(([, weekRows]) => weekRows.map((row) => row._id).filter(Boolean));
            const preparedAudits = preparedRowIds.length
                ? await ProdhlomenaOrariaAuditModel.find({ team: req.session.userTeam,
                    company_kod: String(req.session.companyInUse || ''),
                    prodhlomena_oraria_id: mongoose.trusted({ $in: preparedRowIds }) })
                    .select('_id prodhlomena_oraria_id changedAt').lean() : [];
            const auditsByRowId = new Map();
            for (const audit of preparedAudits) {
                const rowId = String(audit.prodhlomena_oraria_id || '');
                if (!auditsByRowId.has(rowId)) auditsByRowId.set(rowId, []);
                auditsByRowId.get(rowId).push(audit);
            }
            const decisionsByEmployeeWeek = new Map();
            for (const decision of rows.__rawRepoTransferDecisions || []) {
                const key = `${String(decision.employee_kodikos || '').trim()}|${dateKeyUtc(decision.week_start)}`;
                if (!decisionsByEmployeeWeek.has(key)) decisionsByEmployeeWeek.set(key, []);
                decisionsByEmployeeWeek.get(key).push(decision);
            }
            const executionsByEmployeeWeek = new Map();
            for (const execution of rows.__rawRepoTransferExecutions || []) {
                const key = `${String(execution.employee_kodikos || '').trim()}|${dateKeyUtc(execution.week_start)}`;
                if (!executionsByEmployeeWeek.has(key)) executionsByEmployeeWeek.set(key, []);
                executionsByEmployeeWeek.get(key).push(execution);
            }
            let authorized = true;
            try { validateApplySession(req.session); } catch (_) { authorized = false; }
            let runtimeState = { enabled: false }; let applyIndexState = { ready: false };
            try { runtimeState = await getWeeklyRepoTransferApplyRuntimeState(); } catch (_) {}
            if (runtimeState.enabled) {
                try { applyIndexState = await getWeeklyRepoTransferApplyIndexState(); } catch (_) {}
            }
            const preparedStage2ByWeek = new Map();
            const preparedStage2ErrorsByWeek = new Map();
            for (const requested of requestedScopes) {
                const employeeCode = String(requested.employee_kodikos || '').trim();
                const weekStart = dateKeyUtc(requested.week_start);
                const key = `${employeeCode}|${weekStart}`;
                // Weekly repo transfer is not applicable to a partial employment week.
                // Its owned-date completeness and daily errors remain in the lifecycle.
                if (lifecycleByWeek.get(key)?.employment_date_scope?.is_full_natural_week === false) {
                    continue;
                }
                const weekRows = (rowsByWeek.get(key) || []).slice().sort((left, right) =>
                    dateKeyUtc(left.hmeromhnia).localeCompare(dateKeyUtc(right.hmeromhnia)));
                const weekEnd = dateKeyUtc(requested.week_end || endOfWeekSundayUtc(weekStart));
                const first = weekRows[0] || {};
                const effective = weekRows.at(-1) || {};
                const resolvedInput = buildWeeklyRepoTransferAtomicInputForPreparedWeek({
                    bucket: { team: req.session.userTeam,
                        companyKod: String(req.session.companyInUse || ''),
                        ypokatasthma: String(first.ypokatasthma || req.body.ypokatasthma || '')
                            .trim().padStart(4, '0'), employeeKodikos: employeeCode,
                        weekStart, weekEnd,
                        rows: weekRows.map((row) => ({ row, dateKey: dateKeyUtc(row.hmeromhnia) })) },
                    periodEndKey: weekEnd, asOfDateKey: dateKeyUtc(req.session.appDate),
                    holidayByDateKey: rows.__atomicHolidayContext?.argiesByDateKey || new Map(),
                    existingAuditCountByRowKey: new Map(weekRows.map((row) => [String(row._id),
                        (auditsByRowId.get(String(row._id)) || []).length])),
                    resolveEmploymentProfile: () => ({
                        typos_apasxolhshs: effective.effective_typos_apasxolhshs || '',
                        pososto_prosayxhshs_6hs_hmeras: effective.effective_sixth_day_rate,
                        hmeres_ergasias_ebdomadas: effective.effective_weekly_workdays,
                        mo_oron_hmerhsias_ergasias: Number(effective.effective_daily_hours || 0),
                        external_break_minutes: Number(effective.effective_external_break_minutes || 0),
                        eidikh_kathgoria_ergazomenoy: effective.effective_special_category || '',
                        eidikh_periptosh: effective.effective_special_case || '',
                        profile_source: effective.effective_profile_source || '',
                        resolution_blocked: effective.effective_profile_resolution_blocked === true,
                        resolution_reason: effective.effective_profile_resolution_reason || '',
                        profile_istoriko_id: effective.effective_profile_istoriko_id || null,
                        profile_effective_date: effective.effective_profile_date || null,
                        profile_changed_inside_week: new Set(weekRows.map((row) =>
                            String(row.effective_profile_istoriko_id || ''))).size > 1 })
                });
                if (resolvedInput.reason) {
                    preparedStage2ErrorsByWeek.set(key, resolvedInput.diagnostic);
                    continue;
                }
                const employee = rows.__employeeByCode?.get(employeeCode) || first;
                const histories = rows.__historyByCode?.get(employeeCode) || [];
                const resolved = resolveWeeklyRepoTransferDecisionFromPreparedWeek({
                    weeklyInput: resolvedInput.weeklyInput,
                    scope: { team: req.session.userTeam,
                        company_kod: String(req.session.companyInUse || ''),
                        company_kodikos: req.session.companyKodikos,
                        ypokatasthma: String(first.ypokatasthma || req.body.ypokatasthma || '')
                            .trim().padStart(4, '0') },
                    canonicalDecisionContext: { employee, history: histories,
                        audits: weekRows.flatMap((row) =>
                            auditsByRowId.get(String(row._id)) || []),
                        companyFlags: rows.__atomicHolidayContext?.companyFlags || {},
                        companyKodikos: rows.__atomicHolidayContext?.company_kodikos || '' },
                    decisions: decisionsByEmployeeWeek.get(key) || [],
                    executions: executionsByEmployeeWeek.get(key) || [],
                    applyProtection: { authorized, runtimeEnabled: runtimeState.enabled,
                        indexReady: applyIndexState.ready }, presentationStart: weekStart,
                    presentationEnd: weekEnd });
                if (resolved.record) preparedStage2ByWeek.set(key, resolved.record);
            }
            const indexState = await getWeeklyHrWorkflowIndexState();
            const payloads = [];
            for (const requested of requestedScopes) {
                const key = `${String(requested.employee_kodikos || '').trim()}|${dateKeyUtc(requested.week_start)}`;
                const lifecycleProjection = lifecycleByWeek.get(key);
                const weekRows = restrictWeeklyReviewRowsToEmploymentDates(
                    rowsByWeek.get(key) || [], lifecycleProjection?.employment_date_scope);
                if (!weekRows.length || !lifecycleProjection) continue;
                const state = workflowStateByWeek.get(key) || {};
                const stage1 = lifecycleProjection.stages?.stage1 || {};
                const effectiveProfilesByDate = Object.fromEntries(weekRows.map((row) => [
                    dateKeyUtc(row.hmeromhnia), weeklyHrStage2LifecycleProfileFromRow(row)
                ]));
                const effectiveProfile = effectiveProfilesByDate[
                    dateKeyUtc(weekRows.at(-1)?.hmeromhnia)
                ] || {};
                const periodSlice = lifecycleProjection.stages?.stage1?.period_slice || {};
                const employmentDateScope = lifecycleProjection.employment_date_scope || {
                    ...periodSlice,
                    employment_owned_dates: periodSlice.actionable_dates || [],
                    authoritative_date_set: [...new Set([
                        ...(periodSlice.actionable_dates || []),
                        ...(periodSlice.context_only_dates || [])
                    ])]
                };
                const workflow = buildWeeklyHrWorkflowProjection({ weekRows,
                    effectiveProfile, effectiveProfilesByDate,
                    persistedStage1State: state.stage1 || null, indexState,
                    period_scope: employmentDateScope,
                    employment_date_scope: employmentDateScope,
                    scope: lifecycleProjection.scope || requested,
                    companySettings: rows.__companySettings || {},
                    expected_date_keys: employmentDateScope.employment_owned_dates || null });
                let lifecycleWithStage2;
                try { lifecycleWithStage2 = buildWeeklyHrLifecycleProjection({ weekRows,
                    effectiveProfile, effectiveProfilesByDate,
                    persistedStage1State: state.stage1 || null,
                    persistedStage2State: state.stage2 || null,
                    persistedStage2DecisionState: preparedStage2ByWeek.get(key) || null,
                    stage2StateDiagnostic:
                        preparedStage2ErrorsByWeek.get(key)?.reason || null,
                    persistedStage3State: state.stage3 || null,
                    stage3AuditDecisionDates: stage3AuditDatesByEmployeeWeek.get(
                        `${String(state.employee_id || requested.employee_id || '')}|${dateKeyUtc(requested.week_start)}`) || [],
                    scope: lifecycleProjection.scope || requested,
                    periodScope: employmentDateScope.context_only_dates?.length
                        ? { period_start: periodStart, period_end: periodEnd } : null,
                    employmentDateScope,
                    companySettings: rows.__companySettings || {} });
                } catch (error) {
                    if (error?.code !== 'INCOMPLETE_NATURAL_WEEK') throw error;
                    payloads.push({ success: false, scope: requested,
                        code: 'INCOMPLETE_NATURAL_WEEK' });
                    continue;
                }
                const stage1DailyPresentation = weekRows.map((row) => {
                    const actualFacts = resolveStage3DailyActualWorkFacts(row, {
                        companySettings: rows.__companySettings || {}
                    });
                    const holidayEligibility = resolveAuthoritativeHolidayClassification({
                        row,
                        ...stage1HolidayEligibilityContext(
                            row.holiday_is_mandatory === true || row.holiday_is_optional === true ? {
                            description: row.holiday_description || '',
                            ypoxreotikh_argia: row.holiday_is_mandatory === true,
                            companyOperatesOnHoliday: row.holiday_company_operates === true
                            } : null)
                    });
                    const employmentType = normalizeReviewEmploymentType(
                        row.effective_kathestos_apasxolhshs ?? row.effective_typos_apasxolhshs
                    );
                    const intervals = (prefix) => [1, 2, 3].map((number) => ({
                        start: String(row?.[`${prefix}apo_ora_0${number}`] || ''),
                        end: String(row?.[`${prefix}eos_ora_0${number}`] || '')
                    })).filter((item) => item.start || item.end);
                    return { date: dateKeyUtc(row.hmeromhnia), employment_type: employmentType,
                        employment_label: employmentType === '0' ? 'Πλήρης'
                            : employmentType === '1' ? 'Μερική'
                                : employmentType === '2' ? 'Εκ περιτροπής / Μερική' : 'Άγνωστο',
                        declared_intervals: intervals(''), declared_hours: actualFacts.declaredWorkHours,
                        actual_work_hours: actualFacts.actualWorkHours,
                        card_intervals: intervals('cards_'), card_hours: actualFacts.cardHours,
                        holiday_classification_eligible: holidayEligibility.eligible,
                        current_apologistiko_classification:
                            row.apousia_apologistika === true ? 'ΑΠΟΥΣΙΑ'
                                : row.astheneia_apologistika === true ? 'ΑΣΘΕΝΕΙΑ'
                                    : row.adeia_apologistika === true ? 'ΑΔΕΙΑ'
                                        : String(row.kathgoria_ergasias_apologistika ||
                                            row.kathgoria_adeias_apologistika || '') };
                });
                const first = weekRows[0];
                payloads.push({ success: true, scope: { ...requested,
                    ...(employmentDateScope.context_only_dates?.length ? {
                        period_start: periodStart, period_end: periodEnd
                    } : {}),
                    employee_id: String(first.employee_id || requested.employee_id || ''),
                    employee_kodikos: String(first.kodikos || requested.employee_kodikos || '') },
                    employee_name: first.employeeName || `${first.eponymo || ''} ${first.onoma || ''}`.trim(),
                    read_warnings: (rows.__readWarnings || []).filter(warning =>
                        String(warning.employee_kodikos) === String(first.kodikos)),
                    rows: weekRows,
                    repo_undo_candidate_ids: stage3RepoUndoCandidateRowIds(weekRows, rows.__workflowAudits || []),
                    stage1_daily_presentation: stage1DailyPresentation,
                    stage1: state.stage1 || null, ...workflow,
                    period_slice: stage1.period_slice,
                    stage1_status: stage1.persisted_status,
                    lifecycle_projection: lifecycleWithStage2 });
            }
            return res.json({ success: true, payloads, read_warnings: rows.__readWarnings || [] });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'WEEKLY_HR_WORKFLOW_BULK_READ_FAILED', { readOnly: true }));
        }
    };

    static exportProdhlomenaOrariaReviewAuditDossierPdf = async (req, res) => {
        try {
            return await sendEmploymentReviewPdf(req, res, { dossier: true });
        } catch (error) {
            console.error('[exportProdhlomenaOrariaReviewAuditDossierPdf] ❌', error);
            if (!res.headersSent) return res.status(500).json({ success: false,
                message: 'Σφάλμα κατά τη δημιουργία του φακέλου ελέγχου.', error: error.message });
        }
    };

    static downloadCachedEmploymentReviewPdf = async (req, res) => {
        try {
            const result = await employmentReviewPdfCache.getEntry({
                previewId: req.params.previewId,
                sessionId: req.sessionID,
                userId: req.session?.userId
            });
            if (result.status === 'expired') {
                return res.status(410).json({ success: false,
                    message: 'Η προσωρινή έκδοση του PDF έχει λήξει. Δημιουργήστε ξανά την προεπισκόπηση.' });
            }
            if (result.status !== 'ok') {
                return res.status(404).json({ success: false,
                    message: 'Η προσωρινή έκδοση του PDF δεν είναι πλέον διαθέσιμη. Δημιουργήστε ξανά την προεπισκόπηση.' });
            }
            const { entry } = result;
            const binding = entry.sourceBinding;
            if (!binding || String(binding.scope.team) !== String(req.session.userTeam) ||
                String(binding.scope.company_kod) !== String(req.session.companyInUse)) {
                assertErganiRevisionMatches(null, '');
            }
            assertErganiRevisionMatches(binding.revision, await readReviewErganiSourceRevision(binding.scope));
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition',
                `attachment; filename="employment_review.pdf"; filename*=UTF-8''${encodeURIComponent(entry.fileName)}`);
            return fs.createReadStream(entry.filePath).pipe(res);
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending && !res.headersSent) return res.status(409).json(pending);
            console.error('[downloadCachedEmploymentReviewPdf] ❌', error);
            if (!res.headersSent) return res.status(500).json({ success: false,
                message: 'Αποτυχία λήψης της προσωρινής έκδοσης PDF.' });
        }
    };

    static completeWeeklyHrWorkflowStage1 = async (req, res) => {
        try {
            const result = await completeWeeklyHrStage1ForScope({
                req, input: req.body, requestId: req.body.request_id,
                reason: req.body.reason_or_notes
            });
            return res.json({ success: true, already_completed: result.idempotent === true, ...result });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'WEEKLY_HR_STAGE1_COMPLETION_FAILED'));
        }
    };

    static completeWeeklyHrWorkflowStage1Bulk = async (req, res) => {
        try {
            const actor = { user_id: req.session.userId, user_name:
                req.session.userName || req.session.username || String(req.session.userId || ''),
                role: req.session.userRole };
            const periodAccessResolver = createStage1BulkPeriodAccessResolver(
                (scope) => assertActiveEmploymentReviewPeriodReadable(req, scope.ypokatasthma)
            );
            const result = await completeWeeklyHrWorkflowStage1Bulk({
                scopes: req.body.scopes, reason_or_notes: req.body.reason_or_notes,
                bulk_request_id: req.body.bulk_request_id, actor,
                // Weeks share the active period fence. Serialize their writes so
                // initial period creation cannot invalidate sibling commands.
                concurrency: 1,
                completeOne: ({ scope, reason_or_notes, request_id }) =>
                    completeWeeklyHrStage1ForScope({ req, input: scope, requestId: request_id,
                        reason: reason_or_notes, indexesAlreadyChecked: true,
                        periodAccessResolver })
            });
            return res.json({ success: true, ...result });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'WEEKLY_HR_STAGE1_BULK_COMPLETION_FAILED'));
        }
    };

    static completeWeeklyHrWorkflowStage2 = async (req, res) => {
        try {
            await assertWeeklyHrWorkflowIndexesReady();
            const initial = await loadWeeklyHrStage2CompletionContext({ req, input: req.body });
            const periodAccess = await assertActiveEmploymentReviewPeriodReadable(
                req, initial.scope.ypokatasthma,
                { kind: 'WEEKLY_CONTEXT', start: initial.scope.week_start,
                    end: initial.scope.week_end,
                    authoritativeRowDates: initial.rows.map((row) => row.hmeromhnia) }
            );
            const runStage2Fence = periodAccess.state.effective_mode ===
                'HISTORICAL_RECONSTRUCTION_STALE'
                ? runWithStaleStage2MaterializationWriteFence : runWithPeriodWriteFence;
            const result = await completeWeeklyHrWorkflowStage2({ initialContext: initial,
                actor: { user_id: req.session.userId,
                    user_name: req.session.userName || req.session.username ||
                        String(req.session.userId || ''), role: req.session.userRole },
                reason_or_notes: req.body.reason_or_notes,
                request_id: req.body.request_id,
                loadFreshContext: ({ session }) =>
                    loadWeeklyHrStage2CompletionContext({ req, input: req.body, session }),
                loadPostWriteContext: ({ session }) =>
                    loadWeeklyHrStage2CompletionContext({ req, input: req.body, session }),
                transactionRunner: async (work) => (await runStage2Fence({
                    scope: periodAccess.scope, expectedToken: {
                        ...periodAccess.token,
                        write_fence_version: Number(periodAccess.state.write_fence_version || 0)
                    },
                    work: ({ session, state }) => work({ session,
                        period_control_version: Number(state?.version || 0),
                        period_write_fence_version: Number(state?.write_fence_version || 0) })
                })).result
            });
            return res.json({ success: true, ...result });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'WEEKLY_HR_STAGE2_COMPLETION_FAILED'));
        }
    };

    static previewWeeklyHrWorkflowStage2Bulk = async (req, res) => {
        try {
            const fingerprint = String(req.query.preview_fingerprint || '');
            if (req.query.details === '1') {
                const seedPage = stage2BulkStateCache.detailPageSeeds({
                    preview_fingerprint: fingerprint,
                    scope: stage2BulkRequestScope(req, req.query), page: req.query.page,
                    page_size: req.query.page_size });
                const batchScopes = seedPage.cachedSeeds.map(({ row_ids: _rowIds, ...seed }) => seed);
                const prepared = await loadWeeklyHrStage2BatchPreparedContexts({ req,
                    input: req.query, batchScopes, cachedSeeds: seedPage.cachedSeeds });
                const details = buildWeeklyHrStage2BulkDetails({ contexts: prepared.contexts,
                    cachedSeeds: seedPage.cachedSeeds, page_size: seedPage.page_size });
                return res.json({ success: true, preview_fingerprint: fingerprint,
                    details, page: seedPage.page, page_size: seedPage.page_size,
                    page_count: seedPage.page_count });
            }
            const pageResult = stage2BulkStateCache.exceptionPage({
                preview_fingerprint: fingerprint,
                scope: stage2BulkRequestScope(req, req.query),
                exception_page: req.query.exception_page });
            return res.json({ success: true, preview_fingerprint: fingerprint,
                ...pageResult });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'STAGE2_BULK_PREVIEW_FAILED', { readOnly: true }));
        }
    };

    static completeWeeklyHrWorkflowStage2Bulk = async (req, res) => {
        const responseStream = createWeeklyHrStage2BulkResponseStream(req, res);
        try {
            let prepared = null;
            const actor = { user_id: req.session.userId,
                user_name: req.session.userName || req.session.username ||
                    String(req.session.userId || ''), role: req.session.userRole };
            const batch = stage2BulkStateCache.batch({
                preview_fingerprint: req.body.expected_preview_fingerprint,
                continuation_token: req.body.continuation_token,
                scope: stage2BulkRequestScope(req, req.body) });
            const result = await completeWeeklyHrWorkflowStage2Bulk({ ...req.body, actor,
                batch_scopes: batch.scopes,
                onProgress: responseStream.requested
                    ? async (progress) => responseStream.progress(progress) : null,
                commonGuard: async () => {
                    await assertWeeklyHrWorkflowIndexesReady();
                    prepared = await loadWeeklyHrStage2BatchPreparedContexts({ req,
                        input: req.body, batchScopes: batch.scopes,
                        cachedSeeds: batch.cachedSeeds });
                },
                loadPreparedContexts: async () => prepared.contexts,
                completePreparedScope: async ({ context, request_id, reason_or_notes,
                    expected_scope_fingerprint, bulk_kind }) => {
                    const currentPreview = buildWeeklyHrStage2BulkPreview({ contexts: [context] });
                    const currentScope = currentPreview.safe_scope_ids[0];
                    const alreadyCompleted = currentPreview.already_resolved_count === 1 &&
                        (context?.workflowState?.stage2?.status === 'COMPLETED' ||
                            Boolean(context?.preparedStage2Record?.current_execution));
                    if ((!currentScope && !alreadyCompleted) || (currentScope &&
                        currentScope.scope_fingerprint !== expected_scope_fingerprint)) {
                        throw weeklyHrApiError(
                        'STAGE2_INPUT_CHANGED', 409,
                        'Τα authoritative δεδομένα του Stage 2 άλλαξαν.');
                    }
                    if (bulk_kind === 'SAFE_PAIR_TRANSFER') {
                        return completeBulkSafePairTransfer({ session: req.session, prepared,
                            context, request_id, reason_or_notes });
                    }
                    const runStage2Fence = prepared.periodAccess.state.effective_mode ===
                        'HISTORICAL_RECONSTRUCTION_STALE'
                        ? runWithStaleStage2MaterializationWriteFence : runWithPeriodWriteFence;
                    return completeWeeklyHrWorkflowStage2({ initialContext: context, actor,
                        reason_or_notes, request_id,
                        // Re-read daily evidence, historical terms and state in the
                        // write transaction; a prepared batch is only a preview.
                        loadFreshContext: ({ session }) => loadWeeklyHrStage2CompletionContext({
                            req, input: { ...req.body, ...context.scope }, session }),
                        loadPostWriteContext: ({ session }) => loadWeeklyHrStage2CompletionContext({
                            req, input: { ...req.body, ...context.scope }, session }),
                        transactionRunner: async (work) => {
                            const fenced = await runStage2Fence({
                                scope: prepared.periodAccess.scope, expectedToken: {
                                    ...prepared.periodAccess.token,
                                    write_fence_version: Number(prepared.periodAccess.state
                                        .write_fence_version || 0) },
                                indexGuard: null,
                                work: ({ session }) => work({ session }) });
                            prepared.periodAccess = { scope: prepared.periodAccess.scope,
                                state: fenced.state, token: fenced.token };
                            return fenced.result;
                        } });
                } });
            const response = { success: true, ...result,
                skipped_manual: batch.skipped_manual,
                processed_in_batch: batch.processed_in_batch,
                remaining: batch.remaining, has_more: batch.has_more,
                continuation_token: batch.continuation_token };
            if (responseStream.requested) {
                responseStream.result(response);
                return;
            }
            return res.json(response);
        } catch (error) {
            if (responseStream.error(error)) return;
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'WEEKLY_HR_STAGE2_BULK_COMPLETION_FAILED'));
        }
    };

    static saveWeeklyHrStage1DailyClassificationsBulk = async (req, res) => {
        try {
            const classificationPeriodStart = dateKeyUtc(req.body.period_start);
            const classificationPeriodEnd = dateKeyUtc(req.body.period_end);
            if (!classificationPeriodStart || !classificationPeriodEnd ||
                classificationPeriodStart > classificationPeriodEnd) {
                throw weeklyHrApiError('INVALID_STAGE1_CLASSIFICATION_PERIOD', 400,
                    'Μη έγκυρα όρια περιόδου για τον χαρακτηρισμό ημερών.');
            }
            const classificationScope = await activeEmploymentReviewPeriodScope(
                req, req.body.ypokatasthma
            );
            if (classificationPeriodStart !== dateKeyUtc(classificationScope.period_start) ||
                classificationPeriodEnd !== dateKeyUtc(classificationScope.period_end)) {
                throw weeklyHrApiError('STAGE1_CLASSIFICATION_PERIOD_SCOPE_MISMATCH', 409,
                    'Τα όρια χαρακτηρισμού δεν ταυτίζονται με την ενεργή περίοδο.');
            }
            // Stage 1 changes the same persisted facts used by reconstruction.
            // Validate every affected baseline BEFORE writing; then use the normal
            // authorized reconstruction pipeline once per changed period.
            assertCriticalEmploymentDecisionRole(req.session);
            const history = require('../../services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
            const Period = require('../../models/apasxoliseisPeriodControl');
            const targets = await ProdhlomenaOrariaModel.find({team:classificationScope.team,
                company_kod:classificationScope.company_kod,ypokatasthma:classificationScope.ypokatasthma,
                _id:mongoose.trusted({$in:(req.body.changes || []).map(change=>change.row_id)})}).select('_id hmeromhnia').lean();
            const touches = (control, dates) => {
                const window=history.dependencyWindow(control.period_start);
                return dates.some(date => (date>=dateKeyUtc(control.period_start) && date<=dateKeyUtc(control.period_end)) ||
                    (window.start && date>=dateKeyUtc(window.start) && date<=dateKeyUtc(window.end)));
            };
            const dates=targets.map(row=>dateKeyUtc(row.hmeromhnia));
            const controls=(await Period.find({team:classificationScope.team,company_kod:classificationScope.company_kod,
                ypokatasthma:classificationScope.ypokatasthma}).lean()).filter(control=>touches(control,dates));
            const periodScope=control=>({team:classificationScope.team,company_kod:classificationScope.company_kod,
                ypokatasthma:classificationScope.ypokatasthma,period_start:control.period_start,period_end:control.period_end});
            for(const control of controls) {
                if(control.status!=='OPEN' || control.frozen_snapshot_id || control.active_calculation_id)
                    throw weeklyHrApiError('PERIOD_PROTECTED',409,'Ο χαρακτηρισμός ημερών σταμάτησε επειδή επηρεάζεται προστατευμένη περίοδος. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε την κατάσταση της περιόδου. 2. Ζητήστε έλεγχο από τον υπεύθυνο.');
                if(control.historical_reconstruction_status!=='COMPLETED')continue;
                const fingerprints=await history.calculateHistoricalFingerprints({scope:periodScope(control)});
                if(['source','dependency','holiday_dependency','result'].some(kind=>control['historical_'+kind+'_fingerprint']!==fingerprints[kind+'_fingerprint']))
                    throw weeklyHrApiError('REASSESSMENT_BASELINE_INCONSISTENT',409,'Ο χαρακτηρισμός ημερών σταμάτησε επειδή η αποθηκευμένη ανακατασκευή δεν συμφωνεί με τα σημερινά στοιχεία. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε το ιστορικό αλλαγών. 2. Εκτελέστε εξουσιοδοτημένη επανεκτίμηση της επηρεαζόμενης περιόδου πριν συνεχίσετε. Αναφορά: REASSESSMENT_BASELINE_INCONSISTENT.');
            }
            const result = await saveStage1DailyClassificationsBulk({
                changes: req.body.changes,
                reason: req.body.reason,
                applyOne: async ({ row_id, classification, leave_category, updates, reason }) => {
                    let authoritativeTarget = await ProdhlomenaOrariaModel.findOne({ _id: row_id,
                        team: req.session.userTeam,
                        company_kod: String(req.session.companyInUse || ''),
                        ypokatasthma: classificationScope.ypokatasthma })
                        .select(REVIEW_SELECT_FIELDS).lean();
                    const targetDate = dateKeyUtc(authoritativeTarget?.hmeromhnia);
                    if (!targetDate || targetDate < classificationPeriodStart ||
                        targetDate > classificationPeriodEnd) {
                        throw weeklyHrApiError('STAGE1_DATE_OUTSIDE_ACTIONABLE_PERIOD', 409,
                            'Η ημερομηνία δεν αποτελεί στόχο εγγραφής της περιόδου.');
                    }
                    await assertReviewRowEmploymentDate({ req, row: authoritativeTarget });
                    if (['LEAVE', 'SICKNESS'].includes(classification)) {
                        const category = await Models_A.KathgoriesAdeiasModel.findOne({
                            kodikos: String(leave_category || '').trim(),
                            ...buildHrSelectableLeaveCategoryQuery()
                        }).select('_id').lean();
                        if (!category) throw weeklyHrApiError(
                            classification === 'SICKNESS'
                                ? 'SICKNESS_CATEGORY_INVALID' : 'LEAVE_CATEGORY_INVALID',
                            400, 'Επιλέξτε έγκυρη κατηγορία άδειας/ασθένειας.');
                        updates = buildStage1ClassificationUpdates({ classification,
                            kathgoria_adeias_apologistika: leave_category },
                        authoritativeTarget);
                    }
                    if (classification === 'HOLIDAY') {
                        authoritativeTarget = authoritativeTarget ||
                            await ProdhlomenaOrariaModel.findOne({ _id: row_id,
                                team: req.session.userTeam,
                                company_kod: String(req.session.companyInUse || '') })
                                .select(REVIEW_SELECT_FIELDS).lean();
                        if (!authoritativeTarget) throw weeklyHrApiError(
                            'DAILY_REVIEW_RECORD_NOT_FOUND', 404,
                            'Η ημερήσια εγγραφή δεν βρέθηκε.');
                        const holidayContext = await buildNoCardsDisplayContext({
                            team: req.session.userTeam,
                            companyId: req.session.companyInUse,
                            etos: String(new Date(authoritativeTarget.hmeromhnia).getUTCFullYear()),
                            periodStart: authoritativeTarget.hmeromhnia,
                            periodEnd: authoritativeTarget.hmeromhnia
                        });
                        const holidayRecord = holidayContext.argiesByDateKey.get(
                            dateKeyUtc(authoritativeTarget.hmeromhnia));
                        const eligibility = resolveAuthoritativeHolidayClassification({
                            row: authoritativeTarget,
                            ...stage1HolidayEligibilityContext(holidayRecord,
                                holidayContext.companyFlags)
                        });
                        if (!eligibility.eligible) throw weeklyHrApiError(
                            'STAGE1_HOLIDAY_NOT_AUTHORITATIVE', 409,
                            'Η ημέρα δεν πληροί τις προϋποθέσεις χαρακτηρισμού ως Αργία.');
                        updates = buildStage1ClassificationUpdates(
                            { classification: 'HOLIDAY' }, authoritativeTarget);
                    }
                    let statusCode = 200;
                    let payload;
                    await erganhController.updateProdhlomenaOrariaReviewRecord({
                        ...req,
                        params: { id: row_id },
                        body: { updates, reason }
                    }, {
                        status(code) { statusCode = code; return this; },
                        json(value) { payload = value; return value; }
                    });
                    if (statusCode >= 400 || !payload?.success) {
                        const error = new Error(payload?.message || 'Η ημερήσια αλλαγή δεν αποθηκεύτηκε.');
                        error.code = payload?.code || 'DAILY_CLASSIFICATION_FAILED';
                        error.statusCode = statusCode;
                        throw error;
                    }
                    const record = await ProdhlomenaOrariaModel.findOne({
                        _id: row_id,
                        team: req.session.userTeam,
                        company_kod: req.session.companyInUse
                    }).select(REVIEW_SELECT_FIELDS).lean();
                    if (!record) throw weeklyHrApiError('DAILY_REVIEW_RECORD_NOT_FOUND', 404,
                        'Η ενημερωμένη ημερήσια εγγραφή δεν βρέθηκε.');
                    return { unchanged: payload.message === 'Δεν υπήρχαν αλλαγές για αποθήκευση.', record };
                }
            });
            const savedIds=new Set(result.results.filter(item=>item.status==='SAVED').map(item=>String(item.row_id)));
            const savedDates=targets.filter(row=>savedIds.has(String(row._id))).map(row=>dateKeyUtc(row.hmeromhnia));
            const reassessed=[];
            for(const control of controls.filter(control=>control.historical_reconstruction_status==='COMPLETED' && touches(control,savedDates))) {
                const scope=periodScope(control),requestId='stage1-reassessment:'+require('node:crypto').randomUUID();
                try {
                    await history.authorizeHistoricalReconstruction({session:req.session,scope,reason:String(req.body.reason).trim(),requestId,confirmation:true});
                    const calculate=require('../../services/ergazomenoi/employmentPeriodCalculationService').createEmploymentPeriodCalculationService(erganhController.employmentPeriodCalculationDependencies());
                    const calculated=await calculate({input:{apo_hmeromhnia:dateKeyUtc(scope.period_start),eos_hmeromhnia:dateKeyUtc(scope.period_end),historical_reconstruction_request_id:requestId},
                        actorSession:req.session,resolvePeriodScope:async()=>scope,
                        accessScope:{effectiveTeam:scope.team,companyId:scope.company_kod,ypokatasthma:scope.ypokatasthma,dateRange:{startDate:new Date(scope.period_start),endDate:new Date(scope.period_end)}}});
                    if(calculated.statusCode>=400 || calculated.result?.success===false)throw Object.assign(new Error(calculated.result?.message || 'REASSESSMENT_FAILED'),{code:calculated.result?.code});
                    reassessed.push(dateKeyUtc(scope.period_start));
                } catch(error) {
                    return res.json({success:true,...result,reassessed_periods:reassessed,reassessment_pending:true,
                        message:'Οι χαρακτηρισμοί αποθηκεύτηκαν, αλλά η επανεκτίμηση δεν ολοκληρώθηκε. 1. Μην επαναλάβετε την αποθήκευση χαρακτηρισμών. 2. Εκτελέστε εξουσιοδοτημένη επανεκτίμηση των επηρεαζόμενων περιόδων. Αναφορά: '+(error.code || 'STAGE1_REASSESSMENT_PENDING')+'.'});
                }
            }
            return res.json({ success: true, ...result, reassessed_periods:reassessed });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'STAGE1_DAILY_CLASSIFICATION_BULK_FAILED'));
        }
    };

    static previewWeeklyHrStage3Bulk = async (req, res) => {
        if (req.body?.rest_workflow === true && req.body.prepare_items === true && Array.isArray(req.body.items)) {
            try {
                assertCriticalEmploymentDecisionRole(req.session);
                if (!req.body.items.length || req.body.items.length > 100) throw weeklyHrApiError('STAGE3_BULK_LIMIT_EXCEEDED',400,'Επιλέξτε από 1 έως 100 ημέρες.');
                const items=[];
                for (const item of req.body.items) {
                    const context=await erganhController.loadCrossPeriodRestDecisionContext({req,input:{...item,ypokatasthma:req.body.ypokatasthma,final_classification:item.final_classification || req.body.final_classification,leave_category:item.final_classification ? item.leave_category : req.body.leave_category,correction:req.body.correction}});
                    items.push({...item,expected_input_fingerprint:require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(context).fingerprint,
                        expected_stage3_version:Number(context.upstream.stage3_version||0)});
                }
                req={...req,body:{...req.body,items}};
            } catch(error) {return res.status(error.statusCode||409).json(reviewErrorResponse(error,'STAGE3_BULK_PREVIEW_FAILED',{readOnly:true}));}
        }
        if (req.body?.rest_workflow === true && Array.isArray(req.body?.items))
            return erganhController.runCrossPeriodRestWorkflow({ ...req, body: { ...req.body,
                request_id: req.body.bulk_request_id, reason: req.body.reason_or_notes,
                commit: false } }, res, 'CLASSIFY');
        try {
            await assertWeeklyHrWorkflowIndexesReady();
            let leaveCategoryLabel = '';
            if (['LEAVE', 'SICKNESS'].includes(
                String(req.body?.final_classification || '').trim().toUpperCase())) {
                const category = await Models_A.KathgoriesAdeiasModel.findOne({
                    kodikos: String(req.body?.leave_category || '').trim(),
                    ...buildHrSelectableLeaveCategoryQuery()
                }).select('kodikos perigrafh').lean();
                leaveCategoryLabel = category
                    ? `${category.kodikos} - ${category.perigrafh}` : '';
                if (!category) throw weeklyHrApiError('STAGE3_LEAVE_CATEGORY_INVALID', 400,
                    'Επιλέξτε έγκυρη κατηγορία άδειας/ασθένειας.');
            }
            const preview = await buildWeeklyHrStage3BulkPreview({ command: req.body,
                simulateSequential: true,
                requestScope: { team: req.session.userTeam,
                    company_kod: req.session.companyInUse }, leaveCategoryLabel,
                loadAuthoritativeContext: async (item, command) => {
                    const input = { ...item, ypokatasthma: command.ypokatasthma,
                        period_start: command.period_start, period_end: command.period_end };
                    const initial = await loadWeeklyHrStage3DecisionContext({ req, input });
                    await assertActiveEmploymentReviewStage3DayWritable(req, initial, input);
                    return initial;
                } });
            return res.json({ success: true, ...preview });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'STAGE3_BULK_PREVIEW_FAILED', { readOnly: true }));
        }
    };

    static applyWeeklyHrStage3Bulk = async (req, res) => {
        if (req.body?.rest_workflow === true && Array.isArray(req.body?.items))
            return erganhController.runCrossPeriodRestWorkflow({ ...req, body: { ...req.body,
                request_id: req.body.bulk_request_id, reason: req.body.reason_or_notes,
                commit: true } }, res, 'CLASSIFY');
        try {
            await assertWeeklyHrWorkflowIndexesReady();
            const command = normalizeStage3BulkApplyCommand(req.body);
            if (['LEAVE', 'SICKNESS'].includes(command.final_classification)) {
                const category = await Models_A.KathgoriesAdeiasModel.findOne({
                    kodikos: command.leave_category,
                    ...buildHrSelectableLeaveCategoryQuery()
                }).select('_id').lean();
                if (!category) throw weeklyHrApiError('STAGE3_LEAVE_CATEGORY_INVALID', 400,
                    'Επιλέξτε έγκυρη κατηγορία άδειας/ασθένειας.');
            }
            const actor = { user_id: req.session.userId,
                user_name: req.session.userName || req.session.username ||
                    String(req.session.userId || ''), role: req.session.userRole };
            const requestScope = { team: req.session.userTeam,
                company_kod: req.session.companyInUse };
            const prior = await inspectStage3BulkIdempotency({ command: req.body,
                requestScope, actor });
            if (prior) return res.json({ success: true, ...prior });
            const firstInput = { ...command.items[0], ypokatasthma: command.ypokatasthma,
                period_start: command.period_start, period_end: command.period_end };
            const initial = await loadWeeklyHrStage3DecisionContext({ req, input: firstInput });
            const periodAccess = await assertActiveEmploymentReviewStage3DayWritable(
                req, initial, firstInput
            );
            const runFence = periodAccess.state.effective_mode ===
                'HISTORICAL_RECONSTRUCTION_STALE'
                ? runWithStaleStage3ResolutionWriteFence : runWithPeriodWriteFence;
            const loadContext = (item, bulkCommand, { session } = {}) =>
                loadWeeklyHrStage3DecisionContext({ req, session, input: { ...item,
                    ypokatasthma: bulkCommand.ypokatasthma,
                    period_start: bulkCommand.period_start,
                    period_end: bulkCommand.period_end } });
            const result = await applyWeeklyHrStage3Bulk({ command: req.body,
                requestScope, actor,
                loadAuthoritativeContext: loadContext,
                runAtomic: (work) => runFence({ scope: periodAccess.scope,
                    expectedToken: { ...periodAccess.token,
                        write_fence_version: Number(periodAccess.state.write_fence_version || 0) },
                    work: ({ session, state }) => work({ session,
                        period_control_version: Number(state?.version || 0),
                        period_write_fence_version: Number(state?.write_fence_version || 0) })
                }).then((fenced) => fenced.result),
                resolveOne: ({ item, command: bulkCommand, current, actor,
                    request_id, command_identity, expected_input_fingerprint,
                    expected_stage3_version, envelope }) => executeWeeklyHrStage3Day({
                    initialContext: current,
                    expected_input_fingerprint, expected_stage3_version,
                    final_classification: bulkCommand.final_classification,
                    leave_category: bulkCommand.leave_category,
                    reason_or_notes: bulkCommand.reason_or_notes, request_id,
                    command_identity, actor,
                    loadFreshContext: ({ session }) => loadContext(item, bulkCommand, { session }),
                    loadPostWriteContext: ({ session }) => loadContext(item, bulkCommand, { session }),
                    transactionRunner: (work) => work(envelope)
                }) });
            return res.json({ success: true, ...result });
        } catch (error) {
            return res.status(error.statusCode || 500).json({
                ...reviewErrorResponse(error, 'STAGE3_BULK_APPLY_FAILED'),
                applied_count: 0,
                ...(Array.isArray(error.invalid_items) ? { invalid_items:
                    error.invalid_items.map(item => ({ row_id: item.row_id,
                        employee_kodikos: item.employee_kodikos,
                        decision_date: item.decision_date,
                        ...reviewErrorResponse(item, 'STAGE3_BULK_ITEM_NOT_ELIGIBLE', { readOnly: true }) }))
                } : {}) });
        }
    };

    static loadCrossPeriodRestDecisionContext = async ({ req, input, session = null }) => {
        const ownerScope = await activeEmploymentReviewPeriodScope(req, input.ypokatasthma, session);
        const week = normalizeNaturalWeek(input.week_start, input.week_end);
        const date = dateKeyUtc(input.decision_date);
        if (!date || date < week.startKey || date > week.endKey || date > dateKeyUtc(ownerScope.period_end) ||
            (date < dateKeyUtc(ownerScope.period_start) && (week.endKey < dateKeyUtc(ownerScope.period_start) || week.endKey > dateKeyUtc(ownerScope.period_end))))
            throw weeklyHrApiError('CROSS_PERIOD_REST_SCOPE', 409, 'Η ημέρα δεν ανήκει στο επιτρεπτό εβδομαδιαίο πλαίσιο.');
        const query = q => session ? q.session(session) : q;
        const target = await query(PeriodsModel.findOne({ xrhsh: Number(date.slice(0,4)),
            apo: mongoose.trusted({ $lte: new Date(date) }), eos: mongoose.trusted({ $gte: new Date(date) }) })).lean();
        if (!target) throw weeklyHrApiError('CROSS_PERIOD_REST_PERIOD_MISSING', 409, 'Δεν βρέθηκε η περίοδος της επιλεγμένης ημέρας.');
        const targetReq = { ...req, session: { ...req.session, yearInUse: Number(date.slice(0,4)), periodInUse: target.kodikos } };
        const targetScope = await activeEmploymentReviewPeriodScope(targetReq, input.ypokatasthma, session);
        const Period = require('../../models/apasxoliseisPeriodControl');
        for (const scope of [ownerScope, targetScope]) {
            const control = await query(Period.findOne(scope)).lean();
            if (!control || control.status !== 'OPEN' || control.frozen_snapshot_id || control.active_calculation_id)
                throw weeklyHrApiError('PERIOD_PROTECTED', 409, 'Η περίοδος δεν επιτρέπει αυτή την πράξη.');
        }
        const context = await loadWeeklyHrStage3DecisionContext({ req: targetReq, session,
            input: { ...input, period_start: dateKeyUtc(targetScope.period_start), period_end: dateKeyUtc(targetScope.period_end) } });
        // The view owns the pending weekly review; the calendar day owns the
        // write. Keep its authoritative date set, daily facts and Stage-1 binding.
        const evaluation = dateKeyUtc(ownerScope.period_start) === dateKeyUtc(targetScope.period_start)
            ? context : await loadWeeklyHrStage3DecisionContext({ req, session,
                input: { ...input, period_start: dateKeyUtc(ownerScope.period_start),
                    period_end: dateKeyUtc(ownerScope.period_end) } });
        const pending = evaluation.lifecycle.stages.stage3.pending_items || [];
        const targetDates = context.lifecycle.employment_date_scope?.authoritative_date_set || [];
        const evidenceService = require('../../services/ergazomenoi/apasxoliseisWeeklyRestEvidenceService');
        const evidence = evidenceService.assessWeeklyRestEvidence({
            rows: evaluation.weekRows, effectiveProfile: evaluation.simulation_inputs.effectiveProfile,
            effectiveProfilesByDate: evaluation.simulation_inputs.effectiveProfilesByDate,
            expectedDateKeys: evaluation.simulation_inputs.employmentDateScope?.employment_owned_dates,
            companySettings: evaluation.simulation_inputs.companySettings });
        const items = pending.map(item => {
            if (!item.cross_period_rest || !targetDates.includes(item.date)) return item;
            const row = context.weekRows.find(row => String(row._id) === String(item.row_id) &&
                dateKeyUtc(row.hmeromhnia) === item.date);
            if (!row || !evidenceService.isReviewPossibleLeave(row)) return item;
            const semantic = resolveNoWorkDaySemanticFromWorkTerms(
                context.simulation_inputs.effectiveProfilesByDate[item.date] || {});
            const allowed = semantic.classification === 'REST_REPO'
                ? ['LEAVE', 'SICKNESS', 'ABSENCE',
                    ...(evidence.confirmable_dates.includes(item.date) ? ['REST_REPO'] : [])]
                : semantic.classification === 'NON_WORK' ? ['LEAVE', 'SICKNESS', 'ABSENCE', 'NON_WORK'] : [];
            return { ...item, allowed_classifications: allowed };
        });
        context.isResidual = evaluation.isResidual && targetDates.includes(date) &&
            items.some(item => item.date === date && String(item.row_id) === String(context.row._id));
        context.remaining_dates = [...evaluation.remaining_dates];
        context.lifecycle = { ...context.lifecycle, stages: { ...context.lifecycle.stages,
            stage2: evaluation.lifecycle.stages.stage2,
            stage3: { ...evaluation.lifecycle.stages.stage3, pending_items: items } } };
        // Explicit scope roles; reassessment periods are independently resolved
        // from the actual written dates and persisted dependency windows.
        context.viewPeriodScope = ownerScope;
        context.evaluationPeriodScope = ownerScope;
        context.writePeriodScope = targetScope;
        if(input.correction === true) {
            context.correction_requested=true;
            const decision=await query(ApasxoliseisWeeklyHrWorkflowAuditModel.findOne({team:context.scope.team,company_kod:context.scope.company_kod,ypokatasthma:context.scope.ypokatasthma,prodhlomena_oraria_id:context.row._id,action:'STAGE3_DAILY_RESOLVED'}).sort({performed_at:-1})).lean();
            const audits=await query(ProdhlomenaOrariaAuditModel.find({team:context.scope.team,company_kod:context.scope.company_kod,ypokatasthma:context.scope.ypokatasthma,prodhlomena_oraria_id:context.row._id})).lean();
            let insufficient=false;
            try{require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').planStage3RepoUndo({row:context.row,decision,audits});}
            catch(error){insufficient=error.code==='STAGE3_UNDO_PRIOR_STATE_UNPROVEN';}
            const current=context.row.repo_apologistika===true?'REST_REPO':require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService').positiveClassification(context.row);
            const semantic=resolveNoWorkDaySemanticFromWorkTerms(context.dailyProfile);
            const allowed=['LEAVE','SICKNESS','ABSENCE',...(['NON_WORK','REST_REPO'].includes(semantic.classification)?[semantic.classification]:[])].filter(c=>c!==current);
            const noWork=context.actualFacts?.countsAsActualWorkDay!==true && !(Number(context.row.cards_ores_ergasias)>0) && ![1,2,3].some(n=>String(context.row['cards_apo_ora_0'+n]||'').trim()||String(context.row['cards_eos_ora_0'+n]||'').trim());
            const protection=await loadAppliedRepoTransferProtectionContext({scopes:[{team:context.scope.team,company_kod:context.scope.company_kod,ypokatasthma:context.scope.ypokatasthma,loadedRowIds:[context.row._id]}],session});
            const update=require('../../services/ergazomenoi/apasxoliseisCanonicalDailyClassificationWriterService').planCanonicalDailyClassification({row:context.row,classification:input.final_classification,leave_category:input.leave_category||req.body?.leave_category||''});
            const protectedUpdate=sanitizeAppliedRepoTransferUpdate({rowId:context.row._id,currentRow:context.row,update,protectionContext:protection});
            context.correction_eligible=insufficient && decision?.final_classification===current && targetDates.includes(date) && noWork && allowed.includes(input.final_classification) && !blocksInteractiveAppliedIdentityChange(protectedUpdate);
            context.correction_options=context.correction_eligible?[{row_id:String(context.row._id),date,allowed_classifications:allowed}]:[];
        }
        return context;
    };

    static crossPeriodRestEnabled = () => process.env.NODE_ENV === 'development' && process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED === 'true';

    // Aggregate backend validation is enabled only behind both development guards.
    static bulkRestBackendValidated = process.env.NODE_ENV === 'development' &&
        process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED === 'true';

    static stage3CorrectionBackendValidated = process.env.NODE_ENV === 'development' &&
        process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED === 'true';
    // Validated by the isolated single-day recovery and new-leave scenario.
    static stage3RestoreForDecisionBackendValidated = process.env.NODE_ENV === 'development' &&
        process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED === 'true';
    static runCrossPeriodRestWorkflow = async (req, res, action) => {
        if (req.body?.restore_for_decision === true && (!erganhController.crossPeriodRestEnabled() ||
            !erganhController.stage3RestoreForDecisionBackendValidated || action !== 'UNDO'))
            return res.status(409).json({success:false,code:'RESTORE_FOR_DECISION_UNAVAILABLE',message:'Η επαναφορά προς απόφαση δεν είναι ακόμη διαθέσιμη επειδή δεν ολοκληρώθηκε ο έλεγχός της. Δεν αποθηκεύτηκε αλλαγή. 1. Διατηρήστε την τρέχουσα απόφαση. 2. Ζητήστε ολοκλήρωση του ελέγχου από την υποστήριξη. Αναφορά: RESTORE_FOR_DECISION_UNAVAILABLE.'});
        if(req.body?.correction === true && (!erganhController.stage3CorrectionBackendValidated || action!=='CLASSIFY' || !Array.isArray(req.body.items) || req.body.items.length!==1))
            return res.status(409).json({success:false,code:'SINGLE_CORRECTION_UNAVAILABLE',message:'Η διόρθωση επιτρέπεται μόνο ως ελεγμένη νέα απόφαση για μία ημέρα. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε την επιλεγμένη ημέρα. 2. Ζητήστε έλεγχο από την υποστήριξη.'});
        if ((req.body?.undo_repo === true || req.body?.action === 'UNDO' || action === 'UNDO') &&
            ['items','dates','row_ids','employee_ids'].some(key => Object.hasOwn(req.body || {},key)))
            return res.status(400).json({success:false,code:'BULK_UNDO_FORBIDDEN',message:'Η μαζική αναίρεση δεν επιτρέπεται σε κανέναν χρήστη. Δεν αποθηκεύτηκε αλλαγή. 1. Επιλέξτε μία συγκεκριμένη ημέρα εργαζομένου. 2. Πατήστε τη μεμονωμένη αναίρεση. Αναφορά: BULK_UNDO_FORBIDDEN.'});

        const workflowStarted = Date.now();
        try {
            if (!erganhController.crossPeriodRestEnabled()) throw weeklyHrApiError('REST_WORKFLOW_DISABLED', 409, 'Η αυτόματη επανεκτίμηση δεν είναι ενεργή.');
            assertCriticalEmploymentDecisionRole(req.session);
            if (Array.isArray(req.body?.items) && req.body.commit === true && !erganhController.bulkRestBackendValidated)
                throw weeklyHrApiError('STAGE3_BULK_SAFE_COMMAND_UNAVAILABLE', 503,
                    'Η μαζική αποθήκευση χαρακτηρισμών δεν είναι ακόμη διαθέσιμη. Δεν αποθηκεύτηκε αλλαγή. 1. Χρησιμοποιήστε τον μεμονωμένο χαρακτηρισμό. 2. Ζητήστε ενεργοποίηση μετά τον συνολικό έλεγχο της μαζικής ροής. Κωδικός αναφοράς: STAGE3_BULK_SAFE_COMMAND_UNAVAILABLE.');
            const crypto = require('node:crypto');
            const history = require('../../services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
            const Period = require('../../models/apasxoliseisPeriodControl');
            const Audit = require('../../models/apasxoliseisPeriodLifecycleAudit');
            const Execution = require('../../models/crossPeriodRestReassessmentExecution');
            const { normalize, createCrossPeriodRestReassessmentExecutionStore } = require('../../services/ergazomenoi/crossPeriodRestReassessmentExecutionStore');
            const { createCrossPeriodRestReassessmentEvidenceVerifier } = require('../../services/ergazomenoi/crossPeriodRestReassessmentEvidenceVerifier');
            const secret = process.env.SESSION_SECRET || process.env.SECRET;
            if (!secret || !req.sessionID) throw weeklyHrApiError('REST_APPROVAL_UNAVAILABLE', 409, 'Δεν επιβεβαιώθηκε η ασφαλής συνεδρία.');
            const sign = value => crypto.createHmac('sha256', secret).update(req.sessionID + ':' + value).digest('hex');
            const transaction = async work => {
                const session = await mongoose.startSession();
                try { let result; await session.withTransaction(async () => { result = await work(session); }); return result; }
                finally { await session.endSession(); }
            };
            const models = { period: Period, daily: ProdhlomenaOrariaModel, dailyAudit: ProdhlomenaOrariaAuditModel,
                stage3Audit: ApasxoliseisWeeklyHrWorkflowAuditModel, employee: ErgazomenoiModel,
                privileges: UserPrivilegesModel, transferDecision: ApasxoliseisWeeklyRepoTransferDecisionModel,
                transferExecution: ApasxoliseisWeeklyRepoTransferExecutionModel };
            const compact = f => ({ source: f.source_fingerprint, dependency: f.dependency_fingerprint,
                holiday: f.holiday_dependency_fingerprint, result: f.result_fingerprint });
            const verifyEvidence = createCrossPeriodRestReassessmentEvidenceVerifier({ periodModel: Period,
                lifecycleAuditModel: Audit, stage3AuditModel: models.stage3Audit, stage3StateModel: ApasxoliseisWeeklyHrWorkflowStateModel, employeeModel: models.employee,
                dailyModel: models.daily, dailyAuditModel: models.dailyAudit, transferDecisionModel: models.transferDecision,
                transferExecutionModel: models.transferExecution, fingerprintResolver: history.calculateHistoricalFingerprints, readTransaction: transaction });
            let approved, recorder;
            const store = createCrossPeriodRestReassessmentExecutionStore({ model: Execution,
                evidenceModel: require('../../models/crossPeriodRestReassessmentEvidence'), enabled: true,
                loadApproval: async () => approved, verifyEvidence,
                verifyRecovery: async ({record,session}) => {
                    const privilege = await models.privileges.findOne({userId:String(req.session.userId),form:'ElegxosApasxolhseonPeriodoy'}).session(session).lean();
                    if (!(privilege?.privileges?.admin || privilege?.privileges?.read)) return false;
                    for (const p of record.approval.periods) {
                        const scope={...record.approval.scope,period_start:new Date(p.start),period_end:new Date(p.end)};
                        const control=await Period.findOne(scope).session(session).lean();
                        const witness=record.result?.recoveryFingerprints?.find(f=>f.key===p.key)?.fingerprints;
                        if(!control||control.status!=='OPEN'||control.frozen_snapshot_id||control.active_calculation_id||!witness||
                            !require('node:util').isDeepStrictEqual(compact(await history.calculateHistoricalFingerprints({scope,session})),witness))return false;
                    }
                    return true;
                } });
            const token = r => ({ _id: r._id, owner_id: r.owner_id, owner_epoch: r.owner_epoch, version: r.version });
            const input = { ...req.body, action, confirmed: true, reason: req.body.reason || 'Προεπισκόπηση πράξης ΡΕΠΟ.',
                decision_id: req.params.decisionId || req.body.decision_id };
            if (!Array.isArray(input.items) && action !== 'TRANSFER' && !input.expected_input_fingerprint && input.commit !== true) {
                const context = await erganhController.loadCrossPeriodRestDecisionContext({ req, input });
                input.expected_input_fingerprint = require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(context).fingerprint;
            }
            for (const selection of Array.isArray(input.items) ? input.items : []) {
                if (!['LEAVE','SICKNESS'].includes(String(selection.final_classification || input.final_classification || '').toUpperCase())) continue;
                const category = await Models_A.KathgoriesAdeiasModel.findOne({ kodikos: String(selection.final_classification ? selection.leave_category || '' : input.leave_category || '').trim(),
                    ...buildHrSelectableLeaveCategoryQuery() }).select('_id').lean();
                if (!category) throw weeklyHrApiError('STAGE3_LEAVE_CATEGORY_INVALID', 400,
                    'Η προεπισκόπηση σταμάτησε επειδή δεν βρέθηκε επιτρεπόμενη κατηγορία άδειας ή ασθένειας. Δεν αποθηκεύτηκε αλλαγή. 1. Επιλέξτε κατηγορία από τη λίστα. 2. Κάντε νέα προεπισκόπηση. Κωδικός αναφοράς: STAGE3_LEAVE_CATEGORY_INVALID.');
            }
            const dependencies = { executionStore: store,
                calculationDependencies: erganhController.employmentPeriodCalculationDependencies(),
                resolveActionCommit: async ({ executionToken }) => ({ saved: (await store.read(executionToken._id))?.phase1 === 'COMMITTED' ? true : null }),
                authorizeReassessment: async ({ executionToken, period, requestId, plan, actorSession }) => {
                    const r = await store.read(executionToken._id);
                    const next = await transaction(session => store.beginPeriod(token(r), JSON.stringify([new Date(period.scope.period_start).toISOString(), new Date(period.scope.period_end).toISOString()]), session));
                    recorder = await store.createChunkRecorder({ token: next, scope: period.scope, calculationId: crypto.randomUUID(),
                        periodControlModel: Period, lifecycleAuditModel: Audit,
                        fingerprintResolver: async args => compact(await history.calculateHistoricalFingerprints(args)) });
                    await authorizeHistoricalReconstruction({ session: actorSession, scope: period.scope, reason: plan.reason,
                        requestId, confirmation: true, transactionEvidence: recorder });
                },
                buildCalculationArguments: async ({ period, requestId, actorSession }) => ({
                    input: { apo_hmeromhnia: dateKeyUtc(period.scope.period_start), eos_hmeromhnia: dateKeyUtc(period.scope.period_end),
                        historical_reconstruction_request_id: requestId }, actorSession,
                    accessScope: { effectiveTeam: period.scope.team, companyId: period.scope.company_kod, ypokatasthma: period.scope.ypokatasthma,
                        dateRange: { startDate: new Date(period.scope.period_start), endDate: new Date(period.scope.period_end) } },
                    resolvePeriodScope: async () => period.scope, transactionEvidence: recorder }),
                verifyPeriod: async () => (await recorder.recover()).periodVerified,
                verifyFinal: async ({ executionToken }) => transaction(async session => {
                    const r = await store.read(executionToken._id, session);
                    if (r.state !== 'COMPLETE' && r.periods.every(p => ['COMPLETE','NOT_REQUIRED'].includes(p.status))) {
                        // finalize performs the complete verifier in this same transaction;
                        // only execution metadata changes afterwards, never business data.
                        await store.finalize(token(r), { outcome: r.periods.some(p => p.status === 'COMPLETE') ? 'SAVED_REASSESSED' : 'SAVED_NO_REASSESSMENT' }, session);
                        return true;
                    }
                    return verifyEvidence({ record: r, final: true, session });
                }),
                audit: async ({ plan, phase, after, executionToken, errorCode }) => {
                    await transaction(async session => {
                        if (phase === 'ACTION_COMMITTED') {
                            for (const p of after.affectedPeriods.filter(p => !p.needsReassessment)) {
                                const r = await store.read(executionToken._id, session);
                                const key = JSON.stringify([new Date(p.scope.period_start).toISOString(),new Date(p.scope.period_end).toISOString()]);
                                const baseline = r.approval.periods.find(v => v.key === key);
                                await store.noReassessment(token(r), { periodKey: key, referenceId: plan.requestId,
                                    auditIds: [], before: baseline.fingerprints, after: p.fingerprints }, session);
                            }
                        }
                        await Audit.create(plan.periods.map(p => ({ ...p.scope, event_type: 'HISTORICAL_RECONSTRUCTION_REASSESS',
                            actor_user_id: plan.actor.id, actor_user_name: plan.actorName || String(plan.actor.id), actor_user_role: plan.actor.role,
                            reason: plan.reason, reference_id: plan.requestId, details: { rest_workflow_phase: phase, action: plan.action, errorCode } })), { session, ordered: true });
                    });
                }
            };
            const adapters = erganhController.createCrossPeriodRestBusinessAdapters({ req, models, coordinatorDependencies: dependencies, readTransaction: transaction });
            const checkEvidenceCapacity = async plan => {
                const ranges=plan.periods.map(p=>({hmeromhnia:mongoose.trusted({$gte:startOfWeekMondayUtc(p.scope.period_start),$lte:endOfWeekSundayUtc(p.scope.period_end)})}));
                const counts=await models.daily.aggregate([{$match:{...plan.scope,$or:ranges}},
                    {$group:{_id:{employee:'$kodikos',year:{$isoWeekYear:'$hmeromhnia'},week:{$isoWeek:'$hmeromhnia'}},days:{$sum:1}}},
                    {$group:{_id:null,weeks:{$sum:1},days:{$sum:'$days'}}}]);
                const days=counts[0]?.days||0,weeks=counts[0]?.weeks||0;
                const plannedReceipts=2+plan.periods.length*(2*Math.ceil(days/1000)+6)+
                    (getWeeklyRepoTransferApplyRuntimeState().enabled?2*weeks:0);
                return store.preflight({plannedReceipts});
            };
            const binding = plan => JSON.stringify({ action: plan.action, requestId: plan.requestId, scope: plan.scope,
                employeeId: plan.employeeId, rowId: plan.rowId, actor: plan.actor, dates: plan.dates.map(d => new Date(d).toISOString()),
                periods: normalize(plan).approval.periods, actionInputFingerprint: plan.actionInputFingerprint, actionBinding: plan.actionBinding, bulkItems: normalize(plan).approval.bulkItems });
            const prepare = adapters.prepareApproval;
            adapters.prepareApproval = async args => {
                // Resolve the durable identity before asking whether the selected
                // days are still pending. Replays must retain the original approval.
                if (action === 'UNDO') {
                    const scope={team:req.session.userTeam,company_kod:String(req.session.companyInUse),ypokatasthma:String(input.ypokatasthma).trim().padStart(4,'0')};
                    const id=crypto.createHash('sha256').update(JSON.stringify([scope.team,scope.company_kod,scope.ypokatasthma,input.request_id])).digest('hex');
                    const existing=await store.read(id);
                    if(existing) {
                        const [payload,signature]=String(input.approval||'').split('.'),expected=sign(payload||'');
                        if(!signature||signature.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))throw weeklyHrApiError('REST_APPROVAL_CHANGED',409,'Η επιβεβαίωση δεν επαληθεύτηκε.');
                        const data=JSON.parse(Buffer.from(payload,'base64url').toString()),stored=existing.approval;
                        const plan={...stored,scope,rowId:stored.actionBinding.sourceId,commandIdentity:existing.command_identity,
                            periods:stored.periods.map(p=>({scope:{...scope,period_start:new Date(p.start),period_end:new Date(p.end)},version:p.version,reconstructed:p.reconstructed,fingerprints:p.fingerprints,historicalFingerprints:p.historicalFingerprints}))};
                        const identity=crypto.createHash('sha256').update(JSON.stringify(['UNDO',stored.actionBinding,stored.actionInputFingerprint,String(req.session.userId),input.reason])).digest('hex');
                        if(identity!==existing.command_identity||stored.action!=='UNDO'||stored.actor.id!==String(req.session.userId)||stored.actor.role!==req.session.userRole||
                            String(input.employee_id)!==stored.employeeId||String(input.row_id)!==plan.rowId||new Date(input.decision_date).toISOString()!==stored.dates[0]||
                            new Date(input.week_start).toISOString()!==stored.weekStart||new Date(input.week_end).toISOString()!==stored.weekEnd||
                            (input.restore_for_decision===true)!==(stored.actionBinding.restoreForDecision===true)||input.expected_input_fingerprint!==stored.actionInputFingerprint||data.binding!==binding(plan)||normalize(plan).approval_fingerprint!==existing.approval_fingerprint)throw weeklyHrApiError('EXECUTION_IDENTITY_CONFLICT',409,'Η επιβεβαίωση δεν αφορά την ίδια ημέρα.');
                        const privilege=await models.privileges.findOne({userId:String(req.session.userId),form:'ElegxosApasxolhseonPeriodoy'}).lean();
                        if(!(privilege?.privileges?.admin||privilege?.privileges?.read)||!await models.employee.findOne({_id:stored.employeeId,...scope}).lean())throw weeklyHrApiError('NOT_AUTHORIZED',403,'Δεν επιτρέπεται η συγκεκριμένη ενέργεια.');
                        approved=plan;return plan;
                    }
                }
                if (Array.isArray(input.items)) {
                    const scope={team:req.session.userTeam,company_kod:String(req.session.companyInUse),ypokatasthma:String(input.ypokatasthma).trim().padStart(4,'0')};
                    const id=crypto.createHash('sha256').update(JSON.stringify([scope.team,scope.company_kod,scope.ypokatasthma,input.request_id])).digest('hex');
                    const existing=await store.read(id);
                    if(existing) {
                        const approval=input.approval;
                        if(typeof approval!=='string'||approval.length>100000)throw weeklyHrApiError('REST_APPROVAL_CHANGED',409,'Η επιβεβαίωση χρειάζεται νέα προεπισκόπηση.');
                        const [payload,signature]=approval.split('.'),expected=sign(payload||'');
                        if(!signature||signature.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))throw weeklyHrApiError('REST_APPROVAL_CHANGED',409,'Η επιβεβαίωση δεν επαληθεύτηκε.');
                        const data=JSON.parse(Buffer.from(payload,'base64url').toString()),stored=existing.approval;
                        const bulk=require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowStage3BulkApplyService');
                        const command=bulk.normalizeStage3BulkApplyCommand({ypokatasthma:input.ypokatasthma,period_start:input.period_start,period_end:input.period_end,
                            final_classification:input.final_classification,leave_category:input.leave_category,items:input.items,bulk_request_id:input.request_id,
                            reason_or_notes:input.reason,expected_preview_fingerprint:stored.actionInputFingerprint,...(input.correction===true?{correction:true}:{})});
                        const identity=bulk.bulkCommandIdentity(command,scope,{user_id:req.session.userId,user_name:req.session.userName||req.session.username,role:req.session.userRole});
                        const plan={...stored,scope,commandIdentity:existing.command_identity,actorName:req.session.userName||req.session.username,
                            rowId:stored.bulkItems[0].row_id,...(stored.correction===true?{correction:true}:{}),classification:stored.classification,leaveCategory:stored.leaveCategory,bulkCommand:command,
                            periods:stored.periods.map(p=>({scope:{...scope,period_start:new Date(p.start),period_end:new Date(p.end)},version:p.version,
                                reconstructed:p.reconstructed,fingerprints:p.fingerprints,historicalFingerprints:p.historicalFingerprints}))};
                        if(identity!==existing.command_identity||stored.actor.id!==String(req.session.userId)||stored.actor.role!==req.session.userRole||
                            data.binding!==binding(plan)||normalize(plan).approval_fingerprint!==existing.approval_fingerprint)throw weeklyHrApiError('EXECUTION_IDENTITY_CONFLICT',409,'Η επιβεβαίωση δεν αφορά την ίδια εγκεκριμένη πράξη.');
                        const privilege=await models.privileges.findOne({userId:String(req.session.userId),form:'ElegxosApasxolhseonPeriodoy'}).lean();
                        if(!(privilege?.privileges?.admin||privilege?.privileges?.read))throw weeklyHrApiError('NOT_AUTHORIZED',403,'Δεν επιτρέπεται η συγκεκριμένη ενέργεια.');
                        for(const item of stored.bulkItems)if(!await models.employee.findOne({_id:item.employee_id,...scope}).lean())throw weeklyHrApiError('NOT_AUTHORIZED',403,'Δεν επιτρέπεται η συγκεκριμένη ενέργεια.');
                        approved=plan;return plan;
                    }
                }
                const plan = await prepare(args);
                await checkEvidenceCapacity(plan);
                const approval = input.approval;
                if (typeof approval !== 'string' || approval.length > 100000) throw weeklyHrApiError('REST_APPROVAL_CHANGED', 409, 'Η επιβεβαίωση χρειάζεται νέα προεπισκόπηση.');
                const [payload, signature] = approval.split('.');
                const expected = sign(payload || '');
                if (!signature || signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected)))
                    throw weeklyHrApiError('REST_APPROVAL_CHANGED', 409, 'Η επιβεβαίωση δεν επαληθεύτηκε.');
                const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
                if (data.expires < Date.now() || data.binding !== binding(plan)) throw weeklyHrApiError('REST_APPROVAL_CHANGED', 409, 'Οι περίοδοι ή οι προϋποθέσεις άλλαξαν μετά την προεπισκόπηση.');
                plan.confirmedAt = new Date(data.confirmedAt); approved = plan; return plan;
            };
            if (input.commit !== true) {
                const plan = await prepare({ input, actorSession: req.session });
                await checkEvidenceCapacity(plan);
                const payload = Buffer.from(JSON.stringify({ expires: Date.now() + 300000, confirmedAt: plan.confirmedAt, binding: binding(plan) })).toString('base64url');
                return res.json({ success: true, approval: payload + '.' + sign(payload), input_fingerprint: input.expected_input_fingerprint,
                    ...(plan.bulkItems ? {prepared_items:plan.bulkCommand.items} : {}),
                    affectedPeriods: plan.periods.map(p => ({ ...p, needsReassessment: p.reconstructed })) });
            }
            await assertWeeklyHrWorkflowIndexesReady(); await assertPeriodControlIndexesReady();
            const { createCrossPeriodRestReassessmentCoordinator } = require('../../services/ergazomenoi/crossPeriodRestReassessmentCoordinator');
            const run = createCrossPeriodRestReassessmentCoordinator({ ...dependencies, ...adapters });
            const result = await run({ input, actorSession: req.session });
            return res.json({ success: true, ...result });
        } catch (error) {
            // Preserve the internal rejection for diagnosis; never log session,
            // approval tokens, request bodies or connection configuration.
            try {
                console.error('[crossPeriodRestWorkflowFailure]', {
                    action, phase: req.body?.commit === true ? 'COMMIT' : 'PREVIEW',
                    elapsedMs: Date.now() - workflowStarted,
                    code: /^[A-Z][A-Z0-9_]{0,99}$/.test(error?.code || '')
                        ? error.code : 'REST_WORKFLOW_FAILED',
                    failureType: error?.name || 'Error',
                    frames: String(error?.stack || '').split('\n').slice(1, 7)
                        .filter(frame => /^\s*at /.test(frame))
                });
            } catch { /* Logging must not alter rejection handling. */ }
            return res.status(error.statusCode || 409).json({ success: false, code: error.code || 'REST_WORKFLOW_FAILED',
                message: error.code === 'STAGE3_UNDO_PRIOR_STATE_UNPROVEN' ? error.message : 'Η πράξη ΡΕΠΟ δεν ολοκληρώθηκε με επιβεβαιωμένο αποτέλεσμα. 1. Ανανεώστε την προεπισκόπηση των περιόδων. 2. Ελέγξτε το ιστορικό πριν επαναλάβετε. Η αποθήκευση χρειάζεται επιβεβαίωση. Κωδικός αναφοράς: ' + (error.code || 'REST_WORKFLOW_FAILED') });
        }
    };

    // Server-only composition. It is intentionally absent from usersRoute.
    static createCrossPeriodRestBusinessAdapters = ({ req, models, coordinatorDependencies, readTransaction }) => {
        const create = require('../../services/ergazomenoi/crossPeriodRestBusinessAdapters').createCrossPeriodRestBusinessAdapters;
        const load = ({ input, actorSession, session }) => {
            if (actorSession !== req.session) throw Object.assign(new Error('ACTOR_SESSION_MISMATCH'), { code: 'ACTOR_SESSION_MISMATCH' });
            return erganhController.loadCrossPeriodRestDecisionContext({ req, input, session });
        };
        const inputFor = plan => ({ row_id: plan.rowId, employee_id: plan.employeeId, decision_date: dateKeyUtc(plan.dates[0]),
            week_start: dateKeyUtc(plan.weekStart), week_end: dateKeyUtc(plan.weekEnd), ypokatasthma: plan.scope.ypokatasthma,
            period_start: dateKeyUtc(plan.periods.find(p => new Date(plan.dates[0]) >= new Date(p.scope.period_start) && new Date(plan.dates[0]) <= new Date(p.scope.period_end)).scope.period_start),
            period_end: dateKeyUtc(plan.periods.find(p => new Date(plan.dates[0]) >= new Date(p.scope.period_start) && new Date(plan.dates[0]) <= new Date(p.scope.period_end)).scope.period_end) });
        const transactionRunner = work => readTransaction(session => work({ session }));
        const writerBuilders = {
            BulkClassification: async ({ plan, actorSession }) => {
                const loadContext = (item, command, { session } = {}) => load({ input: { ...item,
                    ypokatasthma: command.ypokatasthma, period_start: command.period_start,
                    period_end: command.period_end, final_classification: item.final_classification || command.final_classification,leave_category:item.final_classification ? item.leave_category : command.leave_category, ...(command.correction === true ? {correction:true} : {}) }, actorSession, session });
                return { bulkArguments: { command: plan.bulkCommand, auditModel: models.stage3Audit,
                    runAtomic: transactionRunner, loadAuthoritativeContext: loadContext,
                    resolveOne: ({ item, command, current, actor, request_id, command_identity,
                        expected_input_fingerprint, expected_stage3_version, envelope, phase1Execution }) => executeWeeklyHrStage3Day({
                        initialContext: current, actor, request_id, command_identity, expected_input_fingerprint,
                        expected_stage3_version, final_classification: command.final_classification, leave_category: command.leave_category, reason_or_notes: command.reason_or_notes,
                        phase1Execution, transactionRunner: work => work(envelope),
                        loadFreshContext: ({ session }) => loadContext(item, command, { session }),
                        loadPostWriteContext: ({ session }) => loadContext(item, command, { session }) }) } };
            },
            Classification: async ({ plan, actorSession }) => {
                const input = inputFor(plan), initialContext = await load({ input, actorSession });
                return { writerArguments: { initialContext, expected_input_fingerprint: plan.actionInputFingerprint,
                    expected_stage3_version: Number(initialContext.upstream.stage3_version || 0),
                    loadFreshContext: ({ session }) => load({ input, actorSession, session }),
                    loadPostWriteContext: ({ session }) => load({ input, actorSession, session }), transactionRunner } };
            },
            Undo: async ({ plan, actorSession }) => {
                const input = inputFor(plan), context = await load({ input, actorSession });
                const audit = await models.dailyAudit.findOne({ _id: plan.actionBinding.originalAuditId, ...plan.scope }).lean();
                if (!audit) throw Object.assign(new Error('UNDO_AUDIT_MISSING'), { code: 'UNDO_AUDIT_MISSING' });
                const priorAudits=await models.dailyAudit.find({...plan.scope,prodhlomena_oraria_id:context.row._id}).lean();
                const snapshot = (plan.actionBinding.restoreForDecision ? require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').restoreForDecisionSnapshot : require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').undoSnapshot)(audit,{audits:priorAudits});
                const requestedRestoreValues = snapshot.set, previouslyMissingKeys = snapshot.unset;
                const assertAuditRepresentable = value => {
                    if (value === undefined || (value && Object.getPrototypeOf(value) === Object.prototype && !Object.keys(value).length))
                        throw Object.assign(new Error('REVIEW_AUDIT_UNREPRESENTABLE_VALUE'), { code: 'REVIEW_AUDIT_UNREPRESENTABLE_VALUE' });
                    if (value && typeof value === 'object') Object.values(value).forEach(assertAuditRepresentable);
                };
                Object.values(requestedRestoreValues).forEach(assertAuditRepresentable);
                const repoUndo = { restoreForDecision: plan.actionBinding.restoreForDecision === true, validate: async ({ fresh, session }) => {
                    const current = await load({ input, actorSession, session });
                    const decision = await models.stage3Audit.findOne({ _id: plan.actionBinding.decisionId, ...plan.scope }).session(session).lean();
                    const audits = await models.dailyAudit.find({ ...plan.scope, prodhlomena_oraria_id: fresh._id }).session(session).lean();
                    const undo = (plan.actionBinding.restoreForDecision ? require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').planRestoreForDecision : require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService').planStage3RepoUndo)({ row: fresh, decision, audits });
                    if (undo.audit_id !== plan.actionBinding.originalAuditId || require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(current).fingerprint !== plan.actionInputFingerprint)
                        throw Object.assign(new Error('STAGE3_INPUT_CHANGED'), { code: 'STAGE3_INPUT_CHANGED' });
                }, afterWrite: ({ session }) => reopenCrossPeriodRepoUndo({ load: ({ session }) => load({ input, actorSession, session }), session }) };
                return { writerArguments: { req: { ...req, repoUndo }, id: String(context.row._id), auditId: String(audit._id),
                    sessionTeam: plan.scope.team, companyId: plan.scope.company_kod, oldRecord: context.row, changedBy: plan.actorName,
                    requestedRestoreValues, previouslyMissingKeys, unsetProtectionInput: Object.fromEntries(previouslyMissingKeys.map(k => [k,undefined])),
                    assertAuditRepresentable, ProdhlomenaOrariaModel: {
                        findOne: (...args) => ProdhlomenaOrariaModel.findOne(...args),
                        updateOne: (filter,update,options) => ProdhlomenaOrariaModel.collection.updateOne({...filter,_id:new mongoose.Types.ObjectId(filter._id)},{...update,$set:{...update.$set,updatedAt:new Date()}},options)
                    }, ProdhlomenaOrariaAuditModel,
                    loadAppliedRepoTransferProtectionContext, sanitizeAppliedRepoTransferUpdate, blocksInteractiveAppliedIdentityChange, transactionRunner } };
            },
            Transfer: async ({ plan, actorSession }) => {
                const result = await require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyPreflightService').preflightWeeklyRepoTransferApply({
                    session: actorSession, payload: { decision_id: plan.actionBinding.decisionId, request_id: plan.requestId },
                    decisionModel: models.transferDecision, executionModel: models.transferExecution });
                if (result.idempotent) throw Object.assign(new Error('EXECUTION_ACTION_ALREADY_EXISTS'), { code: 'EXECUTION_ACTION_ALREADY_EXISTS' });
                const runtime = getWeeklyRepoTransferApplyRuntimeState();
                if (!runtime.enabled) throw Object.assign(new Error(runtime.code), { code: runtime.code });
                await assertWeeklyRepoTransferApplyIndexesReady(); await assertPeriodControlIndexesReady();
                return { writerArguments: { plan: result.plan } };
            }
        };
        return create({ models, loadStage3Context: load, writerBuilders, readTransaction, coordinatorDependencies });
    };

    static resolveCrossPeriodRestDay = async (req, res) => {
        if (!erganhController.crossPeriodRestEnabled()) {
            return res.status(409).json({ success: false, code: 'REST_WORKFLOW_DISABLED',
                message: 'Η διαμηνιακή αλλαγή ΡΕΠΟ σταμάτησε επειδή η λειτουργία επιτρέπεται μόνο στο περιβάλλον ανάπτυξης και δεν είναι ενεργή. ' +
                    '1. Χρησιμοποιήστε το εγκεκριμένο περιβάλλον ανάπτυξης. ' +
                    '2. Ζητήστε από τον διαχειριστή να επιβεβαιώσει την ενεργοποίηση της λειτουργίας. ' +
                    'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: REST_WORKFLOW_DISABLED.' });
        }
        if ((req.body?.undo_repo === true || req.body?.action === 'UNDO' || false) &&
            ['items','dates','row_ids','employee_ids'].some(key => Object.hasOwn(req.body || {},key)))
            return res.status(400).json({success:false,code:'BULK_UNDO_FORBIDDEN',message:'Η μαζική αναίρεση δεν επιτρέπεται σε κανέναν χρήστη. Δεν αποθηκεύτηκε αλλαγή. 1. Επιλέξτε μία συγκεκριμένη ημέρα εργαζομένου. 2. Πατήστε τη μεμονωμένη αναίρεση. Αναφορά: BULK_UNDO_FORBIDDEN.'});

        if (req.body?.rest_workflow === true) return erganhController.runCrossPeriodRestWorkflow(req, res, (req.body.undo_repo === true || req.body.action === 'UNDO') ? 'UNDO' : 'CLASSIFY');
        try {
            const input = req.body || {};
            const indexState = input.commit === true
                ? await assertWeeklyHrWorkflowIndexesReady()
                : await getWeeklyHrWorkflowIndexState();
            const ownerScope = await activeEmploymentReviewPeriodScope(req, input.ypokatasthma);
            const week = normalizeNaturalWeek(input.week_start, input.week_end);
            const date = dateKeyUtc(input.decision_date);
            if (!date || date < week.startKey || date > week.endKey ||
                (date < dateKeyUtc(ownerScope.period_start) &&
                    (week.endKey < dateKeyUtc(ownerScope.period_start) || week.endKey > dateKeyUtc(ownerScope.period_end))) ||
                date > dateKeyUtc(ownerScope.period_end)) throw weeklyHrApiError('CROSS_PERIOD_REST_SCOPE', 409,
                'Η επιλεγμένη ημέρα δεν ανήκει στο επιτρεπτό εβδομαδιαίο πλαίσιο.');
            const targetPeriod = await PeriodsModel.findOne({ xrhsh: Number(date.slice(0, 4)),
                apo: mongoose.trusted({ $lte: new Date(date) }), eos: mongoose.trusted({ $gte: new Date(date) }) }).lean();
            if (!targetPeriod) throw weeklyHrApiError('CROSS_PERIOD_REST_PERIOD_MISSING', 409, 'Δεν βρέθηκε η περίοδος της επιλεγμένης ημέρας.');
            const targetInput = { ...input, period_start: dateKeyUtc(targetPeriod.apo), period_end: dateKeyUtc(targetPeriod.eos) };
            const targetReq = { ...req, session: { ...req.session,
                yearInUse: Number(date.slice(0, 4)), periodInUse: targetPeriod.kodikos } };
            const samePeriod = dateKeyUtc(ownerScope.period_start) === targetInput.period_start &&
                dateKeyUtc(ownerScope.period_end) === targetInput.period_end;
            const targetScope = samePeriod ? ownerScope :
                await activeEmploymentReviewPeriodScope(targetReq, input.ypokatasthma);
            const guards = require('../../services/ergazomenoi/apasxoliseisPeriodControlService');
            const ownerAccess = await guards.assertNormalPeriod({ scope: ownerScope });
            const targetAccess = samePeriod ? ownerAccess : await guards.assertNormalPeriod({ scope: targetScope });
            const load = async ({ session = null } = {}) => {
                const context = await loadWeeklyHrStage3DecisionContext({ req: targetReq, input: targetInput, session });
                const evidence = require('../../services/ergazomenoi/apasxoliseisWeeklyRestEvidenceService').assessWeeklyRestEvidence({
                    rows: context.weekRows, effectiveProfile: context.simulation_inputs.effectiveProfile,
                    effectiveProfilesByDate: context.simulation_inputs.effectiveProfilesByDate,
                    expectedDateKeys: context.simulation_inputs.employmentDateScope?.employment_owned_dates,
                    companySettings: context.simulation_inputs.companySettings });
                const possible = require('../../services/ergazomenoi/apasxoliseisWeeklyRestEvidenceService').isReviewPossibleLeave;
                context.isResidual = evidence.confirmable_dates.includes(date);
                context.remaining_dates = context.weekRows.filter(possible).map(row => dateKeyUtc(row.hmeromhnia));
                context.lifecycle = { ...context.lifecycle, stages: { ...context.lifecycle.stages,
                    stage2: { ...context.lifecycle.stages.stage2, resolution_route: 'STAGE3_HUMAN_DECISION' } } };
                return context;
            };
            const initial = await load();
            if (input.undo_repo === true) {
                const readUndo = async (context, session = null) => {
                    const query = modelQuery => session ? modelQuery.session(session) : modelQuery;
                    const decision = await query(ApasxoliseisWeeklyHrWorkflowAuditModel.findOne({
                        team: context.scope.team, company_kod: context.scope.company_kod,
                        prodhlomena_oraria_id: context.row._id,
                        action: 'STAGE3_DAILY_RESOLVED'
                    }).sort({ performed_at: -1, _id: -1 })).lean();
                    const audits = await query(ProdhlomenaOrariaAuditModel.find({
                        team: context.scope.team, company_kod: context.scope.company_kod,
                        prodhlomena_oraria_id: context.row._id
                    })).lean();
                    return require('../../services/ergazomenoi/apasxoliseisStage3RepoUndoService')
                        .planStage3RepoUndo({ row: context.row, decision, audits });
                };
                const plan = await readUndo(initial);
                const fingerprint = require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService')
                    .buildStage3InputFingerprint(initial).fingerprint;
                if (input.commit !== true) return res.json({ success: true, undo_available: true,
                    input_fingerprint: fingerprint, audit_id: plan.audit_id,
                    target_period_start: targetInput.period_start, target_period_end: targetInput.period_end });
                if (input.expected_input_fingerprint !== fingerprint || input.audit_id !== plan.audit_id)
                    throw weeklyHrApiError('STAGE3_REPO_UNDO_CONFLICT', 409, 'Τα στοιχεία της απόφασης άλλαξαν.');
                targetReq.params = { id: String(initial.row._id), auditId: plan.audit_id };
                targetReq.repoUndo = {
                    validate: async ({ fresh, session }) => {
                        if (dateKeyUtc(ownerScope.period_start) !== dateKeyUtc(targetScope.period_start))
                            await guards.fencePeriodForWrite({ scope: ownerScope, expectedToken: ownerAccess.token, session });
                        const context = await load({ session });
                        const currentPlan = await readUndo({ ...context, row: fresh }, session);
                        if (currentPlan.audit_id !== plan.audit_id ||
                            require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService')
                                .buildStage3InputFingerprint(context).fingerprint !== fingerprint)
                            throw weeklyHrApiError('STAGE3_REPO_UNDO_CONFLICT', 409, 'Τα στοιχεία της απόφασης άλλαξαν.');
                    },
                    afterWrite: async ({ session }) => {
                        return reopenCrossPeriodRepoUndo({ load, session });
                    }
                };
                return erganhController.restoreProdhlomenaOrariaReviewRecord(targetReq, res);
            }
            if (!initial.isResidual) throw weeklyHrApiError('WEEKLY_REST_DECISION_NOT_ALLOWED', 409,
                'Η επιλεγμένη ημέρα δεν αποτελεί επιτρεπτή εβδομαδιαία ανάπαυση.');
            const fingerprint = require('../../services/ergazomenoi/apasxoliseisStage3FingerprintService')
                .buildStage3InputFingerprint(initial).fingerprint;
            if (input.commit !== true) return res.json({ success: true,
                can_save: indexState.ready === true,
                save_blockers: indexState.ready === true ? [] : [{ code: indexState.code,
                    message: 'Η αποθήκευση δεν είναι διαθέσιμη επειδή δεν επιβεβαιώθηκαν οι τεχνικές προστασίες αποφυγής διπλών εγγραφών. 1. Ζητήστε έλεγχο από τον διαχειριστή. 2. Μετά τον έλεγχο, εκτελέστε νέα Αναζήτηση. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: WEEKLY_HR_WORKFLOW_INDEXES_NOT_READY.' }],
                current_classification: 'ΠΙΘ. ΑΔΕΙΑ', proposed_classification: 'ΡΕΠΟ',
                affected_periods: [targetScope, ...(dateKeyUtc(ownerScope.period_start) === dateKeyUtc(targetScope.period_start) ? [] : [ownerScope])],
                input_fingerprint: fingerprint,
                stage3_version: Number(initial.upstream.stage3_version || 0), target_date: date,
                target_period_start: targetInput.period_start, target_period_end: targetInput.period_end });
            const result = await executeWeeklyHrStage3Day({ initialContext: initial,
                expected_input_fingerprint: input.expected_input_fingerprint,
                expected_stage3_version: input.expected_stage3_version, final_classification: 'REST_REPO',
                reason_or_notes: input.reason_or_notes, request_id: input.request_id,
                actor: { user_id: req.session.userId, user_name: req.session.userName || req.session.username || String(req.session.userId), role: req.session.userRole },
                loadFreshContext: load, loadPostWriteContext: load,
                transactionRunner: async work => (await guards.runWithPeriodWriteFence({ scope: targetScope,
                    expectedToken: targetAccess.token, work: async ({ session }) => {
                        if (dateKeyUtc(ownerScope.period_start) !== dateKeyUtc(targetScope.period_start)) {
                            await guards.fencePeriodForWrite({ scope: ownerScope, expectedToken: ownerAccess.token, session });
                        }
                        return work({ session });
                    } })).result });
            return res.json({ success: true, ...result });
        } catch (error) {
            return res.status(error.statusCode || 500).json({ success: false, code: error.code || 'CROSS_PERIOD_REST_FAILED',
                message: 'Ο χαρακτηρισμός ως ΡΕΠΟ σταμάτησε. ' + (error.statusCode ? error.message : 'Δεν επιβεβαιώθηκε η ασφαλής αποθήκευση.') +
                    (error.code === 'WEEKLY_HR_WORKFLOW_INDEXES_NOT_READY' ? ' 1. Ζητήστε από τον διαχειριστή την ελεγχόμενη ενεργοποίηση του ασφαλούς μηχανισμού εγγραφής HR στη βάση. 2. Μετά την ενεργοποίηση, εκτελέστε νέα Αναζήτηση και επιλέξτε ξανά την ημέρα.' : ' 1. Ελέγξτε την ανακατασκευή και την κατάσταση και των δύο περιόδων. 2. Εκτελέστε νέα Αναζήτηση και επιλέξτε ξανά την ημέρα.') + ' Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: ' + (error.code || 'CROSS_PERIOD_REST_FAILED') });
        }
    };

    static resolveWeeklyHrStage3Day = async (req, res) => {
        try {
            await assertWeeklyHrWorkflowIndexesReady();
            const allowed = new Set(['ypokatasthma', 'employee_id', 'week_start', 'week_end',
                'period_start', 'period_end',
                'row_id', 'decision_date', 'expected_input_fingerprint',
                'expected_stage3_version',
                'final_classification', 'leave_category', 'reason_or_notes', 'request_id']);
            if (Object.keys(req.body || {}).some((field) => !allowed.has(field))) {
                throw weeklyHrApiError('STAGE3_FIELDS_NOT_ALLOWED', 400,
                    'Το αίτημα Stage 3 περιέχει μη επιτρεπτά πεδία.');
            }
            if (['LEAVE', 'SICKNESS'].includes(
                String(req.body.final_classification || '').trim().toUpperCase())) {
                const category = await Models_A.KathgoriesAdeiasModel.findOne({
                    kodikos: String(req.body.leave_category || '').trim(),
                    ...buildHrSelectableLeaveCategoryQuery()
                }).select('_id').lean();
                if (!category) throw weeklyHrApiError('STAGE3_LEAVE_CATEGORY_INVALID', 400,
                    'Επιλέξτε έγκυρη κατηγορία άδειας/ασθένειας.');
            }
            const initial = await loadWeeklyHrStage3DecisionContext({ req, input: req.body });
            const periodAccess = await assertActiveEmploymentReviewStage3DayWritable(
                req, initial, req.body
            );
            if (!isDateInsideEmploymentPeriod({
                period_start: periodAccess.scope.period_start,
                period_end: periodAccess.scope.period_end,
                date: initial.row.hmeromhnia
            })) {
                throw weeklyHrApiError('STAGE3_DATE_OUTSIDE_ACTIVE_PERIOD', 409,
                    'Η ημερομηνία Stage 3 δεν αποτελεί στόχο εγγραφής της ενεργής περιόδου.');
            }
            const stale = periodAccess.state.effective_mode ===
                'HISTORICAL_RECONSTRUCTION_STALE';
            const runFence = stale
                ? runWithStaleStage3ResolutionWriteFence : runWithPeriodWriteFence;
            const result = await executeWeeklyHrStage3Day({
                initialContext: initial,
                expected_input_fingerprint: req.body.expected_input_fingerprint,
                expected_stage3_version: req.body.expected_stage3_version,
                final_classification: req.body.final_classification,
                leave_category: req.body.leave_category,
                reason_or_notes: req.body.reason_or_notes,
                request_id: req.body.request_id,
                actor: { user_id: req.session.userId,
                    user_name: req.session.userName || req.session.username ||
                        String(req.session.userId || ''),
                    role: req.session.userRole },
                loadFreshContext: ({ session }) =>
                    loadWeeklyHrStage3DecisionContext({ req, input: req.body, session }),
                loadPostWriteContext: ({ session }) =>
                    loadWeeklyHrStage3DecisionContext({ req, input: req.body, session }),
                transactionRunner: async (work) => {
                    const fenced = await runFence({ scope: periodAccess.scope,
                        expectedToken: periodAccess.token,
                        work: ({ session, state }) => work({ session,
                            period_control_version: Number(state?.version || 0),
                            period_write_fence_version:
                                Number(state?.write_fence_version || 0) }) });
                    return fenced.result;
                }
            });
            return res.json({ success: true, ...result });
        } catch (error) {
            return res.status(error.statusCode || 500).json(reviewErrorResponse(error, 'STAGE3_DAILY_RESOLUTION_FAILED'));
        }
    };

    static previewProdhlomenaOrariaOrphanResolution = async (req, res) => {
        try {
            const { id } = req.params;
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(400).json({ success: false, message: 'Μη έγκυρο ID εγγραφής.' });
            }
            const row = await ProdhlomenaOrariaModel.findOne({
                _id: id, team: req.session.userTeam, company_kod: req.session.companyInUse
            }).select(REVIEW_SELECT_FIELDS).lean();
            if (!row) return res.status(404).json({ success: false, message: 'Δεν βρέθηκε η εγγραφή.' });
            await assertActiveEmploymentReviewOrphanResolutionPeriod(
                req, row.ypokatasthma, row.hmeromhnia
            );
            const contextRows = await ProdhlomenaOrariaModel.find({
                team: req.session.userTeam, company_kod: req.session.companyInUse,
                ypokatasthma: row.ypokatasthma, kodikos: row.kodikos
            }).select(REVIEW_SELECT_FIELDS).sort({ hmeromhnia: 1 }).lean();
            const employee = await ErgazomenoiModel.findOne(finalizedEmployeeFilter({
                team: req.session.userTeam, company_kod: req.session.companyInUse,
                ypokatasthma: row.ypokatasthma, kodikos: row.kodikos
            })).lean();
            const histories = employee ? await readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
                team: req.session.userTeam, company_kod: req.session.companyInUse,
                kodikos: row.kodikos
            }).select(CANONICAL_HISTORY_SELECT_FIELDS).lean()) : [];
            const breakConfiguration = resolveBreakConfigurationForDate(
                row.hmeromhnia, histories, employee || {}
            );
            const effectiveEmployee = {
                ...getEffectiveEmployeeForDate(row, employee || {}, histories),
                dialleima_entos_ektos_orarioy: breakConfiguration.break_inside_schedule,
                dialleima_se_lepta: breakConfiguration.break_minutes,
                _breakConfiguration: breakConfiguration
            };
            const resolutionInput = {
                row, contextRows, effectiveEmployee, breakConfiguration,
                manualInterval: {
                    start: req.body?.apologistiko_start,
                    end: req.body?.apologistiko_end,
                    pairs: req.body?.pairs,
                    work_intervals: req.body?.work_intervals
                },
                reuseScope: req.body?.reuse_scope === ORPHAN_RESOLUTION_SCOPE.FUTURE_IDENTICAL
                    ? ORPHAN_RESOLUTION_SCOPE.FUTURE_IDENTICAL
                    : ORPHAN_RESOLUTION_SCOPE.ONE_TIME
            };
            const preview = resolveOrphanCardResolution(resolutionInput);
            const calculationPreview = preview.requiresRiskAcknowledgement === true
                ? resolveOrphanCardResolution({ ...resolutionInput, riskAcknowledged: true })
                : preview;
            let derivedPreview = null;
            if (preview.eligible === true && preview.proposal &&
                calculationPreview.canApprove === true && calculationPreview.approvedUpdates) {
                const [noCardsDisplayContext, appliedProtectionContext] = await Promise.all([
                    buildNoCardsDisplayContext({
                        team: req.session.userTeam,
                        companyId: req.session.companyInUse,
                        etos: String(new Date(row.hmeromhnia).getUTCFullYear()),
                        periodStart: row.hmeromhnia,
                        periodEnd: addDaysUtc(row.hmeromhnia, 1)
                    }),
                    loadAppliedProtectionForRows([row])
                ]);
                derivedPreview = buildApprovedOrphanDerivedPreview({
                    row, effectiveEmployee,
                    argiesDateSet: new Set(noCardsDisplayContext.argiesByDateKey.keys()),
                    approvedOrphanResolution: calculationPreview,
                    appliedProtectionContext
                });
            }
            return res.json({ success: true, preview, derived_preview: derivedPreview,
                preview_fingerprint: req.body?.work_intervals !== undefined
                    ? orphanWorkPreviewFingerprint({ row, contextRows, effectiveEmployee,
                        breakConfiguration, workIntervals: req.body.work_intervals }) : undefined });
        } catch (error) {
            return res.status(error.statusCode || 500).json({ success: false,
                code: error.code || 'ORPHAN_RESOLUTION_PREVIEW_FAILED',
                message: error.statusCode ? error.message : 'Αποτυχία ελέγχου ορφανού χτυπήματος.' });
        }
    };

    static previewHrDailyActualWorkResolution = async (req, res) => {
        try {
            if (!canReviewEdit(req)) return res.status(403).json({ success: false,
                message: 'Δεν έχετε δικαίωμα για προεπισκόπηση ημερήσιας επίλυσης.' });
            const { id } = req.params;
            const command = req.body?.daily_actual_work_resolution;
            const reason = String(req.body?.reason || '').trim();
            if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({
                success: false, message: 'Μη έγκυρο ID εγγραφής.' });
            const row = await ProdhlomenaOrariaModel.findOne({ _id: id,
                team: req.session.userTeam,
                company_kod: req.session.companyInUse }).select(REVIEW_SELECT_FIELDS).lean();
            if (!row) return res.status(404).json({ success: false,
                message: 'Δεν βρέθηκε η εγγραφή.' });
            await assertActiveEmploymentReviewCardEvidenceResolutionPeriod(
                req, row.ypokatasthma, row.hmeromhnia,
                'ημερήσιας πραγματικής εργασίας',
                'PERIOD_CONTROL_DAILY_ACTUAL_WORK_RESOLUTION_NOT_ALLOWED');
            const emergencyIntervals = command?.emergency_hourly_leave_intervals;
            if (Array.isArray(emergencyIntervals) && emergencyIntervals.length > 0) {
                const category = await Models_A.KathgoriesAdeiasModel.findOne({
                    kodikos: String(command?.leave_category || '').trim(),
                    ...buildHrSelectableLeaveCategoryQuery()
                }).select('_id').lean();
                if (!category) throw Object.assign(new Error(
                    'Επιλέξτε έγκυρη κατηγορία έκτακτης ωροάδειας.'), {
                    code: 'HR_DAILY_LEAVE_CATEGORY_INVALID', statusCode: 400
                });
            }
            const { effectiveEmployee } = await loadHrDailyActualWorkResolutionContext({
                sessionTeam: req.session.userTeam, companyId: req.session.companyInUse, row
            });
            const preview = previewHrDailyActualWorkResolution({ row, command,
                effectiveEmployee, reason });
            return res.json({ success: true, preview });
        } catch (error) {
            const response = buildEmploymentReviewUpdateErrorResponse(error);
            return res.status(response.status).json(response.body);
        }
    };

    static updateProdhlomenaOrariaReviewRecord = async (req, res) => {
        try {
            const boundaryOverrides = orphanResolutionBoundaryTestOverrides || {};
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;
            const changedBy =
                req.session.userName || req.session.username || req.session.userId || '';

            if (!canReviewEdit(req)) {
                return res.status(403).json({
                    success: false,
                    message: 'Δεν έχετε δικαίωμα για αποθήκευση αλλαγών.'
                });
            }

            const { id } = req.params;
            const { updates = {}, reason = '', orphan_resolution: orphanResolutionCommand = null,
                zero_length_resolution: zeroLengthResolutionCommand = null,
                daily_actual_work_resolution: dailyResolutionCommand = null } = req.body;
            if ([orphanResolutionCommand, zeroLengthResolutionCommand, dailyResolutionCommand]
                .filter(Boolean).length > 1) {
                throw Object.assign(new Error(
                    'Δεν επιτρέπεται ταυτόχρονη επίλυση διαφορετικών ανωμαλιών κάρτας.'),
                { code: 'CARD_RESOLUTION_COMMAND_CONFLICT', statusCode: 400 });
            }

            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρο ID εγγραφής.'
                });
            }

            if (!reason || String(reason).trim() === '') {
                return res.status(400).json({
                    success: false,
                    message: 'Παρακαλώ συμπληρώστε αιτιολογία αλλαγής.'
                });
            }

            const allowedFields = [
                'cards_apo_ora_01',
                'cards_eos_ora_01',
                'cards_apo_ora_02',
                'cards_eos_ora_02',
                'cards_apo_ora_03',
                'cards_eos_ora_03',

                'apo_ora_01_apologistika',
                'eos_ora_01_apologistika',
                'apo_ora_02_apologistika',
                'eos_ora_02_apologistika',
                'apo_ora_03_apologistika',
                'eos_ora_03_apologistika',

                'apologistiko_biblio',
                'ores_nyxtas_apologistika',
                'ores_argion_prosayxhsh_apologistika',
                'kyriakes_apologistika',

                'ores_prostheths_ergasias_apologistika',

                'ores_yperergasias_apologistika',
                'ores_yperergasias_nyxtas_apologistika',
                'ores_yperergasias_argion_apologistika',
                'ores_yperergasias_argion_nyxtas_apologistika',

                'ores_nominhs_yperorias_apologistika',
                'ores_nominhs_yperorias_nyxtas_apologistika',
                'ores_nominhs_yperorias_argion_apologistika',
                'ores_nominhs_yperorias_argion_nyxtas_apologistika',

                'ores_paranomhs_yperorias_apologistika',
                'ores_paranomhs_yperorias_nyxtas_apologistika',
                'ores_paranomhs_yperorias_argion_apologistika',
                'ores_paranomhs_yperorias_argion_nyxtas_apologistika',

                'repo_apologistika',
                'adeia_apologistika',
                'kathgoria_adeias_apologistika',
                'astheneia_apologistika',
                'apousia_apologistika',

                'kyriakes_apologistika',
                'ores_ergasias_apologistika',
                'ores_pragmatikhs_ergasias_apologistika',
                'ores_argion_prosayxhsh_apologistika',
                'ores_argion_ergasia_apologistika',

                'argia',

                'ores_apoysias_apologistika'
            ];

            let cleanUpdates = {};

            for (const field of allowedFields) {
                if (Object.prototype.hasOwnProperty.call(updates, field)) {
                    if (field === 'argia' && updates.argia !== true) continue;
                    if (field === 'ores_pragmatikhs_ergasias_apologistika' &&
                        updates.argia !== true &&
                        !(updates.adeia_apologistika === true && updates[field] === 0)) continue;
                    cleanUpdates[field] = updates[field];
                }
            }
            // Ο Έλεγχος Απασχολήσεων δεν αποτελεί διαδρομή μεταβολής πρωτογενών καρτών.
            cleanUpdates = removeClientRawCardUpdates(cleanUpdates);
            if (zeroLengthResolutionCommand || dailyResolutionCommand) cleanUpdates = {};
            if (orphanResolutionCommand?.work_intervals !== undefined) cleanUpdates = {};

            if (Object.prototype.hasOwnProperty.call(
                cleanUpdates, 'kathgoria_adeias_apologistika'
            )) {
                assertHrSelectableLeaveCategory(cleanUpdates.kathgoria_adeias_apologistika);
            }

            if (Object.keys(cleanUpdates).length === 0 && !orphanResolutionCommand &&
                !zeroLengthResolutionCommand && !dailyResolutionCommand) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχουν επιτρεπτά πεδία για ενημέρωση.'
                });
            }

            const oldRecord = boundaryOverrides.loadOldRecord
                ? await boundaryOverrides.loadOldRecord({ id, sessionTeam, companyId })
                : await ProdhlomenaOrariaModel.findOne({
                    _id: id,
                    team: sessionTeam,
                    company_kod: companyId
                }).lean();

            if (!oldRecord) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε η εγγραφή.'
                });
            }
            await (boundaryOverrides.assertEmploymentDate || assertReviewRowEmploymentDate)({
                req, row: oldRecord
            });
            const lockedOrphanApprovalReplayCandidate = oldRecord.is_locked === true &&
                orphanResolutionCommand?.approve === true;
            const lockedZeroLengthReplayCandidate = oldRecord.is_locked === true &&
                zeroLengthResolutionCommand?.approve === true;
            const lockedDailyResolutionCandidate = oldRecord.is_locked === true &&
                dailyResolutionCommand?.approve === true;
            if (oldRecord.is_locked === true && !lockedOrphanApprovalReplayCandidate &&
                !lockedZeroLengthReplayCandidate && !lockedDailyResolutionCandidate) {
                return res.status(409).json({
                    success: false,
                    code: 'EMPLOYMENT_REVIEW_RECORD_LOCKED',
                    message: 'Η εγγραφή είναι κλειδωμένη. Ξεκλειδώστε την πριν από νέα επεξεργασία.'
                });
            }

            if (cleanUpdates.argia === true) {
                const holidayContext = await buildNoCardsDisplayContext({
                    team: sessionTeam,
                    companyId,
                    etos: String(new Date(oldRecord.hmeromhnia).getUTCFullYear()),
                    periodStart: oldRecord.hmeromhnia,
                    periodEnd: oldRecord.hmeromhnia
                });
                const holidayRecord = holidayContext.argiesByDateKey.get(
                    dateKeyUtc(oldRecord.hmeromhnia));
                const eligibility = resolveAuthoritativeHolidayClassification({
                    row: oldRecord,
                    ...stage1HolidayEligibilityContext(holidayRecord,
                        holidayContext.companyFlags)
                });
                if (!eligibility.eligible) throw weeklyHrApiError(
                    'STAGE1_HOLIDAY_NOT_AUTHORITATIVE', 409,
                    'Η ημέρα δεν πληροί τις προϋποθέσεις χαρακτηρισμού ως Αργία.');
                cleanUpdates = buildStage1ClassificationUpdates(
                    { classification: 'HOLIDAY' }, oldRecord);
            }

            let approvedOrphanResolution = null;
            let approvedZeroLengthResolution = null;
            let approvedDailyResolution = null;
            let orphanMetadata = null;
            let zeroLengthMetadata = null;
            let dailyDerived = null;
            if (orphanResolutionCommand) {
                if (orphanResolutionCommand.approve !== true) {
                    throw Object.assign(new Error(
                        'Απαιτείται ρητή έγκριση για την επίλυση ορφανού χτυπήματος.'),
                    { code: 'ORPHAN_RESOLUTION_EXPLICIT_APPROVAL_REQUIRED', statusCode: 400 });
                }
                if (boundaryOverrides.prepareOrphanResolution) {
                    const prepared = await boundaryOverrides.prepareOrphanResolution({
                        oldRecord, orphanResolutionCommand, changedBy
                    });
                    approvedOrphanResolution = prepared.approvedOrphanResolution;
                    dailyDerived = prepared.dailyDerived;
                } else {
                    const [contextRows, employee, histories] = await Promise.all([
                        ProdhlomenaOrariaModel.find({ team: sessionTeam, company_kod: companyId,
                            ypokatasthma: oldRecord.ypokatasthma, kodikos: oldRecord.kodikos })
                            .select(REVIEW_SELECT_FIELDS).sort({ hmeromhnia: 1 }).lean(),
                        ErgazomenoiModel.findOne(finalizedEmployeeFilter({ team: sessionTeam, company_kod: companyId,
                            ypokatasthma: oldRecord.ypokatasthma,
                            kodikos: oldRecord.kodikos })).lean(),
                        readOperationalHistory(IstorikoProslhpseonAllagonModel.find({ team: sessionTeam,
                            company_kod: companyId, kodikos: oldRecord.kodikos })
                            .select(CANONICAL_HISTORY_SELECT_FIELDS).lean())
                    ]);
                    const breakConfiguration = resolveBreakConfigurationForDate(
                        oldRecord.hmeromhnia, histories, employee || {}
                    );
                    const effectiveEmployee = {
                        ...getEffectiveEmployeeForDate(oldRecord, employee || {}, histories),
                        dialleima_entos_ektos_orarioy: breakConfiguration.break_inside_schedule,
                        dialleima_se_lepta: breakConfiguration.break_minutes,
                        _breakConfiguration: breakConfiguration
                    };
                    if (orphanResolutionCommand.work_intervals !== undefined && oldRecord.is_locked !== true &&
                        orphanResolutionCommand.preview_fingerprint !== orphanWorkPreviewFingerprint({
                            row: oldRecord, contextRows, effectiveEmployee, breakConfiguration,
                            workIntervals: orphanResolutionCommand.work_intervals })) {
                        throw orphanWorkError('ORPHAN_WORK_PREVIEW_STALE');
                    }
                    approvedOrphanResolution = resolveOrphanCardResolution({
                        row: oldRecord, contextRows, effectiveEmployee, breakConfiguration,
                        manualInterval: { start: orphanResolutionCommand.apologistiko_start,
                            end: orphanResolutionCommand.apologistiko_end,
                            pairs: orphanResolutionCommand.pairs,
                            work_intervals: orphanResolutionCommand.work_intervals },
                        riskAcknowledged: orphanResolutionCommand.risk_acknowledged === true,
                        reuseScope: orphanResolutionCommand.reuse_scope ===
                            ORPHAN_RESOLUTION_SCOPE.FUTURE_IDENTICAL
                            ? ORPHAN_RESOLUTION_SCOPE.FUTURE_IDENTICAL
                            : ORPHAN_RESOLUTION_SCOPE.ONE_TIME
                    });
                    if (approvedOrphanResolution.requiresRiskAcknowledgement === true ||
                        approvedOrphanResolution.canApprove !== true ||
                        !approvedOrphanResolution.approvedUpdates) {
                        if (approvedOrphanResolution.reason === 'ORPHAN_PAIR_SET_MISMATCH') {
                            throw Object.assign(new Error(
                                'Τα ζεύγη επίλυσης δεν συμφωνούν πλέον με τα πραγματικά ορφανά χτυπήματα.'),
                            { code: 'ORPHAN_PAIR_SET_MISMATCH', statusCode: 409 });
                        }
                        if (approvedOrphanResolution.reason ===
                            'INCOMPLETE_OR_INVALID_ORPHAN_PAIR_INTERVAL') {
                            throw Object.assign(new Error(
                                'Απαιτείται πλήρες έγκυρο διάστημα Από–Έως για κάθε ορφανό ζεύγος.'),
                            { code: 'ORPHAN_PAIR_INTERVAL_REQUIRED', statusCode: 409 });
                        }
                        if (['SPLIT_REST_BELOW_MINIMUM',
                            'SPLIT_INTERVALS_OVERLAP'].includes(
                            approvedOrphanResolution.reason)) {
                            throw Object.assign(new Error(
                                'Το χειροκίνητο σπαστό διάστημα παραβιάζει τον κανόνα ελάχιστης τρίωρης διακοπής.'),
                            { code: approvedOrphanResolution.reason, statusCode: 409 });
                        }
                        throw Object.assign(new Error(
                            'Απαιτείται ρητή επιβεβαίωση της παραβίασης 11ωρης ανάπαυσης.'),
                        { code: 'ORPHAN_REST_RISK_ACKNOWLEDGEMENT_REQUIRED', statusCode: 409 });
                    }
                    const noCardsDisplayContext = await buildNoCardsDisplayContext({
                        team: sessionTeam, companyId,
                        etos: String(new Date(oldRecord.hmeromhnia).getUTCFullYear()),
                        periodStart: oldRecord.hmeromhnia,
                        periodEnd: addDaysUtc(oldRecord.hmeromhnia, 1)
                    });
                    const orphanProtectionContext = await loadAppliedProtectionForRows([oldRecord]);
                    dailyDerived = buildApprovedOrphanDailyDerivedUpdate({
                        row: oldRecord, effectiveEmployee,
                        argiesDateSet: new Set(noCardsDisplayContext.argiesByDateKey.keys()),
                        approvedOrphanResolution,
                        appliedProtectionContext: orphanProtectionContext
                    });
                }
                Object.assign(cleanUpdates, approvedOrphanResolution.approvedUpdates);
                Object.assign(cleanUpdates, dailyDerived.derivedUpdate);
                orphanMetadata = {
                    status: 'HR_APPROVED', policy_version: ORPHAN_CARD_POLICY_VERSION,
                    orphan_type: approvedOrphanResolution.orphanType,
                    resolved_pairs: approvedOrphanResolution.resolvedPairs || [],
                    ...(approvedOrphanResolution.approvedWorkIntervals ? {
                        approved_work_intervals: approvedOrphanResolution.approvedWorkIntervals,
                        raw_card_snapshot: Object.fromEntries([...new Set([
                            ...RAW_CARD_FIELDS, ...Object.keys(oldRecord).filter(field => field.startsWith('cards_'))
                        ])].map(field => [field, oldRecord[field] ?? '']))
                    } : {}),
                    reuse_scope: approvedOrphanResolution.reuseScope,
                    approved_interval: approvedOrphanResolution.proposal,
                    reusable_decision_rule:
                        approvedOrphanResolution.reusableDecisionRule || null,
                    rest_violation: approvedOrphanResolution.rest?.hasViolation === true,
                    risk_acknowledged:
                        orphanResolutionCommand.risk_acknowledged === true,
                    rest_conflicts: approvedOrphanResolution.rest?.conflicts || [],
                    raw_cards_preserved: true,
                    apologistiko_biblio: true,
                    approved_by: changedBy,
                    approved_at: null
                };
                cleanUpdates.orphan_card_resolution = orphanMetadata;
            }

            if (zeroLengthResolutionCommand) {
                if (boundaryOverrides.prepareZeroLengthResolution) {
                    const prepared = await boundaryOverrides.prepareZeroLengthResolution({
                        oldRecord, zeroLengthResolutionCommand, changedBy
                    });
                    approvedZeroLengthResolution = prepared.approvedZeroLength;
                    dailyDerived = prepared.dailyDerived;
                } else {
                    const [employee, histories] = await Promise.all([
                        ErgazomenoiModel.findOne(finalizedEmployeeFilter({ team: sessionTeam,
                            company_kod: companyId,
                            ypokatasthma: oldRecord.ypokatasthma,
                            kodikos: oldRecord.kodikos })).lean(),
                        readOperationalHistory(IstorikoProslhpseonAllagonModel.find({ team: sessionTeam,
                            company_kod: companyId, kodikos: oldRecord.kodikos })
                            .select(CANONICAL_HISTORY_SELECT_FIELDS).lean())
                    ]);
                    const breakConfiguration = resolveBreakConfigurationForDate(
                        oldRecord.hmeromhnia, histories, employee || {}
                    );
                    const effectiveEmployee = {
                        ...getEffectiveEmployeeForDate(oldRecord, employee || {}, histories),
                        dialleima_entos_ektos_orarioy:
                            breakConfiguration.break_inside_schedule,
                        dialleima_se_lepta: breakConfiguration.break_minutes,
                        _breakConfiguration: breakConfiguration
                    };
                    approvedZeroLengthResolution = resolveZeroLengthCardResolution({
                        row: oldRecord, command: zeroLengthResolutionCommand,
                        effectiveEmployee, breakConfiguration, actor: changedBy
                    });
                    const noCardsDisplayContext = await buildNoCardsDisplayContext({
                        team: sessionTeam, companyId,
                        etos: String(new Date(oldRecord.hmeromhnia).getUTCFullYear()),
                        periodStart: oldRecord.hmeromhnia,
                        periodEnd: addDaysUtc(oldRecord.hmeromhnia, 1)
                    });
                    const protectionContext = await loadAppliedProtectionForRows([oldRecord]);
                    const preservedAccountingIntervals = Object.fromEntries(
                        ['01', '02', '03'].flatMap((pair) => [
                            [`apo_ora_${pair}_apologistika`,
                                oldRecord[`apo_ora_${pair}_apologistika`] || ''],
                            [`eos_ora_${pair}_apologistika`,
                                oldRecord[`eos_ora_${pair}_apologistika`] || '']
                        ])
                    );
                    dailyDerived = buildApprovedOrphanDailyDerivedUpdate({
                        row: oldRecord, effectiveEmployee,
                        argiesDateSet: new Set(noCardsDisplayContext.argiesByDateKey.keys()),
                        approvedOrphanResolution: {
                            approvedUpdates: { ...preservedAccountingIntervals,
                                ...approvedZeroLengthResolution.approvedUpdates },
                            policyVersion:
                                approvedZeroLengthResolution.metadata.policy_version,
                            orphanType: 'ZERO_LENGTH'
                        },
                        appliedProtectionContext: protectionContext
                    });
                }
                Object.assign(cleanUpdates, approvedZeroLengthResolution.approvedUpdates,
                    dailyDerived.derivedUpdate);
                zeroLengthMetadata = approvedZeroLengthResolution.metadata;
                cleanUpdates.zero_length_card_resolution = zeroLengthMetadata;
            }

            if (dailyResolutionCommand) {
                let dailyCanonicalDerived;
                if (boundaryOverrides.prepareDailyActualWorkResolution) {
                    ({ approvedDailyResolution, dailyCanonicalDerived } =
                        await boundaryOverrides.prepareDailyActualWorkResolution({
                            oldRecord, dailyResolutionCommand, changedBy,
                            reason: String(reason).trim()
                        }));
                } else {
                    const emergencyLeaveIntervals =
                        dailyResolutionCommand.emergency_hourly_leave_intervals;
                    if (Array.isArray(emergencyLeaveIntervals) &&
                        emergencyLeaveIntervals.length > 0) {
                        const leaveCategory = String(
                            dailyResolutionCommand.leave_category || '').trim();
                        const category = await Models_A.KathgoriesAdeiasModel.findOne({
                            kodikos: leaveCategory,
                            ...buildHrSelectableLeaveCategoryQuery()
                        }).select('_id').lean();
                        if (!category) throw Object.assign(new Error(
                            'Επιλέξτε έγκυρη κατηγορία έκτακτης ωροάδειας.'), {
                            code: 'HR_DAILY_LEAVE_CATEGORY_INVALID', statusCode: 400
                        });
                    }
                    const { effectiveEmployee } =
                        await loadHrDailyActualWorkResolutionContext({
                            sessionTeam, companyId, row: oldRecord });
                    assertHrDailyActualWorkPreviewFingerprint({ row: oldRecord,
                        command: dailyResolutionCommand, effectiveEmployee,
                        reason: String(reason).trim() });
                    approvedDailyResolution = resolveHrDailyActualWorkResolution({
                        row: oldRecord, command: dailyResolutionCommand, effectiveEmployee,
                        actor: changedBy, reason: String(reason).trim()
                    });
                    const [dailyDisplayContext, dailyProtectionContext] = await Promise.all([
                        buildNoCardsDisplayContext({ team: sessionTeam, companyId,
                            etos: String(new Date(oldRecord.hmeromhnia).getUTCFullYear()),
                            periodStart: oldRecord.hmeromhnia,
                            periodEnd: addDaysUtc(oldRecord.hmeromhnia, 1) }),
                        loadAppliedProtectionForRows([oldRecord])
                    ]);
                    dailyCanonicalDerived = buildApprovedOrphanDailyDerivedUpdate({
                        row: oldRecord, effectiveEmployee,
                        argiesDateSet: new Set(dailyDisplayContext.argiesByDateKey.keys()),
                        approvedOrphanResolution: {
                            approvedUpdates: approvedDailyResolution.approvedUpdates,
                            policyVersion: approvedDailyResolution.metadata.policy_version,
                            orphanType: 'HR_DAILY_ACTUAL_WORK'
                        },
                        appliedProtectionContext: dailyProtectionContext
                    });
                }
                Object.assign(cleanUpdates, dailyCanonicalDerived.derivedUpdate,
                    // Η ωροάδεια δεν είναι φυσική εργασία. Το πλήρες semantic
                    // σύνολο υπερισχύει μόνο στα δικά του πεδία, ενώ διατηρεί
                    // τους κοινούς υπολογισμούς νύχτας/αργίας.
                    approvedDailyResolution.approvedUpdates, {
                    hr_daily_actual_work_resolution: approvedDailyResolution.metadata
                });
            }

            const periodAccess = boundaryOverrides.getPeriodAccess
                ? await boundaryOverrides.getPeriodAccess({ req, oldRecord,
                    orphanResolutionCommand, zeroLengthResolutionCommand,
                    dailyResolutionCommand })
                : orphanResolutionCommand
                ? await assertActiveEmploymentReviewOrphanResolutionPeriod(
                    req, oldRecord.ypokatasthma, oldRecord.hmeromhnia)
                : zeroLengthResolutionCommand
                    ? await assertActiveEmploymentReviewCardEvidenceResolutionPeriod(
                        req, oldRecord.ypokatasthma, oldRecord.hmeromhnia,
                        'μηδενικού διαστήματος κάρτας',
                        'PERIOD_CONTROL_ZERO_LENGTH_RESOLUTION_NOT_ALLOWED')
                : dailyResolutionCommand
                    ? await assertActiveEmploymentReviewCardEvidenceResolutionPeriod(
                        req, oldRecord.ypokatasthma, oldRecord.hmeromhnia,
                        'ημερήσιας πραγματικής εργασίας',
                        'PERIOD_CONTROL_DAILY_ACTUAL_WORK_RESOLUTION_NOT_ALLOWED')
                    : await assertActiveEmploymentReviewPeriodNormal(
                    req, oldRecord.ypokatasthma, null, { start: oldRecord.hmeromhnia });
            if (dailyResolutionCommand &&
                periodAccess.state?.effective_mode === 'HISTORICAL_RECONSTRUCTION_STALE') {
                throw Object.assign(new Error('Η περίοδος έχει μεταβληθεί και απαιτεί νέα ιστορική ανακατασκευή.'),
                    { code: 'PERIOD_CONTROL_STALE_WRITE', statusCode: 409 });
            }
            const staleOrphanResolution = Boolean(orphanResolutionCommand &&
                periodAccess.state?.effective_mode === 'HISTORICAL_RECONSTRUCTION_STALE');
            const staleZeroLengthResolution = Boolean(zeroLengthResolutionCommand &&
                periodAccess.state?.effective_mode === 'HISTORICAL_RECONSTRUCTION_STALE');
            const periodFence = boundaryOverrides.periodFence ||
                (staleOrphanResolution ? runWithStaleOrphanResolutionWriteFence
                    : staleZeroLengthResolution
                        ? runWithStaleZeroLengthResolutionWriteFence
                        : runWithPeriodWriteFence);

            const appliedProtectionContext = boundaryOverrides.loadAppliedProtection
                ? await boundaryOverrides.loadAppliedProtection([oldRecord])
                : await loadAppliedProtectionForRows([oldRecord]);
            const protectedManualUpdate = sanitizeAppliedRepoTransferUpdate({
                rowId: oldRecord._id,
                currentRow: oldRecord,
                update: cleanUpdates,
                protectionContext: appliedProtectionContext
            });
            if (blocksInteractiveAppliedIdentityChange(protectedManualUpdate)) {
                return res.status(409).json({
                    success: false,
                    message:
                        'Η εγγραφή συμμετέχει σε εφαρμοσμένη μεταφορά ρεπό και η ταυτότητα ρεπό δεν μπορεί να αλλάξει από τη χειροκίνητη επεξεργασία.'
                });
            }
            const permittedUpdates = applyCanonicalAbsenceMetrics(
                oldRecord,
                protectedManualUpdate.sanitizedUpdate
            );
            if (dailyResolutionCommand) {
                for (const field of ['ores_apoysias_apologistika',
                    'ores_apoysias_base_apologistika', 'hmeres_apoysias_apologistika']) {
                    permittedUpdates[field] = approvedDailyResolution.approvedUpdates[field];
                }
            }
            if (staleOrphanResolution) {
                Object.assign(permittedUpdates, buildStaleOrphanResolutionWriteSet({
                    approvedUpdates: approvedOrphanResolution?.approvedUpdates,
                    metadata: orphanMetadata,
                    derivedUpdate: dailyDerived?.derivedUpdate
                }));
            }
            if (staleZeroLengthResolution) {
                Object.assign(permittedUpdates, buildStaleZeroLengthResolutionWriteSet({
                    approvedUpdates: approvedZeroLengthResolution?.approvedUpdates,
                    metadata: zeroLengthMetadata,
                    derivedUpdate: dailyDerived?.derivedUpdate
                }));
            }
            assertReviewDecisionMutualExclusion({ ...oldRecord, ...permittedUpdates });

            const oldValues = {};
            const newValues = {};

            for (const [field, value] of Object.entries(permittedUpdates)) {
                const oldValue = oldRecord[field];

                if (String(oldValue ?? '') !== String(value ?? '')) {
                    oldValues[field] = oldValue ?? '';
                    newValues[field] = value ?? '';
                }
            }

            if (Object.keys(newValues).length === 0 && !orphanResolutionCommand &&
                !zeroLengthResolutionCommand && !dailyResolutionCommand) {
                return res.json({
                    success: true,
                    message: 'Δεν υπήρχαν αλλαγές για αποθήκευση.'
                });
            }

            let persistenceResult = null;
            await periodFence({
                scope: periodAccess.scope,
                expectedToken: periodAccess.token,
                work: async ({ session }) => {
                    if (orphanResolutionCommand) {
                        const persist = boundaryOverrides.persistOrphanResolutionWrite ||
                            persistOrphanResolutionWrite;
                        persistenceResult = await persist({
                            oldRecord, semanticUpdates: permittedUpdates, changedBy,
                            reason: String(reason).trim(),
                            schemaPaths: Object.keys(ProdhlomenaOrariaModel.schema.paths),
                            rowModel: ProdhlomenaOrariaModel,
                            auditModel: ProdhlomenaOrariaAuditModel,
                            session,
                            createReusableApproval: approvedOrphanResolution?.reuseScope ===
                                ORPHAN_RESOLUTION_SCOPE.FUTURE_IDENTICAL &&
                                approvedOrphanResolution.reusableDecisionRule
                                ? (dbSession) => createOrphanReusablePolicyDecisionRecord({
                                    session: req.session, row: oldRecord,
                                    rule: approvedOrphanResolution.reusableDecisionRule,
                                    reason: String(reason).trim(),
                                    dbSession
                                }) : null
                        });
                        return;
                    }
                    if (zeroLengthResolutionCommand) {
                        const persist = boundaryOverrides.persistZeroLengthResolutionWrite ||
                            persistZeroLengthCardResolutionWrite;
                        persistenceResult = await persist({
                            oldRecord, semanticUpdates: permittedUpdates, changedBy,
                            reason: String(reason).trim(),
                            reviseApproved:
                                zeroLengthResolutionCommand.revise_approved === true,
                            schemaPaths: Object.keys(ProdhlomenaOrariaModel.schema.paths),
                            rowModel: ProdhlomenaOrariaModel,
                            auditModel: ProdhlomenaOrariaAuditModel, session
                        });
                        return;
                    }
                    if (dailyResolutionCommand) {
                        const persist = boundaryOverrides
                            .persistHrDailyActualWorkResolutionWrite ||
                            persistHrDailyActualWorkResolutionWrite;
                        persistenceResult = await persist({
                            oldRecord, semanticUpdates: permittedUpdates, changedBy,
                            reason: String(reason).trim(),
                            reviseApproved: dailyResolutionCommand.revise_approved === true,
                            schemaPaths: Object.keys(ProdhlomenaOrariaModel.schema.paths),
                            rowModel: ProdhlomenaOrariaModel,
                            auditModel: ProdhlomenaOrariaAuditModel, session
                        });
                        return;
                    }
                    const finalUpdates = { ...permittedUpdates, is_locked: true,
                        locked_by: changedBy, locked_at: new Date() };
                    const updateResult = await ProdhlomenaOrariaModel.updateOne(
                        { _id: id, team: sessionTeam, company_kod: companyId,
                            is_locked: mongoose.trusted({ $ne: true }) },
                        { $set: finalUpdates }, { session }
                    );
                    if (updateResult.matchedCount !== 1) {
                        throw Object.assign(new Error(
                            'Η εγγραφή κλειδώθηκε ή άλλαξε πριν από την αποθήκευση.'
                        ), { code: 'EMPLOYMENT_REVIEW_RECORD_LOCKED', statusCode: 409 });
                    }
                    await ProdhlomenaOrariaAuditModel.create([{
                        team: sessionTeam, company_kod: companyId,
                        prodhlomena_oraria_id: oldRecord._id, kodikos: oldRecord.kodikos,
                        ypokatasthma: oldRecord.ypokatasthma, hmeromhnia: oldRecord.hmeromhnia,
                        changedBy, reason: String(reason).trim(), oldValues, newValues
                    }], { session });
                }
            });

            return res.json({
                success: true,
                code: persistenceResult?.idempotent
                    ? (dailyResolutionCommand
                        ? 'HR_DAILY_RESOLUTION_ALREADY_APPLIED'
                        : zeroLengthResolutionCommand
                        ? 'ZERO_LENGTH_RESOLUTION_ALREADY_APPLIED'
                        : 'ORPHAN_RESOLUTION_ALREADY_APPLIED') : undefined,
                message: persistenceResult?.idempotent
                    ? (dailyResolutionCommand
                        ? 'Η ίδια ημερήσια επίλυση έχει ήδη αποθηκευτεί.'
                        : zeroLengthResolutionCommand
                        ? 'Η ίδια επίλυση μηδενικού διαστήματος έχει ήδη αποθηκευτεί.'
                        : 'Η ίδια επίλυση ορφανού χτυπήματος έχει ήδη αποθηκευτεί.')
                    : 'Η εγγραφή ενημερώθηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('[updateProdhlomenaOrariaReviewRecord] ❌', error);
            const response = buildEmploymentReviewUpdateErrorResponse(error);
            return res.status(response.status).json(response.body);
        }
    };

    static unlockProdhlomenaOrariaReviewRecord = async (req, res) => {
        try {
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;
            const changedBy =
                req.session.userName || req.session.username || req.session.userId || '';

            if (!canReviewEdit(req)) {
                return res.status(403).json({
                    success: false,
                    message: 'Δεν έχετε δικαίωμα για ξεκλείδωμα εγγραφής.'
                });
            }

            const { id } = req.params;
            const { reason = '' } = req.body;

            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρο ID εγγραφής.'
                });
            }

            if (!reason || String(reason).trim() === '') {
                return res.status(400).json({
                    success: false,
                    message: 'Παρακαλώ συμπληρώστε αιτιολογία ξεκλειδώματος.'
                });
            }

            const oldRecord = await ProdhlomenaOrariaModel.findOne({
                _id: id,
                team: sessionTeam,
                company_kod: companyId
            }).lean();

            if (!oldRecord) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε η εγγραφή.'
                });
            }

            const periodAccess = await assertActiveEmploymentReviewPeriodNormal(req, oldRecord.ypokatasthma, null, { start: oldRecord.hmeromhnia });

            if (oldRecord.is_locked !== true) {
                return res.json({
                    success: true,
                    message: 'Η εγγραφή δεν ήταν κλειδωμένη.'
                });
            }

            await runWithPeriodWriteFence({
                scope: periodAccess.scope,
                expectedToken: periodAccess.token,
                work: async ({ session }) => {
                    await ProdhlomenaOrariaModel.updateOne(
                        { _id: id, team: sessionTeam, company_kod: companyId },
                        { $set: { is_locked: false, unlocked_by: changedBy, unlocked_at: new Date() },
                            $unset: { locked_by: '', locked_at: '' } },
                        { session }
                    );
                    await ProdhlomenaOrariaAuditModel.create([{
                        team: sessionTeam, company_kod: companyId,
                        prodhlomena_oraria_id: oldRecord._id, kodikos: oldRecord.kodikos,
                        ypokatasthma: oldRecord.ypokatasthma, hmeromhnia: oldRecord.hmeromhnia,
                        changedBy, reason: String(reason).trim(),
                        oldValues: { is_locked: true, locked_by: oldRecord.locked_by || '', locked_at: oldRecord.locked_at || '' },
                        newValues: { is_locked: false, unlocked_by: changedBy }
                    }], { session });
                }
            });

            return res.json({
                success: true,
                message: 'Η εγγραφή ξεκλειδώθηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('[unlockProdhlomenaOrariaReviewRecord] ❌', error);
            return res.status(error.statusCode || 500).json({
                success: false,
                code: error.code || undefined,
                message: error.statusCode ? error.message : 'Σφάλμα κατά το ξεκλείδωμα της εγγραφής.',
                error: error.message
            });
        }
    };

    static restoreProdhlomenaOrariaReviewRecord = async (req, res) => {
        try {
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;
            const changedBy = req.session.userName || req.session.username || '';

            if (!canReviewEdit(req)) {
                return res.status(403).json({
                    success: false,
                    message: 'Δεν έχετε δικαίωμα για επαναφορά εγγραφής.'
                });
            }

            const { id, auditId } = req.params;

            if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(auditId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρα IDs.'
                });
            }

            const audit = await ProdhlomenaOrariaAuditModel.findOne({
                _id: auditId,
                team: sessionTeam,
                company_kod: companyId,
                prodhlomena_oraria_id: id
            }).lean();

            if (!audit) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε audit record.'
                });
            }

            const oldRecord = await ProdhlomenaOrariaModel.findOne({
                _id: id,
                team: sessionTeam,
                company_kod: companyId
            }).lean();

            if (!oldRecord) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε η εγγραφή.'
                });
            }

            const periodAccess = await assertActiveEmploymentReviewPeriodNormal(req, oldRecord.ypokatasthma, null, { start: oldRecord.hmeromhnia });

            // Own undefined is not missing, but cannot be round-tripped by
            // BSON audit persistence. Abort rather than silently omitting it.
            const assertAuditRepresentable = (value) => {
                if (value === undefined) throw Object.assign(new Error('Μη αναπαραστάσιμη τιμή ιστορικού.'),
                    { code: 'REVIEW_AUDIT_UNREPRESENTABLE_VALUE', statusCode: 409 });
                if (value && Object.getPrototypeOf(value) === Object.prototype && !Object.keys(value).length) {
                    throw Object.assign(new Error('Το schema ιστορικού παραλείπει κενά αντικείμενα.'),
                        { code: 'REVIEW_AUDIT_UNREPRESENTABLE_VALUE', statusCode: 409 });
                }
                if (value && typeof value === 'object') Object.values(value).forEach(assertAuditRepresentable);
            };
            const requestedRestoreValues = { ...(audit.oldValues || {}) };
            Object.values(requestedRestoreValues).forEach(assertAuditRepresentable);
            const previouslyMissingKeys = Object.keys(audit.newValues || {})
                .filter((key) => !Object.hasOwn(requestedRestoreValues, key));
            // Validation only: own undefined attempts differ from every valid
            // applied identity value. Never send these placeholders to MongoDB.
            const unsetProtectionInput = Object.fromEntries(previouslyMissingKeys.map((key) => [key, undefined]));
            const appliedProtectionContext = await loadAppliedProtectionForRows([oldRecord]);
            const protectedRestoreUpdate = sanitizeAppliedRepoTransferUpdate({
                rowId: oldRecord._id,
                currentRow: oldRecord,
                update: { ...requestedRestoreValues, ...unsetProtectionInput },
                protectionContext: appliedProtectionContext
            });
            if (blocksInteractiveAppliedIdentityChange(protectedRestoreUpdate)) {
                return res.status(409).json({
                    success: false,
                    message:
                        'Η επαναφορά θα άλλαζε ταυτότητα ρεπό που προστατεύεται από εφαρμοσμένη μεταφορά.'
                });
            }
            await runWithPeriodWriteFence({
                scope: periodAccess.scope,
                expectedToken: periodAccess.token,
                work: async ({ session }) => {
                    return require('../../services/ergazomenoi/apasxoliseisReviewRestoreWriter').writeReviewRestore({ session, req, id, sessionTeam, companyId, requestedRestoreValues, unsetProtectionInput, previouslyMissingKeys, oldRecord, changedBy, auditId, assertAuditRepresentable, ProdhlomenaOrariaModel, ProdhlomenaOrariaAuditModel, loadAppliedRepoTransferProtectionContext, sanitizeAppliedRepoTransferUpdate, blocksInteractiveAppliedIdentityChange });
                }
            });

            return res.json({
                success: true,
                message: 'Η επαναφορά ολοκληρώθηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('[restoreProdhlomenaOrariaReviewRecord] ❌', error);
            return res.status(error.statusCode || 500).json({
                success: false,
                code: error.code || undefined,
                message: req.repoUndo ? 'Η αναίρεση δεν ολοκληρώθηκε. ' + (error.statusCode ? error.message : 'Η αποθήκευση δεν επιβεβαιώθηκε.') + ' 1. Ελέγξτε το ιστορικό της ημέρας. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε. Η κατάσταση αποθήκευσης χρειάζεται επιβεβαίωση. Κωδικός αναφοράς: ' + (error.code || 'STAGE3_REPO_UNDO_FAILED') : error.statusCode ? error.message : 'Σφάλμα κατά την επαναφορά.',
                error: error.message
            });
        }
    };

    static getProdhlomenaOrariaReviewAudit = async (req, res) => {
        try {
            const sessionTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;
            const { id } = req.params;

            if (!mongoose.Types.ObjectId.isValid(id)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρο ID εγγραφής.'
                });
            }

            const rows = await ProdhlomenaOrariaAuditModel.find({
                team: sessionTeam,
                company_kod: companyId,
                prodhlomena_oraria_id: id
            })
                .sort({ changedAt: -1 })
                .limit(100)
                .lean();

            return res.json({
                success: true,
                rows
            });
        } catch (error) {
            console.error('[getProdhlomenaOrariaReviewAudit] ❌', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ανάκτηση ιστορικού αλλαγών.',
                error: error.message
            });
        }
    };

    // ============================================================================
    // ✅ E7N: Επιλογή τρόπου αποστολής στο ΕΡΓΑΝΗ
    //
    // Υποστηρίζει δύο ροές:
    // 1) XML + Playwright  -> Προσωρινή καταχώρηση στο ΕΡΓΑΝΗ
    // 2) JSON + REST API   -> Οριστική υποβολή στο ΕΡΓΑΝΗ και επιστροφή πρωτοκόλλου
    //
    // Αναμενόμενο body από fetch:
    // {
    //   "ergazomenosId": "...",                 // _id εργαζόμενου ή kodikos εργαζόμενου
    //   "ypokatasthma": "0",                    // προαιρετικά, αλλιώς από εργαζόμενο
    //   "erganiUploadMethod": "xml" | "rest",   // default: "xml"
    //   "options": { ... }                      // προαιρετικά overrides για ημερομηνίες/σχόλια
    // }
    // ============================================================================
    static submitE7NToErganh = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const body = req.body || {};

            const ergazomenosId =
                body.ergazomenosId || body.employeeId || body.id || body.kodikos || '';

            if (!ergazomenosId) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο εργαζόμενος για την υποβολή Ε7Ν.'
                });
            }

            const rawUploadMethod =
                body.erganiUploadMethod ||
                body.submissionMethod ||
                body.uploadMethod ||
                body.method ||
                'xml';

            const uploadMethod = String(rawUploadMethod).trim().toLowerCase();

            if (!['xml', 'rest', 'json', 'json_rest'].includes(uploadMethod)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρος τρόπος αποστολής. Επιτρεπτές τιμές: xml ή rest.'
                });
            }

            // --------------------------------------------------------------------
            // 1) Φόρτωση εργαζομένου
            // --------------------------------------------------------------------
            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                employeeQuery._id = ergazomenosId;
            } else {
                employeeQuery.kodikos = String(ergazomenosId).trim();
            }

            const ergazomenos = await ErgazomenoiModel.findOne(finalizedEmployeeFilter(employeeQuery)).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος για την υποβολή Ε7Ν.'
                });
            }

            // --------------------------------------------------------------------
            // 2) Φόρτωση εταιρείας
            // --------------------------------------------------------------------
            let companyData = null;

            if (mongoose.Types.ObjectId.isValid(String(companyId))) {
                companyData = await CompaniesModel.findById(companyId).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({
                    kod: companyId
                }).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({
                    kodikos: companyId
                }).lean();
            }

            if (!companyData) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν τα στοιχεία της εταιρείας.'
                });
            }

            // --------------------------------------------------------------------
            // 3) Φόρτωση υποκαταστήματος
            // --------------------------------------------------------------------
            const selectedYpokatasthma =
                body.ypokatasthma ||
                body.ypokatasthmata ||
                body.ypokatasthmata_stathera ||
                ergazomenos.ypokatasthma ||
                ergazomenos.ypokatasthma_kodikos ||
                '0';

            let ypokatasthmataData = await YpokatasthmataModel.findOne({
                companykod_object: companyId,
                kodikos: String(selectedYpokatasthma)
            }).lean();

            if (!ypokatasthmataData) {
                ypokatasthmataData = await YpokatasthmataModel.findOne({
                    company: companyData.kod || companyData.kodikos || companyId,
                    kodikos: String(selectedYpokatasthma)
                }).lean();
            }

            if (!ypokatasthmataData) {
                return res.status(404).json({
                    success: false,
                    message: `Δεν βρέθηκε το υποκατάστημα ${selectedYpokatasthma}.`
                });
            }

            // --------------------------------------------------------------------
            // 4) Credentials ΕΡΓΑΝΗ από PasswordsModel, όπως στο υπάρχον XML flow
            // --------------------------------------------------------------------
            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            // --------------------------------------------------------------------
            // 5) Options προς generator.
            // Κρατάμε όσα overrides έρχονται από body.options και επιτρέπουμε
            // και top-level fields για ευκολότερο fetch από UI.
            // --------------------------------------------------------------------
            const generatorOptions = {
                ...(body.options || {}),

                hmeromhnia_apoxorhshs:
                    body.hmeromhnia_apoxorhshs ||
                    body.hmeromhnia_apoxwrhshs ||
                    body.apolysisdate ||
                    body.options?.hmeromhnia_apoxorhshs ||
                    body.options?.hmeromhnia_apoxwrhshs ||
                    body.options?.apolysisdate,

                hmeromhnia_lhxhs_symbashs:
                    body.hmeromhnia_lhxhs_symbashs ||
                    body.lixisymbashdate ||
                    body.options?.hmeromhnia_lhxhs_symbashs ||
                    body.options?.lixisymbashdate,

                comments:
                    body.comments ||
                    body.f_comments ||
                    body.options?.comments ||
                    body.options?.f_comments ||
                    ''
            };

            // --------------------------------------------------------------------
            // 6Α) XML + Playwright -> Προσωρινή καταχώρηση
            // --------------------------------------------------------------------
            if (uploadMethod === 'xml') {
                const xmlResult = await generateE7NXML(
                    ergazomenos,
                    companyData,
                    ypokatasthmataData,
                    generatorOptions
                );

                const tmpXmlDir = path.join(process.cwd(), 'tmp', 'erganh-xml');

                if (!fs.existsSync(tmpXmlDir)) {
                    fs.mkdirSync(tmpXmlDir, { recursive: true });
                }

                const xmlFilename =
                    xmlResult.filename ||
                    `${String(ergazomenos._id || ergazomenos.kodikos || 'E7N')}_E7N.xml`;

                const xmlPath = path.join(tmpXmlDir, xmlFilename);

                fs.writeFileSync(xmlPath, xmlResult.xml, 'utf8');

                const uploadResult = await uploadE3ToErganh(
                    companyId,
                    xmlPath,
                    userId,
                    {
                        username: creds.username,
                        password: creds.password
                    },
                    {
                        xmlType: 'ma_222',
                        isPermanent: false
                    }
                );

                return res.status(uploadResult?.success ? 200 : 400).json({
                    success: !!uploadResult?.success,
                    uploadMethod: 'xml',
                    temporary: true,
                    finalSubmission: false,
                    message: uploadResult?.success
                        ? 'Το E7N XML δημιουργήθηκε και ανέβηκε στο ΕΡΓΑΝΗ ως προσωρινή καταχώρηση.'
                        : uploadResult?.userMessage ||
                          'Το E7N XML δημιουργήθηκε, αλλά η αποστολή στο ΕΡΓΑΝΗ απέτυχε.',
                    filename: xmlFilename,
                    xmlPath,
                    s3Key: xmlResult.s3Key,
                    s3Url: xmlResult.s3Url,
                    generator: {
                        success: xmlResult.success,
                        saveError: xmlResult.saveError || null
                    },
                    erganh: uploadResult
                });
            }

            // --------------------------------------------------------------------
            // 6Β) JSON + REST API -> Οριστική υποβολή
            // --------------------------------------------------------------------
            const jsonResult = await generateE7NJSON(
                ergazomenos,
                companyData,
                ypokatasthmataData,
                generatorOptions
            );

            const payload = jsonResult.payload || jsonResult.json;

            const restResult = await uploadJsonDocumentToErgani({
                submissionCode: 'WebE7N',
                payload,
                creds,
                fetchSubmittedPdf: true,
                externalAction: req.employeeExternalAction
            });

            const submittedPdfBuffer = restResult?.submittedPdf?.buffer || null;
            const submittedPdfContentType =
                restResult?.submittedPdf?.contentType || 'application/pdf';

            let pdfStorage = {
                pdfSaved: false,
                pdfFilename: null,
                pdfS3Key: null,
                pdfS3Url: null,
                pdfRelativePath: null,
                pdfSizeBytes: 0,
                pdfContentType: submittedPdfContentType,
                pdfSaveError: restResult?.submittedPdf?.error || null
            };

            if (restResult?.success) {
                const isValidPdfBuffer =
                    Buffer.isBuffer(submittedPdfBuffer) &&
                    submittedPdfBuffer.length > 5 &&
                    submittedPdfBuffer.subarray(0, 5).toString() === '%PDF-';

                if (isValidPdfBuffer) {
                    pdfStorage = await saveSubmittedErganiPdfToS3({
                        pdfBuffer: submittedPdfBuffer,
                        contentType: 'application/pdf',
                        ergazomenos,
                        companyData,
                        restResult
                    });
                } else {
                    pdfStorage = {
                        pdfSaved: false,
                        pdfFilename: null,
                        pdfS3Key: null,
                        pdfS3Url: null,
                        pdfRelativePath: null,
                        pdfSizeBytes: 0,
                        pdfContentType: null,
                        pdfSaveError:
                            restResult?.submittedPdf?.error ||
                            `Το ΕΡΓΑΝΗ δεν επέστρεψε έγκυρο PDF. Content-Type: ${
                                restResult?.submittedPdf?.rawContentType ||
                                restResult?.submittedPdf?.contentType ||
                                'unknown'
                            }`
                    };
                }
            }

            const effectiveSubmitDate = parseErganiSubmitDate(restResult?.submitDate) || new Date();

            const submissionYear = effectiveSubmitDate.getFullYear();
            const submissionMonth = effectiveSubmitDate.getMonth() + 1;
            const submissionDay = effectiveSubmitDate.getDate();

            const erganhLog = await ErgazomenoiErganhModel.create({
                team: sessionTeam,
                companykod_object: companyData?._id || companyId,
                companykod: companyData?.kod || companyData?.kodikos || '',

                ergazomenos_object: ergazomenos?._id,
                ergazomenos_kodikos: ergazomenos?.kodikos || '',
                ergazomenos_afm: ergazomenos?.afm || '',
                ergazomenos_eponymo: ergazomenos?.eponymo || '',
                ergazomenos_onoma: ergazomenos?.onoma || '',

                ypokatasthma_object: ypokatasthmataData?._id || null,
                ypokatasthma_kodikos:
                    ypokatasthmataData?.kodikos || ypokatasthmataData?.kod || selectedYpokatasthma,

                submission_code: 'WebE7N',
                submission_id: restResult?.submission?.id || null,
                submission_description: restResult?.submission?.description || '',
                process_code: 'ma_222',
                process_description: 'Λύση Σύμβασης Ορισμένου Χρόνου (E7N)',

                upload_method: 'REST',
                submission_status: restResult?.success ? 'SUCCESS' : 'FAILED',
                is_temporary: false,
                is_final: restResult?.success === true,
                environment: process.env.ERGANI_ENV || 'trial',

                protocol: restResult?.protocol || null,

                submit_date_text: restResult?.submitDate || null,
                submit_date: effectiveSubmitDate,
                erganh_submission_id: restResult?.id || null,

                submission_year: submissionYear,
                submission_month: submissionMonth,
                submission_day: submissionDay,

                pdf_s3_key: pdfStorage.pdfS3Key,
                pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath,
                pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType,
                pdf_size_bytes: pdfStorage.pdfSizeBytes,

                request_payload: payload,
                ...providerLogFields(req, payload),
                erganh_raw_response: restResult?.raw || null,
                error_message: restResult?.success ? pdfStorage.pdfSaveError : restResult?.error,

                created_by_user: userId,
                created_by_username: req.session?.userName || req.session?.username || ''
            });

            const sanitizedErgani = sanitizeErganiResultForResponse(restResult);
            const pdfDeferred = restResult?.submittedPdf?.pdfDeferred === true;

            return res.status(restResult?.success ? 200 : 400).json({
                success: !!restResult?.success,
                submissionCode: 'WebE7N',
                processDescription: 'Λύση Σύμβασης Ορισμένου Χρόνου (E7N)',
                uploadMethod: 'rest',
                temporary: false,
                finalSubmission: true,
                message: restResult?.success
                    ? 'Το E7N υποβλήθηκε οριστικά μέσω REST API.'
                    : restResult?.error || 'Η οριστική υποβολή E7N μέσω REST API απέτυχε.',
                protocol: restResult?.protocol || null,
                submitDate: restResult?.submitDate || null,
                erganhSubmissionId: restResult?.id || null,
                erganhLogId: erganhLog?._id || null,
                pdfSaved: pdfStorage.pdfSaved,
                pdfUrl:
                    pdfStorage.pdfSaved && erganhLog?._id
                        ? getErganiPdfRoute(erganhLog._id)
                        : '',
                pdfFilename: pdfStorage.pdfFilename,
                pdfSizeBytes: pdfStorage.pdfSizeBytes,
                pdfSaveError: pdfStorage.pdfSaveError,
                pdfDeferred,
                pdfWarning: getErganiPdfDeferredWarning(pdfDeferred),
                submission: restResult?.submission || null,
                erganh: sanitizedErgani
            });
        } catch (error) {
            console.error('[submitE7NToErganh] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την αποστολή E7N στο ΕΡΓΑΝΗ.',
                error: error.message || String(error)
            });
        }
    };

    // ============================================================================
    // ✅ E3N: Επιλογή τρόπου αποστολής στο ΕΡΓΑΝΗ
    //
    // Υποστηρίζει δύο ροές:
    // 1) XML + Playwright  -> Προσωρινή καταχώρηση στο ΕΡΓΑΝΗ
    // 2) JSON + REST API   -> Οριστική υποβολή στο ΕΡΓΑΝΗ και επιστροφή πρωτοκόλλου
    //
    // Αναμενόμενο body από fetch:
    // {
    //   "ergazomenosId": "...",                 // _id εργαζόμενου ή kodikos εργαζόμενου
    //   "ypokatasthma": "0",                    // προαιρετικά, αλλιώς από εργαζόμενο
    //   "erganiUploadMethod": "xml" | "rest"    // default: "xml"
    // }
    // ============================================================================
    static compareE3NBeforeRestSubmit = async (req, res) => {
        try {
            const result = await compareE3NPreSubmit({
                sessionTeam: req.session?.userTeam,
                companyId: req.session?.companyInUse,
                body: req.body || {}
            });

            return res.status(200).json(result);
        } catch (error) {
            console.error('[compareE3NBeforeRestSubmit] ❌', error.message || error);

            return res.status(error.status || 500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά τον έλεγχο πριν την οριστική Ε3Ν.',
                error: error.message || String(error)
            });
        }
    };

    static submitE3NToErganh = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const body = req.body || {};

            const ergazomenosId =
                body.ergazomenosId || body.employeeId || body.id || body.kodikos || '';

            if (!ergazomenosId) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο εργαζόμενος για την υποβολή Ε3Ν.'
                });
            }

            const rawUploadMethod =
                body.erganiUploadMethod ||
                body.submissionMethod ||
                body.uploadMethod ||
                body.method ||
                'xml';

            const uploadMethod = String(rawUploadMethod).trim().toLowerCase();

            if (!['xml', 'rest', 'json', 'json_rest'].includes(uploadMethod)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρος τρόπος αποστολής. Επιτρεπτές τιμές: xml ή rest.'
                });
            }

            // --------------------------------------------------------------------
            // 1) Φόρτωση εργαζομένου
            // --------------------------------------------------------------------
            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                employeeQuery._id = ergazomenosId;
            } else {
                employeeQuery.kodikos = String(ergazomenosId).trim();
            }

            const ergazomenos = await ErgazomenoiModel.findOne(finalizedEmployeeFilter(employeeQuery)).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος για την υποβολή Ε3Ν.'
                });
            }

            // --------------------------------------------------------------------
            // 2) Φόρτωση εταιρείας
            // --------------------------------------------------------------------
            let companyData = null;

            if (mongoose.Types.ObjectId.isValid(String(companyId))) {
                companyData = await CompaniesModel.findById(companyId).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({
                    kod: companyId
                }).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({
                    kodikos: companyId
                }).lean();
            }

            if (!companyData) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν τα στοιχεία της εταιρείας.'
                });
            }

            // --------------------------------------------------------------------
            // 3) Φόρτωση υποκαταστήματος
            // --------------------------------------------------------------------
            const selectedYpokatasthma =
                body.ypokatasthma ||
                body.ypokatasthmata ||
                body.ypokatasthmata_stathera ||
                ergazomenos.ypokatasthma ||
                ergazomenos.ypokatasthma_kodikos ||
                '0';

            let ypokatasthmataData = await YpokatasthmataModel.findOne({
                companykod_object: companyId,
                kodikos: String(selectedYpokatasthma)
            }).lean();

            if (!ypokatasthmataData) {
                ypokatasthmataData = await YpokatasthmataModel.findOne({
                    company: companyData.kod || companyData.kodikos || companyId,
                    kodikos: String(selectedYpokatasthma)
                }).lean();
            }

            if (!ypokatasthmataData) {
                return res.status(404).json({
                    success: false,
                    message: `Δεν βρέθηκε το υποκατάστημα ${selectedYpokatasthma}.`
                });
            }

            // --------------------------------------------------------------------
            // 4) Credentials ΕΡΓΑΝΗ από PasswordsModel, όπως στο υπάρχον flow
            // --------------------------------------------------------------------
            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            // --------------------------------------------------------------------
            // 5Α) XML + Playwright -> Προσωρινή καταχώρηση
            // --------------------------------------------------------------------
            if (uploadMethod === 'xml') {
                const xmlResult = await generateE3XML(ergazomenos, companyData, ypokatasthmataData);

                const tmpXmlDir = path.join(process.cwd(), 'tmp', 'erganh-xml');

                if (!fs.existsSync(tmpXmlDir)) {
                    fs.mkdirSync(tmpXmlDir, { recursive: true });
                }

                const xmlFilename =
                    xmlResult.filename ||
                    `${String(ergazomenos._id || ergazomenos.kodikos || 'E3N')}_E3N.xml`;

                const xmlPath = path.join(tmpXmlDir, xmlFilename);

                fs.writeFileSync(xmlPath, xmlResult.xml, 'utf8');

                const uploadResult = await uploadE3ToErganh(
                    companyId,
                    xmlPath,
                    userId,
                    {
                        username: creds.username,
                        password: creds.password
                    },
                    {
                        // Για Πρόσληψη WebE3N:
                        // trial id: 93, production id: 213.
                        // Το XML portal flow συνήθως χρησιμοποιεί το production process code.
                        // Αν στο trial σου θέλει ρητά ma_93, άλλαξε μόνο αυτή τη γραμμή σε 'ma_93'.
                        xmlType: 'ma_213',
                        isPermanent: false
                    }
                );

                return res.status(uploadResult?.success ? 200 : 400).json({
                    success: !!uploadResult?.success,
                    uploadMethod: 'xml',
                    temporary: true,
                    finalSubmission: false,
                    message: uploadResult?.success
                        ? 'Το E3N XML δημιουργήθηκε και ανέβηκε στο ΕΡΓΑΝΗ ως προσωρινή καταχώρηση.'
                        : uploadResult?.userMessage ||
                          'Το E3N XML δημιουργήθηκε, αλλά η αποστολή στο ΕΡΓΑΝΗ απέτυχε.',
                    filename: xmlFilename,
                    xmlPath,
                    s3Key: xmlResult.s3Key,
                    s3Url: xmlResult.s3Url,
                    generator: {
                        success: xmlResult.success,
                        saveError: xmlResult.saveError || null
                    },
                    erganh: uploadResult
                });
            }

            // --------------------------------------------------------------------
            // 5Β) JSON + REST API -> Οριστική υποβολή
            // --------------------------------------------------------------------
            const jsonResult = await generateE3NJSON(ergazomenos, companyData, ypokatasthmataData);

            const payload = jsonResult.payload || jsonResult.json;

            const restResult = await uploadJsonDocumentToErgani({
                submissionCode: 'WebE3N',
                payload,
                creds,
                fetchSubmittedPdf: true,
                externalAction: req.employeeExternalAction
            });

            const submittedPdfBuffer = restResult?.submittedPdf?.buffer || null;
            const submittedPdfContentType =
                restResult?.submittedPdf?.contentType || 'application/pdf';

            let pdfStorage = {
                pdfSaved: false,
                pdfFilename: null,
                pdfS3Key: null,
                pdfS3Url: null,
                pdfRelativePath: null,
                pdfSizeBytes: 0,
                pdfContentType: submittedPdfContentType,
                pdfSaveError: restResult?.submittedPdf?.error || null
            };

            if (restResult?.success) {
                const isValidPdfBuffer =
                    Buffer.isBuffer(submittedPdfBuffer) &&
                    submittedPdfBuffer.length > 5 &&
                    submittedPdfBuffer.subarray(0, 5).toString() === '%PDF-';

                if (isValidPdfBuffer) {
                    pdfStorage = await saveSubmittedErganiPdfToS3({
                        pdfBuffer: submittedPdfBuffer,
                        contentType: 'application/pdf',
                        ergazomenos,
                        companyData,
                        restResult
                    });
                } else {
                    pdfStorage = {
                        pdfSaved: false,
                        pdfFilename: null,
                        pdfS3Key: null,
                        pdfS3Url: null,
                        pdfRelativePath: null,
                        pdfSizeBytes: 0,
                        pdfContentType: null,
                        pdfSaveError:
                            restResult?.submittedPdf?.error ||
                            `Το ΕΡΓΑΝΗ δεν επέστρεψε έγκυρο PDF. Content-Type: ${
                                restResult?.submittedPdf?.rawContentType ||
                                restResult?.submittedPdf?.contentType ||
                                'unknown'
                            }`
                    };
                }
            }

            const effectiveSubmitDate = parseErganiSubmitDate(restResult?.submitDate) || new Date();

            const submissionYear = effectiveSubmitDate.getFullYear();
            const submissionMonth = effectiveSubmitDate.getMonth() + 1;
            const submissionDay = effectiveSubmitDate.getDate();

            const erganhLog = await ErgazomenoiErganhModel.create({
                team: sessionTeam,
                companykod_object: companyData?._id || companyId,
                companykod: companyData?.kod || companyData?.kodikos || '',

                ergazomenos_object: ergazomenos?._id,
                ergazomenos_kodikos: ergazomenos?.kodikos || '',
                ergazomenos_afm: ergazomenos?.afm || '',
                ergazomenos_eponymo: ergazomenos?.eponymo || '',
                ergazomenos_onoma: ergazomenos?.onoma || '',

                ypokatasthma_object: ypokatasthmataData?._id || null,
                ypokatasthma_kodikos:
                    ypokatasthmataData?.kodikos || ypokatasthmataData?.kod || selectedYpokatasthma,

                submission_code: 'WebE3N',
                submission_id: restResult?.submission?.id || null,
                submission_description: restResult?.submission?.description || '',
                process_code: process.env.ERGANI_ENV === 'production' ? 'ma_213' : 'ma_93',
                process_description: 'Πρόσληψη (E3N)',

                upload_method: 'REST',
                submission_status: restResult?.success ? 'SUCCESS' : 'FAILED',
                is_temporary: false,
                is_final: restResult?.success === true,
                environment: process.env.ERGANI_ENV || 'trial',

                protocol: restResult?.protocol || null,

                submit_date_text: restResult?.submitDate || null,
                submit_date: effectiveSubmitDate,
                erganh_submission_id: restResult?.id || null,

                submission_year: submissionYear,
                submission_month: submissionMonth,
                submission_day: submissionDay,

                pdf_s3_key: pdfStorage.pdfS3Key,
                pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath,
                pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType,
                pdf_size_bytes: pdfStorage.pdfSizeBytes,

                request_payload: payload,
                ...providerLogFields(req, payload),
                erganh_raw_response: restResult?.raw || null,
                error_message: restResult?.success ? pdfStorage.pdfSaveError : restResult?.error,

                created_by_user: userId,
                created_by_username: req.session?.userName || req.session?.username || ''
            });

            const sanitizedErgani = sanitizeErganiResultForResponse(restResult);
            const pdfDeferred = restResult?.submittedPdf?.pdfDeferred === true;

            return res.status(restResult?.success ? 200 : 400).json({
                success: !!restResult?.success,
                submissionCode: 'WebE3N',
                processDescription: 'Πρόσληψη (E3N)',
                uploadMethod: 'rest',
                temporary: false,
                finalSubmission: true,
                message: restResult?.success
                    ? 'Το E3N υποβλήθηκε οριστικά μέσω REST API.'
                    : restResult?.error || 'Η οριστική υποβολή E3N μέσω REST API απέτυχε.',
                protocol: restResult?.protocol || null,
                submitDate: restResult?.submitDate || null,
                erganhSubmissionId: restResult?.id || null,
                erganhLogId: erganhLog?._id || null,
                pdfSaved: pdfStorage.pdfSaved,
                pdfUrl:
                    pdfStorage.pdfSaved && erganhLog?._id
                        ? getErganiPdfRoute(erganhLog._id)
                        : '',
                pdfFilename: pdfStorage.pdfFilename,
                pdfSizeBytes: pdfStorage.pdfSizeBytes,
                pdfSaveError: pdfStorage.pdfSaveError,
                pdfDeferred,
                pdfWarning: getErganiPdfDeferredWarning(pdfDeferred),
                submission: restResult?.submission || null,
                erganh: sanitizedErgani
            });
        } catch (error) {
            console.error('[submitE3NToErganh] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την αποστολή E3N στο ΕΡΓΑΝΗ.',
                error: error.message || String(error)
            });
        }
    };

    // ============================================================================
    // ✅ E6N XML / REST JSON UPLOAD - WebE6NMP / WebE6NXP
    //    WebE6NMP: Trial id 109 / Production id 221
    //    WebE6NXP: Trial id 107 / Production id 220
    // ============================================================================
    static submitE6NToErganh = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const body = req.body || {};
            const ergazomenosId =
                body.ergazomenosId || body.employeeId || body.id || body.kodikos || '';

            if (!ergazomenosId) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο εργαζόμενος για την υποβολή E6N.'
                });
            }

            const e6nType = normalizeE6NType(
                body.e6nType ||
                    body.submissionCode ||
                    body.submission_code ||
                    body.processCode ||
                    body.process_code ||
                    body.lhxh_type ||
                    body.type ||
                    'WebE6NXP'
            );
            const config = E6N_CONFIG[e6nType];

            const rawUploadMethod =
                body.erganiUploadMethod ||
                body.submissionMethod ||
                body.uploadMethod ||
                body.method ||
                'xml';

            const uploadMethod = String(rawUploadMethod).trim().toLowerCase();

            if (!['xml', 'rest', 'json', 'json_rest'].includes(uploadMethod)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρος τρόπος αποστολής. Επιτρεπτές τιμές: xml ή rest.'
                });
            }

            // --------------------------------------------------------------------
            // 1) Φόρτωση εργαζομένου
            // --------------------------------------------------------------------
            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                employeeQuery._id = ergazomenosId;
            } else {
                employeeQuery.kodikos = String(ergazomenosId).trim();
            }

            const ergazomenos = await ErgazomenoiModel.findOne(finalizedEmployeeFilter(employeeQuery)).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος για την υποβολή E6N.'
                });
            }

            // --------------------------------------------------------------------
            // 2) Φόρτωση εταιρείας
            // --------------------------------------------------------------------
            let companyData = null;

            if (mongoose.Types.ObjectId.isValid(String(companyId))) {
                companyData = await CompaniesModel.findById(companyId).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kod: companyId }).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kodikos: companyId }).lean();
            }

            if (!companyData) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν τα στοιχεία της εταιρείας.'
                });
            }

            // --------------------------------------------------------------------
            // 3) Φόρτωση υποκαταστήματος
            // --------------------------------------------------------------------
            const selectedYpokatasthma =
                body.ypokatasthma ||
                body.ypokatasthmata ||
                body.ypokatasthmata_stathera ||
                ergazomenos.ypokatasthma ||
                ergazomenos.ypokatasthma_kodikos ||
                '0';

            let ypokatasthmataData = await YpokatasthmataModel.findOne({
                companykod_object: companyId,
                kodikos: String(selectedYpokatasthma)
            }).lean();

            if (!ypokatasthmataData) {
                ypokatasthmataData = await YpokatasthmataModel.findOne({
                    company: companyData.kod || companyData.kodikos || companyId,
                    kodikos: String(selectedYpokatasthma)
                }).lean();
            }

            if (!ypokatasthmataData) {
                return res.status(404).json({
                    success: false,
                    message: `Δεν βρέθηκε το υποκατάστημα ${selectedYpokatasthma}.`
                });
            }

            // --------------------------------------------------------------------
            // 4) Credentials ΕΡΓΑΝΗ από PasswordsModel
            // --------------------------------------------------------------------
            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            // --------------------------------------------------------------------
            // 5) Options προς generator.
            // --------------------------------------------------------------------
            const generatorOptions = {
                ...(body.options || {}),

                hmeromhnia_apolysis:
                    body.hmeromhnia_apolysis ||
                    body.hmeromhnia_apolyshs ||
                    body.hmeromhnia_apoxorhshs ||
                    body.hmeromhnia_apoxwrhshs ||
                    body.apolysisdate ||
                    body.apoxwrisi_date ||
                    body.options?.hmeromhnia_apolysis ||
                    body.options?.hmeromhnia_apolyshs ||
                    body.options?.hmeromhnia_apoxorhshs ||
                    body.options?.hmeromhnia_apoxwrhshs ||
                    body.options?.apolysisdate ||
                    body.options?.apoxwrisi_date,

                proidopoihshdate:
                    body.f_proidopoihshdate ||
                    body.proidopoihshdate ||
                    body.hmeromhnia_koinopoihshs_kataggelias ||
                    body.hmeromhnia_proidopoihshs ||
                    body.hmeromhnia_proeidopoihshs ||
                    body.options?.f_proidopoihshdate ||
                    body.options?.proidopoihshdate ||
                    body.options?.hmeromhnia_koinopoihshs_kataggelias ||
                    body.options?.hmeromhnia_proidopoihshs ||
                    body.options?.hmeromhnia_proeidopoihshs,

                minesproidopoihsh:
                    body.f_minesproidopoihsh ||
                    body.minesproidopoihsh ||
                    body.mhnes_proeidopoihshs ||
                    body.mines_proidopoihshs ||
                    body.mines_proeidopoihshs ||
                    body.options?.f_minesproidopoihsh ||
                    body.options?.minesproidopoihsh ||
                    body.options?.mhnes_proeidopoihshs ||
                    body.options?.mines_proidopoihshs ||
                    body.options?.mines_proeidopoihshs,

                koinopoihshdate:
                    body.f_koinopoihshdate ||
                    body.koinopoihshdate ||
                    body.hmeromhnia_koinopoihshs ||
                    body.hmeromhnia_koinopoihshs_kataggelias ||
                    body.options?.f_koinopoihshdate ||
                    body.options?.koinopoihshdate ||
                    body.options?.hmeromhnia_koinopoihshs ||
                    body.options?.hmeromhnia_koinopoihshs_kataggelias,

                poso_apozimiosis:
                    body.f_posoapozimiosis ||
                    body.posoapozimiosis ||
                    body.poso_apozimiosis ||
                    body.options?.f_posoapozimiosis ||
                    body.options?.posoapozimiosis ||
                    body.options?.poso_apozimiosis,

                comments:
                    body.comments ||
                    body.f_comments ||
                    body.options?.comments ||
                    body.options?.f_comments ||
                    '',

                e6_pdf_base64:
                    body.e6_pdf_base64 ||
                    body.e6n_pdf_base64 ||
                    body.f_file ||
                    body.options?.e6_pdf_base64 ||
                    body.options?.e6n_pdf_base64 ||
                    body.options?.f_file,

                allowFallbackPdf:
                    body.allowFallbackPdf !== false && body.options?.allowFallbackPdf !== false
            };

            // --------------------------------------------------------------------
            // 6Α) XML + Playwright -> Προσωρινή καταχώρηση
            // --------------------------------------------------------------------
            if (uploadMethod === 'xml') {
                const xmlResult =
                    e6nType === 'MP'
                        ? await generateE6NMPXML(
                              ergazomenos,
                              companyData,
                              ypokatasthmataData,
                              generatorOptions
                          )
                        : await generateE6NXPXML(
                              ergazomenos,
                              companyData,
                              ypokatasthmataData,
                              generatorOptions
                          );

                const tmpXmlDir = path.join(process.cwd(), 'tmp', 'erganh-xml');

                if (!fs.existsSync(tmpXmlDir)) {
                    fs.mkdirSync(tmpXmlDir, { recursive: true });
                }

                const xmlFilename =
                    xmlResult.filename ||
                    `${String(ergazomenos._id || ergazomenos.kodikos || config.folder)}_${config.folder}.xml`;

                const xmlPath = path.join(tmpXmlDir, xmlFilename);

                fs.writeFileSync(xmlPath, xmlResult.xml, 'utf8');

                const uploadResult = await uploadE3ToErganh(
                    companyId,
                    xmlPath,
                    userId,
                    {
                        username: creds.username,
                        password: creds.password
                    },
                    {
                        xmlType: config.xmlType,
                        isPermanent: false
                    }
                );

                return res.status(uploadResult?.success ? 200 : 400).json({
                    success: !!uploadResult?.success,
                    uploadMethod: 'xml',
                    temporary: true,
                    finalSubmission: false,
                    submissionCode: config.submissionCode,
                    processCode: config.xmlType,
                    message: uploadResult?.success
                        ? `Το ${config.submissionCode} XML δημιουργήθηκε και ανέβηκε στο ΕΡΓΑΝΗ ως προσωρινή καταχώρηση.`
                        : uploadResult?.userMessage ||
                          `Το ${config.submissionCode} XML δημιουργήθηκε, αλλά η αποστολή στο ΕΡΓΑΝΗ απέτυχε.`,
                    filename: xmlFilename,
                    xmlPath,
                    s3Key: xmlResult.s3Key,
                    s3Url: xmlResult.s3Url,
                    generator: {
                        success: xmlResult.success,
                        saveError: xmlResult.saveError || null
                    },
                    erganh: uploadResult
                });
            }

            // --------------------------------------------------------------------
            // 6Β) JSON + REST API -> Οριστική υποβολή
            // --------------------------------------------------------------------
            const jsonResult =
                e6nType === 'MP'
                    ? await generateE6NMPJSON(
                          ergazomenos,
                          companyData,
                          ypokatasthmataData,
                          generatorOptions
                      )
                    : await generateE6NXPJSON(
                          ergazomenos,
                          companyData,
                          ypokatasthmataData,
                          generatorOptions
                      );

            const payload = jsonResult.payload || jsonResult.json;

            const restResult = await uploadJsonDocumentToErgani({
                submissionCode: config.submissionCode,
                payload,
                creds,
                fetchSubmittedPdf: true,
                externalAction: req.employeeExternalAction
            });

            const submittedPdfBuffer = restResult?.submittedPdf?.buffer || null;
            const submittedPdfContentType =
                restResult?.submittedPdf?.contentType || 'application/pdf';

            let pdfStorage = {
                pdfSaved: false,
                pdfFilename: null,
                pdfS3Key: null,
                pdfS3Url: null,
                pdfRelativePath: null,
                pdfSizeBytes: 0,
                pdfContentType: submittedPdfContentType,
                pdfSaveError: restResult?.submittedPdf?.error || null
            };

            if (restResult?.success) {
                const isValidPdfBuffer =
                    Buffer.isBuffer(submittedPdfBuffer) &&
                    submittedPdfBuffer.length > 5 &&
                    submittedPdfBuffer.subarray(0, 5).toString() === '%PDF-';

                if (isValidPdfBuffer) {
                    pdfStorage = await saveSubmittedErganiPdfToS3({
                        pdfBuffer: submittedPdfBuffer,
                        contentType: 'application/pdf',
                        ergazomenos,
                        companyData,
                        restResult,
                        submissionFolder: config.folder
                    });
                } else {
                    pdfStorage = {
                        pdfSaved: false,
                        pdfFilename: null,
                        pdfS3Key: null,
                        pdfS3Url: null,
                        pdfRelativePath: null,
                        pdfSizeBytes: 0,
                        pdfContentType: null,
                        pdfSaveError:
                            restResult?.submittedPdf?.error ||
                            `Το ΕΡΓΑΝΗ δεν επέστρεψε έγκυρο PDF. Content-Type: ${
                                restResult?.submittedPdf?.rawContentType ||
                                restResult?.submittedPdf?.contentType ||
                                'unknown'
                            }`
                    };
                }
            }

            const effectiveSubmitDate = parseErganiSubmitDate(restResult?.submitDate) || new Date();
            const submissionYear = effectiveSubmitDate.getFullYear();
            const submissionMonth = effectiveSubmitDate.getMonth() + 1;
            const submissionDay = effectiveSubmitDate.getDate();

            const erganhLog = await ErgazomenoiErganhModel.create({
                team: sessionTeam,
                companykod_object: companyData?._id || companyId,
                companykod: companyData?.kod || companyData?.kodikos || '',

                ergazomenos_object: ergazomenos?._id,
                ergazomenos_kodikos: ergazomenos?.kodikos || '',
                ergazomenos_afm: ergazomenos?.afm || '',
                ergazomenos_eponymo: ergazomenos?.eponymo || '',
                ergazomenos_onoma: ergazomenos?.onoma || '',

                ypokatasthma_object: ypokatasthmataData?._id || null,
                ypokatasthma_kodikos:
                    ypokatasthmataData?.kodikos || ypokatasthmataData?.kod || selectedYpokatasthma,

                submission_code: config.submissionCode,
                submission_id: restResult?.submission?.id || null,
                submission_description: restResult?.submission?.description || config.label,
                process_code: config.xmlType,
                process_description: config.label,

                upload_method: 'REST',
                submission_status: restResult?.success ? 'SUCCESS' : 'FAILED',
                is_temporary: false,
                is_final: restResult?.success === true,
                environment: process.env.ERGANI_ENV || 'trial',

                protocol: restResult?.protocol || null,
                submit_date_text: restResult?.submitDate || null,
                submit_date: effectiveSubmitDate,
                erganh_submission_id: restResult?.id || null,

                submission_year: submissionYear,
                submission_month: submissionMonth,
                submission_day: submissionDay,

                pdf_s3_key: pdfStorage.pdfS3Key,
                pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath,
                pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType,
                pdf_size_bytes: pdfStorage.pdfSizeBytes,

                request_payload: payload,
                ...providerLogFields(req, payload),
                erganh_raw_response: restResult?.raw || null,
                error_message: restResult?.success ? pdfStorage.pdfSaveError : restResult?.error,

                created_by_user: userId,
                created_by_username: req.session?.userName || req.session?.username || ''
            });

            const sanitizedErgani = sanitizeErganiResultForResponse(restResult);
            const pdfDeferred = restResult?.submittedPdf?.pdfDeferred === true;

            return res.status(restResult?.success ? 200 : 400).json({
                success: !!restResult?.success,
                uploadMethod: 'rest',
                temporary: false,
                finalSubmission: true,
                submissionCode: config.submissionCode,
                processDescription: config.label,
                processCode: config.xmlType,
                message: restResult?.success
                    ? `Το ${config.submissionCode} υποβλήθηκε οριστικά μέσω REST API.`
                    : restResult?.error ||
                      `Η οριστική υποβολή ${config.submissionCode} μέσω REST API απέτυχε.`,
                protocol: restResult?.protocol || null,
                submitDate: restResult?.submitDate || null,
                erganhSubmissionId: restResult?.id || null,
                erganhLogId: erganhLog?._id || null,
                pdfSaved: pdfStorage.pdfSaved,
                pdfUrl:
                    pdfStorage.pdfSaved && erganhLog?._id
                        ? getErganiPdfRoute(erganhLog._id)
                        : '',
                pdfFilename: pdfStorage.pdfFilename,
                pdfSizeBytes: pdfStorage.pdfSizeBytes,
                pdfSaveError: pdfStorage.pdfSaveError,
                pdfDeferred,
                pdfWarning: getErganiPdfDeferredWarning(pdfDeferred),
                submission: restResult?.submission || null,
                erganh: sanitizedErgani
            });
        } catch (error) {
            console.error('[submitE6NToErganh] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την αποστολή E6N στο ΕΡΓΑΝΗ.',
                error: error.message || String(error)
            });
        }
    };

    // ============================================================================
    // ✅ E5N REST JSON UPLOAD - WebE5N
    //    Trial Submission id: 101 / Production Submission id: 217
    // ============================================================================
    static submitE5NToErganh = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const body = req.body || {};
            const ergazomenosId =
                body.ergazomenosId || body.employeeId || body.id || body.kodikos || '';

            if (!ergazomenosId) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο εργαζόμενος για την υποβολή E5N.'
                });
            }

            const rawUploadMethod =
                body.erganiUploadMethod ||
                body.submissionMethod ||
                body.uploadMethod ||
                body.method ||
                'rest';

            const uploadMethod = String(rawUploadMethod).trim().toLowerCase();

            if (!['rest', 'json', 'json_rest'].includes(uploadMethod)) {
                return res.status(400).json({
                    success: false,
                    message: 'Η οριστική υποβολή WebE5N υποστηρίζεται μόνο μέσω REST API.'
                });
            }

            // --------------------------------------------------------------------
            // 1) Φόρτωση εργαζομένου
            // --------------------------------------------------------------------
            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                employeeQuery._id = ergazomenosId;
            } else {
                employeeQuery.kodikos = String(ergazomenosId).trim();
            }

            const ergazomenos = await ErgazomenoiModel.findOne(finalizedEmployeeFilter(employeeQuery)).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος για την υποβολή E5N.'
                });
            }

            // --------------------------------------------------------------------
            // 2) Φόρτωση εταιρείας
            // --------------------------------------------------------------------
            let companyData = null;

            if (mongoose.Types.ObjectId.isValid(String(companyId))) {
                companyData = await CompaniesModel.findById(companyId).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kod: companyId }).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kodikos: companyId }).lean();
            }

            if (!companyData) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν τα στοιχεία της εταιρείας.'
                });
            }

            // --------------------------------------------------------------------
            // 3) Φόρτωση υποκαταστήματος
            // --------------------------------------------------------------------
            const selectedYpokatasthma =
                body.ypokatasthma ||
                body.ypokatasthmata ||
                body.ypokatasthmata_stathera ||
                ergazomenos.ypokatasthma ||
                ergazomenos.ypokatasthma_kodikos ||
                '0';

            let ypokatasthmataData = await YpokatasthmataModel.findOne({
                companykod_object: companyId,
                kodikos: String(selectedYpokatasthma)
            }).lean();

            if (!ypokatasthmataData) {
                ypokatasthmataData = await YpokatasthmataModel.findOne({
                    company: companyData.kod || companyData.kodikos || companyId,
                    kodikos: String(selectedYpokatasthma)
                }).lean();
            }

            if (!ypokatasthmataData) {
                return res.status(404).json({
                    success: false,
                    message: `Δεν βρέθηκε το υποκατάστημα ${selectedYpokatasthma}.`
                });
            }

            // --------------------------------------------------------------------
            // 4) Credentials ΕΡΓΑΝΗ από PasswordsModel
            // --------------------------------------------------------------------
            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            // --------------------------------------------------------------------
            // 5) PDF Ε5Ν + JSON + REST API -> Οριστική υποβολή WebE5N
            // --------------------------------------------------------------------
            const apoxorhshDateForE5N =
                body.hmeromhnia_apoxorhshs ||
                body.hmeromhnia_apoxwrhshs ||
                body.apoxwrisi_date ||
                ergazomenos.hmeromhnia_apoxorhshs ||
                ergazomenos.hmeromhnia_apoxwrhshs;

            const e5PdfResult = await tryGenerateE5NPdfForRest(
                ergazomenos,
                companyData,
                ypokatasthmataData,
                {
                    hmeromhnia_apoxorhshs: apoxorhshDateForE5N,
                    hmeromhnia_apoxwrhshs: apoxorhshDateForE5N,
                    apoxwrisi_date: apoxorhshDateForE5N,
                    userId,
                    requestBody: body
                }
            );

            const jsonResult = await generateE5NJSON(ergazomenos, companyData, ypokatasthmataData, {
                hmeromhnia_apoxorhshs: apoxorhshDateForE5N,
                hmeromhnia_apoxwrhshs: apoxorhshDateForE5N,
                apoxwrisi_date: apoxorhshDateForE5N,
                e5_pdf_path: e5PdfResult.pdfPath,
                e5_pdf_base64: e5PdfResult.pdfBase64
            });

            const payload = jsonResult.payload || jsonResult.json;

            const restResult = await uploadJsonDocumentToErgani({
                submissionCode: 'WebE5N',
                payload,
                creds,
                fetchSubmittedPdf: true,
                externalAction: req.employeeExternalAction
            });

            const submittedPdfBuffer = restResult?.submittedPdf?.buffer || null;
            const submittedPdfContentType =
                restResult?.submittedPdf?.contentType || 'application/pdf';

            let pdfStorage = {
                pdfSaved: false,
                pdfFilename: null,
                pdfS3Key: null,
                pdfS3Url: null,
                pdfRelativePath: null,
                pdfSizeBytes: 0,
                pdfContentType: submittedPdfContentType,
                pdfSaveError: restResult?.submittedPdf?.error || null
            };

            if (restResult?.success) {
                const isValidPdfBuffer =
                    Buffer.isBuffer(submittedPdfBuffer) &&
                    submittedPdfBuffer.length > 5 &&
                    submittedPdfBuffer.subarray(0, 5).toString() === '%PDF-';

                if (isValidPdfBuffer) {
                    pdfStorage = await saveSubmittedErganiPdfToS3({
                        pdfBuffer: submittedPdfBuffer,
                        contentType: 'application/pdf',
                        ergazomenos,
                        companyData,
                        restResult
                    });
                } else {
                    pdfStorage = {
                        pdfSaved: false,
                        pdfFilename: null,
                        pdfS3Key: null,
                        pdfS3Url: null,
                        pdfRelativePath: null,
                        pdfSizeBytes: 0,
                        pdfContentType: null,
                        pdfSaveError:
                            restResult?.submittedPdf?.error ||
                            `Το ΕΡΓΑΝΗ δεν επέστρεψε έγκυρο PDF. Content-Type: ${
                                restResult?.submittedPdf?.rawContentType ||
                                restResult?.submittedPdf?.contentType ||
                                'unknown'
                            }`
                    };
                }
            }

            const effectiveSubmitDate = parseErganiSubmitDate(restResult?.submitDate) || new Date();
            const submissionYear = effectiveSubmitDate.getFullYear();
            const submissionMonth = effectiveSubmitDate.getMonth() + 1;
            const submissionDay = effectiveSubmitDate.getDate();

            const erganhLog = await ErgazomenoiErganhModel.create({
                team: sessionTeam,
                companykod_object: companyData?._id || companyId,
                companykod: companyData?.kod || companyData?.kodikos || '',

                ergazomenos_object: ergazomenos?._id,
                ergazomenos_kodikos: ergazomenos?.kodikos || '',
                ergazomenos_afm: ergazomenos?.afm || '',
                ergazomenos_eponymo: ergazomenos?.eponymo || '',
                ergazomenos_onoma: ergazomenos?.onoma || '',

                ypokatasthma_object: ypokatasthmataData?._id || null,
                ypokatasthma_kodikos:
                    ypokatasthmataData?.kodikos || ypokatasthmataData?.kod || selectedYpokatasthma,

                submission_code: 'WebE5N',
                submission_id: restResult?.submission?.id || null,
                submission_description: restResult?.submission?.description || '',
                process_code: process.env.ERGANI_ENV === 'production' ? 'ma_217' : 'ma_101',
                process_description: 'Οικειοθελής Αποχώρηση (E5N)',

                upload_method: 'REST',
                submission_status: restResult?.success ? 'SUCCESS' : 'FAILED',
                is_temporary: false,
                is_final: restResult?.success === true,
                environment: process.env.ERGANI_ENV || 'trial',

                protocol: restResult?.protocol || null,
                submit_date_text: restResult?.submitDate || null,
                submit_date: effectiveSubmitDate,
                erganh_submission_id: restResult?.id || null,

                submission_year: submissionYear,
                submission_month: submissionMonth,
                submission_day: submissionDay,

                pdf_s3_key: pdfStorage.pdfS3Key,
                pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath,
                pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType,
                pdf_size_bytes: pdfStorage.pdfSizeBytes,

                request_payload: payload,
                ...providerLogFields(req, payload),
                erganh_raw_response: restResult?.raw || null,
                error_message: restResult?.success ? pdfStorage.pdfSaveError : restResult?.error,

                created_by_user: userId,
                created_by_username: req.session?.userName || req.session?.username || ''
            });

            const sanitizedErgani = sanitizeErganiResultForResponse(restResult);
            const pdfDeferred = restResult?.submittedPdf?.pdfDeferred === true;

            return res.status(restResult?.success ? 200 : 400).json({
                success: !!restResult?.success,
                submissionCode: 'WebE5N',
                processDescription: 'Οικειοθελής Αποχώρηση (E5N)',
                uploadMethod: 'rest',
                temporary: false,
                finalSubmission: true,
                message: restResult?.success
                    ? 'Το E5N υποβλήθηκε οριστικά μέσω REST API.'
                    : restResult?.error || 'Η οριστική υποβολή E5N μέσω REST API απέτυχε.',
                protocol: restResult?.protocol || null,
                submitDate: restResult?.submitDate || null,
                erganhSubmissionId: restResult?.id || null,
                erganhLogId: erganhLog?._id || null,
                pdfSaved: pdfStorage.pdfSaved,
                pdfUrl:
                    pdfStorage.pdfSaved && erganhLog?._id
                        ? getErganiPdfRoute(erganhLog._id)
                        : '',
                pdfFilename: pdfStorage.pdfFilename,
                pdfSizeBytes: pdfStorage.pdfSizeBytes,
                pdfSaveError: pdfStorage.pdfSaveError,
                pdfDeferred,
                pdfWarning: getErganiPdfDeferredWarning(pdfDeferred),
                submission: restResult?.submission || null,
                erganh: sanitizedErgani
            });
        } catch (error) {
            console.error('[submitE5NToErganh] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την αποστολή E5N στο ΕΡΓΑΝΗ.',
                error: error.message || String(error)
            });
        }
    };

    // ============================================================================
    // ✅ MA REST JSON UPLOAD - WebMA
    //    Trial Submission id: 127 / Production Submission id: 230
    // ============================================================================
    static submitMAToErganh = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const body = req.body || {};
            const mutationDate = validateMaMutationDate(body.hmeromhnia_metabolhs);
            if (!mutationDate) {
                return res.status(400).json({ success: false,
                    message: 'Απαιτείται έγκυρη ημερομηνία μεταβολής για την υποβολή MA.' });
            }
            const ergazomenosId =
                body.ergazomenosId || body.employeeId || body.id || body.kodikos || '';

            if (!ergazomenosId) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο εργαζόμενος για την υποβολή ΜΑ.'
                });
            }

            const rawUploadMethod =
                body.erganiUploadMethod ||
                body.submissionMethod ||
                body.uploadMethod ||
                body.method ||
                'rest';

            const uploadMethod = String(rawUploadMethod).trim().toLowerCase();

            if (!['rest', 'json', 'json_rest'].includes(uploadMethod)) {
                return res.status(400).json({
                    success: false,
                    message: 'Η οριστική υποβολή WebMA υποστηρίζεται μόνο μέσω REST API.'
                });
            }

            // --------------------------------------------------------------------
            // 1) Φόρτωση εργαζομένου
            // --------------------------------------------------------------------
            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                employeeQuery._id = ergazomenosId;
            } else {
                employeeQuery.kodikos = String(ergazomenosId).trim();
            }

            const ergazomenos = await ErgazomenoiModel.findOne(finalizedEmployeeFilter(employeeQuery)).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος για την υποβολή ΜΑ.'
                });
            }

            // --------------------------------------------------------------------
            // 2) Φόρτωση εταιρείας
            // --------------------------------------------------------------------
            let companyData = null;

            if (mongoose.Types.ObjectId.isValid(String(companyId))) {
                companyData = await CompaniesModel.findById(companyId).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kod: companyId }).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kodikos: companyId }).lean();
            }

            if (!companyData) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν τα στοιχεία της εταιρείας.'
                });
            }

            // --------------------------------------------------------------------
            // 3) Φόρτωση υποκαταστήματος
            // --------------------------------------------------------------------
            const selectedYpokatasthma =
                body.ypokatasthma ||
                body.ypokatasthmata ||
                body.ypokatasthmata_stathera ||
                ergazomenos.ypokatasthma ||
                ergazomenos.ypokatasthma_kodikos ||
                '0';

            let ypokatasthmataData = await YpokatasthmataModel.findOne({
                companykod_object: companyId,
                kodikos: String(selectedYpokatasthma)
            }).lean();

            if (!ypokatasthmataData) {
                ypokatasthmataData = await YpokatasthmataModel.findOne({
                    company: companyData.kod || companyData.kodikos || companyId,
                    kodikos: String(selectedYpokatasthma)
                }).lean();
            }

            if (!ypokatasthmataData) {
                return res.status(404).json({
                    success: false,
                    message: `Δεν βρέθηκε το υποκατάστημα ${selectedYpokatasthma}.`
                });
            }

            // --------------------------------------------------------------------
            // 4) Credentials ΕΡΓΑΝΗ από PasswordsModel
            // --------------------------------------------------------------------
            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            // --------------------------------------------------------------------
            // 5) JSON + REST API -> Οριστική υποβολή WebMA
            // --------------------------------------------------------------------
            const jsonResult = await generateMAJSON(ergazomenos, companyData, ypokatasthmataData, {
                hmeromhnia_metabolhs: mutationDate
            });

            const payload = jsonResult.payload || jsonResult.json;

            const restResult = await uploadJsonDocumentToErgani({
                submissionCode: 'WebMA',
                payload,
                creds,
                fetchSubmittedPdf: true,
                externalAction: req.employeeExternalAction
            });

            const submittedPdfBuffer = restResult?.submittedPdf?.buffer || null;
            const submittedPdfContentType =
                restResult?.submittedPdf?.contentType || 'application/pdf';

            let pdfStorage = {
                pdfSaved: false,
                pdfFilename: null,
                pdfS3Key: null,
                pdfS3Url: null,
                pdfRelativePath: null,
                pdfSizeBytes: 0,
                pdfContentType: submittedPdfContentType,
                pdfSaveError: restResult?.submittedPdf?.error || null
            };

            if (restResult?.success) {
                const isValidPdfBuffer =
                    Buffer.isBuffer(submittedPdfBuffer) &&
                    submittedPdfBuffer.length > 5 &&
                    submittedPdfBuffer.subarray(0, 5).toString() === '%PDF-';

                if (isValidPdfBuffer) {
                    pdfStorage = await saveSubmittedErganiPdfToS3({
                        pdfBuffer: submittedPdfBuffer,
                        contentType: 'application/pdf',
                        ergazomenos,
                        companyData,
                        restResult
                    });
                } else {
                    pdfStorage = {
                        pdfSaved: false,
                        pdfFilename: null,
                        pdfS3Key: null,
                        pdfS3Url: null,
                        pdfRelativePath: null,
                        pdfSizeBytes: 0,
                        pdfContentType: null,
                        pdfSaveError:
                            restResult?.submittedPdf?.error ||
                            `Το ΕΡΓΑΝΗ δεν επέστρεψε έγκυρο PDF. Content-Type: ${
                                restResult?.submittedPdf?.rawContentType ||
                                restResult?.submittedPdf?.contentType ||
                                'unknown'
                            }`
                    };
                }
            }

            const effectiveSubmitDate = parseErganiSubmitDate(restResult?.submitDate) || new Date();
            const submissionYear = effectiveSubmitDate.getFullYear();
            const submissionMonth = effectiveSubmitDate.getMonth() + 1;
            const submissionDay = effectiveSubmitDate.getDate();

            const erganhLog = await ErgazomenoiErganhModel.create({
                team: sessionTeam,
                companykod_object: companyData?._id || companyId,
                companykod: companyData?.kod || companyData?.kodikos || '',

                ergazomenos_object: ergazomenos?._id,
                ergazomenos_kodikos: ergazomenos?.kodikos || '',
                ergazomenos_afm: ergazomenos?.afm || '',
                ergazomenos_eponymo: ergazomenos?.eponymo || '',
                ergazomenos_onoma: ergazomenos?.onoma || '',

                ypokatasthma_object: ypokatasthmataData?._id || null,
                ypokatasthma_kodikos:
                    ypokatasthmataData?.kodikos || ypokatasthmataData?.kod || selectedYpokatasthma,

                submission_code: 'WebMA',
                submission_id: restResult?.submission?.id || null,
                submission_description: restResult?.submission?.description || '',
                process_code: process.env.ERGANI_ENV === 'production' ? 'ma_230' : 'ma_127',
                process_description: 'Μεταβολή Στοιχείων Εργασιακής Σχέσης (MA)',

                upload_method: 'REST',
                submission_status: restResult?.success ? 'SUCCESS' : 'FAILED',
                is_temporary: false,
                is_final: restResult?.success === true,
                environment: process.env.ERGANI_ENV || 'trial',

                protocol: restResult?.protocol || null,
                submit_date_text: restResult?.submitDate || null,
                submit_date: effectiveSubmitDate,
                erganh_submission_id: restResult?.id || null,

                submission_year: submissionYear,
                submission_month: submissionMonth,
                submission_day: submissionDay,

                pdf_s3_key: pdfStorage.pdfS3Key,
                pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath,
                pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType,
                pdf_size_bytes: pdfStorage.pdfSizeBytes,

                request_payload: payload,
                ...providerLogFields(req, payload),
                erganh_raw_response: restResult?.raw || null,
                error_message: restResult?.success ? pdfStorage.pdfSaveError : restResult?.error,

                created_by_user: userId,
                created_by_username: req.session?.userName || req.session?.username || ''
            });

            const sanitizedErgani = sanitizeErganiResultForResponse(restResult);
            const pdfDeferred = restResult?.submittedPdf?.pdfDeferred === true;

            return res.status(restResult?.success ? 200 : 400).json({
                success: !!restResult?.success,
                submissionCode: 'WebMA',
                processDescription: 'Μεταβολή Στοιχείων Εργασιακής Σχέσης',
                uploadMethod: 'rest',
                temporary: false,
                finalSubmission: true,
                message: restResult?.success
                    ? 'Το MA υποβλήθηκε οριστικά μέσω REST API.'
                    : restResult?.error || 'Η οριστική υποβολή MA μέσω REST API απέτυχε.',
                protocol: restResult?.protocol || null,
                submitDate: restResult?.submitDate || null,
                erganhSubmissionId: restResult?.id || null,
                erganhLogId: erganhLog?._id || null,
                pdfSaved: pdfStorage.pdfSaved,
                pdfUrl:
                    pdfStorage.pdfSaved && erganhLog?._id
                        ? getErganiPdfRoute(erganhLog._id)
                        : '',
                pdfFilename: pdfStorage.pdfFilename,
                pdfSizeBytes: pdfStorage.pdfSizeBytes,
                pdfSaveError: pdfStorage.pdfSaveError,
                pdfDeferred,
                pdfWarning: getErganiPdfDeferredWarning(pdfDeferred),
                submission: restResult?.submission || null,
                erganh: sanitizedErgani
            });
        } catch (error) {
            console.error('[submitMAToErganh] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την αποστολή MA στο ΕΡΓΑΝΗ.',
                error: error.message || String(error)
            });
        }
    };

    static cancelE7NSubmission = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;
            const username = req.session?.userName || req.session?.username || '';

            const { erganhLogId, cancelReason } = req.body || {};

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            if (!erganhLogId || !mongoose.Types.ObjectId.isValid(String(erganhLogId))) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ή δεν είναι έγκυρο το ID της υποβολής ΕΡΓΑΝΗ.'
                });
            }

            const erganhLog = await ErgazomenoiErganhModel.findOne({
                _id: erganhLogId,
                team: sessionTeam,
                companykod_object: companyId
            });

            if (!erganhLog) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε η υποβολή ΕΡΓΑΝΗ.'
                });
            }

            if (erganhLog.document_status === 'CANCELLED' || erganhLog.is_cancelled === true) {
                return res.status(400).json({
                    success: false,
                    message: 'Η υποβολή είναι ήδη ακυρωμένη.'
                });
            }

            if (!erganhLog.protocol || !erganhLog.submit_date_text || !erganhLog.submission_code) {
                return res.status(400).json({
                    success: false,
                    message: 'Η υποβολή δεν έχει πλήρη στοιχεία πρωτοκόλλου για ακύρωση.'
                });
            }

            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            const auth = await authenticateErgani(creds);
            const accessToken =
                auth?.accessToken || auth?.AccessToken || auth?.token || auth?.Token;
            const refreshToken = auth?.refreshToken || auth?.RefreshToken || null;

            if (!accessToken) {
                return res.status(500).json({
                    success: false,
                    message: 'Το ΕΡΓΑΝΗ δεν επέστρεψε accessToken.'
                });
            }

            let cancelResult;

            try {
                cancelResult = await cancelSubmittedDocument(accessToken, {
                    submissionCode: erganhLog.submission_code,
                    protocol: erganhLog.protocol,
                    submittedDate: erganhLog.submit_date_text
                });
            } finally {
                if (refreshToken) {
                    await logoutErgani(accessToken, refreshToken).catch(() => {});
                }
            }

            const cancelMessage = String(cancelResult?.message || '').trim();

            const cancelAccepted =
                cancelResult?.success === true ||
                cancelMessage.includes('επιτυχ') ||
                cancelMessage.includes('ολοκληρώθηκε') ||
                cancelMessage.includes('ακυρώθηκε') ||
                cancelMessage.includes('ανακλήθηκε');

            if (!cancelAccepted) {
                erganhLog.cancel_reason = cancelReason || '';
                erganhLog.cancel_raw_response = cancelResult;
                erganhLog.error_message =
                    cancelMessage || 'Το ΕΡΓΑΝΗ δεν επιβεβαίωσε την ακύρωση της υποβολής.';

                await erganhLog.save();

                return res.status(400).json({
                    success: false,
                    message: cancelMessage || 'Το ΕΡΓΑΝΗ απέρριψε την ακύρωση της υποβολής.',
                    cancelResult
                });
            }

            erganhLog.document_status = 'CANCELLED';
            erganhLog.submission_status = 'CANCELLED';
            erganhLog.is_cancelled = true;
            erganhLog.cancelled_at = new Date();
            erganhLog.cancel_reason = cancelReason || '';
            erganhLog.cancelled_by_user = userId;
            erganhLog.cancelled_by_username = username;
            erganhLog.cancel_raw_response = cancelResult;
            erganhLog.error_message = null;

            await erganhLog.save();

            return res.json({
                success: true,
                message: cancelResult?.message || 'Η υποβολή ακυρώθηκε επιτυχώς.',
                erganhLogId: erganhLog._id,
                protocol: erganhLog.protocol,
                documentStatus: erganhLog.document_status,
                cancelResult
            });
        } catch (error) {
            console.error('[cancelE7NSubmission] ❌', error);

            return res.status(400).json({
                success: false,
                message: error?.message || 'Σφάλμα κατά την ακύρωση της υποβολής ΕΡΓΑΝΗ.',
                error: error?.message || String(error)
            });
        }
    };

    // ============================================================================
    // ✅ GET: Ιστορικό υποβολών ΕΡΓΑΝΗ εργαζόμενου
    // ============================================================================
    static getErgazomenosErganhHistory = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const { ergazomenosId } = req.params || {};

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            if (!ergazomenosId || !mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ή δεν είναι έγκυρο το ID εργαζόμενου.'
                });
            }

            const rows = await ErgazomenoiErganhModel.find({
                team: sessionTeam,
                companykod_object: companyId,
                ergazomenos_object: ergazomenosId
            })
                .sort({ createdAt: -1 })
                .lean();

            return res.json({
                success: true,
                data: rows.map((row) => ({
                    _id: row._id,
                    createdAt: row.createdAt,
                    protocol: row.protocol || '',
                    submitDate: row.submit_date_text || '',
                    processCode: row.process_code || '',
                    processDescription: row.process_description || '',
                    uploadMethod: row.upload_method || '',
                    submissionStatus: row.submission_status || '',
                    documentStatus: row.document_status || 'ACTIVE',
                    environment: row.environment || '',
                    pdfUrl:
                        row.pdf_s3_key || row.pdf_relative_path || row.pdf_s3_url
                            ? getErganiPdfRoute(row._id)
                            : '',
                    pdfFilename: row.pdf_filename || '',
                    pdfSaved: !!(
                        row.pdf_s3_key ||
                        row.pdf_relative_path ||
                        row.pdf_s3_url
                    ),
                    isCancelled: row.is_cancelled === true,
                    cancelledAt: row.cancelled_at || null,
                    cancelledProtocol: row.cancelled_protocol || '',
                    cancelReason: row.cancel_reason || '',
                    errorMessage: row.error_message || ''
                }))
            });
        } catch (error) {
            console.error('[getErgazomenosErganhHistory] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την ανάκτηση ιστορικού ΕΡΓΑΝΗ.'
            });
        }
    };

    static openErganiPdf = createOpenErganiPdfHandler({
        model: ErgazomenoiErganhModel,
        objectId: mongoose.Types.ObjectId,
        s3Client,
        GetObjectCommand,
        getBucket: getErganiS3Bucket
    });

    static retrySubmittedErganiPdf = async (req, res) => {
        let accessToken = null;
        let refreshToken = null;
        let retryContext = {
            logId: req.params?.id || null,
            submissionCode: '',
            protocol: '',
            submitDate: '',
            env: process.env.ERGANI_ENV || 'trial'
        };

        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const { id } = req.params || {};

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ή δεν είναι έγκυρο το ID υποβολής ΕΡΓΑΝΗ.'
                });
            }

            const erganhLog = await ErgazomenoiErganhModel.findOne(
                getScopedErganiLogFilter({ id, sessionTeam, companyId })
            );

            if (!erganhLog) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε η υποβολή ΕΡΓΑΝΗ για την επιλεγμένη εταιρεία.'
                });
            }

            retryContext = {
                ...retryContext,
                logId: String(erganhLog._id),
                submissionCode: erganhLog.submission_code || '',
                protocol: erganhLog.protocol || '',
                submitDate:
                    erganhLog.submit_date_text ||
                    (erganhLog.submit_date ? formatDateDdMmYyyy(erganhLog.submit_date) : '')
            };

            const existingPdfUrl =
                erganhLog.pdf_s3_key || erganhLog.pdf_relative_path || erganhLog.pdf_s3_url
                    ? getErganiPdfRoute(erganhLog._id)
                    : '';

            console.log('[ERGANI PDF RETRY] start', retryContext);
            console.log('[ERGANI PDF RETRY] existing-pdf', {
                hasKey: !!erganhLog.pdf_s3_key,
                hasRelativePath: !!erganhLog.pdf_relative_path,
                hasS3Url: !!erganhLog.pdf_s3_url
            });

            if (existingPdfUrl) {
                if (erganhLog.pdf_deferred !== false || erganhLog.error_message) {
                    erganhLog.pdf_deferred = false;
                    erganhLog.error_message = null;
                    await erganhLog.save();
                }

                return res.json({
                    success: true,
                    pdfSaved: true,
                    pdfDeferred: false,
                    pdfUrl: existingPdfUrl,
                    pdfFilename: buildSubmittedErganiPdfDisplayFilename(erganhLog),
                    protocol: erganhLog.protocol || null,
                    submitDate: erganhLog.submit_date_text || erganhLog.submit_date || null
                });
            }

            const submissionCode = erganhLog.submission_code || '';
            const protocol = erganhLog.protocol || '';
            const submitDate =
                erganhLog.submit_date_text ||
                (erganhLog.submit_date ? formatDateDdMmYyyy(erganhLog.submit_date) : '');

            if (!submissionCode || !protocol || !submitDate) {
                console.warn('[ERGANI PDF RETRY] unavailable', {
                    ...retryContext,
                    reason: 'missing-submissionCode-protocol-submitDate'
                });
                return res.json({
                    success: false,
                    pdfDeferred: true,
                    message:
                        'Η υποβολή έχει ολοκληρωθεί, αλλά δεν υπάρχουν πλήρη στοιχεία για ανάκτηση PDF.'
                });
            }

            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const auth = await authenticateErgani({
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            });

            accessToken = auth?.accessToken || auth?.AccessToken || auth?.token || auth?.Token;
            refreshToken = auth?.refreshToken || auth?.RefreshToken || null;

            if (!accessToken) {
                throw new Error('Το ΕΡΓΑΝΗ δεν επέστρεψε accessToken για ανάκτηση PDF.');
            }

            const timeoutMs = Number(process.env.ERGANI_REST_PDF_RETRY_TIMEOUT_MS || 15000);
            const retryTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000;

            let documentResult = null;

            console.log('[ERGANI PDF RETRY] direct-fetch start', retryContext);

            try {
                documentResult = await getSubmissionDocument(accessToken, {
                    submissionCode,
                    protocol,
                    issuedDate: submitDate,
                    timeoutMs: retryTimeoutMs
                });
            } catch (err) {
                documentResult = {
                    success: false,
                    buffer: null,
                    contentType: null,
                    sizeBytes: 0,
                    error: err.message || String(err),
                    source: 'direct-exception'
                };
            }

            console.log('[ERGANI PDF RETRY] direct-fetch result', {
                success: documentResult?.success === true,
                contentType: documentResult?.contentType || documentResult?.rawContentType || null,
                sizeBytes: documentResult?.sizeBytes || documentResult?.buffer?.length || 0,
                source:
                    documentResult?.source?.mode ||
                    documentResult?.source ||
                    documentResult?.source?.path ||
                    null,
                error: documentResult?.error || null
            });

            if (!documentResult?.success || !Buffer.isBuffer(documentResult.buffer)) {
                console.log('[ERGANI PDF RETRY] playwright-fetch start', retryContext);

                try {
                    documentResult = await downloadSubmittedErganiPdfWithPlaywright({
                        creds: {
                            username: erganhPasswordDoc.username,
                            password: erganhPasswordDoc.password,
                            userType: process.env.ERGANI_USERTYPE || '01'
                        },
                        submissionCode,
                        protocol,
                        submittedDate: submitDate,
                        headless: process.env.ERGANI_PDF_HEADLESS !== 'false',
                        timeoutMs: retryTimeoutMs
                    });
                } catch (err) {
                    documentResult = {
                        success: false,
                        buffer: null,
                        contentType: null,
                        sizeBytes: 0,
                        error: err.message || String(err),
                        source: 'playwright-exception',
                        debugHtmlPath: err.debugHtmlPath || null,
                        debugScreenshotPath: err.debugScreenshotPath || null
                    };
                }

                console.log('[ERGANI PDF RETRY] playwright-fetch result', {
                    success: documentResult?.success === true,
                    contentType: documentResult?.contentType || documentResult?.rawContentType || null,
                    sizeBytes: documentResult?.sizeBytes || documentResult?.buffer?.length || 0,
                    source: documentResult?.source || null,
                    error: documentResult?.error || null,
                    debugHtmlPath: documentResult?.debugHtmlPath || null,
                    debugScreenshotPath: documentResult?.debugScreenshotPath || null
                });
            }

            if (!documentResult?.success || !Buffer.isBuffer(documentResult.buffer)) {
                console.warn('[ERGANI PDF RETRY] unavailable', {
                    ...retryContext,
                    reason: documentResult?.error || 'no-pdf-buffer'
                });
                return res.json({
                    success: false,
                    pdfDeferred: true,
                    message:
                        'Το PDF υπάρχει στο ΕΡΓΑΝΗ, αλλά δεν ανακτήθηκε από την εφαρμογή. Ελέγξτε τα logs [ERGANI PDF RETRY].',
                    error: documentResult?.error || null
                });
            }

            const companyById = mongoose.Types.ObjectId.isValid(String(companyId))
                ? await CompaniesModel.findById(companyId).lean()
                : null;
            const companyData =
                companyById ||
                (await CompaniesModel.findOne({
                    team: sessionTeam,
                    $or: [
                        { kod: erganhLog.companykod || String(companyId) },
                        { kodikos: erganhLog.companykod || String(companyId) }
                    ]
                }).lean()) ||
                {};

            const pdfStorage = await saveSubmittedErganiPdfToS3({
                pdfBuffer: documentResult.buffer,
                contentType: documentResult.contentType || 'application/pdf',
                ergazomenos: {
                    _id: erganhLog.ergazomenos_object || erganhLog.ergazomenos_kodikos || erganhLog._id,
                    kodikos: erganhLog.ergazomenos_kodikos || '',
                    eponymo: erganhLog.ergazomenos_eponymo || '',
                    onoma: erganhLog.ergazomenos_onoma || '',
                    team: erganhLog.team || sessionTeam
                },
                companyData,
                restResult: {
                    protocol,
                    submitDate
                },
                submissionFolder: submissionCode,
                submissionContext: erganhLog
            });

            if (!pdfStorage.pdfSaved) {
                console.warn('[ERGANI PDF RETRY] unavailable', {
                    ...retryContext,
                    reason: pdfStorage.pdfSaveError || 'pdf-save-failed'
                });
                return res.json({
                    success: false,
                    pdfDeferred: true,
                    message: 'Το PDF ανακτήθηκε, αλλά δεν αποθηκεύτηκε.',
                    error: pdfStorage.pdfSaveError || null
                });
            }

            console.log('[ERGANI PDF RETRY] saved', {
                pdfSaved: pdfStorage.pdfSaved,
                pdfS3Key: pdfStorage.pdfS3Key || null,
                pdfRelativePath: pdfStorage.pdfRelativePath || null,
                pdfSizeBytes: pdfStorage.pdfSizeBytes || 0
            });

            erganhLog.pdf_s3_key = pdfStorage.pdfS3Key;
            erganhLog.pdf_s3_url = pdfStorage.pdfS3Url;
            erganhLog.pdf_relative_path = pdfStorage.pdfRelativePath;
            erganhLog.pdf_filename = pdfStorage.pdfFilename;
            erganhLog.pdf_content_type = pdfStorage.pdfContentType;
            erganhLog.pdf_size_bytes = pdfStorage.pdfSizeBytes;
            erganhLog.pdf_deferred = false;
            erganhLog.error_message = null;
            await erganhLog.save();

            return res.json({
                success: true,
                pdfSaved: true,
                pdfDeferred: false,
                pdfUrl: getErganiPdfRoute(erganhLog._id),
                pdfFilename: buildSubmittedErganiPdfDisplayFilename(erganhLog),
                protocol,
                submitDate,
                erganhLogId: erganhLog._id
            });
        } catch (error) {
            const timedOut = error?.code === 'ERGANI_TIMEOUT' || /timeout/i.test(String(error?.message || error));
            console.warn('[ERGANI PDF RETRY] unavailable', {
                ...retryContext,
                reason: error?.message || String(error)
            });
            return res.json({
                success: false,
                pdfDeferred: true,
                message: timedOut
                    ? 'Το PDF δεν είναι ακόμη διαθέσιμο από το ΕΡΓΑΝΗ.'
                    : error?.message || 'Αποτυχία ανάκτησης PDF από το ΕΡΓΑΝΗ.',
                error: error?.message || String(error)
            });
        } finally {
            if (accessToken && refreshToken) {
                try {
                    await logoutErgani(accessToken, refreshToken);
                } catch (err) {
                    console.warn('[retrySubmittedErganiPdf] Logout failed:', err.message || String(err));
                }
            }
        }
    };

    // ============================================================================
    // ✅ DASHBOARD: Στατιστικά υποβολών ΕΡΓΑΝΗ εταιρείας
    // ============================================================================
    static getCompanyErganhDashboard = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;

            const period = String(req.query?.period || '30').trim();

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const now = new Date();

            let dateFrom;

            if (period === '60') {
                dateFrom = new Date(now);
                dateFrom.setDate(dateFrom.getDate() - 60);
            } else if (period === '90') {
                dateFrom = new Date(now);
                dateFrom.setDate(dateFrom.getDate() - 90);
            } else if (period === 'year' || period === 'annual' || period === 'etisia') {
                dateFrom = new Date(now.getFullYear(), 0, 1);
            } else {
                dateFrom = new Date(now);
                dateFrom.setDate(dateFrom.getDate() - 30);
            }

            const match = {
                team: sessionTeam,
                companykod_object: companyId,
                createdAt: mongoose.trusted({
                    $gte: dateFrom,
                    $lte: now
                })
            };

            const rows = await ErgazomenoiErganhModel.find(match)
                .sort({ createdAt: -1 })
                .limit(500)
                .lean();

            const totals = {
                total: rows.length,
                rest: rows.filter((r) => r.upload_method === 'REST').length,
                xml: rows.filter((r) => r.upload_method === 'XML').length,
                active: rows.filter((r) => (r.document_status || 'ACTIVE') === 'ACTIVE').length,
                cancelled: rows.filter((r) => r.document_status === 'CANCELLED').length,
                failed: rows.filter((r) => r.submission_status === 'FAILED').length,
                temporary: rows.filter((r) => r.is_temporary === true).length,
                final: rows.filter((r) => r.is_final === true).length
            };

            const byProcessMap = new Map();

            const byMonthProcessMap = new Map();

            rows.forEach((r) => {
                const d = new Date(r.submit_date || r.createdAt || new Date());

                const year = d.getFullYear();
                const month = d.getMonth() + 1;

                const monthKey = `${year}-${String(month).padStart(2, '0')}`;

                const monthLabel = `${String(month).padStart(2, '0')}/${year}`;

                const processKey = r.process_code || r.submission_code || 'UNKNOWN';

                const key = `${monthKey}_${processKey}`;

                if (!byMonthProcessMap.has(key)) {
                    byMonthProcessMap.set(key, {
                        monthKey,
                        monthLabel,
                        processCode: processKey,
                        processDescription: r.process_description || r.submission_description || '',
                        count: 0
                    });
                }

                byMonthProcessMap.get(key).count++;
            });

            const byMonthProcess = Array.from(byMonthProcessMap.values()).sort((a, b) => {
                if (a.monthKey === b.monthKey) {
                    return String(a.processCode).localeCompare(String(b.processCode));
                }

                return String(a.monthKey).localeCompare(String(b.monthKey));
            });

            rows.forEach((r) => {
                const key = r.process_code || r.submission_code || 'UNKNOWN';

                if (!byProcessMap.has(key)) {
                    byProcessMap.set(key, {
                        processCode: key,
                        processDescription: r.process_description || r.submission_description || '',
                        count: 0,
                        rest: 0,
                        xml: 0,
                        active: 0,
                        cancelled: 0,
                        failed: 0
                    });
                }

                const item = byProcessMap.get(key);

                item.count++;

                if (r.upload_method === 'REST') item.rest++;
                if (r.upload_method === 'XML') item.xml++;
                if ((r.document_status || 'ACTIVE') === 'ACTIVE') item.active++;
                if (r.document_status === 'CANCELLED') item.cancelled++;
                if (r.submission_status === 'FAILED') item.failed++;
            });

            const byProcess = Array.from(byProcessMap.values()).sort((a, b) => b.count - a.count);

            const latest = rows.slice(0, 20).map((r) => ({
                _id: r._id,
                id: r._id,
                erganhLogId: r._id,
                createdAt: r.createdAt,
                submitDate: r.submit_date_text || '',
                protocol: r.protocol || '',
                employee:
                    `${r.ergazomenos_eponymo || ''} ${r.ergazomenos_onoma || ''}`.trim() ||
                    r.ergazomenos_kodikos ||
                    '',
                employeeAfm: r.ergazomenos_afm || '',
                submissionCode: r.submission_code || '',
                processCode: r.process_code || '',
                processDescription: r.process_description || '',
                uploadMethod: r.upload_method || '',
                submissionStatus: r.submission_status || '',
                documentStatus: r.document_status || 'ACTIVE',
                pdfUrl:
                    r.pdf_s3_key || r.pdf_relative_path || r.pdf_s3_url
                        ? getErganiPdfRoute(r._id)
                        : '',
                pdfSaved: !!(r.pdf_s3_key || r.pdf_relative_path || r.pdf_s3_url),
                pdfDeferred:
                    r.upload_method === 'REST' &&
                    !!r.protocol &&
                    !(r.pdf_s3_key || r.pdf_relative_path || r.pdf_s3_url)
            }));

            return res.json({
                success: true,
                period,
                dateFrom,
                dateTo: now,
                totals,
                byProcess,
                byMonthProcess,
                latest
            });
        } catch (error) {
            console.error('[getCompanyErganhDashboard] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την ανάκτηση dashboard ΕΡΓΑΝΗ.'
            });
        }
    };

    static openErganh = async (req, res) => {
        try {
            const selectedCompany = req.session.companyInUse;

            if (!selectedCompany) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει επιλεγμένη εταιρεία.'
                });
            }

            const passwordRecord = await PasswordsModel.findOne({
                companykod_object: selectedCompany,
                kodikos: '0002'
            });

            if (!passwordRecord) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials για ΕΡΓΑΝΗ.'
                });
            }

            return res.json({
                success: true,
                username: passwordRecord.username,
                password: passwordRecord.password,
                url: 'https://eservices.yeka.gr/'
            });
        } catch (err) {
            console.error(err);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ανάγνωση credentials ΕΡΓΑΝΗ.'
            });
        }
    };

    // ============================================================================
    // ✅ WTOWeek: Οριστική υποβολή Σταθερού Εβδομαδιαίου μέσω REST JSON
    //
    // Submission:
    // - trial id: 80
    // - production id: 182
    // - code: WTOWeek
    // - description: Οργάνωση Χρόνου Εργασίας - Σταθερό Εβδομαδιαίο
    //
    // Αναμενόμενο body:
    // {
    //   "ergazomenosId": "...",
    //   "ypokatasthma": "0",                    // προαιρετικά
    //   "apo_hmeromhnia": "YYYY-MM-DD" | "dd/MM/yyyy", // προαιρετικά
    //   "eos_hmeromhnia": "YYYY-MM-DD" | "dd/MM/yyyy"  // προαιρετικά
    // }
    // ============================================================================
    static submitWTOWeekToErganh = async (req, res) => {
        try {
            const sessionTeam = req.session?.userTeam;
            const companyId = req.session?.companyInUse;
            const userId = req.session?.userId || req.session?.user?._id || null;

            if (!sessionTeam || !companyId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν υπάρχει ενεργή ομάδα ή επιλεγμένη εταιρεία στο session.'
                });
            }

            const body = req.body || {};
            const ergazomenosId =
                body.ergazomenosId || body.employeeId || body.id || body.kodikos || '';

            if (!ergazomenosId) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο εργαζόμενος για την υποβολή WTOWeek.'
                });
            }

            // --------------------------------------------------------------------
            // 1) Φόρτωση εργαζομένου
            // --------------------------------------------------------------------
            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId
            };

            if (mongoose.Types.ObjectId.isValid(String(ergazomenosId))) {
                employeeQuery._id = ergazomenosId;
            } else {
                employeeQuery.kodikos = String(ergazomenosId).trim();
            }

            const ergazomenos = await ErgazomenoiModel.findOne(finalizedEmployeeFilter(employeeQuery)).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος για την υποβολή WTOWeek.'
                });
            }

            // --------------------------------------------------------------------
            // 2) Φόρτωση εταιρείας
            // --------------------------------------------------------------------
            let companyData = null;

            if (mongoose.Types.ObjectId.isValid(String(companyId))) {
                companyData = await CompaniesModel.findById(companyId).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kod: companyId }).lean();
            }

            if (!companyData) {
                companyData = await CompaniesModel.findOne({ kodikos: companyId }).lean();
            }

            if (!companyData) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκαν τα στοιχεία της εταιρείας.'
                });
            }

            // --------------------------------------------------------------------
            // 3) Φόρτωση υποκαταστήματος
            // --------------------------------------------------------------------
            const selectedYpokatasthma =
                body.ypokatasthma ||
                body.ypokatasthmata ||
                body.ypokatasthmata_stathera ||
                ergazomenos.ypokatasthma ||
                ergazomenos.ypokatasthma_kodikos ||
                '0';

            let ypokatasthmataData = await YpokatasthmataModel.findOne({
                companykod_object: companyId,
                kodikos: String(selectedYpokatasthma)
            }).lean();

            if (!ypokatasthmataData) {
                ypokatasthmataData = await YpokatasthmataModel.findOne({
                    company: companyData.kod || companyData.kodikos || companyId,
                    kodikos: String(selectedYpokatasthma)
                }).lean();
            }

            if (!ypokatasthmataData) {
                return res.status(404).json({
                    success: false,
                    message: `Δεν βρέθηκε το υποκατάστημα ${selectedYpokatasthma}.`
                });
            }

            // --------------------------------------------------------------------
            // 4) Credentials ΕΡΓΑΝΗ
            // --------------------------------------------------------------------
            const erganhPasswordDoc = await PasswordsModel.findOne({
                team: sessionTeam,
                companykod_object: companyId,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002 για την εταιρεία.'
                });
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password,
                userType: process.env.ERGANI_USERTYPE || '01'
            };

            // --------------------------------------------------------------------
            // 5) Φόρτωση εβδομαδιαίου προγράμματος εργαζομένου
            // --------------------------------------------------------------------
            const parseDateInput = (value) => {
                if (!value) return null;
                const raw = String(value).trim();

                const gr = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
                if (gr) {
                    const [, dd, mm, yyyy] = gr;
                    const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
                    return Number.isNaN(d.getTime()) ? null : d;
                }

                const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
                if (iso) {
                    const [, yyyy, mm, dd] = iso;
                    const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
                    return Number.isNaN(d.getTime()) ? null : d;
                }

                const d = new Date(raw);
                return Number.isNaN(d.getTime()) ? null : d;
            };

            const apoDate = parseDateInput(
                body.apo_hmeromhnia ||
                    body.fromDate ||
                    body.f_from_date ||
                    body.hmeromhnia_apo ||
                    ergazomenos.hmeromhnia_allaghs_orarioy_apo
            );
            const eosDate = parseDateInput(
                body.eos_hmeromhnia ||
                    body.toDate ||
                    body.f_to_date ||
                    body.hmeromhnia_eos ||
                    ergazomenos.hmeromhnia_allaghs_orarioy_eos
            );

            console.log('[WTOWeek DATE DEBUG]', {
                body_apo:
                    body.apo_hmeromhnia || body.fromDate || body.f_from_date || body.hmeromhnia_apo,
                employee_orario_apo: ergazomenos.hmeromhnia_allaghs_orarioy_apo,
                apoDate,
                eosDate
            });

            const scheduleQuery = {
                team: sessionTeam,
                company_kod: companyId,
                kodikos: ergazomenos.kodikos,
                ypokatasthma: String(selectedYpokatasthma)
            };

            if (apoDate || eosDate) {
                const hmeromhniaFilter = {};

                if (apoDate) {
                    hmeromhniaFilter.$gte = apoDate;
                }

                if (eosDate) {
                    const eosEnd = new Date(eosDate);
                    eosEnd.setHours(23, 59, 59, 999);
                    hmeromhniaFilter.$lte = eosEnd;
                }

                // Χρειάζεται mongoose.trusted(), αλλιώς το Mongoose κάνει cast όλο το
                // { $gte, $lte } σαν Date και βγάζει:
                // Cast to date failed for value "{ '$gte': ..., '$lte': ... }"
                scheduleQuery.hmeromhnia = mongoose.trusted(hmeromhniaFilter);
            }

            let schedules = await ProdhlomenaOrariaModel.find(scheduleQuery)
                .sort({ hmeromhnia: 1 })
                .limit(7)
                .lean();

            // Fallback: σε κάποιες εγκαταστάσεις το ypokatasthma μπορεί να είναι 0000/0 ή να λείπει.
            if (!schedules.length) {
                const fallbackQuery = {
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: ergazomenos.kodikos
                };

                if (scheduleQuery.hmeromhnia) fallbackQuery.hmeromhnia = scheduleQuery.hmeromhnia;

                schedules = await ProdhlomenaOrariaModel.find(fallbackQuery)
                    .sort({ hmeromhnia: 1 })
                    .limit(7)
                    .lean();
            }

            if (!schedules.length) {
                return res.status(404).json({
                    success: false,
                    message:
                        'Δεν βρέθηκε εβδομαδιαίο προδηλωμένο πρόγραμμα για τον εργαζόμενο WTOWeek.'
                });
            }

            // --------------------------------------------------------------------
            // 6) Δημιουργία JSON + REST submit
            // --------------------------------------------------------------------
            const jsonResult = await generateWTOWeekJSON(
                ergazomenos,
                companyData,
                ypokatasthmataData,
                schedules
            );

            const payload = jsonResult.payload || jsonResult.json;

            const restResult = await uploadJsonDocumentToErgani({
                submissionCode: 'WTOWeek',
                payload,
                creds,
                fetchSubmittedPdf: true,
                externalAction: req.employeeExternalAction
            });

            const submittedPdfBuffer = restResult?.submittedPdf?.buffer || null;
            const submittedPdfContentType =
                restResult?.submittedPdf?.contentType || 'application/pdf';

            let pdfStorage = {
                pdfSaved: false,
                pdfFilename: null,
                pdfS3Key: null,
                pdfS3Url: null,
                pdfRelativePath: null,
                pdfSizeBytes: 0,
                pdfContentType: submittedPdfContentType,
                pdfSaveError: restResult?.submittedPdf?.error || null
            };

            if (restResult?.success) {
                const isValidPdfBuffer =
                    Buffer.isBuffer(submittedPdfBuffer) &&
                    submittedPdfBuffer.length > 5 &&
                    submittedPdfBuffer.subarray(0, 5).toString() === '%PDF-';

                if (isValidPdfBuffer) {
                    pdfStorage = await saveSubmittedErganiPdfToS3({
                        pdfBuffer: submittedPdfBuffer,
                        contentType: 'application/pdf',
                        ergazomenos,
                        companyData,
                        restResult,
                        submissionFolder: 'WTOWeek'
                    });
                } else {
                    pdfStorage = {
                        pdfSaved: false,
                        pdfFilename: null,
                        pdfS3Key: null,
                        pdfS3Url: null,
                        pdfRelativePath: null,
                        pdfSizeBytes: 0,
                        pdfContentType: null,
                        pdfSaveError:
                            restResult?.submittedPdf?.error ||
                            `Το ΕΡΓΑΝΗ δεν επέστρεψε έγκυρο PDF. Content-Type: ${
                                restResult?.submittedPdf?.rawContentType ||
                                restResult?.submittedPdf?.contentType ||
                                'unknown'
                            }`
                    };
                }
            }

            const effectiveSubmitDate = parseErganiSubmitDate(restResult?.submitDate) || new Date();

            const erganhLog = await ErgazomenoiErganhModel.create({
                team: sessionTeam,
                companykod_object: companyData?._id || companyId,
                companykod: companyData?.kod || companyData?.kodikos || '',

                ergazomenos_object: ergazomenos?._id,
                ergazomenos_kodikos: ergazomenos?.kodikos || '',
                ergazomenos_afm: ergazomenos?.afm || '',
                ergazomenos_eponymo: ergazomenos?.eponymo || '',
                ergazomenos_onoma: ergazomenos?.onoma || '',

                ypokatasthma_object: ypokatasthmataData?._id || null,
                ypokatasthma_kodikos:
                    ypokatasthmataData?.kodikos || ypokatasthmataData?.kod || selectedYpokatasthma,

                submission_code: 'WTOWeek',
                submission_id: restResult?.submission?.id || null,
                submission_description: restResult?.submission?.description || '',
                process_code: process.env.ERGANI_ENV === 'production' ? 'ma_182' : 'ma_80',
                process_description: 'Οργάνωση Χρόνου Εργασίας - Σταθερό Εβδομαδιαίο',

                upload_method: 'REST',
                submission_status: restResult?.success ? 'SUCCESS' : 'FAILED',
                is_temporary: false,
                is_final: restResult?.success === true,
                environment: process.env.ERGANI_ENV || 'trial',

                protocol: restResult?.protocol || null,
                submit_date_text: restResult?.submitDate || null,
                submit_date: effectiveSubmitDate,
                erganh_submission_id: restResult?.id || null,

                submission_year: effectiveSubmitDate.getFullYear(),
                submission_month: effectiveSubmitDate.getMonth() + 1,
                submission_day: effectiveSubmitDate.getDate(),

                pdf_s3_key: pdfStorage.pdfS3Key,
                pdf_s3_url: pdfStorage.pdfS3Url,
                pdf_relative_path: pdfStorage.pdfRelativePath,
                pdf_filename: pdfStorage.pdfFilename,
                pdf_content_type: pdfStorage.pdfContentType,
                pdf_size_bytes: pdfStorage.pdfSizeBytes,

                request_payload: payload,
                ...providerLogFields(req, payload),
                erganh_raw_response: restResult?.raw || null,
                error_message: restResult?.success ? pdfStorage.pdfSaveError : restResult?.error,

                created_by_user: userId,
                created_by_username: req.session?.userName || req.session?.username || ''
            });

            const sanitizedErgani = sanitizeErganiResultForResponse(restResult);
            const pdfDeferred = restResult?.submittedPdf?.pdfDeferred === true;

            return res.status(restResult?.success ? 200 : 400).json({
                success: !!restResult?.success,
                submissionCode: 'WTOWeek',
                processDescription: 'Οργάνωση Χρόνου Εργασίας - Σταθερό Εβδομαδιαίο',
                uploadMethod: 'rest',
                temporary: false,
                finalSubmission: true,
                message: restResult?.success
                    ? 'Το WTOWeek υποβλήθηκε οριστικά μέσω REST API.'
                    : restResult?.error || 'Η οριστική υποβολή WTOWeek μέσω REST API απέτυχε.',
                protocol: restResult?.protocol || null,
                submitDate: restResult?.submitDate || null,
                erganhSubmissionId: restResult?.id || null,
                erganhLogId: erganhLog?._id || null,
                pdfSaved: pdfStorage.pdfSaved,
                pdfUrl:
                    pdfStorage.pdfSaved && erganhLog?._id
                        ? getErganiPdfRoute(erganhLog._id)
                        : '',
                pdfFilename: pdfStorage.pdfFilename,
                pdfSizeBytes: pdfStorage.pdfSizeBytes,
                pdfSaveError: pdfStorage.pdfSaveError,
                pdfDeferred,
                pdfWarning: getErganiPdfDeferredWarning(pdfDeferred),
                submission: restResult?.submission || null,
                erganh: sanitizedErgani
            });
        } catch (error) {
            console.error('[submitWTOWeekToErganh] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά την οριστική υποβολή WTOWeek στο ΕΡΓΑΝΗ.',
                error: error.message || String(error)
            });
        }
    };

    static generateWTOApologistiko = async (req, res) => {
        try {
            const {
                ypokatasthma: selectedYpokatasthma,
                externalDateRange
            } = req.programmataAccessScope;
            const apo_hmeromhnia = externalDateRange.startValue;
            const eos_hmeromhnia = externalDateRange.endValue;

            if (!selectedYpokatasthma || !apo_hmeromhnia || !eos_hmeromhnia) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν υποχρεωτικά πεδία: παράρτημα / από / έως ημερομηνία.'
                });
            }

            const {
                effectiveTeam: team,
                companyId: companyKodikos
            } = req.programmataAccessScope;

            const company = await CompaniesModel.findOne({
                _id: companyKodikos,
                team
            }).lean();

            const ypokatasthma = await YpokatasthmataModel.findOne({
                companykod_object: companyKodikos,
                team,
                kodikos: selectedYpokatasthma
            }).lean();

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, { team, company_kod: companyKodikos,
                ypokatasthma: selectedYpokatasthma, hmeromhnia: mongoose.trusted({
                    $gte: new Date(apo_hmeromhnia), $lte: new Date(eos_hmeromhnia) }) });
            const rows = await ProdhlomenaOrariaModel.find({
                team,
                company_kod: companyKodikos,
                ypokatasthma: selectedYpokatasthma,
                apologistiko_biblio: true,
                hmeromhnia: mongoose.trusted({
                    $gte: new Date(apo_hmeromhnia),
                    $lte: new Date(eos_hmeromhnia)
                })
            })
                .sort({ hmeromhnia: 1, kodikos: 1 })
                .lean();

            if (!rows.length) {
                return res.status(200).json({
                    success: false,
                    message:
                        'Δεν βρέθηκαν εγγραφές με απολογιστικό βιβλίο για το επιλεγμένο διάστημα.'
                });
            }

            const employeeCodes = [...new Set(rows.map((r) => r.kodikos).filter(Boolean))];

            const employees = await ErgazomenoiModel.find(finalizedEmployeeFilter({
                team,
                company_kod: companyKodikos,
                kodikos: mongoose.trusted({ $in: employeeCodes })
            }))
                .select('kodikos afm eponymo onoma afora_daneismo_ergazomenoy typos_ergodoth_daneismoy')
                .lean();

            const employeeByKodikos = new Map(
                employees.map((emp) => [String(emp.kodikos).trim(), emp])
            );

            const enrichedRows = rows.map((row) => {
                const emp = employeeByKodikos.get(String(row.kodikos).trim()) || {};

                return {
                    ...row,
                    afm: emp.afm || '',
                    eponymo: emp.eponymo || '',
                    onoma: emp.onoma || ''
                };
            });

            const result = await generateWTOXML(company, ypokatasthma, enrichedRows, {
                team,
                companyKodikos: req.session?.companyKodikos || '',
                companyDescription: req.session?.companyDescription || '',
                ypokatasthma: selectedYpokatasthma,
                apo_hmeromhnia,
                eos_hmeromhnia,
                employees
            });

            const tmpXmlDir = path.join(process.cwd(), 'tmp', 'erganh-xml');

            if (!fs.existsSync(tmpXmlDir)) {
                fs.mkdirSync(tmpXmlDir, { recursive: true });
            }

            const xmlPath = path.join(tmpXmlDir, result.filename);

            fs.writeFileSync(xmlPath, result.xml, 'utf8');

            const erganhPasswordDoc = await PasswordsModel.findOne({
                team,
                companykod_object: companyKodikos,
                kodikos: '0002'
            }).lean();

            if (!erganhPasswordDoc?.username || !erganhPasswordDoc?.password) {
                throw new Error('Δεν βρέθηκαν κωδικοί ΕΡΓΑΝΗ για την εταιρεία.');
            }

            const creds = {
                username: erganhPasswordDoc.username,
                password: erganhPasswordDoc.password
            };

            const uploadResult = await uploadE3ToErganh(
                companyKodikos,
                xmlPath,
                req.session.userId || req.session.user?._id || null,
                creds,
                {
                    xmlType: 'wto_variable_apologistiko',
                    isPermanent: false
                }
            );

            return res.status(200).json({
                success: true,
                message: uploadResult?.success
                    ? 'Το XML δημιουργήθηκε και ανέβηκε στο ΕΡΓΑΝΗ ως προσωρινή υποβολή.'
                    : 'Το XML δημιουργήθηκε, αλλά η αποστολή στο ΕΡΓΑΝΗ απέτυχε.',
                xml: result.xml,
                filename: result.filename,
                s3Key: result.s3Key,
                s3Url: result.s3Url,
                uploadResult
            });
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('❌ [generateWTOApologistiko] Error:', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Αποτυχία δημιουργίας XML απολογιστικού πίνακα.'
            });
        }
    };

    static generateWTOApologistikoYperorion = async (req, res) => {
        try {
            const {
                ypokatasthma: selectedYpokatasthma,
                externalDateRange
            } = req.programmataAccessScope;
            const apo_hmeromhnia = externalDateRange.startValue;
            const eos_hmeromhnia = externalDateRange.endValue;

            if (!selectedYpokatasthma || !apo_hmeromhnia || !eos_hmeromhnia) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν υποχρεωτικά πεδία: παράρτημα / από / έως ημερομηνία.'
                });
            }

            const team = req.programmataAccessScope.effectiveTeam;
            const companyInUse = req.programmataAccessScope.companyId;
            const companyKodikos =
                req.session?.companyKodikos ||
                req.session?.companykod ||
                req.session?.company_kod ||
                req.session?.companyKod ||
                '';

            const userId = req.session?.user?._id?.toString() || req.session?.userId?.toString();

            const company = await CompaniesModel.findOne({
                _id: companyInUse,
                team
            }).lean();

            if (!company) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε η εταιρεία στο session.'
                });
            }

            const finalCompanyKodikos =
                companyKodikos || company?.kod || company?.kodikos || company?.companykod || '';

            const ypokatasthma = await YpokatasthmataModel.findOne({
                companykod_object: companyInUse,
                team,
                kodikos: selectedYpokatasthma
            }).lean();

            const fromDate = new Date(`${apo_hmeromhnia}T00:00:00.000Z`);
            const toDate = new Date(`${eos_hmeromhnia}T23:59:59.999Z`);

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, { team, company_kod: companyInUse,
                ypokatasthma: selectedYpokatasthma, hmeromhnia: mongoose.trusted({ $gte: fromDate, $lte: toDate }) });
            const rows = await ProdhlomenaOrariaModel.find({
                team,
                company_kod: companyInUse,
                ypokatasthma: selectedYpokatasthma,
                hmeromhnia: mongoose.trusted({
                    $gte: fromDate,
                    $lte: toDate
                }),
                apo_ora_yperories: mongoose.trusted({ $nin: [null, '', '--:--'] }),
                eos_ora_yperories: mongoose.trusted({ $nin: [null, '', '--:--'] })
            })
                .sort({ hmeromhnia: 1, kodikos: 1 })
                .lean();

            if (!rows.length) {
                return res.status(200).json({
                    success: false,
                    message:
                        'Δεν βρέθηκαν εγγραφές υπερωριών με συμπληρωμένα apo_ora_yperories / eos_ora_yperories για το επιλεγμένο διάστημα.'
                });
            }

            const employeeCodes = [...new Set(rows.map((r) => r.kodikos).filter(Boolean))];

            const employees = await ErgazomenoiModel.find(finalizedEmployeeFilter({
                team,
                company_kod: companyInUse,
                kodikos: mongoose.trusted({ $in: employeeCodes })
            }))
                .select('kodikos afm afm_ergazomenoy eponymo onoma')
                .lean();

            const employeeByKodikos = new Map(
                employees.map((emp) => [String(emp.kodikos).trim(), emp])
            );

            const enrichedRows = rows.map((row) => {
                const emp = employeeByKodikos.get(String(row.kodikos).trim()) || {};

                return {
                    ...row,
                    afm: emp.afm || emp.afm_ergazomenoy || row.afm || row.afm_ergazomenoy || '',
                    eponymo: emp.eponymo || row.eponymo || row.eponymo_ergazomenoy || '',
                    onoma: emp.onoma || row.onoma || row.onoma_ergazomenoy || ''
                };
            });

            const xmlResult = await generateWTOOvXML(company, ypokatasthma, enrichedRows, {
                team,
                companyKodikos: finalCompanyKodikos,
                companyDescription:
                    req.session?.companyDescription ||
                    req.session?.companyDescr ||
                    company?.perigrafh ||
                    company?.eponymia ||
                    company?.description ||
                    'UNKNOWN',
                ypokatasthma: selectedYpokatasthma,
                apo_hmeromhnia,
                eos_hmeromhnia,
                comments: ''
            });

            const credentials = await PasswordsModel.findOne({
                team,
                companykod_object: companyInUse,
                kodikos: '0002'
            }).lean();

            if (!credentials?.username || !credentials?.password) {
                return res.status(400).json({
                    success: false,
                    message:
                        'Το XML δημιουργήθηκε, αλλά δεν βρέθηκαν credentials ΕΡΓΑΝΗ με kodikos=0002.',
                    filename: xmlResult.filename,
                    s3Key: xmlResult.s3Key,
                    s3Url: xmlResult.s3Url
                });
            }

            const tmpXmlDir = path.join(process.cwd(), 'tmp', 'erganh-xml');

            if (!fs.existsSync(tmpXmlDir)) {
                fs.mkdirSync(tmpXmlDir, { recursive: true });
            }

            const xmlPath = path.join(tmpXmlDir, xmlResult.filename);

            fs.writeFileSync(xmlPath, xmlResult.xml, 'utf8');

            console.log('[WTO_OV] FINAL LOCAL XML PATH:', xmlPath);

            const uploadResult = await uploadE3ToErganh(
                companyInUse,
                xmlPath,
                userId,
                {
                    username: credentials.username,
                    password: credentials.password
                },
                {
                    xmlType: 'wto_yperories_apologistiko',
                    isPermanent: false
                }
            );

            return res.status(uploadResult.success ? 200 : 400).json({
                success: uploadResult.success,
                message: uploadResult.success
                    ? 'Το XML απολογιστικού πίνακα υπερωριών δημιουργήθηκε και ανέβηκε προσωρινά στο ΕΡΓΑΝΗ.'
                    : uploadResult.userMessage ||
                      'Το XML δημιουργήθηκε αλλά η αποστολή στο ΕΡΓΑΝΗ απέτυχε.',
                filename: xmlResult.filename,
                s3Key: xmlResult.s3Key,
                s3Url: xmlResult.s3Url,
                erganh: uploadResult
            });
        } catch (error) {
            console.error('[generateWTOApologistikoYperorion] ❌', error);

            return res.status(500).json({
                success: false,
                message: error.message || 'Σφάλμα κατά τη δημιουργία/αποστολή XML υπερωριών.'
            });
        }
    };
}

const ERGANH_SCHEDULE_DIAGNOSTIC_TAG = '[ERGANH-SCHEDULE-DOWNLOAD]';
const ERGANH_SCHEDULE_SELECTORS = Object.freeze({
    loginForm: '#ctl00_ctl00_ContentHolder_ContentHolder_SiteLogin_UserName',
    authenticatedMenu: 'a.menu-dropdown:has(span.menu-text:text-is("ΧΡΟΝΟΣ ΕΡΓΑΣΙΑΣ"))',
    searchForm:
        '#ctl00_ctl00_ContentHolder_ContentHolder_ErgazomenosWorkingSearchControl_SearchControlSearchButton',
    branch:
        '#ctl00_ctl00_ContentHolder_ContentHolder_ErgazomenosWorkingSearchControl_PararthmaSelection_PararthmaListEdit'
});
const ERGANH_SCHEDULE_STATE_TIMEOUT_MS = 10000;
const ERGANH_CARDS_DIAGNOSTIC_TAG = '[ERGANH-CARDS-DOWNLOAD]';
const ERGANH_CARDS_SELECTORS = Object.freeze({
    loginForm: ERGANH_SCHEDULE_SELECTORS.loginForm,
    searchForm:
        '#ctl00_ctl00_ContentHolder_ContentHolder_DailyWorkTimesSearchControl_SearchControlSearchButton',
    branch:
        '#ctl00_ctl00_ContentHolder_ContentHolder_DailyWorkTimesSearchControl_PararthmaSelection_PararthmaListEdit'
});
const ERGANH_CARDS_CODES = Object.freeze({
    downloadInvalid: 'ERGANI_CARDS_DOWNLOAD_INVALID',
    loginOrNavigation: 'ERGANI_CARDS_LOGIN_OR_NAVIGATION_FAILED',
    selectorMissing: 'ERGANI_CARDS_BRANCH_SELECTOR_MISSING',
    optionMissing: 'ERGANI_CARDS_BRANCH_OPTION_MISSING',
    selectionFailed: 'ERGANI_CARDS_BRANCH_SELECTION_FAILED',
    downloadFailed: 'ERGANI_CARDS_DOWNLOAD_FAILED',
    processingFailed: 'ERGANI_CARDS_PROCESSING_FAILED',
    uploadFailed: 'ERGANI_CARDS_UPLOAD_FAILED',
    databaseFailed: 'ERGANI_CARDS_DATABASE_FAILED',
    databaseUnconfirmed: 'ERGANI_CARDS_DATABASE_UNCONFIRMED'
});

function sanitizeErganhPathname(urlValue) {
    try {
        return new URL(String(urlValue || ''), 'https://invalid.local').pathname || '/';
    } catch (_error) {
        return '/';
    }
}

function logErganhScheduleDiagnostic(logger, details = {}) {
    try {
        const safeDetails = {
            stage: String(details.stage || 'unknown'),
            pathname: sanitizeErganhPathname(details.url),
            selectorCount: Number.isFinite(details.selectorCount)
                ? details.selectorCount
                : -1,
            optionCount: Number.isFinite(details.optionCount) ? details.optionCount : -1,
            requestedBranch:
                details.requestedBranch === null || details.requestedBranch === undefined
                    ? ''
                    : String(details.requestedBranch),
            loginFormPresent: details.loginFormPresent === true,
            searchFormPresent: details.searchFormPresent === true,
            diagnosticStateAvailable: details.diagnosticStateAvailable === true,
            errorCode: String(details.errorCode || ''),
            playwrightErrorName: String(details.playwrightErrorName || '')
        };
        (logger || console).error(ERGANH_SCHEDULE_DIAGNOSTIC_TAG, safeDetails);
    } catch (_loggingError) {
        // Diagnostics are best-effort and must never replace the stable runtime error code.
    }
}

function logErganhCardsDiagnostic(logger, details = {}) {
    try {
        const safeDetails = {
            stage: String(details.stage || 'unknown'),
            pathname: sanitizeErganhPathname(details.url),
            selectorCount: Number.isFinite(details.selectorCount) ? details.selectorCount : -1,
            optionCount: Number.isFinite(details.optionCount) ? details.optionCount : -1,
            requestedBranch:
                details.requestedBranch === null || details.requestedBranch === undefined
                    ? ''
                    : String(details.requestedBranch),
            loginFormPresent: details.loginFormPresent === true,
            searchFormPresent: details.searchFormPresent === true,
            diagnosticStateAvailable: details.diagnosticStateAvailable === true,
            errorCode: String(details.errorCode || '')
        };
        (logger || console).error(ERGANH_CARDS_DIAGNOSTIC_TAG, safeDetails);
    } catch (_loggingError) {
        // Cards diagnostics are best-effort and intentionally contain no raw DOM/error data.
    }
}

function createErganhScheduleError(code) {
    const error = new Error(code);
    error.code = code;
    return error;
}

function normalizeErganhBranchCode(value) {
    if (value === null || value === undefined) return '';
    const normalized = String(value).trim();
    return /^\d{1,4}$/.test(normalized) ? normalized.padStart(4, '0') : normalized;
}

function normalizeErganhOptionText(value) {
    return String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function optionTextContainsExactBranchCode(text, requestedBranch) {
    if (!/^\d{4}$/.test(requestedBranch)) return false;
    const normalizedText = normalizeErganhOptionText(text);
    const codePattern = new RegExp(`(^|\\D)${requestedBranch}(?!\\d)`);
    return codePattern.test(normalizedText);
}

function resolveErganhBranchOption(options, requestedBranch) {
    const enabledOptions = (Array.isArray(options) ? options : []).filter(
        (option) => option && option.disabled !== true
    );
    const exactValueMatches = enabledOptions.filter(
        (option) => String(option.value) === requestedBranch
    );

    if (exactValueMatches.length === 1) {
        return { status: 'match', value: String(exactValueMatches[0].value) };
    }
    if (exactValueMatches.length > 1) return { status: 'ambiguous' };

    const normalizedValueMatches = enabledOptions.filter((option) => {
        const rawValue = String(option.value);
        return /^\d{1,4}$/.test(rawValue) && normalizeErganhBranchCode(rawValue) === requestedBranch;
    });
    if (normalizedValueMatches.length === 1) {
        return { status: 'match', value: String(normalizedValueMatches[0].value) };
    }
    if (normalizedValueMatches.length > 1) return { status: 'ambiguous' };

    const labelMatches = enabledOptions.filter((option) =>
        optionTextContainsExactBranchCode(option.text, requestedBranch)
    );
    if (labelMatches.length === 1) {
        return { status: 'match', value: String(labelMatches[0].value) };
    }
    return { status: labelMatches.length === 0 ? 'missing' : 'ambiguous' };
}

async function readErganhBranchOptions(page, branchSelector = ERGANH_SCHEDULE_SELECTORS.branch) {
    return page.locator(branchSelector).evaluate((select) =>
        Array.from(select.options).map((option) => ({
            value: option.value,
            text: option.textContent || '',
            disabled: option.disabled || option.closest('optgroup')?.disabled === true
        }))
    );
}

async function getErganhScheduleState(page, selectors = ERGANH_SCHEDULE_SELECTORS) {
    async function readCount(selector) {
        try {
            const locator = page.locator(selector);
            return { available: true, value: await locator.count() };
        } catch (_error) {
            return { available: false, value: -1 };
        }
    }

    async function readUrl() {
        try {
            return { available: true, value: await page.url() };
        } catch (_error) {
            return { available: false, value: '' };
        }
    }

    const [urlResult, loginFormResult, searchFormResult, branchResult, optionResult] =
        await Promise.all([
            readUrl(),
            readCount(selectors.loginForm),
            readCount(selectors.searchForm),
            readCount(selectors.branch),
            readCount(`${selectors.branch} option`)
        ]);

    const diagnosticStateAvailable = [
        urlResult,
        loginFormResult,
        searchFormResult,
        branchResult,
        optionResult
    ].every((result) => result.available);

    return {
        url: urlResult.value,
        selectorCount: branchResult.value,
        optionCount: optionResult.value,
        loginFormPresent: loginFormResult.available && loginFormResult.value > 0,
        searchFormPresent: searchFormResult.available && searchFormResult.value > 0,
        diagnosticStateAvailable
    };
}

async function runErganhScheduleCriticalStep(page, stage, action, logger) {
    try {
        await action();
    } catch (error) {
        const state = await getErganhScheduleState(page);
        logErganhScheduleDiagnostic(logger, {
            ...state,
            stage,
            errorCode: 'ERGANI_LOGIN_OR_NAVIGATION_FAILED',
            playwrightErrorName: error?.name
        });
        throw createErganhScheduleError('ERGANI_LOGIN_OR_NAVIGATION_FAILED', error);
    }
}

async function runErganhCardsCriticalStep(page, stage, action, logger) {
    try {
        await action();
    } catch (_error) {
        const state = await getErganhScheduleState(page, ERGANH_CARDS_SELECTORS);
        logErganhCardsDiagnostic(logger, {
            ...state,
            stage,
            errorCode: ERGANH_CARDS_CODES.loginOrNavigation
        });
        throw createErganhScheduleError(ERGANH_CARDS_CODES.loginOrNavigation);
    }
}

async function selectErganhBranch(page, pararthma, logger = console, config = {}) {
    const selectors = config.selectors || ERGANH_SCHEDULE_SELECTORS;
    const codes = config.codes || {
        loginOrNavigation: 'ERGANI_LOGIN_OR_NAVIGATION_FAILED',
        selectorMissing: 'ERGANI_BRANCH_SELECTOR_MISSING',
        optionMissing: 'ERGANI_BRANCH_OPTION_MISSING',
        selectionFailed: 'ERGANI_BRANCH_SELECTION_FAILED'
    };
    const logDiagnostic = config.logDiagnostic || logErganhScheduleDiagnostic;
    const requestedBranch = normalizeErganhBranchCode(pararthma);
    let state = await getErganhScheduleState(page, selectors);

    if (!state.diagnosticStateAvailable) {
        logDiagnostic(logger, {
            ...state,
            stage: 'authenticated-search-state',
            requestedBranch,
            errorCode: codes.selectionFailed
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }

    // false means the expected search state was not confirmed; it is not proof of bad credentials.
    if (state.loginFormPresent || !state.searchFormPresent) {
        logDiagnostic(logger, {
            ...state,
            stage: 'authenticated-search-state',
            requestedBranch,
            errorCode: codes.loginOrNavigation
        });
        throw createErganhScheduleError(codes.loginOrNavigation);
    }

    try {
        await page.waitForSelector(selectors.branch, {
            state: 'attached',
            timeout: ERGANH_SCHEDULE_STATE_TIMEOUT_MS
        });
        await page.waitForSelector(selectors.branch, {
            state: 'visible',
            timeout: ERGANH_SCHEDULE_STATE_TIMEOUT_MS
        });
    } catch (error) {
        state = await getErganhScheduleState(page, selectors);
        const errorCode =
            state.diagnosticStateAvailable && state.selectorCount === 0
                ? codes.selectorMissing
                : codes.selectionFailed;
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-selector-ready',
            requestedBranch,
            errorCode,
            playwrightErrorName: error?.name
        });
        throw createErganhScheduleError(errorCode, error);
    }

    state = await getErganhScheduleState(page, selectors);
    if (!state.diagnosticStateAvailable) {
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-selector-count',
            requestedBranch,
            errorCode: codes.selectionFailed
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }

    if (state.selectorCount !== 1) {
        const errorCode =
            state.selectorCount === 0
                ? codes.selectorMissing
                : codes.selectionFailed;
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-selector-count',
            requestedBranch,
            errorCode
        });
        throw createErganhScheduleError(errorCode);
    }

    let optionResolution;
    try {
        try {
            await page.waitForFunction(
                ({ selector, code }) => {
                    const select = document.querySelector(selector);
                    if (!select) return false;
                    const normalizeText = (value) =>
                        String(value || '')
                            .replace(/\u00a0/g, ' ')
                            .replace(/\s+/g, ' ')
                            .trim();
                    const codePattern = /^\d{4}$/.test(code)
                        ? new RegExp(`(^|\\D)${code}(?!\\d)`)
                        : null;
                    return Array.from(select.options).some((option) => {
                        const disabled =
                            option.disabled || option.closest('optgroup')?.disabled === true;
                        if (disabled) return false;
                        const rawValue = String(option.value);
                        const normalizedValue = /^\d{1,4}$/.test(rawValue)
                            ? rawValue.padStart(4, '0')
                            : rawValue;
                        return (
                            rawValue === code ||
                            normalizedValue === code ||
                            (codePattern && codePattern.test(normalizeText(option.textContent)))
                        );
                    });
                },
                { selector: selectors.branch, code: requestedBranch },
                { timeout: ERGANH_SCHEDULE_STATE_TIMEOUT_MS }
            );
        } catch (_waitError) {
            // Resolve once after the bounded wait so a true absence gets the stable missing code.
        }

        const options = await readErganhBranchOptions(page, selectors.branch);
        optionResolution = resolveErganhBranchOption(options, requestedBranch);
    } catch (error) {
        state = await getErganhScheduleState(page, selectors);
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-option-check',
            requestedBranch,
            errorCode: codes.selectionFailed,
            playwrightErrorName: error?.name
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }

    if (optionResolution.status === 'missing') {
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-option-check',
            requestedBranch,
            errorCode: codes.optionMissing
        });
        throw createErganhScheduleError(codes.optionMissing);
    }

    if (optionResolution.status !== 'match') {
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-option-check',
            requestedBranch,
            errorCode: codes.selectionFailed
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }

    let preSelectionResolution;
    try {
        const currentOptions = await readErganhBranchOptions(page, selectors.branch);
        preSelectionResolution = resolveErganhBranchOption(currentOptions, requestedBranch);
    } catch (error) {
        state = await getErganhScheduleState(page, selectors);
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-pre-selection-check',
            requestedBranch,
            errorCode: codes.selectionFailed,
            playwrightErrorName: error?.name
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }

    if (preSelectionResolution.status === 'missing') {
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-pre-selection-check',
            requestedBranch,
            errorCode: codes.optionMissing
        });
        throw createErganhScheduleError(codes.optionMissing);
    }

    if (preSelectionResolution.status !== 'match') {
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-pre-selection-check',
            requestedBranch,
            errorCode: codes.selectionFailed
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }

    try {
        const optionValue = preSelectionResolution.value;
        const selectedValues = await page.selectOption(
            selectors.branch,
            optionValue,
            { timeout: ERGANH_SCHEDULE_STATE_TIMEOUT_MS }
        );
        if (!selectedValues.includes(optionValue)) {
            throw new Error('Branch selection was not confirmed');
        }
        const postSelectionOptions = await readErganhBranchOptions(page, selectors.branch);
        const postSelectionResolution = resolveErganhBranchOption(
            postSelectionOptions,
            requestedBranch
        );
        const selectedOption = await page
            .locator(selectors.branch)
            .evaluate((select) => {
                const option = select.selectedOptions[0];
                if (!option) return null;
                return {
                    value: option.value,
                    text: option.textContent || '',
                    disabled: option.disabled || option.closest('optgroup')?.disabled === true
                };
            });
        const selectedOptionResolution = resolveErganhBranchOption(
            selectedOption ? [selectedOption] : [],
            requestedBranch
        );
        if (
            postSelectionResolution.status !== 'match' ||
            postSelectionResolution.value !== selectedOption?.value ||
            selectedOption?.disabled === true ||
            selectedOption?.value !== optionValue ||
            selectedOptionResolution.status !== 'match' ||
            !selectedValues.includes(selectedOption.value)
        ) {
            throw new Error('Branch DOM selection was not confirmed');
        }
    } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
        state = await getErganhScheduleState(page, selectors);
        logDiagnostic(logger, {
            ...state,
            stage: 'branch-selection',
            requestedBranch,
            errorCode: codes.selectionFailed,
            playwrightErrorName: error?.name
        });
        throw createErganhScheduleError(codes.selectionFailed);
    }
}

async function selectErganhScheduleBranch(page, pararthma, logger = console) {
    return selectErganhBranch(page, pararthma, logger);
}

async function selectErganhCardsBranch(page, pararthma, logger = console) {
    return selectErganhBranch(page, pararthma, logger, {
        selectors: ERGANH_CARDS_SELECTORS,
        codes: ERGANH_CARDS_CODES,
        logDiagnostic: logErganhCardsDiagnostic
    });
}

async function downloadOrariaToBuffer(
    username,
    password,
    fromDate,
    toDate,
    pararthma,
    dependencies = {}
) {
    const reportStage = (stage) => {
        try { dependencies.onStage?.(stage); } catch (_diagnosticError) { /* Best effort only. */ }
    };
    reportStage('browser-launch');
    const launchBrowser = dependencies.launchBrowser || ((options) => chromium.launch(options));
    const diagnosticLogger = dependencies.logger || console;
    const browser = await launchBrowser({
        headless: true,
        args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage']
    });

    reportStage('browser-context');
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();

    try {
        // ============================================================
        // 1) LOGIN
        // ============================================================
        reportStage('login-page');
        await runErganhScheduleCriticalStep(
            page,
            'login-page',
            async () => {
                await page.goto('https://eservices.yeka.gr/login.aspx?ReturnUrl=%2f', {
                    waitUntil: 'domcontentloaded',
                    timeout: 25000
                });
                await page.fill(
                    '#ctl00_ctl00_ContentHolder_ContentHolder_SiteLogin_UserName',
                    username
                );
                await page.fill(
                    '#ctl00_ctl00_ContentHolder_ContentHolder_SiteLogin_Password',
                    password
                );
            },
            diagnosticLogger
        );

        reportStage('login-submit');
        await runErganhScheduleCriticalStep(
            page,
            'login-submit',
            () =>
                Promise.all([
                    page.waitForSelector(ERGANH_SCHEDULE_SELECTORS.authenticatedMenu, {
                        state: 'visible',
                        timeout: 25000
                    }),
                    page.click('#ctl00_ctl00_ContentHolder_ContentHolder_SiteLogin_Login')
                ]),
            diagnosticLogger
        );

        await page.waitForTimeout(400);

        // ============================================================
        // 2) ΜΕΝΟΥ
        // ============================================================
        reportStage('work-time-menu');
        await runErganhScheduleCriticalStep(
            page,
            'work-time-menu',
            () =>
                page.click(
                    ERGANH_SCHEDULE_SELECTORS.authenticatedMenu
                ),
            diagnosticLogger
        );
        await page.waitForTimeout(300);

        reportStage('digital-work-time-menu');
        await runErganhScheduleCriticalStep(
            page,
            'digital-work-time-menu',
            () =>
                page.click(
                    'a.menu-dropdown:has(span.menu-text:text-is("Ψηφιακή Οργάνωση Χρόνου Εργασίας"))'
                ),
            diagnosticLogger
        );
        await page.waitForTimeout(300);

        reportStage('search-navigation');
        await runErganhScheduleCriticalStep(
            page,
            'search-navigation',
            () =>
                Promise.all([
                    page.waitForSelector(ERGANH_SCHEDULE_SELECTORS.searchForm, {
                        state: 'visible',
                        timeout: 25000
                    }),
                    page.click('a[href="/Mitroa/ErgazomenosWorkingSearch.aspx"]')
                ]),
            diagnosticLogger
        );

        await page.waitForTimeout(400);

        // ============================================================
        // 3) ΦΟΡΜΑ ΑΝΑΖΗΤΗΣΗΣ
        // ============================================================
        if (pararthma !== null && pararthma !== undefined && pararthma !== '') {
            reportStage('branch-selection');
            await selectErganhScheduleBranch(page, pararthma, diagnosticLogger);
            await page.waitForTimeout(200);
        }

        reportStage('search-dates');
        const fromDateFormatted = fromDate.replace(/\//g, '');
        const toDateFormatted = toDate.replace(/\//g, '');

        await page.click(
            '#igtxtctl00_ctl00_ContentHolder_ContentHolder_ErgazomenosWorkingSearchControl_DateFromEdit'
        );
        await page.keyboard.type(fromDateFormatted);
        await page.waitForTimeout(200);

        await page.click(
            '#igtxtctl00_ctl00_ContentHolder_ContentHolder_ErgazomenosWorkingSearchControl_DateToEdit'
        );
        await page.keyboard.type(toDateFormatted);
        await page.waitForTimeout(200);

        reportStage('search-submit');
        await Promise.allSettled([
            page.waitForLoadState('domcontentloaded', { timeout: 25000 }),
            page.click(
                '#ctl00_ctl00_ContentHolder_ContentHolder_ErgazomenosWorkingSearchControl_SearchControlSearchButton'
            )
        ]);

        // ============================================================
        // 4) ΕΞΑΓΩΓΗ EXCEL
        // ============================================================
        reportStage('excel-export');
        await page.waitForSelector('img.ExcelExport', {
            state: 'visible',
            timeout: 20000
        });

        // Απενεργοποίησε τυχόν προηγούμενο route intercept
        await context.unroute('**/*');

        let excelBuffer = null;

        // Intercept ΜΟΝΟ το ErgazomenosWorkingSearch POST response
        await context.route('**/ErgazomenosWorkingSearch.aspx', async (route, request) => {
            if (request.method() === 'POST') {
                const response = await route.fetch();
                const contentType = response.headers()['content-type'] || '';

                const body = await response.body();

                // Αν είναι Excel κράτησέ το, αλλιώς άσε το να περάσει κανονικά
                if (
                    contentType.includes('application/vnd') ||
                    contentType.includes('application/octet-stream') ||
                    contentType.includes('excel')
                ) {
                    excelBuffer = body;
                }

                await route.fulfill({ response });
            } else {
                await route.continue();
            }
        });

        await page.evaluate(() => {
            __doPostBack(
                'ctl00$ctl00$ContentHolder$ContentHolder$ErgazomenosWorkingSearchControl$ErgazomenosWorkingGridControl$Grid$Grid',
                'ExcelExport$1'
            );
        });

        // Περίμενε μέχρι να πιαστεί το Excel (max 30 sec)
        reportStage('excel-response');
        const startTime = Date.now();
        while (!excelBuffer && Date.now() - startTime < 30000) {
            await page.waitForTimeout(500);
        }

        if (!excelBuffer) {
            throw new Error('Δεν ήρθε Excel response μέσα σε 30 δευτερόλεπτα');
        }

        // ============================================================
        // 5) BUFFER
        // ============================================================
        reportStage('browser-close');
        return excelBuffer;
    } finally {
        // ============================================================
        // 6) ΚΛΕΙΣΙΜΟ BROWSER
        // ============================================================
        await browser.close();
    }
}

async function processOrariaXlsx(filePath, sessionYearInUse, authorizedScope, dependencies = {}) {
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    // 1) Μετονόμασε το τρέχον φύλλο σε Εργάνη_Αρχικό
    const sheetArxiko = workbook.worksheets[0];
    sheetArxiko.name = 'Εργάνη_Αρχικό';

    // 2) Δημιούργησε νέο φύλλο Εργάνη_Τελικό
    const sheetTeliko = workbook.addWorksheet('Εργάνη_Τελικό');

    let teliko_row = 1;

    function writeTeliko(rowNum, colA, colB, colC, colD, colE, colF, colG, colH) {
        const newRow = sheetTeliko.getRow(rowNum);
        newRow.getCell(1).value = colA;
        newRow.getCell(2).value = colB;
        newRow.getCell(3).value = colC;
        newRow.getCell(4).value = colD;
        newRow.getCell(5).value = colE;
        newRow.getCell(6).value = colF;
        newRow.getCell(7).value = colG ?? '';
        newRow.getCell(8).value = colH ?? '';
        newRow.commit();
    }

    // 3) Επεξεργασία γραμμών από γραμμή 2
    sheetArxiko.eachRow((row, rowNumber) => {
        if (rowNumber < 2) return;

        const colI = row.getCell(9).text?.trim();

        const colA = row.getCell(1).value;
        const colB = row.getCell(2).value;
        const colC = row.getCell(3).value;
        const colD = row.getCell(4).value;
        const colE = row.getCell(5).value;

        const parsedSchedule = parseErganiScheduleCell(colI);

        if (parsedSchedule.category === ERGANI_SCHEDULE_CATEGORY.NO_WORK) {
            writeTeliko(teliko_row++, colA, colB, colD, colC, colE, 'ΜΕ', '', '');
            return;
        }
        if (parsedSchedule.category === ERGANI_SCHEDULE_CATEGORY.REST) {
            writeTeliko(teliko_row++, colA, colB, colD, colC, colE, 'ΑΝ', '', '');
            return;
        }
        if (parsedSchedule.category === ERGANI_SCHEDULE_CATEGORY.WORK) {
            parsedSchedule.pairs.forEach((pair) => {
                writeTeliko(teliko_row++, colA, colB, colD, colC, colE, 'ΕΡΓ', pair.from, pair.to);
            });
            return;
        }
        if (parsedSchedule.category === ERGANI_SCHEDULE_CATEGORY.TELEWORK) {
            parsedSchedule.pairs.forEach((pair) => {
                writeTeliko(teliko_row++, colA, colB, colD, colC, colE, 'ΤΗΛ', pair.from, pair.to);
            });
            return;
        }

        writeTeliko(teliko_row++, colA, colB, colD, colC, colE, '', '', '');
    });

    // ============================================================
    // ✅ Έλεγχος και διαγραφή γραμμών:
    // F κενό, G έχει τιμή, ίδια ημερομηνία με επόμενη γραμμή
    // ============================================================
    const telikoRowsForCheck = [];
    sheetTeliko.eachRow((row, rowNumber) => {
        telikoRowsForCheck.push({
            rowNumber,
            E: row.getCell(5).text?.trim() || '',
            F: row.getCell(6).text?.trim() || '',
            G: row.getCell(7).text?.trim() || ''
        });
    });

    const rowsToDelete = new Set();

    for (let j = 0; j < telikoRowsForCheck.length; j++) {
        const cur = telikoRowsForCheck[j];
        const next = telikoRowsForCheck[j + 1];

        if (!cur.F && !!cur.G && next && cur.E === next.E) {
            rowsToDelete.add(cur.rowNumber);
        }
    }

    if (rowsToDelete.size > 0) {
        // Διαβάζουμε όλες τις γραμμές του sheetTeliko
        const allTelikoRows = [];
        sheetTeliko.eachRow((row) => {
            const cells = [];
            for (let c = 1; c <= 7; c++) {
                cells.push(row.getCell(c).value);
            }
            allTelikoRows.push({ rowNumber: row.number, cells });
        });

        // Κρατάμε μόνο τις γραμμές που ΔΕΝ διαγράφονται
        const filteredRows = allTelikoRows.filter((r) => !rowsToDelete.has(r.rowNumber));

        // Καθαρίζουμε το sheetTeliko και ξαναγράφουμε
        sheetTeliko.spliceRows(1, sheetTeliko.rowCount);

        filteredRows.forEach((r, idx) => {
            const newRow = sheetTeliko.getRow(idx + 1);
            r.cells.forEach((val, colIdx) => {
                newRow.getCell(colIdx + 1).value = val;
            });
            newRow.commit();
        });
    }

    if (dependencies.persistWorkbook !== false) {
        await workbook.xlsx.writeFile(filePath);
    }

    // ============================================================
    // 4) Αποθήκευση στο ProdhlomenaOrariaModel
    // ============================================================
    return assertErganiImportApplied(await saveTelikoToProdhlomena(sheetTeliko, sessionYearInUse, authorizedScope, dependencies));
}

// ============================================================
// Βοηθητική: parse GR locale date "ηη/μμ/εεεε" → UTC midnight Date
// Δουλεύει και με "2/3/2026" και με "02/03/2026"
// ============================================================
function parseGRDate(value) {
    if (!value) return null;

    // Αν είναι ήδη JS Date object (από ExcelJS)
    if (value instanceof Date) {
        if (isNaN(value.getTime())) return null;
        // Το ExcelJS αποκωδικοποιεί τις ημερομηνίες Excel σε UTC.
        const day = value.getUTCDate();
        const month = value.getUTCMonth(); // 0-based
        const year = value.getUTCFullYear();
        return new Date(Date.UTC(year, month, day)); // UTC midnight
    }

    // Αν είναι string "ηη/μμ/εεεε" ή "η/μ/εεεε"
    if (typeof value === 'string') {
        const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
        if (!parts) return null;
        const day = Number(parts[1]);
        const month = Number(parts[2]) - 1;
        const year = Number(parts[3]);
        const date = new Date(Date.UTC(year, month, day));
        return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
            ? date : null;
    }

    // Αριθμός (Excel serial date)
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value <= 0) return null;
        // Excel serial → UTC midnight.
        const excelEpoch = new Date(Date.UTC(1899, 11, 30));
        const ms = value * 24 * 60 * 60 * 1000;
        const d = new Date(excelEpoch.getTime() + ms);
        if (isNaN(d.getTime())) return null;
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    }

    return null;
}

// ============================================================
function normalizeYpokatasthma(value) {
    if (value === null || value === undefined) return '';

    let s = String(value).trim();

    // Αν έρθει σαν "1.00" ή number από Excel
    if (/^\d+(\.0+)?$/.test(s)) {
        s = String(parseInt(s, 10));
    }

    return s.padStart(4, '0');
}

const { runErganiPrimaryDataWrite, primaryDataWriteError: workWriteError } = require('../../services/ergazomenoi/erganiPrimaryDataWriteService');
const { declaredPipelineState, cardsPipelineState, assertCardsReceivedForCalculation, completeCalculationPipeline } = require('../../services/ergazomenoi/erganiDataPipelineService');

function assertErganiImportApplied(result) {
    if (!result || !result.bulkOps?.length || result.diagnostics?.length ||
        result.matchedCount + (result.upsertedCount || 0) !== result.bulkOps.length) {
        throw workWriteError('EMPLOYEE_WORK_WRITE_NOT_APPLIED');
    }
    return result;
}

async function saveTelikoToProdhlomena(sheetTeliko, sessionYearInUse, authorizedScope, dependencies = {}) {
    const CHUNK_SIZE = 1000; // ops ανά bulkWrite

    // -------- 1) Διάβασε όλες τις γραμμές --------
    const rows = [];
    sheetTeliko.eachRow((row, rowNumber) => {
        rows.push({
            rowNumber,
            ypokatasthma: normalizeYpokatasthma(row.getCell(1).value ?? row.getCell(1).text),
            afm: row.getCell(2).text?.trim(),
            eponimo: row.getCell(3).text?.trim(),
            onoma: row.getCell(4).text?.trim(),
            hmeromhnia_raw: row.getCell(5).value,
            kathgoria: row.getCell(6).text?.trim(), // ΜΕ / ΑΝ / ΕΡΓ / ΤΗΛ
            apo_ora: row.getCell(7).text?.trim(),
            eos_ora: row.getCell(8).text?.trim()
        });
    });

    // -------- 2) Φόρτωσε εργαζόμενους ΜΙΑ φορά --------
    const uniqueAfms = [...new Set(rows.map((r) => r.afm).filter(Boolean))];
    const employeeModel = dependencies.ergazomenoiModel || ErgazomenoiModel;
    const prodhlomenaModel = dependencies.prodhlomenaModel || ProdhlomenaOrariaModel;
    const argiesModel = dependencies.argiesModel || ArgiesModel;
    const {
        AMBIGUOUS_SCOPE_CODE,
        OUTSIDE_SCOPE_CODE,
        assertEmployeeWriteScope,
        employeeIsEligibleForProdhlomenaOraria,
        loadScopedErganiEmployees
    } = require('../../services/ergazomenoi/erganiImportedEmployeeScopeService');
    const employeeResolution = await loadScopedErganiEmployees({
        employeeModel,
        afms: uniqueAfms,
        scope: authorizedScope
    });

    // -------- 3) Φόρτωσε ΟΛΕΣ τις Αργίες των (team, company_kod, etos) ΜΙΑ φορά --------
    const argiesOr = [{
        team: employeeResolution.scope.team,
        company_kod: employeeResolution.scope.company_kod,
        etos: String(sessionYearInUse)
    }];

    let argiesList = [];
    if (argiesOr.length > 0) {
        argiesList = await argiesModel.find({ $or: mongoose.trusted(argiesOr) }).lean();
    }

    // Map: "team|company_kod|<timestamp ημερομηνίας UTC>" -> perigrafh
    const argiesMap = {};
    argiesList.forEach((a) => {
        if (!a.hmeromhnia) return;
        // Κανονικοποίηση σε UTC midnight για ασφαλή σύγκριση
        const d = new Date(a.hmeromhnia);
        const key = `${a.team}|${a.company_kod}|${Date.UTC(
            d.getUTCFullYear(),
            d.getUTCMonth(),
            d.getUTCDate()
        )}`;
        argiesMap[key] = a.perigrafh || '';
    });

    // -------- 4) Προετοίμασε τα records --------
    const preparedRecords = [];
    const diagnostics = [];
    const employeeIdentities = new Map();
    let i = 0;

    while (i < rows.length) {
        const current = rows[i];

        if (!current.afm) {
            i++;
            continue;
        }

        const hmeromhnia = parseGRDate(current.hmeromhnia_raw);
        if (!hmeromhnia) {
            diagnostics.push({ code: 'ERGANI_IMPORT_INVALID_DATE', rowNumber: current.rowNumber });
            console.warn('[saveTelikoToProdhlomena] ERGANI_IMPORT_INVALID_DATE');
            i++;
            continue;
        }

        if (current.ypokatasthma !== employeeResolution.scope.ypokatasthma) {
            diagnostics.push({ code: OUTSIDE_SCOPE_CODE, afm: current.afm, rowNumber: current.rowNumber });
            i++;
            continue;
        }
        if (employeeResolution.ambiguousAfms.has(current.afm)) {
            diagnostics.push({ code: AMBIGUOUS_SCOPE_CODE, afm: current.afm, rowNumber: current.rowNumber });
            i++;
            continue;
        }
        const ergazomenos = employeeResolution.resolved.get(current.afm);
        if (!ergazomenos) {
            diagnostics.push({ code: OUTSIDE_SCOPE_CODE, afm: current.afm, rowNumber: current.rowNumber });
            i++;
            continue;
        }
        assertEmployeeWriteScope(ergazomenos, employeeResolution.scope);
        employeeIdentities.set(ergazomenos.kodikos, { employee_id: ergazomenos._id, employee_afm: ergazomenos.afm });
        if (!employeeIsEligibleForProdhlomenaOraria(ergazomenos)) {
            i++;
            continue;
        }

        // ✅ Αργία βάσει της τρέχουσας ημερομηνίας του Εργάνη_Τελικό
        const argiaKey = `${ergazomenos.team}|${ergazomenos.company_kod}|${hmeromhnia.getTime()}`;
        const argiaPerigrafh = argiesMap[argiaKey] || '';
        const isArgia = Object.prototype.hasOwnProperty.call(argiesMap, argiaKey);

        // ✅ ΡΕΠΟ; (στήλη F = "ΑΝ")
        let isRepo = current.kathgoria === 'ΑΝ';

        const record = {
            team: employeeResolution.scope.team,
            company_kod: employeeResolution.scope.company_kod,
            ypokatasthma: employeeResolution.scope.ypokatasthma,
            kodikos: ergazomenos.kodikos,
            hmeromhnia: hmeromhnia,
            ...buildDeclaredScheduleUpdate({
                kathgoria_ergasias: current.kathgoria,
                apo_ora_01: current.apo_ora,
                eos_ora_01: current.eos_ora,
                repo: isRepo,
                argia: isArgia,
                perigrafh_argias: argiaPerigrafh,
                ores_ergasias: diffHours(current.apo_ora, current.eos_ora)
            }, { sourceOnly: true })
        };

        // Συγχώνευση με τις 1-2 επόμενες γραμμές αν είναι ίδια ημ/νία & ΑΦΜ
        if (i + 1 < rows.length) {
            const next1 = rows[i + 1];
            const next1Date = parseGRDate(next1.hmeromhnia_raw);
            if (
                next1Date &&
                next1Date.getTime() === hmeromhnia.getTime() &&
                next1.afm === current.afm &&
                next1.ypokatasthma === current.ypokatasthma
            ) {
                record.apo_ora_02 = next1.apo_ora || '';
                record.eos_ora_02 = next1.eos_ora || '';
                record.ores_ergasias += diffHours(next1.apo_ora, next1.eos_ora); // ✅ 2ο ζεύγος
                if (next1.kathgoria === 'ΑΝ') record.repo = true;
                i++;

                if (i + 1 < rows.length) {
                    const next2 = rows[i + 1];
                    const next2Date = parseGRDate(next2.hmeromhnia_raw);
                    if (
                        next2Date &&
                        next2Date.getTime() === hmeromhnia.getTime() &&
                        next2.afm === current.afm &&
                        next2.ypokatasthma === current.ypokatasthma
                    ) {
                        record.apo_ora_03 = next2.apo_ora || '';
                        record.eos_ora_03 = next2.eos_ora || '';
                        record.ores_ergasias += diffHours(next2.apo_ora, next2.eos_ora); // ✅ 3ο ζεύγος
                        if (next2.kathgoria === 'ΑΝ') record.repo = true;
                        i++;
                    }
                }
            }
        }

        preparedRecords.push({
            filter: {
                team: record.team,
                company_kod: record.company_kod,
                ypokatasthma: record.ypokatasthma,
                kodikos: record.kodikos,
                hmeromhnia: record.hmeromhnia
            },
            record
        });

        i++;
    }

    // An unresolved identity must never leave a partially applied import.
    if (preparedRecords.length === 0 || diagnostics.length > 0) {
        console.log('[saveTelikoToProdhlomena] Δεν υπάρχουν εγγραφές προς αποθήκευση');
        return { bulkOps: [], diagnostics, matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    }

    const documents = preparedRecords.map(({ record }) => ({ ...record, ...employeeIdentities.get(record.kodikos) }));
    return runErganiPrimaryDataWrite({
        ...dependencies.workWriteDependencies, employeeModel, documents,
        work: async ({ session }) => {
            // Reread source rows after acquiring all Employee/period fences.
            const existingRows = await prodhlomenaModel.find({
                $or: mongoose.trusted(preparedRecords.map(({ filter }) => filter))
            }).session(session).lean();
            if (existingRows.some(row => row.is_locked === true)) throw workWriteError('EMPLOYEE_WORK_WRITE_NOT_APPLIED');
            const key = row => [row.team, row.company_kod, row.ypokatasthma, row.kodikos,
                new Date(row.hmeromhnia).toISOString()].join('|');
            const existing = new Map(existingRows.map(row => [key(row), row]));
            if (existing.size !== existingRows.length) throw workWriteError('EMPLOYEE_WORK_WRITE_NOT_APPLIED');
            const bulkOps = preparedRecords.map(({ filter, record }) => {
                const current = existing.get(key(record));
                const ergani_pipeline = declaredPipelineState(current, record);
                return { updateOne: current ? {
                    filter: { _id: current._id, ...filter, is_locked: mongoose.trusted({ $ne: true }) },
                    update: { $set: { ...record, ergani_pipeline } }, upsert: false
                } : { filter, update: { $setOnInsert: { ...record, ergani_pipeline } }, upsert: true } };
            });
            const totals = { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
            for (let offset = 0; offset < bulkOps.length; offset += CHUNK_SIZE) {
                const chunk = bulkOps.slice(offset, offset + CHUNK_SIZE);
                const result = await prodhlomenaModel.bulkWrite(chunk, { ordered: false, session });
                const expectedInserts = chunk.filter(operation => operation.updateOne.upsert).length;
                if ((result.matchedCount || 0) + (result.upsertedCount || 0) !== chunk.length ||
                    (result.upsertedCount || 0) !== expectedInserts) throw workWriteError('EMPLOYEE_WORK_WRITE_NOT_APPLIED');
                for (const field of Object.keys(totals)) totals[field] += result[field] || 0;
            }
            return { bulkOps, diagnostics, ...totals };
        }
    });
}

async function prepareKartesXlsx(xlsxBuffer, apoHmeromhnia) {
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsxBuffer);

    // 7) Μετονόμασε το τρέχον φύλλο σε Κάρτες_Αρχικό
    const sheetArxiko = workbook.worksheets[0];
    sheetArxiko.name = 'Κάρτες_Αρχικό';

    // 8) Δημιούργησε νέο φύλλο Κάρτες_Τελικό
    const sheetTeliko = workbook.addWorksheet('Κάρτες_Τελικό');

    // ============================================================
    // Βοηθητική: γράψε γραμμή στο Κάρτες_Τελικό
    // ============================================================
    let telikoRow = 1;

    // ============================================================
    // Αποφυγή duplicate γραμμών στο Κάρτες_Τελικό
    // Κόβει μόνο απολύτως ίδιες γραμμές.
    // Δεν κόβει διαφορετικά ζεύγη καρτών π.χ. 10:00-14:00 και 18:00-22:00.
    // ============================================================
    const writtenKartesRows = new Set();

    function writeTelikoKartes(colA, colB, colC, colD, colE, colF, colG, colH) {
        const dedupeKey = [
            String(colB || '').trim(), // ΑΦΜ
            String(colE || '').trim(), // Ημερομηνία
            String(colF || '').trim(), // Ώρα έναρξης κάρτας
            String(colG || '').trim() // Ώρα λήξης κάρτας
        ].join('|');

        if (writtenKartesRows.has(dedupeKey)) {
            return;
        }

        writtenKartesRows.add(dedupeKey);
        const row = sheetTeliko.getRow(telikoRow++);
        row.getCell(1).value = colA;
        row.getCell(2).value = colB;
        row.getCell(3).value = colC;
        row.getCell(4).value = colD;
        row.getCell(5).value = colE;
        row.getCell(6).value = colF ?? '';
        row.getCell(7).value = colG ?? '';
        row.getCell(8).value = colH ?? '';
        row.commit();
    }

    // ============================================================
    // Βοηθητική: σύγκριση ημερομηνιών (στήλη E) ως "dd/mm/yyyy"
    // ============================================================
    function sameDate(val1, val2) {
        if (!val1 || !val2) return false;
        return String(val1).trim() === String(val2).trim();
    }

    // ============================================================
    // Βοηθητική: "dd/mm/yyyy" → επόμενη ημέρα "dd/mm/yyyy"
    // ============================================================
    function nextDayStr(dateStr) {
        if (!dateStr) return null;
        const parts = dateStr.split('/');
        if (parts.length !== 3) return null;
        const d = new Date(
            Date.UTC(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10))
        );
        d.setUTCDate(d.getUTCDate() + 1);
        return (
            String(d.getUTCDate()).padStart(2, '0') +
            '/' +
            String(d.getUTCMonth() + 1).padStart(2, '0') +
            '/' +
            d.getUTCFullYear()
        );
    }

    // ============================================================
    // Βοηθητική: καθάρισε ώρα από '*' (πχ "00:30*" → "00:30")
    // Πάντα κρατάμε τους πρώτους 5 χαρακτήρες αν υπάρχουν.
    // ============================================================
    function cleanTime(t) {
        if (!t) return '';
        const s = String(t).trim();
        return s.length >= 5 ? s.substring(0, 5) : s;
    }

    // ============================================================
    // Βοηθητική: συνδύασε ημ/νία "dd/mm/yyyy" + ώρα "HH:MM" → JS Date (UTC)
    // Αν addOneDayIfSmall=true και ώρα < 12:00 → +1 ημέρα (overnight)
    // ============================================================
    function combineDateTime(dateStr, timeStr, addOneDayIfSmall = false) {
        if (!dateStr || !timeStr) return null;
        const dParts = dateStr.split('/');
        if (dParts.length !== 3) return null;
        const [hh, mm] = timeStr.split(':').map(Number);
        if (isNaN(hh) || isNaN(mm)) return null;

        const d = new Date(
            Date.UTC(
                parseInt(dParts[2], 10),
                parseInt(dParts[1], 10) - 1,
                parseInt(dParts[0], 10),
                hh,
                mm
            )
        );
        if (addOneDayIfSmall && hh < 12) {
            d.setUTCDate(d.getUTCDate() + 1);
        }
        return d;
    }

    // ============================================================
    // 9) Διάβασε γραμμές από Κάρτες_Αρχικό (από γραμμή 2)
    // ============================================================
    const arxikoRows = [];
    sheetArxiko.eachRow((row, rowNumber) => {
        if (rowNumber < 2) return;

        // ✅ Μορφοποίηση ημερομηνίας στήλης E ως "dd/mm/yyyy"
        const rawDate = row.getCell(5).value;
        let formattedDate = '';
        if (rawDate instanceof Date) {
            const d = String(rawDate.getUTCDate()).padStart(2, '0');
            const m = String(rawDate.getUTCMonth() + 1).padStart(2, '0');
            const y = rawDate.getUTCFullYear();
            formattedDate = `${d}/${m}/${y}`;
        } else if (typeof rawDate === 'string') {
            formattedDate = rawDate.trim();
        } else if (typeof rawDate === 'number') {
            const excelEpoch = new Date(Date.UTC(1899, 11, 30));
            const d = new Date(excelEpoch.getTime() + rawDate * 24 * 60 * 60 * 1000);
            formattedDate =
                String(d.getUTCDate()).padStart(2, '0') +
                '/' +
                String(d.getUTCMonth() + 1).padStart(2, '0') +
                '/' +
                d.getUTCFullYear();
        }

        arxikoRows.push({
            A: row.getCell(1).value,
            B: row.getCell(2).text?.trim() || '', // AFM ως string
            C: row.getCell(3).value,
            D: row.getCell(4).value,
            E: formattedDate, // "dd/mm/yyyy"
            F: row.getCell(6).text?.trim() || '',
            G: row.getCell(7).text?.trim() || ''
        });
    });

    // ✅ Ταξινόμηση κατά B (AFM) και E (ημερομηνία)
    arxikoRows.sort((a, b) => {
        if (a.B < b.B) return -1;
        if (a.B > b.B) return 1;

        const toDate = (str) => {
            if (!str) return new Date(0);
            const parts = str.split('/');
            if (parts.length !== 3) return new Date(0);
            return new Date(
                Date.UTC(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10))
            );
        };

        return toDate(a.E) - toDate(b.E);
    });

    // ✅ Καθάρισε όλες τις γραμμές από γραμμή 2 και κάτω στο Αρχικό
    const lastRow = sheetArxiko.lastRow?.number ?? 1;
    for (let r = 2; r <= lastRow; r++) {
        const row = sheetArxiko.getRow(r);
        row.values = [];
        row.commit();
    }

    // ✅ Γράψε τις ταξινομημένες γραμμές πίσω στο Κάρτες_Αρχικό
    arxikoRows.forEach((r, idx) => {
        const row = sheetArxiko.getRow(idx + 2);
        row.getCell(1).value = r.A;
        row.getCell(2).value = r.B;
        row.getCell(3).value = r.C;
        row.getCell(4).value = r.D;
        row.getCell(5).value = r.E;
        row.getCell(6).value = r.F;
        row.getCell(7).value = r.G;
        row.commit();
    });

    // ============================================================
    // Εξαγωγή μήνα/έτους φίλτρου από apoHmeromhnia "dd/mm/yyyy"
    // ============================================================
    const [_apoDay, _apoMonth, _apoYear] = apoHmeromhnia.split('/').map(Number);

    // ============================================================
    // ✅ PHASE 1: Merge overnight shifts σε ΟΛΕΣ τις γραμμές
    // (current: F✅ G❌  +  next: ίδιος ΑΦΜ, ημ/νία = next day, F❌ G✅)
    // ============================================================
    const merged = [];
    let i = 0;

    while (i < arxikoRows.length) {
        const cur = arxikoRows[i];
        const next = arxikoRows[i + 1];

        const curF = cleanTime(cur.F);
        const curG = cleanTime(cur.G);

        // F ✅ G ❌ → ψάξε επόμενη για overnight closing
        if (curF && !curG && next) {
            const nextF = cleanTime(next.F);
            const nextG = cleanTime(next.G);
            const sameAfm = cur.B === next.B;

            const curDate = parseGRDate(cur.E);
            const nextDate = parseGRDate(next.E);
            const isNextDay =
                curDate &&
                nextDate &&
                nextDate.getTime() === curDate.getTime() + 24 * 60 * 60 * 1000;

            if (sameAfm && isNextDay && !nextF && nextG) {
                // ✅ MERGE: cur.F + next.G (καθαρισμένο από *)
                merged.push({
                    A: cur.A,
                    B: cur.B,
                    C: cur.C,
                    D: cur.D,
                    E: cur.E,
                    F: curF,
                    G: nextG
                });
                i += 2; // skip next
                continue;
            }
        }

        // Default → πέρασε αυτούσια (καθαρίζοντας ώρες από '*')
        merged.push({
            A: cur.A,
            B: cur.B,
            C: cur.C,
            D: cur.D,
            E: cur.E,
            F: curF,
            G: curG
        });
        i++;
    }

    // ============================================================
    // ✅ PHASE 2: Φίλτρο μήνα/έτους και γράψιμο στο sheetTeliko
    // ============================================================
    merged.forEach((row) => {
        const parts = row.E ? row.E.split('/') : null;
        const m = parts ? parseInt(parts[1], 10) : null;
        const y = parts ? parseInt(parts[2], 10) : null;

        if (m === _apoMonth && y === _apoYear) {
            writeTelikoKartes(row.A, row.B, row.C, row.D, row.E, row.F, row.G, '');
        }
    });

    // ============================================================
    // ✅ Έλεγχος και διαγραφή γραμμών από Κάρτες_Τελικό:
    // F κενό, G έχει τιμή, ίδια ημερομηνία με επόμενη γραμμή
    // (πιάνει ορφανές αποχωρήσεις πχ 6/3 με μόνο G)
    // ============================================================
    const telikoRowsForCheck = [];
    sheetTeliko.eachRow((row, rowNumber) => {
        telikoRowsForCheck.push({
            rowNumber,
            E: row.getCell(5).text?.trim() || '',
            F: row.getCell(6).text?.trim() || '',
            G: row.getCell(7).text?.trim() || ''
        });
    });

    const rowsToDelete = new Set();

    for (let j = 0; j < telikoRowsForCheck.length; j++) {
        const cur = telikoRowsForCheck[j];
        const next = telikoRowsForCheck[j + 1];

        if (
            !cur.F &&
            !!cur.G &&
            next &&
            parseGRDate(cur.E)?.getTime() === parseGRDate(next.E)?.getTime()
        ) {
            rowsToDelete.add(cur.rowNumber);
        }
    }

    if (rowsToDelete.size > 0) {
        const allTelikoRows = [];
        sheetTeliko.eachRow((row) => {
            const cells = [];
            for (let c = 1; c <= 8; c++) {
                cells.push(row.getCell(c).value);
            }
            allTelikoRows.push({ rowNumber: row.number, cells });
        });

        const filteredRows = allTelikoRows.filter((r) => !rowsToDelete.has(r.rowNumber));

        sheetTeliko.spliceRows(1, sheetTeliko.rowCount);

        filteredRows.forEach((r, idx) => {
            const newRow = sheetTeliko.getRow(idx + 1);
            r.cells.forEach((val, colIdx) => {
                newRow.getCell(colIdx + 1).value = val;
            });
            newRow.commit();
        });
    }

    // ============================================================
    // ✅ Υπολογισμός στήλης H (κανόνας 11ώρου ημερήσιας ανάπαυσης)
    // H='Ok'     αν: (F πρώτης γραμμής επόμενης ημ/νίας ίδιου ΑΦΜ)
    //                - (G τελευταίας γραμμής τρέχουσας ημ/νίας) >= 11h
    // H='Not Ok' αν διαφορά < 11h
    // H=''       αν δεν είναι η τελευταία γραμμή της ημέρας ή δεν υπάρχει επόμενη
    // ============================================================
    const telikoAll = [];
    sheetTeliko.eachRow((row, rowNumber) => {
        telikoAll.push({
            rowNumber,
            afm: row.getCell(2).text?.trim() || '',
            E: row.getCell(5).text?.trim() || '',
            F: cleanTime(row.getCell(6).text || ''),
            G: cleanTime(row.getCell(7).text || '')
        });
    });

    const hValues = new Array(telikoAll.length).fill('');

    for (let n = 0; n < telikoAll.length; n++) {
        const cur = telikoAll[n];
        const next = telikoAll[n + 1];

        const isLastOfDate = !next || next.afm !== cur.afm || !sameDate(cur.E, next.E);

        // ✅ Μόνο η τελευταία γραμμή κάθε ημ/νίας παίρνει τιμή
        if (!isLastOfDate) continue;

        // Βρες την επόμενη γραμμή ίδιου ΑΦΜ με διαφορετική ημερομηνία
        let nextRow = null;
        for (let k = n + 1; k < telikoAll.length; k++) {
            if (telikoAll[k].afm === cur.afm && !sameDate(telikoAll[k].E, cur.E)) {
                nextRow = telikoAll[k];
                break;
            }
        }

        // Αν δεν υπάρχει επόμενη ημερομηνία ή λείπει G/F → δεν μπορούμε να κρίνουμε
        if (!nextRow || !cur.G || !nextRow.F) continue;

        // Υπολογισμός: G (τέλος εργασίας) — αν G < F της ίδιας γραμμής → overnight
        const curHasOvernight = cur.F && cur.G && cleanTime(cur.G) < cleanTime(cur.F);
        const endDateTime = combineDateTime(cur.E, cur.G, curHasOvernight);
        const startDateTime = combineDateTime(nextRow.E, nextRow.F, false);

        if (!endDateTime || !startDateTime) continue;

        const diffH = (startDateTime.getTime() - endDateTime.getTime()) / (1000 * 60 * 60);

        // ✅ Ok ή Not Ok ανάλογα με το αν τηρείται το 11ώρο
        hValues[n] = diffH >= 11 ? 'Ok' : 'Not Ok';
    }

    // Γράψε τις τιμές H πίσω στο sheet
    for (let n = 0; n < telikoAll.length; n++) {
        if (hValues[n]) {
            const row = sheetTeliko.getRow(telikoAll[n].rowNumber);
            row.getCell(8).value = hValues[n];
            row.commit();
        }
    }

    // ============================================================
    // ✅ ΤΩΡΑ γράψε το αρχείο (με τη στήλη H συμπληρωμένη)
    // ============================================================

    // ============================================================
    // FINAL SAFETY DEDUPE στο Κάρτες_Τελικό
    // Διαγραφή duplicate γραμμών bottom-up
    // Βάση: ΑΦΜ + Ημερομηνία + Από + Έως
    // ============================================================
    const finalSeen = new Set();
    const finalRowsToDelete = [];

    sheetTeliko.eachRow((row, rowNumber) => {
        const key = [
            String(row.getCell(2).text || row.getCell(2).value || '').trim(),
            String(row.getCell(5).text || row.getCell(5).value || '').trim(),
            String(row.getCell(6).text || row.getCell(6).value || '').trim(),
            String(row.getCell(7).text || row.getCell(7).value || '').trim()
        ].join('|');

        if (finalSeen.has(key)) {
            finalRowsToDelete.push({ rowNumber, key });
            return;
        }

        finalSeen.add(key);
    });

    finalRowsToDelete
        .sort((a, b) => b.rowNumber - a.rowNumber)
        .forEach(({ rowNumber, key }) => {
            sheetTeliko.spliceRows(rowNumber, 1);
        });

    const processedBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const persistencePayload = buildKartesPersistencePayload(sheetTeliko);
    return { processedBuffer, persistencePayload };
}

async function validateKartesXlsxBuffer(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw createErganhScheduleError(ERGANH_CARDS_CODES.downloadInvalid);
    }

    try {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer);
        if (workbook.worksheets.length === 0) {
            throw new Error('missing worksheet');
        }
    } catch (_error) {
        throw createErganhScheduleError(ERGANH_CARDS_CODES.downloadInvalid);
    }

    return buffer;
}

async function downloadPrepareStoreAndPersistCards(options, dependencies = {}) {
    const download = dependencies.download || downloadKartesXlsxToBuffer;
    const validate = dependencies.validate || validateKartesXlsxBuffer;
    const prepare = dependencies.prepare || prepareKartesXlsx;
    const store = dependencies.store;
    const persist = dependencies.persist || saveKartesPayloadToMongo;

    let sourceBuffer;
    try {
        sourceBuffer = await download(
            options.username,
            options.password,
            options.selectedPararthma,
            options.apoHmeromhnia,
            options.eosHmeromhnia
        );
        await validate(sourceBuffer);
    } catch (error) {
        if (String(error?.code || '').startsWith('ERGANI_CARDS_')) throw error;
        throw createErganhScheduleError('ERGANI_CARDS_DOWNLOAD_FAILED');
    }

    let prepared;
    try {
        prepared = await prepare(sourceBuffer, options.apoHmeromhnia);
        await validate(prepared.processedBuffer);
    } catch (_error) {
        throw createErganhScheduleError(ERGANH_CARDS_CODES.processingFailed);
    }

    try {
        await store(prepared.processedBuffer, options.s3Key);
    } catch (_error) {
        throw createErganhScheduleError(ERGANH_CARDS_CODES.uploadFailed);
    }

    try {
        assertErganiImportApplied(await persist(prepared.persistencePayload, {
            authorizedScope: options.authorizedScope,
            importRange: { startDate: parseGRDate(options.apoHmeromhnia), endDate: parseGRDate(options.eosHmeromhnia) }
        }));
    } catch (error) {
        throw createErganhScheduleError(error?.code === 'EMPLOYEE_WORK_WRITE_COMMIT_UNCONFIRMED'
            ? ERGANH_CARDS_CODES.databaseUnconfirmed : ERGANH_CARDS_CODES.databaseFailed);
    }

    return prepared.processedBuffer;
}

// ============================================================
// saveKartesTelikoToMongo  →  ενημερώνει ProdhlomenaOrariaModel
// (ΟΧΙ OrariaFromCardsModel)
//
// Λογική:
//  - Group card rows κατά (afm, hmeromhnia)
//  - Για κάθε group, βρίσκει το ΥΠΑΡΧΟΝ έγγραφο ProdhlomenaOraria
//    (team, company_kod, kodikos, hmeromhnia)
//  - Ενημερώνει ΜΟΝΟ τα πεδία:
//       cards_apo_ora_01..03 / cards_eos_ora_01..03
//       cards_ores_ergasias  (άθροισμα ωρών όλων των ζευγών της κάρτας)
//       check_ergasia        (true αν H τελευταίας γραμμής = 'Not Ok', αλλιώς false)
//  - Δεν δημιουργεί νέα έγγραφα (upsert: false)
// ============================================================
function buildKartesPersistencePayload(sheetTeliko) {
    // -------- 1) Διάβασε όλες τις γραμμές του sheet --------
    const rows = [];
    sheetTeliko.eachRow((row, rowNumber) => {
        rows.push({
            rowNumber,
            ypokatasthma: normalizeYpokatasthma(row.getCell(1).value ?? row.getCell(1).text),
            afm: row.getCell(2).text?.trim(),
            eponimo: row.getCell(3).text?.trim(),
            onoma: row.getCell(4).text?.trim(),
            hmeromhnia_raw: row.getCell(5).value,
            apo_ora: row.getCell(6).text?.trim(),
            eos_ora: row.getCell(7).text?.trim(),
            h_check: row.getCell(8).text?.trim() || '' // 'Ok' / 'Not Ok' / ''
        });
    });

    return rows;
}

async function saveKartesPayloadToMongo(rows, dependencies = {}) {
    const employeeModel = dependencies.ergazomenoiModel || ErgazomenoiModel;
    const prodhlomenaModel = dependencies.prodhlomenaModel || ProdhlomenaOrariaModel;
    const { loadScopedErganiEmployees, assertEmployeeWriteScope, employeeIsEligibleForProdhlomenaOraria,
        OUTSIDE_SCOPE_CODE, AMBIGUOUS_SCOPE_CODE } = require('../../services/ergazomenoi/erganiImportedEmployeeScopeService');
    const diagnostics = [], groups = new Map();
    for (const row of rows) {
        if (!row.afm) continue;
        const hmeromhnia = parseGRDate(row.hmeromhnia_raw);
        if (!hmeromhnia) { diagnostics.push({ code: 'ERGANI_IMPORT_INVALID_DATE' }); continue; }
        const key = [row.afm, row.ypokatasthma, hmeromhnia.toISOString()].join('|');
        if (!groups.has(key)) groups.set(key, { ...row, hmeromhnia, pairs: [], lastH: '' });
        const group = groups.get(key);
        group.pairs.push({ apo: row.apo_ora || '', eos: row.eos_ora || '', h_check: row.h_check });
        group.lastH = row.h_check || group.lastH;
        if (group.pairs.length > 3) diagnostics.push({ code: 'ERGANI_IMPORT_TOO_MANY_CARD_PAIRS' });
    }
    const resolution = await loadScopedErganiEmployees({ employeeModel,
        afms: [...groups.values()].map(group => group.afm), scope: dependencies.authorizedScope });
    const key = row => [row.team, row.company_kod, row.ypokatasthma, row.kodikos,
        new Date(row.hmeromhnia).toISOString()].join('|');
    const employees = new Map([...resolution.resolved.values()].map(employee => [employee.kodikos, employee]));
    const intents = new Map();
    for (const group of groups.values()) {
        if (group.ypokatasthma !== resolution.scope.ypokatasthma || !resolution.resolved.has(group.afm)) {
            diagnostics.push({ code: resolution.ambiguousAfms.has(group.afm) ? AMBIGUOUS_SCOPE_CODE : OUTSIDE_SCOPE_CODE });
            continue;
        }
        const employee = resolution.resolved.get(group.afm);
        assertEmployeeWriteScope(employee, resolution.scope);
        if (!employeeIsEligibleForProdhlomenaOraria(employee)) continue;
        const filter = { ...resolution.scope, kodikos: employee.kodikos, hmeromhnia: group.hmeromhnia };
        intents.set(key(filter), { filter, cards: buildDigitalCardsUpdateFromPairs(group.pairs, group.lastH, diffHours) });
    }
    // A complete period download also confirms days without card punches.
    // Keep their primary evidence; only their pending-stage metadata changes.
    const range = dependencies.importRange;
    if (range?.startDate && range?.endDate) {
        const coverage = await prodhlomenaModel.find({ ...resolution.scope,
            hmeromhnia: mongoose.trusted({ $gte: range.startDate, $lte: range.endDate }) })
            .select('_id team company_kod ypokatasthma kodikos hmeromhnia').lean();
        const missingCodes = [...new Set(coverage.map(row => row.kodikos))].filter(code => !employees.has(code));
        if (missingCodes.length) {
            const additional = await employeeModel.find(finalizedEmployeeFilter({ ...resolution.scope,
                kodikos: mongoose.trusted({ $in: missingCodes }) })).lean();
            const seen = new Set();
            for (const employee of additional) {
                assertEmployeeWriteScope(employee, resolution.scope);
                if (seen.has(employee.kodikos)) diagnostics.push({ code: AMBIGUOUS_SCOPE_CODE });
                seen.add(employee.kodikos); employees.set(employee.kodikos, employee);
            }
        }
        for (const row of coverage) {
            const employee = employees.get(row.kodikos);
            if (!employee) { diagnostics.push({ code: OUTSIDE_SCOPE_CODE }); continue; }
            if (!employeeIsEligibleForProdhlomenaOraria(employee)) continue;
            if (!intents.has(key(row))) intents.set(key(row), { filter: { ...resolution.scope,
                kodikos: row.kodikos, hmeromhnia: row.hmeromhnia }, cards: null });
        }
    }
    if (diagnostics.length || !intents.size) return { bulkOps: [], diagnostics, matchedCount: 0, modifiedCount: 0 };
    const documents = [...intents.values()].map(({ filter }) => {
        const employee = employees.get(filter.kodikos);
        return { ...filter, employee_id: employee._id, employee_afm: employee.afm };
    });
    return runErganiPrimaryDataWrite({ ...dependencies.workWriteDependencies, employeeModel, documents,
        work: async ({ session }) => {
            const currentRows = await prodhlomenaModel.find({
                $or: mongoose.trusted([...intents.values()].map(item => item.filter))
            }).session(session).lean();
            const current = new Map(currentRows.map(row => [key(row), row]));
            if (current.size !== currentRows.length || current.size !== intents.size || currentRows.some(row => row.is_locked)) {
                throw workWriteError('EMPLOYEE_WORK_WRITE_NOT_APPLIED');
            }
            const bulkOps = [...intents].map(([identity, { filter, cards }]) => {
                const row = current.get(identity);
                return { updateOne: { filter: { _id: row._id, ...filter, is_locked: mongoose.trusted({ $ne: true }) },
                    update: { $set: { ...(cards || {}), ergani_pipeline: cardsPipelineState(row, cards || row) } }, upsert: false } };
            });
            const written = await prodhlomenaModel.bulkWrite(bulkOps, { ordered: false, session });
            if (written.matchedCount !== bulkOps.length) throw workWriteError('EMPLOYEE_WORK_WRITE_NOT_APPLIED');
            return { bulkOps, diagnostics, matchedCount: written.matchedCount, modifiedCount: written.modifiedCount || 0 };
        }
    });
}

async function downloadKartesXlsxToBuffer(
    username,
    password,
    pararthma,
    apoHmeromhnia,
    eosHmeromhnia,
    dependencies = {}
) {
    const launchBrowser = dependencies.launchBrowser || ((options) => chromium.launch(options));
    const diagnosticLogger = dependencies.logger || console;
    const browser = await launchBrowser({
        headless: true,
        args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage']
    });

    let context;
    let page;
    try {
        context = await browser.newContext({ acceptDownloads: true });
        page = await context.newPage();
        // ============================================================
        // 1) LOGIN
        // ============================================================
        await runErganhCardsCriticalStep(page, 'login-page', async () => {
            await page.goto('https://eservices.yeka.gr/login.aspx?ReturnUrl=%2f', {
                waitUntil: 'domcontentloaded',
                timeout: 25000
            });
            await page.fill(ERGANH_CARDS_SELECTORS.loginForm, username);
            await page.fill(
                '#ctl00_ctl00_ContentHolder_ContentHolder_SiteLogin_Password',
                password
            );
        }, diagnosticLogger);

        await runErganhCardsCriticalStep(page, 'login-submit', () =>
            Promise.all([
                page.waitForSelector(
                    'a.menu-dropdown:has(span.menu-text:text-is("ΧΡΟΝΟΣ ΕΡΓΑΣΙΑΣ"))',
                    { state: 'visible', timeout: 25000 }
                ),
                page.click('#ctl00_ctl00_ContentHolder_ContentHolder_SiteLogin_Login')
            ]), diagnosticLogger);

        await page.waitForTimeout(400);

        // ============================================================
        // 2) ΜΕΝΟΥ: ΧΡΟΝΟΣ ΕΡΓΑΣΙΑΣ → Κάρτα Εργασίας → Ημερολόγιο
        // ============================================================
        await runErganhCardsCriticalStep(page, 'work-time-menu', () =>
            page.click('a.menu-dropdown:has(span.menu-text:text-is("ΧΡΟΝΟΣ ΕΡΓΑΣΙΑΣ"))'),
        diagnosticLogger);
        await page.waitForTimeout(300);

        await runErganhCardsCriticalStep(page, 'work-card-menu', () =>
            page.click('a.menu-dropdown:has(span.menu-text:text-is("Κάρτα Εργασίας"))'),
        diagnosticLogger);
        await page.waitForTimeout(300);

        await runErganhCardsCriticalStep(page, 'search-navigation', () =>
            Promise.all([
                page.waitForSelector(ERGANH_CARDS_SELECTORS.searchForm, {
                    state: 'visible',
                    timeout: 25000
                }),
                page.click('a[href="/WTO/Workcard/DailyWorkTimesSearch.aspx"]')
            ]), diagnosticLogger);

        await page.waitForTimeout(400);

        // ============================================================
        // 3) ΠΑΡΑΡΤΗΜΑ
        // ============================================================
        if (pararthma !== null && pararthma !== undefined && pararthma !== '') {
            await selectErganhCardsBranch(page, pararthma, diagnosticLogger);
            await page.waitForTimeout(200);
        }

        // ============================================================
        // 4) Ημερομηνίες αναζήτησης όπως επιλέχθηκαν από τον χρήστη
        // ============================================================
        const fromDateFormatted = apoHmeromhnia.replace(/\//g, '');
        const toDateFormatted = eosHmeromhnia.replace(/\//g, '');

        await page.click(
            '#igtxtctl00_ctl00_ContentHolder_ContentHolder_DailyWorkTimesSearchControl_DateFromEdit'
        );
        await page.keyboard.type(fromDateFormatted);
        await page.waitForTimeout(200);

        await page.click(
            '#igtxtctl00_ctl00_ContentHolder_ContentHolder_DailyWorkTimesSearchControl_DateToEdit'
        );
        await page.keyboard.type(toDateFormatted);
        await page.waitForTimeout(200);

        await Promise.all([
            page.waitForLoadState('domcontentloaded', { timeout: 25000 }),
            page.click(
                '#ctl00_ctl00_ContentHolder_ContentHolder_DailyWorkTimesSearchControl_SearchControlSearchButton'
            )
        ]);

        // ============================================================
        // 5) ΕΞΑΓΩΓΗ EXCEL μέσω intercept
        // ============================================================
        try {
            await page.waitForSelector('img.ExcelExport', {
                state: 'visible',
                timeout: 20000
            });
        } catch (e) {
            const err = new Error('ERGANH_TIMEOUT: Δεν φόρτωσε εγκαίρως το κουμπί εξαγωγής Excel.');
            err.name = 'TimeoutError';
            throw err;
        }

        await context.unroute('**/*');

        let excelBuffer = null;

        await context.route('**/DailyWorkTimesSearch.aspx', async (route, request) => {
            if (request.method() === 'POST') {
                const response = await route.fetch();
                const contentType = response.headers()['content-type'] || '';
                const body = await response.body();

                if (
                    contentType.includes('application/vnd') ||
                    contentType.includes('application/octet-stream') ||
                    contentType.includes('excel')
                ) {
                    excelBuffer = body;
                }

                await route.fulfill({ response });
            } else {
                await route.continue();
            }
        });

        await page.evaluate(() => {
            __doPostBack(
                'ctl00$ctl00$ContentHolder$ContentHolder$DailyWorkTimesSearchControl$DailyWorkTimesGridControl$Grid$Grid',
                'ExcelExport$1'
            );
        });

        const startTime = Date.now();
        while (!excelBuffer && Date.now() - startTime < 30000) {
            await page.waitForTimeout(500);
        }

        if (!excelBuffer) {
            throw new Error('[KARTES] Δεν ήρθε Excel response μέσα σε 30 δευτερόλεπτα');
        }

        return excelBuffer;
    } catch (error) {
        if (String(error?.code || '').startsWith('ERGANI_CARDS_')) throw error;
        const state = await getErganhScheduleState(page, ERGANH_CARDS_SELECTORS);
        logErganhCardsDiagnostic(diagnosticLogger, {
            ...state,
            stage: 'download',
            errorCode: ERGANH_CARDS_CODES.downloadFailed
        });
        throw createErganhScheduleError(ERGANH_CARDS_CODES.downloadFailed);
    } finally {
        await browser.close();
    }
}

Object.defineProperty(erganhController, '__orphanDailyCalculationTestHooks', {
    value: Object.freeze({
        buildApprovedOrphanDailyDerivedUpdate,
        buildApprovedOrphanDerivedPreview,
        buildStaleOrphanResolutionWriteSet,
        buildStaleZeroLengthResolutionWriteSet,
        getPayrollCalculationIntervals,
        AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS,
        approvedLeaveCalculationRow,
        runFrozenAuthoritativeEmploymentWeek,
        getPayrollDailyWorkMinutes,
        calculateAdditionalAndOverworkForDay,
        ORPHAN_DERIVED_PREVIEW_FIELDS,
        ORPHAN_WEEKLY_DEPENDENT_FIELDS
    }),
    enumerable: false
});

Object.defineProperty(erganhController, '__orphanResolutionBoundaryTestHooks', {
    value: Object.freeze({
        async withOverrides(overrides, work) {
            if (orphanResolutionBoundaryTestOverrides) {
                throw new Error('Orphan resolution boundary test overrides are already active.');
            }
            orphanResolutionBoundaryTestOverrides = Object.freeze({ ...overrides });
            try {
                return await work();
            } finally {
                orphanResolutionBoundaryTestOverrides = null;
            }
        }
    }),
    enumerable: false
});

Object.defineProperty(erganhController, '__scheduleDownloadTestHooks', {
    value: Object.freeze({
        downloadOrariaToBuffer,
        getErganhScheduleState,
        logErganhScheduleDiagnostic,
        normalizeErganhBranchCode,
        normalizeErganhOptionText,
        optionTextContainsExactBranchCode,
        resolveErganhBranchOption,
        runErganhScheduleCriticalStep,
        processOrariaXlsx,
        saveTelikoToProdhlomena,
        assertErganiImportApplied,
        sanitizeErganhPathname,
        selectErganhScheduleBranch,
        selectors: ERGANH_SCHEDULE_SELECTORS
    }),
    enumerable: false
});

Object.defineProperty(erganhController, '__cardsDownloadTestHooks', {
    value: Object.freeze({
        buildKartesPersistencePayload,
        downloadKartesXlsxToBuffer,
        downloadPrepareStoreAndPersistCards,
        getErganhScheduleState,
        logErganhCardsDiagnostic,
        prepareKartesXlsx,
        saveKartesPayloadToMongo,
        selectErganhCardsBranch,
        validateKartesXlsxBuffer,
        codes: ERGANH_CARDS_CODES,
        selectors: ERGANH_CARDS_SELECTORS
    }),
    enumerable: false
});

Object.defineProperty(erganhController, '__employmentReviewReportTestHooks', {
    value: Object.freeze({ buildEmploymentReviewReportForRequest }),
    enumerable: false
});

Object.defineProperty(erganhController, '__weeklyHrStage2BulkStreamTestHooks', {
    value: Object.freeze({ createWeeklyHrStage2BulkResponseStream }),
    enumerable: false
});

Object.defineProperty(erganhController, '__stage3DailyEmploymentProfileTestHooks', {
    value: Object.freeze({
        prepareWeeklyHrStage2LifecycleRow,
        weeklyHrStage2LifecycleProfileFromRow,
        resolveWeeklyHrSearchDailyProfile,
        prepareWeeklyHrStage3LifecycleInputs
    }),
    enumerable: false
});

Object.defineProperty(erganhController, '__weeklyRepoDeviationWriteTestHooks', {
    value: Object.freeze({ replaceWeeklyRepoDeviations }),
    enumerable: false
});

Object.defineProperty(erganhController, '__automaticRepoTransferTestHooks', {
    value: Object.freeze({ automaticRepoTransferCallbacks }), enumerable: false
});

Object.defineProperty(erganhController, '__bulkSafePairTransferTestHooks', {
    value: Object.freeze({ completeBulkSafePairTransfer }), enumerable: false
});

Object.defineProperty(erganhController, '__periodFinalizationTestHooks', {
    value: Object.freeze({ loadEmploymentPeriodFrozenSnapshotInput }), enumerable: false
});

module.exports = erganhController;
