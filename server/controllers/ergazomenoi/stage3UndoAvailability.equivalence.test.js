'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadUndoAvailability, stage3UndoAvailabilityEvidence } = require('../../../test/fixtures/stage3UndoAvailabilityEvidence');
const availability = loadUndoAvailability();

test('all five classifications retain exact undo eligibility with unrelated employee decisions', () => {
    const f = stage3UndoAvailabilityEvidence(55);
    const snapshot = structuredClone(f);
    for (const rows of f.weeks) {
        const states = availability(rows, f.decisions, f.dailyAudits);
        assert.deepEqual(Object.keys(states), rows.map(row => row._id));
        assert.ok(Object.values(states).every(state => state.undo_available === true));
    }
    assert.deepEqual(f, snapshot);
});

test('the latest decision still blocks a changed classification and ties retain their first decision', () => {
    const f = stage3UndoAvailabilityEvidence(2), rows = f.weeks[0];
    const decision = f.decisions[1];
    f.decisions.push({ ...decision, performed_at: new Date('2026-12-02'), final_classification: 'LEAVE' });
    assert.equal(availability(rows, f.decisions, f.dailyAudits)[rows[0]._id], undefined);
    f.decisions.at(-1).performed_at = decision.performed_at;
    assert.equal(availability(rows, f.decisions, f.dailyAudits)[rows[0]._id].undo_available, true);
});

test('later overlapping audit and missing evidence keep undo blocked', () => {
    const f = stage3UndoAvailabilityEvidence(2), rows = f.weeks[0];
    f.dailyAudits.get(rows[0]._id).push({ _id: 'later', changedAt: new Date('2026-12-02'),
        newValues: { repo_apologistika: true } });
    f.dailyAudits.delete(rows[1]._id);
    const states = availability(rows, f.decisions, f.dailyAudits);
    assert.equal(states[rows[0]._id].undo_available, false);
    assert.equal(states[rows[1]._id].undo_available, false);
    assert.equal(states[rows[2]._id].undo_available, true);
    assert.deepEqual(availability([], f.decisions, f.dailyAudits), {});
});

test('ambiguous legacy values remain blocked with the same correction eligibility', () => {
    const f = stage3UndoAvailabilityEvidence(1), rows = f.weeks[0], row = rows[1];
    f.dailyAudits.get(row._id)[0].oldValues = { adeia_apologistika: '' };
    const blocked = availability(rows, f.decisions, f.dailyAudits)[row._id];
    assert.equal(blocked.undo_available, false);
    assert.equal(blocked.correction_available, false);
    assert.match(blocked.undo_reason, /STAGE3_UNDO_PRIOR_STATE_UNPROVEN/);
    const correction = availability(rows, f.decisions, f.dailyAudits, { correctionEnabled: true })[row._id];
    assert.equal(correction.undo_available, false);
    assert.equal(correction.correction_available, true);
    assert.equal(correction.undo_reason, blocked.undo_reason);
    assert.equal(correction.restore_for_decision_available, undefined);
});
