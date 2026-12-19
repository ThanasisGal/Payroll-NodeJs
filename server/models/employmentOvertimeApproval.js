'use strict';

const { Schema } = require('mongoose');

const requiredText = () => ({ type: String, trim: true, required: true });
const seconds = (minimum = 0) => ({
    type: Number, required: true, min: minimum, validate: Number.isSafeInteger
});
const audit = new Schema({
    actorId: requiredText(), at: { type: Date, required: true }, reason: requiredText()
}, { _id: false });

const employeeLimit = new Schema({
    employeeId: requiredText(), seconds: seconds(1), usedSeconds: { ...seconds(), default: 0 }
}, { _id: false });

const change = new Schema({
    action: { type: String, required: true, enum: ['REGISTER', 'EDIT', 'VERIFY', 'REVOKE'] },
    audit: { type: audit, required: true },
    effectiveAt: Date,
    previous: Schema.Types.Mixed
}, { _id: false });

const approval = new Schema({
    team: requiredText(),
    employerId: requiredText(),
    authority: requiredText(),
    decisionNumber: requiredText(),
    protocolNumber: requiredText(),
    issuedAt: { type: Date, required: true },
    validFrom: { type: Date, required: true },
    validUntil: { type: Date, required: true },
    employeeIds: { type: [String], default: [] },
    establishmentIds: { type: [String], default: [] },
    proofRef: requiredText(),
    approvedSeconds: seconds(1),
    shared: { type: Boolean, required: true },
    employeeLimits: { type: [employeeLimit], default: [] },
    usedSeconds: { ...seconds(), default: 0 },
    allowAnnualExcess: { type: Boolean, required: true },
    allowDailyExcess: { type: Boolean, required: true },
    status: { type: String, required: true, enum: ['PENDING', 'VERIFIED', 'REVOKED'] },
    verifiedAt: Date,
    revokedAt: Date,
    managementVersion: { ...seconds(), default: 0 },
    history: { type: [change], required: true }
}, { collection: 'Employment_Overtime_Approvals' });

approval.index({ team: 1, employerId: 1, authority: 1, decisionNumber: 1 }, { unique: true });
approval.index({ team: 1, employerId: 1, authority: 1, protocolNumber: 1 }, { unique: true });
approval.index({ team: 1, employerId: 1, validFrom: 1, validUntil: 1 });

approval.pre('validate', function () {
    const limits = this.employeeLimits ?? [];
    const employeeIds = new Set(this.employeeIds);
    const total = limits.reduce((sum, limit) => sum + limit.seconds, 0);
    if ((!employeeIds.size && !this.establishmentIds.length) || !this.validFrom || !this.validUntil ||
        (this.issuedAt && this.validUntil <= this.issuedAt) || this.validUntil <= this.validFrom ||
        (!this.allowDailyExcess && !this.allowAnnualExcess) ||
        new Set(limits.map(limit => limit.employeeId)).size !== limits.length ||
        (employeeIds.size && limits.some(limit => !employeeIds.has(limit.employeeId))) ||
        (!this.shared && (!limits.length || this.approvedSeconds !== total ||
            [...employeeIds].some(id => !limits.some(limit => limit.employeeId === id)))) ||
        limits.some(limit => !limit.employeeId || limit.usedSeconds > limit.seconds) ||
        this.usedSeconds > this.approvedSeconds) {
        this.invalidate('approvedSeconds', 'Μη έγκυρο πεδίο εφαρμογής, χρονικό διάστημα ή όριο υπουργικής απόφασης.');
    }
});

const consumption = new Schema({
    _id: requiredText(),
    team: requiredText(),
    employerId: requiredText(),
    employeeId: requiredText(),
    establishmentId: requiredText(),
    approvalId: { type: Schema.Types.ObjectId, required: true },
    rowId: requiredText(),
    date: requiredText(),
    start: seconds(),
    end: seconds(1),
    seconds: seconds(1),
    resultVersion: requiredText(),
    kind: { type: String, required: true, enum: ['CHARGE', 'RELEASE'] },
    reverses: String,
    correctionId: String,
    audit: { type: audit, required: true }
}, { collection: 'Employment_Overtime_Approval_Consumptions' });

consumption.index({ team: 1, employerId: 1, employeeId: 1, start: 1, end: 1 });
consumption.index({ team: 1, employerId: 1, approvalId: 1 });
consumption.index({ reverses: 1 }, { unique: true, partialFilterExpression: { kind: 'RELEASE' } });

// A single write fence per legal employer serializes overlapping work intervals
// even when concurrent requests propose charges against different decisions.
const fence = new Schema({
    _id: requiredText(),
    revision: seconds()
}, { collection: 'Employment_Overtime_Approval_Fences' });

module.exports = { approval, consumption, fence };
