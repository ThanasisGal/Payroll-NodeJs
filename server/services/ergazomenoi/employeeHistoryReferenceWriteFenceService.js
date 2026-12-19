'use strict';

const mongoose = require('mongoose');
const { IstorikoProslhpseonAllagonModel, ProdhlomenaOrariaModel, ErgazomenoiModel } = require('../../models/ergazomenoi');
const { dateKeyUtc, addDaysUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const temporal = require('../../utils/ergazomenoi/employmentProfileTemporal');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { SUPPORTED_COLLECTIONS, extractEmployeeHistoryReferences } =
    require('./employeeHistoryReferenceDefinitionsService');

const HISTORY_REFERENCE_FENCE_FIELD = 'history_reference_fence';
const FROZEN_COLLECTION = 'Apasxoliseis_Period_Frozen_Snapshots';
const referenceKey = ({ kodikos, historyId }) => JSON.stringify([kodikos, String(historyId)]);
const missingTarget = () => Object.assign(new Error('EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING'),
    { code: 'EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING', statusCode: 409 });

function frozenLoanReferenceInputs(record) {
    const snapshot = record.frozen_snapshot;
    const rows = (snapshot?.daily_results || []).filter(row =>
        isReceivedLoan(row) && row.effective_profile_istoriko_id != null && row.effective_profile_istoriko_id !== '');
    if (!rows.length) return null;
    const loanRows = new Set(rows);
    const local = extractEmployeeHistoryReferences(FROZEN_COLLECTION, [{
        ...record, frozen_snapshot: { ...snapshot, daily_results: snapshot.daily_results.filter(row => !loanRows.has(row)) }
    }]);
    return { rows, local: new Set(local.map(referenceKey)) };
}

async function fenceFrozenLoanReferences({ scope, rows, session, historyModel }) {
    const { collections, loadFrozenLoanDays } = require('./employmentLoanTransferService');
    const connection = historyModel.db;
    const native = await connection.collection(ProdhlomenaOrariaModel.collection.name).find({
        team: scope.team, company_kod: scope.company_kod, ypokatasthma: scope.ypokatasthma,
        hmeromhnia: { $gte: scope.period_start, $lt: addDaysUtc(scope.period_end, 1) },
        'ergani_pipeline.employment_loan.receipt': { $exists: true }
    }, { session }).toArray();
    const receipts = new Map();
    const verified = await loadFrozenLoanDays({ connection, scope, rows: native, session, verifiedReceipts: receipts });
    const byId = new Map(verified.map(row => [String(row._id), row]));
    const agreements = await connection.collection(collections.agreements).find({
        team: scope.team, _id: { $in: [...new Set([...receipts.values()].map(receipt => receipt.agreement))] }
    }, { session }).toArray();
    const byAgreement = new Map(agreements.map(agreement => [agreement._id, agreement]));
    const events = await connection.collection(collections.audit).find({
        team: scope.team, company: scope.company_kod, action: 'DAY_MATERIALIZED',
        'details.publication': { $in: [...receipts.values()].map(receipt => receipt.publication) }
    }, { session }).toArray();
    const byPublication = Map.groupBy(events, event => event.details.publication);
    const sources = new Set();
    const history = new Map();
    const replaced = new Set();
    for (const row of rows) {
        const receipt = receipts.get(String(row._id));
        if (!receipt || hashCanonical(byId.get(String(row._id))) !== hashCanonical(row)) throw missingTarget();
        const agreement = byAgreement.get(receipt.agreement);
        const { source, target, from, through, state } = agreement || {};
        const eventsForPublication = byPublication.get(receipt.publication);
        const event = eventsForPublication?.[0];
        const evidence = event?.details;
        const day = receipt.day;
        if (!source || !target || !['APPROVED', 'REVOKED'].includes(state) ||
            agreement._id !== hashCanonical([scope.team, { source, target }, { from, through }]) ||
            !dateKeyUtc(from) || !dateKeyUtc(through) || day < from || day > through ||
            !mongoose.isValidObjectId(source.company) || !mongoose.isValidObjectId(source.employee) ||
            source.company !== receipt.source || source.company === scope.company_kod ||
            !source.code || !dateKeyUtc(source.hire) || source.hire > day ||
            target.company !== scope.company_kod || target.branch !== scope.ypokatasthma ||
            target.code !== row.kodikos || target.employee !== row.employee_id || target.hire !== receipt.employment ||
            receipt._id !== hashCanonical([scope.team, target.company, target.employee, target.hire, day]) ||
            eventsForPublication?.length !== 1 || event.agreement !== agreement._id ||
            evidence.day !== day || evidence.afterFingerprint !== receipt.destination.fingerprint ||
            !(event.at instanceof Date) || event.at < receipt.receivedAt || event.actor !== receipt.receivedBy ||
            (evidence.before ? evidence.operation !== 'REPLACE' ||
                evidence.beforeFingerprint !== hashCanonical(evidence.before) ||
                String(evidence.before._id) !== String(row._id) || evidence.before.team !== scope.team ||
                evidence.before.company_kod !== scope.company_kod || evidence.before.ypokatasthma !== scope.ypokatasthma ||
                evidence.before.kodikos !== row.kodikos || dateKeyUtc(evidence.before.hmeromhnia) !== day :
                evidence.operation !== 'INSERT' || evidence.beforeFingerprint !== null)) throw missingTarget();
        if (!sources.has(agreement._id)) {
            const person = await connection.collection(ErgazomenoiModel.collection.name).findOne({
                _id: new mongoose.Types.ObjectId(source.employee), team: scope.team, company_kod: source.company,
                kodikos: source.code
            }, { session });
            if (!person || source.identity !== hashCanonical([
                require('./daneizomenoiProdhlomenaOrariaUpdateService').normalizeAfm(person.afm), source.employee
            ])) throw missingTarget();
            sources.add(agreement._id);
        }
        const historyId = row.effective_profile_istoriko_id;
        const identity = { team: scope.team, company_kod: source.company, kodikos: source.code };
        const key = JSON.stringify([source.company, source.code, historyId]);
        if (!history.has(key)) {
            const query = historyModel.findOne({ ...identity, _id: new mongoose.Types.ObjectId(historyId) });
            query.mongooseOptions({ includeRedundantHistoryArtifacts: true });
            const stored = await query.select('+history_reference_fence').session(session).lean();
            if (!stored) throw missingTarget();
            history.set(key, { stored, identity });
        }
        const { stored } = history.get(key);
        const date = temporal.day(day);
        const hire = dateKeyUtc(stored.hmeromhnia_proslhpshs);
        const start = temporal.start(stored) || temporal.day(stored.hmeromhnia_allaghs_symbashs || hire);
        const ends = [temporal.end(stored), temporal.day(stored.hmeromhnia_apoxorhshs)];
        if (hire !== source.hire || !start || start > date || ends.some(end => end && end < date)) throw missingTarget();
        replaced.add(referenceKey({ kodikos: row.kodikos, historyId }));
    }
    for (const { stored, identity } of history.values()) {
        await claimUnchangedHistoryReferences({ historyRows: [stored], scope: identity, historyModel, session });
    }
    return { replaced, count: history.size };
}

function employeeHistoryReferenceTargets(collectionName, documents = []) {
    return extractEmployeeHistoryReferences(collectionName, documents).map(target => ({
        ...target,
        historyId: new mongoose.Types.ObjectId(target.historyId)
    }));
}

async function fenceEmployeeHistoryReferences({ collectionName, documents, session,
    historyModel = IstorikoProslhpseonAllagonModel, preserveMetadata = false, batch = false, frozenLoanReferences } = {}) {
    let targets = employeeHistoryReferenceTargets(collectionName, documents);
    if (!targets.length) return { fenced: 0 };
    if (!session) {
        const error = new Error('EMPLOYEE_HISTORY_REFERENCE_TRANSACTION_REQUIRED');
        error.code = 'EMPLOYEE_HISTORY_REFERENCE_TRANSACTION_REQUIRED';
        error.statusCode = 503;
        throw error;
    }
    let loanCount = 0;
    if (collectionName === FROZEN_COLLECTION) {
        for (const record of documents) {
            const input = frozenLoanReferences || frozenLoanReferenceInputs(record);
            if (!input) continue;
            const { replaced, count } = await fenceFrozenLoanReferences({ scope: record, rows: input.rows, session, historyModel });
            loanCount += count;
            targets = targets.filter(target => target.team !== record.team || target.company_kod !== record.company_kod ||
                !replaced.has(referenceKey(target)) || input.local.has(referenceKey(target)));
        }
    }
    if (batch && !preserveMetadata) {
        for (let offset = 0; offset < targets.length; offset += 500) {
            const operations = targets.slice(offset, offset + 500).map(target => ({ updateOne: {
                filter: { team: target.team, company_kod: target.company_kod, kodikos: target.kodikos, _id: target.historyId },
                update: { $inc: { [HISTORY_REFERENCE_FENCE_FIELD]: 1 } }, timestamps: false
            } }));
            const result = await historyModel.bulkWrite(operations, { session, ordered: true });
            if (result.matchedCount !== operations.length) throw Object.assign(new Error('EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING'),
                { code: 'EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING', statusCode: 409 });
        }
        return { fenced: targets.length + loanCount };
    }
    for (const target of targets) {
        if (preserveMetadata) {
            const scope = { team: target.team, company_kod: target.company_kod, kodikos: target.kodikos };
            const query = historyModel.findOne({ ...scope, _id: target.historyId });
            query.mongooseOptions({ includeRedundantHistoryArtifacts: true });
            const row = await query.select('+history_reference_fence').session(session).lean();
            if (!row) throw Object.assign(new Error('EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING'),
                { code: 'EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING', statusCode: 409 });
            await claimUnchangedHistoryReferences({ historyRows: [row], scope, historyModel, session });
            continue;
        }
        const result = await historyModel.updateOne({ team: target.team,
            company_kod: target.company_kod, kodikos: target.kodikos,
            _id: target.historyId }, {
            $inc: { [HISTORY_REFERENCE_FENCE_FIELD]: 1 }
        }, { session });
        if (result.matchedCount !== 1) {
            const error = new Error('EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING');
            error.code = 'EMPLOYEE_HISTORY_REFERENCE_TARGET_MISSING';
            error.statusCode = 409;
            throw error;
        }
    }
    return { fenced: targets.length + loanCount };
}

// Shared existing settlement claim: retain write intent while restoring exact
// metadata. No historical field or timestamp is changed by this operation.
async function claimUnchangedHistoryReferences({ historyRows, scope, historyModel, session }) {
    if (!session || (typeof session.inTransaction === 'function' && !session.inTransaction())) throw Object.assign(Error('TRANSACTION_REQUIRED'), { code: 'TRANSACTION_REQUIRED' });
    for (const row of historyRows) {
        const identity = { ...scope, _id: row._id }, options = { session, timestamps: false };
        if ((await historyModel.updateOne(identity, { $inc: { history_reference_fence: 1 } }, options)).matchedCount !== 1)
            throw Object.assign(Error('HISTORY_STALE'), { code: 'HISTORY_STALE' });
        const restore = Object.hasOwn(row, 'history_reference_fence')
            ? { $set: { history_reference_fence: row.history_reference_fence } }
            : { $unset: { history_reference_fence: 1 } };
        if ((await historyModel.updateOne(identity, restore, options)).matchedCount !== 1)
            throw Object.assign(Error('HISTORY_STALE'), { code: 'HISTORY_STALE' });
    }
}
module.exports = { claimUnchangedHistoryReferences, HISTORY_REFERENCE_FENCE_FIELD, SUPPORTED_COLLECTIONS,
    employeeHistoryReferenceTargets, fenceEmployeeHistoryReferences, frozenLoanReferenceInputs };
