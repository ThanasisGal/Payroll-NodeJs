'use strict';

const { randomUUID, timingSafeEqual } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const mongoose = require('mongoose');
const { CompaniesModel } = require('../../models/companies');
const { PeriodsModel } = require('../../models/stathera_arxeia');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const Period = require('../../models/apasxoliseisPeriodControl');
const Frozen = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../models/apasxoliseisPeriodCorrectiveCase');
const { normalizeAfm } = require('./daneizomenoiProdhlomenaOrariaUpdateService');
const { hasLendingSideBorrowedEmployees, hasLoanSideEmployees } = require('./erganiImportedEmployeeScopeService');
const { canManageAllUserTeams } = require('../userTeamScopeService');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const { finalizedEmployeeFilter } = require('../../utils/ergazomenoi/finalizedEmployeeFilter');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { dateKeyUtc, addDaysUtc, getMondaySundayWeekRange } = require('../../utils/date/mondaySundayWeek');
const { athensBusinessDate, interimWeekKey } = require('./employmentInterimScopeService');
const { loadIncrementalScope, currentProjection } = require('./employmentIncrementalScopeService');
const { needsDecisionReview } = require('./employmentInterimReviewService');
const { hashCanonical, storedFrozenFingerprint } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { readFrozenDailySlice, readFrozenReviewGroup } = require('./employmentFrozenSnapshotStorageService');
const { projectCorrectiveReviewGroup } = require('./employmentCorrectiveSnapshotOverlayService');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { MODES, normalizeScope, fencePeriodForWrite, getPeriodControl, stateToken } = require('./apasxoliseisPeriodControlService');
const { assertPeriodControlIndexesReady } = require('./apasxoliseisPeriodControlIndexGuardService');
const { loadAppliedRepoTransferProtectionContext } = require('./apasxoliseisWeeklyRepoTransferAppliedProtectionContextService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { correctiveLoanPreviewFingerprint, compareCorrectiveLoanFacts, saveCorrectiveLoanResult } =
    require('./apasxoliseisPeriodLifecycleService');
const { DAILY_NUMBER_FIELDS } = require('./apasxoliseisEmploymentReviewReportService');
const { contractExcessColumns } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { VERSION: FACT_CONTRACT, PREVIOUS_VERSION, certifiedTime, loanLeaveKind, projectFrozenLoanFacts, projectInterimLoanDay, currentLoanWeek,
    employmentGaps, scopedFrozenWeeks, describeLoanResults, restWorkHours } =
    require('./employmentLoanResultContract');

const collections = Object.freeze({ agreements: 'Employment_Loan_Agreements', publications: 'Employment_Loan_Publications',
    receipts: 'Employment_Loan_Receipts', audit: 'Employment_Loan_Transfer_Audit',
    correctiveApprovals: 'Employment_Loan_Corrective_Approvals' });
const originalFactFields = [...DAILY_NUMBER_FIELDS.map(([key]) => key), 'kathgoria_ergasias_apologistika',
    'kathgoria_adeias_apologistika', 'repo_apologistika', 'adeia_apologistika', 'apousia_apologistika', 'astheneia_apologistika'];
const declaredAndLeaveFields = [
    ['ores_ergasias', 'Προδηλωμένες ώρες'],
    ['apo_ora_01', 'Προδηλωμένη έναρξη 1'], ['eos_ora_01', 'Προδηλωμένη λήξη 1'],
    ['apo_ora_02', 'Προδηλωμένη έναρξη 2'], ['eos_ora_02', 'Προδηλωμένη λήξη 2'],
    ['apo_ora_03', 'Προδηλωμένη έναρξη 3'], ['eos_ora_03', 'Προδηλωμένη λήξη 3'],
    ['egkekrimenh_oroadeia_apologistika', 'Εγκεκριμένη ωροάδεια'],
    ['ektakth_oroadeia_apologistika', 'Έκτακτη ωροάδεια'],
    ['explicit_hourly_leave_hours', 'Ώρες εγκεκριμένης ωροάδειας']
];
const addedFactFields = declaredAndLeaveFields.map(([key]) => key);
const fields = [...originalFactFields, ...addedFactFields];
const factLabels = new Map([...DAILY_NUMBER_FIELDS, ...declaredAndLeaveFields, ['kathgoria_ergasias_apologistika', 'Κατηγορία εργασίας'],
    ['kathgoria_adeias_apologistika', 'Κατηγορία άδειας'], ['repo_apologistika', 'Ρεπό'],
    ['adeia_apologistika', 'Άδεια'], ['apousia_apologistika', 'Απουσία'], ['astheneia_apologistika', 'Ασθένεια']]);
const identityFields = 'team company_kod kodikos ypokatasthma afm amka hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
    'afora_daneismo_ergazomenoy typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy ' +
    'afm_daneizontos_ergodoth afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth';
const query = (find, session) => find.session(session).lean();
const id = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) ? value : null;
const restricted = (operation, reason, code, statusCode = 409, steps =
    '1. Ελέγξτε την επιλεγμένη εταιρεία, τη συμφωνία και τις ημερομηνίες. 2. Επαναλάβετε την ενέργεια αφού επιβεβαιώσετε τα στοιχεία.') => Object.assign(new Error(
    `Η ${operation} σταμάτησε. ${reason} ${steps} Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: ${code}.`),
{ statusCode, code });
const denied = () => restricted('πρόσβαση', 'Δεν επιβεβαιώθηκε το δικαίωμα πρόσβασης.', 'LOAN_ACCESS', 403);
const mismatch = () => restricted('αντιστοίχιση', 'Δεν επιβεβαιώθηκε μοναδικά ο εργαζόμενος ή η σχέση δανεισμού.', 'LOAN_IDENTITY');
const pending = (reason = 'Δεν επιβεβαιώθηκαν επίκαιρα αποτελέσματα για όλες τις επιλεγμένες ημέρες.') => restricted(
    'ενημέρωση', reason, 'LOAN_RESULTS_PENDING', 409,
    '1. Ελέγξτε το διάστημα στον Έλεγχο Απασχολήσεων της εταιρείας προέλευσης. 2. Επαναλάβετε με ημέρες που έχουν τεκμηριωμένα αποτελέσματα.');
const stale = () => restricted('παραλαβή', 'Τα δημοσιευμένα αποτελέσματα ή η συμφωνία άλλαξαν μετά την προεπισκόπηση.',
    'LOAN_PREVIEW_STALE', 409, '1. Ανοίξτε νέα προεπισκόπηση. 2. Ελέγξτε τα αποτελέσματα και επιβεβαιώστε την παραλαβή.');
const missingCase = () => restricted('διορθωτική παραλαβή',
    'Δεν βρέθηκε ενεργή διορθωτική υπόθεση. Ανοίξτε τη διορθωτική υπόθεση για το παράρτημα προορισμού από τον Έλεγχο Απασχολήσεων και επιστρέψτε εδώ.', 'LOAN_CORRECTIVE_CASE_REQUIRED');
const missingBaseline = () => restricted('διορθωτική παραλαβή',
    'Δεν επιβεβαιώθηκε το αρχικό παραληφθέν αποτέλεσμα για μία ή περισσότερες ημέρες.', 'LOAN_CORRECTIVE_BASELINE_REQUIRED');
const overlappingBaseline = () => restricted('διορθωτική παραλαβή',
    'Η ίδια ημέρα υπάρχει ήδη ως τοπικό αποτέλεσμα στο παγωμένο στιγμιότυπο του προορισμού.',
    'LOAN_CORRECTIVE_NATIVE_DAY_CONFLICT');
const isFingerprint = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
const usesFullDigest = item => [FACT_CONTRACT, PREVIOUS_VERSION].includes(item.contract);
const isInterim = item => item.mode === 'INTERIM';
const isFinal = item => ['FINALIZED', 'CORRECTED'].includes(item.mode);
const receiptConflict = reason => restricted('παραλαβή', reason, 'LOAN_RECEIPT_CONFLICT');
const matches = (company, side) => company === side.company;
const text = value => typeof value === 'string' ? value.trim() : '';
const monthScope = (team, side, from) => normalizeScope({ team, company_kod: side.company, ypokatasthma: side.branch,
    period_start: new Date(`${from.slice(0, 7)}-01T00:00:00.000Z`),
    period_end: new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)) });

function dateRange(input, monthOnly = true) {
    const { from, through } = input;
    if (typeof from !== 'string' || typeof through !== 'string' || dateKeyUtc(from) !== from ||
        dateKeyUtc(through) !== through || from > through || monthOnly && from.slice(0, 7) !== through.slice(0, 7)) {
        throw restricted('επιλογή', 'Το διάστημα είναι μη έγκυρο.', 'LOAN_RANGE', 400);
    }
    return { from, through };
}

function dateKeys(range) {
    const days = [];
    for (let day = range.from; day <= range.through; day = dateKeyUtc(addDaysUtc(day, 1))) days.push(day);
    return days;
}

function pickFacts(row, keys) {
    return Object.fromEntries(keys.filter(key => ['number', 'boolean', 'string'].includes(typeof row[key]) ||
        row[key] === null).map(key => [key, row[key]]));
}

