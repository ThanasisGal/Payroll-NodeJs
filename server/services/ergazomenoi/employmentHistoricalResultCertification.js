'use strict';

const mongoose = require('mongoose');
const Period = require('../../models/apasxoliseisPeriodControl');
const Audit = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { ProdhlomenaOrariaModel: Daily } = require('../../models/ergazomenoi');
const { dateKeyUtc: dateKey, startOfWeekMondayUtc, endOfWeekSundayUtc } = require('../../utils/date/mondaySundayWeek');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { calculateHistoricalFingerprints, isHistoricalDependencyCurrent } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { verifyBaseline, calculateAttestedPeriodFingerprints } = require('./employmentTimeStage3Reassessment');
const { isLoanEmploymentTimeRow } = require('./employmentCalculationEvidenceService');
const { hasReviewedPayrollOvertime } = require('./employmentTimeResultProjection');
const { projectSearchPayable } = require('./employmentReviewPayableProjectionService');
const { assertMonthlyCoverage, loadIncrementalScope } = require('./employmentIncrementalScopeService');
const { loadEmploymentReviewLifecycleScope, applyEmploymentReviewLifecycleScope } = require('./employmentReviewLifecycleScopeService');
const { resolveReviewRestState } = require('./apasxoliseisReviewRestStateService');
const { athensBusinessDate } = require('./employmentInterimScopeService');

const fingerprintFields = ['source_fingerprint', 'result_fingerprint', 'dependency_fingerprint', 'holiday_dependency_fingerprint'];
const same = (left, right) => hashCanonical(left ?? null) === hashCanonical(right ?? null);
const date = row => dateKey(row.hmeromhnia);
const id = row => String(row._id);
const weekOf = row => dateKey(startOfWeekMondayUtc(row.hmeromhnia));
const weekKey = row => row.kodikos + '|' + weekOf(row);
const seconds = value => Number.isSafeInteger(value) && value >= 0;
const fingerprint = /^[a-f0-9]{64}$/;

function certificationError(code, message) {
    return Object.assign(new Error(message), { code, statusCode: 409 });
}

function isVersionedReconstruction(control) {
    return (control?.status === 'OPEN' && control.historical_reconstruction_status === 'COMPLETED') ||
        Boolean(control?.historical_result_certification);
}

function hasResultCertification(control) {
    const certificate = control?.historical_result_certification;
    return Boolean(certificate && fingerprint.test(certificate.preview_hash || '') &&
        fingerprint.test(certificate.daily_fingerprint || '') &&
        certificate.reconstruction_version === control.historical_reconstruction_version &&
        certificate.result_fingerprint === control.historical_result_fingerprint);
}

async function assertResultCertification(scope, control, session) {
    if (!isVersionedReconstruction(control)) return;
    if (!hasResultCertification(control)) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_REQUIRED',
        'Προεπισκοπήστε και πιστοποιήστε τα αποτελέσματα της ιστορικής περιόδου από τις Ενέργειες περιόδου.');
    const { fingerprints: current } = await calculateAttestedPeriodFingerprints({ scope, control, session });
    const boundary = await readCertifiedBoundary(scope, session);
    if (!fingerprintFields.every(field => control['historical_' + field] === current[field]) ||
        control.historical_result_certification.daily_fingerprint !==
            hashCanonical([await readCertificationRows(scope, session), boundary?.provenance])) {
        throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_STALE',
            'Τα στοιχεία της περιόδου άλλαξαν μετά την πιστοποίηση. Απαιτείται νέα επαλήθευση.');
    }
    return boundary;
}

function verifiedDailyResult(row) {
    const result = row.employment_time_result;
    const intervals = result?.intervals;
    return result?.date === date(row) && result.coverage === 'CERTIFIED' && seconds(result.actualSeconds) &&
        Array.isArray(intervals) && intervals.every(part => seconds(part.start) && seconds(part.end) &&
            part.end > part.start && part.seconds === part.end - part.start && part.sourceRef) &&
        intervals.reduce((total, part) => total + part.seconds, 0) === result.actualSeconds;
}

