'use strict';
const mongoose = require('mongoose');
const WorkflowState = require('../../models/apasxoliseisWeeklyHrWorkflowState');
const Decision = require('../../models/apasxoliseisWeeklyRepoTransferDecision');
const { deriveDeferredWeekScope, isDateWithinEmploymentReviewPeriod } = require('./apasxoliseisEmploymentPeriodScopeService');
const { assessDeferredCrossPeriodRequirement, REQUIREMENT_STATUS } = require('./deferredCrossPeriodRepoAuthoritativeService');
const { startOfWeekMondayUtc, endOfWeekSundayUtc, dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan, withoutReceivedLoans } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { isErganiLoanDay, loadErganiLoanIntervals } = require('./employmentReviewLoanOwnershipService');

function datesBetween(start, end) { const result = []; const cursor = new Date(`${start}T00:00:00Z`); const last = new Date(`${end}T00:00:00Z`);
    while (cursor <= last) { result.push(dateKeyUtc(cursor)); cursor.setUTCDate(cursor.getUTCDate() + 1); } return result; }
async function loadWtoDailyDeferredBoundaryContext({ scope, frozenSnapshot, session = {}, models = {}, assessor = assessDeferredCrossPeriodRequirement, batchReads = false, employeeCodes = null, reviewReadOnly = false, requestReadCache = null, measureRead = (name, work) => work(), submissionLoanScope = false }) {
    const workflowModel = models.workflowModel || WorkflowState; const decisionModel = models.decisionModel || Decision;
    const suppliedSnapshot = Boolean(frozenSnapshot);
    const selected = employeeCodes ? mongoose.trusted({ $in: employeeCodes }) : null;
    if (selected && !employeeCodes.length) return { deferredWeeks: [], decisions: [], employees: [], dailyResults: [] };
    const sharedRead = async (kind, identity, work) => {
        if (!requestReadCache || suppliedSnapshot || Object.keys(models).length ||
            assessor !== assessDeferredCrossPeriodRequirement) return work();
        const key = JSON.stringify([kind, scope.team, String(scope.company_kod), scope.ypokatasthma, employeeCodes, identity]);
        const packed = await requestReadCache.getOrLoad(key,
            async () => (await work()).map(row => mongoose.mongo.BSON.serialize({ row })));
        return packed.map(bytes => mongoose.mongo.BSON.deserialize(bytes).row);
    };
    if (!frozenSnapshot) {
        const source = require('../../models/ergazomenoi');
        const rowModel = models.rowModel || source.ProdhlomenaOrariaModel;
        const employeeModel = models.employeeModel || source.ErgazomenoiModel;
        const base = { team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
            ...(selected ? { kodikos: selected } : {}) };
        // Exact fresh reads shared only by callers providing this request's cache.
        // BSON retains identities and dates; differing end times never share rows.
        const read = async (kind, range, load) => {
            if (!requestReadCache) return load();
            const key = JSON.stringify([kind, base.team, base.company_kod, base.ypokatasthma, employeeCodes, ...range]);
            const packed = await requestReadCache.getOrLoad(key,
                async () => (await load()).map(row => mongoose.mongo.BSON.serialize({ row })));
            return packed.map(bytes => mongoose.mongo.BSON.deserialize(bytes).row);
        };
        // Read a common day envelope only in this request, then retain each
        // caller's exact timestamps. No row outside its original range escapes.
        const rangeStart = requestReadCache ? new Date(`${dateKeyUtc(scope.period_start)}T00:00:00.000Z`) : scope.period_start;
        const rangeEnd = requestReadCache ? new Date(`${dateKeyUtc(scope.period_end)}T23:59:59.999Z`) : scope.period_end;
        // This live envelope only identifies workers in the leading boundary.
        const leadingEnd = endOfWeekSundayUtc(rangeStart);
        const hasLeading = dateKeyUtc(startOfWeekMondayUtc(rangeStart)) < dateKeyUtc(rangeStart) && leadingEnd <= rangeEnd;
        if (selected && !hasLeading) return { deferredWeeks: [], decisions: [], employees: [], dailyResults: [] };
        const [loadedRows, employees] = await measureRead('boundary_live_reads', () => Promise.all([
            read('boundary_live_rows', [new Date(rangeStart).toISOString(), new Date(rangeEnd).toISOString()],
                () => {
                    const query = rowModel.find(withoutReceivedLoans({ ...base, hmeromhnia: mongoose.trusted({ $gte: rangeStart,
                        $lte: selected ? leadingEnd : rangeEnd }) }));
                    return (selected ? query.select('ypokatasthma kodikos hmeromhnia employee_id effective_profile_employee_id effective_profile_resolved.profile_employee_id') : query).lean();
                }),
            read('boundary_live_employees', [], () => {
                const query = employeeModel.find(require('../../utils/ergazomenoi/finalizedEmployeeFilter').finalizedEmployeeFilter(base));
                return (reviewReadOnly ? query.select('kodikos eponymo onoma ypokatasthma hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
                    'afora_daneismo_ergazomenoy typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy') : query).lean();
            })
        ]));
        const rows = loadedRows.filter(row => new Date(row.hmeromhnia) >= new Date(scope.period_start) &&
            new Date(row.hmeromhnia) <= new Date(scope.period_end));
        frozenSnapshot = { scope, daily_results: rows, employees };
    }
    const storedRows = frozenSnapshot.daily_results || [];
    const loanIntervals = submissionLoanScope ? await loadErganiLoanIntervals({
        scope, rows: storedRows, employeeModel: models.employeeModel,
        from: dateKeyUtc(startOfWeekMondayUtc(scope.period_start)), through: dateKeyUtc(scope.period_end)
    }) : null;
    const dailyResults = storedRows.filter(row => !isErganiLoanDay(row, null, loanIntervals));
    const periodStart = dateKeyUtc(scope.period_start); const periodEnd = dateKeyUtc(scope.period_end);
    const employees = await measureRead('boundary_history', () => sharedRead('boundary_cycle_employees',
        (frozenSnapshot.employees || []).map(employee => String(employee._id)),
        () => require('./employeeEmploymentCycleContextLoaderService')
        .preloadEmployeeEmploymentCycleContexts({ team: scope.team, company_kod: scope.company_kod,
            employees: frozenSnapshot.employees || [], historyModel: models.historyModel })));
    // Preserve Array.find's FIRST-match semantics, including duplicate codes.
    // These maps belong only to this invocation; no employee data is retained.
    const employeeById = new Map(), employeeByBranchCode = new Map(), snapshotEmployeeByCode = new Map();
    for (const employee of employees) {
        const id = String(employee._id), code = String(employee.kodikos);
        if (!employeeById.has(id)) employeeById.set(id, employee);
        if (String(employee.ypokatasthma || '').padStart(4, '0') === String(scope.ypokatasthma).padStart(4, '0') &&
            !employeeByBranchCode.has(code)) employeeByBranchCode.set(code, employee);
    }
    for (const employee of frozenSnapshot.employees || []) {
        const code = String(employee.kodikos);
        if (!snapshotEmployeeByCode.has(code)) snapshotEmployeeByCode.set(code, employee);
    }
    const employeeFor = workflow => employeeById.get(String(workflow.employee_id)) ||
        employeeByBranchCode.get(String(workflow.employee_kodikos));
    const ownedDatesFor = workflow => {
        const employee = employeeFor(workflow);
        return datesBetween(dateKeyUtc(workflow.week_start), dateKeyUtc(workflow.week_end))
            .filter(date => (!employee || isDateWithinEmploymentReviewPeriod(date, employee)) &&
                (!loanIntervals || !isErganiLoanDay({ kodikos: workflow.employee_kodikos, hmeromhnia: date }, employee, loanIntervals)));
    };
    const candidates = [{ weekStart: dateKeyUtc(startOfWeekMondayUtc(scope.period_end)), weekEnd: dateKeyUtc(endOfWeekSundayUtc(scope.period_end)) },
        { weekStart: dateKeyUtc(startOfWeekMondayUtc(scope.period_start)), weekEnd: dateKeyUtc(endOfWeekSundayUtc(scope.period_start)) }]
        .filter((item, index, all) => item.weekEnd >= periodStart && item.weekEnd <= periodEnd &&
            (item.weekStart < periodStart || item.weekEnd > periodEnd) && all.findIndex((other) => other.weekStart === item.weekStart) === index);
    const workflows = [];
    for (const boundary of candidates) workflows.push(...await sharedRead('boundary_workflows',
        [boundary.weekStart, boundary.weekEnd], () => workflowModel.find({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma, ...(selected ? { employee_kodikos: selected } : {}), week_start: new Date(`${boundary.weekStart}T00:00:00Z`),
        week_end: new Date(`${boundary.weekEnd}T00:00:00Z`) }).select('employee_id employee_kodikos week_start week_end').lean()));
    const workflowKeys = new Set(workflows.map((item) => `${item.employee_id}|${dateKeyUtc(item.week_start)}`));
    for (const boundary of candidates) {
        const ownedRows = dailyResults.filter((row) =>
            String(row.ypokatasthma || '').padStart(4, '0') === String(scope.ypokatasthma).padStart(4, '0') &&
            dateKeyUtc(row.hmeromhnia) >= boundary.weekStart && dateKeyUtc(row.hmeromhnia) <= boundary.weekEnd);
        for (const row of ownedRows) {
            const employeeId = String(row.effective_profile_employee_id || row.employee_id || row.effective_profile_resolved?.profile_employee_id || snapshotEmployeeByCode.get(String(row.kodikos))?._id || '').trim();
            const key = `${employeeId}|${boundary.weekStart}`;
            if (!employeeId || workflowKeys.has(key)) continue;
            workflows.push({ employee_id: employeeId, employee_kodikos: String(row.kodikos || ''),
                week_start: new Date(`${boundary.weekStart}T00:00:00Z`),
                week_end: new Date(`${boundary.weekEnd}T00:00:00Z`) });
            workflowKeys.add(key);
        }
    }
    const derived = workflows.filter(workflow => ownedDatesFor(workflow).some(date => date >= periodStart && date <= periodEnd))
        .map((workflow) => deriveDeferredWeekScope({ scope: { ...scope, employee_id: workflow.employee_id,
        week_start: dateKeyUtc(workflow.week_start), week_end: dateKeyUtc(workflow.week_end) },
    periodScope: { period_start: periodStart, period_end: periodEnd }, employmentDateScope: {
        natural_week_start: dateKeyUtc(workflow.week_start), natural_week_end: dateKeyUtc(workflow.week_end),
        employment_owned_dates: ownedDatesFor(workflow),
        period_start: periodStart, period_end: periodEnd } })).filter(Boolean);
    const unique = [...new Map(derived.map((week) => [week.deferred_week_id, week])).values()];
    // One fresh snapshot read per source period, confined to this read request.
    const frozenReads = new Map();
    const frozenModel = models.frozenModel || require('../../models/apasxoliseisPeriodFrozenSnapshot');
    const assessmentModels = { ...models, ...(reviewReadOnly ? { reviewReadOnly: true } : {}), authoritativeReadCache: new Map(), boundarySnapshotIndex: new WeakMap(), requestReadCache: suppliedSnapshot ? null : requestReadCache, frozenModel: { db: frozenModel.db, find: filter => frozenModel.find(filter), findOne(filter) {
        return { lean() {
            const key = JSON.stringify(filter);
            if (!frozenReads.has(key)) frozenReads.set(key, Promise.resolve(frozenModel.findOne(filter).lean()));
            return frozenReads.get(key);
        } };
    } } };
    if (loanIntervals) assessmentModels.erganiLoanIntervals = loanIntervals;

    if (batchReads && assessor === assessDeferredCrossPeriodRequirement && unique.length) {
        const { batchBoundaryReadModel } = require('./deferredBoundaryRequestReadBatchService');
        const source = require('../../models/ergazomenoi');
        const defaults = { workflowModel, employeeModel: source.ErgazomenoiModel,
            historyModel: source.IstorikoProslhpseonAllagonModel, rowModel: source.ProdhlomenaOrariaModel,
            companiesModel: require('../../models/companies').CompaniesModel,
            argiesModel: require('../../models/stathera_arxeia').ArgiesModel,
            // The prior-submission predicate is identical for employees in the
            // same source period. Keep exact casting/filtering, but read once.
            submissionModel: source.ErgazomenoiErganhModel };
        for (const [name, fallback] of Object.entries(defaults)) {
            assessmentModels[name] = batchBoundaryReadModel(models[name] || fallback, { employeePartitions: reviewReadOnly });
        }
    }
    const assessed = await measureRead('boundary_assessments', () => Promise.all(unique.map(async (week) => {
        let assessment;
        try {
            const assess = () => assessor({ deferredWeekId: week.deferred_week_id,
                session: { userTeam: scope.team, companyInUse: scope.company_kod, ...session },
                models: assessmentModels, availableSnapshot: suppliedSnapshot ? frozenSnapshot : null });
            // The complete deferred identity includes employee, branch, company,
            // natural week and source period. Never reuse supplied frozen inputs.
            if (requestReadCache && !suppliedSnapshot && assessor === assessDeferredCrossPeriodRequirement) {
                const packed = await requestReadCache.getOrLoad(
                    JSON.stringify(['boundary_assessment', week.deferred_week_id]),
                    async () => mongoose.mongo.BSON.serialize({ assessment: await assess() }));
                assessment = mongoose.mongo.BSON.deserialize(packed).assessment;
            } else assessment = await assess();
        }
        catch (error) { assessment = { requirement_status: REQUIREMENT_STATUS.REQUIRED,
            assessment_error: { code: error.code || 'DEFERRED_BOUNDARY_ASSESSMENT_FAILED', message: error.message, missing_dates: error.details?.missing_dates || [] } }; }
        return { ...week, requirement_status: Object.values(REQUIREMENT_STATUS)
            .includes(assessment.requirement_status) ? assessment.requirement_status : REQUIREMENT_STATUS.NOT_REQUIRED,
        current_period_dates: datesBetween(workflowBoundaryStart(week, periodStart), workflowBoundaryEnd(week, periodEnd)),
        next_period_context_dates: datesBetween(week.week_start, week.week_end),
        assessment_error: assessment.assessment_error || null,
        source_candidates: assessment.source_candidates || [], target_candidates: assessment.target_candidates || [] };
    })));
    const ids = assessed.filter((week) => week.requirement_status === REQUIREMENT_STATUS.REQUIRED).map((week) => week.deferred_week_id);
    const decisions = ids.length ? await measureRead('boundary_decisions', () => decisionModel.find({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma, deferred_week_id: mongoose.trusted({ $in: ids }), resolution_kind: 'DEFERRED_CROSS_PERIOD_REPO_RESOLUTION' }).lean()) : [];
    return { deferredWeeks: assessed, decisions, employees, dailyResults, ...(submissionLoanScope && { loanIntervals }) };
}
function workflowBoundaryStart(week, periodStart) { return week.week_start > periodStart ? week.week_start : periodStart; }
function workflowBoundaryEnd(week, periodEnd) { return week.week_end < periodEnd ? week.week_end : periodEnd; }
async function assertWtoDailyBoundaryReady(options, readContext = loadWtoDailyDeferredBoundaryContext) {
    const context = await readContext(options);
    const readiness = require('./wtoDailyDeferredBoundaryReadinessService').resolveWtoDailyDeferredBoundaryReadiness({
        ...context, periodStart: options.scope.period_start, periodEnd: options.scope.period_end });
    if (readiness.status !== 'READY') throw Object.assign(new Error(
        'Η περίοδος δεν είναι ακόμη έτοιμη για υποβολή. ' + readiness.pending.map(item => item.message).join(' ')),
        { code: readiness.status, statusCode: 409, details: readiness });
    return readiness;
}
module.exports = { loadWtoDailyDeferredBoundaryContext, assertWtoDailyBoundaryReady };
