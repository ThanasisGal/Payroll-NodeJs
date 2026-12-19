'use strict';

// Read projections only: never resolve current work terms or calculate work time.
const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc } = require('../../utils/date/mondaySundayWeek');
const { deriveEmploymentOwnedDateScope, deriveDeferredWeekScope } = require('./apasxoliseisEmploymentPeriodScopeService');
const { historyCoverageDiagnostics } = require('../../utils/ergazomenoi/employmentHistoryCoverage');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { deriveStage1PeriodSlice, buildStage1PeriodSliceFingerprints,
    findStage1PeriodSlice, resolveStage1PeriodSliceStatus } = require('./apasxoliseisStage1PeriodSliceService');

const copy = value => JSON.parse(JSON.stringify(value));
const text = value => String(value ?? '').trim();
const branch = value => text(value).padStart(4, '0');
const HISTORY_WARNING = 'Ο έλεγχος και ο υπολογισμός συνεχίζονται με τα διαθέσιμα στοιχεία. Ορισμένα αποτελέσματα δεν είναι διαθέσιμα επειδή λείπουν επαληθευμένοι ιστορικοί όροι. 1. Ελέγξτε τις αναφερόμενες ημέρες στο Ιστορικό. 2. Ζητήστε τεκμηριωμένη επιβεβαίωση των όρων από τον αρμόδιο υπεύθυνο. Η προβολή δεν αποθήκευσε καμία αλλαγή. Κωδικός αναφοράς: ΙΣΤ-ΚΑΛΥΨΗ-01.';

function frozenReadError(code = 'FINALIZED_SNAPSHOT_MISSING') {
    return Object.assign(new Error('Δεν ανακτήθηκε το αποθηκευμένο αποτέλεσμα της οριστικοποιημένης περιόδου. Η προβολή σταμάτησε για να προστατευθούν οι παλιές τιμές. 1. Επιβεβαιώστε την εταιρεία, το υποκατάστημα και την περίοδο. 2. Ζητήστε τεχνικό έλεγχο του αποθηκευμένου στιγμιοτύπου. Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: ' + code + '.'), { code, statusCode: 409 });
}

