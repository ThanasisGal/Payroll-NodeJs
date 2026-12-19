'use strict';

const mongoose = require('mongoose');
const { buildDeclaredScheduleUpdate } = require('./prodhlomenaOrariaSchedulePolicy');
const { buildDigitalCardsUpdate } = require('./prodhlomenaOrariaCardsPolicy');
const { athensBusinessDate, interimError, interimFrozenRevision, interimWeekKey } = require('./employmentInterimScopeService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const interimCalculationSources = new WeakMap();

function sourceFingerprint(row) {
    return interimFrozenRevision([
        String(row._id), row.kodikos, dateKeyUtc(row.hmeromhnia),
        buildDeclaredScheduleUpdate(row, { sourceOnly: true }), buildDigitalCardsUpdate(row),
        row.hr_declared_leave, row.adeia, row.astheneia, row.kathgoria_adeias, row.ores_apoysias,
        [1, 2, 3].map(n => [row[`dialleima_apo_ora_0${n}`], row[`dialleima_eos_ora_0${n}`]])
    ]);
}

function reviewEvidence({ row, scope, version, employeeId, weekRows }) {
    const interim = row.ergani_pipeline?.interim;
    if (!employeeId || !interim?.available || row.ergani_pipeline.cards_pending !== false ||
        dateKeyUtc(row.hmeromhnia) >= athensBusinessDate()) return null;
    const source = sourceFingerprint(row);
    const week = interimWeekKey(row);
    const witness = weekRows.map(item => [
        dateKeyUtc(item.hmeromhnia), sourceFingerprint(item), item.ergani_pipeline?.cards_pending,
        item.is_locked === true, item.ergani_pipeline?.interim_review?.request
    ]);
    const day = interimFrozenRevision([scope, version, String(employeeId), week, source,
        row.is_locked === true, row.updatedAt, interim.fields]);
    return { day, week: interimFrozenRevision([day, witness]), from: interim.from, through: interim.through };
}

function staleReviewError() {
    return interimError('EMPLOYMENT_INTERIM_DECISION_STALE',
        'Η αποθήκευση σταμάτησε επειδή άλλαξαν τα στοιχεία της ημέρας ή της εβδομάδας μετά τον έλεγχο.',
        'Ανοίξτε ξανά την ημέρα και ελέγξτε τις κάρτες, το ωράριο και την απόφαση.');
}

function needsDecisionReview(row, inputContext) {
    const approval = row.ergani_pipeline?.interim_review;
    return row.is_locked === true && approval && (approval.source !== sourceFingerprint(row) ||
        approval.requires_review === true || Boolean(approval.input_context && inputContext &&
            approval.input_context !== inputContext));
}

// The shared calculator always counts a scoped row in its intermediate write batch.
// A day approved by HR keeps its canonical fields and receives only coverage metadata.
function interimCalculationRowModel(model) {
    const adapter = {
        find: (...args) => model.find(...args),
        async bulkWrite(operations, options) {
            if (!operations.length || !operations.every(({ updateOne }) =>
                updateOne?.update?.$set?.['ergani_pipeline.interim'])) return model.bulkWrite(operations, options);
            const ids = operations.map(({ updateOne }) => updateOne.filter._id);
            const lockedRows = await model.find({ _id: mongoose.trusted({ $in: ids }), is_locked: true })
                .select('_id').session(options.session).lean();
            const locked = new Set(lockedRows.map(row => String(row._id)));
            return model.bulkWrite(operations.map(operation => {
                const { updateOne } = operation;
                if (!locked.has(String(updateOne.filter._id))) return operation;
                const interim = updateOne.update.$set['ergani_pipeline.interim'];
                return { updateOne: { ...updateOne, filter: { ...updateOne.filter, is_locked: true },
                    update: { $set: { 'ergani_pipeline.interim': { ...interim, available: true, fields: {} } } } } };
            }), options);
        }
    };
    interimCalculationSources.set(adapter, model);
    return adapter;
}

function interimCalculationSourceModel(adapter) {
    return interimCalculationSources.get(adapter);
}

module.exports = { sourceFingerprint, reviewEvidence, staleReviewError, needsDecisionReview,
    interimCalculationRowModel, interimCalculationSourceModel };
