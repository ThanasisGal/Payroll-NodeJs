'use strict';
const { dateKey: dateKeyUtc } = require('./wtoDailySubmissionProjectionService');
function projectSavedBoundaryRepoDecisions(rowSets, boundaryDecisions) {
    if (boundaryDecisions.length) {
        const { applyWtoDailyAccountingOverlay } = require('./wtoDailyAccountingOverlayService');
        for (const rows of rowSets) {
            const ids = new Set(rows.map(row => String(row._id || row.row_id || '')));
            const periods = new Map(boundaryDecisions.flatMap(decision => (decision.period_projections || [])
                .map(projection => [`${dateKeyUtc(projection.period_start)}|${dateKeyUtc(projection.period_end)}`, projection])));
            for (const projection of periods.values()) {
                const start = dateKeyUtc(projection.period_start), end = dateKeyUtc(projection.period_end);
                const applicable = boundaryDecisions.filter(decision => (decision.period_projections || []).some(item =>
                    dateKeyUtc(item.period_start) === start && dateKeyUtc(item.period_end) === end &&
                    item.accounting_rows?.length && item.accounting_rows.every(row => ids.has(String(row.row_id)))));
                if (!applicable.length) continue;
                const projected = applyWtoDailyAccountingOverlay({ frozenDailyResults: rows,
                    periodStart: start, periodEnd: end, decisions: applicable });
                const byId = new Map(projected.map(row => [String(row._id || row.row_id), row]));
                const transferredIds = new Set(applicable.flatMap(decision => (decision.period_projections || [])
                    .filter(item => dateKeyUtc(item.period_start) === start && dateKeyUtc(item.period_end) === end)
                    .flatMap(item => item.accounting_rows || []).map(row => String(row.row_id))));
                rows.forEach(row => {
                    const id = String(row._id || row.row_id), updated = byId.get(id);
                    if (updated) Object.assign(row, updated);
                    // Reflect the saved accounting decision only in this writable-period read.
                    if (updated && transferredIds.has(id)) {
                        row.repo_apologistika = updated.kathgoria_ergasias_apologistika === 'ΑΝ';
                    }
                });
            }
        }
    }
}

module.exports = { projectSavedBoundaryRepoDecisions };
