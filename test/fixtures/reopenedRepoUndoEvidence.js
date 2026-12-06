'use strict';

// Same linked original/restore evidence shape as stage3LegacyUndo.e2e.mongo.js.
// Entirely in memory: no database, application startup or external service.
function reopenedRepoUndoEvidence(employees = 1) {
    const rows = [], audits = [], decisions = [];
    for (let employee = 0; employee < employees; employee++) {
        const id = String(employee + 1).padStart(24, '0');
        const originalId = String(employees + employee + 1).padStart(24, '0');
        const restored = { repo_apologistika: false,
            kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE',
            is_locked: true, locked_at: new Date('2026-12-01T10:02:00Z') };
        rows.push({ _id: id, kodikos: String(employee).padStart(4, '0'),
            hmeromhnia: new Date('2026-09-29'), ...restored });
        audits.push({ _id: originalId, prodhlomena_oraria_id: id,
            oldValues: { kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' },
            newValues: { repo_apologistika: true }, changedBy: 'HR', reason: 'confirmed',
            changedAt: new Date('2026-12-01T10:00:00Z') });
        audits.push({ _id: `restore-${id}`, prodhlomena_oraria_id: id,
            oldValues: { repo_apologistika: true }, newValues: { ...restored },
            reason: `RESTORE FROM AUDIT ${originalId}`,
            changedAt: new Date('2026-12-01T10:02:00Z') });
        decisions.push({ prodhlomena_oraria_id: id, action: 'STAGE3_DAILY_RESOLVED',
            final_classification: 'REST_REPO', reason_or_notes: 'confirmed',
            performed_by_user_name: 'HR', performed_at: new Date('2026-12-01T10:01:00Z') });
    }
    return { rows, audits, decisions };
}
module.exports = { reopenedRepoUndoEvidence };
