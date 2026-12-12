'use strict';

const { Schema, model } = require('mongoose');

const immutableRequired = (type, extra = {}) => ({ type, required: true, immutable: true, ...extra });
const schema = new Schema({
    team: immutableRequired(String, { trim: true }),
    company_kod: immutableRequired(String, { trim: true }),
    ypokatasthma: immutableRequired(String, { trim: true }),
    period_start: immutableRequired(Date),
    period_end: immutableRequired(Date),
    snapshot_schema_version: immutableRequired(String, { trim: true }),
    source_calculation_version: immutableRequired(String, { trim: true }),
    frozen_snapshot_fingerprint: immutableRequired(String, { trim: true, minlength: 64, maxlength: 64 }),
    frozen_snapshot: { type: Schema.Types.Mixed, immutable: true,
        required() { return !this.storage_manifest; } },
    storage_manifest: { type: Schema.Types.Mixed, immutable: true,
        required() { return !this.frozen_snapshot; } },
    finalized_at: immutableRequired(Date),
    finalized_by_user_id: immutableRequired(Schema.Types.ObjectId),
    finalized_by_user_name: immutableRequired(String, { trim: true }),
    finalized_by_user_role: immutableRequired(String, { trim: true, enum: ['A', 'S', 'HR'] }),
    finalize_reason: immutableRequired(String, { trim: true, maxlength: 2000 }),
    request_id: immutableRequired(String, { trim: true }),
    baseline_origin: immutableRequired(String, {
        trim: true,
        enum: ['NORMAL', 'HISTORICAL_RECONSTRUCTION_AFTER_DEADLINE'],
        default: 'NORMAL'
    }),
    historical_reconstruction_version: immutableRequired(Number, { min: 0, default: 0 }),
    created_at: immutableRequired(Date, { default: Date.now })
}, {
    collection: 'Apasxoliseis_Period_Frozen_Snapshots', versionKey: false, minimize: false,
    autoIndex: false, autoCreate: false
});

schema.index({ team: 1, company_kod: 1, ypokatasthma: 1, period_start: 1, period_end: 1,
    historical_reconstruction_version: 1 },
    { unique: true, name: 'unique_apasxoliseis_frozen_snapshot_scope_version' });
schema.index({ team: 1, company_kod: 1, request_id: 1 },
    { unique: true, name: 'unique_apasxoliseis_finalize_request' });

const storageIdentity = ['storage_manifest', '_id', 'team', 'company_kod', 'ypokatasthma',
    'period_start', 'period_end', 'request_id', 'finalize_reason'];

// All existing payload readers keep their lean document contract. Metadata
// queries can explicitly exclude the payload and avoid loading any parts.
function picksPayload(projection) {
    return Object.entries(projection || {}).some(([field, value]) => value === 1 &&
        (field === 'frozen_snapshot' || field.startsWith('frozen_snapshot.')));
}
function readsPayload(query) {
    const projection = query.projection() || {};
    if (query.mongooseOptions().employmentFrozenEnvelopeOnly || projection.frozen_snapshot === 0 || projection['-frozen_snapshot']) return false;
    return picksPayload(projection) || Object.values(projection).every(value => value !== 1);
}
schema.pre(['find', 'findOne'], function () {
    if (picksPayload(this.projection())) this.select(Object.fromEntries(storageIdentity.map(key => [key, 1])));
});
schema.pre('validate', function () {
    if (this.frozen_snapshot && this.storage_manifest) this.invalidate('storage_manifest', 'FROZEN_STORAGE_FORMAT_CONFLICT');
});
schema.post(['find', 'findOne'], async function (value) {
    if (!readsPayload(this)) return;
    const { materializeEmploymentFrozenSnapshot } = require('../services/ergazomenoi/employmentFrozenSnapshotStorageService');
    for (const record of Array.isArray(value) ? value : [value]) {
        if (!record?.storage_manifest) continue;
        const plain = record.toObject ? record.toObject() : record;
        const { frozen_snapshot } = await materializeEmploymentFrozenSnapshot(this.model.db, plain, this.getOptions().session);
        if (typeof record.$__setValue === 'function') record.$__setValue('frozen_snapshot', frozen_snapshot);
        else record.frozen_snapshot = frozen_snapshot;
    }
});

module.exports = model('ApasxoliseisPeriodFrozenSnapshot', schema);