function legacyResultIsCurrent(row) {
    return row.ergani_pipeline?.calculation_pending === false &&
        Number.isFinite(row.ores_pragmatikhs_ergasias_apologistika) && row.ores_pragmatikhs_ergasias_apologistika >= 0 &&
        Number.isFinite(row.ores_ergasias_apologistika) && row.ores_ergasias_apologistika >= 0 &&
        (row.is_locked === true || ['ΕΡΓ', 'ΑΝ', 'ΜΕ'].includes(row.kathgoria_ergasias_apologistika) ||
            row.adeia_apologistika === true || row.astheneia_apologistika === true ||
            row.apousia_apologistika === true || Boolean(row.kathgoria_adeias_apologistika));
}

function certifiedLockedRest(row) {
    const result = row.employment_time_result;
    return row.is_locked === true && row.repo_apologistika === true && row.kathgoria_ergasias_apologistika === 'ΑΝ' &&
        verifiedDailyResult(row) && result.dayRole === 'REST' && result.actualSeconds === 0 &&
        result.payableSeconds === 0 && result.recognizedSeconds === 0;
}

function futureOnly(settlement, periodEnd) {
    if (settlement?.status !== 'PENDING' || !dateKey(settlement.week)) return false;
    const sunday = dateKey(endOfWeekSundayUtc(settlement.week));
    return sunday > periodEnd && settlement.targetMonth === sunday.slice(0, 7) &&
        settlement.reasons?.length === 1 && settlement.reasons[0] === 'WEEKLY_EVIDENCE_INCOMPLETE' &&
        settlement.missingDates?.length && settlement.missingDates.every(item => item > periodEnd && item <= sunday);
}

