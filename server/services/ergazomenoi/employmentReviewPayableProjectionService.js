'use strict';

const LifecycleAudit = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { loadEmploymentTimeEvidence } = require('./employmentTimeEvidenceReadService');
const { isProtectedEmploymentTimeRow, historicalTerms } = require('./employmentCalculationEvidenceService');
const { isUnresolvedSixthDayExcess, projectSixthDayOvertime, isLegacySeventhDayOvertime, projectSeventhDayWork } =
    require('./employmentTimeCalculationService');
const { diagnoseEmploymentTimePayableEvidence } = require('./employmentTimePayableEvidence');
const { loadConfiguredManifest } = require('./employmentHistoricalV2BoundedReassessment');
const { ProdhlomenaOrariaAuditModel } = require('../../models/ergazomenoi');
const { hasPotentialFlexibleArrival, changesScheduleStructure, resolveFlexibleAccounting, loadManualAccountingRowIds } =
    require('./employmentFlexibleAccountingService');
const { resolveCardPairVerification } = require('./apasxoliseisCardPairResolverService');
const Policy = require('./correctiveHistoricalPolicyService');
const Projection = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const Numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');

const date = row => dateKeyUtc(row.hmeromhnia);
const id = row => String(row._id);
const actualMatches = result => result?.intervals && result.result.coverage === 'CERTIFIED' &&
    result.actual !== null && Projection.sum(result.intervals.map(span => span.seconds)) === result.actual;
const sixthExcess = row => row.employment_time_result?.intervals?.filter(isUnresolvedSixthDayExcess) ?? [];
const seventhLegacy = row => row.employment_time_result?.intervals?.filter(isLegacySeventhDayOvertime) ?? [];
const pendingClassifications = row => [...sixthExcess(row), ...seventhLegacy(row)];

function searchDayClassification(row, batch, asOf) {
    const stored = row.employment_time_result;
    if (!stored || stored.timeSettlementReceipt) return null;
    const sixth = sixthExcess(row), seventh = seventhLegacy(row);
    const affected = [...sixth, ...seventh];
    if (!affected.length) return null;
    const terms = new Map(affected.map(part => [part.workDate,
        historicalTerms(batch.contextualByDate.get(part.workDate)?.profile)]));
    const resultDate = date(row);
    // When a shift crosses midnight, daily or annual limits need additional
    // evidence. Preserve the known time and leave the legal outcome open.
    const overtimeEvidence = { ...(affected.every(part => part.workDate === resultDate) ? batch.overtime : null), asOf };
    const elapsed = new Map();
    for (const part of seventh.filter(item => item.workDate !== resultDate)) {
        const earlier = Projection.read(batch.contextualByDate.get(part.workDate)?.row);
        if (!actualMatches(earlier) || earlier.result.date !== part.workDate) continue;
        const previous = earlier.intervals.filter(span => span.workDate === part.workDate);
        if (previous.length && previous.every(span => span.dayRole === 'SEVENTH'))
            elapsed.set(part.workDate, Projection.sum(previous.map(span => span.seconds)));
    }
    const correctedSixth = projectSixthDayOvertime(stored, terms);
    const openSeventhTerms = new Map(seventh.filter(part => batch.contextualByDate.get(part.workDate)?.source?.kind === 'OPEN')
        .map(part => [part.workDate, terms.get(part.workDate)]));
    return projectSeventhDayWork(correctedSixth || stored, openSeventhTerms, elapsed, overtimeEvidence) || correctedSixth;
}

function verifiedActualSeconds(row) {
    const result = Projection.read(row);
    if (result) return actualMatches(result) ? result.actual : null;
    const hours = Numbers.numberOrNull(row.ores_pragmatikhs_ergasias_apologistika);
    if (hours === null || hours < 0 || row.ergani_pipeline?.cards_pending !== false ||
        row.ergani_pipeline?.calculation_pending !== false) return null;
    const cards = resolveCardPairVerification(row);
    if (cards.hasUnresolvedCardEvidence || (!cards.hasCompleteCardEvidence && !(hours === 0 && row.repo_apologistika))) return null;
    return Math.round(hours * 60) * 60;
}

function missingPayable(row) {
    const result = Projection.read(row);
    return result ? result.payable === null : Numbers.dailyNumber(row, 'ores_ergasias_apologistika') === null;
}

