'use strict';
const fs = require('node:fs');
const Module = require('node:module');
const assert = require('node:assert/strict');
const controllerFile = require.resolve('../../server/controllers/ergazomenoi/erganhController');

function loadUndoAvailability(source = fs.readFileSync(controllerFile, 'utf8')) {
    const start = source.indexOf('function stage3UndoAvailability(');
    const end = source.indexOf('function stage3RepoUndoCandidateRowIds(', start);
    assert.ok(start >= 0 && end > start);
    return Function('require', 'erganhController', `${source.slice(start, end)}; return stage3UndoAvailability;`)(
        Module.createRequire(controllerFile), { stage3RestoreForDecisionBackendValidated: true });
}

// Reuse the five classifications and exact before-state audit shape exercised
// by stage3SingleUndoButtons.browser.test.js, expanded to independent weeks.
function stage3UndoAvailabilityEvidence(employees) {
    const weeks = [], decisions = [], dailyAudits = new Map();
    const types = ['REST_REPO', 'LEAVE', 'SICKNESS', 'ABSENCE', 'NON_WORK'];
    for (let employee = 0; employee < employees; employee++) {
        const rows = [];
        for (const [index, type] of types.entries()) {
            const id = `${employee}-${index}`;
            const values = type === 'REST_REPO' ? { repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ' }
                : type === 'NON_WORK' ? { kathgoria_ergasias_apologistika: 'ΜΕ' }
                : { [{ LEAVE: 'adeia_apologistika', SICKNESS: 'astheneia_apologistika', ABSENCE: 'apousia_apologistika' }[type]]: true };
            rows.push({ _id: id, kodikos: String(employee).padStart(4, '0'),
                hmeromhnia: '2026-09-29', ...values });
            const decision = { prodhlomena_oraria_id: id, action: 'STAGE3_DAILY_RESOLVED',
                final_classification: type, reason_or_notes: 'reason', performed_by_user_name: 'HR',
                performed_at: new Date('2026-12-01T10:01:00Z') };
            decisions.push({ ...decision, performed_at: new Date('2026-11-30T10:01:00Z') }, decision);
            dailyAudits.set(id, [{ _id: `audit-${id}`, oldValues: { __stage3_before_v1: { version: 1 } },
                newValues: values, changedBy: 'HR', reason: 'reason',
                changedAt: new Date('2026-12-01T10:00:00Z') }]);
        }
        weeks.push(rows);
    }
    return { weeks, decisions, dailyAudits };
}
module.exports = { loadUndoAvailability, stage3UndoAvailabilityEvidence };
