'use strict';

const { randomUUID, timingSafeEqual } = require('node:crypto');
const mongoose = require('mongoose');
const { CompaniesModel } = require('../../models/companies');
const { ErgazomenoiModel, IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const Period = require('../../models/apasxoliseisPeriodControl');
const Frozen = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../models/apasxoliseisPeriodCorrectiveCase');
const { normalizeAfm } = require('./daneizomenoiProdhlomenaOrariaUpdateService');
const { buildEmploymentCycles } = require('./employeeEmploymentCycleResolverService');
const { readOperationalHistory } = require('./employeeHistoryOperationalReadService');
const { finalizedEmployeeFilter } = require('../../utils/ergazomenoi/finalizedEmployeeFilter');
const { dateKeyUtc, addDaysUtc } = require('../../utils/date/mondaySundayWeek');
const { athensBusinessDate, interimWeekKey } = require('./employmentInterimScopeService');
const { loadIncrementalScope, currentProjection } = require('./employmentIncrementalScopeService');
const { needsDecisionReview } = require('./employmentInterimReviewService');
const { hashCanonical, storedFrozenFingerprint } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { readFrozenDailySlice, readFrozenReviewGroup } = require('./employmentFrozenSnapshotStorageService');
const { projectCorrectiveReviewGroup } = require('./employmentCorrectiveSnapshotOverlayService');
const { claimCompanyPeriodSerialization } = require('./employeeHistoryPeriodSerializationService');
const { normalizeScope, fencePeriodForWrite, stateToken, projectPeriodControl } = require('./apasxoliseisPeriodControlService');
const { assertPeriodControlIndexesReady } = require('./apasxoliseisPeriodControlIndexGuardService');
const { assertCriticalEmploymentDecisionRole } = require('./apasxoliseisCriticalActionAuthorizationService');
const { correctiveLoanPreviewFingerprint, compareCorrectiveLoanFacts, saveCorrectiveLoanResult } =
    require('./apasxoliseisPeriodLifecycleService');
const { DAILY_NUMBER_FIELDS } = require('./apasxoliseisEmploymentReviewReportService');

const collections = Object.freeze({ agreements: 'Employment_Loan_Agreements', publications: 'Employment_Loan_Publications',
    receipts: 'Employment_Loan_Receipts', audit: 'Employment_Loan_Transfer_Audit',
    correctiveApprovals: 'Employment_Loan_Corrective_Approvals' });
const fields = [...DAILY_NUMBER_FIELDS.map(([key]) => key), 'kathgoria_ergasias_apologistika',
    'kathgoria_adeias_apologistika', 'repo_apologistika', 'adeia_apologistika', 'apousia_apologistika', 'astheneia_apologistika'];
const factLabels = new Map([...DAILY_NUMBER_FIELDS, ['kathgoria_ergasias_apologistika', 'Κατηγορία εργασίας'],
    ['kathgoria_adeias_apologistika', 'Κατηγορία άδειας'], ['repo_apologistika', 'Ρεπό'],
    ['adeia_apologistika', 'Άδεια'], ['apousia_apologistika', 'Απουσία'], ['astheneia_apologistika', 'Ασθένεια']]);
const identityFields = 'team company_kod kodikos ypokatasthma afm amka hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
    'afora_daneismo_ergazomenoy typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy ' +
    'afm_daneizontos_ergodoth afm_daneizomenoy_ergodoth kodikos_ergazomenoy_alloy_ergodoth';
const query = (find, session) => find.session(session).lean();
const id = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) ? value : null;
const restricted = (operation, reason, code, statusCode = 409) => Object.assign(new Error(
    `Η ${operation} σταμάτησε. ${reason} 1. Ελέγξτε την επιλεγμένη εταιρεία, τη συμφωνία και τις ημερομηνίες. ` +
    `2. Ανοίξτε ξανά την προεπισκόπηση πριν επαναλάβετε την ενέργεια. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: ${code}.`),
{ statusCode, code });
const denied = () => restricted('πρόσβαση', 'Δεν επιβεβαιώθηκε το δικαίωμα πρόσβασης.', 'LOAN_ACCESS', 403);
const mismatch = () => restricted('αντιστοίχιση', 'Δεν επιβεβαιώθηκε μοναδικά ο εργαζόμενος ή η σχέση δανεισμού.', 'LOAN_IDENTITY');
const pending = () => restricted('ενημέρωση', 'Λείπουν επίκαιρα και τεκμηριωμένα αποτελέσματα για τις επιλεγμένες ημέρες.', 'LOAN_RESULTS_PENDING');
const stale = () => restricted('παραλαβή', 'Τα δημοσιευμένα αποτελέσματα ή η συμφωνία άλλαξαν μετά την προεπισκόπηση.', 'LOAN_PREVIEW_STALE');
const missingCase = () => restricted('διορθωτική παραλαβή',
    'Δεν βρέθηκε ενεργή διορθωτική υπόθεση. Ανοίξτε τη διορθωτική υπόθεση για το παράρτημα προορισμού από τον Έλεγχο Απασχολήσεων και επιστρέψτε εδώ.', 'LOAN_CORRECTIVE_CASE_REQUIRED');
