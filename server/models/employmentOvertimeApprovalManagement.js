'use strict';

const { Schema } = require('mongoose');

const required = { type: String, trim: true, required: true };
const scope = { team: required, employerId: required };
const evidence = new Schema({
    ...scope, establishmentIds: { type: [String], required: true }, employeeIds: { type: [String], required: true },
    pdf: { type: Buffer, required: true, select: false }, sha256: required,
    createdAt: { type: Date, required: true }, createdBy: required
}, { collection: 'Employment_Overtime_Evidence_Documents' });
evidence.index({ team: 1, employerId: 1, establishmentIds: 1 });

const absence = new Schema({
    ...scope, establishmentId: required, employeeIds: { type: [String], required: true },
    from: required, through: required, source: required, proofRef: String, version: required,
    confirmedBy: required, confirmedAt: { type: Date, required: true },
    cancelledBy: String, cancelledAt: Date, cancellationReason: String
}, { collection: 'Employment_Overtime_Absence_Confirmations' });
absence.index({ team: 1, employerId: 1, establishmentId: 1, employeeIds: 1, from: 1, through: 1 });

const access = new Schema({
    ...scope, userId: required, establishmentId: required, employeeIds: { type: [String], required: true },
    wholeEstablishment: { type: Boolean, default: false }
}, { collection: 'Employment_Overtime_Approval_Access' });
access.index({ team: 1, employerId: 1, userId: 1, establishmentId: 1 }, { unique: true });

module.exports = { evidence, absence, access };
