'use strict';

const mongoose = require('mongoose');
const { CompaniesModel } = require('../../models/companies');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel,
    ErgazomenoiErganhModel } = require('../../models/ergazomenoi');
const PeriodControl = require('../../models/apasxoliseisPeriodControl');
const FrozenSnapshot = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../models/apasxoliseisPeriodCorrectiveCase');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { finalizedEmployeeFilter } = require('../../utils/ergazomenoi/finalizedEmployeeFilter');
const { dateKeyUtc: dateKey } = require('../../utils/date/mondaySundayWeek');
const { addDays, instant, localBoundary } = require('./employmentTimeIntervals');
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const { resolveEffectiveEmploymentProfileForReviewDate, preloadBorrowedEmploymentProfileContexts,
    employeeKey } = require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const { validateSnapshot } = require('./authoritativeCrossPeriodRowsService');
const { readFrozenDailySlices } = require('./employmentFrozenSnapshotStorageService');
const { projectCorrectiveReviewGroup } = require('./employmentCorrectiveSnapshotOverlayService');
const { flattenPayloadFacts, validatePayloadSchema, LEGAL_OVERTIME_FIELDS } = require('./wtoOvertimeSubmissionService');
const { resolveArrangementContext } = require('./apasxoliseisEffectiveHolidayContextProviderService');
const { scheduledWorkingDay } = require('./apasxoliseisApprovedHourlyLeaveService');
const { withCurrentCompanyDefaults, FIELD: companyToleranceField } = require('./correctiveHistoricalPolicyService');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');

const realModels = { companies: CompaniesModel, employees: ErgazomenoiModel, history: IstorikoProslhpseonAllagonModel,
    schedule: ProdhlomenaOrariaModel, periods: PeriodControl, frozen: FrozenSnapshot, corrections: Corrective,
    protocols: ErgazomenoiErganhModel };
const illegalOvertimeFields = LEGAL_OVERTIME_FIELDS.map(field => field.replace('nominhs', 'paranomhs'));
const selectedDayFields = [
    'team', 'company_kod', 'ypokatasthma', 'kodikos', 'hmeromhnia', 'ergani_pipeline.cards_pending',
    'ergani_pipeline.employment_loan', 'is_locked', 'employment_time_result',
    'kathgoria_ergasias', 'kathgoria_ergasias_apologistika', 'repo', 'repo_apologistika', 'argia', 'argia_apologistika',
    'adeia_apologistika', 'kathgoria_adeias_apologistika',
    'cards_ores_ergasias', 'orphan_card_resolution', 'zero_length_card_resolution', 'hr_daily_actual_work_resolution',
    'egkekrimenh_oroadeia_apologistika', 'egkekrimenh_anaplhrosh_apologistika', 'ores_ergasias',
    'apo_ora_yperories', 'eos_ora_yperories', ...LEGAL_OVERTIME_FIELDS, ...illegalOvertimeFields,
    ...['01', '02', '03'].flatMap(slot => ['apo', 'eos'].flatMap(edge => [
        `${edge}_ora_${slot}`, `cards_${edge}_ora_${slot}`, `dialleima_${edge}_ora_${slot}`, `${edge}_ora_${slot}_apologistika`
    ]))
].join(' ');
const payableDayFields = ' adeia kathgoria_adeias hr_declared_leave ' +
    'astheneia astheneia_apologistika apousia_apologistika ores_apoysias explicit_hourly_leave_hours ' +
    'egkekrimena_diastimata_oroadeias_apologistika ektakth_oroadeia_apologistika ' +
    'ektakta_diastimata_oroadeias_apologistika ores_ektakths_oroadeias_apologistika ' +
    'ergani_pipeline.calculation_pending compensation_breakdown_apologistika.payable ' +
    'ores_pragmatikhs_ergasias_apologistika ores_ergasias_apologistika';
const trustedIn = values => mongoose.trusted({ $in: values });
const employerKey = row => String(row.company_kod);
const personKey = row => JSON.stringify([employerKey(row), String(row.kodikos)]);
const branchKey = row => JSON.stringify([employerKey(row), String(row.ypokatasthma)]);
const rowKey = row => JSON.stringify([personKey(row), String(row.ypokatasthma), dateKey(row.hmeromhnia)]);
const ref = row => String(row?._id ?? '');
const isBusinessError = error => error?.statusCode === 409;
const validAfm = value => /^\d{9}$/.test(value || '') && value !== '000000000';
const startDate = day => new Date(day + 'T00:00:00.000Z');
const endDate = day => new Date(day + 'T23:59:59.999Z');

