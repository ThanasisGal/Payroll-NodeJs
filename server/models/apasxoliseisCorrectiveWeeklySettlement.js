'use strict';
const { Schema, model } = require('mongoose');
// The built-in unique _id index is the cross-case claim. Provisioning is manual;
// importing this model must never create a collection or an index.
const schema = new Schema({
    _id: { type: String, required: true },
    identity: { type: Schema.Types.Mixed, required: true, immutable: true },
    baseline_amount_minor: { type: Number, required: true },
    baseline_evidence_fingerprint: { type: String, required: true },
    settled_amount_minor: { type: Number, required: true },
    authoritative_revision: { type: Number, required: true },
    evidence_fingerprint: { type: String, required: true },
    version: { type: Number, required: true },
    target_reference: { type: String, required: true },
    updated_at: { type: Date, required: true }
}, { collection: 'Apasxoliseis_Corrective_Weekly_Settlements', versionKey: false,
    autoCreate: false, autoIndex: false, bufferCommands: false });
module.exports = model('ApasxoliseisCorrectiveWeeklySettlement', schema);
