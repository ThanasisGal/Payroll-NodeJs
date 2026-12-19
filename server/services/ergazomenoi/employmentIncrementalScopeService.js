'use strict';

const mongoose = require('mongoose');
const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc, addDaysUtc } = require('../../utils/date/mondaySundayWeek');
const { finalizedEmployeeFilter } = require('../../utils/ergazomenoi/finalizedEmployeeFilter');
const { isDateWithinEmploymentReviewPeriod } = require('./apasxoliseisEmploymentPeriodScopeService');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const { buildHrSelectableLeaveCategoryQuery } = require('./apasxoliseisHrLeaveCategoryPolicyService');
const { preloadBorrowedEmploymentProfileContexts, employeeKey } = require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const { classifyInterimWeeks, interimError, interimFrozenRevision, interimWeekKey } = require('./employmentInterimScopeService');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const { CompaniesModel } = require('../../models/companies');
const { ArgiesModel, KathgoriesAdeiasModel } = require('../../models/stathera_arxeia');
const Policy = require('../../models/apasxoliseisCompanyPolicyRule');
const CanonicalDecision = require('../../models/apasxoliseisWeeklyCanonicalDecision');
const TransferExecution = require('../../models/apasxoliseisWeeklyRepoTransferExecution');
const { DECLARED_SCHEDULE_SOURCE_FIELDS } = require('./prodhlomenaOrariaSchedulePolicy');
const { DIGITAL_CARD_FIELDS } = require('./prodhlomenaOrariaCardsPolicy');
const { withoutReceivedLoans } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');

const revision = 1;
const extraDayFields = ('kathestos_apasxolhshs_hmeras hr_declared_leave adeia astheneia kathgoria_adeias ores_apoysias ' +
    'orphan_card_resolution zero_length_card_resolution hr_daily_actual_work_resolution is_locked apologistiko_biblio ' +
    'kathgoria_ergasias_apologistika repo_apologistika adeia_apologistika kathgoria_adeias_apologistika ' +
    'astheneia_apologistika apousia_apologistika argia_apologistika hmeres_apoysias_apologistika ' +
    'ores_ergasias_apologistika ores_apoysias_apologistika explicit_hourly_leave_hours ektakth_oroadeia_apologistika ' +
    'ektakta_diastimata_oroadeias_apologistika ores_ektakths_oroadeias_apologistika egkekrimenh_anaplhrosh_apologistika ' +
    'egkekrimenh_oroadeia_apologistika egkekrimena_diastimata_oroadeias_apologistika ' +
    'apo_ora_egkekrimenhs_oroadeias_apologistika eos_ora_egkekrimenhs_oroadeias_apologistika ' +
    'ores_nyxtas_apologistika ores_argion_prosayxhsh_apologistika ores_argion_ergasia_apologistika ' +
    'ores_paranomhs_yperorias_apologistika ores_paranomhs_yperorias_nyxtas_apologistika ' +
    'ores_paranomhs_yperorias_argion_apologistika ores_paranomhs_yperorias_argion_nyxtas_apologistika').split(' ');
const dayFields = ['_id', 'kodikos', 'hmeromhnia', ...DECLARED_SCHEDULE_SOURCE_FIELDS, ...DIGITAL_CARD_FIELDS,
    ...extraDayFields, ...['01', '02', '03'].flatMap(n => [
        `dialleima_apo_ora_${n}`, `dialleima_eos_ora_${n}`, `apo_ora_${n}_apologistika`, `eos_ora_${n}_apologistika`
    ])];
const dayProjection = [...dayFields, 'ergani_pipeline.cards_pending', 'ergani_pipeline.interim_review',
    'ergani_pipeline.interim_transfer', 'ergani_pipeline.interim.input_revision', 'ergani_pipeline.interim.available',
    'ergani_pipeline.interim.options', 'ergani_pipeline.interim.monthly_equivalent',
    'ergani_pipeline.interim.week_status', 'ergani_pipeline.interim.calculationId'].join(' ');
const toEnd = day => new Date(`${dateKeyUtc(day)}T23:59:59.999Z`);
const toStart = day => new Date(`${dateKeyUtc(day)}T00:00:00.000Z`);
const byId = { _id: 1 };
const material = (document, fields) => Object.fromEntries(fields.filter(field => Object.hasOwn(document, field))
    .map(field => [field, document[field]]));
