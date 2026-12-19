'use strict';
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const { finalizedEmployeeFilter } = require('./../../utils/ergazomenoi/finalizedEmployeeFilter');

const crypto = require('crypto');
const operationTiming = require('../../utils/operationTiming');
const mongoose = require('mongoose');
const PeriodControlModel = require('../../models/apasxoliseisPeriodControl');
const LifecycleAuditModel = require('../../models/apasxoliseisPeriodLifecycleAudit');
const { ProdhlomenaOrariaModel, ErgazomenoiModel,
    IstorikoProslhpseonAllagonModel } = require('../../models/ergazomenoi');
const { CompaniesModel } = require('../../models/companies');
const { ArgiesModel } = require('../../models/stathera_arxeia');
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { startOfWeekMondayUtc } = require('../../utils/date/mondaySundayWeek');
const { employeeKey, preloadBorrowedEmploymentProfileContexts } =
    require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const { preloadEffectiveHolidayContextProvider } =
    require('./apasxoliseisEffectiveHolidayContextProviderService');
const { buildNoCardsDisplayContext } =
    require('./apasxoliseisWeeklyRepoTransferAuthoritativeContextService');

const FINGERPRINT_VERSION = 'HISTORICAL_PERIOD_FACTS_V1';
// Legacy fallback now retains the calculated payable result (PR #450).
// This identifies calculation semantics, independently of execution counters.
const EMPLOYMENT_CALCULATION_SEMANTICS_VERSION = 'employment-calculation-semantics:v6';
const SOURCE_FIELDS = Object.freeze([
    'team', 'company_kod', 'ypokatasthma', 'kodikos', 'hmeromhnia',
    'kathgoria_ergasias', 'apo_ora_01', 'eos_ora_01', 'apo_ora_02', 'eos_ora_02',
    'apo_ora_03', 'eos_ora_03', 'ores_ergasias', 'repo', 'adeia', 'kathgoria_adeias',
    'astheneia', 'argia', 'cards_apo_ora_01', 'cards_eos_ora_01', 'cards_apo_ora_02',
    'cards_eos_ora_02', 'cards_apo_ora_03', 'cards_eos_ora_03', 'cards_ores_ergasias',
    'dialleima_apo_ora_01', 'dialleima_eos_ora_01', 'dialleima_apo_ora_02',
    'dialleima_eos_ora_02', 'dialleima_apo_ora_03', 'dialleima_eos_ora_03',
    'is_locked'
]);
const DEPENDENCY_FIELDS = Object.freeze([...SOURCE_FIELDS,
    'kathgoria_ergasias_apologistika', 'repo_apologistika', 'adeia_apologistika',
    'kathgoria_adeias_apologistika', 'astheneia_apologistika',
    'apo_ora_01_apologistika', 'eos_ora_01_apologistika',
    'apo_ora_02_apologistika', 'eos_ora_02_apologistika',
    'apo_ora_03_apologistika', 'eos_ora_03_apologistika'
]);
const RESULT_FIELDS = Object.freeze([...DEPENDENCY_FIELDS,
    'ores_ergasias_apologistika', 'ores_prostheths_ergasias_apologistika',
    'ores_yperergasias_apologistika', 'ores_nominhs_yperorias_apologistika',
    'ores_paranomhs_yperorias_apologistika', 'ores_nyxtas_apologistika',
    'ores_argion_prosayxhsh_apologistika', 'kyriakes_apologistika'
]);