function buildCertificationPlan({ rows, projected, periodEnd, normal = false }) {
    const shown = new Map(projected.map(row => [id(row), row]));
    const counts = Map.groupBy(rows, row => row.kodikos + '|' + date(row));
    const weeks = Map.groupBy(rows, weekKey);
    const updates = new Map();
    const days = rows.map(row => {
        const result = row.employment_time_result;
        const projection = shown.get(id(row));
        const settlement = result?.weeklySettlement;
        const reasons = new Set();
        const differences = [];
        const pending = row.ergani_pipeline?.calculation_pending === true;
        const loan = isLoanEmploymentTimeRow(row);
        if (counts.get(row.kodikos + '|' + date(row)).length !== 1) reasons.add('EMPLOYMENT_TIME_DUPLICATE_SOURCE_DAY');
        if (!loan && row.ergani_pipeline?.cards_pending !== false) reasons.add('ERGANI_CARDS_RECEIPT_REQUIRED');
        if ((!normal || !loan) && row.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE')
            reasons.add('PAYABLE_NO_WORK_REVIEW_REQUIRED');
        if (!loan && resolveReviewRestState(row).status === 'REVIEW_REQUIRED') reasons.add('REST_CLASSIFICATION_REVIEW_REQUIRED');
        if (!loan && !result && (normal || !legacyResultIsCurrent(row))) reasons.add('EMPLOYMENT_LEGACY_RESULT_UNVERIFIED');
        if (normal && !loan && row.ergani_pipeline?.calculation_pending !== false)
            reasons.add('ERGANI_CALCULATION_REQUIRED');
        if (result && !loan && (normal || !certifiedLockedRest(row))) {
            if (normal) {
                const { read, pendingStatuses } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
                if (!read(row)?.intervals) reasons.add('ACTUAL_WORK_EVIDENCE_UNVERIFIED');
                for (const span of result.intervals || []) {
                    if (span.category === 'UNRESOLVED') reasons.add(span.reason || 'WEEKLY_EVIDENCE_INCOMPLETE');
                    if (span.category === 'OVERTIME' && pendingStatuses.includes(span.legalStatus) &&
                        !hasReviewedPayrollOvertime(span, row))
                        reasons.add(span.statusReason || span.legalStatus);
                }
            }
            if (!verifiedDailyResult(row)) reasons.add('ACTUAL_WORK_EVIDENCE_UNVERIFIED');
            if (!seconds(result.payableSeconds) || !seconds(result.recognizedSeconds))
                reasons.add(projection?.search_v2_payable_reason || 'PAYABLE_TIME_UNVERIFIED');
            const defer = futureOnly(settlement, periodEnd) && (!normal || settlement.generalSeconds === null);
            if (normal) {
                const { projectContractExcessHours } = require('./employmentTimeResultProjection');
                for (const [field, expected] of Object.entries(projectContractExcessHours(result))) {
                    if (expected === null && !defer) reasons.add('CONTRACT_EXCESS_DURATION_UNVERIFIED');
                    if (row[field] !== expected) differences.push({ field, before: row[field] ?? null, after: expected });
                }
            }
            const consistent = settlement?.week === weekOf(row) &&
                weeks.get(weekKey(row)).every(day => {
                    if (normal ? isLoanEmploymentTimeRow(day) : certifiedLockedRest(day)) return true;
                    const other = day.employment_time_result?.weeklySettlement;
                    return (!normal && !other) || (other && other.week === settlement.week && other.status === settlement.status &&
                        other.targetMonth === settlement.targetMonth && other.generalSeconds === settlement.generalSeconds &&
                        same(other.missingDates, settlement.missingDates) && same(other.reasons, settlement.reasons) &&
                        same(other.frozenUnknownDates, settlement.frozenUnknownDates) && same(other.frozenDays, settlement.frozenDays));
                });
            const priorMonthEnd = periodEnd.slice(0, 7) + '-01';
            const unknownFrozenOnly = settlement?.generalSeconds === null && Array.isArray(settlement.frozenUnknownDates) &&
                settlement.frozenUnknownDates.length > 0 && settlement.frozenUnknownDates.every(day =>
                    dateKey(day) === day && day >= settlement.week && day < priorMonthEnd &&
                    fingerprint.test(settlement.frozenDays?.[day] || ''));
            const determined = settlement?.status === 'DETERMINED' && (seconds(settlement.generalSeconds) || unknownFrozenOnly) &&
                !settlement.missingDates?.length && !settlement.reasons?.length;
            if (!consistent || !(determined || defer)) {
                for (const reason of settlement?.reasons?.length ? settlement.reasons : ['WEEKLY_EVIDENCE_INCOMPLETE'])
                    reasons.add(reason);
            }
            for (const code of result.pending || []) {
                if (code === 'DECLARATION_MODE_OR_EVALUATION_UNVERIFIED') {
                    const unverified = result.intervals.filter(span => span.statusReason === code);
                    if (unverified.length && unverified.every(span => hasReviewedPayrollOvertime(span, row))) continue;
                }
                if (!(defer && code === 'WEEKLY_EVIDENCE_INCOMPLETE')) reasons.add(code);
            }
            const payable = projection?.search_v2_payable?.seconds;
            if (seconds(payable) && result.payableSeconds !== payable) {
                differences.push({ field: 'payableSeconds', before: result.payableSeconds, after: payable });
            }
            if (projection?.search_v2_day_result && !same(result.intervals, projection.search_v2_day_result.intervals)) {
                differences.push({ field: 'intervals', before: result.categories, after: projection.search_v2_day_result.categories });
            }
        }
        if (differences.length) reasons.add('EMPLOYMENT_V2_PROJECTION_NOT_STORED');
        if (!normal && !reasons.size && pending && !loan) updates.set(id(row), { row,
            update: { 'ergani_pipeline.calculation_pending': false } });
        return { employee: row.kodikos, date: date(row), preserved: loan || !result || row.is_locked === true,
            pending, reasons: [...reasons], missing_dates: settlement?.missingDates || [], differences };
    });
    return { updates, days };
}

async function readCertificationRows(scope, session) {
    const { employmentScope } = await loadEmploymentReviewLifecycleScope({ team: scope.team,
        companyId: scope.company_kod, ypokatasthma: scope.ypokatasthma, session });
    const filter = { ...identity(scope), hmeromhnia: mongoose.trusted({ $gte: scope.period_start,
        $lt: new Date(new Date(dateKey(scope.period_end)).getTime() + 86400000) }) };
    applyEmploymentReviewLifecycleScope(filter, employmentScope, { includeReceivedLoans: true });
    return Daily.find(filter).sort({ kodikos: 1, hmeromhnia: 1, _id: 1 }).session(session).lean();
}

async function readCertifiedBoundary(scope, session, reconstruction = null) {
    const { isPendingHistoricalV2ReviewScope } = require('./employmentHistoricalV2ApprovedRun');
    if (!isPendingHistoricalV2ReviewScope(scope)) return null;
    const boundary = await require('./employmentHistoricalV2FrozenSource').loadSeptemberHistoricalV2Source({ scope, session });
    if (reconstruction) {
        const approval = await Audit.findOne({ ...scope, event_type: 'HISTORICAL_RECONSTRUCTION_REASSESS',
            reference_id: reconstruction.last_historical_reconstruction_request_id,
            'details.reconstruction_version': reconstruction.historical_reconstruction_version })
            .select('details.calculation_impact_evidence').session(session).lean();
        let expected;
        try { expected = JSON.parse(approval?.details?.calculation_impact_evidence || 'null')?.september; }
        catch { /* Missing or invalid evidence blocks certification below. */ }
        if (!same(expected, boundary.provenance)) throw certificationError('EMPLOYMENT_RESULT_FROZEN_BOUNDARY_CHANGED',
            'Η παγωμένη πηγή της οριακής εβδομάδας διαφέρει από εκείνη του εγκεκριμένου υπολογισμού. '
            + '1. Ελέγξτε την έκδοση της προηγούμενης περιόδου. 2. Επανεκτιμήστε την τρέχουσα περίοδο. Δεν αποθηκεύτηκε αλλαγή.');
    }
    return boundary;
}

async function loadCertificationInputs(scope, session, dependencies, includePayableEvidence = false) {
    const periodEnd = dateKey(scope.period_end);
    const month = await loadIncrementalScope({ scope, from: scope.period_start, through: scope.period_end, monthly: true, session });
    assertMonthlyCoverage(scope, month);
    const rows = await readCertificationRows(scope, session);
    if (!rows.length) throw certificationError('EMPLOYMENT_MONTH_COVERAGE_INCOMPLETE', 'Δεν βρέθηκαν ενεργές ημέρες στην περίοδο.');
    const projected = await projectSearchPayable({ rows, scope, currentDate: athensBusinessDate(), dependencies, session,
        pendingHistoricalV2: true, includePayableEvidence });
    return { rows, projected, periodEnd };
}

function identity({ team, company_kod, ypokatasthma }) {
    return { team, company_kod, ypokatasthma };
}

async function runHistoricalResultCertification({ scope, actor, dependencies, command = null,
    loadInputs = loadCertificationInputs, readBaseline = verifyBaseline,
    fingerprints = calculateHistoricalFingerprints, ensureTransaction = mongoTransaction, allowNormal = false }) {
    const role = assertCriticalEmploymentDecisionRole(actor);
    if (!mongoose.isValidObjectId(actor?.userId)) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_ACTOR_REQUIRED',
        'Δεν επιβεβαιώθηκε ο χρήστης της πιστοποίησης.');
    if (athensBusinessDate() <= dateKey(scope.period_end)) throw certificationError('EMPLOYMENT_MONTH_NOT_CLOSED',
        'Η πιστοποίηση είναι διαθέσιμη μετά τη λήξη του μήνα.');
    const reason = typeof command?.reason === 'string' ? command.reason.trim() : '';
    if (command && (!reason || reason.length > 2000 || !fingerprint.test(command.preview_hash || ''))) {
        throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_CONFIRMATION_REQUIRED',
            'Απαιτείται έγκυρη προεπισκόπηση και ρητή επιβεβαίωση με αιτιολογία.');
    }
    return ensureTransaction(async session => {
        const certified = await Period.findOne(scope).session(session).lean();
        if (allowNormal && !isVersionedReconstruction(certified) &&
            require('./employmentNormalReviewV2Service').normalReviewV2(scope,
                require('./apasxoliseisPeriodControlService').projectPeriodControl({ scope, record: certified }))) {
            return certifyNormalResult({ scope, control: certified, actor, role, reason, command, dependencies, session });
        }
        if (hasResultCertification(certified)) {
            if (certified.status !== 'FINALIZED') await assertResultCertification(scope, certified, session);
            if (command?.preview_hash === certified.historical_result_certification.preview_hash) {
                return { certified: true, idempotent: true };
            }
            throw certificationError('EMPLOYMENT_RESULT_ALREADY_CERTIFIED', 'Η τρέχουσα περίοδος έχει ήδη πιστοποιηθεί.');
        }
        if (command) await claimCompanyPeriodSerialization({ connection: Period.db, scope, session });
        const { control, before, attestedLoanRows } = await readBaseline(scope, session);
        if (!isVersionedReconstruction(control)) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_NOT_APPLICABLE',
            'Η πιστοποίηση αφορά περίοδο με έκδοση ιστορικού επανυπολογισμού. Ελέγξτε την επιλεγμένη περίοδο. Δεν αποθηκεύτηκε αλλαγή.');
        const inputs = await loadInputs(scope, session, dependencies);
        const boundary = await readCertifiedBoundary(scope, session, control);
        const plan = buildCertificationPlan(inputs);
        const blockers = plan.days.filter(day => day.reasons.length);
        const previewHash = hashCanonical([scope, control.version, control.write_fence_version,
            fingerprintFields.map(field => before[field]), hashCanonical(inputs.rows), boundary?.provenance,
            plan.days, [...plan.updates].map(([key, { update }]) => [key, update])]);
        const summary = { preview_hash: previewHash, can_certify: !blockers.length,
            active_days: plan.days.length, pending_days: inputs.rows.filter(row => row.ergani_pipeline?.calculation_pending).length,
            preserved_legacy_days: inputs.rows.filter(row => !row.employment_time_result).length,
            updated_days: plan.updates.size, days: plan.days };
        if (!command) return summary;
        if (command.preview_hash !== previewHash) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
            'Η προεπισκόπηση άλλαξε. Ανοίξτε τη νέα προεπισκόπηση πριν επιβεβαιώσετε.');
        if (blockers.length) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_BLOCKED',
            'Εκκρεμεί τεκμηρίωση για τις ημέρες που επισημαίνονται στην προεπισκόπηση.');
        if (plan.updates.size) {
            const { matchedCount } = await Daily.bulkWrite([...plan.updates.values()].map(({ row, update }) => ({ updateOne: {
                filter: { ...identity(scope), _id: row._id, kodikos: row.kodikos, hmeromhnia: row.hmeromhnia,
                    'ergani_pipeline.cards_pending': false, 'ergani_pipeline.calculation_pending': true,
                    is_locked: row.is_locked === true ? true : mongoose.trusted({ $ne: true }) },
                update: { $set: update }
            } })), { session });
            if (matchedCount !== plan.updates.size) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
                'Οι προς πιστοποίηση εγγραφές άλλαξαν.');
        }
        const { fingerprints: after } = await calculateAttestedPeriodFingerprints({ scope, control, session,
            attestedLoanRows, fingerprintResolver: fingerprints });
        if (!isHistoricalDependencyCurrent(control, after) ||
            !fingerprintFields.every(field => before[field] === after[field])) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
            'Οι ιστορικοί όροι ή το εβδομαδιαίο πλαίσιο άλλαξαν.');
        const now = new Date();
        const certificate = { preview_hash: previewHash, reconstruction_version: control.historical_reconstruction_version,
            result_fingerprint: after.result_fingerprint,
            daily_fingerprint: hashCanonical([await readCertificationRows(scope, session), boundary?.provenance]),
            active_days: plan.days.length, at: now };
        const written = await Period.updateOne({ _id: control._id, status: 'OPEN', version: control.version,
            write_fence_version: control.write_fence_version, frozen_snapshot_id: null },
        { $set: { historical_result_certification: certificate, updated_at: now,
            ...Object.fromEntries(fingerprintFields.map(field => ['historical_' + field, after[field]])) },
        $inc: { version: 1, write_fence_version: 1 } }, { session });
        if (written.matchedCount !== 1) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
            'Η κατάσταση της περιόδου άλλαξε.');
        await Audit.create([{ ...scope, event_type: 'HISTORICAL_RESULT_CERTIFICATION', actor_user_id: actor.userId,
            actor_user_name: String(actor.userName || actor.username || actor.userId), actor_user_role: role,
            reason, reference_id: previewHash, details: { ...certificate, pending_days: summary.pending_days,
                updated_days: summary.updated_days, verified_days: plan.days.map(({ employee, date }) => ({ employee, date })) },
            occurred_at: now }], { session });
        return { certified: true, updated_days: summary.updated_days, active_days: summary.active_days };
    }, Boolean(command));
}

