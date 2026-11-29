'use strict';

// New History checks share this explicit active read model. Physical documents,
// old dependencies and write fences retain their complete original readers.
const { boundDecision } = require('./employeeHistoryOperationalReadService');
const Boundary = require('./employeeApprovedHistoryImmutableBoundaryService');

function proposalHistoryState(input) {
    const Archive = require('./employeeHistoryArchiveStateService');
    const deleted = Archive.archivedIds(input);
    const present = new Set(input.completeHistoryRows.map(row => String(row._id)));
    // A previously signed logical boundary still needs its retained physical
    // successor as proof. Restore only verified retired sources for that proof,
    // then exclude them from the new-check result. Never restore an active row.
    const physicalRows = [...input.completeHistoryRows, ...(input.archiveSourceRows || [])
        .filter(row => deleted.has(String(row._id)) && !present.has(String(row._id)))];
    const audits = [...(input.approvedHistoryDecisions || [])].sort((a, b) =>
        (+new Date(b.repairedAt) || 0) - (+new Date(a.repairedAt) || 0) || String(b._id).localeCompare(String(a._id)));
    const decisions = [];
    const historyRows = physicalRows.map(original => {
        const audit = audits.find(candidate => boundDecision(candidate, original, input.currentEmployee));
        if (!audit) return original;
        decisions.push(audit);
        return { ...audit.diagnostics.rowApproval.approvedContent };
    });
    // Only server-owned, independently verified atomic boundary receipts can
    // close a predecessor logically. Physical rows and prior approvals stay as-is.
    const projected = Boundary.project({ scope:input.scope, currentEmployee:input.currentEmployee,
        physicalRows, historyRows,
        atomicAudits:input.atomicBoundaryAudits || [], verifiedApprovals:decisions });
    return { historyRows:Archive.visibleRows(input, projected.historyRows),
        decisions:decisions.filter(audit => !deleted.has(audit.diagnostics.targetHistoryId)),
        atomicBoundaries:projected.boundaries, atomicSuccessors:projected.successors };
}

module.exports = { proposalHistoryState };