const read = (query, session) => query.session(session).lean();
const overlaps = (start, end, from, through) => (!start || dateKeyUtc(start) <= through) && (!end || dateKeyUtc(end) >= from);

function groupBy(rows, key) {
    const groups = new Map();
    for (const row of rows) {
        const id = key(row);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(row);
    }
    return groups;
}

function dayInputs(row) {
    return [material(row, dayFields), row.ergani_pipeline?.cards_pending,
        row.ergani_pipeline?.interim_review, row.ergani_pipeline?.interim_transfer];
}

function calculationOptions(input) {
    return [parseInt(input?.proorh_proseleysh || 0, 10) || 0, parseInt(input?.proorhApoxorhsh_stathera || 0, 10) || 0];
}

function sourceChangedError(uncertain = false) {
    return interimError('EMPLOYMENT_CALCULATION_INPUTS_CHANGED',
        'Ο υπολογισμός σταμάτησε επειδή άλλαξαν τα στοιχεία εργασίας ή οι ρυθμίσεις κατά την εκτέλεση.',
        'Ελέγξτε τα νέα στοιχεία στο ίδιο παράρτημα και το ίδιο διάστημα.', { uncertain });
}

async function loadIncrementalScope({ scope, from, through, employeeCode, employeeCodes, loadFrozenContext,
    session = null, monthly = false, verifyMonthlyLoanCoverage = false }) {
    const { team, company_kod, ypokatasthma } = scope;
    const companyScope = { team, company_kod };
    const branch = { ...companyScope, ypokatasthma };
    const codeFilter = employeeCodes ? mongoose.trusted({ $in: employeeCodes }) : employeeCode;
    const employeeScope = { ...branch, ...(codeFilter ? { kodikos: codeFilter } : {}) };
    const first = dateKeyUtc(from);
    const last = dateKeyUtc(through);
    const weekStart = startOfWeekMondayUtc(from);
    const weekEnd = endOfWeekSundayUtc(through);
    const leading = dateKeyUtc(scope.period_start) === first && dateKeyUtc(weekStart) < first;
    const dayRange = { $gte: toStart(from), $lte: toEnd(through) };
    const calendarRange = { $gte: weekStart, $lte: toEnd(addDaysUtc(weekEnd, 1)) };
    const weekOverlap = { week_start: mongoose.trusted({ $lte: weekEnd }), week_end: mongoose.trusted({ $gte: weekStart }) };
    const companySelect = 'kod apasxolhsh_kata_tis_argies leitoyrgia_stis_mh_ypoxreotikes_argies apoysies_meionoyn_apodoxes ' +
        'xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta elegxos_ypopta_mikron_diastimaton_kartas ' +
        'poly_mikro_diastima_kartas_eos_lepta mikro_diastima_kartas_eos_lepta ' +
        'mikro_diastima_kartas_max_pososto_programmatos mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta';
    const queries = [
        () => read(ProdhlomenaOrariaModel.find(withoutReceivedLoans({ ...employeeScope, hmeromhnia: mongoose.trusted({ ...dayRange }) }))
            .select(dayProjection).sort({ kodikos: 1, hmeromhnia: 1, _id: 1 }), session),
        () => read(ErgazomenoiModel.find(finalizedEmployeeFilter(employeeScope)).sort(byId), session),
        () => read(CompaniesModel.findOne({ _id: company_kod, team }).select(companySelect), session),
        () => read(Policy.find({ ...companyScope, status: 'ACTIVE', effective_from: mongoose.trusted({ $lte: weekEnd }),
            $or: mongoose.trusted([{ effective_to: null }, { effective_to: mongoose.trusted({ $gte: weekStart }) }]) }).sort(byId), session),
        () => read(CanonicalDecision.find({ ...branch, decision_status: 'RECORDED', $or: mongoose.trusted([
            { ...weekOverlap, ...(codeFilter ? { employee_kodikos: codeFilter } : {}) },
            { reuse_scope: 'FUTURE_IDENTICAL', reuse_status: 'ACTIVE' }
        ]) }).sort(byId), session),
        () => read(TransferExecution.find({ ...branch, ...weekOverlap, execution_status: 'APPLIED',
            ...(codeFilter ? { employee_kodikos: codeFilter } : {}) }).sort(byId), session),
        () => read(KathgoriesAdeiasModel.find(buildHrSelectableLeaveCategoryQuery()).select('kodikos perigrafh').sort(byId), session),
        // Weekly illegal overtime also consumes the collective holiday flags of the branch.
        () => ProdhlomenaOrariaModel.distinct('hmeromhnia', { ...branch, hmeromhnia: mongoose.trusted({ ...dayRange }),
            $or: mongoose.trusted([{ argia: true }, { argia_apologistika: true }]) }).session(session)
    ];
    const loaded = [];
    if (session) for (const query of queries) loaded.push(await query());
    else loaded.push(...await Promise.all(queries.map(query => query())));
    const [allRows, employees, company, rules, decisions, transfers, categories, holidayRows] = loaded;
    const employeesByCode = groupBy(employees, row => row.kodikos);
    const loanCoverage = verifyMonthlyLoanCoverage ? await require('./employmentLoanTransferService')
        .loadMonthlyLoanCoverage({ connection: ProdhlomenaOrariaModel.db, scope, session }) : null;
    if (loanCoverage) {
        const seen = new Set();
        for (const row of [...allRows, ...loanCoverage]) {
            const day = dateKeyUtc(row.hmeromhnia);
            const key = JSON.stringify([row.kodikos, day]);
            if (seen.has(key)) {
                throw interimError('EMPLOYMENT_MONTH_DUPLICATE_DAY',
                    `Ο μηνιαίος υπολογισμός σταμάτησε επειδή υπάρχουν διπλές εγγραφές για ${row.kodikos}, ${day}.`,
                    'Ελέγξτε τις ημερήσιες εγγραφές της περιόδου.');
            }
            seen.add(key);
        }
    }
    const codes = [...employeesByCode.keys()];
    const borrowed = employees.some(employee => employee.afora_daneismo_ergazomenoy === true ||
        Boolean(employee.afm_daneizomenoy_ergodoth || employee.kodikos_ergazomenoy_alloy_ergodoth));
    const loadHistory = () => codes.length ? readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
        ...companyScope, kodikos: mongoose.trusted({ $in: codes })
    }).select('-updatedAt -__v').sort(byId).session(session).lean()) : [];
    const loadHolidays = () => company?.kod ? read(ArgiesModel.find({ team, company_kod: company.kod,
        hmeromhnia: mongoose.trusted(calendarRange) }).sort(byId), session) : [];
    const rows = allRows.filter(row => employeesByCode.get(row.kodikos)?.some(employee =>
        isDateWithinEmploymentReviewPeriod(row.hmeromhnia, employee)));
    const loadFrozen = () => leading && !monthly && loadFrozenContext
        ? loadFrozenContext({ scope, rows, from: weekStart, to: from, session }) : [];
    const [history, holidays, frozenRows] = session ? [await loadHistory(), await loadHolidays(), await loadFrozen()]
        : await Promise.all([loadHistory(), loadHolidays(), loadFrozen()]);
    const lending = borrowed ? await preloadBorrowedEmploymentProfileContexts({ team, employees, session }) : new Map();
    const lendingCompanies = [...new Set([...lending.values()].map(item => item.borrowingCompanyId).filter(Boolean))];
    const borrowingCalendar = new Map();
    for (const id of lendingCompanies) {
        const source = await read(CompaniesModel.findOne({ team, _id: id }).select(companySelect), session);
        const days = source?.kod ? await read(ArgiesModel.find({ team, company_kod: source.kod,
            hmeromhnia: mongoose.trusted({ ...calendarRange }) }).sort(byId), session) : [];
        borrowingCalendar.set(id, [source, days]);
    }
    const groups = groupBy(rows, interimWeekKey);
    const frozenGroups = groupBy(frozenRows, interimWeekKey);
    const historyByCode = groupBy(history, row => row.kodikos);
    const outsideDays = new Map();
    const detachedWeeks = [];
    if (verifyMonthlyLoanCoverage && leading) {
        const sunday = dateKeyUtc(endOfWeekSundayUtc(from));
        for (const [code, people] of employeesByCode) {
            if (people.length !== 1) continue;
            const cycles = buildEmploymentCycles({ currentEmployee: people[0], history: historyByCode.get(code) ?? [] });
            if (!cycles.length) continue;
            const days = [];
            for (let date = dateKeyUtc(weekStart); date <= sunday; date = dateKeyUtc(addDaysUtc(date, 1))) {
                if (!cycles.some(cycle => date >= cycle.hire_date && (!cycle.departure_date || date <= cycle.departure_date)))
                    days.push(date);
            }
            if (days.length) outsideDays.set(code, days);
            const priorDays = [];
            for (let date = dateKeyUtc(weekStart); date < first; date = dateKeyUtc(addDaysUtc(date, 1))) {
                if (!days.includes(date)) priorDays.push(date);
            }
            if (priorDays.length && days.filter(date => date >= first).length === Number(sunday.slice(8)) && people[0]._id) {
                detachedWeeks.push({ kodikos: code, employeeId: String(people[0]._id), outside: days, priorDays, cycles });
            }
        }
    }
    const decisionsByWeek = groupBy(decisions.filter(row => row.reuse_scope !== 'FUTURE_IDENTICAL'),
        row => `${row.employee_kodikos}|${dateKeyUtc(row.week_start)}`);
    const reusableDecisions = decisions.filter(row => row.reuse_scope === 'FUTURE_IDENTICAL');
    const transfersByWeek = groupBy(transfers, row => `${row.employee_kodikos}|${dateKeyUtc(row.week_start)}`);
    const collectiveHolidays = [...new Set(holidayRows.map(dateKeyUtc))].sort();
    const shared = interimFrozenRevision([revision, branch, company, categories]);
    const weekEnvironment = new Map();
    const personEvidence = new Map();
    const statuses = classifyInterimWeeks([...rows, ...frozenRows], last);
    const weeks = new Map();
    for (const [key, days] of groups) {
        const code = days[0].kodikos;
        const people = employeesByCode.get(code);
        const employee = people[0];
        const personHistory = historyByCode.get(code) || [];
        const borrowing = lending.get(employeeKey(employee));
        if (!personEvidence.has(code)) {
            personEvidence.set(code, interimFrozenRevision([
                people.map(({ updatedAt, __v, ...person }) => person), personHistory, borrowing
            ]));
        }
        const monday = dateKeyUtc(startOfWeekMondayUtc(days[0].hmeromhnia));
        const sunday = dateKeyUtc(endOfWeekSundayUtc(days[0].hmeromhnia));
        const followingMonday = dateKeyUtc(addDaysUtc(sunday, 1));
        if (!weekEnvironment.has(monday)) weekEnvironment.set(monday, interimFrozenRevision([
            rules.filter(rule => overlaps(rule.effective_from, rule.effective_to, monday, sunday)),
            reusableDecisions.filter(rule => overlaps(rule.reuse_effective_from, rule.reuse_effective_to, monday, sunday)),
            holidays.filter(holiday => overlaps(holiday.hmeromhnia, holiday.hmeromhnia, monday, followingMonday)),
            collectiveHolidays.filter(day => day >= monday && day <= followingMonday)
        ]));
        const previous = frozenGroups.get(key) || [];
        const status = statuses.get(key);
        const [borrowingCompany, borrowingHolidays] = borrowingCalendar.get(borrowing?.borrowingCompanyId) || [];
        const approvalContext = interimFrozenRevision([shared, key, personEvidence.get(code), weekEnvironment.get(monday), previous,
            borrowingCompany, borrowingHolidays?.filter(holiday => overlaps(holiday.hmeromhnia, holiday.hmeromhnia, monday, followingMonday))]);
        const context = interimFrozenRevision([approvalContext, decisionsByWeek.get(key), transfersByWeek.get(key)]);
        const inputRevision = interimFrozenRevision([context, days.map(dayInputs), status]);
        const reusable = !borrowed && people.length === 1 && days.every(day => day.ergani_pipeline?.cards_pending === false);
        const regularHistory = personHistory.length === 1 &&
            dateKeyUtc(personHistory[0].hmeromhnia_isxyos_oron_ergasias_apo) <= dateKeyUtc(scope.period_start) &&
            !personHistory[0].hmeromhnia_isxyos_oron_ergasias_eos && personHistory[0].afora_allagh_oron_ergasias === true;
        weeks.set(key, { key, days, employee, approvalContext, inputRevision, status, reusable,
            monthlyEquivalent: reusable && regularHistory && status === 'COMPLETE' && monday >= first && sunday <= last &&
                !decisionsByWeek.has(key) && !transfersByWeek.has(key) && !reusableDecisions.length &&
                !collectiveHolidays.some(day => day >= monday && day <= followingMonday) &&
                !holidays.some(holiday => overlaps(holiday.hmeromhnia, holiday.hmeromhnia, monday, followingMonday)) &&
                days.every(day => day.is_locked !== true && !day.ergani_pipeline?.interim_review &&
                    !day.ergani_pipeline?.interim_transfer), previous });
    }
    const sourceRevision = interimFrozenRevision([
        ...[...weeks].map(([key, week]) => [key, week.inputRevision]),
        ...(detachedWeeks.length ? [['detachedWeeks', detachedWeeks]] : [])
    ]);
    const loanRevision = loanCoverage?.length ? [interimFrozenRevision(loanCoverage.sort((a, b) =>
        String(a._id).localeCompare(String(b._id))))] : [];
    const monthlyRevision = monthly && interimFrozenRevision([shared, [...personEvidence], rules, holidays, [...borrowingCalendar],
        rows.map(row => [String(row._id), row.kodikos, dateKeyUtc(row.hmeromhnia),
            ...DECLARED_SCHEDULE_SOURCE_FIELDS.filter(field => field !== 'argia' && field !== 'perigrafh_argias')
                .map(field => row[field]), ...DIGITAL_CARD_FIELDS.map(field => row[field]), row.ergani_pipeline?.cards_pending]),
        ...loanRevision, ...(detachedWeeks.length ? [detachedWeeks] : [])]);
    return { rows, weeks, frozenRows, sourceRevision, monthlyRevision, collectiveHolidays, employees, loanCoverage,
        outsideDays, detachedWeeks };
}

