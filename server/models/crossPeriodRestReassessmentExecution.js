'use strict';
const { Schema, model } = require('mongoose');
const bounded = max => ({ validator: v => v.length <= max && JSON.stringify(v).length <= 131072, message: 'Execution evidence limit exceeded.' });
const schema = new Schema({
    _id: { type: String, required: true },
    team: { type: String, required: true, immutable: true },
    company_kod: { type: String, required: true, immutable: true },
    ypokatasthma: { type: String, required: true, immutable: true },
    request_id: { type: String, required: true, immutable: true },
    command_identity: { type: String, required: true, immutable: true },
    approval_fingerprint: { type: String, required: true, immutable: true },
    // Whitelisted, size-bounded metadata only; never employee/result snapshots.
    approval: { type: Schema.Types.Mixed, required: true, immutable: true,
        validate: { validator: v => JSON.stringify(v).length <= 65536, message: 'Approval metadata limit exceeded.' } },
    state: { type: String, required: true, enum: ['APPROVED_NOT_SAVED', 'PHASE1_COMMITTED',
        'PHASE2_RUNNING', 'PARTIAL', 'COMPLETE', 'FAILED', 'COMMIT_UNKNOWN'] },
    phase1: { type: String, required: true, enum: ['NOT_SAVED', 'COMMITTED', 'UNKNOWN'] },
    periods: { type: [Schema.Types.Mixed], required: true, validate: bounded(12) },
    owner_id: { type: String, required: true },
    owner_epoch: { type: Number, required: true, min: 1 },
    version: { type: Number, required: true, min: 1 },
    evidence_storage_version: { type: Number, enum: [1, 2], immutable: true },
    evidence_count: { type: Number, min: 0 },
    evidence_head: { type: String },
    evidence: { type: [Schema.Types.Mixed], default: [], validate: bounded(128) },
    result: { type: Schema.Types.Mixed, default: null },
    failure_code: { type: String, maxlength: 100, default: '' },
    created_at: { type: Date, required: true, immutable: true },
    updated_at: { type: Date, required: true }
}, { collection: 'Cross_Period_Rest_Reassessment_Executions', versionKey: false,
    autoIndex: false, autoCreate: false, strict: 'throw', bufferCommands: false });
// Only MongoDB's mandatory unique _id index. No TTL or custom index.
module.exports = model('CrossPeriodRestReassessmentExecution', schema);