async function inParallel(functions, session) {
    if (!session) return Promise.all(functions.map(work => work()));
    const results = [];
    for (const work of functions) results.push(await work());
    return results;
}

function read(query, session, fields) {
    if (fields) query.select(fields);
    if (session) query.session(session);
    return query.lean();
}

function coveringControls(controls, date) {
    return (controls ?? []).filter(control => date >= dateKey(control.period_start) && date <= dateKey(control.period_end));
}

function matchingSnapshot(control, document) {
    return document && ref(document) === String(control.frozen_snapshot_id) &&
        document.frozen_snapshot_fingerprint === control.frozen_snapshot_fingerprint &&
        ['team', 'company_kod', 'ypokatasthma', 'period_start', 'period_end'].every(field => {
            const normalize = field.startsWith('period_') ? dateKey : String;
            return normalize(control[field]) === normalize(document[field]) &&
                normalize(control[field]) === normalize(document.storage_manifest.structure?.scope?.[field]);
        }) && document.snapshot_schema_version === 'employment-period-frozen:v3';
}

async function composeFrozenRows({ controls, documents, corrections, identities, models, first, through, session, asOf }) {
    const codesByCompany = Map.groupBy(identities, employerKey);
    const byId = new Map(documents.map(doc => [ref(doc), doc]));
    const correctionsByBaseline = Map.groupBy(corrections, item => String(item.baseline_snapshot_reference));
    const multipartRequests = [];
    const snapshots = new Map();
    for (const control of controls) {
        const document = byId.get(String(control.frozen_snapshot_id));
        const codes = new Set((codesByCompany.get(employerKey(control)) ?? []).map(row => String(row.kodikos)));
        if (!codes.size || !document || document.finalized_at && new Date(document.finalized_at).getTime() > asOf * 1000) continue;
        if (document.storage_manifest) {
            if (matchingSnapshot(control, document))
                multipartRequests.push({ document, employeeCodes: codes, from: first, through });
            continue;
        }
        try {
            const snapshot = validateSnapshot(document, control);
            snapshots.set(ref(document), snapshot.daily_results);
        } catch (error) { if (!isBusinessError(error)) throw error; }
    }
    const multipart = await readFrozenDailySlices(models.frozen.db, multipartRequests, session);
    for (const [id, rows] of multipart.slices) snapshots.set(id, rows);

    const verified = new Map();
    const seenControls = new Set();
    for (const control of controls) {
        const id = String(control.frozen_snapshot_id);
        if (seenControls.has(id)) { verified.delete(id); continue; }
        seenControls.add(id);
        const snapshotRows = snapshots.get(id);
        if (!snapshotRows) continue;
        const codes = new Set((codesByCompany.get(employerKey(control)) ?? []).map(row => String(row.kodikos)));
        const from = [first, dateKey(control.period_start)].sort().at(-1);
        const end = [through, dateKey(control.period_end)].sort()[0];
        let rows = snapshotRows.filter(row => codes.has(String(row.kodikos)) &&
            dateKey(row.hmeromhnia) >= from && dateKey(row.hmeromhnia) <= end);
        let source = { kind: 'VERIFIED_FROZEN', snapshot: id, fingerprint: control.frozen_snapshot_fingerprint };
        const eligible = (correctionsByBaseline.get(id) ?? []).filter(item =>
            item.status === 'CLOSED' && item.team === control.team && branchKey(item) === branchKey(control) &&
            dateKey(item.period_start) === dateKey(control.period_start) && dateKey(item.period_end) === dateKey(control.period_end) &&
            item.baseline_fingerprint === control.frozen_snapshot_fingerprint &&
            new Date(item.closed_at).getTime() <= asOf * 1000);
        const [latest, contender] = eligible;
        if (latest) {
            const closed = new Date(latest.closed_at).getTime();
            if (!(closed > 0) || contender && closed === new Date(contender.closed_at).getTime() ||
                !latest.corrected_result?.daily_results || latest.corrected_storage && !latest.corrected_storage.slice_sha256) continue;
            try {
                const copy = { ...latest };
                await projectCorrectiveReviewGroup(copy, byId.get(id), rows, codes, from, end);
                rows = copy.corrected_result.daily_results;
                source = { ...source, correction: ref(latest), correctionFingerprint: latest.corrected_result_fingerprint };
            } catch (error) { if (!isBusinessError(error)) throw error; else continue; }
        }
        const byDay = new Map();
        for (const row of rows) {
            if (String(row.ypokatasthma) !== String(control.ypokatasthma) ||
                row.company_kod != null && employerKey(row) !== employerKey(control) ||
                row.team != null && row.team !== control.team) {
                byDay.clear();
                break;
            }
            const key = rowKey({ ...row, company_kod: control.company_kod });
            if (byDay.has(key)) { byDay.clear(); break; }
            byDay.set(key, { row: { ...row, company_kod: control.company_kod }, source });
        }
        verified.set(id, byDay);
    }
    return verified;
}