function safeFacts(row, finalized) {
    const time = finalized ? certifiedTime(row) : null;
    const actual = time ? time.actual / 3600 : row?.ores_pragmatikhs_ergasias_apologistika;
    if (typeof actual !== 'number' || !Number.isFinite(actual) || actual < 0) return null;
    const category = row.kathgoria_ergasias_apologistika;
    const recordedFrozenWork = finalized && (category == null || category === '') && actual > 0;
    const recordedFrozenZero = finalized && actual === 0 && (category == null || category === '') &&
        time?.recognized === 0 && time.payable === 0;
    const documentedLeave = loanLeaveKind(row) !== null;
    const documentedNonWork = actual === 0 && (row.repo_apologistika === true || row.argia_apologistika === true ||
        row.ores_apoysias_apologistika > 0);
    if (!recordedFrozenWork && !recordedFrozenZero && !documentedNonWork && !['ΕΡΓ', 'ΜΕ', 'ΑΝ'].includes(category) &&
        !documentedLeave && !row.apousia_apologistika) return null;
    return pickFacts(row, fields);
}

function sameOriginalFacts(original, extended) {
    return original && Object.keys(original).every(key => fields.includes(key)) &&
        isDeepStrictEqual(original, pickFacts(extended, Object.keys(original)));
}

function publicationIsCurrent(item, current) {
    if (!current) return false;
    if (item.contract === PREVIOUS_VERSION) {
        const sameFacts = Object.keys(item.facts).every(key => hashCanonical(item.facts[key]) === hashCanonical(current.facts[key]));
        return sameFacts && item.mode === current.mode && item.revision === publicationFingerprint(item) &&
            isDeepStrictEqual(item.sourceVersion, current.sourceVersion);
    }
    if (item.contract === FACT_CONTRACT || !current.contract) {
        return item.revision === current.revision && item.revision === publicationFingerprint(item) &&
            isDeepStrictEqual(item.sourceVersion, current.sourceVersion);
    }
    // Historic publications attest the exact subset that their original digest covered.
    const legacy = addedFactFields.some(key => Object.hasOwn(item.facts || {}, key)) ? fields : originalFactFields;
    if (!isDeepStrictEqual(item.facts, pickFacts(current.facts, legacy.filter(key => Object.hasOwn(item.facts || {}, key))))) return false;
    const validationClass = current.mode === 'CORRECTED' ? 'FINALIZED' : current.mode;
    return item.revision === hashCanonical([validationClass, item.day, item.facts]) &&
        isDeepStrictEqual(item.sourceVersion, current.sourceVersion);
}

function publicationFingerprint(item) {
    if (usesFullDigest(item)) {
        return hashCanonical([item.contract, item.mode, item.day, item.facts, item.context, item.sourceVersion]);
    }
    return hashCanonical([item.mode === 'CORRECTED' ? 'FINALIZED' : item.mode, item.day, item.facts]);
}

function editionFingerprint(item) {
    return hashCanonical([item._id, item.agreement, item.day, item.edition, item.previous,
        item.revision, item.publishedBy, item.publishedAt, item.sourceVersion]);
}

async function loadFrozenLoanDays({ connection, scope, rows, session, employeeCode, employeeCodes, verifiedReceipts }) {
    const receipts = await connection.collection(collections.receipts).find({
        team: scope.team, company: String(scope.company_kod), branch: scope.ypokatasthma,
        ...(employeeCode && { code: employeeCode }),
        ...(employeeCodes && { code: { $in: employeeCodes } }),
        day: { $gte: dateKeyUtc(scope.period_start), $lte: dateKeyUtc(scope.period_end) }
    }, { session }).toArray();
    const key = (code, day) => `${code}|${day}`;
    const byDay = new Map();
    const fail = (code, day) => {
        const errorCode = 'PERIOD_FINALIZE_LOAN_RECEIPT_MISMATCH';
        throw Object.assign(new Error(
            `Η οριστικοποίηση σταμάτησε επειδή δεν επιβεβαιώθηκε μοναδική εγκεκριμένη παραλαβή Απασχολήσεων για ${code}, ${day}. Κωδικός αναφοράς: ${errorCode}.`
        ), { code: errorCode, statusCode: 409 });
    };
    for (const receipt of receipts) {
        const identity = key(receipt.code, receipt.day);
        if (byDay.has(identity)) fail(receipt.code, receipt.day);
        byDay.set(identity, receipt);
    }
    const frozen = [];
    const verified = new Set();
    for (const row of rows) {
        const day = dateKeyUtc(row.hmeromhnia);
        const identity = key(row.kodikos, day);
        const receipt = byDay.get(identity);
        if (!isReceivedLoan(row)) {
            if (receipt) fail(row.kodikos, day);
            continue;
        }
        const marker = row.ergani_pipeline.employment_loan;
        if (!receipt || verified.has(identity) || receipt.corrective || !receipt.facts || !id(receipt.employee) ||
            row.is_locked !== true || receipt.destination?.id !== String(row._id) ||
            marker.receipt !== receipt._id || marker.revision !== receipt.revision ||
            marker.agreement !== receipt.agreement || marker.mode !== receipt.mode ||
            marker.publication !== receipt.publication || marker.edition !== receipt.publicationEdition ||
            receipt.revision !== publicationFingerprint(receipt) ||
            receipt.destination.fingerprint !== hashCanonical(row) ||
            hashCanonical(Object.fromEntries(Object.keys(receipt.facts).map(field => [field, row[field]]))) !==
                hashCanonical(receipt.facts)) fail(row.kodikos, day);
        verified.add(identity);
        verifiedReceipts?.set(String(row._id), receipt);
        frozen.push({
            ...receipt.facts, _id: row._id, kodikos: row.kodikos, ypokatasthma: row.ypokatasthma,
            hmeromhnia: row.hmeromhnia, employee_id: receipt.employee, is_locked: true,
            ergani_pipeline: { employment_loan: { ...marker, context: receipt.context,
                sourceVersion: receipt.sourceVersion, destinationFingerprint: receipt.destination.fingerprint,
                receivedAt: receipt.receivedAt, receivedBy: receipt.receivedBy } }
        });
    }
    for (const [identity, receipt] of byDay) if (!verified.has(identity)) fail(receipt.code, receipt.day);
    return frozen;
}

async function loadMonthlyLoanCoverage({ connection, scope, session, employeeCodes }) {
    const rows = await connection.collection(ProdhlomenaOrariaModel.collection.name).find({
        team: scope.team, company_kod: String(scope.company_kod), ypokatasthma: scope.ypokatasthma,
        hmeromhnia: { $gte: scope.period_start, $lt: addDaysUtc(scope.period_end, 1) },
        'ergani_pipeline.employment_loan.receipt': { $exists: true },
        ...(employeeCodes && { kodikos: { $in: employeeCodes } })
    }, { session }).toArray();
    const receipts = new Map();
    const verified = await loadFrozenLoanDays({ connection, scope, rows, session, employeeCodes, verifiedReceipts: receipts });
    if (!verified.length) return [];

    const evidence = [...receipts.values()];
    const publications = await connection.collection(collections.publications).find({
        _id: { $in: [...new Set(evidence.map(receipt => receipt.publication))] }
    }, { session }).toArray();
    const agreements = await connection.collection(collections.agreements).find({
        team: scope.team, _id: { $in: [...new Set(evidence.map(receipt => receipt.agreement))] }
    }, { session }).toArray();
    const publicationsById = new Map(publications.map(item => [item._id, item]));
    const agreementsById = new Map(agreements.map(item => [item._id, item]));
    for (const receipt of evidence) {
        const item = publicationsById.get(receipt.publication);
        const agreement = agreementsById.get(receipt.agreement);
        const { source, target, from, through, state } = agreement || {};
        if (!source || !target || !['APPROVED', 'REVOKED'].includes(state) ||
            agreement._id !== hashCanonical([scope.team, { source, target }, { from, through }]) ||
            source.company !== receipt.source || source.company === receipt.company ||
            target.company !== receipt.company || target.branch !== receipt.branch || target.code !== receipt.code ||
            target.employee !== receipt.employee || target.hire !== receipt.employment ||
            receipt.day < from || receipt.day > through ||
            receipt._id !== hashCanonical([scope.team, target.company, target.employee, target.hire, receipt.day]) ||
            !item || item.agreement !== agreement._id || item.day !== receipt.day ||
            item.edition !== receipt.publicationEdition || item.revision !== receipt.revision ||
            !Array.isArray(item.sourceVersion) || !item.sourceVersion.length || !publicationIsCurrent(item, receipt) ||
            (item.edition != null && item.integrity !== editionFingerprint(item))) {
            throw restricted('εκτέλεση του μηνιαίου υπολογισμού',
                `Δεν επιβεβαιώθηκαν τα στοιχεία προέλευσης της παραλαβής για ${receipt.code}, ${receipt.day}.`,
                'EMPLOYMENT_MONTH_LOAN_SOURCE_MISMATCH');
        }
    }
    return verified;
}