function assertMonthlyCoverage(scope, inputs) {
    const datesByCode = groupBy([...inputs.rows, ...(inputs.loanCoverage || [])], row => row.kodikos);
    for (const employee of inputs.employees) {
        const dates = new Set((datesByCode.get(employee.kodikos) || []).filter(row =>
            !row.employee_id || String(employee._id) === row.employee_id).map(row => dateKeyUtc(row.hmeromhnia)));
        for (let date = scope.period_start; date <= scope.period_end; date = addDaysUtc(date, 1)) {
            if (isDateWithinEmploymentReviewPeriod(date, employee) && !dates.has(dateKeyUtc(date))) {
                throw interimError('EMPLOYMENT_MONTH_COVERAGE_INCOMPLETE',
                    'Ο μηνιαίος υπολογισμός ή η πιστοποίηση σταμάτησε επειδή λείπει τουλάχιστον μία ημέρα εργαζομένου στη συγκεκριμένη περίοδο.',
                    'Ελέγξτε τη λήψη Προδηλωμένων και Καρτών για όλες τις ημέρες του μήνα.');
            }
        }
    }
}

function currentProjection(row, week, options) {
    const snapshot = row.ergani_pipeline?.interim;
    return Boolean(week && snapshot?.calculationId && snapshot.input_revision === week.inputRevision &&
        (!options || JSON.stringify(snapshot.options) === JSON.stringify(options)));
}

function selectWeeks(scope, options, { monthly = false } = {}) {
    const dirty = new Set();
    const reused = new Set();
    for (const [key, week] of scope.weeks) {
        if (week.reusable && (!monthly || week.monthlyEquivalent) && week.days.every(row => currentProjection(row, week, options) &&
            (!monthly || row.ergani_pipeline.interim.monthly_equivalent === true))) reused.add(key);
        else dirty.add(key);
    }
    return { dirty, reused };
}

module.exports = { assertMonthlyCoverage, calculationOptions, currentProjection, loadIncrementalScope, selectWeeks, sourceChangedError };