function clockSpan(fact) {
    if (!fact.date || !/^\d{2}:\d{2}$/.test(fact.from) || !/^\d{2}:\d{2}$/.test(fact.to) || fact.from === fact.to)
        return null;
    const endDay = fact.to < fact.from ? addDays(fact.date, 1) : fact.date;
    const timestamp = (day, clock) => {
        const start = localBoundary(day, 0), end = localBoundary(addDays(day, 1), 0);
        return end - start === 86400 ? start + Number(clock.slice(0, 2)) * 3600 + Number(clock.slice(3)) * 60 : null;
    };
    const start = timestamp(fact.date, fact.from), end = timestamp(endDay, fact.to);
    return start == null || end == null ? null : { start, end };
}

function submissionSpans(records, afms, environment, first, through, asOf) {
    const byAfm = new Map();
    for (const record of records) {
        if (record.environment !== environment || record.submission_status !== 'SUCCESS' ||
            record.is_final !== true || record.is_temporary === true || record.document_status !== 'ACTIVE' ||
            record.is_cancelled === true || record.reconciliation_required === true || !record.protocol ||
            record.cancelled_at || record.cancelled_protocol || record.submission_code !== 'WTOOvA') continue;
        const received = new Date(record.submit_date).getTime() / 1000;
        if (!(received > 0 && received <= asOf && Number.isSafeInteger(received))) continue;
        let facts;
        try {
            // The canonical submission service currently supports original WTOOvA
            // payloads. Revision-linked records need a certified lineage reader.
            if (validatePayloadSchema(record.request_payload).length) continue;
            const form = record.request_payload.WTOS.WTO[0];
            if (String(form.f_aa_pararthmatos).padStart(4, '0') !==
                String(record.ypokatasthma_kodikos).padStart(4, '0')) continue;
            facts = flattenPayloadFacts(record.request_payload);
        } catch { continue; }
        for (const fact of facts) {
            if (!afms.has(fact.afm) || fact.date < first || fact.date > through || fact.type !== 'ΥΠ') continue;
            const span = clockSpan(fact);
            if (!span) continue;
            const item = { ...span, date: fact.date, received, mode: 'RETROSPECTIVE', active: true,
                sourceRef: ref(record), protocol: String(record.protocol) };
            if (!byAfm.has(fact.afm)) byAfm.set(fact.afm, []);
            byAfm.get(fact.afm).push(item);
        }
    }
    for (const [afm, spans] of byAfm) {
        const exact = new Map();
        for (const item of spans.sort((a, b) => a.received - b.received || a.sourceRef.localeCompare(b.sourceRef))) {
            const key = `${item.start}|${item.end}`;
            if (!exact.has(key)) exact.set(key, item);
        }
        const sorted = [...exact.values()].sort((a, b) => a.start - b.start || a.end - b.end);
        // Ambiguous active overlaps cannot be attributed to an exact declaration.
        let previousMax = -Infinity;
        byAfm.set(afm, sorted.filter((item, index) => {
            const overlapsPrior = previousMax > item.start;
            previousMax = Math.max(previousMax, item.end);
            return !overlapsPrior && !(sorted[index + 1]?.start < item.end);
        }));
    }
    return byAfm;
}

