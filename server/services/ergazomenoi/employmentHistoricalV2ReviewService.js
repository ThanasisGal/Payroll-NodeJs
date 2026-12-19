'use strict';

const { timingSafeEqual } = require('node:crypto');
const mongoose = require('mongoose');
const Period = require('../../models/apasxoliseisPeriodControl');
const { ProdhlomenaOrariaModel: Daily, ProdhlomenaOrariaAuditModel: Audit } = require('../../models/ergazomenoi');
const { dateKeyUtc, startOfWeekMondayUtc } = require('../../utils/date/mondaySundayWeek');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { calculateHistoricalFingerprints } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { isProtectedEmploymentTimeRow, buildEmploymentTimeResults, restrictHistoricalEmploymentTimeEvidence } =
    require('./employmentCalculationEvidenceService');
const { loadEmploymentTimeEvidence } = require('./employmentTimeEvidenceReadService');
const { assertNoDependentPeriod, fingerprintValues, rawRows, readReassessmentProofs, verifyBaseline } =
    require('./employmentTimeStage3Reassessment');
const { resultUpdate } = require('./employmentHistoricalV2BoundedReassessment');
const { reviewedHolidayOvertime, isReviewedHolidayOvertime, hasReviewedPayrollOvertime, applyReviewedPayrollOvertime } =
    require('./employmentTimeResultProjection');
const { buildCertificationPlan, hasResultCertification, isVersionedReconstruction, loadCertificationInputs,
    mongoTransaction, readCertifiedBoundary, verifiedDailyResult } = require('./employmentHistoricalResultCertification');
const { athensBusinessDate } = require('./employmentInterimScopeService');
const { resolveCardPairVerification } = require('./apasxoliseisCardPairResolverService');
const { getPayrollCalculationIntervals } = require('./apasxoliseisWeeklyIllegalOvertimeCalculationService');
const { uniqueLocalMinute } = require('./employmentTimeIntervals');

const id = row => String(row._id);
const date = row => dateKeyUtc(row.hmeromhnia);
const same = (left, right) => hashCanonical(left ?? null) === hashCanonical(right ?? null);
const resultFields = ['dayRole', 'intervals', 'categories', 'knownCategorySeconds', 'overtime', 'combinations',
    'knownCombinations', 'weeklySettlement', 'premiums', 'pending', 'recognizedSeconds', 'payableSeconds'];
const receiptPath = 'stage3_v2_reassessment';

function failure(code, message) {
    return Object.assign(new Error(message), { code, statusCode: 409 });
}

function stale() {
    return failure('EMPLOYMENT_V2_PREVIEW_STALE',
        'Τα στοιχεία της επανεκτίμησης άλλαξαν. Ανοίξτε νέα προεπισκόπηση. Δεν αποθηκεύτηκε αλλαγή.');
}

function legacyAttendance(row, profile) {
    const payroll = row.compensation_breakdown_apologistika?.payable;
    const cards = resolveCardPairVerification(row);
    if (cards.hasUnresolvedCardEvidence || payroll?.policyVersion !== 'payable-absence:v2' ||
        ![payroll.actualMinutes, payroll.recognizedWorkMinutes, payroll.payableMinutes]
            .every(minutes => Number.isSafeInteger(minutes) && minutes >= 0) ||
        Math.abs(row.ores_pragmatikhs_ergasias_apologistika * 60 - payroll.actualMinutes) > 1e-6 ||
        !Number.isFinite(row.ores_pragmatikhs_ergasias_apologistika) ||
        (payroll.actualMinutes > 0 && !cards.hasCompleteCardEvidence)) return null;
    const key = date(row);
    const intervals = getPayrollCalculationIntervals(row, profile).map(({ start, end }) => ({
        start: uniqueLocalMinute(key, start), end: uniqueLocalMinute(key, end),
        workDate: key, sourceRef: id(row), precision: 'EXACT_MINUTES'
    }));
    if (intervals.some(span => span.start == null || span.end == null || span.start >= span.end) ||
        intervals.reduce((sum, span) => sum + span.end - span.start, 0) !== payroll.actualMinutes * 60) return null;
    return { verified: true, reference: id(row), coverage: 'CERTIFIED', intervals, breaks: [],
        recognizedSeconds: payroll.recognizedWorkMinutes * 60, payableSeconds: payroll.payableMinutes * 60,
        declaredSeconds: Number.isFinite(row.ores_ergasias) ? Math.round(row.ores_ergasias * 3600) : null,
        historicalAttendance: 'MATCHED_CARDS_AND_STORED_PAYABLE' };
}