function normalCertificateMatchesVersion(control) {
    const certificate = control?.normal_result_certification;
    return Boolean(certificate && fingerprint.test(certificate.evidence_fingerprint || '') &&
        certificate.calculation_id === control.last_successful_calculation_id &&
        certificate.calculation_version === control.successful_calculation_version &&
        certificate.write_fence_version === control.write_fence_version);
}

async function loadNormalCertificationEvidence({ scope, control, dependencies, session }) {
    if (!control || !['OPEN', 'LOCKED'].includes(control.status) || control.active_calculation_id || control.frozen_snapshot_id ||
        control.historical_reconstruction_status || !control.last_successful_calculation_at ||
        !control.last_successful_calculation_id || !seconds(control.successful_calculation_version) ||
        control.successful_calculation_version === 0 || !fingerprint.test(control.incremental_month_revision || '') ||
        control.incremental_month_calculation_id !== control.last_successful_calculation_id)
        throw certificationError('EMPLOYMENT_RESULT_SUCCESSFUL_CALCULATION_REQUIRED',
            'Απαιτείται επιτυχής υπολογισμός V2 για ολόκληρη την κανονική περίοδο.');
    const month = await loadIncrementalScope({ scope, from: scope.period_start, through: scope.period_end,
        monthly: true, session, verifyMonthlyLoanCoverage: true });
    assertMonthlyCoverage(scope, month);
    if (month.monthlyRevision !== control.incremental_month_revision)
        throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
            'Τα πρωτογενή στοιχεία διαφέρουν από την επιτυχημένη έκδοση υπολογισμού.');
    const rows = await readCertificationRows(scope, session);
    const expected = new Set([...month.rows, ...month.loanCoverage].map(id));
    const loans = new Set(month.loanCoverage.map(id));
    if (!expected.size || rows.length !== expected.size || rows.some(row =>
        !expected.has(id(row)) || loans.has(id(row)) !== isLoanEmploymentTimeRow(row)))
        throw certificationError('EMPLOYMENT_MONTH_COVERAGE_INCOMPLETE',
            'Δεν επιβεβαιώθηκε το πλήρες σύνολο ενεργών ημερών και κλειδωμένων παραλαβών.');
    const first = dateKey(scope.period_start);
    const from = startOfWeekMondayUtc(scope.period_start);
    const boundaryEmployees = [...month.rows, ...month.detachedWeeks];
    const boundary = dateKey(from) < first && boundaryEmployees.length
        ? await dependencies.loadInterimFrozenContext({ scope, rows: boundaryEmployees, from, to: scope.period_start,
            session, strictBoundary: true, includeProvenance: true }) : null;
    const { frozenEmploymentTimeDayProof } = require('./employmentCalculationEvidenceService');
    const proofsByEmployee = new Map([...Map.groupBy(boundary?.rows || [], row => row.kodikos)].map(
        ([code, days]) => [code, Object.fromEntries(days.map(day => [date(day), frozenEmploymentTimeDayProof(day)]))]));
    const workScope = { ...identity(scope), week_start: mongoose.trusted({
        $gte: from, $lte: endOfWeekSundayUtc(scope.period_end) }) };
    const workflow = await require('../../models/apasxoliseisWeeklyHrWorkflowState')
        .find(workScope).sort({ _id: 1 }).session(session).lean();
    const approvals = await require('../../models/apasxoliseisWeeklyHrWorkflowAudit')
        .find(workScope).sort({ _id: 1 }).session(session).lean();
    const dailyApprovals = await require('../../models/ergazomenoi').ProdhlomenaOrariaAuditModel
        .find({ ...identity(scope), hmeromhnia: mongoose.trusted({ $gte: scope.period_start, $lte: scope.period_end }) })
        .sort({ _id: 1 }).session(session).lean();
    const overtimeEmployees = [...new Set(rows.filter(row => !loans.has(id(row)) &&
        row.employment_time_result?.intervals?.some(span => span.category === 'OVERTIME'))
        .map(row => row.kodikos))].sort();
    const environment = process.env.ERGANI_ENV?.toLowerCase();
    const overtimeEvidence = environment && overtimeEmployees.length
        ? await require('./employmentTimeEvidenceReadService').loadEmploymentTimeEvidence({ scope,
            employeeCodes: overtimeEmployees, from: dateKey(from), through: dateKey(scope.period_end),
            asOf: Math.floor(Date.now() / 1000), environment, session }) : new Map();
    const declarations = overtimeEmployees.map(code => [code,
        (overtimeEvidence.get(code)?.overtime?.declarations || [])
            .map(item => hashCanonical(item)).sort()]);
    const plan = buildCertificationPlan({ rows, projected: [], periodEnd: dateKey(scope.period_end), normal: true });
    for (const [index, row] of rows.entries()) {
        if (dateKey(from) >= first || weekOf(row) !== dateKey(from) || loans.has(id(row))) continue;
        const expectedDays = proofsByEmployee.get(row.kodikos) || {};
        const actualDays = row.employment_time_result?.weeklySettlement?.frozenDays || {};
        if (!same(expectedDays, actualDays)) plan.days[index].reasons.push('EMPLOYMENT_RESULT_FROZEN_BOUNDARY_CHANGED');
    }
    const settlements = control.weekly_time_settlements || [];
    const byEmployee = new Map(settlements.map(record => [record.employeeCode, record]));
    const detachedValid = byEmployee.size === settlements.length && settlements.length === month.detachedWeeks.length &&
        month.detachedWeeks.every(({ kodikos, employeeId }) => {
            const record = byEmployee.get(kodikos);
            if (!record) return false;
            const { resultFingerprint, settlementId, ...facts } = record;
            return record.employeeId === employeeId && record.week === dateKey(from) &&
                record.scopeMonth === first.slice(0, 7) && record.status === 'TIME_SETTLED' &&
                seconds(record.actualSeconds) && seconds(record.generalSeconds) && !record.reasons?.length &&
                !record.missingDates?.length && resultFingerprint === hashCanonical(facts) &&
                settlementId === hashCanonical([identity(scope), kodikos, record.week]) &&
                same(record.provenance?.frozenDays, proofsByEmployee.get(kodikos) || {});
        });
    if (!detachedValid) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_BLOCKED',
        'Δεν επαληθεύτηκε η εβδομαδιαία εκκαθάριση εργαζομένου χωρίς ημερήσια εγγραφή στην τρέχουσα περίοδο.');
    const evidenceFingerprint = hashCanonical([scope, control.last_successful_calculation_id,
        control.successful_calculation_version, month.monthlyRevision, month.sourceRevision,
        rows, boundary?.provenance, control.weekly_time_settlements, workflow, approvals, dailyApprovals, environment, declarations]);
    return { rows, loans, loanRows: month.loanCoverage, boundary, settlements, plan, evidenceFingerprint };
}