function annualFact({ row, source }) {
    const contract = row.employment_time_result;
    const legal = Object.fromEntries(LEGAL_OVERTIME_FIELDS.filter(field => typeof row[field] === 'number')
        .map(field => [field, row[field]]));
    const illegal = Object.fromEntries(illegalOvertimeFields.filter(field => typeof row[field] === 'number')
        .map(field => [field, row[field]]));
    return { date: dateKey(row.hmeromhnia), branch: String(row.ypokatasthma), source,
        recordedHours: { legal, illegal },
        actualOvertimeSeconds: contract?.unit === 'seconds' ? contract.overtime?.durationSeconds ?? null : null,
        secondsByLegalStatus: contract?.unit === 'seconds' ? contract.overtime?.byStatus ?? null : null,
        annualLimitConsumptionSeconds: null };
}

async function loadEmploymentTimeEvidence({ scope, employeeCodes, from, through, asOf,
    models = {}, session = null, environment, calculatePayableEvidence, payableOnly = false,
    includeCompanySettings = false, onBatchRead = () => {} }) {
    const storage = { ...realModels, ...models };
    const team = scope.team;
    const company = String(scope.company_kod);
    const branch = scope.ypokatasthma;
    asOf = instant(asOf);
    if (!team || !mongoose.isValidObjectId(company) || !branch || !dateKey(from) || !dateKey(through) || through < from ||
        addDays(from, 370) < through || !Array.isArray(employeeCodes)) throw new TypeError('EMPLOYMENT_TIME_EVIDENCE_SCOPE_REQUIRED');
    const codes = [...new Set(employeeCodes.map(String))];
    if (!codes.length) return new Map();
    const first = payableOnly ? from : [from.slice(0, 4) + '-01-01', addDays(from, -1)].sort()[0];
    const dateRange = { $gte: startDate(first), $lte: endDate(through) };
    const periodRange = { period_start: mongoose.trusted({ $lte: endDate(through) }),
        period_end: mongoose.trusted({ $gte: startDate(first) }) };
    const query = (name, filter, fields, configure = query => query) => {
        onBatchRead(name);
        const q = storage[name].find(filter);
        configure(q);
        return read(q, session, fields);
    };
    const [companyRows, authorized] = await inParallel([
        () => query('companies', { team, _id: company }, calculatePayableEvidence
            ? `afm apoysies_meionoyn_apodoxes ${companyToleranceField}` : 'afm'),
        () => query('employees', finalizedEmployeeFilter({ team, company_kod: company, ypokatasthma: branch,
            kodikos: trustedIn(codes) }))
    ], session);
    const afms = new Set(authorized.map(row => row.afm).filter(validAfm));
    const payableCompanySettings = calculatePayableEvidence && companyRows.length === 1
        ? withCurrentCompanyDefaults(companyRows[0]) : null;
    const legalAfm = !payableOnly && companyRows.length === 1 && validAfm(companyRows[0].afm) ? companyRows[0].afm : null;
    const companies = legalAfm ? await query('companies', { team, afm: legalAfm }, '_id') : [];
    const companyIds = [...new Set([company, ...companies.map(ref)])];
    const relations = !payableOnly && afms.size ? await query('employees', finalizedEmployeeFilter({
        team, company_kod: trustedIn(companyIds), afm: trustedIn([...afms])
    }), 'company_kod kodikos ypokatasthma afm') : [];
    const identities = [...new Map([...authorized, ...relations].map(row => [ref(row), row])).values()];
    if (!authorized.length) return new Map();
    const groups = Map.groupBy(identities, employerKey);
    const scheduleFilter = [...groups].map(([company_kod, members]) => ({
        company_kod, kodikos: trustedIn([...new Set(members.map(member => member.kodikos))])
    }));
    const historyRead = () => {
        onBatchRead('history');
        const q = storage.history.find({ team, company_kod: company,
            kodikos: trustedIn([...new Set(authorized.map(row => row.kodikos))]) }).sort({ _id: 1 });
        return readOperationalHistory(read(q, session));
    };
    const [schedule, controls, history, declarations] = await inParallel([
        () => query('schedule', { team, $or: scheduleFilter, hmeromhnia: mongoose.trusted(dateRange) },
            calculatePayableEvidence ? selectedDayFields + payableDayFields : selectedDayFields),
        () => query('periods', { team, company_kod: trustedIn(companyIds), status: 'FINALIZED', ...periodRange }),
        historyRead,
        () => !payableOnly && environment && afms.size ? query('protocols', { team, companykod_object: trustedIn(companyIds),
            submission_code: 'WTOOvA', environment, $or: [
                { employment_period_start: mongoose.trusted({ $lte: endDate(through) }),
                    employment_period_end: mongoose.trusted({ $gte: startDate(first) }) },
                { employment_period_start: null }, { employment_period_end: null }] },
        'companykod_object ypokatasthma_kodikos submission_code environment protocol submit_date request_payload ' +
            'submission_status document_status is_final is_temporary is_cancelled cancelled_protocol cancelled_at reconciliation_required') : []
    ], session);
    const ids = [...new Set(controls.map(control => control.frozen_snapshot_id).filter(Boolean).map(String))];
    const [documents, corrections] = ids.length ? await inParallel([
        () => query('frozen', { team, company_kod: trustedIn(companyIds), _id: trustedIn(ids) }, undefined,
            q => q.mongooseOptions({ employmentFrozenEnvelopeOnly: true })),
        () => query('corrections', { team, company_kod: trustedIn(companyIds), baseline_snapshot_reference: trustedIn(ids),
            status: 'CLOSED' }, 'team company_kod ypokatasthma period_start period_end status closed_at result_version ' +
            'baseline_snapshot_reference baseline_fingerprint corrected_result corrected_result_fingerprint corrected_storage',
        q => {
            q.mongooseOptions({ employmentCorrectiveEnvelopeOnly: true });
            q.sort({ closed_at: -1, _id: -1 });
        })
    ], session) : [[], []];
    const verified = await composeFrozenRows({ controls, documents, corrections, identities, models: storage, first, through, session, asOf });
    const controlsByBranch = Map.groupBy(controls, branchKey);
    const effectiveRows = new Map([...verified.values()].flatMap(byDay => [...byDay]));
    for (const row of schedule) {
        const date = dateKey(row.hmeromhnia);
        if (coveringControls(controlsByBranch.get(branchKey(row)), date).length) continue;
        const key = rowKey(row);
        if (effectiveRows.has(key)) {
            effectiveRows.set(key, { row, source: { kind: 'UNVERIFIED_DUPLICATE' } });
        } else effectiveRows.set(key, { row, source: { kind: 'OPEN', reference: ref(row) } });
    }
    const effectiveByPerson = Map.groupBy([...effectiveRows.values()].filter(item =>
        coveringControls(controlsByBranch.get(branchKey(item.row)), dateKey(item.row.hmeromhnia)).length <= 1),
    item => personKey(item.row));
    const peopleByAfm = Map.groupBy(identities.filter(row => validAfm(row.afm)), row => row.afm);
    const historyByCode = Map.groupBy(history, item => item.kodikos);
    const borrow = await preloadBorrowedEmploymentProfileContexts({ team, employees: authorized,
        models: { companiesModel: storage.companies, employeeModel: storage.employees, historyModel: storage.history }, session });
    const coverage = submissionSpans(declarations, afms, environment, first, through, asOf);
    const output = new Map();
    for (const [code, people] of Map.groupBy(authorized, row => row.kodikos)) {
        if (people.length !== 1) continue;
        const employee = people[0];
        const normalHistory = historyByCode.get(code) ?? [];
        const borrowedContext = borrow.get(employeeKey(employee));
        let payableCycles = [];
        const contractCalendar = !payableOnly && through >= '2026-11-01';
        if (payableCompanySettings || contractCalendar) {
            try { payableCycles = buildEmploymentCycles({ currentEmployee: employee, history: normalHistory }); }
            catch (error) { if (!isBusinessError(error)) throw error; }
        }
        const relatedKeys = new Set((peopleByAfm.get(employee.afm) ?? [employee]).map(personKey));
        const own = effectiveByPerson.get(personKey(employee)) ?? [];
        const ownDays = own.filter(item => item.row.ypokatasthma === branch);
        const contextualByDate = new Map();
        const frozenControls = controlsByBranch.get(branchKey(employee));
        // Reserve even a missing or unverifiable finalized day, so a live row
        // cannot be substituted for an unavailable certified result.
        for (const control of frozenControls ?? []) {
            const lower = [addDays(from, -1), dateKey(control.period_start)].sort().at(-1);
            const upper = [through, dateKey(control.period_end)].sort()[0];
            for (let day = lower; day <= upper; day = addDays(day, 1)) {
                const value = contextualByDate.has(day) ? 'FINALIZED_CONTROL_OVERLAP' : 'FROZEN_EVIDENCE_UNVERIFIED';
                contextualByDate.set(day, { blocked: value });
            }
        }
        for (const { row, source } of ownDays) {
            const date = dateKey(row.hmeromhnia);
            if (date < addDays(from, -1) || date > through || isReceivedLoan(row)) continue;
            if (source.kind === 'VERIFIED_FROZEN') {
                if (contextualByDate.get(date)?.blocked !== 'FINALIZED_CONTROL_OVERLAP')
                    contextualByDate.set(date, { row, source, profile: row.effective_profile_resolved });
                continue;
            }
            if (source.kind !== 'OPEN') { contextualByDate.set(date, { blocked: 'DUPLICATE_ACTIVE_DAY' }); continue; }
            const profile = resolveEffectiveEmploymentProfileForReviewDate({ reviewDate: date, normalEmployee: employee,
                normalHistory, borrowedContext });
            let payable;
            if (payableCompanySettings && date >= from && payableCycles.some(cycle => date >= cycle.hire_date &&
                (!cycle.departure_date || date <= cycle.departure_date)) && row.is_locked !== true &&
                row.ergani_pipeline?.cards_pending === false && !profile?.resolution_blocked && !profile?.history_terms_unavailable) {
                try {
                    const arrangement = resolveArrangementContext({ employee, reviewDate: date, normalHistory,
                        borrowedContext, scheduledWorkingDay: scheduledWorkingDay(row) });
                    payable = await calculatePayableEvidence({ row, profile, arrangement, companySettings: payableCompanySettings });
                } catch (error) { if (!isBusinessError(error)) throw error; }
            }
            contextualByDate.set(date, { row, source, profile, ...(payable ? { payable } : {}) });
        }
        const spans = coverage.get(employee.afm) ?? [];
        const dateReference = date => ({
            date, reference: contextualByDate.get(date)?.source?.reference ?? null,
            rest: 'UNKNOWN', timeLimits: 'UNKNOWN', mode: 'UNKNOWN', approvalsComplete: false
        });
        const annualRows = [...relatedKeys].flatMap(key => (effectiveByPerson.get(key) ?? [])
            .filter(item => item.source.kind !== 'UNVERIFIED_DUPLICATE' && !isReceivedLoan(item.row) &&
                dateKey(item.row.hmeromhnia) < from).map(annualFact));
        const annualHistory = [...Map.groupBy(annualRows, fact => fact.date)].map(([date, facts]) =>
            facts.length === 1 ? facts[0] : { date, status: 'MULTIPLE_ESTABLISHMENT_OBSERVATIONS',
                observations: facts, actualOvertimeSeconds: null, annualLimitConsumptionSeconds: null });
        const annualCoverageByYear = new Map([...new Set(annualHistory.map(fact => fact.date.slice(0, 4)))].sort()
            .map(year => [year, { status: 'UNKNOWN', usedSeconds: null }]));
        for (let year = Number(from.slice(0, 4)); year <= Number(through.slice(0, 4)); year++)
            if (!annualCoverageByYear.has(String(year))) annualCoverageByYear.set(String(year), { status: 'UNKNOWN', usedSeconds: null });
        output.set(String(code), { contextualByDate, annualHistory, annualCoverageByYear,
            ...(contractCalendar && payableCycles.length && { employmentCycles: payableCycles }),
            ...(includeCompanySettings ? { companySettings: payableCompanySettings } : {}),
            sources: { employer: legalAfm ? 'MATCHED_TAX_ID' : 'SCOPED_COMPANY_ONLY',
                declarations: environment ? 'VERIFIED_MATCHES_ONLY' : 'UNVERIFIED_ENVIRONMENT',
                declarationMode: 'UNKNOWN', specialApprovals: 'UNKNOWN', legalRestCompliance: 'UNKNOWN' },
            overtime: { declarations: spans, days: [...contextualByDate.keys()].filter(date => date >= from).map(dateReference),
                approvals: [], annual: [] } });
    }
    return output;
}

module.exports = { loadEmploymentTimeEvidence };