const missingBaseline = () => restricted('διορθωτική παραλαβή',
    'Δεν επιβεβαιώθηκε το αρχικό παραληφθέν αποτέλεσμα για μία ή περισσότερες ημέρες.', 'LOAN_CORRECTIVE_BASELINE_REQUIRED');
const overlappingBaseline = () => restricted('διορθωτική παραλαβή',
    'Η ίδια ημέρα υπάρχει ήδη ως τοπικό αποτέλεσμα στο παγωμένο στιγμιότυπο του προορισμού.',
    'LOAN_CORRECTIVE_NATIVE_DAY_CONFLICT');
const isFingerprint = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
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

function safeFacts(row) {
    if (!row || !['ΕΡΓ', 'ΜΕ', 'ΑΝ'].includes(row.kathgoria_ergasias_apologistika) &&
        !row.adeia_apologistika && !row.astheneia_apologistika && !row.apousia_apologistika) return null;
    const facts = Object.fromEntries(fields.filter(key => ['number', 'boolean', 'string'].includes(typeof row[key]) ||
        row[key] === null).map(key => [key, row[key]]));
    const actual = facts.ores_pragmatikhs_ergasias_apologistika;
    return typeof actual === 'number' && Number.isFinite(actual) && actual >= 0 ? facts : null;
}