function reconstructionError(code, statusCode, message) {
    const error = new Error(message || code); error.code = code; error.statusCode = statusCode; return error;
}
function dateOnly(value) {
    const key = value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10);
    const date = new Date(`${key}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number.isNaN(date.getTime())) {
        throw reconstructionError('INVALID_PERIOD_SCOPE', 400, 'Μη έγκυρη περίοδος.');
    }
    return date;
}
function isPastDeadline(periodEnd, now = new Date()) {
    const end = dateOnly(periodEnd);
    const deadline = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 2, 0));
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens', year: 'numeric',
        month: '2-digit', day: '2-digit' }).formatToParts(now).reduce((out, part) => {
        if (part.type !== 'literal') out[part.type] = part.value; return out;
    }, {});
    return dateOnly(`${parts.year}-${parts.month}-${parts.day}`) > deadline;
}
function dependencyWindow(periodStart) {
    const start = dateOnly(periodStart);
    const weekStart = startOfWeekMondayUtc(start);
    if (weekStart.getTime() === start.getTime()) return Object.freeze({ start: null, end: null });
    const end = new Date(start); end.setUTCDate(end.getUTCDate() - 1);
    return Object.freeze({ start: weekStart, end });
}
function selectFields(row, fields) {
    const selected = {};
    for (const field of fields) if (row[field] !== undefined) selected[field] = row[field];
    return selected;
}
function fingerprintRows(rows = [], fields = DEPENDENCY_FIELDS, {
    calculationSemanticsVersion = null
} = {}) {
    const normalized = [...rows]
        .map((row) => selectFields(row, fields))
        .sort((a, b) => [String(a.kodikos || ''), String(a.hmeromhnia || ''), String(a._id || '')]
            .join('|').localeCompare([String(b.kodikos || ''), String(b.hmeromhnia || ''), String(b._id || '')].join('|')));
    return crypto.createHash('sha256').update(JSON.stringify({ version: FINGERPRINT_VERSION,
        ...(calculationSemanticsVersion
            ? { calculation_semantics_version: calculationSemanticsVersion } : {}),
        rows: canonicalize(normalized) })).digest('hex');
}
function projectionForHistoricalState({ record, pastDeadline, dependencyFingerprint }) {
    if (!pastDeadline || record?.status === 'FINALIZED') return null;
    if (record?.historical_reconstruction_status === 'COMPLETED') {
        return record.historical_dependency_fingerprint === dependencyFingerprint
            ? 'HISTORICAL_RECONSTRUCTED' : 'HISTORICAL_RECONSTRUCTION_STALE';
    }
    return 'HISTORICAL_RECONSTRUCTION_REQUIRED';
}
function actor(session = {}) {
    const role = assertCriticalEmploymentDecisionRole(session);
    const userId = String(session.userId || '').trim();
    if (!mongoose.isValidObjectId(userId)) throw reconstructionError('NOT_AUTHORIZED', 403, 'Μη έγκυρη ενεργή συνεδρία.');
    return { user_id: userId, user_name: String(session.userName || session.username || userId).trim(), role };
}
function commandIdentity({ scope, reason, requestId, action }) {
    return crypto.createHash('sha256').update(JSON.stringify({ action, requestId, reason,
        scope: { ...scope, period_start: dateOnly(scope.period_start).toISOString(),
            period_end: dateOnly(scope.period_end).toISOString() } })).digest('hex');
}
async function transaction(work) {
    const session = await mongoose.startSession();
    try { let result; await session.withTransaction(async () => { result = await work(session); }); return result; }
    finally { await session.endSession(); }
}
async function loadRows({ scope, start, end, fields, prodhlomenaModel = ProdhlomenaOrariaModel, session = null }) {
    if (!start || !end) return [];
    let query = prodhlomenaModel.find({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma,
        hmeromhnia: mongoose.trusted({ $gte: start, $lte: end }) })
        .select(fields.join(' ')).sort({ kodikos: 1, hmeromhnia: 1, _id: 1 });
    if (session) query = query.session(session);
    return operationTiming.measure('historical_daily_query', () =>
        typeof query.lean === 'function' ? query.lean() : query);
}
function hash(value) {
    return crypto.createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}
// Adapt legacy dependency loaders without changing their queries or results.
// One queue per dependency run also serializes provider Promise.all reads on a
// transaction session. Without a session, preserve the original model objects.
function sessionBoundDependencyModels(models, session) {
    if (!session) return models;
    let pending = Promise.resolve();
    const bind = (model, key) => model && Object.fromEntries(['find', 'findOne'].map((method) => [
        method, (...args) => {
            const query = model[method](...args).session(session);
            const adapter = {
                select(...values) { query.select(...values); return adapter; },
                sort(...values) { query.sort(...values); return adapter; },
                lean() {
                    const result = pending.then(() => key === 'historyModel' && method === 'find'
                        ? readOperationalHistory(query.lean()) : query.lean());
                    pending = result.then(() => undefined, () => undefined);
                    return result;
                }
            };
            return adapter;
        }
    ]));
    return Object.fromEntries(Object.entries(models).map(([key, model]) => [key, bind(model, key)]));
}
async function calculateHolidayDependencies({ scope, start, end, rows, models = {}, session = null,
    measureRead = (name, work) => work(), requestReadCache = null, reuseSnapshotReads = true, transactionReadContext = null }) {
    const { employeeModel, historyModel, companiesModel, argiesModel } =
        sessionBoundDependencyModels({
            employeeModel: models.employeeModel || ErgazomenoiModel,
            historyModel: models.historyModel === undefined
                ? IstorikoProslhpseonAllagonModel : models.historyModel,
            companiesModel: models.companiesModel || CompaniesModel,
            argiesModel: models.argiesModel || ArgiesModel
        }, session);
    const codes = [...new Set(rows.map((row) => String(row.kodikos || '').trim()).filter(Boolean))];
    if (!codes.length) return { fingerprint: hash([]), legacy_compatible: true };
    const readEmployees = () => measureRead('fp_employees', () => employeeModel.find(finalizedEmployeeFilter({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma, kodikos: mongoose.trusted({ $in: codes }) })).lean());
    const readHistories = () => measureRead('fp_history', () => historyModel ? readOperationalHistory(historyModel.find({ team: scope.team,
        company_kod: scope.company_kod,
        kodikos: mongoose.trusted({ $in: codes }) }).lean()) : []);
    const [employees, histories] = session
        ? [await readEmployees(), await readHistories()]
        : await Promise.all([readEmployees(), readHistories()]);
    // A recorder supplies this context for one before/work/after transaction only.
    // Normal dependency documents are always read again. Changed facts or row
    // identities invalidate reuse; reference-fence metadata has no holiday meaning.
    const reusable = reuseSnapshotReads && session?.inTransaction?.() &&
        transactionReadContext?.session === session ? transactionReadContext : null;
    const dependencyKey = reusable ? hash({ scope, start, end,
        rows: rows.map(row => selectFields(row, ['_id', 'kodikos', 'hmeromhnia'])), employees,
        histories: histories.map(row => Object.fromEntries(Object.entries(row)
            .filter(([field]) => field !== 'history_reference_fence'))) }) : null;
    if (reusable?.holiday?.key === dependencyKey) return reusable.holiday.value;
    const historyByCode = new Map();
    histories.forEach((row) => { const code = String(row.kodikos || '').trim();
        if (!historyByCode.has(code)) historyByCode.set(code, []);
        historyByCode.get(code).push(row); });
    const historiesByEmployeeKey = new Map(employees.map((employee) => [employeeKey(employee),
        historyByCode.get(String(employee.kodikos || '').trim()) || []]));
    const borrowedProfileContexts = await measureRead('fp_borrowed_profiles', () => preloadBorrowedEmploymentProfileContexts({
        team: scope.team, employees, models: { companiesModel, employeeModel, historyModel } }));
    // The provider and legacy comparison may need the same company calendar.
    // Share only the complete identical input, within the caller's request budget.
    // These loaders are read-only and share one snapshot/invocation. Never
    // retain a calendar across fingerprint calls or business writes.
    const snapshotCalendars = new Map();
    const loadHolidayContext = input => {
        const load = () => buildNoCardsDisplayContext({ ...input, companiesModel, argiesModel,
            requestReadCache: session ? null : requestReadCache });
        if (reuseSnapshotReads && session?.inTransaction?.()) {
            const calendarKey = JSON.stringify([input.team, String(input.companyId), String(input.etos),
                new Date(input.periodStart).toISOString(), new Date(input.periodEnd).toISOString()]);
            if (!snapshotCalendars.has(calendarKey)) snapshotCalendars.set(calendarKey, load());
            return snapshotCalendars.get(calendarKey);
        }
        if (session || !requestReadCache) return load();
        const key = JSON.stringify(['fingerprint_holidays', scope.team, scope.company_kod,
            scope.ypokatasthma, String(input.companyId), String(input.etos),
            new Date(input.periodStart).toISOString(), new Date(input.periodEnd).toISOString()]);
        return requestReadCache.getOrLoad(key, load);
    };
    const readProvider = () => measureRead('fp_holiday_provider', () => preloadEffectiveHolidayContextProvider({ team: scope.team, employees,
        etos: String(start.getUTCFullYear()), periodStart: start, periodEnd: end,
        normalHistoryByEmployeeKey: historiesByEmployeeKey, borrowedProfileContexts,
        models: { companiesModel, argiesModel }, loadHolidayContext }));
    const readLegacy = () => measureRead('fp_legacy_holidays', () => loadHolidayContext({ team: scope.team,
        companyId: scope.company_kod, etos: String(start.getUTCFullYear()), periodStart: start,
        periodEnd: end, companiesModel, argiesModel }));
    const [provider, legacyContext] = session
        ? [await readProvider(), await readLegacy()]
        : await Promise.all([readProvider(), readLegacy()]);
    const employeeByCode = new Map(employees.map((employee) =>
        [String(employee.kodikos || '').trim(), employee]));
    const dependencies = [];
    let legacyCompatible = true;
    for (const row of rows) {
        const code = String(row.kodikos || '').trim();
        const employee = employeeByCode.get(code);
        if (!employee) continue;
        const date = dateOnly(row.hmeromhnia).toISOString().slice(0, 10);
        const resolution = provider.resolveForEmployeeDate({ employee, reviewDate: row.hmeromhnia,
            normalHistory: historyByCode.get(code) || [] });
        if (resolution.blocked === true) {
            dependencies.push({ employee: code, date, blocked: true,
                resolution_reason: resolution.resolution_reason });
            legacyCompatible = false;
            continue;
        }
        const effectiveHoliday = resolution.holidayContext.argiesByDateKey.get(date) || null;
        const legacyHoliday = legacyContext.argiesByDateKey.get(date) || null;
        if (!effectiveHoliday && !legacyHoliday) continue;
        const effectiveDecision = effectiveHoliday
            ? Boolean(effectiveHoliday.companyOperatesOnHoliday) : null;
        const legacyDecision = legacyHoliday
            ? Boolean(legacyHoliday.companyOperatesOnHoliday) : null;
        const effectiveMandatory = effectiveHoliday?.isMandatoryHoliday === true;
        const legacyMandatory = legacyHoliday?.isMandatoryHoliday === true;
        if (effectiveDecision !== legacyDecision ||
            Boolean(effectiveHoliday) !== Boolean(legacyHoliday) ||
            effectiveMandatory !== legacyMandatory) {
            legacyCompatible = false;
        }
        dependencies.push({ employee: code, date,
            effective_company_id: resolution.effective_company_id,
            holiday_exists: Boolean(effectiveHoliday),
            is_mandatory: effectiveMandatory,
            company_operates: effectiveDecision,
            operation_source: effectiveHoliday?.companyOperationSource || null });
    }
    const value = { fingerprint: hash(dependencies), legacy_compatible: legacyCompatible };
    if (reusable) reusable.holiday = { key: dependencyKey, value };
    return value;
}
function isHistoricalDependencyCurrent(record, fingerprints) {
    if (!Object.prototype.hasOwnProperty.call(fingerprints || {},
        'holiday_dependency_fingerprint') &&
        !Object.prototype.hasOwnProperty.call(fingerprints || {},
            'legacy_dependency_fingerprint')) {
        return record?.historical_dependency_fingerprint === fingerprints?.dependency_fingerprint;
    }
    if (record?.historical_holiday_dependency_fingerprint) {
        return record.historical_dependency_fingerprint === fingerprints.dependency_fingerprint &&
            record.historical_holiday_dependency_fingerprint ===
                fingerprints.holiday_dependency_fingerprint;
    }
    return record?.historical_dependency_fingerprint === fingerprints.legacy_dependency_fingerprint &&
        fingerprints.legacy_holiday_semantics_compatible === true;
}
// Legacy writes remain available outside reconstructed periods. Include the
// preceding-week window: an ordinary action month can affect a later reconstruction.
async function assertLegacyRestWriteAllowed({ scope, dates, session, periodControlModel = PeriodControlModel }) {
    const controls = await periodControlModel.find({ team: scope.team, company_kod: scope.company_kod,
        ypokatasthma: scope.ypokatasthma, historical_reconstruction_status: 'COMPLETED' }).session(session).lean();
    for (const control of controls) {
        const window = dependencyWindow(control.period_start);
        if (dates.some(value => {
            const day = dateOnly(value);
            return (day >= dateOnly(control.period_start) && day <= dateOnly(control.period_end)) ||
                (window.start && day >= window.start && day <= window.end);
        })) throw reconstructionError('REST_WORKFLOW_REQUIRED', 409,
            'Η πράξη ΡΕΠΟ επηρεάζει ανακατασκευασμένη περίοδο και χρειάζεται ελεγχόμενη επανεκτίμηση. 1. Εκτελέστε νέα Αναζήτηση. 2. Χρησιμοποιήστε την προεπισκόπηση και επιβεβαίωση ΡΕΠΟ. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: REST_WORKFLOW_REQUIRED.');
    }
}
async function calculateHistoricalFingerprints(args) {
    return operationTiming.measure('fingerprints', () => calculateHistoricalFingerprintsCore(args));
}
async function calculateHistoricalFingerprintsCore({ scope, prodhlomenaModel = ProdhlomenaOrariaModel,
    session = null, models = {}, holidayDependencyResolver = calculateHolidayDependencies,
    measureRead = (name, work) => work(), requestReadCache = null, reuseSnapshotReads = true, transactionReadContext = null,
    attestedLoanRows = null }) {
    const callerMeasure = measureRead;
    measureRead = (name, work) => operationTiming.measure(name, () => callerMeasure(name, work));
    const periodStart = dateOnly(scope.period_start), periodEnd = dateOnly(scope.period_end);
    const window = dependencyWindow(periodStart);
    // A transaction supplies a stable snapshot. SOURCE_FIELDS are a subset of
    // RESULT_FIELDS; the dependency and period ranges are disjoint. Share only
    // reads within this invocation, never across calls or before/after writes.
    const reuseReads = reuseSnapshotReads && (session ? session.inTransaction?.() === true :
        process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED !== 'false');
    // The dependency window directly precedes the period. One fresh query
    // reads their union in the same snapshot; split it without changing fields.
    const rowLoads = reuseReads ? [
        () => loadRows({ scope, start: window.start || periodStart, end: periodEnd,
            fields: RESULT_FIELDS, prodhlomenaModel, session })
    ] : [
        () => loadRows({ scope, start: periodStart, end: periodEnd, fields: SOURCE_FIELDS, prodhlomenaModel, session }),
        () => loadRows({ scope, start: window.start, end: window.end, fields: DEPENDENCY_FIELDS, prodhlomenaModel, session }),
        () => loadRows({ scope, start: periodStart, end: periodEnd, fields: RESULT_FIELDS, prodhlomenaModel, session })
    ];
    const readAttestedRows = async load => {
        const rows = await load();
        return attestedLoanRows?.size ? rows.map(row =>
            attestedLoanRows.has(String(row._id)) ? attestedLoanRows.get(String(row._id)) : row).filter(Boolean) : rows;
    };
    const loaded = [];
    if (session) {
        for (const load of rowLoads) loaded.push(await measureRead('fp_daily_reads', () => readAttestedRows(load)));
    } else loaded.push(...await measureRead('fp_daily_reads', () => Promise.all(rowLoads.map(readAttestedRows))));
    const sourceRows = reuseReads ? loaded[0].filter(row =>
        +new Date(row.hmeromhnia) >= +periodStart) : loaded[0];
    const dependencyRows = reuseReads ? loaded[0].filter(row =>
        +new Date(row.hmeromhnia) < +periodStart) : loaded[1];
    const resultRows = reuseReads ? sourceRows : loaded[2];
    let companyQuery = (models.companyModel || models.companiesModel || CompaniesModel)
        .findOne({ _id: scope.company_kod, team: scope.team }).select('apoysies_meionoyn_apodoxes');
    if (session) companyQuery = companyQuery.session(session);
    const payablePolicy = (await companyQuery.lean())?.apoysies_meionoyn_apodoxes !== false;
    const dependencyStart = window.start || periodStart;
    // These identities were just read in this invocation. Nothing survives it;
    // each transactional before/after check still performs its own fresh reads.
    const holidayRows = reuseReads ? [...dependencyRows, ...sourceRows]
        .map(row => selectFields(row, ['_id', 'kodikos', 'hmeromhnia']))
        .sort((left, right) => {
            for (const field of ['kodikos', 'hmeromhnia', '_id']) {
                const a = field === 'hmeromhnia' ? +new Date(left[field]) : String(left[field] || '');
                const b = field === 'hmeromhnia' ? +new Date(right[field]) : String(right[field] || '');
                if (a < b) return -1;
                if (a > b) return 1;
            }
            return 0;
        }) : await readAttestedRows(() => loadRows({ scope, start: dependencyStart, end: periodEnd,
            fields: ['_id', 'kodikos', 'hmeromhnia'], prodhlomenaModel, session }));
    const holiday = await measureRead('fp_holiday_dependencies', () => holidayDependencyResolver({ scope, start: dependencyStart,
        end: periodEnd, rows: holidayRows, models, session, measureRead, requestReadCache, reuseSnapshotReads, transactionReadContext }));
    return measureRead('fp_hash_cpu', () => {
        const legacyDependencyFingerprint = fingerprintRows(dependencyRows, DEPENDENCY_FIELDS, {
            calculationSemanticsVersion: EMPLOYMENT_CALCULATION_SEMANTICS_VERSION
        });
        return Object.freeze({ dependency_window_start: window.start, dependency_window_end: window.end,
            source_fingerprint: fingerprintRows(sourceRows, SOURCE_FIELDS),
            legacy_dependency_fingerprint: legacyDependencyFingerprint,
            dependency_fingerprint: crypto.createHash('sha256').update(JSON.stringify([legacyDependencyFingerprint, payablePolicy])).digest('hex'),
            holiday_dependency_fingerprint: holiday.fingerprint,
            legacy_holiday_semantics_compatible: holiday.legacy_compatible,
            result_fingerprint: fingerprintRows(resultRows, RESULT_FIELDS) });
    });
}
async function authorizeHistoricalReconstruction({ session: userSession, scope, reason, requestId,
    confirmation, calculationImpactEvidence = '', transactionEvidence = null, now = new Date(), periodControlModel = PeriodControlModel,
    auditModel = LifecycleAuditModel, transactionRunner = transaction,
    fingerprintResolver = calculateHistoricalFingerprints }) {
    if (transactionEvidence) {
        if (!require('./crossPeriodRestReassessmentExecutionStore').isChunkRecorder(transactionEvidence))
            throw reconstructionError('HISTORICAL_RECONSTRUCTION_EXECUTION_REQUIRED', 409,
                'Η επανεκτίμηση σταμάτησε επειδή δεν επιβεβαιώθηκε η εγκεκριμένη πράξη ΡΕΠΟ. 1. Ανανεώστε την κατάσταση της περιόδου. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: HISTORICAL_RECONSTRUCTION_EXECUTION_REQUIRED.');
        transactionEvidence.assertScope(scope, requestId);
    }
    const by = actor(userSession); const cleanReason = String(reason || '').trim();
    const cleanRequestId = String(requestId || '').trim();
    if (!cleanReason) throw reconstructionError('HISTORICAL_RECONSTRUCTION_REASON_REQUIRED', 400, 'Απαιτείται αιτιολογία ανακατασκευής.');
    if (confirmation !== true) throw reconstructionError('HISTORICAL_RECONSTRUCTION_CONFIRMATION_REQUIRED', 400, 'Απαιτείται ρητή επιβεβαίωση ευθύνης.');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(cleanRequestId)) throw reconstructionError('INVALID_HISTORICAL_RECONSTRUCTION_REQUEST_ID', 400, 'Μη έγκυρο αναγνωριστικό αιτήματος.');
    if (!isPastDeadline(scope.period_end, now)) throw reconstructionError(
        'HISTORICAL_RECONSTRUCTION_NOT_OVERDUE', 409,
        'Η περίοδος είναι εντός προθεσμίας και χρησιμοποιεί τον κανονικό υπολογισμό.');
    const impact = typeof calculationImpactEvidence === 'string' ? calculationImpactEvidence.trim() : '';
    if (impact.length > 2000) throw reconstructionError('CALCULATION_IMPACT_INVALID', 400,
        'Η τεκμηρίωση επανεκτίμησης είναι υπερβολικά μεγάλη. 1. Περιορίστε την σε 2000 χαρακτήρες. 2. Αναφέρετε τις συγκεκριμένες ημέρες και την πηγή της διαφοράς. Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CALCULATION_IMPACT_INVALID.');
    const identity = commandIdentity({ scope, reason: impact ? JSON.stringify([cleanReason, impact]) : cleanReason,
        requestId: cleanRequestId, action: 'AUTHORIZE' });
    try {
        return await transactionRunner(async (dbSession) => {
        const current = await periodControlModel.findOne({ ...scope }).session(dbSession).lean();
        if (current?.status === 'FINALIZED' || current?.frozen_snapshot_id) throw reconstructionError('PERIOD_CONTROL_FINALIZED', 409, 'Η οριστικοποιημένη περίοδος δέχεται μόνο διορθωτική επανεκτίμηση.');
        if (current?.status === 'LOCKED') throw reconstructionError('PERIOD_CONTROL_LOCKED', 409, 'Η περίοδος είναι κλειδωμένη.');
        if (current?.active_calculation_id) throw reconstructionError('PERIOD_CONTROL_CALCULATION_IN_PROGRESS', 409, 'Υπάρχει υπολογισμός σε εξέλιξη.');
        if (current?.last_historical_reconstruction_request_id === cleanRequestId &&
            ['AUTHORIZED', 'COMPLETED'].includes(current?.historical_reconstruction_status)) {
            if (current.last_historical_reconstruction_command_identity !== identity) throw reconstructionError('HISTORICAL_RECONSTRUCTION_REQUEST_CONFLICT', 409, 'Το request_id έχει διαφορετική εντολή.');
            return { record: current, idempotent: true };
        }
        const abandonedAuthorization = current?.historical_reconstruction_status === 'AUTHORIZED'
            ? current : null;
        let staleDetails = null;
        if (current?.historical_reconstruction_status === 'COMPLETED') {
            const fingerprints = await fingerprintResolver({ scope, session: dbSession });
            const unchanged = isHistoricalDependencyCurrent(current, fingerprints) &&
                current.historical_source_fingerprint === fingerprints.source_fingerprint &&
                current.historical_result_fingerprint === fingerprints.result_fingerprint;
            if (unchanged && !impact) {
                throw reconstructionError('HISTORICAL_RECONSTRUCTION_DEPENDENCY_CURRENT', 409,
                    'Η επανεκτίμηση σταμάτησε επειδή τα δεδομένα παραμένουν ίδια και δεν καταχωρίστηκε συγκεκριμένη επίπτωση νέων υπολογισμών. 1. Τεκμηριώστε τη διαφορά και τις επηρεαζόμενες ημέρες. 2. Υποβάλετε νέα ρητή εντολή για τη συγκεκριμένη περίοδο. Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: HISTORICAL_RECONSTRUCTION_DEPENDENCY_CURRENT.');
            }
            if (!unchanged) staleDetails = { previous_dependency_fingerprint: current.historical_dependency_fingerprint,
                current_dependency_fingerprint: fingerprints.dependency_fingerprint,
                previous_reconstruction_version: current.historical_reconstruction_version };
        }
        const nextVersion = Number(current?.historical_reconstruction_version || 0) + 1;
        await require('./employeeHistoryPeriodSerializationService').claimPeriodModelCompany({ periodControlModel, scope, session: dbSession });
        const eventType = nextVersion === 1 ? 'HISTORICAL_RECONSTRUCTION_OPEN' : 'HISTORICAL_RECONSTRUCTION_REASSESS';
        const deadline = new Date(Date.UTC(dateOnly(scope.period_end).getUTCFullYear(), dateOnly(scope.period_end).getUTCMonth() + 2, 0));
        const filter = current ? { ...scope, status: 'OPEN', version: current.version,
            active_calculation_id: mongoose.trusted({ $in: ['', null] }) } : { ...scope, _id: { $exists: false } };
        const set = { historical_reconstruction_status: 'AUTHORIZED',
            historical_reconstruction_pending_version: nextVersion,
            historical_reconstruction_pending_started_at: now,
            historical_reconstruction_pending_by_user_id: by.user_id,
            historical_reconstruction_pending_by_user_name: by.user_name,
            historical_reconstruction_pending_by_user_role: by.role,
            historical_reconstruction_pending_reason: cleanReason,
            last_historical_reconstruction_request_id: cleanRequestId,
            last_historical_reconstruction_command_identity: identity, updated_at: now };
        let updated;
        if (!current) {
            const docs = await periodControlModel.create([{ ...scope, status: 'OPEN', deadline, ...set,
                historical_reconstruction_version: 0,
                version: 1, write_fence_version: 0, created_at: now }], { session: dbSession }); updated = docs[0];
        } else updated = await periodControlModel.findOneAndUpdate(filter, { $set: set, $inc: { version: 1 } }, { new: true, session: dbSession });
        if (!updated) throw reconstructionError('HISTORICAL_RECONSTRUCTION_CONFLICT', 409, 'Η κατάσταση της περιόδου άλλαξε.');
        const auditDocuments = [];
        if (abandonedAuthorization) auditDocuments.push({ ...scope,
            event_type: 'HISTORICAL_RECONSTRUCTION_FAILED',
            actor_user_id: abandonedAuthorization.historical_reconstruction_pending_by_user_id,
            actor_user_name: abandonedAuthorization.historical_reconstruction_pending_by_user_name,
            actor_user_role: abandonedAuthorization.historical_reconstruction_pending_by_user_role,
            reason: abandonedAuthorization.historical_reconstruction_pending_reason || 'AUTHORIZATION_SUPERSEDED',
            reference_id: abandonedAuthorization.last_historical_reconstruction_request_id,
            details: { pending_reconstruction_version:
                abandonedAuthorization.historical_reconstruction_pending_version,
            error_code: 'AUTHORIZATION_SUPERSEDED' }, occurred_at: now });
        if (staleDetails) auditDocuments.push({ ...scope,
            event_type: 'HISTORICAL_RECONSTRUCTION_STALE', actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason,
            reference_id: cleanRequestId, details: staleDetails, occurred_at: now });
        auditDocuments.push({ ...scope, event_type: eventType, actor_user_id: by.user_id,
            actor_user_name: by.user_name, actor_user_role: by.role, reason: cleanReason,
            reference_id: cleanRequestId, details: { reconstruction_version: nextVersion,
                command_identity: identity, ...(impact ? { calculation_impact_evidence: impact,
                    target_calculation_semantics: require('../../utils/ergazomenoi/payrollCalculationSemantics').CALCULATION_SEMANTICS_VERSION } : {}) }, occurred_at: now });
        await auditModel.create(auditDocuments, { session: dbSession, ordered: true });
            return { record: updated, idempotent: false };
        });
    } catch (error) {
        if (error?.code && String(error.code).startsWith('HISTORICAL_')) throw error;
        if (error?.code === 11000 || error?.code === 112 || error?.codeName === 'WriteConflict' ||
            error?.errorLabels?.includes?.('TransientTransactionError')) {
            throw reconstructionError('HISTORICAL_RECONSTRUCTION_CONFLICT', 409,
                'Η κατάσταση της ιστορικής ανακατασκευής άλλαξε ταυτόχρονα.');
        }
        throw error;
    }
}
async function completeHistoricalReconstruction({ scope, calculationId, requestId, now = new Date(),
    periodControlModel = PeriodControlModel, auditModel = LifecycleAuditModel,
    prodhlomenaModel = ProdhlomenaOrariaModel, transactionRunner = transaction,
    fingerprintResolver = calculateHistoricalFingerprints }) {
    return transactionRunner(async (dbSession) => {
        const current = await periodControlModel.findOne({ ...scope, status: 'OPEN',
            historical_reconstruction_status: 'AUTHORIZED', active_calculation_id: calculationId,
            last_historical_reconstruction_request_id: requestId }).session(dbSession).lean();
        if (!current) throw reconstructionError('HISTORICAL_RECONSTRUCTION_OWNERSHIP_LOST', 409, 'Η εξουσιοδότηση ανακατασκευής δεν είναι πλέον ενεργή.');
        const fingerprints = await fingerprintResolver({ scope, prodhlomenaModel,
            session: dbSession });
        const completedVersion = Number(current.historical_reconstruction_pending_version || 0);
        if (completedVersion !== Number(current.historical_reconstruction_version || 0) + 1) {
            throw reconstructionError('HISTORICAL_RECONSTRUCTION_VERSION_CONFLICT', 409,
                'Η έκδοση της ανακατασκευής έχει αλλάξει.');
        }
        const updated = await periodControlModel.findOneAndUpdate({ ...scope, status: 'OPEN', version: current.version,
            historical_reconstruction_status: 'AUTHORIZED', active_calculation_id: calculationId,
            historical_reconstruction_pending_version: completedVersion }, { $set: {
            historical_reconstruction_status: 'COMPLETED', historical_reconstruction_completed_at: now,
            historical_reconstruction_version: completedVersion,
            historical_reconstruction_pending_version: 0,
            historical_reconstruction_started_at: current.historical_reconstruction_pending_started_at,
            historical_reconstruction_started_by_user_id: current.historical_reconstruction_pending_by_user_id,
            historical_reconstruction_started_by_user_name: current.historical_reconstruction_pending_by_user_name,
            historical_reconstruction_started_by_user_role: current.historical_reconstruction_pending_by_user_role,
            historical_reconstruction_reason: current.historical_reconstruction_pending_reason,
            historical_reconstruction_pending_started_at: null,
            historical_reconstruction_pending_by_user_id: null,
            historical_reconstruction_pending_by_user_name: '',
            historical_reconstruction_pending_by_user_role: '',
            historical_reconstruction_pending_reason: '',
            historical_source_fingerprint: fingerprints.source_fingerprint,
            historical_dependency_fingerprint: fingerprints.dependency_fingerprint,
            historical_holiday_dependency_fingerprint:
                fingerprints.holiday_dependency_fingerprint,
            historical_dependency_window_start: fingerprints.dependency_window_start,
            historical_dependency_window_end: fingerprints.dependency_window_end,
            historical_result_fingerprint: fingerprints.result_fingerprint, updated_at: now
        }, $inc: { version: 1 } }, { new: true, session: dbSession });
        if (!updated) throw reconstructionError('HISTORICAL_RECONSTRUCTION_CONFLICT', 409, 'Η ανακατασκευή άλλαξε ταυτόχρονα.');
        await auditModel.create([{ ...scope, event_type: 'HISTORICAL_RECONSTRUCTION_CALCULATION',
            actor_user_id: current.historical_reconstruction_pending_by_user_id,
            actor_user_name: current.historical_reconstruction_pending_by_user_name,
            actor_user_role: current.historical_reconstruction_pending_by_user_role,
            reason: current.historical_reconstruction_pending_reason, reference_id: requestId,
            details: { reconstruction_version: completedVersion,
                calculation_id: calculationId }, occurred_at: now }, { ...scope,
            event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE',
            actor_user_id: current.historical_reconstruction_pending_by_user_id,
            actor_user_name: current.historical_reconstruction_pending_by_user_name,
            actor_user_role: current.historical_reconstruction_pending_by_user_role,
            reason: current.historical_reconstruction_pending_reason, reference_id: requestId,
            details: { reconstruction_version: completedVersion,
                source_fingerprint: fingerprints.source_fingerprint,
                dependency_fingerprint: fingerprints.dependency_fingerprint,
                holiday_dependency_fingerprint: fingerprints.holiday_dependency_fingerprint,
                result_fingerprint: fingerprints.result_fingerprint,
                dependency_window_start: fingerprints.dependency_window_start,
                dependency_window_end: fingerprints.dependency_window_end }, occurred_at: now }],
        { session: dbSession, ordered: true });
        return { record: updated, fingerprints };
    });
}

async function failHistoricalReconstruction({ scope, requestId, calculationId = '', errorCode = '',
    now = new Date(), periodControlModel = PeriodControlModel, auditModel = LifecycleAuditModel,
    transactionRunner = transaction }) {
    const cleanRequestId = String(requestId || '').trim();
    return transactionRunner(async (dbSession) => {
        const current = await periodControlModel.findOne({ ...scope, status: 'OPEN',
            historical_reconstruction_status: 'AUTHORIZED',
            last_historical_reconstruction_request_id: cleanRequestId }).session(dbSession).lean();
        if (!current) return { recovered: false };
        const activeCalculationId = String(current.active_calculation_id || '');
        if ((calculationId && activeCalculationId !== calculationId) ||
            (!calculationId && activeCalculationId)) return { recovered: false };
        const completedVersion = Number(current.historical_reconstruction_version || 0);
        const restoredStatus = completedVersion > 0 ? 'COMPLETED' : '';
        const filter = { ...scope, status: 'OPEN', version: current.version,
            historical_reconstruction_status: 'AUTHORIZED',
            historical_reconstruction_pending_version: current.historical_reconstruction_pending_version,
            last_historical_reconstruction_request_id: cleanRequestId,
            active_calculation_id: activeCalculationId };
        const updated = await periodControlModel.findOneAndUpdate(filter, { $set: {
            historical_reconstruction_status: restoredStatus,
            historical_reconstruction_pending_version: 0,
            historical_reconstruction_pending_started_at: null,
            historical_reconstruction_pending_by_user_id: null,
            historical_reconstruction_pending_by_user_name: '',
            historical_reconstruction_pending_by_user_role: '',
            historical_reconstruction_pending_reason: '',
            last_historical_reconstruction_request_id: '',
            last_historical_reconstruction_command_identity: '',
            active_calculation_id: '', active_calculation_started_at: null, updated_at: now
        }, $inc: { version: 1, write_fence_version: activeCalculationId ? 1 : 0 } },
        { new: true, session: dbSession });
        if (!updated) throw reconstructionError('HISTORICAL_RECONSTRUCTION_RECOVERY_CONFLICT', 409,
            'Η κατάσταση της ανακατασκευής άλλαξε κατά την επαναφορά.');
        await auditModel.create([{ ...scope, event_type: 'HISTORICAL_RECONSTRUCTION_FAILED',
            actor_user_id: current.historical_reconstruction_pending_by_user_id,
            actor_user_name: current.historical_reconstruction_pending_by_user_name,
            actor_user_role: current.historical_reconstruction_pending_by_user_role,
            reason: current.historical_reconstruction_pending_reason || 'CALCULATION_FAILED',
            reference_id: cleanRequestId,
            details: { pending_reconstruction_version: current.historical_reconstruction_pending_version,
                calculation_id: activeCalculationId, error_code: String(errorCode || '') },
            occurred_at: now }], { session: dbSession });
        return { recovered: true, record: updated };
    });
}

module.exports = { FINGERPRINT_VERSION, EMPLOYMENT_CALCULATION_SEMANTICS_VERSION,
    SOURCE_FIELDS, DEPENDENCY_FIELDS, RESULT_FIELDS,
    dependencyWindow, fingerprintRows, projectionForHistoricalState, isPastDeadline,
    calculateHistoricalFingerprints, calculateHolidayDependencies,
    isHistoricalDependencyCurrent, assertLegacyRestWriteAllowed,
    authorizeHistoricalReconstruction,
    completeHistoricalReconstruction, failHistoricalReconstruction, reconstructionError };