async function prepareReview({ scope, session, control, rows, projected, periodEnd, asOf }) {
    const boundary = await readCertifiedBoundary(scope, session, control);
    const from = dateKeyUtc(startOfWeekMondayUtc(scope.period_start));
    const first = dateKeyUtc(scope.period_start);
    const through = rows.reduce((last, row) => date(row) > last ? date(row) : last, first);
    const employeeCodes = [...new Set(rows.map(row => row.kodikos))].sort();
    const supplied = await loadEmploymentTimeEvidence({ scope, employeeCodes, from, through, asOf, session,
        environment: process.env.ERGANI_ENV?.toLowerCase() });
    const evidence = boundary
        ? restrictHistoricalEmploymentTimeEvidence(supplied, employeeCodes, first, boundary.rows) : supplied;
    const shown = new Map(projected.map(row => [id(row), row]));
    for (const [code, employee] of evidence) {
        employee.attendanceByDate = new Map();
        if (!boundary) for (const row of rows.filter(row => row.kodikos === code && !row.employment_time_result &&
            row.ergani_pipeline?.cards_pending === false)) {
            const context = employee.contextualByDate.get(date(row));
            const fact = context?.source?.kind === 'OPEN' && id(context.row) === id(row) &&
                legacyAttendance(row, context.profile);
            if (fact) employee.attendanceByDate.set(date(row), fact);
        }
        for (const row of rows.filter(row => row.kodikos === code && verifiedDailyResult(row) &&
            row.ergani_pipeline?.cards_pending === false)) {
            const old = row.employment_time_result;
            const payable = shown.get(id(row))?.search_v2_payable_evidence;
            const input = old.provenance?.input;
            const verifiedPayable = payable?.actualSeconds === old.actualSeconds ? payable : null;
            employee.attendanceByDate.set(date(row), { ...(input?.verified === true ? input : {}),
                verified: true, reference: id(row), coverage: old.coverage, intervals: old.intervals, breaks: [],
                role: old.dayRole, declaredSeconds: old.declaredSeconds,
                payableSeconds: old.payableSeconds ?? verifiedPayable?.payableSeconds,
                recognizedSeconds: old.recognizedSeconds ?? verifiedPayable?.recognizedSeconds });
        }
    }
    const results = buildEmploymentTimeResults({ entries: rows.map(row => ({ row, origin: 'OPEN',
        profile: evidence.get(row.kodikos)?.contextualByDate.get(date(row))?.profile })),
        frozenRows: boundary?.rows, evidenceByEmployee: evidence, from, through: periodEnd, asOf });
    const changes = new Map();
    for (const row of rows) {
        const old = row.employment_time_result;
        let result = applyReviewedPayrollOvertime(results.get(id(row)), row);
        if (boundary && row.kodikos === '0010' && date(row) === reviewedHolidayOvertime.date &&
            result?.intervals.filter(isReviewedHolidayOvertime).length === 1) {
            const { rate, reason } = reviewedHolidayOvertime;
            result = { ...result, intervals: result.intervals.map(span => isReviewedHolidayOvertime(span)
                ? { ...span, payrollTreatment: { rate, reason } } : span) };
        }
        const firstResult = !boundary && !old && result && row.ergani_pipeline?.cards_pending === false &&
            verifiedDailyResult({ ...row, employment_time_result: result });
        if (!result || isProtectedEmploymentTimeRow(row) || old?.timeSettlementReceipt ||
            row.authoritative_read_only || row.period_finalized || row.locked_at || row.locked_by) continue;
        if (firstResult) {
            changes.set(id(row), { employee: row.kodikos, date: date(row), result, payable: null });
            continue;
        }
        if (!verifiedDailyResult(row) ||
            result.actualSeconds !== old.actualSeconds || result.coverage !== old.coverage ||
            resultFields.every(field => same(old[field], result[field]))) continue;
        const payable = old.payableSeconds == null && result.payableSeconds != null
            ? shown.get(id(row))?.search_v2_payable_evidence : null;
        try {
            resultUpdate(row, { employee: row.kodikos, date: date(row), result, payable },
                { requestId: 'preview', previewSha256: '' });
        } catch (error) {
            if (error.code === 'BOUNDED_HISTORICAL_V2_PLAN_CHANGED') continue;
            throw error;
        }
        changes.set(id(row), { employee: row.kodikos, date: date(row), result, payable });
    }
    const nextRows = rows.map(row => changes.has(id(row))
        ? { ...row, employment_time_result: changes.get(id(row)).result } : row);
    const nextProjections = nextRows.map(row => changes.has(id(row))
        ? { ...row, search_v2_payable_reason: shown.get(id(row))?.search_v2_payable_reason } : shown.get(id(row)));
    const { days } = buildCertificationPlan({ rows: nextRows, projected: nextProjections, periodEnd });
    return { changes, days, boundary };
}