function createEmploymentLoanTransferService(connection = mongoose.connection, { loadFrozenContext, verifyMonthly } = {}) {
    const db = Object.fromEntries(Object.entries(collections).map(([key, name]) => [key, connection.collection(name)]));
    async function transaction(work) {
        const session = await connection.startSession();
        try { return await session.withTransaction(() => work(session)); }
        finally { await session.endSession(); }
    }

    async function assertMembership(actor, session = null) {
        if (!id(actor.company) || !id(actor.user) || !actor.team) throw denied();
        const company = await query(CompaniesModel.findOne({ _id: actor.company, team: actor.team,
            anenergh: mongoose.trusted({ $ne: true }) }).select('afm eponymia users user_id'), session);
        if (!company || ![company.user_id, ...(company.users || [])].some(user => String(user) === actor.user)) throw denied();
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
                if (actor.user === agreement.requestedBy || text(input.evidence) !== agreement.evidence) throw denied();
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
        if (!doc?.frozen_snapshot_fingerprint) throw pending();
        const code = agreement.source.code;
        const read = doc.storage_manifest ? await readFrozenReviewGroup(connection, doc, { ...range, kodikos: code,
            selectGroup: people => ({ codes: people.map(([key]) => key) }), session }) : null;
        const snapshot = read?.snapshot || doc.frozen_snapshot;
        if (!snapshot || !read && storedFrozenFingerprint(snapshot) !== doc.frozen_snapshot_fingerprint) throw pending();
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
        if (correction) {
            await projectCorrectiveReviewGroup(correction, doc, read?.baselineRows || snapshot.daily_results,
                new Set([code]), range.from, range.through);
            if (!correction.corrected_result?.daily_results) throw pending();
        }
        return { mode: correction ? 'CORRECTED' : 'FINALIZED', rows: (correction?.corrected_result.daily_results ||
            snapshot.daily_results).filter(row => row.kodikos === code && row.ypokatasthma === scope.ypokatasthma &&
                (!row.team || row.team === scope.team) && (!row.company_kod || row.company_kod === scope.company_kod)),
        version: correction ? [String(correction._id), correction.corrected_result_fingerprint] :
            [String(doc._id), doc.frozen_snapshot_fingerprint] };
    }

    async function sourceFacts(agreement, range, session, forceInterim = false) {
        const scope = monthScope(agreement.team, agreement.source, range.from);
        const control = await query(Period.findOne(scope), session);
        let source;
        if (control?.status === 'FINALIZED') {
            if (forceInterim) throw pending();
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
                version: [String(control._id), control.successful_calculation_version, control.last_successful_calculation_id] };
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
                    currentRows.push({ ...row, ...(row.is_locked ? {} : interim.fields) });
                }
                source = { mode: 'INTERIM', rows: currentRows, version: [String(control._id)] };
            }
        }
        const result = new Map(), duplicates = new Set();
        for (const row of source.rows) {
            const day = dateKeyUtc(row.hmeromhnia);
            if (!day || day < range.from || day > range.through) continue;
            if (result.has(day)) duplicates.add(day);
            const facts = safeFacts(row);
            const validationClass = source.mode === 'CORRECTED' ? 'FINALIZED' : source.mode;
            result.set(day, facts && { day, mode: source.mode, facts, revision: hashCanonical([validationClass, day, facts]),
                sourceVersion: source.mode === 'INTERIM' ? [...source.version, row.ergani_pipeline.interim.input_revision] : source.version });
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
        await fencePeriodForWrite({ scope, expectedToken: stateToken(projectPeriodControl({ scope, record: control })), session });
    }

    async function publish(actor, input) {
        const range = dateRange(input);
        if (range.through >= athensBusinessDate()) throw pending();
        return transaction(async session => {
            await assertMembership(actor, session);
            const agreement = await getAgreement(actor, input.agreement, 'source', session);
            assertRange(agreement, range);
            await serialize(actor.team, [agreement.source.company, agreement.target.company], session);
            await verifyRecordedCycles(agreement, range, session);
            const current = await sourceFacts(agreement, range, session, input.mode === 'INTERIM');
            const days = dateKeys(range);
            if (days.some(day => !current.get(day))) throw pending();
            const old = await db.publications.find({ agreement: agreement._id,
                day: { $gte: range.from, $lte: range.through } }, { session }).toArray();
            const byDay = new Map(old.map(row => [row.day, row]));
            const changedDays = days.filter(day => byDay.get(day)?.revision !== current.get(day).revision);
            if (changedDays.length) await fenceOpenSource(agreement, range, session);
            const changed = [];
            for (const day of changedDays) {
                const item = current.get(day);
                await db.publications.updateOne({ _id: `${agreement._id}:${day}` }, { $set: {
                    ...item, agreement: agreement._id, publishedBy: actor.user, publishedAt: new Date()
                } }, { upsert: true, session });
                changed.push({ day, before: byDay.get(day)?.revision || null, after: item.revision });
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
        const published = await db.publications.find({ agreement: agreement._id,
            day: { $gte: range.from, $lte: range.through } }, { session }).toArray();
        const approved = new Map(published.map(row => [row.day, row]));
        const readSource = interim => sourceFacts(agreement, range, session, interim).catch(error => {
            if (error.statusCode !== 409) throw error;
            return new Map();
        });
        const current = published.some(row => row.mode !== 'INTERIM') ? await readSource(false) : new Map();
        const provisional = published.some(row => row.mode === 'INTERIM') ? await readSource(true) : new Map();
        const rowId = day => hashCanonical([agreement.team, agreement.target.company, agreement.target.employee, agreement.target.hire, day]);
        const days = dateKeys(range);
        const receipts = await db.receipts.find({ _id: { $in: days.map(rowId) } }, { session }).toArray();
        const received = new Map(receipts.map(row => [row.day, row]));
        const rows = days.map(day => {
            const item = approved.get(day), existing = received.get(day);
            const ready = item && item.revision === (item.mode === 'INTERIM' ? provisional : current).get(day)?.revision;
            const sameFinalizedFacts = control?.status === 'FINALIZED' && ready && existing?.agreement === agreement._id &&
                existing.mode !== 'INTERIM' && item.mode !== 'INTERIM' && hashCanonical(existing.facts) === hashCanonical(item.facts);
            return { day, state: !item ? 'MISSING' : !ready ? 'STALE' :
                existing?.revision === item.revision || sameFinalizedFacts ? 'RECEIVED' : 'READY',
            mode: ready ? item.mode : null, facts: ready ? item.facts : null,
            revision: ready ? item.revision : null, publication: ready ? item : null, existing, key: rowId(day) };
        });
        const state = projectPeriodControl({ scope: period, record: control });
        return { rows, period, state, control, canWrite: state.stored_status === 'OPEN' && state.effective_mode === 'NORMAL' &&
                !control?.active_calculation_id,
            confirmation: hashCanonical([actor.user, agreement._id, range, control?.status || 'OPEN',
                rows.map(row => [row.day, row.revision])]) };
    }

    async function preview(actor, input) {
        const range = dateRange(input);
        await assertMembership(actor);
        const page = Number(input.page || 1);
        if (!Number.isSafeInteger(page) || page < 1) throw denied();
        const agreement = await getAgreement(actor, input.agreement, 'target');
        const result = await readPreview(actor, agreement, range, null);
        const size = 10;
        return { total: result.rows.length, page, pages: Math.ceil(result.rows.length / size), confirmation: result.confirmation,
            targetFinalized: result.control?.status === 'FINALIZED',
            canWrite: result.canWrite && result.rows.every(row => row.publication), rows: result.rows.slice((page - 1) * size, page * size).map(
                ({ day, state, mode, facts }) => ({ day, state, mode, facts })) };
    }

    async function receive(actor, input) {
        const range = dateRange(input);
        return transaction(async session => {
            await assertMembership(actor, session);
            const agreement = await getAgreement(actor, input.agreement, 'target', session);
            const result = await readPreview(actor, agreement, range, session);
            if (!result.canWrite) throw restricted('παραλαβή', 'Η περίοδος προορισμού δεν είναι ανοικτή για ενημέρωση.', 'LOAN_TARGET_CLOSED');
            if (result.confirmation !== input.confirmation) throw stale();
            if (result.rows.some(row => !row.publication)) throw pending();
            const changed = result.rows.filter(row => row.state === 'READY');
            if (!changed.length) return { changed: 0 };
            await serialize(actor.team, [agreement.source.company, agreement.target.company], session);
            await assertPeriodControlIndexesReady();
            await fenceOpenSource(agreement, range, session);
            await fencePeriodForWrite({ scope: result.period, expectedToken: stateToken(result.state), session });
            const changes = [];
            for (const { day, key, publication, existing } of changed) {
                await db.receipts.updateOne({ _id: key }, { $set: { team: actor.team, agreement: agreement._id,
                    company: actor.company, branch: agreement.target.branch, employee: agreement.target.employee,
                    code: agreement.target.code, employment: agreement.target.hire, source: agreement.source.company,
                    day, mode: publication.mode, facts: publication.facts, revision: publication.revision,
                    sourceVersion: publication.sourceVersion, receivedAt: new Date(), receivedBy: actor.user } },
                { session, upsert: true });
                changes.push({ day, before: existing?.revision || null, after: publication.revision });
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
            const publishedMode = receipt.mode === 'CORRECTED' ? 'FINALIZED' : receipt.mode;
            if (!(result.control.finalized_at instanceof Date) || !(receipt.receivedAt instanceof Date) ||
                receipt.receivedAt > result.control.finalized_at ||
                receipt.revision !== hashCanonical([publishedMode, row.day, receipt.facts])) throw missingBaseline();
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
        const dates = new Set(changes.map(item => item.target.date));
        if (rows.some(row => String(row.kodikos) === code && dates.has(dateKeyUtc(row.hmeromhnia)))) throw overlappingBaseline();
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
            if (row.mode !== 'CORRECTED' || row.state !== 'READY') continue;
            const beforeEvidence = await approvedDestinationEvidence(agreement, row, result, correctiveCase, session);
            const differences = compareCorrectiveLoanFacts(row.existing.facts, row.publication.facts);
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

    async function list(actor, page = 1) {
        await assertMembership(actor);
        if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw denied();
        return db.agreements.find({ team: actor.team, $or: [{ 'source.company': actor.company },
            { 'target.company': actor.company }] }).sort({ requestedAt: -1, _id: 1 }).skip((page - 1) * 25).limit(25)
            .map(({ _id, source, target, from, through, evidence, state }) => ({ _id, from, through, evidence, state,
                side: matches(actor.company, source) ? 'source' : 'target',
                code: matches(actor.company, source) ? source.code : target.code })).toArray();
    }

    async function receivedForReview(actor, input) {
        await assertMembership(actor);
        const branch = text(input.branch), code = text(input.code), page = Number(input.page || 1);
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
        const rows = [];
        for (const agreement of agreements.slice(0, 10)) {
            const intersection = { from: agreement.from > range.from ? agreement.from : range.from,
                through: agreement.through < range.through ? agreement.through : range.through };
            const result = agreement.state === 'APPROVED' ? await readPreview(actor, agreement, intersection, null).catch(error => {
                if (error.statusCode !== 409) throw error;
                return null;
            }) : null;
            const display = result?.rows || dateKeys(intersection).map(day => ({ day, state: 'STALE' }));
            const company = await query(CompaniesModel.findOne({ _id: agreement.source.company, team: actor.team })
                .select('eponymia'), null);
            for (const row of display) rows.push({ day: row.day, code: agreement.target.code,
                source: company?.eponymia || '', state: row.state, mode: row.mode || null,
                correctiveCaseId: row.state === 'RECEIVED' ? row.existing?.corrective?.case_id : undefined,
                facts: row.state === 'RECEIVED' ? row.facts : null });
        }
        return { rows, page, hasNext: agreements.length > 10 };
    }

    return { propose, approve: (actor, input) => changeAgreement(actor, input),
        revoke: (actor, input) => changeAgreement(actor, input, true), publish, preview, receive, list, receivedForReview,
        previewCorrective, receiveCorrective };
}

module.exports = { createEmploymentLoanTransferService, collections, restricted };