async function readLoanRowsBeforeAttestation({ connection, scope, session, attestedAt }) {
    const branch = { team: scope.team, company_kod: String(scope.company_kod), ypokatasthma: scope.ypokatasthma };
    const rows = await connection.collection(ProdhlomenaOrariaModel.collection.name).find({
        ...branch, hmeromhnia: { $gte: scope.period_start, $lte: scope.period_end },
        'ergani_pipeline.employment_loan.receipt': { $exists: true }
    }, { session }).toArray();
    await loadFrozenLoanDays({ connection, scope, rows, session });
    const originals = new Map();
    if (!rows.length) return { originals, receivedIds: [] };
    const markers = rows.map(row => row.ergani_pipeline.employment_loan);
    const events = await connection.collection(collections.audit).find({
        team: branch.team, company: branch.company_kod, action: 'DAY_MATERIALIZED',
        agreement: { $in: [...new Set(markers.map(marker => marker.agreement))] },
        'details.day': { $gte: dateKeyUtc(scope.period_start), $lte: dateKeyUtc(scope.period_end) }
    }, { session }).toArray();
    const byPublication = Map.groupBy(events, event => event.details.publication);
    for (const row of rows) {
        const day = dateKeyUtc(row.hmeromhnia);
        const initial = row.ergani_pipeline.employment_loan;
        const fail = () => { throw pending(`Δεν επιβεβαιώθηκε το ίχνος παραλαβής για ${row.kodikos}, ${day}.`); };
        let current = row;
        for (let marker = initial; marker;) {
            const matches = byPublication.get(marker.publication);
            if (matches?.length !== 1) fail();
            const event = matches[0];
            const { before, beforeFingerprint, afterFingerprint, operation } = event.details;
            if (event.agreement !== initial.agreement || event.details.day !== day ||
                !(event.at instanceof Date) || !(attestedAt instanceof Date) ||
                afterFingerprint !== hashCanonical(current) ||
                (before ? operation !== 'REPLACE' || beforeFingerprint !== hashCanonical(before) ||
                    String(before._id) !== String(row._id) || before.kodikos !== row.kodikos ||
                    dateKeyUtc(before.hmeromhnia) !== day || Object.entries(branch).some(([key, value]) => before[key] !== value)
                    : operation !== 'INSERT' || beforeFingerprint !== null)) fail();
            if (event.at <= attestedAt) break;
            originals.set(String(row._id), before || null);
            current = before;
            const previous = before?.ergani_pipeline?.employment_loan;
            if (previous && (previous.agreement !== initial.agreement || !(previous.edition < marker.edition))) fail();
            marker = previous;
        }
    }
    return { originals, receivedIds: rows.map(row => row._id) };
}

async function findLoanMember(actor, session = null, allTeams = false) {
    if (!id(actor.company) || !id(actor.user) || !actor.team) return null;
    const company = await query(CompaniesModel.findOne({ _id: actor.company,
        ...(allTeams ? {} : { team: actor.team }),
        anenergh: mongoose.trusted({ $ne: true }) }).select('team afm eponymia users user_id'), session);
    return company && [company.user_id, ...(company.users || [])].some(user => String(user) === actor.user)
        ? company : null;
}

async function readEmploymentLoanPeriod({ yearInUse, periodInUse } = {}) {
    if (!yearInUse || !periodInUse) return null;
    return PeriodsModel.findOne({ xrhsh: yearInUse, kodikos: periodInUse }).select('apo eos').lean();
}

async function hasEmploymentLoanTransferAccess(actor, periodSelection, hasLendingEmployees, selectedPeriod) {
    if (!periodSelection.yearInUse || !periodSelection.periodInUse) return false;
    const company = await findLoanMember(actor, null, canManageAllUserTeams(actor.team));
    if (!company) return false;

    const period = selectedPeriod === undefined ? await readEmploymentLoanPeriod(periodSelection) : selectedPeriod;
    const from = dateKeyUtc(period?.apo), through = dateKeyUtc(period?.eos);
    if (!from || !through || from > through) return false;

    const team = company.team;
    if ((team !== actor.team || hasLendingEmployees !== false) && await hasLendingSideBorrowedEmployees({
        employeeModel: ErgazomenoiModel, team, company_kod: actor.company, range: { from, through }
    })) return true;

    // A verified agreement retains the historical role after the employee's loan details change.
    return Boolean(await mongoose.connection.collection(collections.agreements).findOne({
        team, 'target.company': actor.company, state: { $in: ['APPROVED', 'REVOKED'] },
        from: { $lte: through }, through: { $gte: from }
    }, { projection: { _id: 1 } }));
}

async function hasEmploymentLoanPublicationAccess(actor, period) {
    const from = dateKeyUtc(period?.apo), through = dateKeyUtc(period?.eos);
    if (!from || !through || from > through) return false;
    const company = await findLoanMember(actor, null, canManageAllUserTeams(actor.team));
    if (!company) return false;

    if (await hasLoanSideEmployees({ employeeModel: ErgazomenoiModel, team: company.team,
        company_kod: actor.company, range: { from, through }, borrowing: true })) return true;

    return Boolean(await mongoose.connection.collection(collections.agreements).findOne({
        team: company.team, 'source.company': actor.company, state: { $in: ['REQUESTED', 'APPROVED'] },
        from: { $lte: through }, through: { $gte: from }
    }, { projection: { _id: 1 } }));
}

