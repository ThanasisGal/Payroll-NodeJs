'use strict';

const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const schemas = require('../../models/employmentOvertimeApproval');
const { assertEmploymentTimeTestDatabase } = require('./employmentTimeIsolatedDatabase');
const { civilDate, cut, duration, localBoundary, addDays } = require('./employmentTimeIntervals');
const { absenceModel, loadAbsenceEvidence, indexCoverage } = require('./employmentOvertimeAbsenceEvidence');

const revision = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure = code => Object.assign(new Error(code), { code, statusCode: 409 });
const approvalRef = value => String(value._id);
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const byStart = (a, b) => a.start - b.start || a.end - b.end;
const text = value => typeof value === 'string' && value.trim().length > 0;
const epoch = value => value.getTime() / 1000;

function identity({ team, employerId, company_kod }) {
    if (!text(team) || !team.startsWith('SYNTHETIC_') || !text(employerId ?? company_kod))
        throw failure('OVERTIME_APPROVAL_SYNTHETIC_SCOPE_REQUIRED');
    return { team, employerId: employerId ?? company_kod };
}

function checkAudit(value) {
    if (!text(value?.actorId) || !text(value?.reason) || !(value.at instanceof Date) ||
        !Number.isFinite(value.at.getTime())) throw failure('OVERTIME_APPROVAL_AUDIT_REQUIRED');
    return { actorId: value.actorId, reason: value.reason, at: value.at };
}

function decisionDraft(input) {
    const { authority, decisionNumber, protocolNumber, issuedAt, validFrom, validUntil,
        employeeIds, establishmentIds, proofRef, approvedSeconds, shared, allowAnnualExcess, allowDailyExcess } = input;
    if (![issuedAt, validFrom, validUntil].every(value =>
        value instanceof Date && Number.isSafeInteger(epoch(value)))) throw failure('OVERTIME_APPROVAL_INVALID_VALIDITY');
    const employeeLimits = (input.employeeLimits ?? []).map(({ employeeId, seconds }) => ({ employeeId, seconds }));
    if (!Number.isSafeInteger(approvedSeconds) || typeof shared !== 'boolean' ||
        typeof allowAnnualExcess !== 'boolean' || typeof allowDailyExcess !== 'boolean' ||
        [employeeIds, establishmentIds].some(entries => entries != null &&
            (!Array.isArray(entries) || entries.some(entry => !text(entry) || entry.trim() !== entry) ||
                entries.length !== new Set(entries).size)) ||
        employeeLimits.some(limit => !text(limit.employeeId) || !Number.isSafeInteger(limit.seconds))) {
        throw failure('OVERTIME_APPROVAL_INVALID_SCOPE_OR_LIMIT');
    }
    return { authority, decisionNumber, protocolNumber, issuedAt, validFrom, validUntil, employeeIds, establishmentIds,
        proofRef, approvedSeconds, shared, allowAnnualExcess, allowDailyExcess, employeeLimits };
}

function employeeApplies(approval, employeeId, establishmentId) {
    return (!approval.employeeIds.length || approval.employeeIds.includes(employeeId)) &&
        (!approval.establishmentIds.length || approval.establishmentIds.includes(establishmentId)) &&
        (approval.shared || approval.employeeLimits.some(limit => limit.employeeId === employeeId));
}

function validity(approval, asOf) {
    if (!approval.verifiedAt || epoch(approval.verifiedAt) > asOf) return null;
    const start = Math.max(epoch(approval.validFrom), epoch(approval.issuedAt));
    const end = Math.min(epoch(approval.validUntil), approval.revokedAt ? epoch(approval.revokedAt) : Infinity);
    return end > start ? { start, end } : null;
}

function viewBalance(approval) {
    return {
        approvedSeconds: approval.approvedSeconds,
        usedSeconds: approval.usedSeconds,
        availableSeconds: approval.approvedSeconds - approval.usedSeconds,
        employeeLimits: approval.employeeLimits.map(limit => ({ employeeId: limit.employeeId,
            approvedSeconds: limit.seconds, usedSeconds: limit.usedSeconds,
            availableSeconds: limit.seconds - limit.usedSeconds }))
    };
}

