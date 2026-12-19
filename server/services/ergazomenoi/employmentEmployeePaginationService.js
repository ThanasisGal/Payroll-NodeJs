'use strict';

const mongoose = require('mongoose');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { addDaysUtc, dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { finalizedEmployeeFilter } = require('../../utils/ergazomenoi/finalizedEmployeeFilter');

const limits = new Set(['10', '20', '30', '40', '50', '100', '200', '500', 'all']);
const workerBatchSize = 100;

function groupError(code, reason) {
    return Object.assign(new Error(`${reason} 1. Ανανεώστε την αναζήτηση ή την προεπισκόπηση. ` +
        `2. Ελέγξτε την ομάδα εργαζομένων και τις ημερομηνίες. Δεν αποθηκεύτηκε αλλαγή σε αυτό το βήμα. Κωδικός αναφοράς: ${code}.`),
    { code, statusCode: 409 });
}

function employeeGroupOptions(input, { fullGroup = false } = {}) {
    if (input.employee_limit === undefined) return null;
    const requested = String(input.employee_limit);
    const page = Number(input.employee_page ?? 1);
    const window = fullGroup ? 1 : Number(input.employee_window ?? 1);
    if (!limits.has(requested) || !Number.isSafeInteger(page) || page < 1 ||
        !Number.isSafeInteger(window) || window < 1 || requested !== 'all' && window !== 1) {
        throw groupError('EMPLOYMENT_EMPLOYEE_GROUP_INVALID', 'Η ενέργεια σταμάτησε επειδή η ομάδα εργαζομένων δεν είναι έγκυρη.');
    }
    return { requested, page, window, fullGroup, expected: input.employee_population || '' };
}

function employeeReviewGroupOptions(input, { finalized = false } = {}) {
    if (input.employee_limit !== 'auto') return employeeGroupOptions(input);
    const from = dateKeyUtc(input.apo_hmeromhnia);
    const through = dateKeyUtc(input.eos_hmeromhnia);
    const shortRange = from && through && from <= through && through <= dateKeyUtc(addDaysUtc(from, 6));
    return employeeGroupOptions({ ...input, employee_limit: finalized || shortRange ? '200' : '50' });
}

function selectEmployeeGroup(identities, options, context) {
    const entries = [...identities].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    const population = hashCanonical([context, options.requested, entries]);
    if ((options.page > 1 || options.window > 1 || options.expected) && options.expected !== population) {
        throw groupError('EMPLOYMENT_EMPLOYEE_POPULATION_CHANGED', 'Η ενέργεια σταμάτησε επειδή άλλαξε το σύνολο εργαζομένων ή τα φίλτρα της ομάδας.');
    }
    const limit = options.requested === 'all' ? Math.max(entries.length, 1) : Number(options.requested);
    const groups = Math.max(1, Math.ceil(entries.length / limit));
    if (options.page > groups) throw groupError('EMPLOYMENT_EMPLOYEE_GROUP_INVALID', 'Η επιλεγμένη ομάδα εργαζομένων δεν υπάρχει πλέον.');
    const offset = (options.page - 1) * limit;
    const selection = entries.slice(offset, offset + limit);
    const windowSize = options.requested === 'all' && !options.fullGroup ? workerBatchSize : limit;
    const windows = Math.max(1, Math.ceil(selection.length / windowSize));
    if (options.window > windows) throw groupError('EMPLOYMENT_EMPLOYEE_GROUP_INVALID', 'Το επιλεγμένο τμήμα της ομάδας δεν υπάρχει πλέον.');
    const visible = selection.slice((options.window - 1) * windowSize, options.window * windowSize);
    return { codes: visible.map(([code]) => code), metadata: { page: options.page, groups,
        limit: options.requested, employees: selection.length, total_employees: entries.length, population,
        window: options.window, windows, displayed_employees: visible.length,
        first_code: visible[0]?.[0], last_code: visible.at(-1)?.[0] } };
}

function restrictEmployeeCodes(filter, codes, field = 'kodikos') {
    filter[field] = mongoose.trusted({ $in: codes });
    return filter;
}

async function selectLiveReviewGroup(model, filter, options, { employeeModel, session = null } = {}) {
    const roster = model.aggregate([
        { $match: { ...filter, kodikos: filter.kodikos ?? { $nin: ['', null] } } },
        { $group: { _id: '$kodikos' } }
    ]);
    if (session) roster.session(session);
    const rows = await roster;
    if (!employeeModel || !rows.length) return selectEmployeeGroup(rows.map(({ _id }) => [String(_id)]), options, filter);
    const masterFilter = { team: filter.team, company_kod: filter.company_kod, ypokatasthma: filter.ypokatasthma };
    restrictEmployeeCodes(masterFilter, rows.map(row => row._id));
    const people = await employeeModel.find(finalizedEmployeeFilter(masterFilter))
        .select('kodikos hmeromhnia_proslhpshs hmeromhnia_apoxorhshs afora_daneismo_ergazomenoy').session(session).lean();
    const identity = new Map();
    for (const person of people) {
        const ids = identity.get(person.kodikos) || [];
        ids.push(String(person._id));
        identity.set(person.kodikos, ids);
    }
    const from = dateKeyUtc(filter.hmeromhnia?.$gte), through = dateKeyUtc(filter.hmeromhnia?.$lte);
    // Only workers whose displayed dates could be excluded require a history lookup for the roster.
    const exceptions = people.filter(person => identity.get(person.kodikos)?.length === 1 &&
        (person.afora_daneismo_ergazomenoy === true || !from || !through ||
            dateKeyUtc(person.hmeromhnia_proslhpshs) > from ||
            person.hmeromhnia_apoxorhshs && dateKeyUtc(person.hmeromhnia_apoxorhshs) < through));
    const excluded = new Set();
    if (exceptions.length) {
        const { loadEmploymentReviewLifecycleScope, applyEmploymentReviewLifecycleScope } = require('./employmentReviewLifecycleScopeService');
        const scopedFilter = restrictEmployeeCodes({ ...filter }, exceptions.map(row => row.kodikos));
        const { employmentScope } = await loadEmploymentReviewLifecycleScope({ team: filter.team,
            companyId: filter.company_kod, ypokatasthma: filter.ypokatasthma, employeeCodes: scopedFilter.kodikos, session });
        applyEmploymentReviewLifecycleScope(scopedFilter, employmentScope, { includeReceivedLoans: true });
        if (scopedFilter.$nor?.length) {
            const surviving = model.aggregate([{ $match: scopedFilter }, { $group: { _id: '$kodikos' } }]);
            if (session) surviving.session(session);
            const kept = new Set((await surviving).map(row => row._id));
            for (const person of exceptions) if (!kept.has(person.kodikos)) excluded.add(person.kodikos);
        }
    }
    const group = selectEmployeeGroup(rows.filter(row => !excluded.has(row._id))
        .map(({ _id }) => [String(_id), (identity.get(_id) || []).sort()]), options, filter);
    group.identities = identity;
    return group;
}

module.exports = { employeeGroupOptions, employeeReviewGroupOptions, selectEmployeeGroup, selectLiveReviewGroup, restrictEmployeeCodes,
    workerBatchSize, groupError };