function capturedHistoricalPayable(row, shown, actualSeconds) {
    const captured = row.compensation_breakdown_apologistika?.payable;
    if (captured?.policyVersion !== 'payable-absence:v2' || typeof captured.reducesPay !== 'boolean' ||
        actualSeconds === null || !Number.isSafeInteger(captured.payableMinutes) || captured.payableMinutes < 0 ||
        hashCanonical(captured) !== hashCanonical(shown.compensation_breakdown_apologistika?.payable)) return undefined;
    if (Number.isSafeInteger(captured.actualMinutes)) return captured.actualMinutes * 60 === actualSeconds ? captured : undefined;
    // Older payroll evidence rounded actual hours to two decimals.
    return typeof captured.actualHours === 'number' && Math.abs(captured.actualHours * 3600 - actualSeconds) <= 18.001
        ? captured : undefined;
}

function configuredApproval(scope) {
    if (!process.env.PAYROLL_HISTORICAL_V2_BOUNDED_MANIFEST) return null;
    try {
        const { scope: approved, confirmed } = loadConfiguredManifest();
        return approved.team === scope.team && approved.company_kod === String(scope.company_kod) &&
            approved.period_start === dateKeyUtc(scope.period_start) && approved.period_end === dateKeyUtc(scope.period_end)
            ? confirmed : null;
    } catch (error) {
        if (error.code === 'BOUNDED_HISTORICAL_V2_DISABLED' || error.code === 'BOUNDED_HISTORICAL_V2_PLAN_CHANGED' ||
            error.code === 'ENOENT') return null;
        throw error;
    }
}