function createPlan(decisions, charges, asOf) {
    const ordered = decisions.map(approval => ({ ...approval, ref: approvalRef(approval),
        validity: validity(approval, asOf), employeeLimits: approval.employeeLimits.map(limit => ({ ...limit })) }))
        .sort((a, b) => (a.validity?.end ?? Infinity) - (b.validity?.end ?? Infinity) ||
            a.decisionNumber.localeCompare(b.decisionNumber) || a.ref.localeCompare(b.ref));
    const byId = new Map(ordered.map(approval => [approval.ref, approval]));
    const work = Map.groupBy(charges, charge => charge.employeeId);
    const changed = new Set();
    const available = (approval, employeeId) => {
        const personal = approval.employeeLimits.find(limit => limit.employeeId === employeeId);
        return Math.min(approval.approvedSeconds - approval.usedSeconds,
            personal ? personal.seconds - personal.usedSeconds : Infinity);
    };
    function adjust(approval, employeeId, delta) {
        if (!approval) throw failure('OVERTIME_APPROVAL_MISSING_DECISION');
        const personal = approval.employeeLimits.find(limit => limit.employeeId === employeeId);
        if ((delta > 0 && available(approval, employeeId) < delta) ||
            approval.usedSeconds + delta < 0 || (personal && personal.usedSeconds + delta < 0)) {
            throw failure('OVERTIME_APPROVAL_BALANCE_CHANGED');
        }
        approval.usedSeconds += delta;
        if (personal) personal.usedSeconds += delta;
        changed.add(approval);
    }
    function candidatesFor(employeeId, establishmentId) {
        return ordered.filter(approval => employeeApplies(approval, employeeId, establishmentId));
    }
    return {
        changed,
        candidates(employeeId, establishmentId) {
            return candidatesFor(employeeId, establishmentId).flatMap(approval => approval.validity ? [{
                ...approval.validity, verified: true, sourceRef: approval.ref,
                allowDailyExcess: approval.allowDailyExcess, allowAnnualExcess: approval.allowAnnualExcess
            }] : []);
        },
        unverifiedCandidates(employeeId, establishmentId) {
            return candidatesFor(employeeId, establishmentId).flatMap(approval =>
                !approval.verifiedAt || epoch(approval.verifiedAt) > asOf ? [{
                    start: Math.max(epoch(approval.validFrom), epoch(approval.issuedAt)), end: epoch(approval.validUntil),
                    verified: false, sourceRef: approval.ref, allowDailyExcess: approval.allowDailyExcess,
                    allowAnnualExcess: approval.allowAnnualExcess
                }] : []);
        },
        allocate({ employeeId, establishmentId, rowId, start, end }, refs) {
            const rank = new Set(refs);
            const candidates = ordered.filter(approval => rank.has(approval.ref) && approval.validity?.start <= start &&
                approval.validity.end >= end && employeeApplies(approval, employeeId, establishmentId));
            const existing = (work.get(employeeId) ?? []).filter(charge => overlaps(charge, { start, end }));
            const allocations = [];
            for (const part of cut({ start, end }, existing.flatMap(charge => [charge.start, charge.end]))) {
                const prior = existing.find(charge => overlaps(charge, part));
                if (prior) {
                    const ref = String(prior.approvalId);
                    if (prior.rowId !== rowId || !candidates.some(approval => approval.ref === ref))
                        throw failure('OVERTIME_APPROVAL_OVERLAPPING_CHARGE');
                    allocations.push({ ...part, approvalRef: ref, reused: true });
                    continue;
                }
                let cursor = part.start;
                for (const approval of candidates) {
                    const seconds = Math.min(part.end - cursor, available(approval, employeeId));
                    if (seconds <= 0) continue;
                    allocations.push({ start: cursor, end: cursor + seconds, approvalRef: approval.ref });
                    adjust(approval, employeeId, seconds);
                    cursor += seconds;
                    if (cursor === part.end) break;
                }
            }
            const proposed = allocations.filter(item => !item.reused).map(item => ({
                start: item.start, end: item.end, approvalId: item.approvalRef, rowId, employeeId, establishmentId
            }));
            if (proposed.length) work.set(employeeId, [...(work.get(employeeId) ?? []), ...proposed]);
            return allocations;
        },
        release(charge) {
            const approval = byId.get(String(charge.approvalId));
            if (!approval) throw failure('OVERTIME_APPROVAL_MISSING_DECISION');
            adjust(approval, charge.employeeId, -charge.seconds);
            work.set(charge.employeeId, work.get(charge.employeeId).filter(item => item._id !== charge._id));
        }
    };
}

function activeCharges(events) {
    const reversed = new Set(events.filter(event => event.kind === 'RELEASE').map(event => event.reverses));
    return events.filter(event => event.kind === 'CHARGE' && !reversed.has(event._id));
}