function createEmploymentLoanTransferService(connection = mongoose.connection, { loadFrozenContext, verifyMonthly } = {}) {
    const db = Object.fromEntries(Object.entries(collections).map(([key, name]) => [key, connection.collection(name)]));
    async function transaction(work) {
        const session = await connection.startSession();
        try { return await session.withTransaction(() => work(session)); }
        finally { await session.endSession(); }
    }

    async function assertMembership(actor, session = null) {
        const company = await findLoanMember(actor, session);
        if (!company) throw denied();
        return company;
    }

    async function serialize(team, companies, session) {
        for (const company_kod of [...new Set(companies)].sort()) {
            await claimCompanyPeriodSerialization({ connection, scope: { team, company_kod }, session });
        }
    }

    async function audit(agreement, actor, action, details, session) {
        await db.audit.insertOne({ _id: randomUUID(), team: actor.team, agreement: agreement._id,
            actor: actor.user, company: actor.company, at: new Date(), action, details }, { session });
    }

    async function employeeMatches(team, company, code, session) {
        const employees = await query(ErgazomenoiModel.find(finalizedEmployeeFilter({ team,
            company_kod: company, kodikos: code })).select(identityFields).limit(2), session);
        if (employees.length !== 1) throw mismatch();
        return employees[0];
    }

    async function cycleFor(employee, range, session) {
        const history = await readOperationalHistory(IstorikoProslhpseonAllagonModel.find({
            team: employee.team, company_kod: employee.company_kod, kodikos: employee.kodikos
        }).session(session).lean());
        const cycles = buildEmploymentCycles({ currentEmployee: employee, history });
        const cycle = cycles.find(item => item.hire_date <= range.from &&
            (!item.departure_date || item.departure_date >= range.through));
        if (!cycle) throw mismatch();
        return cycle.hire_date;
    }

    async function verifyActors(actor, targetCompany, targetCode, range, session) {
        const target = await employeeMatches(actor.team, String(targetCompany._id), targetCode, session);
        const remoteAfm = normalizeAfm(target.afm_daneizomenoy_ergodoth);
        const remoteCode = text(target.kodikos_ergazomenoy_alloy_ergodoth);
        if (!remoteAfm || !remoteCode || remoteAfm === normalizeAfm(targetCompany.afm)) throw mismatch();
        const companies = await query(CompaniesModel.find({ team: actor.team, afm: remoteAfm,
            anenergh: mongoose.trusted({ $ne: true }) }).select('afm').limit(2), session);
        if (companies.length !== 1) throw mismatch();
        const source = await employeeMatches(actor.team, String(companies[0]._id), remoteCode, session);
        const personal = normalizeAfm(target.afm);
        if (!personal || personal !== normalizeAfm(source.afm) || source.amka && target.amka && source.amka !== target.amka ||
            normalizeAfm(source.afm_daneizontos_ergodoth) !== normalizeAfm(targetCompany.afm) ||
            text(source.kodikos_ergazomenoy_alloy_ergodoth) !== target.kodikos) throw mismatch();
        for (const [employee, borrowing] of [[source, true], [target, false]]) {
            const start = dateKeyUtc(employee.hmnia_enarxhs_daneismoy), end = dateKeyUtc(employee.hmnia_lhxhs_daneismoy);
            if (employee.afora_daneismo_ergazomenoy !== true || employee.typos_ergodoth_daneismoy !== borrowing ||
                !start || start > range.from || employee.hmnia_lhxhs_daneismoy && (!end || end < range.through) ||
                !/^\d{4}$/.test(text(employee.ypokatasthma))) throw mismatch();
        }
        const side = async employee => ({ company: employee.company_kod, employee: String(employee._id),
            branch: employee.ypokatasthma, code: employee.kodikos, hire: await cycleFor(employee, range, session),
            identity: hashCanonical([personal, String(employee._id)]) });
        return { source: await side(source), target: await side(target) };
    }

    async function propose(actor, input) {
        const range = dateRange(input, false);
        const code = text(input.code), evidence = text(input.evidence);
        if (!code || code.length > 30 || evidence.length < 3 || evidence.length > 200) throw mismatch();
        return transaction(async session => {
            const company = await assertMembership(actor, session);
            await serialize(actor.team, [actor.company], session);
            const sides = await verifyActors(actor, company, code, range, session);
            const agreement = { _id: hashCanonical([actor.team, sides, range]), team: actor.team, ...sides, ...range,
                evidence, state: 'REQUESTED', requestedBy: actor.user, requestedAt: new Date() };
            const old = await db.agreements.findOne({ _id: agreement._id }, { session });
            if (old && old.evidence === evidence && old.state !== 'REVOKED') return { agreement: old._id };
            if (old) throw mismatch();
            await db.agreements.insertOne(agreement, { session });
            await audit(agreement, actor, 'REQUESTED', { evidence }, session);
            return { agreement: agreement._id };
        });
    }

    async function getAgreement(actor, key, side, session = null) {
        if (typeof key !== 'string' || !/^[a-f\d]{64}$/.test(key)) throw denied();
        const agreement = await db.agreements.findOne({ _id: key, team: actor.team }, { session });
        if (!agreement || !(side ? matches(actor.company, agreement[side]) :
            matches(actor.company, agreement.source) || matches(actor.company, agreement.target))) throw denied();
        return agreement;
    }

    async function changeAgreement(actor, input, revoke = false) {
        return transaction(async session => {
            await assertMembership(actor, session);
            const agreement = await getAgreement(actor, input.agreement, revoke ? null : 'source', session);
            if (revoke ? agreement.state === 'REVOKED' : agreement.state !== 'REQUESTED') throw denied();
            await serialize(actor.team, [agreement.source.company, agreement.target.company], session);
            if (!revoke) {
                if (text(input.evidence) !== agreement.evidence) throw denied();
                const targetCompany = await query(CompaniesModel.findOne({ _id: agreement.target.company, team: actor.team,
                    anenergh: mongoose.trusted({ $ne: true }) }).select('afm'), session);
                if (!targetCompany) throw mismatch();
                const verified = await verifyActors(actor, targetCompany, agreement.target.code, agreement, session);
                if (hashCanonical(verified) !== hashCanonical({ source: agreement.source, target: agreement.target })) throw mismatch();
                const overlap = await db.agreements.findOne({ team: actor.team, state: 'APPROVED',
                    from: { $lte: agreement.through }, through: { $gte: agreement.from },
                    $or: [{ 'target.employee': agreement.target.employee, 'target.hire': agreement.target.hire },
                        { 'source.employee': agreement.source.employee, 'source.hire': agreement.source.hire }] }, { session });
                if (overlap) throw mismatch();
            }
            const state = revoke ? 'REVOKED' : 'APPROVED';
            await db.agreements.updateOne({ _id: agreement._id, state: agreement.state },
                { $set: { state, decidedBy: actor.user, decidedAt: new Date() } }, { session });
            await audit(agreement, actor, state, {}, session);
            return { state };
        });
    }

    async function verifyRecordedCycles(agreement, range, session) {
        const people = [];
        for (const side of [agreement.source, agreement.target]) {
            const employee = await employeeMatches(agreement.team, side.company, side.code, session);
            if (String(employee._id) !== side.employee || await cycleFor(employee, range, session) !== side.hire ||
                hashCanonical([normalizeAfm(employee.afm), String(employee._id)]) !== side.identity) throw mismatch();
            people.push(employee);
        }
        if (!normalizeAfm(people[0].afm) || normalizeAfm(people[0].afm) !== normalizeAfm(people[1].afm) ||
            people[0].amka && people[1].amka && people[0].amka !== people[1].amka) throw mismatch();
    }

    async function frozenRows(agreement, scope, control, range, session) {
        const frozenQuery = Frozen.findOne({ ...scope, _id: control.frozen_snapshot_id,
            frozen_snapshot_fingerprint: control.frozen_snapshot_fingerprint });
        frozenQuery.mongooseOptions({ employmentFrozenEnvelopeOnly: true });
        const doc = await query(frozenQuery, session);
        if (!doc?.frozen_snapshot_fingerprint) throw pending('Δεν βρέθηκε το οριστικοποιημένο στιγμιότυπο της περιόδου προέλευσης.');
        const code = agreement.source.code;
        const from = getMondaySundayWeekRange(range.from).weekStartKey;
        const through = getMondaySundayWeekRange(range.through).weekEndKey;
        const monthRange = { from: from < dateKeyUtc(scope.period_start) ? dateKeyUtc(scope.period_start) : from,
            through: through > dateKeyUtc(scope.period_end) ? dateKeyUtc(scope.period_end) : through };
        const read = doc.storage_manifest ? await readFrozenReviewGroup(connection, doc, { ...monthRange, kodikos: code,
            selectGroup: people => ({ codes: people.map(([key]) => key) }), session, includeLoanEvidence: true }) : null;
        const snapshot = read?.snapshot || doc.frozen_snapshot;
        if (!snapshot || !read && storedFrozenFingerprint(snapshot) !== doc.frozen_snapshot_fingerprint) {
            throw pending('Δεν επιβεβαιώθηκε η ακεραιότητα των οριστικοποιημένων αποτελεσμάτων.');
        }
        const employee = snapshot.employees?.filter(row => String(row.kodikos) === code) || [];
        if (employee.length !== 1 || dateKeyUtc(employee[0].hmeromhnia_proslhpshs) !== agreement.source.hire ||
            employee[0]._id && String(employee[0]._id) !== agreement.source.employee ||
            hashCanonical([normalizeAfm(employee[0].afm), agreement.source.employee]) !== agreement.source.identity) throw mismatch();
        const correctionQuery = Corrective.findOne({ ...scope, status: 'CLOSED',
            baseline_snapshot_reference: doc._id, baseline_fingerprint: doc.frozen_snapshot_fingerprint,
            corrected_result_fingerprint: mongoose.trusted({ $nin: ['', null] }) })
            .sort({ closed_at: -1, _id: -1 });
        correctionQuery.mongooseOptions({ employmentCorrectiveEnvelopeOnly: true });
        const correction = await query(correctionQuery, session);
        const version = correction ? [String(correction._id), correction.corrected_result_fingerprint] :
            [String(doc._id), doc.frozen_snapshot_fingerprint];
        let contextSnapshot = snapshot;
        if (correction) {
            await projectCorrectiveReviewGroup(correction, doc, read?.baselineRows || snapshot.daily_results,
                new Set([code]), monthRange.from, monthRange.through);
            if (!correction.corrected_result?.daily_results) throw pending();
            const weekly = snapshot.weekly_calculation_context || {};
            contextSnapshot = { ...snapshot, payroll_phase_facts: [], canonical_decisions: [],
                weekly_settlements: correction.corrected_result.weekly_settlements || [],
                weekly_calculation_context: { ...weekly, rows: [
                    ...(weekly.rows || []).filter(row => {
                        const day = dateKeyUtc(row.hmeromhnia);
                        return day && (day < dateKeyUtc(scope.period_start) || day > dateKeyUtc(scope.period_end));
                    }),
                    ...correction.corrected_result.daily_results
                ] } };
        }
        return { mode: correction ? 'CORRECTED' : 'FINALIZED', rows: (correction?.corrected_result.daily_results ||
            snapshot.daily_results).filter(row => row.kodikos === code && row.ypokatasthma === scope.ypokatasthma &&
                (!row.team || row.team === scope.team) && (!row.company_kod || row.company_kod === scope.company_kod)),
        version, weeks: scopedFrozenWeeks(contextSnapshot, scope, agreement.source, range, version) };
    }

    async function sourceFacts(agreement, range, session, forceInterim = false) {
        const scope = monthScope(agreement.team, agreement.source, range.from);
        const control = await query(Period.findOne(scope), session);
        let source;
        if (control?.status === 'FINALIZED') {
            if (forceInterim) throw pending('Η περίοδος προέλευσης είναι οριστικοποιημένη. Επιλέξτε «Ελεγμένο ή οριστικοποιημένο».');
            source = await frozenRows(agreement, scope, control, range, session);
        } else {
            if (!control || !['OPEN', 'LOCKED'].includes(control.status) || control.active_calculation_id) throw pending();
            const useMonthly = !forceInterim && Number(control.successful_calculation_version) > 0 && control.last_successful_calculation_at;
            if (!forceInterim && !useMonthly) throw pending();
            const rows = await query(ProdhlomenaOrariaModel.find({ team: scope.team, company_kod: scope.company_kod,
                ypokatasthma: scope.ypokatasthma, kodikos: agreement.source.code,
                hmeromhnia: mongoose.trusted({ $gte: new Date(range.from), $lt: addDaysUtc(range.through, 1) }) }), session);
            if (useMonthly) {
                await verifyMonthly?.(scope, control, session);
                source = { mode: 'APPROVED', rows: rows.filter(row => row.ergani_pipeline?.cards_pending === false &&
                    row.ergani_pipeline.calculation_pending === false),
                version: [String(control._id), control.successful_calculation_version, control.last_successful_calculation_id ?? null] };
            } else {
                const coverage = new Map(), currentRows = [];
                for (const row of rows) {
                    const interim = row.ergani_pipeline?.interim;
                    if (!interim?.available || row.ergani_pipeline.cards_pending !== false ||
                        !interim.from || !interim.through) continue;
                    const key = `${interim.from}|${interim.through}`;
                    if (!coverage.has(key)) coverage.set(key, await loadIncrementalScope({ scope,
                        from: interim.from, through: interim.through, employeeCode: agreement.source.code,
                        loadFrozenContext, session }));
                    const week = coverage.get(key).weeks.get(interimWeekKey(row));
                    if (!currentProjection(row, week) || needsDecisionReview(row, week.approvalContext)) continue;
                    currentRows.push(projectInterimLoanDay(row));
                }
                source = { mode: 'INTERIM', rows: currentRows, version: [String(control._id)] };
            }
        }
        const result = new Map(), duplicates = new Set();
        for (const row of source.rows) {
            if (isReceivedLoan(row)) continue;
            const day = dateKeyUtc(row.hmeromhnia);
            if (!day || day < range.from || day > range.through) continue;
            if (result.has(day)) duplicates.add(day);
            const validationClass = source.mode === 'CORRECTED' ? 'FINALIZED' : source.mode;
            const normalV2 = day >= '2026-11-01' && !control.historical_reconstruction_status &&
                row.employment_time_result != null;
            const time = normalV2 ? certifiedTime(row) : null;
            if (normalV2 ? !time || time.payable === null || time.recognized === null :
                !safeFacts(row, validationClass === 'FINALIZED')) {
                result.set(day, null);
                continue;
            }
            const item = { day, mode: source.mode, contract: FACT_CONTRACT,
                sourceVersion: source.mode === 'INTERIM' ? [...source.version, row.ergani_pipeline.interim.input_revision] : source.version };
            const week = source.weeks?.get(getMondaySundayWeekRange(day).weekStartKey);
            item.context = week || currentLoanWeek(scope, agreement.source, row, source.mode === 'INTERIM');
            let weeklyRow, isHoliday;
            if (week) {
                if (new Set(week.daily.map(record => dateKeyUtc(record.hmeromhnia))).size !== week.daily.length) throw mismatch();
                const weeklyDays = week.daily.filter(record => dateKeyUtc(record.hmeromhnia) === day);
                const calendar = week.calendar.filter(record => dateKeyUtc(record.hmeromhnia) === day);
                weeklyRow = weeklyDays.length === 1 ? weeklyDays[0] : null;
                isHoliday = calendar.length === 1 ? calendar[0].is_holiday : null;
            }
            item.facts = projectFrozenLoanFacts(row, weeklyRow, isHoliday, isFinal(item), time, isInterim(item));
            if (time?.result.weeklySettlement) {
                const settlement = time.result.weeklySettlement;
                item.context = { ...item.context, weeklySettlement: settlement,
                    boundary: item.context.boundary && { ...item.context.boundary,
                        status: settlement.status === 'PENDING' ? 'PENDING' : item.context.boundary.status } };
            }
            item.revision = publicationFingerprint(item);
            result.set(day, item);
        }
        if (duplicates.size) throw mismatch();
        return result;
    }

    function assertRange(agreement, range) {
        if (agreement.state !== 'APPROVED') throw denied();
        if (range.from < agreement.from || range.through > agreement.through) throw mismatch();
    }

    async function fenceOpenSource(agreement, range, session) {
        const scope = monthScope(agreement.team, agreement.source, range.from);
        const control = await query(Period.findOne(scope), session);
        if (control?.status !== 'OPEN') return;
        await assertPeriodControlIndexesReady();
        await fencePeriodForWrite({ scope, expectedToken: { exists: true, stored_status: 'OPEN', version: control.version }, session });
    }

    async function readPublications(agreement, days, session) {
        const keys = days.map(day => `${agreement._id}:${day}`);
        const records = await db.publications.find({ _id: { $in: keys.flatMap(key => [key, `head:${key}`]) } },
            { session }).toArray();
        const byId = new Map(records.map(row => [row._id, row]));
        const versionIds = keys.map(key => byId.get(`head:${key}`)?.publication).filter(Boolean);
        const versions = versionIds.length ? await db.publications.find({ _id: { $in: versionIds } }, { session }).toArray() : [];
        for (const version of versions) byId.set(version._id, version);
        const current = new Map();
        for (const [index, day] of days.entries()) {
            const key = keys[index], head = byId.get(`head:${key}`);
            const item = byId.get(head ? head.publication : key);
            if (head && (!item || item._id !== `${key}:${item.edition}:${item.revision}` ||
                head.revision !== item.revision || head.edition !== item.edition ||
                head.integrity !== item.integrity || item.integrity !== editionFingerprint(item) ||
                item.revision !== publicationFingerprint(item))) throw stale();
            if (item && (item.agreement !== agreement._id || item.day !== day)) throw stale();
            if (item) current.set(day, item);
        }
        return current;
    }

    async function publish(actor, input) {
        const range = dateRange(input);
        if (range.through >= athensBusinessDate()) throw pending('Η δημοσίευση καλύπτει μόνο ολοκληρωμένες ημέρες.');
        return transaction(async session => {
            await assertMembership(actor, session);
            const agreement = await getAgreement(actor, input.agreement, 'source', session);
            assertRange(agreement, range);
            await serialize(actor.team, [agreement.source.company, agreement.target.company], session);
            await verifyRecordedCycles(agreement, range, session);
            const current = await sourceFacts(agreement, range, session, input.mode === 'INTERIM');
            const days = dateKeys(range);
            const unavailable = days.filter(day => !current.get(day));
            if (unavailable.length) {
                const list = dates => dates.map(day => day.split('-').reverse().join('/')).join(', ');
                const missing = unavailable.filter(day => !current.has(day));
                const insufficient = unavailable.filter(day => current.has(day));
                throw pending([
                    missing.length && `Λείπουν αποτελέσματα για τις ημερομηνίες ${list(missing)}.`,
                    insufficient.length && `Δεν τεκμηριώθηκε αποτέλεσμα για τις ημερομηνίες ${list(insufficient)}.`
                ].filter(Boolean).join(' '));
            }
            const incomplete = days.flatMap(day => {
                const item = current.get(day);
                const missing = item.contract === FACT_CONTRACT ? employmentGaps(item.facts, isFinal(item), isInterim(item)) : [];
                return missing.length ? [{ day, missing }] : [];
            });
            if (incomplete.length) {
                const { labels } = describeLoanResults([]);
                const missing = incomplete.map(({ day, missing }) =>
                    `${day.split('-').reverse().join('/')} (${missing.map(key => labels[key] || key).join(', ')})`);
                throw pending(`Δεν τεκμηριώθηκαν τα αποτελέσματα για ${missing.join(', ')}.`);
            }
            const byDay = await readPublications(agreement, days, session);
            if (days.some(day => !isFinal(current.get(day)) && byDay.has(day) && isFinal(byDay.get(day)))) {
                throw pending('Η ενδιάμεση δημοσίευση δεν μπορεί να αντικαταστήσει οριστικοποιημένο αποτέλεσμα.');
            }
            const changedDays = days.filter(day => !byDay.has(day) ||
                byDay.get(day).revision !== current.get(day).revision ||
                !isDeepStrictEqual(byDay.get(day).sourceVersion, current.get(day).sourceVersion));
            if (changedDays.length) await fenceOpenSource(agreement, range, session);
            const changed = [];
            for (const day of changedDays) {
                const item = current.get(day);
                const previous = byDay.get(day);
                const edition = previous ? (previous.edition || 1) + 1 : 1;
                const key = `${agreement._id}:${day}`;
                const publication = `${key}:${edition}:${item.revision}`;
                const record = { _id: publication, ...item, edition, previous: previous?._id ?? null,
                    agreement: agreement._id, publishedBy: actor.user, publishedAt: new Date() };
                const integrity = editionFingerprint(record);
                await db.publications.insertOne({ ...record, integrity }, { session });
                await db.publications.updateOne({ _id: `head:${key}` }, {
                    $set: { publication, edition, revision: item.revision, integrity }
                }, { upsert: true, session });
                changed.push({ day, edition, previous: previous?._id ?? null, publication,
                    before: previous?.revision ?? null, after: item.revision, integrity });
            }
            if (changed.length) await audit(agreement, actor, 'PUBLISHED', { changed }, session);
            return { changed: changed.length };
        });
    }

    async function readPreview(actor, agreement, range, session) {
        assertRange(agreement, range);
        await verifyRecordedCycles(agreement, range, session);
        const period = monthScope(agreement.team, agreement.target, range.from);
        const control = await query(Period.findOne(period), session);
        const finalized = control?.status === 'FINALIZED';
        const days = dateKeys(range);
        const approved = await readPublications(agreement, days, session);
        const published = [...approved.values()];
        const readSource = interim => sourceFacts(agreement, range, session, interim).catch(error => {
            if (error.statusCode !== 409) throw error;
            return new Map();
        });
        const current = published.some(row => row.mode !== 'INTERIM') ? await readSource(false) : new Map();
        const provisional = published.some(row => row.mode === 'INTERIM') ? await readSource(true) : new Map();
        const rowId = day => hashCanonical([agreement.team, agreement.target.company, agreement.target.employee, agreement.target.hire, day]);
        const receipts = await db.receipts.find({ _id: { $in: days.map(rowId) } }, { session }).toArray();
        const received = new Map(receipts.map(row => [row.day, row]));
        const target = agreement.target;
        const nativeRows = finalized ? [] : await ProdhlomenaOrariaModel.collection.find({
            team: agreement.team, company_kod: target.company, kodikos: target.code,
            hmeromhnia: { $gte: new Date(range.from), $lt: addDaysUtc(range.through, 1) }
        }, { session }).toArray();
        const destination = new Map();
        const duplicates = new Set();
        for (const native of nativeRows) {
            const day = dateKeyUtc(native.hmeromhnia);
            if (destination.has(day) || native.ypokatasthma !== target.branch) duplicates.add(day);
            destination.set(day, native);
        }
        const rows = days.map(day => {
            const item = approved.get(day), existing = received.get(day);
            const native = destination.get(day);
            const nativeFingerprint = native ? hashCanonical(native) : null;
            const canonical = (item?.mode === 'INTERIM' ? provisional : current).get(day);
            const ready = item && publicationIsCurrent(item, canonical);
            const validReceipt = existing?.agreement === agreement._id && existing.source === agreement.source.company &&
                existing.company === target.company && existing.branch === target.branch && existing.employee === target.employee &&
                existing.code === target.code && existing.employment === target.hire &&
                existing.revision === publicationFingerprint(existing);
            const sameFinalizedFacts = finalized && ready && validReceipt &&
                existing.mode !== 'INTERIM' && item.mode !== 'INTERIM' &&
                (hashCanonical(existing.facts) === hashCanonical(item.facts) || sameOriginalFacts(existing.facts, item.facts));
            const receivedSameVersion = validReceipt && existing.revision === item?.revision &&
                (!item?.edition || item.edition === existing.publicationEdition) &&
                isDeepStrictEqual(existing.sourceVersion, item?.sourceVersion);
            const marker = native?.ergani_pipeline?.employment_loan;
            const intactMaterialization = existing?.destination && native &&
                existing.destination.id === String(native._id) && existing.destination.fingerprint === nativeFingerprint &&
                marker?.receipt === existing._id && marker.revision === existing.revision;
            const eligibleUpgrade = ready && validReceipt && !existing.corrective &&
                item.edition > (existing.publicationEdition || 1) && !(!isFinal(item) && isFinal(existing));
            const conflict = finalized ? existing && !validReceipt : duplicates.has(day) ||
                (ready && isInterim(item) && (native?.is_locked === true && !intactMaterialization || marker && isFinal(marker))) ||
                (marker && !intactMaterialization) || (existing?.destination && !intactMaterialization) ||
                (existing && !(intactMaterialization && receivedSameVersion) && !eligibleUpgrade);
            const missing = ready ? employmentGaps(item.facts, isFinal(item), isInterim(item)) : [];
            return { day, state: !item ? 'MISSING' : !ready ? 'STALE' :
                conflict ? 'CONFLICT' : (receivedSameVersion && (finalized || intactMaterialization)) || sameFinalizedFacts ? 'RECEIVED' :
                    item.contract === FACT_CONTRACT && missing.length === 0 ? 'READY' : 'INCOMPLETE',
            mode: ready ? item.mode : null, facts: ready ? item.facts : null,
            missing, revision: ready ? item.revision : null, publication: ready ? item : null, existing, native,
            nativeFingerprint, key: rowId(day) };
        });
        const state = await getPeriodControl({ scope: period, recordResolver: () => control, session });
        return { rows, period, state, control, canWrite: state.stored_status === 'OPEN' &&
                [MODES.NORMAL, MODES.HISTORICAL_RECONSTRUCTED].includes(state.effective_mode) &&
                !control?.active_calculation_id,
            confirmation: hashCanonical([actor.user, agreement._id, range, stateToken(state), state.effective_mode,
                state.historical_reconstruction_version, state.current_dependency_fingerprint,
                rows.map(row => [row.day, row.publication?._id, row.revision, row.nativeFingerprint, row.existing?.revision])]) };
    }

    async function preview(actor, input) {
        const range = dateRange(input);
        await assertMembership(actor);
        const page = input.page === 'all' ? 'all' : Number(input.page || 1);
        if (page !== 'all' && (!Number.isSafeInteger(page) || page < 1)) throw denied();
        const agreement = await getAgreement(actor, input.agreement, 'target');
        const result = await readPreview(actor, agreement, range, null);
        const size = 10;
        const { columns, totals, labels } = describeLoanResults(result.rows);
        const contexts = [...new Map(result.rows.filter(row => row.publication?.context)
            .map(({ publication }) => [publication.context.from, publication.context])).values()];
        const selected = page === 'all' ? result.rows : result.rows.slice((page - 1) * size, page * size);
        return { total: result.rows.length, page, pages: Math.ceil(result.rows.length / size), confirmation: result.confirmation,
            targetFinalized: result.control?.status === 'FINALIZED',
            targetMode: result.state.effective_mode,
            canWrite: result.canWrite && result.rows.every(row => ['READY', 'RECEIVED'].includes(row.state)) &&
                result.rows.some(row => row.state === 'READY'),
            columns, totals, labels, contexts, completeness: {
                ready: result.rows.filter(row => ['READY', 'RECEIVED'].includes(row.state)).length,
                modes: [...new Set(result.rows.map(row => row.mode).filter(Boolean))],
                missing: [...new Set(result.rows.flatMap(row => row.missing))],
                pendingWeeks: contexts.filter(week => week.boundary?.status === 'PENDING').map(week => week.from),
                payrollCertified: false
            }, rows: selected.map(({ day, state, mode, facts, missing }) => ({ day, state, mode, facts, missing,
                restWorkHours: restWorkHours(facts) })) };
    }

    async function receive(actor, input) {
        const range = dateRange(input);
        return transaction(async session => {
            await assertMembership(actor, session);
            const agreement = await getAgreement(actor, input.agreement, 'target', session);
            const result = await readPreview(actor, agreement, range, session);
            if (!result.canWrite) throw restricted('παραλαβή', 'Η περίοδος προορισμού δεν είναι ανοικτή για ενημέρωση.', 'LOAN_TARGET_CLOSED');
            if (result.rows.every(row => row.state === 'RECEIVED')) return { changed: 0 };
            if (result.confirmation !== input.confirmation) throw stale();
            if (result.rows.some(row => row.state === 'CONFLICT')) throw receiptConflict(
                'Υπάρχει ασυμβατότητα με εγγραφή προορισμού, προηγούμενη έκδοση ή οριστικοποιημένο αποτέλεσμα.');
            if (result.rows.some(row => !['READY', 'RECEIVED'].includes(row.state))) {
                throw pending('Η δημοσίευση δεν περιέχει πλήρη πιστοποιημένα στοιχεία Απασχολήσεων.');
            }
            const changed = result.rows.filter(row => row.state === 'READY');
            if (!changed.length) return { changed: 0 };
            await serialize(actor.team, [agreement.source.company, agreement.target.company], session);
            await assertPeriodControlIndexesReady();
            await fenceOpenSource(agreement, range, session);
            await fencePeriodForWrite({ scope: result.period, expectedToken: stateToken(result.state), session });
            const target = agreement.target;
            const loadedRowIds = changed.filter(row => row.native).map(row => row.native._id);
            if (loadedRowIds.length) {
                const protection = await loadAppliedRepoTransferProtectionContext({ session,
                    scopes: [{ team: actor.team, company_kod: target.company, ypokatasthma: target.branch, loadedRowIds }] });
                if (protection.hasConflicts || Object.keys(protection.entriesByRowId).length) throw receiptConflict(
                    'Η αντικατάσταση επηρεάζει ήδη εφαρμοσμένη μεταφορά ΡΕΠΟ.');
            }
            const changes = [];
            for (const { day, key, publication, existing, native, nativeFingerprint } of changed) {
                const approvedAt = new Date();
                const identity = { _id: native?._id ?? new mongoose.Types.ObjectId(), team: actor.team, company_kod: target.company,
                    ypokatasthma: target.branch, kodikos: target.code, hmeromhnia: native?.hmeromhnia ?? new Date(day) };
                const stored = { ...publication.facts, ...identity, ...Object.fromEntries(
                    ['__v', 'createdAt', 'updatedAt']
                        .filter(key => native && Object.hasOwn(native, key)).map(key => [key, native[key]])),
                    is_locked: true, locked_by: actor.user, locked_at: approvedAt,
                    ergani_pipeline: { employment_loan: { receipt: key, agreement: agreement._id, revision: publication.revision,
                        mode: publication.mode, publication: publication._id, edition: publication.edition } } };
                const fingerprint = hashCanonical(stored);
                // The raw model collection preserves absent fields and explicit nulls without schema defaults.
                const daily = ProdhlomenaOrariaModel.collection;
                if (native) {
                    if ((await daily.replaceOne(identity, stored, { session })).matchedCount !== 1) throw stale();
                } else await daily.insertOne(stored, { session });
                const receipt = { _id: key, team: actor.team, agreement: agreement._id,
                    company: actor.company, branch: agreement.target.branch, employee: agreement.target.employee,
                    code: agreement.target.code, employment: agreement.target.hire, source: agreement.source.company,
                    day, mode: publication.mode, facts: publication.facts, revision: publication.revision,
                    contract: publication.contract, context: publication.context, sourceVersion: publication.sourceVersion,
                    publication: publication._id, publicationEdition: publication.edition,
                    destination: { id: String(identity._id), fingerprint },
                    receivedAt: approvedAt, receivedBy: actor.user };
                if (existing) {
                    const replaced = await db.receipts.replaceOne({ _id: key, revision: existing.revision }, receipt, { session });
                    if (replaced.matchedCount !== 1) throw stale();
                } else await db.receipts.insertOne(receipt, { session });
                const operation = native ? 'REPLACE' : 'INSERT';
                await audit(agreement, actor, 'DAY_MATERIALIZED', { day, operation, publication: publication._id,
                    priorPublication: existing?.publication ?? null, priorReceiptRevision: existing?.revision ?? null,
                    priorApprover: existing?.receivedBy ?? null, priorApprovalAt: existing?.receivedAt ?? null,
                    before: native ?? null, beforeFingerprint: nativeFingerprint, afterFingerprint: fingerprint }, session);
                changes.push({ day, operation, destination: receipt.destination, publication: publication._id,
                    edition: publication.edition, after: publication.revision });
            }
            await audit(agreement, actor, 'RECEIVED', { changes }, session);
            return { changed: changes.length };
        });
    }

    function correctiveSession(actor) {
        const session = { userId: actor.user, userName: actor.name, userRole: actor.role };
        try { assertCriticalEmploymentDecisionRole(session); }
        catch { throw denied(); }
        return session;
    }

    async function readCorrectiveCase(queryFilter, session) {
        const request = Corrective.findOne(queryFilter).select('case_id status result_version baseline_fingerprint ' +
            'baseline_snapshot_reference corrected_context.loan_transfer_corrections corrected_result.loan_transfer_fingerprint');
        request.mongooseOptions({ employmentCorrectiveEnvelopeOnly: true });
        return query(request, session);
    }

    async function approvedDestinationEvidence(agreement, row, result, correctiveCase, session) {
        const receipt = row.existing;
        if (!receipt || receipt.agreement !== agreement._id || receipt.source !== agreement.source.company ||
            receipt.company !== agreement.target.company || receipt.employee !== agreement.target.employee ||
            receipt.employment !== agreement.target.hire || receipt.day !== row.day || receipt.mode === 'INTERIM' ||
            !safeFacts(receipt.facts) || !isFingerprint(receipt.revision)) throw missingBaseline();
        if (!receipt.corrective) {
            if (!(result.control.finalized_at instanceof Date) || !(receipt.receivedAt instanceof Date) ||
                receipt.receivedAt > result.control.finalized_at ||
                receipt.revision !== publicationFingerprint(receipt)) throw missingBaseline();
            return { kind: 'PRE_FINALIZATION_RECEIPT', revision: receipt.revision,
                received_at: receipt.receivedAt, publication_version: receipt.sourceVersion };
        }
        const savedCase = receipt.corrective.case_id === correctiveCase.case_id ? correctiveCase : await readCorrectiveCase({
            ...result.period, case_id: receipt.corrective.case_id, status: 'CLOSED',
            baseline_snapshot_reference: correctiveCase.baseline_snapshot_reference,
            baseline_fingerprint: correctiveCase.baseline_fingerprint
        }, session);
        const evidence = savedCase?.corrected_context?.loan_transfer_corrections;
        const prior = evidence?.find(item => item.key === row.key);
        if (!prior || hashCanonical(evidence) !== savedCase.corrected_result?.loan_transfer_fingerprint ||
            prior.source.revision !== receipt.revision || hashCanonical(prior.after) !== hashCanonical(receipt.facts)) throw missingBaseline();
        return { kind: 'CORRECTIVE_RECEIPT', revision: receipt.revision, case_id: savedCase.case_id,
            result_fingerprint: receipt.corrective.result_fingerprint, publication_version: receipt.sourceVersion };
    }

    async function verifyCorrectiveDestinationSnapshot(result, agreement, range, changes, session) {
        const request = Frozen.findOne({ ...result.period, _id: result.control.frozen_snapshot_id,
            frozen_snapshot_fingerprint: result.control.frozen_snapshot_fingerprint });
        request.mongooseOptions({ employmentFrozenEnvelopeOnly: true });
        const baseline = await query(request, session);
        if (!baseline) throw missingBaseline();
        const code = agreement.target.code;
        let rows;
        if (baseline.storage_manifest) {
            try { rows = await readFrozenDailySlice(connection, baseline, { session, ...range, employeeCodes: new Set([code]) }); }
            catch (error) { if (error.statusCode === 409) throw missingBaseline(); throw error; }
        } else {
            if (!Array.isArray(baseline.frozen_snapshot?.daily_results) ||
                storedFrozenFingerprint(baseline.frozen_snapshot) !== result.control.frozen_snapshot_fingerprint) throw missingBaseline();
            rows = baseline.frozen_snapshot.daily_results;
        }
        const byDay = new Map(changes.map(item => [item.target.date, item.key]));
        if (rows.some(row => String(row.kodikos) === code && byDay.has(dateKeyUtc(row.hmeromhnia)) &&
            row.ergani_pipeline?.employment_loan?.receipt !== byDay.get(dateKeyUtc(row.hmeromhnia)))) throw overlappingBaseline();
    }

    async function prepareCorrective(actor, agreement, range, session) {
        const result = await readPreview(actor, agreement, range, session);
        const control = result.control;
        if (control?.status !== 'FINALIZED' || !control.frozen_snapshot_id || !control.frozen_snapshot_fingerprint) throw missingCase();
        const correctiveCase = await readCorrectiveCase({ ...result.period, status: 'ACTIVE',
            baseline_snapshot_reference: control.frozen_snapshot_id, baseline_fingerprint: control.frozen_snapshot_fingerprint }, session);
        if (!correctiveCase) throw missingCase();
        const beforeCase = correctiveCase.corrected_context?.loan_transfer_corrections;
        if (beforeCase && hashCanonical(beforeCase) !== correctiveCase.corrected_result?.loan_transfer_fingerprint) throw missingBaseline();
        if (result.rows.some(row => !row.publication || row.mode === 'INTERIM' || row.mode === 'APPROVED')) throw pending();
        const changed = [];
        for (const row of result.rows) {
            if (row.mode !== 'CORRECTED' || row.state === 'RECEIVED') continue;
            if (row.state !== 'READY') throw pending('Η διορθωμένη δημοσίευση έχει ελλείψεις πιστοποιημένων αποτελεσμάτων.');
            const beforeEvidence = await approvedDestinationEvidence(agreement, row, result, correctiveCase, session);
            const differences = compareCorrectiveLoanFacts(row.existing.facts, row.publication.facts)
                .filter(change => !isDeepStrictEqual(change.before, change.after));
            if (!differences.length) continue;
            const [sourceId, sourceFingerprint] = row.publication.sourceVersion || [];
            if (!id(sourceId) || !isFingerprint(sourceFingerprint)) throw pending();
            const publishedScope = monthScope(agreement.team, agreement.source, row.day);
            const sourceCase = await readCorrectiveCase({ ...publishedScope, _id: sourceId, status: 'CLOSED',
                corrected_result_fingerprint: sourceFingerprint }, session);
            if (!sourceCase) throw pending();
            changed.push({ key: row.key, agreement: agreement._id, before: row.existing.facts, after: row.publication.facts,
                before_evidence: beforeEvidence, source: { company: agreement.source.company, branch: agreement.source.branch,
                    employee: agreement.source.employee, employment: agreement.source.hire, employee_kodikos: agreement.source.code,
                    period_start: publishedScope.period_start, case_id: sourceCase.case_id, baseline: sourceCase.baseline_fingerprint,
                    result: sourceFingerprint, revision: row.revision, publication: row.publication._id,
                    approved_by: row.publication.publishedBy, approved_at: row.publication.publishedAt },
                target: { company: agreement.target.company, branch: agreement.target.branch, employee: agreement.target.employee,
                    employment: agreement.target.hire, employee_kodikos: agreement.target.code, date: row.day,
                    case_id: correctiveCase.case_id, baseline: correctiveCase.baseline_fingerprint,
                    snapshot: String(correctiveCase.baseline_snapshot_reference) } });
        }
        if (changed.length) await verifyCorrectiveDestinationSnapshot(result, agreement, range, changed, session);
        const confirmation = correctiveLoanPreviewFingerprint([actor.team, actor.company, actor.user, agreement._id,
            range, result.period, correctiveCase.case_id, correctiveCase.result_version, correctiveCase.baseline_fingerprint,
            result.rows.map(row => [row.day, row.revision, row.existing?.revision]), changed]);
        return { ...result, correctiveCase, changed, confirmation };
    }

    async function previewCorrective(actor, input) {
        await assertMembership(actor);
        correctiveSession(actor);
        const range = dateRange(input);
        const agreement = await getAgreement(actor, input.agreement, 'target');
        const prepared = await prepareCorrective(actor, agreement, range, null);
        return { case_id: prepared.correctiveCase.case_id, confirmation: prepared.confirmation,
            canApprove: prepared.changed.length > 0, rows: prepared.changed.map(item => ({
                day: item.target.date, source_case_id: item.source.case_id,
                differences: compareCorrectiveLoanFacts(item.before, item.after).map(change => ({
                    ...change, label: factLabels.get(change.field) || change.field })) })) };
    }

    async function receiveCorrective(actor, input) {
        const range = dateRange(input);
        const userSession = correctiveSession(actor);
        if (input.confirmed !== true || !isFingerprint(input.confirmation)) throw stale();
        const approvalKey = hashCanonical([actor.team, actor.company, actor.user, input.agreement, range, input.confirmation]);
        return transaction(async session => {
            await assertMembership(actor, session);
            const agreement = await getAgreement(actor, input.agreement, 'target', session);
            assertRange(agreement, range);
            // Same write intent as publication and ordinary receipt. Retry the
            // whole transaction on a MongoDB write conflict.
            const replay = await db.correctiveApprovals.findOne({ _id: approvalKey }, { session });
            if (replay) return { changed: 0, idempotent: true, case_id: replay.case_id };
            const prepared = await prepareCorrective(actor, agreement, range, session);
            if (!timingSafeEqual(Buffer.from(prepared.confirmation), Buffer.from(input.confirmation))) throw stale();
            if (!prepared.changed.length) return { changed: 0, case_id: prepared.correctiveCase.case_id };
            await serialize(actor.team, [agreement.source.company, agreement.target.company], session);
            const saved = await saveCorrectiveLoanResult({ session: userSession, scope: prepared.period,
                correctiveCase: prepared.correctiveCase, loanChanges: prepared.changed, dbSession: session }).catch(error => {
                if (error.code === 'CORRECTIVE_CALCULATION_CONFLICT') throw stale();
                if (error.code === 'CORRECTIVE_BASELINE_MISMATCH') throw missingBaseline();
                if (error.code === 'CORRECTIVE_LOAN_NATIVE_DAY_CONFLICT') throw overlappingBaseline();
                throw error;
            });
            const byKey = new Map(prepared.rows.map(row => [row.key, row]));
            for (const change of prepared.changed) {
                const row = byKey.get(change.key);
                const updated = await db.receipts.updateOne({ _id: change.key, revision: row.existing.revision }, { $set: {
                    mode: 'CORRECTED', facts: change.after, revision: row.revision, sourceVersion: row.publication.sourceVersion,
                    contract: row.publication.contract, context: row.publication.context,
                    publication: row.publication._id, publicationEdition: row.publication.edition,
                    receivedAt: new Date(), receivedBy: actor.user, corrective: saved
                } }, { session });
                if (updated.matchedCount !== 1) throw stale();
            }
            await db.correctiveApprovals.insertOne({ _id: approvalKey, ...saved, agreement: agreement._id,
                actor: actor.user, target: actor.company, range, approvedAt: new Date() }, { session });
            await audit(agreement, actor, 'CORRECTIVE_RECEIVED', { ...saved,
                changes: prepared.changed.map(item => ({ key: item.key, source: item.source, target: item.target,
                    before: item.before_evidence })) }, session);
            return { changed: prepared.changed.length, case_id: saved.case_id };
        });
    }

    async function list(actor, page = 1, side) {
        await assertMembership(actor);
        if (!Number.isSafeInteger(page) || page < 1 || page > 10000 ||
            side !== undefined && side !== 'source' && side !== 'target') throw denied();
        const source = { 'source.company': actor.company };
        const target = { 'target.company': actor.company };
        const scope = side === 'source' ? { ...source, state: { $in: ['REQUESTED', 'APPROVED'] } }
            : side === 'target' ? target : { $or: [source, target] };
        const pageSize = 25;
        const [result] = await db.agreements.aggregate([
            { $match: { team: actor.team, ...scope } },
            { $sort: { requestedAt: -1, _id: 1 } },
            { $project: { from: 1, through: 1, evidence: 1, state: 1, requestedAt: 1,
                worker: { $cond: [{ $eq: ['$source.company', actor.company] }, '$source', '$target'] } } },
            { $group: { _id: '$worker.employee', code: { $first: '$worker.code' }, requestedAt: { $first: '$requestedAt' },
                agreements: { $push: { _id: '$_id', from: '$from', through: '$through', evidence: '$evidence', state: '$state' } } } },
            { $facet: {
                employees: [{ $sort: { requestedAt: -1, _id: 1 } }, { $skip: (page - 1) * pageSize }, { $limit: pageSize }],
                count: [{ $count: 'total' }]
            } }
        ]).toArray();
        const employees = result?.employees || [];
        const ids = employees.map(worker => id(worker._id)).filter(Boolean);
        const people = ids.length ? await ErgazomenoiModel.find({ team: actor.team, company_kod: actor.company,
            _id: mongoose.trusted({ $in: ids }) }).select('kodikos eponymo onoma').lean() : [];
        const byId = new Map(people.map(person => [String(person._id), person]));
        return { total: result?.count[0]?.total || 0, pageSize, employees: employees.map(({ _id, code, agreements }) => {
            const person = byId.get(_id);
            return { _id, code, agreements, fullName: person?.kodikos === code ?
                [text(person.eponymo), text(person.onoma)].filter(Boolean).join(' ') : '' };
        }) };
    }

    async function reviewVisibility(actor, input) {
        const range = dateRange(input, false);
        const { branch = '' } = input;
        if (typeof branch !== 'string' || (branch && !/^\d{4}$/.test(branch))) throw denied();
        await assertMembership(actor);

        const lender = await ErgazomenoiModel.exists(finalizedEmployeeFilter({
            team: actor.team, company_kod: actor.company,
            ...(branch ? { ypokatasthma: branch } : {}),
            afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: false,
            hmnia_enarxhs_daneismoy: mongoose.trusted({ $lt: addDaysUtc(range.through, 1) }),
            $or: [{ hmnia_lhxhs_daneismoy: null },
                { hmnia_lhxhs_daneismoy: mongoose.trusted({ $gte: new Date(range.from) }) }]
        }));
        if (lender) return { visible: true };

        const [agreement, receipt] = await Promise.all([
            db.agreements.findOne({ team: actor.team, 'target.company': actor.company,
                ...(branch ? { 'target.branch': branch } : {}), state: { $in: ['APPROVED', 'REVOKED'] },
                from: { $lte: range.through }, through: { $gte: range.from } }, { projection: { _id: 1 } }),
            db.receipts.findOne({ team: actor.team, company: actor.company, ...(branch ? { branch } : {}),
                day: { $gte: range.from, $lte: range.through } }, { projection: { _id: 1 } })
        ]);
        return { visible: Boolean(agreement || receipt) };
    }

    async function receivedForReview(actor, input) {
        await assertMembership(actor);
        const branch = text(input.branch), code = text(input.code), page = Number(input.page || 1);
        if (input.summary === 'true') {
            if (branch && !/^\d{4}$/.test(branch)) throw denied();
            const range = dateRange(input);
            const excess = contractExcessColumns.map(({ field }) => field);
            const fields = [...DAILY_NUMBER_FIELDS.map(([key]) => key), ...excess];
            const [summary] = await db.receipts.aggregate([
                { $match: { team: actor.team, company: actor.company, ...(branch && { branch }), ...(code && { code }),
                    day: { $gte: range.from, $lte: range.through },
                    $or: [{ destination: { $exists: true } }, { corrective: { $exists: true } }] } },
                { $group: { _id: null, days: { $sum: 1 }, ...Object.fromEntries(fields.flatMap(key => [
                    [key, { $sum: `$facts.${key}` }],
                    [`count_${key}`, { $sum: { $cond: [{ $isNumber: `$facts.${key}` }, 1, 0] } }],
                    ...(excess.includes(key) ? [[`present_${key}`, { $sum: { $cond: [
                        { $ne: [{ $type: `$facts.${key}` }, 'missing'] }, 1, 0] } }]] : [])
                ])) } }
            ]).toArray();
            return { days: summary?.days ?? 0, facts: summary ? Object.fromEntries(fields.filter(key =>
                !excess.includes(key) || summary[`present_${key}`] > 0).map(key =>
                [key, summary[`count_${key}`] === summary.days ? summary[key] : null])) : null };
        }
        if (!/^\d{4}$/.test(branch)) {
            throw Object.assign(new Error(
                'Η εμφάνιση των παραλαβών σταμάτησε επειδή δεν επιλέχθηκε συγκεκριμένο παράρτημα. ' +
                '1. Επιλέξτε το παράρτημα από τη λίστα. 2. Πατήστε ξανά «Εμφάνιση για το επιλεγμένο εύρος». ' +
                'Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: LOAN_REVIEW_BRANCH_REQUIRED.'
            ), { statusCode: 400, code: 'LOAN_REVIEW_BRANCH_REQUIRED' });
        }
        if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw denied();
        const range = dateRange(input);
        const filter = { team: actor.team, 'target.company': actor.company, 'target.branch': branch,
            ...(code ? { 'target.code': code } : {}), state: { $in: ['APPROVED', 'REVOKED'] },
            from: { $lte: range.through }, through: { $gte: range.from } };
        const agreements = await db.agreements.find(filter).sort({ 'target.code': 1, _id: 1 })
            .skip((page - 1) * 10).limit(11).toArray();
        const selected = agreements.slice(0, 10);
        const receipts = selected.length ? await db.receipts.find({ team: actor.team, company: actor.company, branch,
            agreement: { $in: selected.map(agreement => agreement._id) }, day: { $gte: range.from, $lte: range.through } }).toArray() : [];
        const publications = receipts.map(row => row.publication).filter(Boolean);
        const evidence = new Map(publications.length ? (await db.publications.find({ _id: { $in: publications } })
            .toArray()).map(row => [row._id, row]) : []);
        const materializedIds = receipts.filter(row => row.destination && !row.corrective)
            .map(row => id(row.destination.id)).filter(Boolean).map(value => new mongoose.Types.ObjectId(value));
        const materialized = new Map(materializedIds.length ? (await ProdhlomenaOrariaModel.collection.find({
            _id: { $in: materializedIds }, team: actor.team, company_kod: actor.company, ypokatasthma: branch
        }).toArray()).map(row => [String(row._id), row]) : []);
        const byDay = new Map(receipts.map(row => [`${row.agreement}:${row.day}`, row]));
        const rows = [];
        for (const agreement of selected) {
            const intersection = { from: agreement.from > range.from ? agreement.from : range.from,
                through: agreement.through < range.through ? agreement.through : range.through };
            const company = await query(CompaniesModel.findOne({ _id: agreement.source.company, team: actor.team })
                .select('eponymia'), null);
            for (const day of dateKeys(intersection)) {
                const row = byDay.get(`${agreement._id}:${day}`);
                if (!row) continue;
                const publication = evidence.get(row.publication);
                const native = row.destination && !row.corrective ? materialized.get(row.destination.id) : null;
                const destinationFacts = native && Object.fromEntries(Object.keys(row.facts).map(key => [key, native[key]]));
                const matching = row.employee === agreement.target.employee && row.code === agreement.target.code &&
                    row.employment === agreement.target.hire && row.source === agreement.source.company &&
                    row.revision === publicationFingerprint(row) && (!usesFullDigest(row) ||
                        (publication?.agreement === agreement._id && publication.day === day &&
                            publication.edition === row.publicationEdition && publication.revision === row.revision &&
                            publication.integrity === editionFingerprint(publication))) &&
                    (!row.destination || row.corrective || (native?.ergani_pipeline?.employment_loan?.receipt === row._id &&
                        native.kodikos === row.code && dateKeyUtc(native.hmeromhnia) === day &&
                        hashCanonical(native) === row.destination.fingerprint &&
                        hashCanonical(destinationFacts) === hashCanonical(row.facts)));
                const facts = matching ? destinationFacts ?? row.facts : null;
                rows.push({ day, code: agreement.target.code, source: company?.eponymia || '',
                    state: matching ? 'RECEIVED' : 'STALE', mode: matching ? row.mode : null,
                    correctiveCaseId: matching ? row.corrective?.case_id : undefined,
                    facts, context: matching ? row.context ?? null : null, restWorkHours: restWorkHours(facts),
                    is_locked: matching, completed_stages: matching ? [1, 2, 3] : [] });
            }
        }
        return { rows, ...describeLoanResults(rows), page, hasNext: agreements.length > 10 };
    }

    return { propose, approve: (actor, input) => changeAgreement(actor, input),
        revoke: (actor, input) => changeAgreement(actor, input, true), publish, preview, receive, list, reviewVisibility, receivedForReview,
        previewCorrective, receiveCorrective };
}

module.exports = { createEmploymentLoanTransferService, hasEmploymentLoanTransferAccess,
    hasEmploymentLoanPublicationAccess, readEmploymentLoanPeriod, loadFrozenLoanDays, loadMonthlyLoanCoverage,
    readLoanRowsBeforeAttestation, collections, restricted };
