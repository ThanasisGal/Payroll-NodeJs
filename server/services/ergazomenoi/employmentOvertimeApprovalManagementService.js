'use strict';

const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { CompaniesModel, YpokatasthmataModel } = require('../../models/companies');
const { ErgazomenoiModel } = require('../../models/ergazomenoi');
const { UserPrivilegesModel } = require('../../models/privileges');
const User = require('../../models/userModel');
const { finalizedEmployeeFilter } = require('../../utils/ergazomenoi/finalizedEmployeeFilter');
const { assertEmploymentTimeTestDatabase } = require('./employmentTimeIsolatedDatabase');
const { localBoundary, addDays } = require('./employmentTimeIntervals');
const { createEmploymentOvertimeApprovalStore } = require('./employmentOvertimeApprovalStore');
const { absenceModel } = require('./employmentOvertimeAbsenceEvidence');
const schemas = require('../../models/employmentOvertimeApprovalManagement');

const forms = Object.freeze({
    read: 'EmploymentOvertimeApprovals', verify: 'EmploymentOvertimeApprovalsVerify',
    revoke: 'EmploymentOvertimeApprovalsRevoke'
});
const route = '/ergazomenoi/programmata/employment-overtime-approvals';
const maxFileSize = 2 * 1024 * 1024;
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const bad = message => failure(400, 'OVERTIME_APPROVAL_INVALID_INPUT', message);
const missing = () => failure(404, 'OVERTIME_APPROVAL_RESOURCE_NOT_FOUND', 'Δεν βρέθηκε διαθέσιμος πόρος.');
const forbidden = () => failure(403, 'OVERTIME_APPROVAL_ACCESS_DENIED', 'Δεν έχετε το απαιτούμενο δικαίωμα.');
const id = value => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);

function text(value, max = 180, required = true) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
        throw bad('Ελέγξτε τα υποχρεωτικά πεδία και το μήκος τους.');
    return value.trim();
}

function values(input, pattern, min = 1, max = 100) {
    if (!Array.isArray(input) || input.length < min || input.length > max ||
        input.some(item => typeof item !== 'string' || !pattern.test(item)) || new Set(input).size !== input.length)
        throw bad('Ελέγξτε την επιλογή εγκαταστάσεων και εργαζομένων.');
    return [...input].sort();
}

const branchPattern = /^\d{4}$/;
const employeePattern = /^[A-Za-z0-9._-]{1,64}$/;

function day(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad('Μη έγκυρη ημερομηνία.');
    const parsed = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw bad('Μη έγκυρη ημερομηνία.');
    return value;
}

function endOf(value) {
    return new Date(localBoundary(addDays(day(value), 1), 0) * 1000);
}
function startOf(value) {
    return new Date(localBoundary(day(value), 0) * 1000);
}
function limit(value) {
    if (!Number.isSafeInteger(value) || value <= 0) throw bad('Το εγκεκριμένο όριο πρέπει να έχει θετική διάρκεια.');
    return value;
}

function permit(privileges, form, action) {
    return privileges.get(form)?.admin === true || privileges.get(form)?.[action] === true;
}

function capabilities(records) {
    const permissions = new Map(records.map(record => [record.form, record.privileges]));
    return {
        read: permit(permissions, forms.read, 'read'),
        create: permit(permissions, forms.read, 'create'),
        edit: permit(permissions, forms.read, 'update'),
        export: permit(permissions, forms.read, 'export'),
        verify: permit(permissions, forms.verify, 'update'),
        revoke: permit(permissions, forms.revoke, 'update')
    };
}