function evidenceSignature({ approvals, active, absenceRecords }) {
    return revision([
        approvals.map(approval => [approvalRef(approval), approval.status, approval.verifiedAt, approval.revokedAt,
            approval.managementVersion, approval.usedSeconds, approval.employeeLimits]).sort(([a], [b]) => a.localeCompare(b)),
        active.map(charge => charge._id).sort(),
        absenceRecords.map(item => [String(item._id), item.version, item.cancelledAt]).sort(([a], [b]) => a.localeCompare(b))
    ]);
}

function canonicalSpans(spans) {
    const sorted = spans.map(item => ({ start: item.start, end: item.end,
        approvalRef: String(item.approvalRef ?? item.approvalId) })).sort(byStart);
    const output = [];
    for (const span of sorted) {
        const last = output.at(-1);
        if (last && last.end > span.start) throw failure('OVERTIME_APPROVAL_OVERLAPPING_CHARGE');
        if (last?.end === span.start && last.approvalRef === span.approvalRef) last.end = span.end;
        else output.push(span);
    }
    return output;
}

function createEmploymentOvertimeApprovalStore({ database }) {
    const connection = assertEmploymentTimeTestDatabase(database);
    const model = (name, schema) => connection.models[name] ?? connection.model(name, schema);
    const decisions = model('EmploymentOvertimeApproval', schemas.approval);
    const consumptions = model('EmploymentOvertimeApprovalConsumption', schemas.consumption);
    const fences = model('EmploymentOvertimeApprovalFence', schemas.fence);
    const absence = absenceModel(connection);
    const guarded = () => assertEmploymentTimeTestDatabase(database, [decisions, consumptions, fences]);
    const previews = new WeakMap();
    const checkedPreviews = new WeakMap();

    function verifySession(session) {
        if (!session?.inTransaction() || session.client !== guarded().getClient())
            throw failure('OVERTIME_APPROVAL_TRANSACTION_REQUIRED');
    }

    async function transaction(work) {
        const session = await guarded().startSession();
        try {
            return await session.withTransaction(() => work(session),
                { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
        } finally { await session.endSession(); }
    }

    async function lock(scope, session) {
        verifySession(session);
        await fences.updateOne({ _id: JSON.stringify([scope.team, scope.employerId]) },
            { $inc: { revision: 1 } }, { upsert: true, setDefaultsOnInsert: false, session });
    }

    async function load(scope, { start, end, employeeIds, establishmentId, session }) {
        guarded();
        const applicability = [{ $or: [{ employeeIds: mongoose.trusted({ $size: 0 }) },
            { employeeIds: mongoose.trusted({ $in: employeeIds }) }] }];
        if (establishmentId) applicability.push({ $or: [
            { establishmentIds: mongoose.trusted({ $size: 0 }) }, { establishmentIds: establishmentId }
        ] });
        const approvals = await decisions.find({ ...scope, validFrom: mongoose.trusted({ $lt: new Date(end * 1000) }),
            validUntil: mongoose.trusted({ $gt: new Date(start * 1000) }), $and: applicability }).session(session ?? null).lean();
        const events = await consumptions.find({ ...scope, $or: [{
            approvalId: mongoose.trusted({ $in: approvals.map(approval => approval._id) })
        }, {
            employeeId: mongoose.trusted({ $in: employeeIds }), start: mongoose.trusted({ $lt: end }),
            end: mongoose.trusted({ $gt: start })
        }] }).session(session ?? null).lean();
        const absenceRecords = await loadAbsenceEvidence(absence, scope, { start, end, employeeIds, establishmentId, session });
        return { approvals, active: activeCharges(events), events, absenceRecords };
    }

    async function management(scope, id, action, actor, effectiveAt, expectedVersion, patch, prepareProof) {
        const audit = checkAudit(actor);
        return transaction(async session => {
            await lock(scope, session);
            const current = await decisions.findOne({ ...scope, _id: id }).session(session);
            if (!current) throw failure('OVERTIME_APPROVAL_NOT_FOUND');
            if (expectedVersion !== undefined && current.managementVersion !== expectedVersion)
                throw failure('OVERTIME_APPROVAL_MANAGEMENT_CHANGED');
            let previous;
            if (action === 'VERIFY' && current.status === 'PENDING' && current.issuedAt <= audit.at) {
                const conflictingAbsence = await absence.exists({ ...scope, cancelledAt: mongoose.trusted({ $exists: false }),
                    from: mongoose.trusted({ $lte: civilDate(epoch(current.validUntil) - 1) }),
                    through: mongoose.trusted({ $gte: civilDate(Math.max(epoch(current.validFrom), epoch(current.issuedAt))) }),
                    ...(current.establishmentIds.length && { establishmentId: mongoose.trusted({ $in: current.establishmentIds }) }),
                    ...(current.employeeIds.length && { employeeIds: mongoose.trusted({ $in: current.employeeIds }) })
                }).session(session);
                if (conflictingAbsence) throw failure('OVERTIME_APPROVAL_CONFLICTING_ABSENCE');
                current.status = 'VERIFIED';
                current.verifiedAt = audit.at;
            } else if (action === 'REVOKE' && current.status === 'VERIFIED' &&
                effectiveAt instanceof Date && Number.isSafeInteger(epoch(effectiveAt)) && effectiveAt >= current.issuedAt) {
                const active = activeCharges(await consumptions.find({ ...scope, approvalId: id }).session(session).lean());
                if (active.some(item => item.end > epoch(effectiveAt)))
                    throw failure('OVERTIME_APPROVAL_REVOCATION_REQUIRES_CORRECTION');
                current.status = 'REVOKED';
                current.revokedAt = effectiveAt;
            } else if (action === 'EDIT' && current.status === 'PENDING') {
                previous = Object.fromEntries(Object.keys(patch).map(key => [key, current.toObject()[key]]));
                const proofRef = prepareProof ? await prepareProof(session) : patch.proofRef;
                current.set({ ...patch, proofRef });
            } else throw failure('OVERTIME_APPROVAL_INVALID_TRANSITION');
            current.managementVersion += 1;
            current.history.push({ action, audit, effectiveAt, previous });
            await current.save({ session });
            return current.toObject();
        });
    }

    function convertResults(results) {
        const items = results.map(item => {
            if (![item.rowId, item.employeeId, item.establishmentId, item.date, item.resultVersion].every(text))
                throw failure('OVERTIME_APPROVAL_INVALID_RESULT_IDENTITY');
            const intervals = item.result?.intervals;
            if (!Array.isArray(intervals)) throw failure('OVERTIME_APPROVAL_RESULT_REQUIRED');
            const spans = intervals.filter(interval => interval.category === 'OVERTIME' &&
                interval.legalStatus === 'SPECIAL_APPROVAL');
            if (spans.some(span => !mongoose.isObjectIdOrHexString(span.approvalRef) ||
                !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) ||
                span.end <= span.start || span.seconds !== duration(span) || civilDate(span.start) !== item.date ||
                civilDate(span.end - 1) !== item.date)) throw failure('OVERTIME_APPROVAL_INVALID_RESULT_INTERVAL');
            return { ...item, spans: canonicalSpans(spans) };
        });
        if (new Set(items.map(item => item.rowId)).size !== items.length)
            throw failure('OVERTIME_APPROVAL_DUPLICATE_RESULT');
        return items.sort((a, b) => a.employeeId.localeCompare(b.employeeId) || a.date.localeCompare(b.date) ||
            a.rowId.localeCompare(b.rowId));
    }

    function makeCharge(scope, item, span, audit, correctionId) {
        return {
            ...scope, _id: revision([scope, item.employeeId, item.rowId, span.start, span.end, span.approvalRef,
                correctionId ?? null]),
            kind: 'CHARGE', approvalId: span.approvalRef, rowId: item.rowId, employeeId: item.employeeId,
            establishmentId: item.establishmentId, date: item.date, start: span.start, end: span.end,
            seconds: duration(span), resultVersion: item.resultVersion, correctionId, audit
        };
    }

    async function commit({ scope: input, results, session, audit: actor, correction, preview }) {
        const scope = identity(input);
        verifySession(session);
        const items = convertResults(results);
        if (!items.length) return [];
        const audit = checkAudit(actor);
        await lock(scope, session);
        const previewDetails = preview && previews.get(preview);
        if (preview && (!previewDetails || JSON.stringify(scope) !== JSON.stringify(previewDetails.scope)))
            throw failure('OVERTIME_APPROVAL_PREVIEW_SCOPE_MISMATCH');
        const checked = checkedPreviews.get(session);
        if (previewDetails && (checked?.transaction !== session.transaction || checked?.preview !== preview)) {
            const current = await load(scope, { ...previewDetails.opts, session });
            if (evidenceSignature(current) !== previewDetails.signature)
                throw failure('OVERTIME_APPROVAL_EVIDENCE_CHANGED');
            checkedPreviews.set(session, { transaction: session.transaction, preview });
        }
        const correctionEvidence = correction?.evidence;
        if (correctionEvidence) {
            const current = await load(scope, { start: localBoundary(correctionEvidence.from, 0),
                end: localBoundary(addDays(correctionEvidence.through, 2), 0), session,
                employeeIds: correctionEvidence.employeeIds, establishmentId: input.ypokatasthma });
            if (evidenceSignature(current) !== correctionEvidence.signature)
                throw failure('OVERTIME_APPROVAL_EVIDENCE_CHANGED');
        }
        const opts = { start: Math.min(...items.map(item => localBoundary(item.date, 0))),
            end: Math.max(...items.map(item => localBoundary(addDays(item.date, 1), 0))),
            establishmentId: input.ypokatasthma, employeeIds: [...new Set(items.map(item => item.employeeId))], session };
        const { approvals, active, events } = await load(scope, opts);
        const asOf = correctionEvidence?.asOf ?? previewDetails?.asOf ?? epoch(audit.at);
        if (!Number.isSafeInteger(asOf) || items.some(item => item.spans.some(span => span.end > asOf)))
            throw failure('OVERTIME_APPROVAL_WORK_NOT_COMPLETE');
        const plan = createPlan(approvals, active, asOf);
        const activeByRow = Map.groupBy(active, charge => charge.rowId);
        const previouslyCorrected = new Set(events.filter(event => event.kind === 'RELEASE').map(event => event.rowId));
        const rows = new Set(items.map(item => item.rowId));
        const writes = [];
        if (correction) {
            if (!text(correction.id) || !Array.isArray(correction.priorChargeIds))
                throw failure('OVERTIME_APPROVAL_CORRECTION_REFERENCE_REQUIRED');
            const priorIds = new Set(correction.priorChargeIds);
            const release = active.filter(charge => priorIds.has(charge._id));
            if (priorIds.size && !release.length && events.filter(event => event.kind === 'RELEASE' &&
                event.correctionId === correction.id && priorIds.has(event.reverses)).length === priorIds.size) {
                for (const item of items) {
                    if (JSON.stringify(canonicalSpans(activeByRow.get(item.rowId) ?? [])) !== JSON.stringify(item.spans))
                        throw failure('OVERTIME_APPROVAL_CORRECTION_CONFLICT');
                }
                return [];
            }
            if (release.length !== priorIds.size || release.some(charge => !rows.has(charge.rowId)))
                throw failure('OVERTIME_APPROVAL_CORRECTION_CONFLICT');
            const byDecision = new Map(approvals.map(approval => [approvalRef(approval), approval]));
            if (release.some(charge => active.some(later => !priorIds.has(later._id) &&
                later.start >= charge.start && String(later.approvalId) === String(charge.approvalId) &&
                (byDecision.get(String(charge.approvalId))?.shared || later.employeeId === charge.employeeId)))) {
                throw failure('OVERTIME_APPROVAL_LATER_ALLOCATION_REVIEW_REQUIRED');
            }
            for (const charge of release) {
                plan.release(charge);
                activeByRow.set(charge.rowId, activeByRow.get(charge.rowId).filter(item => item._id !== charge._id));
                writes.push({ ...charge, _id: revision([correction.id, charge._id, 'RELEASE']), kind: 'RELEASE',
                    reverses: charge._id, correctionId: correction.id, audit,
                    resultVersion: items.find(item => item.rowId === charge.rowId).resultVersion });
            }
        }
        for (const item of items) {
            const existing = activeByRow.get(item.rowId) ?? [];
            if (existing.some(prior => !item.spans.some(span => span.approvalRef === String(prior.approvalId) &&
                span.start <= prior.start && span.end >= prior.end)))
                throw failure('OVERTIME_APPROVAL_CORRECTION_REQUIRED');
            for (const span of item.spans) {
                const allocation = plan.allocate({ ...item, ...span }, [span.approvalRef]);
                const total = allocation.reduce((sum, segment) => sum + duration(segment), 0);
                if (total !== duration(span)) throw failure('OVERTIME_APPROVAL_BALANCE_CHANGED');
                for (const segment of allocation.filter(item => !item.reused)) {
                    if (!correction && previouslyCorrected.has(item.rowId))
                        throw failure('OVERTIME_APPROVAL_CORRECTION_REQUIRED');
                    writes.push(makeCharge(scope, item, segment, audit, correction?.id));
                }
            }
        }
        if (writes.length) await consumptions.insertMany(writes, { session });
        if (plan.changed.size) await decisions.bulkWrite([...plan.changed].map(approval => ({
            updateOne: { filter: { ...scope, _id: approval._id }, update: { $set: { usedSeconds: approval.usedSeconds,
                employeeLimits: approval.employeeLimits } } }
        })), { session });
        return writes;
    }

    return {
        database,
        async initialize() {
            guarded();
            for (const item of [fences, decisions, consumptions, absence]) {
                await item.createCollection();
                await item.createIndexes();
            }
        },
        register(input, actor, prepareProof) {
            const scope = identity(input);
            const audit = checkAudit(actor);
            const draft = decisionDraft(input);
            return transaction(async session => {
                await lock(scope, session);
                const proofRef = prepareProof ? await prepareProof(session) : draft.proofRef;
                const [decision] = await decisions.create([{ ...scope, ...draft, proofRef, status: 'PENDING',
                    history: [{ action: 'REGISTER', audit }] }], { session });
                return decision.toObject();
            });
        },
        verify: (scope, id, actor, expectedVersion) => management(identity(scope), id, 'VERIFY', actor, undefined, expectedVersion),
        revoke: (scope, id, effectiveAt, actor, expectedVersion) =>
            management(identity(scope), id, 'REVOKE', actor, effectiveAt, expectedVersion),
        editPending(scope, id, input, actor, expectedVersion, prepareProof) {
            if (!Number.isSafeInteger(expectedVersion)) throw failure('OVERTIME_APPROVAL_MANAGEMENT_CHANGED');
            return management(identity(scope), id, 'EDIT', actor, undefined, expectedVersion, decisionDraft(input), prepareProof);
        },
        lockScope: (scope, session) => lock(identity(scope), session),
        async assertAbsenceAvailable(input, { from, through, employeeIds, establishmentId, asOf, session }) {
            verifySession(session);
            const start = localBoundary(from, 0), end = localBoundary(addDays(through, 1), 0);
            const { approvals } = await load(identity(input), { start, end, employeeIds, establishmentId, session });
            const plan = createPlan(approvals, [], asOf);
            if (employeeIds.some(employee => [...plan.candidates(employee, establishmentId),
                ...plan.unverifiedCandidates(employee, establishmentId)].some(item => overlaps(item, { start, end })))) {
                throw failure('OVERTIME_ABSENCE_CONFLICTING_DECISION');
            }
        },
        async preview({ scope: input, employeeIds, from, through, asOf, corrections }) {
            const scope = identity(input);
            const opts = { employeeIds, establishmentId: input.ypokatasthma,
                start: localBoundary(from, 0), end: localBoundary(addDays(through, 2), 0) };
            return transaction(async session => {
                const snapshot = await load(scope, { ...opts, session });
                const plan = createPlan(snapshot.approvals, snapshot.active, asOf);
                plan.absenceCoverage = indexCoverage(snapshot.absenceRecords, asOf, from, addDays(through, 1));
                const signature = evidenceSignature(snapshot);
                previews.set(plan, { scope, opts, asOf, signature });
                if (corrections?.length) {
                    const selected = new Set(corrections.map(item => JSON.stringify([item.employee_kodikos, item.date])));
                    const charges = snapshot.active.filter(charge => selected.has(JSON.stringify([charge.employeeId, charge.date])) &&
                        charge.establishmentId === input.ypokatasthma);
                    for (const charge of charges) plan.release(charge);
                    plan.correctionEvidence = { signature, asOf, from, through,
                        employeeIds, priorChargeIds: charges.map(charge => charge._id).sort() };
                }
                return plan;
            });
        },
        async list(input, filter = {}) {
            const scope = identity(input);
            guarded();
            const records = await decisions.find({ ...filter, ...scope }).sort({ validFrom: -1, _id: 1 })
                .limit(filter._id ? 1 : 501).lean();
            if (records.length > 500) throw failure('OVERTIME_APPROVAL_SEARCH_TOO_BROAD');
            return records.map(approval => ({ ...approval, balance: viewBalance(approval) }));
        },
        history(input, filter = {}) {
            const scope = identity(input);
            guarded();
            return consumptions.find({ ...filter, ...scope }).sort({ start: 1, _id: 1 }).lean();
        },
        transaction,
        commit
    };
}

module.exports = { createEmploymentOvertimeApprovalStore };
