'use strict';

const mongoose = require('mongoose');

const RECEIVED_LOAN = 'ergani_pipeline.employment_loan.receipt';
const isReceivedLoan = row => Object.hasOwn(row?.ergani_pipeline?.employment_loan || {}, 'receipt');
const loanRecordCondition = exists => ({ [RECEIVED_LOAN]: mongoose.trusted({ $exists: exists }) });
const withoutReceivedLoans = filter => ({ ...filter, ...loanRecordCondition(false) });
const lockedLoanError = () => Object.assign(new Error(
    'Η παραληφθείσα ημέρα δανεισμού είναι κλειδωμένη και ενημερώνεται μόνο με νέα εγκεκριμένη παραλαβή.'
), { code: 'LOAN_RECEIVED_RECORD_LOCKED', statusCode: 409 });

function isInsertOnly(upsert, update) {
    return upsert && update?.$setOnInsert && Object.keys(update).length === 1;
}

function protectReceivedLoanRecords(schema) {
    schema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
        'deleteOne', 'deleteMany', 'findOneAndDelete'], async function protectLoanQuery() {
        const options = this.getOptions();
        const update = this.getUpdate?.();
        if (isInsertOnly(options.upsert, update)) return;
        if (options.upsert) {
            // Reserve the ordinary identity without an update on a matching loan row.
            if (this.op !== 'findOneAndUpdate' || !update?.$set ||
                Object.keys(update).some(key => !['$set', '$setOnInsert'].includes(key))) throw lockedLoanError();
            const reservation = await this.model.findOneAndUpdate(this.getFilter(), {
                $setOnInsert: { ...update.$setOnInsert, ...update.$set }
            }, { upsert: true, returnDocument: 'after', session: options.session })
                .select('ergani_pipeline').lean();
            if (isReceivedLoan(reservation)) throw lockedLoanError();
            this.setOptions({ upsert: false });
        }
        this.setQuery(withoutReceivedLoans(this.getFilter()));
    });
    schema.pre('bulkWrite', function protectLoanBulk(operations) {
        for (const operation of operations) {
            const item = operation.updateOne || operation.updateMany || operation.replaceOne ||
                operation.deleteOne || operation.deleteMany;
            if (!item || isInsertOnly(item.upsert, item.update)) continue;
            if (item.upsert) throw lockedLoanError();
            item.filter = withoutReceivedLoans(item.filter);
        }
    });
    schema.pre('save', function protectLoanSave() {
        if (isReceivedLoan(this)) throw lockedLoanError();
        if (!this.isNew) this.$where = withoutReceivedLoans(this.$where);
    });
}

module.exports = { isReceivedLoan, loanRecordCondition, withoutReceivedLoans, lockedLoanError, protectReceivedLoanRecords };