async function runHistoricalV2Review({ scope, actor, dependencies, command = null }) {
    const role = assertCriticalEmploymentDecisionRole(actor);
    const now = Math.floor(Date.now() / 1000);
    const asOf = command ? command.as_of : now;
    const reason = typeof command?.reason === 'string' ? command.reason.trim() : '';
    if (!mongoose.isValidObjectId(actor?.userId) || athensBusinessDate() <= dateKeyUtc(scope.period_end))
        throw failure('EMPLOYMENT_V2_SCOPE', 'Η επανεκτίμηση απαιτεί ολοκληρωμένο μήνα και επιβεβαιωμένο χρήστη.');
    if (command && (command.approved !== true || !reason || reason.length > 2000 ||
        typeof command.preview_hash !== 'string' || !/^[a-f0-9]{64}$/.test(command.preview_hash) ||
        !Number.isSafeInteger(asOf) || asOf > now || now - asOf > 900)) throw stale();

    return mongoTransaction(async session => {
        const identity = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma };
        const requestId = command && `historical-v2-review-${command.preview_hash}`;
        if (command) {
            await claimCompanyPeriodSerialization({ connection: Daily.db, scope, session });
            const previous = await Audit.exists({ ...identity, [receiptPath + '.applicationId']: requestId,
                [receiptPath + '.actor.id']: String(actor.userId) }).session(session);
            if (previous) return { saved: true, alreadyApplied: true };
        }
        const { control, before, attestedLoanRows } = await verifyBaseline(scope, session);
        if (!isVersionedReconstruction(control) || hasResultCertification(control))
            throw failure('EMPLOYMENT_V2_SCOPE', 'Η επανεκτίμηση απαιτεί ανοικτό ιστορικό αποτέλεσμα V2 σε εκκρεμή πιστοποίηση.');
        const inputs = await loadCertificationInputs(scope, session, dependencies, true);
        const { changes, days, boundary } = await prepareReview({ ...inputs, scope, session, control, asOf });
        const originals = await rawRows(scope, [...changes.keys()], session);
        if (originals.size !== changes.size) throw stale();
        const backupHash = hashCanonical([...originals].map(([key, value]) => [key, value.hash]).sort());
        const previewHash = hashCanonical([scope, String(actor.userId), control.version, control.write_fence_version,
            before, hashCanonical(inputs.rows), boundary?.provenance, days, [...changes], backupHash]);
        if (!command) return { preview_hash: previewHash, as_of: asOf, days,
            changes: inputs.rows.filter(row => changes.has(id(row))).map(row => {
                const next = changes.get(id(row)).result;
                const current = row.employment_time_result;
                const payrollOvertime = next.intervals.find(span => hasReviewedPayrollOvertime(span, row));
                return { employee: row.kodikos, date: date(row), before: current?.categories, after: next.categories,
                    payable_before: current?.payableSeconds, payable_after: next.payableSeconds,
                    overtime_before: current?.overtime, overtime_after: next.overtime,
                    payroll_overtime_before: current?.intervals.find(span => hasReviewedPayrollOvertime(span, row))?.payrollTreatment,
                    payroll_overtime_after: payrollOvertime?.payrollTreatment,
                    ...(payrollOvertime?.premiumVariant === 'DAY' && { payroll_overtime_label:
                        `Μισθολογική αντιμετώπιση υπερωρίας (${payrollOvertime.seconds / 60} λεπτά)` }),
                    weekly_before: current?.weeklySettlement?.status, weekly_after: next.weeklySettlement?.status };
            }) };
        if (!changes.size || !timingSafeEqual(Buffer.from(previewHash), Buffer.from(command.preview_hash))) throw stale();
        await assertNoDependentPeriod(scope, control, [...changes.values()].map(change => change.date), session);
        const fence = await Period.findOneAndUpdate({ ...scope, _id: control._id, status: 'OPEN',
            active_calculation_id: mongoose.trusted({ $in: ['', null] }),
            frozen_snapshot_id: null, version: control.version, write_fence_version: control.write_fence_version,
            historical_reconstruction_version: control.historical_reconstruction_version },
        { $inc: { write_fence_version: 1 }, $set: { updated_at: new Date() } }, { new: true, session });
        if (!fence) throw stale();
        const updates = new Map([...changes].map(([key, change]) => {
            const original = originals.get(key).row;
            return [key, original.employment_time_result ? resultUpdate(original, change,
                { requestId, previewSha256: previewHash }) : { employment_time_result: change.result }];
        }));
        const operations = [...updates].map(([key, update]) => ({ updateOne: { filter: { ...identity,
            _id: originals.get(key).row._id, is_locked: mongoose.trusted({ $ne: true }),
            ...(!originals.get(key).row.employment_time_result && { employment_time_result: null }),
            'ergani_pipeline.cards_pending': false }, update: { $set: update } } }));
        const { matchedCount } = await Daily.bulkWrite(operations, { session });
        if (matchedCount !== updates.size) throw stale();
        const actual = await rawRows(scope, [...updates.keys()], session);
        if (actual.size !== updates.size || [...updates].some(([key, update]) =>
            Object.entries(update).some(([field, value]) => !same(actual.get(key).row[field], value)))) throw stale();
        const after = await calculateHistoricalFingerprints({ scope, session, attestedLoanRows });
        if (after.source_fingerprint !== before.source_fingerprint ||
            after.dependency_fingerprint !== before.dependency_fingerprint ||
            after.holiday_dependency_fingerprint !== before.holiday_dependency_fingerprint) throw stale();
        const first = originals.values().next().value.row;
        const receipt = { kind: 'HISTORICAL_V2_REVIEW', applicationId: requestId,
            reference: control.last_historical_reconstruction_request_id, fence: fence.write_fence_version,
            actor: { id: String(actor.userId), role }, previewSha256: previewHash, backupSha256: backupHash,
            frozen: boundary?.provenance, beforeFingerprints: fingerprintValues(before),
            afterFingerprints: fingerprintValues(after), changes: [...updates].map(([key, update]) => {
                const previous = originals.get(key);
                return { id: key, beforeHash: previous.hash, afterHash: actual.get(key).hash,
                    beforeResult: previous.row.employment_time_result, beforeLocked: previous.row.is_locked,
                    beforeValues: { ergani_pipeline: previous.row.ergani_pipeline,
                        ...Object.fromEntries(Object.keys(update).filter(field => Object.hasOwn(previous.row, field))
                            .map(field => [field, previous.row[field]])) }, afterValues: update };
            }) };
        await Audit.collection.insertOne({ ...identity, prodhlomena_oraria_id: first._id, kodikos: first.kodikos,
            hmeromhnia: first.hmeromhnia, changedBy: String(actor.userName || actor.username || actor.userId),
            changedAt: new Date(), reason, [receiptPath]: receipt }, { session });
        await readReassessmentProofs(scope, control, after, session, attestedLoanRows);
        return { saved: true, updated_days: updates.size };
    }, Boolean(command));
}

module.exports = { runHistoricalV2Review, prepareReview };