// Opt in only at presentation callers. Command/calculation callers stay strict.
function resolveProfileForStoredRead(resolve, { employeeKodikos = '', warnings = [] } = {}) {
    let profile;
    try {
        profile = resolve();
        if (profile?.history_terms_unavailable !== true) return profile;
        throw Object.assign(new Error('EMPLOYEE_HISTORY_COVERAGE_REQUIRED'), profile.history_warning);
    } catch (error) {
        if (error?.code !== 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED') throw error;
        let warning = warnings.find(item => item.employee_kodikos === text(employeeKodikos));
        if (!warning) {
            warning = { code: error.code, employee_kodikos: text(employeeKodikos), message: HISTORY_WARNING,
                blocking: false, diagnostics: [] };
            warnings.push(warning);
        }
        warning.diagnostics ||= [];
        const diagnostics = historyCoverageDiagnostics(error.details?.coverageGaps, error.details?.calculationDate);
        for (const item of diagnostics) {
            const existing = warning.diagnostics.find(detail => JSON.stringify(detail.evidence) === JSON.stringify(item.evidence));
            if (existing) existing.dates = [...new Set([...existing.dates, ...item.dates])].sort();
            else warning.diagnostics.push(item);
        }
        return profile || require('./apasxoliseisLegacyHistoryCompatibilityService')
            .unavailableHistoryProfile(error, error.details?.calculationDate);
    }
}

function frozenProfileFields(row) {
    const p = row.effective_profile_resolved;
    if (!p || typeof p !== 'object') return {};
    const mapping = {
        effective_weekly_workdays: 'hmeres_ergasias_ebdomadas', effective_weekly_hours: 'ores_ergasias_ebdomadas',
        effective_daily_hours: 'mo_oron_hmerhsias_ergasias', effective_kathestos_apasxolhshs: 'kathestos_apasxolhshs',
        effective_typos_apasxolhshs: 'typos_apasxolhshs', effective_typos_ebdomadas: 'typos_ebdomadas'
    };
    return Object.fromEntries(Object.entries(mapping).filter(([, field]) => p[field] !== undefined)
        .map(([field, source]) => [field, p[source]]));
}

function applyVersionedCorrectiveReview(projection, rows = []) {
    const key = row => [row.ypokatasthma, row.kodikos, dateKeyUtc(row.hmeromhnia)].join('|');
    const corrected = new Map(rows.map(row => [key(row), row]));
    if (corrected.size !== rows.length) throw frozenReadError('FINALIZED_CORRECTIVE_DUPLICATE_DAY');
    const apply = list => {
        for (const row of list ?? []) {
            const replacement = corrected.get(key(row));
            if (!replacement || (!replacement.employment_time_result && !row.employment_time_result) ||
                isReceivedLoan(row) || isReceivedLoan(replacement)) continue;
            Object.assign(row, replacement, { employment_time_result: replacement.employment_time_result });
        }
    };
    apply(projection.rows);
    for (const payload of projection.payloads ?? []) apply(payload.rows);
}

function storedDailyPresentation(row) {
    const intervals = prefix => ['01', '02', '03'].map(pair => ({
        start: text(row[prefix + 'apo_ora_' + pair]), end: text(row[prefix + 'eos_ora_' + pair])
    })).filter(item => item.start || item.end);
    const type = row.effective_kathestos_apasxolhshs ?? row.effective_typos_apasxolhshs ?? row.kathestos_apasxolhshs_hmeras;
    return { date: dateKeyUtc(row.hmeromhnia), employment_type: type ?? null,
        employment_label: ({ '0': 'Πλήρης', '1': 'Μερική', '2': 'Εκ περιτροπής / Μερική' })[type] || 'Άγνωστο',
        declared_intervals: intervals(''), card_intervals: intervals('cards_'),
        declared_hours: row.ores_ergasias ?? null, card_hours: row.cards_ores_ergasias ?? null,
        actual_work_hours: row.ores_pragmatikhs_ergasias_apologistika ?? row.ores_ergasias_apologistika ?? null,
        holiday_classification_eligible: false,
        current_apologistiko_classification: row.kathgoria_ergasias_apologistika || row.kathgoria_adeias_apologistika || '' };
}

function projectStoredFrozenReview({ snapshot, scope, kodikos = '', from = scope.period_start, to = scope.period_end } = {}) {
    if (!snapshot || !Array.isArray(snapshot.daily_results)) throw frozenReadError();
    if (!['employment-period-frozen:v1', 'employment-period-frozen:v2', 'employment-period-frozen:v3']
        .includes(snapshot.snapshot_schema_version)) throw frozenReadError('FINALIZED_SNAPSHOT_VERSION_UNSUPPORTED');
    const frozen = copy(snapshot);
    for (const field of ['team', 'company_kod', 'ypokatasthma']) {
        if (frozen.scope?.[field] != null && text(frozen.scope[field]) !== text(scope[field]))
            throw frozenReadError('FINALIZED_SNAPSHOT_SCOPE_MISMATCH');
    }
    const employees = new Map((frozen.employees || []).map(employee => [text(employee.kodikos), employee]));
    const historyByCode = Map.groupBy(frozen.weekly_calculation_context?.profile_history || [], row => text(row.kodikos));
    const cyclesByCode = new Map([...employees].map(([code, employee]) => {
        try { return [code, buildEmploymentCycles({ currentEmployee: employee, history: historyByCode.get(code) })]; }
        catch { return [code, []]; }
    }));
    const inScope = row => (!row.team || text(row.team) === text(scope.team)) &&
        (!row.company_kod || text(row.company_kod) === text(scope.company_kod)) &&
        branch(row.ypokatasthma || scope.ypokatasthma) === branch(scope.ypokatasthma) &&
        (!kodikos || text(row.kodikos) === text(kodikos));
    const decorate = ({ ergani_pipeline, ...row }) => {
        const employee = employees.get(text(row.kodikos)) || {};
        const date = dateKeyUtc(row.hmeromhnia);
        const cycle = cyclesByCode.get(text(row.kodikos))?.find(item =>
            item.hire_date <= date && (!item.departure_date || date <= item.departure_date));
        // Employee identity comes from the frozen local employee, never a borrowing employer.
        const p = row.effective_profile_resolved || {};
        const employeeId = employee._id || row.employee_id ||
            (text(p.profile_company_id) === text(scope.company_kod) ? p.profile_employee_id : null);
        return { ...frozenProfileFields(row), employee_id: employeeId || null,
            eponymo: employee.eponymo || '', onoma: employee.onoma || '',
            employeeName: `${employee.eponymo || ''} ${employee.onoma || ''}`.trim(),
            exportYpokatasthma: row.ypokatasthma || scope.ypokatasthma, ...row,
            hmeromhnia_apoxorhshs: cycle?.departure_date || null,
            period_finalized: true, ...(isReceivedLoan({ ergani_pipeline }) &&
                { employment_loan_received: true, is_locked: true }) };
    };
    const rows = frozen.daily_results.filter(row => inScope(row) && dateKeyUtc(row.hmeromhnia) >= dateKeyUtc(from) &&
        dateKeyUtc(row.hmeromhnia) <= dateKeyUtc(to)).map(decorate);
    const selected = new Set(rows.map(row => `${text(row.kodikos)}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`));
    const contextRows = (frozen.weekly_calculation_context?.rows || frozen.daily_results)
        .filter(row => !isReceivedLoan(row) && inScope(row)).map(decorate);
    const groups = new Map();
    for (const row of contextRows) {
        const key = `${text(row.kodikos)}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`;
        if (!selected.has(key)) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const lifecycleByWeek = new Map();
    const payloads = [];
    for (const [key, weekRows] of groups) {
        const first = weekRows[0];
        const weekStart = dateKeyUtc(startOfWeekMondayUtc(first.hmeromhnia));
        const weekEnd = dateKeyUtc(endOfWeekSundayUtc(first.hmeromhnia));
        const employee = employees.get(text(first.kodikos)) || {};
        const weeklyScope = { ...scope, employee_id: first.employee_id || '', employee_kodikos: first.kodikos,
            week_start: weekStart, week_end: weekEnd };
        const employmentScope = deriveEmploymentOwnedDateScope({ natural_week_start: weekStart,
            natural_week_end: weekEnd, period_start: scope.period_start, period_end: scope.period_end,
            hire_date: employee.hmeromhnia_proslhpshs, departure_date: employee.hmeromhnia_apoxorhshs,
            employee: { ...employee, employment_history: (frozen.weekly_calculation_context?.profile_history || [])
                .filter(row => text(row.kodikos) === text(first.kodikos)) } });
        const deferred = deriveDeferredWeekScope({ scope: weeklyScope, periodScope: scope,
            employmentDateScope: employmentScope });
        const pending = deferred?.status === 'DEFERRED_TO_NEXT_PERIOD';
        const status = pending ? 'DEFERRED_TO_NEXT_PERIOD' : 'COMPLETED';
        const stages = Object.fromEntries([1, 2, 3, 4].map(index => ['stage' + index, {
            stage: 'STAGE' + index, business_status: status, presentation_status: status,
            persisted_status: status, pending_count: 0, pending_dates: [], pending_items: [],
            pending_reasons: [], blockers: [], diagnostics: [], enabled: true, open_by_default: false,
            final_weekly_analysis_available: false,
            ...(index === 4 ? { analysis_presentation_status: pending ? 'DEFERRED_TO_NEXT_PERIOD' : 'FINAL',
                upstream_stages_completed: true } : {})
        }]));
        const sameWeek = record => text(record.employee_kodikos) === text(first.kodikos) &&
            dateKeyUtc(record.week_start) === weekStart;
        stages.stage2.stored_decisions = (frozen.canonical_decisions || []).filter(sameWeek);
        stages.stage2.stored_transfers = (frozen.applied_repo_transfers || []).filter(sameWeek);
        const lifecycle = { read_only: true, finalized_authoritative: true, source: 'FROZEN_FINALIZED',
            scope: weeklyScope, stages, current_stage: null, total_pending_count: 0, requires_hr_action: false,
            persisted_stage1_status: status, employment_date_scope: employmentScope,
            stage1_no_classification_preview_items: [], ...(deferred ? { deferred_week: deferred } : {}) };
        lifecycleByWeek.set(key, lifecycle);
        payloads.push({ success: true, scope: weeklyScope, employee_name: first.employeeName,
            employment_date_scope: employmentScope,
            rows: weekRows, stage1_daily_presentation: weekRows.map(storedDailyPresentation),
            stage1_status: status, write_enabled: false, workflow: { blocking_reasons: [] },
            lifecycle_projection: lifecycle });
    }
    rows.__deviations = frozen.deviations || [];
    rows.__policyVersion = frozen.snapshot_schema_version;
    rows.__preparedPolicyContextRows = contextRows;
    rows.__lifecycleByWeek = lifecycleByWeek;
    rows.__repoTransferDecisions = frozen.canonical_decisions || [];
    rows.__rawRepoTransferExecutions = frozen.applied_repo_transfers || [];
    rows.__periodStart = scope.period_start;
    rows.__periodEnd = scope.period_end;
    return { source: 'FROZEN_FINALIZED', finalized: true, rows, total: rows.length,
        deviations: frozen.deviations || [], payroll_results: frozen.payroll_results || [],
        canonical_decisions: frozen.canonical_decisions || [], applied_repo_transfers: frozen.applied_repo_transfers || [],
        canonicalLifecycleProjections: payloads.map(payload => ({ scope: payload.scope,
            lifecycle_projection: payload.lifecycle_projection })), payloads };
}

const frozenStage1Fields = ['_id', 'hmeromhnia', 'apologistiko_biblio', 'kathgoria_ergasias_apologistika',
    'repo', 'repo_apologistika', 'adeia_apologistika', 'astheneia_apologistika', 'apousia_apologistika', 'argia_apologistika',
    'kathgoria_ergasias', 'kathgoria_adeias_apologistika', 'ores_ergasias', 'ores_pragmatikhs_ergasias_apologistika',
    ...['01', '02', '03'].flatMap(pair => [`apo_ora_${pair}`, `eos_ora_${pair}`,
        `cards_apo_ora_${pair}`, `cards_eos_ora_${pair}`, `apo_ora_${pair}_apologistika`, `eos_ora_${pair}_apologistika`])];

function projectVerifiedWeeklyCheck(rows, expectedDates, week, periodEnd, { normalV2 = false } = {}) {
    const dates = rows.map(row => dateKeyUtc(row.hmeromhnia));
    if (!expectedDates?.length || dates.length !== expectedDates.length ||
        new Set(dates).size !== dates.length || expectedDates.some(date => !dates.includes(date))) return null;
    const results = rows.map(row => row.employment_time_result);
    if (!results.every((result, index) => result?.coverage === 'CERTIFIED' &&
        result.date === dates[index] && result.weeklySettlement?.week === week)) return null;
    if (normalV2) {
        const { verifiedDailyResult } = require('./employmentHistoricalResultCertification');
        const { read, pendingStatuses } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
        if (rows.some(row => {
            const stored = read(row);
            return !stored?.intervals || !verifiedDailyResult(row) ||
                row.ergani_pipeline?.cards_pending !== false || row.ergani_pipeline?.calculation_pending !== false ||
                stored.payable === null || stored.intervals.some(span =>
                    span.category === 'UNRESOLVED' ||
                    span.category === 'OVERTIME' && pendingStatuses.includes(span.legalStatus));
        })) return null;
    }
    const settlements = results.map(result => result.weeklySettlement);
    if (settlements.every(settlement => settlement.status === 'DETERMINED' &&
        !settlement.reasons?.length && !settlement.missingDates?.length &&
        Number.isSafeInteger(settlement.generalSeconds) && settlement.generalSeconds === settlements[0].generalSeconds)) {
        return 'COMPLETED';
    }
    if (settlements.every(settlement => settlement.status === 'PENDING' &&
        settlement.targetMonth > periodEnd.slice(0, 7) && settlement.missingDates?.length &&
        (!normalV2 || settlement.targetMonth === dateKeyUtc(endOfWeekSundayUtc(week)).slice(0, 7) &&
            settlement.generalSeconds === null) &&
        settlement.missingDates.every(date => date > periodEnd &&
            (!normalV2 || date <= dateKeyUtc(endOfWeekSundayUtc(week)))) &&
        settlement.reasons?.length === 1 && settlement.reasons[0] === 'WEEKLY_EVIDENCE_INCOMPLETE')) {
        return 'DEFERRED_TO_NEXT_PERIOD';
    }
    return null;
}

function projectStoredDraftReview({ rows = [], scope, employees = [], workflowStates = [], warnings = [],
    frozenStage1Rows = [], stage1WeeklyRest, pendingHistoricalV2 = false, stage1IndexState,
    allowVersionedRest = false, reassessedRestDates = [] } = {}) {
    const result = copy(rows);
    const frozenByEmployee = Map.groupBy(frozenStage1Rows, row => text(row.kodikos));
    const groups = new Map();
    for (const row of result) {
        const key = `${text(row.kodikos)}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const payloads = [...groups.values()].map(weekRows => {
        const first = weekRows[0];
        const start = dateKeyUtc(startOfWeekMondayUtc(first.hmeromhnia));
        // Reuse the caller's scoped lifecycle evidence, including rehire cycles
        // and dated loans. Stored presentation never reloads or resolves terms.
        const employee = employees.find(item => text(item.kodikos) === text(first.kodikos) &&
            branch(item.ypokatasthma || scope.ypokatasthma) === branch(first.ypokatasthma || scope.ypokatasthma) &&
            (!first.employee_id || text(item._id) === text(first.employee_id))) ||
            { ...first, _id: first.employee_id };
        const state = workflowStates.find(item => text(item.employee_kodikos) === text(first.kodikos) &&
            (!pendingHistoricalV2 || text(item.employee_id) === text(first.employee_id)) &&
            dateKeyUtc(item.week_start) === start) || {};
        const warning = warnings.find(item => text(item.employee_kodikos) === text(first.kodikos));
        const end = dateKeyUtc(endOfWeekSundayUtc(first.hmeromhnia));
        const employmentScope = deriveEmploymentOwnedDateScope({ natural_week_start: start,
            natural_week_end: end, period_start: scope.period_start, period_end: scope.period_end,
            hire_date: employee.hmeromhnia_proslhpshs, departure_date: employee.hmeromhnia_apoxorhshs,
            employee });
        const contextDates = new Set(employmentScope?.context_only_dates);
        const frozenContext = (frozenByEmployee.get(text(first.kodikos)) || [])
            .filter(row => branch(row.ypokatasthma) === branch(first.ypokatasthma) && contextDates.has(dateKeyUtc(row.hmeromhnia)))
            .map(row => ({
                ...Object.fromEntries(frozenStage1Fields.map(field => [field, row[field]])),
                authoritative_source: 'FROZEN_FINALIZED', authoritative_read_only: true
            }));
        const diagnostics = (warning?.diagnostics || []).flatMap(item => {
            const affected = item.dates.filter(date => date >= start && date <= end);
            return item.dates.length && !affected.length ? [] : [{ ...item, dates: affected }];
        });
        const weeklyScope = { ...scope, employee_kodikos: first.kodikos,
            employee_id: first.employee_id || employee._id || state.employee_id || '', week_start: start,
            week_end: dateKeyUtc(endOfWeekSundayUtc(first.hmeromhnia)) };
        const independentWorkflow = warning
            ? require('./apasxoliseisWeeklyHrWorkflowResolverService').resolveWeeklyHrWorkflow({
                weekRows, effectiveProfile: { history_terms_unavailable: true },
                effectiveProfilesByDate: Object.fromEntries(weekRows.map(row => [
                    dateKeyUtc(row.hmeromhnia), {
                        ...require('./apasxoliseisLegacyHistoryCompatibilityService').unavailableHistoryProfile(
                            { details: {} }, row.hmeromhnia, employee),
                        ...row.effective_profile_resolved, history_terms_unavailable: true } ])),
                expected_date_keys: weekRows.map(row => dateKeyUtc(row.hmeromhnia)) }) : null;
        const independentBlockers = independentWorkflow?.blocking_reasons || [];
        const unclassifiedDates = weekRows.filter(row => row.payable_review_reason === 'PAYABLE_NO_WORK_REVIEW_REQUIRED')
            .map(row => dateKeyUtc(row.hmeromhnia));
        const restPresentation = stage1WeeklyRest?.employeeCode === first.kodikos && stage1WeeklyRest.weekStart === start &&
            unclassifiedDates.length ? stage1WeeklyRest.presentation : null;
        const actionableDates = weekRows.filter(row => row.historical_payable_stage1_editable === true)
            .map(row => dateKeyUtc(row.hmeromhnia));
        let stage1Status = unclassifiedDates.length ? 'OPEN' : 'COMPLETED';
        const restDates = employmentScope?.is_full_natural_week
            ? restPresentation?.dates.filter(date => unclassifiedDates.includes(date)) || [] : [];
        if (restDates.length && contextDates.size) {
            const slice = deriveStage1PeriodSlice({ ...weeklyScope, weekRows: stage1WeeklyRest.rows,
                employment_date_scope: employmentScope });
            const persisted = findStage1PeriodSlice(state.stage1, scope.period_start, scope.period_end);
            const fingerprints = buildStage1PeriodSliceFingerprints({ weekRows: stage1WeeklyRest.rows, slice,
                companySettings: stage1WeeklyRest.companySettings, persisted_slice: persisted });
            stage1Status = resolveStage1PeriodSliceStatus({ current_context_fingerprint: fingerprints.context_fingerprint,
                current_completion_fingerprint: fingerprints.completion_fingerprint, persisted_slice: persisted });
        } else if (restDates.length && state.stage1?.status === 'COMPLETED') {
            const fingerprint = require('./apasxoliseisStage1FingerprintService')
                .buildStage1Fingerprint(stage1WeeklyRest.rows, { companySettings: stage1WeeklyRest.companySettings }).fingerprint;
            stage1Status = (state.stage1.effective_fingerprint || state.stage1.completion_fingerprint) === fingerprint
                ? 'COMPLETED' : 'STALE';
        }
        const stages = Object.fromEntries([1, 2, 3, 4].map(index => {
            const persisted = state['stage' + index]?.status;
            const blocked = index === 1 && independentBlockers.length > 0;
            const status = blocked ? 'BLOCKED' : pendingHistoricalV2 && index <= 3
                ? (index === 1 ? stage1Status : 'COMPLETED') : persisted || 'OPEN';
            return ['stage' + index, { stage: 'STAGE' + index, business_status: status,
                persisted_status: persisted || null, presentation_status: status,
                enabled: true, open_by_default: false, pending_count: blocked ? independentBlockers.length : 0,
                pending_dates: [], pending_items: [], pending_reasons: blocked ? independentBlockers : [],
                blockers: blocked ? independentBlockers : [], read_warnings: diagnostics,
                diagnostics: [...diagnostics, ...(index === 1 ? independentWorkflow?.blocking_details || [] : [])],
                history_pending: Boolean(warning),
                all_results_documented: !warning,
                final_weekly_analysis_available: false }];
        }));
        if (unclassifiedDates.length && stage1Status !== 'COMPLETED' && !independentBlockers.length) {
            Object.assign(stages.stage1, { business_status: stage1Status,
                presentation_status: stage1Status, open_by_default: true, pending_count: unclassifiedDates.length,
                pending_dates: unclassifiedDates, pending_items: unclassifiedDates.map(date => ({ date })),
                all_results_documented: false });
        }
        let nextStage;
        if (restDates.length) {
            const reviewed = stages.stage1.business_status === 'COMPLETED';
            const transfer = stage1WeeklyRest.transfer;
            const transferUnavailable = transfer?.reasons.includes('CROSS_MONTH_REPO_TRANSFER_NOT_ALLOWED') ||
                transfer?.eligibility_status === 'NOT_APPLICABLE';
            const handoff = reviewed && transferUnavailable;
            if (reviewed) stages.stage1.reviewed_possible_leave_dates = restDates;
            if (handoff) {
                Object.assign(stages.stage2, { business_status: 'COMPLETED', presentation_status: 'COMPLETED',
                    resolution_route: 'STAGE3_HUMAN_DECISION', repo_transfer_reasons: transfer.reasons });
                const evidence = stage1WeeklyRest.evidence;
                const pendingItems = weekRows.filter(row => restDates.includes(dateKeyUtc(row.hmeromhnia)))
                    .map(row => {
                        const service = require('./employmentTimeStage3Reassessment');
                        const sourceRow = stage1WeeklyRest.rows.find(item => text(item._id) === text(row._id));
                        const { getDailyRepoProfileInfo } = require('./apasxoliseisWeeklyRepoTransferAuthoritativeContextService');
                        const profiles = Object.fromEntries(stage1WeeklyRest.rows.map(item => [dateKeyUtc(item.hmeromhnia),
                            getDailyRepoProfileInfo({ row: item, resolveProfileForDate: date =>
                                stage1WeeklyRest.effectiveProfilesByDate[dateKeyUtc(date)] }).profile]));
                        const context = sourceRow && allowVersionedRest && service.buildReviewContext({ ...stage1WeeklyRest,
                            scope: weeklyScope, periodScope: scope, employmentDateScope: employmentScope,
                            row: sourceRow, effectiveProfilesByDate: profiles, state });
                        const editable = context?.isResidual === true;
                        return { row_id: String(row._id), date: dateKeyUtc(row.hmeromhnia),
                        authoritative_read_only: !editable, current_period_writable: editable,
                        allowed_classifications: editable ? ['REST_REPO'] : ['LEAVE', 'SICKNESS', 'ABSENCE', 'REST_REPO'],
                        ...(editable ? { versioned_week_reassessment: true,
                            input_fingerprint: require('./apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(context).fingerprint,
                            expected_stage3_version: context.upstream.stage3_version } : { write_disabled_code: 'ERGANI_CALCULATION_REQUIRED' }),
                        reasons: [restPresentation.reason],
                        presentation_facts: { weekly_rest_candidate_dates: restDates,
                            weekly_rest_required_count: evidence.required_count,
                            weekly_rest_recognized_count: evidence.recognized_count,
                            weekly_rest_missing_count: evidence.missing_count,
                            final_human_decision_required: true } };
                    });
                Object.assign(stages.stage3, { business_status: 'OPEN', presentation_status: 'ACTIVE',
                    enabled: true, open_by_default: true, pending_count: pendingItems.length,
                    pending_dates: restDates, pending_items: pendingItems,
                    pending_reasons: [restPresentation.reason], all_results_documented: false });
                nextStage = stages.stage3;
            } else {
                Object.assign(stages.stage2, { business_status: 'OPEN', presentation_status: reviewed ? 'ACTIVE' : 'LOCKED',
                    enabled: reviewed, open_by_default: reviewed, pending_count: restDates.length,
                    pending_dates: restDates, pending_items: restDates.map(date => ({ date, reasons: [restPresentation.reason] })),
                    pending_reasons: [restPresentation.reason], all_results_documented: false });
                nextStage = stages.stage2;
            }
        }
        const undoRows = weekRows.filter(row => reassessedRestDates.includes(String(row._id)));
        if (undoRows.length) Object.assign(stages.stage3, { business_status: 'COMPLETED', presentation_status: 'COMPLETED' });
        if (pendingHistoricalV2 && !warning &&
            [stages.stage1, stages.stage2, stages.stage3].every(stage =>
                stage.business_status === 'COMPLETED' && stage.pending_count === 0)) {
            const status = projectVerifiedWeeklyCheck(weekRows, employmentScope?.authoritative_date_set,
                start, dateKeyUtc(scope.period_end));
            if (status) Object.assign(stages.stage4, { business_status: status, presentation_status: status,
                upstream_stages_completed: true, final_weekly_analysis_available: status === 'COMPLETED' });
        }
        const currentStage = stages.stage1.pending_count ? stages.stage1 : nextStage;
        const canComplete = stage1IndexState?.ready === true && !independentBlockers.length && stage1Status !== 'COMPLETED' &&
            restDates.length > 0 && restDates.every(date => actionableDates.includes(date));
        return { success: true, scope: weeklyScope, employee_name: first.employeeName ||
            `${first.eponymo || ''} ${first.onoma || ''}`.trim(), rows: weekRows,
            employment_date_scope: employmentScope,
            ...(frozenContext.length ? { stage1_context_rows: frozenContext } : {}),
            ...(allowVersionedRest && undoRows.length ? { repo_undo_candidate_ids: undoRows.map(row => String(row._id)),
                repo_undo_items: undoRows.map(row => ({ ...row, undo_available: true, undo_classification: 'REST_REPO',
                    versioned_week_reassessment: true })) } : {}),
            stage1_daily_presentation: weekRows.map(storedDailyPresentation), write_enabled: canComplete,
            ...(stage1IndexState?.code && restDates.length ? { write_disabled_code: stage1IndexState.code } : {}),
            ...(unclassifiedDates.length ? { stage1_status: stage1Status,
                period_slice: { actionable_dates: stage1Status === 'COMPLETED' ? [] : actionableDates } } : {}),
            workflow: { blocking_reasons: independentBlockers,
                blocking_details: independentWorkflow?.blocking_details || [], history_diagnostics: diagnostics,
                ...(unclassifiedDates.length ? { possible_leave_days: unclassifiedDates } : {}) },
            lifecycle_projection: { read_only: true, scope: weeklyScope,
                employment_date_scope: employmentScope, stages, requires_hr_action: Boolean(currentStage),
                ...(restPresentation ? { weekly_rest_candidate_presentation: restPresentation } : {}),
                current_stage: currentStage?.stage || null,
                total_pending_count: currentStage?.pending_count || 0,
                stage1_no_classification_preview_items: [] } };
    });
    result.__preparedPolicyContextRows = result.slice();
    result.__lifecycleByWeek = new Map(payloads.map(payload => [
        `${payload.scope.employee_kodikos}|${payload.scope.week_start}`, payload.lifecycle_projection]));
    result.__workflowStates = copy(workflowStates);
    result.__readWarnings = warnings;
    return { rows: result, payloads, read_warnings: warnings,
        canonicalLifecycleProjections: payloads.map(payload => ({ scope: payload.scope,
            lifecycle_projection: payload.lifecycle_projection })) };
}

module.exports = { HISTORY_WARNING, frozenReadError, resolveProfileForStoredRead, projectStoredFrozenReview, applyVersionedCorrectiveReview,
    projectStoredDraftReview, projectVerifiedWeeklyCheck };