async function projectSearchPayable({ rows, scope, currentDate, dependencies, loadTimeEvidence = loadEmploymentTimeEvidence,
    accountingAuditModel = ProdhlomenaOrariaAuditModel, pendingHistoricalV2 = false, includePayableEvidence = false,
    session = null }) {
    if (!scope?.period_start || !scope?.period_end || !scope.team || !scope.company_kod) return rows;
    const approval = configuredApproval(scope);
    const first = dateKeyUtc(scope.period_start), last = dateKeyUtc(scope.period_end);
    const candidates = rows.filter(row => {
        if (!row._id || !row.ypokatasthma || !date(row) || date(row) < first || date(row) > last ||
            row.period_finalized || row.employment_loan_received ||
            isProtectedEmploymentTimeRow(row) || (row.interim_review !== true && row.ergani_pipeline?.cards_pending !== false)) return false;
        return hasPotentialFlexibleArrival(row) || changesScheduleStructure(row) ||
            (verifiedActualSeconds(row) !== null && (missingPayable(row) || pendingClassifications(row).length));
    });
    if (!candidates.length) return rows;
    const historical = dateKeyUtc(scope.period_end).slice(0, 7) < currentDate.slice(0, 7);
    const certificate = historical ? Policy.originalCertification(
        await Policy.loadCompanyCertifications({ scope, session, claim: false }, { auditModel: LifecycleAudit }), scope) : null;
    const approvedTolerance = historical ? certificate?.terms.value ??
        (Policy.validValue(approval?.earlyDepartureTolerance) ? approval.earlyDepartureTolerance : null) : null;
    let leaveCategories;
    const outcomes = new Map();
    const flexibility = new Map();
    const branches = [...Map.groupBy(candidates, row => row.ypokatasthma)];
    const projectBranch = async ([branch, branchRows]) => {
        const byId = new Map(branchRows.map(row => [id(row), row]));
        const dates = branchRows.flatMap(row => [date(row), ...pendingClassifications(row).map(part => part.workDate).filter(Boolean)]).sort();
        const hasPendingClassification = branchRows.some(row => pendingClassifications(row).length);
        const asOf = Math.floor(Date.now() / 1000);
        const evidence = await loadTimeEvidence({ scope: { ...scope, ypokatasthma: branch },
            employeeCodes: branchRows.map(row => row.kodikos), from: dates[0], through: dates.at(-1),
            asOf, session, payableOnly: !hasPendingClassification, includeCompanySettings: !historical,
            ...(hasPendingClassification && process.env.ERGANI_ENV ? { environment: process.env.ERGANI_ENV.toLowerCase() } : {}),
            async calculatePayableEvidence(input) {
                const shown = byId.get(id(input.row));
                if (!shown || hashCanonical(shown.employment_time_result) !== hashCanonical(input.row.employment_time_result)) return null;
                if (!missingPayable(shown) || verifiedActualSeconds(input.row) !== verifiedActualSeconds(shown)) return null;
                const historicalNonReductionTolerance = approval?.noPayDeductionWithinTolerance === true &&
                    approvedTolerance === approval.earlyDepartureTolerance ? approvedTolerance : null;
                if (input.arrangement?.arrangementEffective) {
                    if (!leaveCategories) {
                        const query = dependencies.Models_A.KathgoriesAdeiasModel.find(
                            dependencies.buildHrSelectableLeaveCategoryQuery()).select('kodikos perigrafh');
                        if (session) query.session(session);
                        leaveCategories = query.lean();
                    }
                }
                const historicalPayable = historical
                    ? capturedHistoricalPayable(input.row, shown, verifiedActualSeconds(shown)) : undefined;
                const options = { ...input, historical, includeDeductibleAbsence: true,
                    historicalTolerance: approvedTolerance, historicalNonReductionTolerance,
                    leaveCategories: input.arrangement?.arrangementEffective ? await leaveCategories : undefined };
                let outcome = diagnoseEmploymentTimePayableEvidence({ ...options, historicalPayable }, dependencies);
                if (historicalPayable && outcome.evidence?.payableSeconds !== historicalPayable.payableMinutes * 60)
                    outcome = diagnoseEmploymentTimePayableEvidence(options, dependencies);
                if (outcome.evidence && outcome.evidence.actualSeconds !== verifiedActualSeconds(shown))
                    return { reason: 'PAYABLE_ACTUAL_TIME_MISMATCH' };
                return outcome;
            }
        });
        for (const shown of branchRows) {
            const batch = evidence.get(shown.kodikos);
            const item = batch?.contextualByDate.get(date(shown));
            if (item?.source?.kind !== 'OPEN' || id(item.row) !== id(shown) ||
                hashCanonical(shown.employment_time_result) !== hashCanonical(item.row.employment_time_result)) continue;
            const patch = {};
            const updated = searchDayClassification(shown, batch, asOf);
            if (updated) patch.search_v2_day_result = updated;
            const tolerance = historical ? approvedTolerance : batch.companySettings?.[Policy.FIELD];
            // The pending V2 view disables edits to open rows in the UI.
            // Its underlying open source was verified above.
            const accountingRow = pendingHistoricalV2 ? { ...shown, authoritative_read_only: false } : shown;
            const comparison = resolveFlexibleAccounting(accountingRow, item.profile, tolerance, false,
                dependencies?.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS);
            if (comparison) flexibility.set(id(shown), comparison);
            if (item.payable?.evidence) {
                const { payableSeconds, deductibleAbsenceSeconds, absenceSeconds, reducesPay } = item.payable.evidence;
                patch.search_v2_payable = { seconds: payableSeconds, deductibleAbsenceSeconds, absenceSeconds, reducesPay };
                if (includePayableEvidence) patch.search_v2_payable_evidence = item.payable.evidence;
            } else if (item.payable?.reason) patch.search_v2_payable_reason = item.payable.reason;
            else if (missingPayable(shown) &&
                (item.profile?.resolution_blocked || item.profile?.history_terms_unavailable))
                patch.search_v2_payable_reason = 'HISTORICAL_WORK_TERMS_UNVERIFIED';
            if (Object.keys(patch).length) outcomes.set(id(shown), patch);
        }
    };
    if (session) { for (const branch of branches) await projectBranch(branch); }
    else await Promise.all(branches.map(projectBranch));
    const corrections = candidates.filter(row => flexibility.get(id(row))?.update);
    const manual = await loadManualAccountingRowIds({ rows: corrections, scope, model: accountingAuditModel, session });
    return rows.map(row => {
        const key = id(row);
        const patch = outcomes.get(key);
        const comparison = manual.has(key) ? null : flexibility.get(key);
        if (!comparison) return patch ? { ...row, ...patch } : row;
        const { update, ...arrival } = comparison;
        return { ...row, ...patch, ...update, ...(arrival.shift ? { search_v2_flexible_arrival: arrival } : {}) };
    });
}

module.exports = { projectSearchPayable };
