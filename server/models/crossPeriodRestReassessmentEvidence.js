'use strict';
const { Schema, model } = require('mongoose');
const schema = new Schema({
    _id: { type: String, required: true },
    parent_id: { type: String, required: true, immutable: true },
    team: { type: String, required: true, immutable: true },
    company_kod: { type: String, required: true, immutable: true },
    ypokatasthma: { type: String, required: true, immutable: true },
    period_key: { type: String, required: true, immutable: true },
    sequence: { type: Number, required: true, min: 1, immutable: true },
    previous_hash: { type: String, required: true, immutable: true },
    receipt_hash: { type: String, required: true, immutable: true },
    owner_id: { type: String, required: true, immutable: true },
    owner_epoch: { type: Number, required: true, min: 1, immutable: true },
    parent_version: { type: Number, required: true, min: 1, immutable: true },
    payload: { type: Schema.Types.Mixed, required: true, immutable: true,
        validate: { validator: v => Buffer.byteLength(JSON.stringify(v), 'utf8') <= 8192,
            message: 'Receipt payload exceeds the existing evidence bound.' } }
}, { collection: 'Cross_Period_Rest_Reassessment_Evidence', versionKey: false,
    autoIndex: false, autoCreate: false, strict: 'throw', bufferCommands: false });
schema.index({ parent_id: 1, sequence: 1 }, { unique: true, name: 'rest_evidence_parent_sequence' });
module.exports = model('CrossPeriodRestReassessmentEvidence', schema);
