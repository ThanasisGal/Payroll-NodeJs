'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planStage3RepoUndo } = require('./apasxoliseisStage3RepoUndoService');
function fixture(date = '2026-09-01') {
    const oldValues = { repo_apologistika: false, kathgoria_ergasias_apologistika: 'ΕΡΓ',
        kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE', adeia_apologistika: true };
    const newValues = { repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ',
        kathgoria_adeias_apologistika: '', adeia_apologistika: false };
    const row = { _id: 'day', hmeromhnia: date, ...newValues, note: 'newer independent note' };
    const decision = { action: 'STAGE3_DAILY_RESOLVED', final_classification: 'REST_REPO',
        prodhlomena_oraria_id: 'day', performed_at: '2026-11-01T10:00:01Z',
        performed_by_user_name: 'HR', reason_or_notes: 'confirmed' };
    const audits = [{ _id: 'original', oldValues, newValues, changedBy: 'HR', reason: 'confirmed',
        changedAt: '2026-11-01T10:00:00Z' }];
    return { row, decision, audits };
}
for (const date of ['2026-09-01', '2026-09-29']) test(`exact reversal plan for ${date} preserves independent changes and permits reclassification`, () => {
    const data = fixture(date);
    data.audits.push({ _id: 'later', changedAt: '2026-11-02', oldValues: { note: 'old' }, newValues: { note: 'newer independent note' } });
    const plan = planStage3RepoUndo(data);
    assert.equal(plan.audit_id, 'original');
    const restored = { ...data.row, ...data.audits[0].oldValues };
    assert.equal(restored.kathgoria_adeias_apologistika, 'POSSIBLE_LEAVE');
    assert.equal(restored.repo_apologistika, false);
    assert.equal(restored.note, 'newer independent note');
    assert.ok(!plan.fields.includes('note'));
    assert.throws(() => planStage3RepoUndo({ ...data, row: restored }), { code: 'STAGE3_REPO_UNDO_CONFLICT' });
});
test('unrelated rest provenance is refused', () => {
    const data = fixture(); data.decision.action = 'STAGE2_COMPLETED';
    assert.throws(() => planStage3RepoUndo(data));
});
test('missing or mismatched original decision is refused', () => {
    const data = fixture();
    assert.throws(() => planStage3RepoUndo({ ...data, decision: null }));
    data.audits[0].changedBy = 'different';
    assert.throws(() => planStage3RepoUndo(data));
});
test('a later overlapping write blocks even when values were changed back', () => {
    const data = fixture();
    data.audits.push({ _id: 'later', changedAt: '2026-11-02', oldValues: { repo_apologistika: false }, newValues: { repo_apologistika: true } });
    assert.throws(() => planStage3RepoUndo(data));
});
test('concurrent classification change is refused', () => {
    const data = fixture(); data.row.kathgoria_adeias_apologistika = 'OTHER';
    assert.throws(() => planStage3RepoUndo(data));
});
test('real canonical classification planner allows the restored day to be classified again', () => {
    const mongoose = require('mongoose');
    mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
    mongoose.connect = mongoose.createConnection = () => { throw new Error('REAL_DB_FORBIDDEN'); };
    const { planCanonicalDailyClassification } = require('./apasxoliseisCanonicalDailyClassificationWriterService');
    const data = fixture('2026-09-29');
    planStage3RepoUndo(data);
    const restored = { ...data.row, ...data.audits[0].oldValues };
    const planned = planCanonicalDailyClassification({ row: restored, classification: 'REST_REPO' });
    assert.equal(planned.repo_apologistika, true);
    assert.equal(planned.kathgoria_ergasias_apologistika, 'ΑΝ');
    const alternative = planCanonicalDailyClassification({ row: { ...restored, hmeromhnia: '2026-09-30' }, classification: 'REST_REPO' });
    assert.equal(alternative.repo_apologistika, true);
});