function createEmploymentOvertimeApprovalManagement({ database, now = () => new Date() }) {
    const connection = assertEmploymentTimeTestDatabase(database);
    const bind = (source, name = source.modelName, schema = source.schema) => connection.models[name] ??
        connection.model(name, schema, source.collection?.name);
    const users = bind(User);
    const companies = bind(CompaniesModel);
    const branches = bind(YpokatasthmataModel);
    const employees = bind(ErgazomenoiModel);
    const privileges = bind(UserPrivilegesModel);
    const grants = bind({}, 'EmploymentOvertimeApprovalAccess', schemas.access);
    const documents = bind({}, 'EmploymentOvertimeEvidenceDocument', schemas.evidence);
    const absences = absenceModel(connection);
    const store = createEmploymentOvertimeApprovalStore({ database });
    const guarded = () => assertEmploymentTimeTestDatabase(database,
        [users, companies, branches, employees, privileges, grants, documents, absences]);

    async function authorize(session, requestedCompany, action = 'read') {
        guarded();
        const userId = String(session?.userId ?? '');
        if (!id(userId)) throw failure(401, 'OVERTIME_APPROVAL_AUTHENTICATION_REQUIRED', 'Απαιτείται σύνδεση.');
        const user = await users.findById(userId).select('team situation').lean();
        if (!user || user.situation !== 'A' || !user.team?.startsWith('SYNTHETIC_')) throw forbidden();
        const [records, scoped] = await Promise.all([
            privileges.find({ userId, form: mongoose.trusted({ $in: Object.values(forms) }) }).select('form privileges').lean(),
            grants.find({ userId, team: user.team }).lean()
        ]);
        const can = capabilities(records);
        if (!can.read || !can[action]) throw forbidden();
        const accessibleIds = [...new Set(scoped.map(grant => grant.employerId))];
        if (!accessibleIds.length) throw forbidden();
        const visibleCompanies = await companies.find({
            _id: mongoose.trusted({ $in: accessibleIds }), team: user.team
        }).select('eponymia titlos kod').sort({ eponymia: 1 }).lean();
        const employerId = requestedCompany || (accessibleIds.includes(session.companyInUse) && session.companyInUse) ||
            String(visibleCompanies[0]?._id ?? '');
        if (!id(employerId) || !visibleCompanies.some(item => String(item._id) === employerId)) throw missing();
        const company = visibleCompanies.find(item => String(item._id) === employerId);
        const scopedBranches = scoped.filter(grant => grant.employerId === employerId);
        const establishmentIds = scopedBranches.map(grant => grant.establishmentId);
        const [availableBranches, roster] = await Promise.all([
            branches.find({ team: user.team, companykod_object: employerId,
                kodikos: mongoose.trusted({ $in: establishmentIds }) }).select('kodikos perigrafh titlos').lean(),
            employees.find(finalizedEmployeeFilter({ team: user.team, company_kod: employerId,
                ypokatasthma: mongoose.trusted({ $in: establishmentIds }) }))
                .select('kodikos ypokatasthma eponymo onoma').lean()
        ]);
        const validBranches = new Set(availableBranches.map(item => item.kodikos));
        const byBranch = new Map(scopedBranches.filter(item => validBranches.has(item.establishmentId))
            .map(item => [item.establishmentId, item]));
        if (!byBranch.size) throw missing();
        const member = (branch, employee) => byBranch.has(branch) &&
            (byBranch.get(branch).wholeEstablishment === true || byBranch.get(branch).employeeIds.includes(employee));
        const availableEmployees = roster.filter(row => member(row.ypokatasthma, row.kodikos));

        return {
            userId, can, company, companyChoices: visibleCompanies, availableBranches, availableEmployees,
            scope: { team: user.team, employerId }, byBranch, member
        };
    }

    function canRead(ctx, establishmentIds, employeeIds) {
        return establishmentIds.length > 0 && establishmentIds.every(branch => ctx.byBranch.has(branch) &&
            (employeeIds.length ? employeeIds.every(employee => ctx.member(branch, employee)) :
                ctx.byBranch.get(branch).wholeEstablishment === true));
    }

    function checkScope(ctx, establishmentIds, employeeIds) {
        if (!canRead(ctx, establishmentIds, employeeIds) || employeeIds.some(id =>
            !ctx.availableEmployees.some(item => item.kodikos === id && establishmentIds.includes(item.ypokatasthma)))) {
            throw missing();
        }
    }

    function publicDecision(ctx, record) {
        const { proofRef, history, ...data } = record;
        const sameHistoricalScope = history.every(change => !change.previous ||
            canRead(ctx, change.previous.establishmentIds ?? record.establishmentIds,
                change.previous.employeeIds ?? record.employeeIds));
        return { ...data, ...proofPresentation(proofRef), historyRestricted: !sameHistoricalScope,
            history: (sameHistoricalScope ? history : []).map(change => {
            if (!change.previous) return change;
            const { proofRef: prior, ...previous } = change.previous;
            return { ...change, previous: { ...previous, ...proofPresentation(prior) } };
        }) };
    }

    function proofPresentation(ref) {
        if (typeof ref === 'string' && ref.startsWith('pdf:') && id(ref.slice(4)))
            return { proofId: ref.slice(4), proofLabel: 'Συνημμένο PDF' };
        return { proofLabel: ref ?? '' };
    }

    function attachedProof(ctx, scope, file) {
        if (!file) return undefined;
        if (file.mimetype !== 'application/pdf' || file.buffer.length > maxFileSize ||
            file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-' ||
            !file.buffer.subarray(-1024).includes(Buffer.from('%%EOF'))) throw bad('Το τεκμήριο πρέπει να είναι έγκυρο αρχείο PDF έως 2 MB.');
        return async session => {
            const [proof] = await documents.create([{ ...ctx.scope, establishmentIds: scope.establishmentIds,
                employeeIds: scope.employeeIds, pdf: file.buffer, sha256: createHash('sha256').update(file.buffer).digest('hex'),
                createdAt: now(), createdBy: ctx.userId }], { session });
            return 'pdf:' + proof._id;
        };
    }

    const audit = (ctx, input) => ({ actorId: ctx.userId, reason: text(input.reason, 500), at: now() });

    async function findDecision(ctx, key) {
        if (!id(key)) throw missing();
        const [record] = await store.list(ctx.scope, { _id: key });
        if (!record || !canRead(ctx, record.establishmentIds, record.employeeIds)) throw missing();
        return record;
    }

    async function findAbsence(ctx, key, session) {
        if (!id(key)) throw missing();
        const record = await absences.findOne({ ...ctx.scope, _id: key }).session(session ?? null);
        if (!record || !canRead(ctx, [record.establishmentId], record.employeeIds)) throw missing();
        return record;
    }

    function publicAbsence(record) {
        const { proofRef, ...data } = record;
        return { ...data, ...proofPresentation(proofRef) };
    }

    function filterFor(ctx, query) {
        const branch = query.establishmentId || '';
        const employee = query.employeeId || '';
        if ((branch && (!branchPattern.test(branch) || !ctx.byBranch.has(branch))) ||
            (employee && (!employeePattern.test(employee) || !ctx.availableEmployees.some(item =>
                item.kodikos === employee && (!branch || item.ypokatasthma === branch))))) throw missing();
        const from = query.from ? day(query.from) : '';
        const through = query.through ? day(query.through) : '';
        if (from && through && from > through) throw bad('Η λήξη προηγείται της έναρξης.');
        if (query.status && !['PENDING', 'VERIFIED', 'REVOKED'].includes(query.status)) throw bad('Μη έγκυρη κατάσταση απόφασης.');
        return { branch, employee, from, through, status: query.status || '' };
    }

    async function search(ctx, query) {
        const { branch, employee, from, through, status } = filterFor(ctx, query);
        const branchFilter = branch || mongoose.trusted({ $in: [...ctx.byBranch.keys()] });
        const [records, confirmations] = await Promise.all([
            store.list(ctx.scope, { establishmentIds: branchFilter, ...(status && { status }),
                ...(from && { validUntil: mongoose.trusted({ $gt: startOf(from) }) }),
                ...(through && { validFrom: mongoose.trusted({ $lt: endOf(through) }) }) }),
            absences.find({ ...ctx.scope, establishmentId: branchFilter, ...(employee && { employeeIds: employee }),
                ...(from && { through: mongoose.trusted({ $gte: from }) }),
                ...(through && { from: mongoose.trusted({ $lte: through }) }) })
                .sort({ confirmedAt: -1 }).limit(501).lean()
        ]);
        if (confirmations.length > 500) throw bad('Περιορίστε το χρονικό εύρος της αναζήτησης.');
        return {
            decisions: records.filter(item => canRead(ctx, item.establishmentIds, item.employeeIds) &&
                (!employee || !item.employeeIds.length || item.employeeIds.includes(employee))).map(item => publicDecision(ctx, item)),
            absences: confirmations.filter(item => canRead(ctx, [item.establishmentId], item.employeeIds)).map(publicAbsence)
        };
    }

    async function saveDecision(ctx, input, file, key) {
        const establishmentIds = values(input.establishmentIds, branchPattern, 1, 25);
        const employeeIds = values(input.employeeIds, employeePattern, 0);
        checkScope(ctx, establishmentIds, employeeIds);
        const existing = key ? await findDecision(ctx, key) : null;
        const eligible = Array.isArray(input.employeeLimits) ? input.employeeLimits : [];
        const employeeLimits = eligible.map(item => {
            if (!employeeIds.includes(item?.employeeId)) throw bad('Το ατομικό όριο απαιτεί ρητά καλυπτόμενο εργαζόμενο.');
            return { employeeId: item.employeeId, seconds: limit(item.seconds) };
        });
        if (typeof input.shared !== 'boolean' || typeof input.allowAnnualExcess !== 'boolean' ||
            typeof input.allowDailyExcess !== 'boolean') throw bad('Ελέγξτε τους όρους της υπουργικής απόφασης.');
        const prepareProof = attachedProof(ctx, { establishmentIds, employeeIds }, file);
        const sameScope = existing && JSON.stringify(existing.establishmentIds) === JSON.stringify(establishmentIds) &&
            JSON.stringify(existing.employeeIds) === JSON.stringify(employeeIds);
        const proofRef = prepareProof ? 'file' : input.proofRef ? text(input.proofRef, 300) :
            sameScope ? existing.proofRef : '';
        if (!proofRef || (input.proofRef && input.proofRef.startsWith('pdf:')))
            throw bad('Συσχετίστε το τεκμήριο που καλύπτει το επιλεγμένο πεδίο.');
        const issuedAt = startOf(input.issuedAt), validFrom = startOf(input.validFrom), validUntil = endOf(input.validThrough);
        if (validFrom >= validUntil) throw bad('Η λήξη ισχύος προηγείται της έναρξης.');
        const draft = { ...ctx.scope, authority: text(input.authority), decisionNumber: text(input.decisionNumber),
            protocolNumber: text(input.protocolNumber), issuedAt, validFrom, validUntil, establishmentIds, employeeIds,
            shared: input.shared, approvedSeconds: input.shared ? limit(input.approvedSeconds) :
                limit(employeeLimits.reduce((sum, item) => sum + item.seconds, 0)),
            allowAnnualExcess: input.allowAnnualExcess, allowDailyExcess: input.allowDailyExcess, employeeLimits, proofRef };
        const actor = audit(ctx, input);
        const record = key ? await store.editPending(ctx.scope, key, draft, actor, input.version, prepareProof) :
            await store.register(draft, actor, prepareProof);
        const [stored] = await store.list(ctx.scope, { _id: record._id });
        return publicDecision(ctx, stored);
    }

    return {
        async initialize() {
            guarded();
            await store.initialize();
            for (const model of [grants, documents]) {
                await model.createCollection();
                await model.createIndexes();
            }
        },
        authorize,
        search,
        async detail(ctx, key) {
            const record = await findDecision(ctx, key);
            return { decision: publicDecision(ctx, record), charges: await store.history(ctx.scope, { approvalId: record._id }) };
        },
        saveDecision,
        async verify(ctx, key, input) {
            await findDecision(ctx, key);
            if (!Number.isSafeInteger(input.version) || input.reviewed !== true)
                throw bad('Επιβεβαιώστε ρητά τον έλεγχο του τεκμηρίου.');
            const record = await store.verify(ctx.scope, key, audit(ctx, input), input.version);
            return publicDecision(ctx, record);
        },
        async revoke(ctx, key, input) {
            await findDecision(ctx, key);
            if (!Number.isSafeInteger(input.version)) throw bad('Ανανεώστε την εμφανιζόμενη απόφαση.');
            const record = await store.revoke(ctx.scope, key, startOf(input.effectiveDate), audit(ctx, input), input.version);
            return publicDecision(ctx, record);
        },
        async confirmAbsence(ctx, input, file) {
            const [establishmentId] = values([input.establishmentId], branchPattern);
            const employeeIds = values(input.employeeIds, employeePattern);
            checkScope(ctx, [establishmentId], employeeIds);
            const from = day(input.from), through = day(input.through);
            if (from > through || through > addDays(from, 30) || endOf(through) > now() || input.reviewed !== true)
                throw bad('Επιβεβαιώστε ρητά τον έλεγχο για ολοκληρωμένο διάστημα έως 31 ημερών.');
            const source = text(input.source, 400), version = text(input.evidenceVersion, 100);
            const prepareProof = attachedProof(ctx, { establishmentIds: [establishmentId], employeeIds }, file);
            return store.transaction(async session => {
                await store.lockScope(ctx.scope, session);
                await store.assertAbsenceAvailable(ctx.scope, { from, through, employeeIds, establishmentId,
                    asOf: Math.floor(now().getTime() / 1000), session });
                const same = await absences.exists({ ...ctx.scope, establishmentId, employeeIds,
                    from, through, source, version, cancelledAt: mongoose.trusted({ $exists: false }) }).session(session);
                if (same) throw failure(409, 'OVERTIME_ABSENCE_ALREADY_CONFIRMED', 'Το ίδιο τεκμήριο έχει ήδη καταχωριστεί.');
                const [record] = await absences.create([{ ...ctx.scope, establishmentId, employeeIds, from, through, source,
                    version, proofRef: await prepareProof?.(session), confirmedAt: now(), confirmedBy: ctx.userId }], { session });
                return publicAbsence(record.toObject());
            });
        },
        async cancelAbsence(ctx, key, input) {
            return store.transaction(async session => {
                await store.lockScope(ctx.scope, session);
                const record = await findAbsence(ctx, key, session);
                if (record.cancelledAt) throw failure(409, 'OVERTIME_ABSENCE_ALREADY_CANCELLED', 'Η επιβεβαίωση έχει ήδη ακυρωθεί.');
                record.cancelledAt = now();
                record.cancelledBy = ctx.userId;
                record.cancellationReason = text(input.reason, 500);
                await record.save({ session });
                return publicAbsence(record.toObject());
            });
        },
        async document(ctx, key) {
            if (!id(key)) throw missing();
            const file = await documents.findOne({ ...ctx.scope, _id: key }).select('+pdf');
            if (!file || !canRead(ctx, file.establishmentIds, file.employeeIds)) throw missing();
            if (createHash('sha256').update(file.pdf).digest('hex') !== file.sha256)
                throw failure(409, 'OVERTIME_APPROVAL_DOCUMENT_INVALID', 'Το τεκμήριο δεν συμφωνεί με το αποθηκευμένο αποτύπωμα.');
            return file.pdf;
        }
    };
}

module.exports = { createEmploymentOvertimeApprovalManagement, forms, route, maxFileSize };