function requiresNormalResultCertificate(scope, control) {
    return Boolean(control?.normal_result_certification) ||
        (!control?.historical_reconstruction_status &&
            require('./employmentNormalReviewV2Service').normalReviewV2(scope, { effective_mode: 'NORMAL' }));
}

async function assertNormalResultCertification({ scope, control, dependencies, session }) {
    if (!requiresNormalResultCertificate(scope, control)) return null;
    const certificate = control?.normal_result_certification;
    if (!certificate) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_REQUIRED',
        'Προεπισκοπήστε και πιστοποιήστε τα αποτελέσματα της κανονικής περιόδου πριν συνεχίσετε.');
    const stale = () => certificationError('EMPLOYMENT_RESULT_CERTIFICATION_STALE',
        'Τα στοιχεία της περιόδου άλλαξαν μετά την πιστοποίηση. Απαιτείται νέα πιστοποίηση.');
    if (!normalCertificateMatchesVersion(control) || !fingerprint.test(certificate.preview_hash || '')) throw stale();
    let evidence;
    try { evidence = await loadNormalCertificationEvidence({ scope, control, dependencies, session }); }
    catch (error) {
        if (error.code === 'EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE' ||
            error.code === 'EMPLOYMENT_RESULT_SUCCESSFUL_CALCULATION_REQUIRED') throw stale();
        throw error;
    }
    if (evidence.plan.days.some(day => day.reasons.length))
        throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_BLOCKED',
            'Υπάρχουν ανεπίλυτες εκκρεμότητες του τρέχοντος μήνα.');
    if (evidence.evidenceFingerprint !== certificate.evidence_fingerprint ||
        evidence.rows.length !== certificate.active_days) throw stale();
    return { ...evidence, certificate };
}

