'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { annotateReopenedRepoUndoRows: annotate } = require('./apasxoliseisStage3RepoUndoService');
const { reopenedRepoUndoEvidence } = require('../../../test/fixtures/reopenedRepoUndoEvidence');

test('scoped evidence remains isolated for 1000 employees without changing input history', () => {
    const { rows, audits, decisions } = reopenedRepoUndoEvidence(1000);
    const before = structuredClone({ audits, decisions });
    assert.equal(annotate(rows, audits, decisions), rows);
    assert.equal(rows.filter(row => row.weekly_rest_reopened_after_undo === true).length, 1000);
    assert.deepEqual({ audits, decisions }, before);
});

for (const [name, change] of [
    ['missing original', f => { f.audits.shift(); }],
    ['missing decision', f => { f.decisions.shift(); }],
    ['different actor', f => { f.decisions[0].performed_by_user_name = 'other'; }],
    ['different reason', f => { f.decisions[0].reason_or_notes = 'other'; }],
    ['different classification', f => { f.decisions[0].final_classification = 'LEAVE'; }],
    ['changed lock', f => { f.rows[0].locked_at = new Date('2026-12-02'); }],
    ['later overlapping write', f => { f.audits.push({ prodhlomena_oraria_id: f.rows[0]._id,
        newValues: { repo_apologistika: false }, changedAt: new Date('2026-12-02') }); }],
    ['later decision', f => { f.decisions.push({ ...f.decisions[0],
        performed_at: new Date('2026-12-02'), final_classification: 'LEAVE' }); }]
]) test(`rejects ${name} without affecting the other employee`, () => {
    const f = reopenedRepoUndoEvidence(2); change(f);
    annotate(f.rows, f.audits, f.decisions);
    assert.equal(f.rows[0].weekly_rest_reopened_after_undo, undefined);
    assert.equal(f.rows[1].weekly_rest_reopened_after_undo, true);
});

test('equal timestamps preserve input order and unrelated actions do not replace the decision', () => {
    const f = reopenedRepoUndoEvidence();
    f.decisions.push({ ...f.decisions[0], final_classification: 'LEAVE' },
        { ...f.decisions[0], action: 'STAGE2_COMPLETED', performed_at: new Date('2026-12-02') });
    annotate(f.rows, f.audits, f.decisions);
    assert.equal(f.rows[0].weekly_rest_reopened_after_undo, true);
    delete f.rows[0].weekly_rest_reopened_after_undo;
    f.decisions.reverse();
    annotate(f.rows, f.audits, f.decisions);
    assert.equal(f.rows[0].weekly_rest_reopened_after_undo, undefined);
});

test('only eligible rows are annotated and missing optional decisions are accepted', () => {
    const f = reopenedRepoUndoEvidence(4);
    f.rows[0].is_locked = false;
    f.rows[1].repo_apologistika = true;
    f.rows[2].kathgoria_adeias_apologistika = '';
    annotate(f.rows, f.audits, f.decisions);
    assert.deepEqual(f.rows.map(row => row.weekly_rest_reopened_after_undo),
        [undefined, undefined, undefined, true]);
    const missing = reopenedRepoUndoEvidence();
    annotate(missing.rows, missing.audits);
    assert.equal(missing.rows[0].weekly_rest_reopened_after_undo, undefined);
    assert.deepEqual(annotate([], [], []), []);
});