async function certifyNormalResult({ scope, control, actor, role, reason, command, dependencies, session }) {
    if (command) await claimCompanyPeriodSerialization({ connection: Period.db, scope, session });
    const { rows, loans, plan, evidenceFingerprint } =
        await loadNormalCertificationEvidence({ scope, control, dependencies, session });
    const previewHash = hashCanonical([control.version, control.write_fence_version, evidenceFingerprint, plan.days]);
    const blocked = plan.days.some(day => day.reasons.length);
    const summary = { preview_hash: previewHash, can_certify: !blocked, active_days: rows.length,
        pending_days: rows.filter(row => !loans.has(id(row)) && row.ergani_pipeline?.calculation_pending === true).length,
        preserved_legacy_days: 0, preserved_loan_days: loans.size, updated_days: 0, days: plan.days };
    const prior = control.normal_result_certification;
    if (normalCertificateMatchesVersion(control) && prior.evidence_fingerprint === evidenceFingerprint) {
        if (command?.preview_hash === prior.preview_hash) return { certified: true, idempotent: true };
        if (!command) return { ...summary, certified: true, can_certify: false };
    }
    if (!command) return summary;
    if (command.preview_hash !== previewHash) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
        'Τα τεκμήρια άλλαξαν. Ανοίξτε νέα προεπισκόπηση πριν επιβεβαιώσετε.');
    if (blocked) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_BLOCKED',
        'Εκκρεμεί τεκμηρίωση για τις ημέρες που επισημαίνονται στην προεπισκόπηση.');
    const now = new Date();
    const certificate = { preview_hash: previewHash, evidence_fingerprint: evidenceFingerprint,
        calculation_version: control.successful_calculation_version, calculation_id: control.last_successful_calculation_id,
        write_fence_version: control.write_fence_version + 1, active_days: rows.length, at: now };
    const written = await Period.updateOne({ _id: control._id, status: 'OPEN', version: control.version,
        write_fence_version: control.write_fence_version, active_calculation_id: '', frozen_snapshot_id: null,
        successful_calculation_version: certificate.calculation_version, last_successful_calculation_id: certificate.calculation_id },
    { $set: { normal_result_certification: certificate, updated_at: now }, $inc: { version: 1, write_fence_version: 1 } }, { session });
    if (written.matchedCount !== 1) throw certificationError('EMPLOYMENT_RESULT_CERTIFICATION_PREVIEW_STALE',
        'Η έκδοση αποτελεσμάτων ή η κατάσταση της περιόδου άλλαξε.');
    await Audit.create([{ ...scope, event_type: 'NORMAL_RESULT_CERTIFICATION', actor_user_id: actor.userId,
        actor_user_name: String(actor.userName || actor.username || actor.userId), actor_user_role: role,
        reason, reference_id: previewHash,
        details: { ...certificate, preserved_loan_days: loans.size }, occurred_at: now }], { session });
    return { certified: true, active_days: rows.length, updated_days: 0, preserved_loan_days: loans.size };
}

async function mongoTransaction(work, write) {
    const session = await Period.db.startSession();
    try {
        if (write) return await session.withTransaction(() => work(session),
            { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
        session.startTransaction({ readConcern: { level: 'snapshot' } });
        try { return await work(session); }
        finally { if (session.inTransaction()) await session.abortTransaction(); }
    } finally { await session.endSession(); }
}

module.exports = { assertResultCertification, hasResultCertification, isVersionedReconstruction,
    runHistoricalResultCertification, buildCertificationPlan, loadCertificationInputs, readCertifiedBoundary,
    mongoTransaction, verifiedDailyResult, normalCertificateMatchesVersion,
    requiresNormalResultCertificate, assertNormalResultCertification };
